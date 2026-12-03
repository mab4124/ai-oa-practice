import type { ExecutionResult, TestCaseResult } from '../execution/results';
import type { RepositoryIndex } from '../indexer/repositoryIndex';
import type { AiEventKind, AiEventStore } from '../persistence/stores';
import { OaPracticeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { AiSettings } from '../shared/settings';
import type { ChallengeSummary, Session } from '../shared/types';
import type { ChatMessage, OllamaClient } from './ollama';
import { StreamGate, redactCode, regenerationInstruction, validateResponse, type PolicyConfig, type PolicyViolation } from './policy';
import { HINT_LEVELS, buildMessages, extractReferences, hintLadder, type HintLevel, type HintStep, type PromptContext, type TutorRequestKind } from './prompts';
import { ReadOnlyRepositoryTools } from './tools';

export interface TutorRequest {
  kind: TutorRequestKind;
  /** Free text from the student; optional for kinds with a default question. */
  question?: string;
  /** Hint level for kind "hint". */
  hintLevel?: HintLevel;
  selection?: { path?: string; startLine?: number; endLine?: number; text: string };
  /** Compiler / runtime error text pasted or selected by the student. */
  errorText?: string;
  /** For "test-failure": the visible test to explain. */
  testId?: string;
  /** For "code-review": restrict to these files. */
  paths?: string[];
  /** Files in focus (open editor), ranked higher by retrieval. */
  focusPaths?: string[];
  history?: ChatMessage[];
  signal?: AbortSignal;
  /** Streams prose as it is generated. Code is held back until validation (see StreamGate). */
  onToken?: (text: string) => void;
}

export interface TutorResponse {
  content: string;
  references: { path: string; line?: number }[];
  model: string;
  inferenceMs?: number;
  durationMs: number;
  /** Policy violations of the first attempt (empty when it was accepted). */
  violations: PolicyViolation[];
  /** True when every attempt broke the policy and code had to be redacted. */
  redacted: boolean;
  attempts: number;
  hintLevel?: HintLevel;
  /** True when the model hit the response-length limit and the answer is incomplete. */
  truncated: boolean;
}

export interface TutorDeps {
  session: Session;
  challenge?: ChallengeSummary;
  allowSolutionCode: boolean;
  settings: AiSettings;
  client: OllamaClient;
  index: RepositoryIndex;
  tools: ReadOnlyRepositoryTools;
  events: AiEventStore;
  logger: Logger;
}

const DEFAULT_QUESTIONS: Partial<Record<TutorRequestKind, string>> = {
  'repository-explanation': 'Explain how this application works.',
  'code-explanation': 'What does this code do, and how does it interact with the rest of the repository?',
  debugging: 'Help me understand this error and how to investigate it.',
  'test-failure': 'Why does this test fail?',
  'code-review': 'Review my changes.',
  hint: 'I am stuck. Please give me a hint.',
};

/** Characters of repository context per request, derived from the context window. */
function contextBudget(settings: AiSettings): number {
  // Roughly 3.5 characters per token; keep half the window for instructions and answer.
  return Math.max(4000, Math.floor(settings.contextTokens * 3.5 * 0.5));
}

function describeFailure(test: TestCaseResult): string {
  return [`Test: ${test.name}`, test.file ? `File: ${test.file}` : '', `Status: ${test.status}`, test.message ? `Message: ${test.message}` : '', test.details ? `Details:\n${test.details.slice(0, 4000)}` : '']
    .filter(Boolean)
    .join('\n');
}

export function summarizeVisibleResults(result: ExecutionResult | undefined, onlyFailures = true): string | undefined {
  if (!result) return undefined;
  const lines: string[] = [`Overall: ${result.status}, compilation ${result.compilation}, ${result.passed}/${result.total} passed`];
  if (result.diagnostics) lines.push(`Diagnostics:\n${result.diagnostics.slice(0, 4000)}`);
  const visible = result.suites.find((s) => s.name === 'visible');
  for (const test of visible?.tests ?? []) {
    if (onlyFailures && (test.status === 'passed' || test.status === 'skipped')) continue;
    lines.push(describeFailure(test));
  }
  return lines.join('\n\n');
}

/**
 * The tutor orchestrator. It builds context with read-only tools, asks the local model,
 * validates the answer against the tutoring policy and records usage metrics.
 *
 * The model is never given tools of its own: everything it sees was gathered here, through
 * ReadOnlyRepositoryTools, so it cannot reach files, commands or submission.
 */
export class Tutor {
  constructor(private readonly deps: TutorDeps) {}

  private policy(): PolicyConfig {
    const p = this.deps.settings.policy;
    return {
      enabled: p.validateResponses,
      maxCodeBlockLines: p.maxCodeBlockLines,
      maxTotalCodeLines: p.maxTotalCodeLines,
      allowSolutionCode: this.deps.allowSolutionCode,
      pseudocodeAllowance: 6,
    };
  }

  /** The next hint level the student may request (1 when none was given yet). */
  nextHintLevel(): HintLevel | undefined {
    const highest = this.deps.events.highestHintLevel(this.deps.session.id);
    return highest >= 4 ? undefined : ((highest + 1) as HintLevel);
  }

  /** The four hint levels for this session: used, available (the next one) or locked. */
  hintLadder(): HintStep[] {
    return hintLadder(this.deps.events.highestHintLevel(this.deps.session.id));
  }

  private assertAllowed(request: TutorRequest): void {
    if (!this.deps.settings.enabled) {
      throw new OaPracticeError('AI_DISABLED', 'The AI tutor is turned off in the settings.');
    }
    if (!this.deps.session.aiEnabled) {
      throw new OaPracticeError('AI_DISABLED', 'The AI tutor is disabled for this session (unaided assessment).', {
        hint: 'Start a practice session, or a timed session with AI assistance, to use the tutor.',
      });
    }
    if (!this.deps.settings.model) {
      throw new OaPracticeError('AI_MODEL_MISSING', 'No AI model is selected.', { hint: 'Run "AI OA Practice: Select AI Model" to choose one of your installed Ollama models.' });
    }
    if (request.kind === 'hint') {
      const level = request.hintLevel;
      if (!level || !(level in HINT_LEVELS)) throw new OaPracticeError('INVALID_INPUT', 'Choose a hint level from 1 to 4.');
      const highest = this.deps.events.highestHintLevel(this.deps.session.id);
      if (level > highest + 1) {
        throw new OaPracticeError('HINT_LEVEL_NOT_UNLOCKED', `Hint level ${level} is not available yet. Ask for level ${highest + 1} first.`);
      }
    }
  }

  private async gatherContext(request: TutorRequest, question: string): Promise<PromptContext> {
    const { tools, index } = this.deps;
    index.update();
    const budget = contextBudget(this.deps.settings);
    const context: PromptContext = { challenge: this.deps.challenge, snippets: [] };
    const prefer = new Set(request.focusPaths ?? []);
    if (request.selection?.path) prefer.add(request.selection.path);

    let retrievalQuery = question;
    let retrievalBudget = budget;

    if (request.selection) context.selection = { path: request.selection.path, startLine: request.selection.startLine, text: request.selection.text.slice(0, 6000) };
    if (request.errorText) {
      context.extra = `<error_output>\n${request.errorText.slice(0, 6000)}\n</error_output>`;
      retrievalQuery += `\n${request.errorText.slice(0, 2000)}`;
    }

    const latest = tools.get_visible_test_results();
    if (request.kind === 'test-failure') {
      const test = latest?.suites.find((s) => s.name === 'visible')?.tests.find((t) => t.id === request.testId || t.name === request.testId);
      if (!test) throw new OaPracticeError('INVALID_INPUT', 'That test is not in the latest visible test run. Run the tests first.');
      context.testResults = describeFailure(test);
      if (test.file) {
        prefer.add(test.file);
        try {
          const file = tools.read_file(test.file);
          context.snippets.push({ path: file.path, startLine: file.startLine, endLine: file.endLine, text: file.text.slice(0, Math.floor(budget / 3)), reason: 'failing test file' });
          retrievalBudget -= Math.min(file.text.length, Math.floor(budget / 3));
        } catch {
          // The test file may have been removed by the student.
        }
      }
      retrievalQuery += `\n${test.name}\n${test.message ?? ''}\n${(test.details ?? '').slice(0, 1500)}`;
    } else if (request.kind === 'debugging' || request.kind === 'hint') {
      context.testResults = summarizeVisibleResults(latest);
      for (const test of latest?.suites.find((s) => s.name === 'visible')?.tests ?? []) {
        if (test.status !== 'passed' && test.file) prefer.add(test.file);
      }
    }

    if (request.kind === 'repository-explanation' || request.kind === 'navigation' || request.kind === 'hint') {
      context.tree = tools.get_repository_tree();
      const symbols = tools
        .find_symbols('', 120)
        .map((s) => `${s.path}:${s.line} ${s.kind} ${s.container ? `${s.container}.` : ''}${s.name}`)
        .join('\n');
      context.extra = [context.extra, `<symbols>\n${symbols}\n</symbols>`].filter(Boolean).join('\n\n');
      retrievalBudget -= symbols.length + context.tree.length;
      if (request.kind === 'repository-explanation') retrievalQuery += '\nREADME main entry index app';
    }

    if (request.kind === 'code-review' || request.kind === 'debugging' || request.kind === 'hint') {
      const diff = await tools.get_candidate_diff(request.paths);
      if (diff.trim()) {
        context.diff = diff.slice(0, Math.floor(budget / 3));
        retrievalBudget -= context.diff.length;
        for (const m of diff.matchAll(/^\+\+\+ b\/(\S+)/gm)) if (m[1]) prefer.add(m[1]);
      } else if (request.kind === 'code-review') {
        context.diff = '(the candidate has not changed any files yet)';
      }
    }

    const retrieved = index.retrieve(retrievalQuery, {
      budgetChars: Math.max(1500, retrievalBudget),
      preferPaths: [...prefer],
    });
    context.snippets.push(...retrieved.filter((s) => !context.snippets.some((existing) => existing.path === s.path && existing.startLine === s.startLine)));
    return context;
  }

  async ask(request: TutorRequest): Promise<TutorResponse> {
    this.assertAllowed(request);
    const started = Date.now();
    const { settings, client, index, events, session, logger } = this.deps;
    const question = request.question?.trim() || DEFAULT_QUESTIONS[request.kind] || 'Help me with this repository.';
    const context = await this.gatherContext(request, question);
    const messages = buildMessages({ kind: request.kind, hintLevel: request.hintLevel, context, question, history: request.history?.slice(-8) });
    const policy = this.policy();
    const definedNames = index.definedNames();

    let attempts = 0;
    let firstViolations: PolicyViolation[] = [];
    let content = '';
    let inferenceMs = 0;
    let accepted = false;
    let truncated = false;
    const maxAttempts = 1 + (policy.enabled ? settings.policy.maxRegenerations : 0);

    while (attempts < maxAttempts) {
      attempts++;
      const gate = attempts === 1 && request.onToken && settings.streaming ? new StreamGate(request.onToken) : undefined;
      const result = await client.chat({
        model: settings.model,
        messages,
        temperature: settings.temperature,
        contextTokens: settings.contextTokens,
        maxResponseTokens: settings.maxResponseTokens,
        stream: settings.streaming,
        signal: request.signal,
        onToken: gate ? (piece) => gate.push(piece) : undefined,
      });
      content = result.content.trim();
      truncated = result.truncated === true;
      inferenceMs += result.inferenceMs ?? 0;
      const verdict = validateResponse(content, policy, definedNames, { hintLevel: request.hintLevel });
      if (verdict.ok) {
        accepted = true;
        break;
      }
      if (attempts === 1) firstViolations = verdict.violations;
      logger.log('ai', `Tutor response rejected (${verdict.violations.map((v) => v.rule).join(', ')}); attempt ${attempts} of ${maxAttempts}.`);
      messages.push({ role: 'assistant', content }, { role: 'user', content: regenerationInstruction(verdict.violations) });
    }

    const redacted = !accepted;
    if (redacted) {
      content = `${redactCode(content, policy, definedNames).trim()}\n\n_Some of this answer was removed because it contained solution code. Try asking about the idea or the next hint level instead._`;
    }
    if (truncated && !redacted) {
      content += `\n\n_This answer reached the response length limit (${settings.maxResponseTokens} tokens) and was cut off. Ask a narrower question, or raise the "max response tokens" setting._`;
    }

    const eventKind: AiEventKind = request.kind;
    events.record({
      sessionId: session.id,
      kind: eventKind,
      hintLevel: request.kind === 'hint' ? request.hintLevel : undefined,
      model: settings.model,
      durationMs: inferenceMs || Date.now() - started,
      rejected: firstViolations.length > 0,
    });

    const known = new Set(index.listFiles().map((f) => f.path));
    return {
      content,
      references: extractReferences(content, known),
      model: settings.model,
      inferenceMs: inferenceMs || undefined,
      durationMs: Date.now() - started,
      violations: firstViolations,
      redacted,
      attempts,
      hintLevel: request.hintLevel,
      truncated,
    };
  }
}
