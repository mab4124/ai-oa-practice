import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import type { ResourceLimits } from './types';

/**
 * Administrator-defined ceilings. A challenge manifest can ask for more than the defaults
 * but is always clamped to these values.
 */
export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = {
  memoryMb: 512,
  cpus: 1,
  timeoutSeconds: 10,
  caseTimeoutSeconds: 5,
  buildTimeoutSeconds: 120,
  pids: 64,
};

const aiSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  endpoint: z.string().default('http://localhost:11434'),
  /** Empty means "not chosen yet". AI OA Practice never picks or downloads a model by itself. */
  model: z.string().default(''),
  temperature: z.number().min(0).max(2).default(0.2),
  /** Context window requested from Ollama (num_ctx), in tokens. */
  contextTokens: z.number().int().min(1024).max(262144).default(8192),
  /** Upper bound on generated tokens (num_predict). */
  maxResponseTokens: z.number().int().min(64).max(8192).default(900),
  streaming: z.boolean().default(true),
  requestTimeoutSeconds: z.number().int().min(5).max(1800).default(180),
  /**
   * Off by default: candidate code only ever goes to a loopback Ollama. A user who runs
   * Ollama on another machine they control must opt in explicitly.
   */
  allowNonLocalEndpoint: z.boolean().default(false),
  policy: z
    .object({
      /** Longest single code block the tutor may show, in non-blank lines. */
      maxCodeBlockLines: z.number().int().min(3).max(200).default(14),
      /** Total non-blank code lines allowed across one response. */
      maxTotalCodeLines: z.number().int().min(3).max(400).default(30),
      /** How many times a rejected response is regenerated before a safe fallback is shown. */
      maxRegenerations: z.number().int().min(0).max(3).default(1),
      /** Turn the response validator off entirely (the read-only tool boundary still applies). */
      validateResponses: z.boolean().default(true),
    })
    .default({ maxCodeBlockLines: 14, maxTotalCodeLines: 30, maxRegenerations: 1, validateResponses: true }),
  /** Extra glob-like path fragments never sent to the model (in addition to built-in ones). */
  sensitivePaths: z.array(z.string()).default([]),
});

const executionSettingsSchema = z.object({
  dockerPath: z.string().default('docker'),
  maxLimits: z
    .object({
      memoryMb: z.number().int().min(64).max(16384).default(2048),
      cpus: z.number().min(0.25).max(16).default(2),
      timeoutSeconds: z.number().int().min(1).max(3600).default(120),
      caseTimeoutSeconds: z.number().int().min(1).max(3600).default(60),
      buildTimeoutSeconds: z.number().int().min(1).max(3600).default(300),
      pids: z.number().int().min(8).max(4096).default(256),
    })
    .default({ memoryMb: 2048, cpus: 2, timeoutSeconds: 120, caseTimeoutSeconds: 60, buildTimeoutSeconds: 300, pids: 256 }),
});

export const settingsSchema = z.object({
  ai: aiSettingsSchema.default(() => aiSettingsSchema.parse({})),
  execution: executionSettingsSchema.default(() => executionSettingsSchema.parse({})),
  gitPath: z.string().default('git'),
  indexer: z
    .object({
      maxFileBytes: z.number().int().min(1024).max(10_000_000).default(400_000),
      maxFiles: z.number().int().min(10).max(200_000).default(5000),
      extraExcludes: z.array(z.string()).default([]),
    })
    .default({ maxFileBytes: 400_000, maxFiles: 5000, extraExcludes: [] }),
});

export type Settings = z.infer<typeof settingsSchema>;
export type AiSettings = Settings['ai'];
export type ExecutionSettings = Settings['execution'];

export type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

export function defaultSettings(): Settings {
  return settingsSchema.parse({});
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] = deepMerge(base[key], value);
  }
  return out;
}

/** Merge a partial override into validated settings. Invalid values throw a ZodError. */
export function mergeSettings(base: Settings, patch: DeepPartial<Settings>): Settings {
  return settingsSchema.parse(deepMerge(base, patch));
}

/** Read `config/settings.json`. A missing or unreadable file yields the defaults. */
export function loadSettingsFile(file: string): { settings: Settings; warning?: string } {
  if (!fs.existsSync(file)) return { settings: defaultSettings() };
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { settings: settingsSchema.parse(raw) };
  } catch (error) {
    return {
      settings: defaultSettings(),
      warning: `Ignoring invalid settings file ${file}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export function saveSettingsFile(file: string, settings: Settings): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
}

/** Apply the administrator ceilings to limits requested by a challenge. */
export function clampLimits(requested: ResourceLimits, max: ExecutionSettings['maxLimits']): ResourceLimits {
  const timeoutSeconds = Math.min(requested.timeoutSeconds, max.timeoutSeconds);
  return {
    memoryMb: Math.min(requested.memoryMb, max.memoryMb),
    cpus: Math.min(requested.cpus, max.cpus),
    timeoutSeconds,
    caseTimeoutSeconds: Math.min(requested.caseTimeoutSeconds, max.caseTimeoutSeconds, timeoutSeconds),
    buildTimeoutSeconds: Math.min(requested.buildTimeoutSeconds, max.buildTimeoutSeconds),
    pids: Math.min(requested.pids, max.pids),
  };
}
