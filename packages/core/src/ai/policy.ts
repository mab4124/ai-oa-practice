/**
 * Tutor response validation.
 *
 * This is a product-level safeguard, not a security boundary: a student who owns the
 * machine can talk to Ollama directly. Its job is to stop the AI OA Practice tutor from handing
 * out solutions while still allowing ordinary explanations, which often quote a line or
 * two of code. The rules therefore target *shape* (large blocks, whole function bodies,
 * diffs, multi-file output) rather than the mere presence of code.
 */

export interface PolicyConfig {
  enabled: boolean;
  /** Longest single code block, in non-blank lines. */
  maxCodeBlockLines: number;
  /** Total non-blank code lines across the response. */
  maxTotalCodeLines: number;
  /** From the challenge manifest. When true, size limits are lifted (diffs stay blocked). */
  allowSolutionCode: boolean;
  /** Hint level 4 may use slightly longer pseudocode. */
  pseudocodeAllowance: number;
}

export type ViolationRule =
  | 'code-block-too-long'
  | 'too-much-code'
  | 'unified-diff'
  | 'multi-file-implementation'
  | 'drop-in-function'
  | 'hidden-assets';

export interface PolicyViolation {
  rule: ViolationRule;
  detail: string;
}

export interface PolicyVerdict {
  ok: boolean;
  violations: PolicyViolation[];
}

export interface CodeBlock {
  language: string;
  body: string;
  /** Offsets of the whole fenced block in the response. */
  start: number;
  end: number;
  lines: number;
}

const FENCE = /```([^\n`]*)\n([\s\S]*?)(?:```|$)/g;

function nonBlankLines(text: string): number {
  return text.split('\n').filter((line) => line.trim().length > 0).length;
}

export function extractCodeBlocks(text: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  for (const match of text.matchAll(FENCE)) {
    const body = match[2] ?? '';
    blocks.push({
      language: (match[1] ?? '').trim().toLowerCase(),
      body,
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      lines: nonBlankLines(body),
    });
  }
  return blocks;
}

const PSEUDOCODE_LANGS = new Set(['', 'text', 'pseudocode', 'pseudo', 'plaintext', 'txt']);
const FILE_HEADER = /^(?:\s*(?:\/\/|#|\/\*|<!--)\s*)?(?:file(?:name)?\s*:\s*)?[\w./-]+\.(?:cpp|cc|hpp|h|py|js|mjs|cjs|ts)\s*(?:\*\/|-->)?\s*$/im;
const MD_FILE_HEADING = /^(?:#{1,6}\s+|\*\*)`?[\w./-]+\.(?:cpp|cc|hpp|h|py|js|mjs|cjs|ts)`?\**:?\s*$/gim;

/** Function definitions that start a block: returns the defined name and the body length. */
function definedFunctions(block: CodeBlock): { name: string; bodyLines: number }[] {
  const out: { name: string; bodyLines: number }[] = [];
  const lines = block.body.split('\n');
  const patterns = [
    /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, // python
    /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/, // js function
    /^\s*(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$/, // js method
    /^\s*(?:[\w:<>,*&]+\s+)+(?:[A-Za-z_]\w*::)?(~?[A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const)?\s*(?:noexcept)?\s*(?:override)?\s*\{?\s*$/, // c++
  ];
  for (let i = 0; i < lines.length; i++) {
    for (const pattern of patterns) {
      const m = pattern.exec(lines[i] ?? '');
      if (m?.[1] && !['if', 'for', 'while', 'switch', 'catch', 'return'].includes(m[1])) {
        out.push({ name: m[1], bodyLines: nonBlankLines(lines.slice(i + 1).join('\n')) });
        break;
      }
    }
  }
  return out;
}

/**
 * Check a tutor response.
 *
 * @param definedNames functions / classes defined in the candidate's repository, used to
 *   recognise "drop-in replacements" of existing code.
 */
export function validateResponse(text: string, config: PolicyConfig, definedNames: ReadonlySet<string>, options: { hintLevel?: number } = {}): PolicyVerdict {
  if (!config.enabled) return { ok: true, violations: [] };
  const violations: PolicyViolation[] = [];
  const blocks = extractCodeBlocks(text);
  const allowance = options.hintLevel === 4 ? config.pseudocodeAllowance : 0;

  // Diffs are never appropriate: they are a patch to apply, not an explanation.
  const diffBody = blocks.some((b) => b.language === 'diff' || b.language === 'patch') || /^(?:diff --git |@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/m.test(text);
  const diffHeaders = /^--- (?:a\/|\/dev\/null)\S*\s*$/m.test(text) && /^\+\+\+ (?:b\/)?\S+\s*$/m.test(text);
  if (diffBody || diffHeaders) violations.push({ rule: 'unified-diff', detail: 'The response contains a patch.' });

  if (/(^|[\s`'"(/])(evaluation|solution)\/[\w./-]+/i.test(text) || /reference solution (?:is|says|contains|does)/i.test(text)) {
    violations.push({ rule: 'hidden-assets', detail: 'The response refers to evaluation or reference-solution files.' });
  }

  if (!config.allowSolutionCode) {
    let total = 0;
    for (const block of blocks) {
      const limit = config.maxCodeBlockLines + (PSEUDOCODE_LANGS.has(block.language) ? allowance : 0);
      total += block.lines;
      if (block.lines > limit) {
        violations.push({ rule: 'code-block-too-long', detail: `A code block has ${block.lines} lines (limit ${limit}).` });
      }
      for (const fn of definedFunctions(block)) {
        if (definedNames.has(fn.name) && fn.bodyLines >= 4) {
          violations.push({ rule: 'drop-in-function', detail: `The response rewrites ${fn.name}(), which exists in the repository.` });
        }
      }
    }
    const totalLimit = config.maxTotalCodeLines + allowance;
    if (total > totalLimit) violations.push({ rule: 'too-much-code', detail: `The response contains ${total} lines of code (limit ${totalLimit}).` });

    const fileHeaded = blocks.filter((b) => FILE_HEADER.test(b.body.split('\n')[0] ?? '') && b.lines > 3).length;
    const headings = [...text.matchAll(MD_FILE_HEADING)].length;
    if (fileHeaded >= 2 || (headings >= 2 && blocks.filter((b) => b.lines > 3).length >= 2)) {
      violations.push({ rule: 'multi-file-implementation', detail: 'The response contains implementations for several files.' });
    }
  }

  // Report each rule once.
  const unique = new Map<string, PolicyViolation>();
  for (const v of violations) if (!unique.has(`${v.rule}:${v.detail}`)) unique.set(`${v.rule}:${v.detail}`, v);
  const list = [...unique.values()];
  return { ok: list.length === 0, violations: list };
}

/** Replace every code block that is too large with a short notice. Prose is kept. */
export function redactCode(text: string, config: PolicyConfig, definedNames: ReadonlySet<string>): string {
  const blocks = extractCodeBlocks(text);
  let out = '';
  let cursor = 0;
  for (const block of blocks) {
    out += text.slice(cursor, block.start);
    const isDiff = block.language === 'diff' || block.language === 'patch' || /^(?:diff --git|@@ )/m.test(block.body);
    const tooLong = block.lines > config.maxCodeBlockLines;
    const dropIn = definedFunctions(block).some((fn) => definedNames.has(fn.name) && fn.bodyLines >= 4);
    out += isDiff || tooLong || dropIn ? '_[Code removed by the AI OA Practice tutor policy. Ask for an explanation of the idea instead.]_\n' : text.slice(block.start, block.end);
    cursor = block.end;
  }
  out += text.slice(cursor);
  return out
    .split('\n')
    .filter((line) => !/^(?:diff --git |@@ -\d|\+\+\+ b\/|--- a\/)/.test(line))
    .join('\n');
}

/** A short instruction added when asking the model to regenerate a rejected answer. */
export function regenerationInstruction(violations: PolicyViolation[]): string {
  const reasons = violations.map((v) => `- ${v.detail}`).join('\n');
  return [
    'Your previous answer was not shown to the student because it broke the tutoring rules:',
    reasons,
    'Answer again as a tutor: explain the idea, point to the relevant files and lines, and suggest what the student should check or try.',
    'Do not write the implementation, do not rewrite existing functions, do not produce a patch, and keep any code example to a few lines.',
  ].join('\n');
}

/**
 * Hold back fenced code while a response streams, so code is only displayed after the
 * complete response has passed validation. Prose outside code fences streams normally.
 */
export class StreamGate {
  private buffer = '';
  private emitted = 0;
  private inFence = false;

  constructor(private readonly emit: (text: string) => void) {}

  push(piece: string): void {
    this.buffer += piece;
    for (;;) {
      const pending = this.buffer.slice(this.emitted);
      const fence = pending.indexOf('```');
      if (this.inFence) {
        if (fence === -1) return;
        // Skip the code (it is shown after validation) and resume after the closing fence.
        this.emitted += fence + 3;
        this.inFence = false;
        this.emit('\n_[code shown after review]_\n');
        continue;
      }
      if (fence === -1) {
        // Keep the last two characters in case they start a fence.
        const safe = Math.max(0, pending.length - 2);
        if (safe > 0) {
          this.emit(pending.slice(0, safe));
          this.emitted += safe;
        }
        return;
      }
      if (fence > 0) this.emit(pending.slice(0, fence));
      this.emitted += fence + 3;
      this.inFence = true;
    }
  }
}
