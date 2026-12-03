import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaClient, type OllamaModel, type OllamaStatus } from './ai/ollama';
import { ReadOnlyRepositoryTools, filterDiff } from './ai/tools';
import { Tutor } from './ai/tutor';
import { importGitHubRepository, importLocalRepository, type ImportOptions } from './challenges/importer';
import type { AssessmentReport } from './evaluation/report';
import { submitSession, type SubmitOptions } from './evaluation/submission';
import { RepositoryIndex } from './indexer/repositoryIndex';
import { ChallengeCatalog } from './challenges/catalog';
import { challengeDetails, type ChallengeDetails } from './challenges/details';
import { verifyChallenge, type ChallengeVerification } from './challenges/verify';
import { runDoctor, type DoctorReport } from './doctor';
import { ADAPTERS, adapterFor } from './execution/adapters';
import { DockerManager } from './execution/docker';
import { ExecutionImages } from './execution/images';
import { toCandidateView, type ExecutionResult } from './execution/results';
import { TestRunner } from './execution/runner';
import { removeStaleStages } from './evaluation/staging';
import { OaPracticeDatabase } from './persistence/database';
import { AiEventStore, KeyValueStore, SessionStore, SubmissionStore, TestRunStore } from './persistence/stores';
import { SessionManager, type Clock, type StartSessionOptions } from './sessions/sessionManager';
import { OaPracticeError } from './shared/errors';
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
import { toChallengeSummary, type Challenge, type ResourceLimits, type RunnerProfile, type Session } from './shared/types';
import { GitClient } from './workspace/git';
import { WorkspaceManager } from './workspace/workspaceManager';

export interface OaPracticeOptions {
  /** Overrides OA_PRACTICE_HOME and the default ~/.oa-practice. */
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
 * The AI OA Practice local core. The VS Code extension and the CLI both create one instance
 * and call it directly - there is no server and no IPC.
 */
export class OaPractice {
  readonly paths: DataPaths;
  readonly assetsDir: string;
  readonly logger: Logger;
  readonly db: OaPracticeDatabase;
  readonly catalog: ChallengeCatalog;
  readonly git: GitClient;
  readonly workspaces: WorkspaceManager;
  readonly sessions: SessionManager;
  readonly docker: DockerManager;
  readonly images: ExecutionImages;
  readonly runner: TestRunner;
  readonly testRuns: TestRunStore;
  readonly submissions: SubmissionStore;
  readonly aiEvents: AiEventStore;
  readonly keyValues: KeyValueStore;
  readonly clock: Clock;

  private readonly indexes = new Map<string, RepositoryIndex>();
  private fileSettings: Settings;
  private override: DeepPartial<Settings>;
  private current: Settings;
  readonly settingsWarning?: string;

  private constructor(options: OaPracticeOptions) {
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

    this.db = OaPracticeDatabase.open(this.paths.database);
    this.catalog = new ChallengeCatalog([
      { dir: path.join(this.assetsDir, 'challenges'), source: 'builtin' },
      { dir: this.paths.challenges, source: 'imported' },
    ]);
    this.git = new GitClient(this.current.gitPath);
    this.workspaces = new WorkspaceManager(this.paths, this.git);
    this.sessions = new SessionManager(new SessionStore(this.db), this.workspaces, this.clock);
    this.docker = new DockerManager(this.current.execution.dockerPath, this.logger);
    this.images = new ExecutionImages(path.join(this.assetsDir, 'docker'));
    this.runner = new TestRunner(this.docker, this.logger, this.images);
    this.testRuns = new TestRunStore(this.db);
    this.submissions = new SubmissionStore(this.db);
    this.aiEvents = new AiEventStore(this.db);
    this.keyValues = new KeyValueStore(this.db);
  }

  static open(options: OaPracticeOptions): OaPractice {
    if (!fs.existsSync(path.join(options.assetsDir, 'challenges'))) {
      throw new OaPracticeError('INVALID_INPUT', `AI OA Practice assets were not found in ${options.assetsDir}.`, {
        hint: 'Expected a "challenges" folder there. Reinstall AI OA Practice or set OA_PRACTICE_ASSETS.',
      });
    }
    return new OaPractice(options);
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
    return runDoctor({ paths: this.paths, settings: this.current, db: this.db, catalog: this.catalog, git: this.git, docker: this.docker, images: this.images });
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
    return this.images.contextDir(profile);
  }

  /** The image a profile runs in, tagged with the hash of its Dockerfile and runner scripts. */
  imageFor(profile: RunnerProfile): string {
    return this.images.image(profile);
  }

  /** Build execution images from the bundled Dockerfiles. Needs network access once. */
  async buildImages(profiles?: RunnerProfile[], onLine?: (profile: RunnerProfile, line: string) => void): Promise<void> {
    const status = await this.docker.status();
    if (!status.available) {
      throw new OaPracticeError('DOCKER_UNAVAILABLE', status.reason ?? 'Docker is unavailable.', { hint: status.hint });
    }
    const targets = profiles ?? (Object.keys(ADAPTERS) as RunnerProfile[]);
    for (const profile of targets) {
      const image = this.imageFor(profile);
      this.logger.log('execution', `Building ${image} ...`);
      await this.docker.buildImage(image, this.dockerContextFor(profile), (line) => onLine?.(profile, line));
    }
  }

  // ------------------------------------------------------------------- sessions

  async startSession(challengeId: string, options: StartSessionOptions): Promise<Session> {
    const challenge = this.catalog.get(challengeId);
    const session = await this.sessions.start(challenge, options);
    this.logger.log('main', `Started ${session.type} session ${session.id} for ${challenge.id} (AI ${session.aiEnabled ? 'enabled' : 'disabled'}).`);
    return session;
  }

  /** The model of the challenge details page: metadata, file count, best past score, problem statement. */
  challengeDetails(challengeId: string): ChallengeDetails {
    const challenge = this.catalog.get(challengeId);
    return challengeDetails(challenge, this.sessions.list({ challengeId, limit: 10_000 }));
  }

  /** The challenge a session belongs to, or undefined if its bundle is gone. */
  challengeFor(session: Session): Challenge | undefined {
    return this.catalog.find(session.challengeId);
  }

  private requireChallenge(session: Session): Challenge {
    const challenge = this.challengeFor(session);
    if (!challenge) {
      throw new OaPracticeError('CHALLENGE_NOT_FOUND', `The challenge "${session.challengeId}" for this session is no longer installed.`);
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
      throw new OaPracticeError('WORKSPACE_MISSING', `The workspace for session ${session.id} no longer exists.`);
    }
    this.assertTrusted(challenge);
    const adapter = adapterFor(challenge.runner.profile);
    const discovered = adapter.discoverTests(session.workspacePath, challenge.visibleTestsRelDir);
    let files = discovered;
    if (options.files && options.files.length > 0) {
      const allowed = new Set(discovered);
      files = options.files.filter((f) => allowed.has(f));
      if (files.length === 0) {
        throw new OaPracticeError('INVALID_INPUT', 'None of the requested test files exist in this workspace.');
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


  // -------------------------------------------------------------------- trust

  /** Imported repositories run third-party build scripts and tests; ask once per challenge. */
  isTrusted(challenge: Challenge): boolean {
    return !challenge.requiresTrustConfirmation || this.keyValues.get(`trust:${challenge.id}`) !== undefined;
  }

  trustChallenge(challengeId: string): void {
    this.keyValues.set(`trust:${this.catalog.get(challengeId).id}`, this.clock().toISOString());
  }

  private assertTrusted(challenge: Challenge): void {
    if (!this.isTrusted(challenge)) {
      throw new OaPracticeError('TRUST_REQUIRED', `"${challenge.title}" was imported from outside AI OA Practice. Running its tests executes its code (inside the sandbox).`, {
        hint: 'Confirm that you trust this repository before running its tests.',
      });
    }
  }

  // --------------------------------------------------------------- workspace

  async resetSession(sessionId: string): Promise<{ backupRef?: string }> {
    const session = this.sessions.get(sessionId);
    this.sessions.assertActive(session);
    const result = await this.sessions.resetWorkspace(sessionId);
    this.indexes.get(session.workspacePath)?.update();
    return result;
  }

  /** The candidate's diff against the starter state, without sensitive files. */
  async candidateDiff(sessionId: string, paths?: string[]): Promise<string> {
    const session = this.sessions.get(sessionId);
    const index = this.indexFor(session);
    const diff = await this.workspaces.diff(session.workspacePath, { paths, maxBytes: 200_000 });
    return filterDiff(diff, (p) => index.pathFilter.isSensitive(p) || index.pathFilter.isExcluded(p));
  }

  // --------------------------------------------------------------- indexing

  indexFor(session: Session): RepositoryIndex {
    let index = this.indexes.get(session.workspacePath);
    if (!index) {
      const { indexer, ai } = this.current;
      index = new RepositoryIndex(session.workspacePath, {
        maxFileBytes: indexer.maxFileBytes,
        maxFiles: indexer.maxFiles,
        extraExcludes: [...indexer.extraExcludes, ...ai.sensitivePaths],
      });
      this.indexes.set(session.workspacePath, index);
    }
    return index;
  }

  // ------------------------------------------------------------------ tutor

  /** A tutor bound to one session. Throws AI_DISABLED for sessions without AI assistance. */
  tutorFor(sessionId: string): Tutor {
    const session = this.sessions.get(sessionId);
    const challenge = this.challengeFor(session);
    const index = this.indexFor(session);
    const tools = new ReadOnlyRepositoryTools({
      index,
      latestResult: () => this.latestVisibleResult(session.id),
      candidateDiff: (paths) => this.candidateDiff(session.id, paths),
    });
    return new Tutor({
      session,
      challenge: challenge ? toChallengeSummary(challenge) : undefined,
      allowSolutionCode: challenge?.aiPolicy.allowSolutionCode ?? false,
      settings: this.current.ai,
      client: this.ollama(),
      index,
      tools,
      events: this.aiEvents,
      logger: this.logger,
    });
  }

  // ------------------------------------------------------------- submission

  async submit(sessionId: string, options: Omit<SubmitOptions, 'limits'> = {}): Promise<AssessmentReport> {
    const session = this.sessions.get(sessionId);
    const challenge = this.requireChallenge(session);
    this.assertTrusted(challenge);
    return submitSession(
      {
        sessions: this.sessions,
        workspaces: this.workspaces,
        git: this.git,
        runner: this.runner,
        testRuns: this.testRuns,
        submissions: this.submissions,
        aiEvents: this.aiEvents,
        logger: this.logger,
        tmpDir: this.paths.tmp,
        clock: this.clock,
      },
      session,
      challenge,
      { ...options, limits: this.limitsFor(challenge) },
    );
  }

  latestReport(sessionId: string): AssessmentReport | undefined {
    return this.submissions.latest<AssessmentReport>(sessionId)?.report;
  }

  // ----------------------------------------------------------------- import

  async importLocal(sourceDir: string, options: ImportOptions): Promise<Challenge> {
    const id = await importLocalRepository(sourceDir, options, this.paths.challenges, this.git);
    this.catalog.refresh();
    return this.catalog.get(id);
  }

  async importGitHub(url: string, ref: string | undefined, options: Omit<ImportOptions, 'profile' | 'testsDir'> & Partial<Pick<ImportOptions, 'profile' | 'testsDir'>>): Promise<Challenge> {
    const id = await importGitHubRepository(url, { ref }, options, this.paths.challenges, this.paths.tmp, this.git);
    this.catalog.refresh();
    return this.catalog.get(id);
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
