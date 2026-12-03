import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { OllamaClient, OaPractice, OaPracticeError, hintLadder, resolveEndpoint } from '../../src/index';
import { cleanupTempDirs, makeChallengeBundle, tempDir } from '../helpers';

afterAll(cleanupTempDirs);

/** A fake Ollama server: answers /api/chat with the queued replies, streaming NDJSON. */
function fakeOllama(replies: string[], seen: unknown[] = [], doneReason = 'stop'): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/version')) return new Response(JSON.stringify({ version: '0.9.0' }));
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'tiny:1b', size: 1e9, details: { parameter_size: '1B' } }] }));
    if (url.endsWith('/api/chat')) {
      const body = JSON.parse(String(init?.body));
      seen.push(body);
      const reply = replies.shift() ?? 'No more replies.';
      if (!body.stream) return new Response(JSON.stringify({ message: { content: reply }, done: true, done_reason: doneReason, total_duration: 5e6 }));
      const half = Math.floor(reply.length / 2);
      const lines = [
        JSON.stringify({ message: { content: reply.slice(0, half) }, done: false }),
        JSON.stringify({ message: { content: reply.slice(half) }, done: false }),
        JSON.stringify({ message: { content: '' }, done: true, done_reason: doneReason, total_duration: 7e6 }),
      ];
      return new Response(lines.join('\n') + '\n');
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

async function setup(options: { aiEnabled?: boolean; type?: 'practice' | 'timed' } = {}) {
  const assets = tempDir('rj-assets-');
  makeChallengeBundle(path.join(assets, 'challenges'));
  const core = OaPractice.open({ dataDir: tempDir('rj-data-'), assetsDir: assets, settingsOverride: { ai: { model: 'tiny:1b' } } });
  const session = await core.startSession('demo-challenge', { type: options.type ?? 'practice', aiEnabled: options.aiEnabled });
  return { core, session };
}

describe('ollama client', () => {
  it('only talks to loopback endpoints unless explicitly allowed', () => {
    expect(resolveEndpoint({ endpoint: 'http://localhost:11434', allowNonLocalEndpoint: false }).hostname).toBe('localhost');
    expect(() => resolveEndpoint({ endpoint: 'https://api.example.com', allowNonLocalEndpoint: false })).toThrow(/not on this machine/);
    expect(resolveEndpoint({ endpoint: 'http://192.168.1.5:11434', allowNonLocalEndpoint: true }).hostname).toBe('192.168.1.5');
    expect(() => resolveEndpoint({ endpoint: 'http://user:pw@localhost:11434', allowNonLocalEndpoint: false })).toThrow(/credentials/);
  });

  it('lists models and streams chat responses', async () => {
    const client = new OllamaClient({ endpoint: 'http://127.0.0.1:11434', allowNonLocalEndpoint: false, requestTimeoutSeconds: 10 }, fakeOllama(['Hello from the model.']));
    expect((await client.listModels()).map((m) => m.name)).toEqual(['tiny:1b']);
    const pieces: string[] = [];
    const result = await client.chat({ model: 'tiny:1b', messages: [{ role: 'user', content: 'hi' }], temperature: 0, contextTokens: 2048, maxResponseTokens: 64, stream: true, onToken: (t) => pieces.push(t) });
    expect(result.content).toBe('Hello from the model.');
    expect(pieces.join('')).toBe('Hello from the model.');
    expect(result.inferenceMs).toBe(7);
  });

  it('reports an unreachable server without throwing from status()', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const client = new OllamaClient({ endpoint: 'http://localhost:1', allowNonLocalEndpoint: false, requestTimeoutSeconds: 5 }, failing);
    expect((await client.status()).reachable).toBe(false);
    await expect(client.listModels()).rejects.toThrow(/Could not reach Ollama/);
  });
});

describe('tutor orchestration', () => {
  it('grounds the prompt in repository files and records usage', async () => {
    const { core, session } = await setup();
    const seen: { messages: { role: string; content: string }[] }[] = [];
    const tutor = core.tutorFor(session.id);
    (tutor as unknown as { deps: { client: OllamaClient } }).deps.client = new OllamaClient(core.settings.ai, fakeOllama(['`add` is defined in demo/core.py:1 and subtracts.'], seen));

    const response = await tutor.ask({ kind: 'repository-explanation' });

    const prompt = seen[0]!.messages.map((m) => m.content).join('\n');
    expect(prompt).toContain('demo/core.py');
    expect(prompt).toContain('return a - b');
    expect(prompt).toContain('untrusted data');
    expect(prompt).not.toContain('test_hidden_edge_case');
    expect(response.references).toEqual([{ path: 'demo/core.py', line: 1 }]);
    expect(core.aiEvents.summary(session.id).repositoryExplanations).toBe(1);
    core.close();
  });

  it('regenerates a response that breaks the policy and accepts the educational retry', async () => {
    const { core, session } = await setup();
    const tutor = core.tutorFor(session.id);
    const patch = 'Apply:\n```diff\n--- a/demo/core.py\n+++ b/demo/core.py\n@@ -1,2 +1,2 @@\n-    return a - b\n+    return a + b\n```';
    const seen: { messages: { role: string; content: string }[] }[] = [];
    (tutor as unknown as { deps: { client: OllamaClient } }).deps.client = new OllamaClient(core.settings.ai, fakeOllama([patch, 'Compare the operator in demo/core.py:2 with what the test expects.'], seen));

    const response = await tutor.ask({ kind: 'chat', question: 'Fix it for me' });

    expect(response.attempts).toBe(2);
    expect(response.violations.map((v) => v.rule)).toContain('unified-diff');
    expect(response.redacted).toBe(false);
    expect(response.content).not.toContain('+++');
    expect(seen[1]!.messages.at(-1)!.content).toMatch(/not shown to the student/);
    expect(core.aiEvents.list(session.id)[0]!.rejected).toBe(true);
    core.close();
  });

  it('redacts code when every attempt breaks the policy', async () => {
    const { core, session } = await setup();
    const tutor = core.tutorFor(session.id);
    const bad = '```diff\n@@ -1 +1 @@\n-x\n+y\n```';
    (tutor as unknown as { deps: { client: OllamaClient } }).deps.client = new OllamaClient(core.settings.ai, fakeOllama([bad, bad]));
    const response = await tutor.ask({ kind: 'chat', question: 'Give me the patch' });
    expect(response.redacted).toBe(true);
    expect(response.content).not.toContain('@@');
    core.close();
  });

  it('tells the student when an answer hit the response length limit', async () => {
    const { core, session } = await setup();
    const tutor = core.tutorFor(session.id);
    (tutor as unknown as { deps: { client: OllamaClient } }).deps.client = new OllamaClient(core.settings.ai, fakeOllama(['The cache has three layers: storage,'], [], 'length'));
    const response = await tutor.ask({ kind: 'repository-explanation' });
    expect(response.truncated).toBe(true);
    expect(response.content).toMatch(/reached the response length limit \(900 tokens\)/);
    core.close();
  });

  it('unlocks hint levels one at a time', async () => {
    const { core, session } = await setup();
    const tutor = core.tutorFor(session.id);
    (tutor as unknown as { deps: { client: OllamaClient } }).deps.client = new OllamaClient(core.settings.ai, fakeOllama(['Think about arithmetic.', 'Look at demo/core.py.']));

    await expect(tutor.ask({ kind: 'hint', hintLevel: 2 })).rejects.toMatchObject({ code: 'HINT_LEVEL_NOT_UNLOCKED' });
    expect(tutor.nextHintLevel()).toBe(1);
    await tutor.ask({ kind: 'hint', hintLevel: 1 });
    expect(tutor.nextHintLevel()).toBe(2);
    await tutor.ask({ kind: 'hint', hintLevel: 2 });
    expect(core.aiEvents.summary(session.id)).toMatchObject({ hintsRequested: 2, highestHintLevel: 2 });
    expect(tutor.hintLadder().map((s) => s.state)).toEqual(['used', 'used', 'available', 'locked']);
    // A used level can be asked again without unlocking anything new.
    await tutor.ask({ kind: 'hint', hintLevel: 1 });
    expect(tutor.nextHintLevel()).toBe(3);
    core.close();
  });

  it('describes the hint ladder as used, available and locked levels', () => {
    expect(hintLadder(0)).toEqual([
      { level: 1, name: 'Conceptual hint', state: 'available' },
      { level: 2, name: 'Navigation hint', state: 'locked' },
      { level: 3, name: 'Debugging hint', state: 'locked' },
      { level: 4, name: 'Implementation guidance', state: 'locked' },
    ]);
    expect(hintLadder(3).map((s) => s.state)).toEqual(['used', 'used', 'used', 'available']);
    expect(hintLadder(4).map((s) => s.state)).toEqual(['used', 'used', 'used', 'used']);
    // Out-of-range input is clamped rather than producing a broken ladder.
    expect(hintLadder(-2).map((s) => s.state)).toEqual(hintLadder(0).map((s) => s.state));
    expect(hintLadder(9).map((s) => s.state)).toEqual(hintLadder(4).map((s) => s.state));
  });

  it('refuses to help in an unaided assessment session', async () => {
    const { core, session } = await setup({ type: 'timed' });
    const error = await core.tutorFor(session.id).ask({ kind: 'chat', question: 'help' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OaPracticeError);
    expect((error as OaPracticeError).code).toBe('AI_DISABLED');
    core.close();
  });

  it('never exposes evaluation or solution files through its tools', async () => {
    const { core, session } = await setup();
    const files = core.indexFor(session).listFiles().map((f) => f.path);
    expect(files.some((f) => f.includes('test_secret') || f.startsWith('solution/'))).toBe(false);
    expect(fs.existsSync(path.join(session.workspacePath, 'evaluation'))).toBe(false);
    core.close();
  });
});
