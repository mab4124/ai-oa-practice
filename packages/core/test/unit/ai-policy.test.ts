import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TOOL_NAMES, READ_ONLY_TOOL_NAMES, ReadOnlyRepositoryTools, StreamGate, filterDiff, redactCode, validateResponse, type PolicyConfig } from '../../src/index';

const POLICY: PolicyConfig = { enabled: true, maxCodeBlockLines: 14, maxTotalCodeLines: 30, allowSolutionCode: false, pseudocodeAllowance: 6 };
const NAMES = new Set(['take', 'normalizeClientKey', 'get', 'Cache']);

const block = (lines: number, lang = 'js'): string => `\`\`\`${lang}\n${Array.from({ length: lines }, (_, i) => `const v${i} = ${i};`).join('\n')}\n\`\`\``;

describe('tutor response policy', () => {
  it('allows ordinary explanations with short code quotes', () => {
    const text = `The expiry check is in \`storage.py:20\`:\n\n\`\`\`python\nreturn now > self.expires_at\n\`\`\`\n\nThink about what happens when \`now\` equals the deadline.`;
    expect(validateResponse(text, POLICY, NAMES)).toEqual({ ok: true, violations: [] });
  });

  it('rejects large code blocks and too much code overall', () => {
    expect(validateResponse(block(20), POLICY, NAMES).violations.map((v) => v.rule)).toContain('code-block-too-long');
    expect(validateResponse([block(12), block(12), block(12)].join('\n\n'), POLICY, NAMES).violations.map((v) => v.rule)).toContain('too-much-code');
  });

  it('rejects unified diffs in any form', () => {
    const diff = 'Apply this:\n\n```diff\n--- a/src/x.js\n+++ b/src/x.js\n@@ -1,2 +1,2 @@\n-a\n+b\n```';
    expect(validateResponse(diff, POLICY, NAMES).violations.map((v) => v.rule)).toContain('unified-diff');
    expect(validateResponse('diff --git a/x b/x\n@@ -1 +1 @@', POLICY, NAMES).ok).toBe(false);
  });

  it('rejects a drop-in replacement of a function that exists in the repository', () => {
    const text = '```js\nfunction normalizeClientKey(value) {\n  if (typeof value === "number") return String(value);\n  if (typeof value !== "string") return undefined;\n  const t = value.trim();\n  return t || undefined;\n}\n```';
    expect(validateResponse(text, POLICY, NAMES).violations.map((v) => v.rule)).toContain('drop-in-function');
    // The same shape for a function the repository does not define is just an example.
    expect(validateResponse(text.replace('normalizeClientKey', 'exampleHelper'), POLICY, NAMES).ok).toBe(true);
  });

  it('rejects multi-file implementations', () => {
    const text = '### src/a.js\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n```\n### src/b.js\n```js\nconst e = 1;\nconst f = 2;\nconst g = 3;\nconst h = 4;\n```';
    expect(validateResponse(text, POLICY, NAMES).violations.map((v) => v.rule)).toContain('multi-file-implementation');
  });

  it('rejects references to evaluation or solution assets', () => {
    expect(validateResponse('Look at evaluation/test_eval_lru.py to see what is checked.', POLICY, NAMES).violations.map((v) => v.rule)).toContain('hidden-assets');
  });

  it('lifts size limits when a challenge allows solution code, but still blocks patches', () => {
    const relaxed = { ...POLICY, allowSolutionCode: true };
    expect(validateResponse(block(40), relaxed, NAMES).ok).toBe(true);
    expect(validateResponse('```diff\n@@ -1 +1 @@\n-a\n+b\n```', relaxed, NAMES).ok).toBe(false);
  });

  it('gives level-4 hints a little more room for pseudocode', () => {
    const pseudo = block(18, 'pseudocode');
    expect(validateResponse(pseudo, POLICY, NAMES).ok).toBe(false);
    expect(validateResponse(pseudo, POLICY, NAMES, { hintLevel: 4 }).ok).toBe(true);
  });

  it('can be disabled entirely', () => {
    expect(validateResponse(block(100), { ...POLICY, enabled: false }, NAMES).ok).toBe(true);
  });

  it('redacts offending code but keeps the prose', () => {
    const redacted = redactCode(`Here is the idea.\n\n${block(30)}\n\nCheck the boundary.`, POLICY, NAMES);
    expect(redacted).toContain('Here is the idea.');
    expect(redacted).toContain('Check the boundary.');
    expect(redacted).not.toContain('const v29');
  });

  it('holds back streamed code until the response is validated', () => {
    const out: string[] = [];
    const gate = new StreamGate((t) => out.push(t));
    for (const piece of ['The fix ', 'is about', ' order.\n``', '`js\nsecret();\n', '```\nDone', ' now.']) gate.push(piece);
    const shown = out.join('');
    expect(shown).toContain('The fix is about order.');
    expect(shown).not.toContain('secret');
    expect(shown).toContain('Done');
  });
});

describe('read-only tool boundary', () => {
  it('exposes only read-only tools', () => {
    expect(READ_ONLY_TOOL_NAMES).toEqual(['list_files', 'read_file', 'search_text', 'find_symbols', 'get_repository_tree', 'get_visible_test_results', 'get_candidate_diff']);
    for (const forbidden of FORBIDDEN_TOOL_NAMES) {
      expect(READ_ONLY_TOOL_NAMES as readonly string[]).not.toContain(forbidden);
      expect(forbidden in ReadOnlyRepositoryTools.prototype).toBe(false);
    }
    const methods = Object.getOwnPropertyNames(ReadOnlyRepositoryTools.prototype).filter((m) => m !== 'constructor');
    expect(methods.sort()).toEqual([...READ_ONLY_TOOL_NAMES].sort());
  });

  it('removes sensitive files from diffs', () => {
    const diff = 'diff --git a/.env b/.env\n+SECRET=1\ndiff --git a/src/a.js b/src/a.js\n+ok\n';
    const filtered = filterDiff(diff, (p) => p === '.env');
    expect(filtered).not.toContain('SECRET');
    expect(filtered).toContain('src/a.js');
  });
});
