import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaClient, type OllamaModel, type OllamaStatus } from './ai/ollama';
import { ChallengeCatalog } from './challenges/catalog';
import { verifyChallenge, type ChallengeVerification } from './challenges/verify';
import { runDoctor, type DoctorReport } from './doctor';
import { ADAPTERS, adapterFor } from './execution/adapters';
import { DockerManager } from './execution/docker';
import { toCandidateView, type ExecutionResult } from './execution/results';
import { TestRunner } from './execution/runner';
import { removeStaleStages } from './evaluation/staging';
import { RepoJudgeDatabase } from './persistence/database';
import { AiEventStore, KeyValueStore, SessionStore, SubmissionStore, TestRunStore } from './persistence/stores';
import { SessionManager, type Clock, type StartSessionOptions } from './sessions/sessionManager';
import { RepoJudgeError } from './shared/errors';
import { silentLogger, type Logger } from './shared/logger';
import { dataPaths, ensureDataDirs, resolveDataRoot, type DataPaths } from './shared/paths';
import {
  clampLimits,
  loadSettingsFile,
  mergeSettings,
  saveSettingsFile,
  type DeepPartial,
  type Settings,
} from './shared/settings';
import type { Challenge, ResourceLimits, RunnerProfile, Session } from './shared/types';
import { GitClient } from './workspace/git';
import { WorkspaceManager } from './workspace/workspaceManager';

export interface RepoJudgeOptions {
  /** Overrides REPOJUDGE_HOME and the default ~/.repojudge. */
  dataDir?: string;
  /** Directory containing the built-in `challenges/` and `docker/` folders. */
  assetsDir: string;
  logger?: Logger;
  /** Settings supplied by the host (e.g. VS Code configuration). Not written to disk. */
  settingsOverride?: DeepPartial<Settings>;
  clock?: Clock;
}

export interface RunTestsOptions {
  /** Restrict the run to these workspace-relative test files. */
  files?: string[];
  signal?: AbortSignal;
  onOutput?: (line: string) => void;
}

const STALE_CONTAINER_MS = 20 * 60 * 1000;

/**
 * The RepoJudge local core. The VS Code extension and the CLI both create one instance
 * and call it directly - there is no server and no IPC.
 */
export class RepoJudge {
  readonly paths: DataPaths;
  readonly assetsDir: string;
  readonly logger: Logger;
  readonly db: RepoJudgeDatabase;
  readonly catalog: ChallengeCatalog;
  readonly git: GitClient;
  readonly workspaces: WorkspaceManager;
  readonly sessions: SessionManager;
  readonly docker: DockerManager;
  readonly runner: TestRunner;
  readonly testRuns: TestRunStore;
  readonly submissions: SubmissionStore;
  readonly aiEvents: AiEventStore;
  readonly keyValues: KeyValueStore;
  readonly clock: Clock;

  private fileSettings: Settings;
  private override: DeepPartial<Settings>;
  private current: Settings;
  readonly settingsWarning?: string;

  private constructor(options: RepoJudgeOptions) {
    this.paths = dataPaths(resolveDataRoot(options.dataDir));
    ensureDataDirs(this.paths);
    this.assetsDir = path.resolve(options.assetsDir);
    this.logger = options.logger ?? silentLogger;
    this.clock = options.clock ?? (() => new Date());

    const loaded = loadSettingsFile(this.paths.settingsFile);
    this.fileSettings = loaded.settings;
    this.settingsWarning = loaded.warning;
    this.override = options.settingsOverride ?? {};
    this.current = mergeSettings(this.fileSettings, this.override);

    this.db = RepoJudgeDatabase.open(this.paths.database);
    this.catalog = new ChallengeCatalog([
      { dir: path.join(this.assetsDir, 'challenges'), source: 'builtin' },
      { dir: this.paths.challenges, source: 'imported' },
    ]);
    this.git = new GitClient(this.current.gitPath);
    this.workspaces = new WorkspaceManager(this.paths, this.git);
    this.sessions = new SessionManager(new SessionStore(this.db), this.workspaces, this.clock);
    this.docker = new DockerManager(this.current.execution.dockerPath, this.logger);
    this.runner = new TestRunner(this.docker, this.logger);
    this.testRuns = new TestRunStore(this.db);
    this.submissions = new SubmissionStore(this.db);
    this.aiEvents = new AiEventStore(this.db);
    this.keyValues = new KeyValueStore(this.db);
  }

  static open(options: RepoJudgeOptions): RepoJudge {
    if (!fs.existsSync(path.join(options.assetsDir, 'challenges'))) {
      throw new RepoJudgeError('INVALID_INPUT', `RepoJudge assets were not found in ${options.assetsDir}.`, {
        hint: 'Expected a "challenges" folder there. Reinstall RepoJudge or set REPOJUDGE_ASSETS.',
      });
    }
    return new RepoJudge(options);
  }

  close(): void {
    this.db.close();
  }

  // ------------------------------------------------------------------ settings

  get settings(): Settings {
    return this.current;
  }

  /** Replace the host-supplied override (e.g. after VS Code configuration changes). */
  setSettingsOverride(override: DeepPartial<Settings>): void {
    this.override = override;
    this.current = mergeSettings(this.fileSettings, this.override);
  }

  /** Persist a change to config/settings.json (used by the CLI). */
  saveSettings(patch: DeepPartial<Settings>): void {
    this.fileSettings = mergeSettings(this.fileSettings, patch);
    saveSettingsFile(this.paths.settingsFile, this.fileSettings);
    this.current = mergeSettings(this.fileSettings, this.override);
  }

  limitsFor(challenge: Challenge): ResourceLimits {
    return clampLimits(challenge.runner.resources, this.current.execution.maxLimits);
  }

  // ---------------------------------------------------------------- diagnostics

  doctor(): Promise<DoctorReport> {
    return runDoctor({ paths: this.paths, settings: this.current, db: this.db, catalog: this.catalog, git: this.git, docker: this.docker });
  }

  /** Remove containers and staging directories left over from a crashed host. */
  async cleanupLeftovers(): Promise<{ containers: number; stages: number }> {
    const stages = removeStaleStages(this.paths.tmp);
    const status = await this.docker.status();
    const containers = status.available ? await this.docker.cleanupStale(STALE_CONTAINER_MS) : 0;
    return { containers, stages };
  }

  // -------------------------------------------------------------------- images

  dockerContextFor(profile: RunnerProfile): string {
    return path.join(this.assetsDir, 'docker', adapterFor(profile).dockerContext);
  }

  /** Build execution images from the bundled Dockerfiles. Needs network access once. */
  async buildImages(profiles?: RunnerProfile[], onLine?: (profile: RunnerProfile, line: string) => void): Promise<void> {
    const status = await this.docker.status();
    if (!status.available) {
      throw new RepoJudgeError('DOCKER_UNAVAILABLE', status.reason ?? 'Docker is unavailable.', { hint: status.hint });
    }
    const targets = profiles ?? (Object.keys(ADAPTERS) as RunnerProfile[]);
    for (const profile of targets) {
      const adapter = adapterFor(profile);
      this.logger.log('execution', `Building ${adapter.image} ...`);
      await this.docker.buildImage(adapter.image, this.dockerContextFor(profile), (line) => onLine?.(profile, line));
    }
  }

  // ------------------------------------------------------------------- sessions

  async startSession(challengeId: string, options: StartSessionOptions): Promise<Session> {
    const challenge = this.catalog.get(challengeId);
    const session = await this.sessions.start(challenge, options);
    this.logger.log('main', `Started ${session.type} session ${session.id} for ${challenge.id} (AI ${session.aiEnabled ? 'enabled' : 'disabled'}).`);
    return session;
  }

  /** The challenge a session belongs to, or undefined if its bundle is gone. */
  challengeFor(session: Session): Challenge | undefined {
    return this.catalog.find(session.challengeId);
  }

  private requireChallenge(session: Session): Challenge {
    const challenge = this.challengeFor(session);
    if (!challenge) {
      throw new RepoJudgeError('CHALLENGE_NOT_FOUND', `The challenge "${session.challengeId}" for this session is no longer installed.`);
    }
    return challenge;
  }

  // ---------------------------------------------------------------- test runs

  /**
   * Run the visible tests of a session's workspace in the sandbox and record the run.
   * The workspace is mounted read-only; nothing is copied or modified.
   */
  async runTests(sessionId: string, options: RunTestsOptions = {}): Promise<ExecutionResult> {
    const session = this.sessions.get(sessionId);
    const challenge = this.requireChallenge(session);
    if (!this.sessions.workspaceExists(session)) {
      throw new RepoJudgeError('WORKSPACE_MISSING', `The workspace for session ${session.id} no longer exists.`);
    }
    const adapter = adapterFor(challenge.runner.profile);
    const discovered = adapter.discoverTests(session.workspacePath, challenge.visibleTestsRelDir);
    let files = discovered;
    if (options.files && options.files.length > 0) {
      const allowed = new Set(discovered);
      files = options.files.filter((f) => allowed.has(f));
      if (files.length === 0) {
        throw new RepoJudgeError('INVALID_INPUT', 'None of the requested test files exist in this workspace.');
      }
    }
    const result = await this.runner.run({
      challengeId: challenge.id,
      sessionId: session.id,
      profile: challenge.runner.profile,
      limits: this.limitsFor(challenge),
      sourceDir: session.workspacePath,
      suites: [{ name: 'visible', files }],
      signal: options.signal,
      onOutput: options.onOutput,
    });
    if (result.status !== 'infrastructure-error') {
      this.testRuns.insert(session.id, 'visible', result);
      await this.sessions.refreshChangedFiles(session.id).catch(() => undefined);
    }
    return result;
  }

  /** The most recent visible test run, in its candidate-safe form. */
  latestVisibleResult(sessionId: string): ExecutionResult | undefined {
    const record = this.testRuns.latest(sessionId);
    return record ? toCandidateView(record.result) : undefined;
  }

  // ------------------------------------------------------------ verification

  async verifyChallenge(challengeId: string): Promise<ChallengeVerification> {
    const challenge = this.catalog.get(challengeId);
    return verifyChallenge(challenge, this.runner, this.paths.tmp, this.limitsFor(challenge));
  }

  // ----------------------------------------------------------------------- AI

  ollama(): OllamaClient {
    return new OllamaClient(this.current.ai);
  }

  async aiStatus(): Promise<OllamaStatus & { models: OllamaModel[]; selectedModel: string; enabled: boolean }> {
    const enabled = this.current.ai.enabled;
    const client = this.ollama();
    const status = await client.status();
    const models = status.reachable ? await client.listModels().catch(() => []) : [];
    return { ...status, models, selectedModel: this.current.ai.model, enabled };
  }
}
