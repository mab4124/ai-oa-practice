/**
 * Domain vocabulary shared by every AI OA Practice module, the CLI and the extension.
 */

export const LANGUAGES = ['cpp', 'python', 'nodejs'] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<Language, string> = {
  cpp: 'C++20',
  python: 'Python 3.11+',
  nodejs: 'Node.js 22+',
};

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const CATEGORIES = [
  'repository-comprehension',
  'bug-fixing',
  'feature-development',
  'refactoring',
  'performance-optimization',
  'concurrency',
  'testing-and-debugging',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  'repository-comprehension': 'Repository Comprehension',
  'bug-fixing': 'Bug Fixing',
  'feature-development': 'Feature Development',
  refactoring: 'Refactoring',
  'performance-optimization': 'Performance Optimization',
  concurrency: 'Concurrency',
  'testing-and-debugging': 'Testing and Debugging',
};

/**
 * Runner profiles are an allowlist. A manifest picks one by name; it can never
 * supply a command line of its own.
 */
export const RUNNER_PROFILES = ['cpp-cmake-ctest', 'python-pytest', 'node-test'] as const;
export type RunnerProfile = (typeof RUNNER_PROFILES)[number];

export const PROFILE_LANGUAGE: Record<RunnerProfile, Language> = {
  'cpp-cmake-ctest': 'cpp',
  'python-pytest': 'python',
  'node-test': 'nodejs',
};

export const SESSION_TYPES = ['practice', 'timed'] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

export const SESSION_STATUSES = ['active', 'submitted', 'abandoned'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export type ChallengeSource = 'builtin' | 'imported';

export interface ResourceLimits {
  memoryMb: number;
  cpus: number;
  /** Wall-clock limit for one test suite run (visible or evaluation). */
  timeoutSeconds: number;
  /** Limit for a single test case, enforced by the language's test runner. */
  caseTimeoutSeconds: number;
  /** Limit for configure + build. Only the C++ profile has a build phase. */
  buildTimeoutSeconds: number;
  pids: number;
}

export interface ScoringWeights {
  functional: number;
  edgeCases: number;
  codeQuality: number;
}

export interface AiPolicy {
  mode: 'guided-tutor';
  /** When false (the default) the response validator rejects solution-sized code. */
  allowSolutionCode: boolean;
  /** Always false. AI OA Practice has no AI-facing write tools; the schema rejects `true`. */
  allowFileWrites: false;
}

export interface Challenge {
  id: string;
  title: string;
  language: Language;
  difficulty: Difficulty;
  category: Category;
  secondaryCategories: Category[];
  estimatedMinutes: number;
  summary: string;
  requirements: string[];
  /** Short skill tags shown on the challenge details page (may be empty). */
  skills: string[];
  source: ChallengeSource;
  /** Imported repositories run third-party code; the UI must confirm before the first run. */
  requiresTrustConfirmation: boolean;
  /** Absolute paths. Everything below is guaranteed to live inside `rootDir`. */
  rootDir: string;
  manifestPath: string;
  descriptionPath: string;
  starterDir: string;
  /** Path of the visible tests relative to the starter directory, POSIX separators. */
  visibleTestsRelDir: string;
  /** Maintainer-only assets. Never copied into a workspace, never given to the AI. */
  evaluationTestsDir?: string;
  referenceSolutionDir?: string;
  /** Starter-relative paths restored from the bundle before an evaluation run. */
  protectedPaths: string[];
  runner: {
    profile: RunnerProfile;
    resources: ResourceLimits;
  };
  scoring: ScoringWeights;
  aiPolicy: AiPolicy;
}

/** The subset of a challenge that is safe to show to a candidate or send to the tutor. */
export interface ChallengeSummary {
  id: string;
  title: string;
  language: Language;
  difficulty: Difficulty;
  category: Category;
  secondaryCategories: Category[];
  estimatedMinutes: number;
  summary: string;
  requirements: string[];
  source: ChallengeSource;
}

export function toChallengeSummary(c: Challenge): ChallengeSummary {
  return {
    id: c.id,
    title: c.title,
    language: c.language,
    difficulty: c.difficulty,
    category: c.category,
    secondaryCategories: c.secondaryCategories,
    estimatedMinutes: c.estimatedMinutes,
    summary: c.summary,
    requirements: c.requirements,
    source: c.source,
  };
}

export interface Session {
  id: string;
  challengeId: string;
  challengeTitle: string;
  language: Language;
  workspacePath: string;
  type: SessionType;
  /** Chosen when the session starts and never changed afterwards. */
  aiEnabled: boolean;
  status: SessionStatus;
  startedAt: string;
  lastModifiedAt: string;
  submittedAt?: string;
  /** Only set for timed sessions. */
  durationSeconds?: number;
  changedFiles: string[];
  finalResult?: SessionFinalResult;
}

export interface SessionFinalResult {
  score: number;
  passed: boolean;
  submissionId: number;
}
