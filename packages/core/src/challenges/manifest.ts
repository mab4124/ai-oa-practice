import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { OaPracticeError } from '../shared/errors';
import { isPathInside, resolveInside, toPosix } from '../shared/paths';
import { DEFAULT_RESOURCE_LIMITS } from '../shared/settings';
import {
  CATEGORIES,
  DIFFICULTIES,
  LANGUAGES,
  PROFILE_LANGUAGE,
  RUNNER_PROFILES,
  type Challenge,
  type ChallengeSource,
} from '../shared/types';

export const MANIFEST_FILE = 'challenge.yaml';

const relativePath = z
  .string()
  .min(1)
  .max(260)
  .refine((p) => !p.includes('\0'), 'must not contain NUL bytes')
  .refine((p) => !path.isAbsolute(p) && !/^[a-zA-Z]:/.test(p) && !p.startsWith('\\\\'), 'must be a relative path')
  .refine((p) => !p.split(/[\\/]+/).includes('..'), 'must not contain ".." segments');

/**
 * The on-disk manifest. Keys are snake_case to read naturally in YAML. `.strict()` makes
 * unknown keys an error, so a manifest cannot carry a command line or any other field
 * AI OA Practice does not understand.
 */
export const manifestSchema = z
  .object({
    id: z
      .string()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'must be lowercase letters, digits and hyphens'),
    title: z.string().min(3).max(120),
    language: z.enum(LANGUAGES),
    difficulty: z.enum(DIFFICULTIES),
    category: z.enum(CATEGORIES),
    secondary_categories: z.array(z.enum(CATEGORIES)).max(4).default([]),
    estimated_minutes: z.number().int().min(5).max(480),
    summary: z.string().min(10).max(400),
    description: relativePath,
    requirements: z.array(z.string().min(3).max(400)).min(1).max(40),
    skills: z.array(z.string().min(2).max(40)).max(8).default([]),
    starter_directory: relativePath,
    visible_tests_directory: relativePath,
    evaluation_tests_directory: relativePath.optional(),
    reference_solution_directory: relativePath.optional(),
    protected_paths: z.array(relativePath).max(40).default([]),
    runner: z
      .object({
        profile: z.enum(RUNNER_PROFILES),
        resources: z
          .object({
            memory_mb: z.number().int().min(64).max(16384).optional(),
            cpu: z.number().min(0.25).max(16).optional(),
            timeout_seconds: z.number().int().min(1).max(3600).optional(),
            case_timeout_seconds: z.number().int().min(1).max(3600).optional(),
            build_timeout_seconds: z.number().int().min(1).max(3600).optional(),
            pids: z.number().int().min(8).max(4096).optional(),
          })
          .strict()
          .default({}),
      })
      .strict(),
    scoring: z
      .object({
        functional: z.number().min(0).max(100),
        edge_cases: z.number().min(0).max(100),
        code_quality: z.number().min(0).max(100),
      })
      .strict()
      .refine((s) => s.functional + s.edge_cases + s.code_quality > 0, 'weights must not all be zero')
      .default({ functional: 70, edge_cases: 15, code_quality: 15 }),
    ai_policy: z
      .object({
        mode: z.literal('guided-tutor').default('guided-tutor'),
        allow_solution_code: z.boolean().default(false),
        // AI OA Practice exposes no write tools to the model, so `true` cannot be honoured.
        allow_file_writes: z.literal(false).default(false),
      })
      .strict()
      .default({ mode: 'guided-tutor', allow_solution_code: false, allow_file_writes: false }),
    source: z.enum(['builtin', 'imported']).optional(),
  })
  .strict();

export type ChallengeManifest = z.infer<typeof manifestSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `  - ${where}: ${issue.message}`;
    })
    .join('\n');
}

export function parseManifestText(text: string, manifestPath: string): ChallengeManifest {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath} is not a valid challenge manifest:\n${formatIssues(result.error)}`);
  }
  if (PROFILE_LANGUAGE[result.data.runner.profile] !== result.data.language) {
    throw new OaPracticeError(
      'INVALID_MANIFEST',
      `${manifestPath}: runner profile "${result.data.runner.profile}" does not match language "${result.data.language}".`,
    );
  }
  return result.data;
}

function requireDirectory(root: string, rel: string, label: string, manifestPath: string): string {
  const abs = resolveInside(root, rel, label);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath}: ${label} "${rel}" is not a directory.`);
  }
  return abs;
}

/**
 * Load and fully validate the challenge whose manifest is at `manifestPath`.
 * Every referenced path is proven to exist and to stay inside the challenge root.
 */
export function loadChallenge(manifestPath: string, defaultSource: ChallengeSource): Challenge {
  const rootDir = path.dirname(path.resolve(manifestPath));
  let text: string;
  try {
    text = fs.readFileSync(manifestPath, 'utf8');
  } catch (error) {
    throw new OaPracticeError('INVALID_MANIFEST', `Cannot read ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const manifest = parseManifestText(text, manifestPath);

  const descriptionPath = resolveInside(rootDir, manifest.description, 'description');
  if (!fs.existsSync(descriptionPath) || !fs.statSync(descriptionPath).isFile()) {
    throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath}: description "${manifest.description}" is not a file.`);
  }

  const starterDir = requireDirectory(rootDir, manifest.starter_directory, 'starter_directory', manifestPath);
  const visibleTestsDir = requireDirectory(rootDir, manifest.visible_tests_directory, 'visible_tests_directory', manifestPath);
  if (!isPathInside(visibleTestsDir, starterDir) || visibleTestsDir === starterDir) {
    throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath}: visible_tests_directory must be a sub-directory of starter_directory.`);
  }

  let evaluationTestsDir: string | undefined;
  if (manifest.evaluation_tests_directory) {
    evaluationTestsDir = requireDirectory(rootDir, manifest.evaluation_tests_directory, 'evaluation_tests_directory', manifestPath);
    if (isPathInside(evaluationTestsDir, starterDir)) {
      throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath}: evaluation_tests_directory must not be inside starter_directory.`);
    }
  }

  let referenceSolutionDir: string | undefined;
  if (manifest.reference_solution_directory) {
    referenceSolutionDir = requireDirectory(rootDir, manifest.reference_solution_directory, 'reference_solution_directory', manifestPath);
    if (isPathInside(referenceSolutionDir, starterDir)) {
      throw new OaPracticeError('INVALID_MANIFEST', `${manifestPath}: reference_solution_directory must not be inside starter_directory.`);
    }
  }

  for (const protectedPath of manifest.protected_paths) {
    resolveInside(starterDir, protectedPath, 'protected path');
  }

  const r = manifest.runner.resources;
  const timeoutSeconds = r.timeout_seconds ?? DEFAULT_RESOURCE_LIMITS.timeoutSeconds;
  const source = manifest.source ?? defaultSource;

  return {
    id: manifest.id,
    title: manifest.title,
    language: manifest.language,
    difficulty: manifest.difficulty,
    category: manifest.category,
    secondaryCategories: manifest.secondary_categories.filter((c) => c !== manifest.category),
    estimatedMinutes: manifest.estimated_minutes,
    summary: manifest.summary,
    requirements: manifest.requirements,
    skills: manifest.skills.map((skill) => skill.trim()).filter(Boolean),
    source,
    requiresTrustConfirmation: source === 'imported',
    rootDir,
    manifestPath: path.resolve(manifestPath),
    descriptionPath,
    starterDir,
    visibleTestsRelDir: toPosix(path.relative(starterDir, visibleTestsDir)),
    evaluationTestsDir,
    referenceSolutionDir,
    protectedPaths: manifest.protected_paths.map((p) => toPosix(path.normalize(p)).replace(/\/+$/, '')),
    runner: {
      profile: manifest.runner.profile,
      resources: {
        memoryMb: r.memory_mb ?? DEFAULT_RESOURCE_LIMITS.memoryMb,
        cpus: r.cpu ?? DEFAULT_RESOURCE_LIMITS.cpus,
        timeoutSeconds,
        caseTimeoutSeconds: Math.min(r.case_timeout_seconds ?? DEFAULT_RESOURCE_LIMITS.caseTimeoutSeconds, timeoutSeconds),
        buildTimeoutSeconds: r.build_timeout_seconds ?? DEFAULT_RESOURCE_LIMITS.buildTimeoutSeconds,
        pids: r.pids ?? DEFAULT_RESOURCE_LIMITS.pids,
      },
    },
    scoring: {
      functional: manifest.scoring.functional,
      edgeCases: manifest.scoring.edge_cases,
      codeQuality: manifest.scoring.code_quality,
    },
    aiPolicy: {
      mode: 'guided-tutor',
      allowSolutionCode: manifest.ai_policy.allow_solution_code,
      allowFileWrites: false,
    },
  };
}
