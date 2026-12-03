import * as fs from 'node:fs';
import * as path from 'node:path';
import { OaPracticeError } from '../shared/errors';
import { isPathInside, resolveInside } from '../shared/paths';
import { PathFilter } from './exclusions';
import { extractImports, extractSymbols, fileKindOf, type FileKind, type SymbolInfo } from './symbols';

export interface IndexOptions {
  maxFileBytes: number;
  maxFiles: number;
  extraExcludes: string[];
}

export interface IndexedFile {
  path: string;
  kind: FileKind;
  size: number;
  mtimeMs: number;
  lineCount: number;
  symbols: SymbolInfo[];
  /** Workspace-relative files this file imports (resolved where possible). */
  imports: string[];
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

export interface SymbolHit extends SymbolInfo {
  path: string;
}

export interface Snippet {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
  /** Why the snippet was chosen (for debugging retrieval). */
  reason: string;
}

export interface IndexStats {
  files: number;
  symbols: number;
  skippedLarge: number;
  skippedBinary: number;
  truncated: boolean;
  /** Files re-read during the last update; unchanged files are not re-read. */
  reindexed: number;
}

const STOPWORDS = new Set(
  'the a an and or of to in is are was be this that it for on with as at by from how what why where when which does do did can could should would will i me my we you your our its into not no yes about explain show tell code file files function functions class method implemented implementation work works working there here than then have has had'.split(
    ' ',
  ),
);

/** Split identifiers and words into lowercase search terms ("cacheExpiry_ttl" -> cache, expiry, ttl). */
export function tokenize(text: string): string[] {
  const terms = new Set<string>();
  for (const word of text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
    const lower = word.toLowerCase();
    if (lower.length >= 3 && !STOPWORDS.has(lower)) terms.add(lower);
    for (const part of word.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_]+/)) {
      const p = part.toLowerCase();
      if (p.length >= 3 && !STOPWORDS.has(p)) terms.add(p);
    }
  }
  return [...terms];
}

const SUFFIXES = ['ations', 'ation', 'ings', 'ing', 'ions', 'ion', 'ers', 'er', 'ies', 'ied', 'es', 'ed', 'ly', 's'];

/** A crude stem so that "expiration", "expired" and "expires" all match "expir". */
export function stem(term: string): string {
  for (const suffix of SUFFIXES) {
    if (term.length - suffix.length >= 4 && term.endsWith(suffix)) return term.slice(0, -suffix.length);
  }
  return term;
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8000));
  return sample.includes(0);
}

/**
 * A lightweight, incremental index of one workspace: file list, per-file symbols, import
 * relationships and line-aware text search. It never leaves the workspace root, never
 * follows symlinks, and skips excluded, sensitive, binary and oversized files.
 * It has no dependency on Ollama, so navigation works without AI.
 */
export class RepositoryIndex {
  readonly root: string;
  private readonly filter: PathFilter;
  private readonly files = new Map<string, IndexedFile>();
  private readonly contents = new Map<string, string>();
  private lastStats: IndexStats = { files: 0, symbols: 0, skippedLarge: 0, skippedBinary: 0, truncated: false, reindexed: 0 };

  constructor(
    root: string,
    private readonly options: IndexOptions,
  ) {
    this.root = path.resolve(root);
    this.filter = new PathFilter({ extra: options.extraExcludes });
  }

  get pathFilter(): PathFilter {
    return this.filter;
  }

  stats(): IndexStats {
    return { ...this.lastStats };
  }

  /** Scan the workspace, re-reading only files whose size or mtime changed. */
  update(): IndexStats {
    const seen = new Set<string>();
    let skippedLarge = 0;
    let skippedBinary = 0;
    let reindexed = 0;
    let truncated = false;

    const walk = (dir: string, rel: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (truncated) return;
        if (entry.isSymbolicLink()) continue;
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!this.filter.isExcludedDir(entry.name, childRel)) walk(abs, childRel);
          continue;
        }
        if (!entry.isFile() || this.filter.isExcluded(childRel) || !this.filter.isTextCandidate(childRel)) continue;
        if (seen.size >= this.options.maxFiles) {
          truncated = true;
          return;
        }
        let stat: fs.Stats;
        try {
          stat = fs.statSync(abs);
        } catch {
          continue;
        }
        if (stat.size > this.options.maxFileBytes) {
          skippedLarge++;
          continue;
        }
        const existing = this.files.get(childRel);
        if (existing && existing.size === stat.size && existing.mtimeMs === stat.mtimeMs) {
          seen.add(childRel);
          continue;
        }
        const buffer = fs.readFileSync(abs);
        if (looksBinary(buffer)) {
          skippedBinary++;
          continue;
        }
        const text = buffer.toString('utf8');
        const kind = fileKindOf(childRel);
        this.contents.set(childRel, text);
        this.files.set(childRel, {
          path: childRel,
          kind,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          lineCount: text.split('\n').length,
          symbols: extractSymbols(kind, text),
          imports: extractImports(kind, text),
        });
        seen.add(childRel);
        reindexed++;
      }
    };
    walk(this.root, '');

    for (const key of [...this.files.keys()]) {
      if (!seen.has(key)) {
        this.files.delete(key);
        this.contents.delete(key);
      }
    }
    for (const file of this.files.values()) file.imports = file.imports.map((spec) => this.resolveImport(file, spec));

    this.lastStats = {
      files: this.files.size,
      symbols: [...this.files.values()].reduce((n, f) => n + f.symbols.length, 0),
      skippedLarge,
      skippedBinary,
      truncated,
      reindexed,
    };
    return this.stats();
  }

  private resolveImport(file: IndexedFile, spec: string): string {
    if (this.files.has(spec)) return spec;
    const dir = path.posix.dirname(file.path);
    const candidates: string[] = [];
    if (file.kind === 'javascript' || file.kind === 'typescript') {
      if (!spec.startsWith('.')) return spec;
      const base = path.posix.normalize(path.posix.join(dir, spec));
      candidates.push(base, `${base}.js`, `${base}.ts`, `${base}.mjs`, `${base}.cjs`, `${base}/index.js`, `${base}/index.ts`);
    } else if (file.kind === 'python') {
      const dots = /^\.+/.exec(spec)?.[0].length ?? 0;
      const modulePath = spec.slice(dots).split('.').filter(Boolean).join('/');
      let base = dots > 0 ? dir : '';
      for (let i = 1; i < dots; i++) base = path.posix.dirname(base);
      const joined = path.posix.join(base, modulePath);
      candidates.push(`${joined}.py`, `${joined}/__init__.py`);
    } else if (file.kind === 'cpp') {
      candidates.push(path.posix.normalize(path.posix.join(dir, spec)));
      for (const known of this.files.keys()) if (known.endsWith(`/${spec}`) || known === spec) candidates.push(known);
    }
    return candidates.find((c) => this.files.has(c)) ?? spec;
  }

  private ensure(): void {
    if (this.files.size === 0) this.update();
  }

  // ------------------------------------------------------------------ queries

  listFiles(): IndexedFile[] {
    this.ensure();
    return [...this.files.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  getFile(relPath: string): IndexedFile | undefined {
    this.ensure();
    return this.files.get(relPath.split(path.sep).join('/'));
  }

  /** Files that import `relPath`. */
  importersOf(relPath: string): string[] {
    this.ensure();
    return this.listFiles()
      .filter((f) => f.imports.includes(relPath))
      .map((f) => f.path);
  }

  /** A compact directory tree of indexed files. */
  tree(maxEntries = 400): string {
    const files = this.listFiles().map((f) => f.path);
    const lines: string[] = [];
    let previous: string[] = [];
    for (const file of files.slice(0, maxEntries)) {
      const parts = file.split('/');
      let common = 0;
      while (common < parts.length - 1 && previous[common] === parts[common]) common++;
      for (let i = common; i < parts.length - 1; i++) lines.push(`${'  '.repeat(i)}${parts[i]}/`);
      lines.push(`${'  '.repeat(parts.length - 1)}${parts[parts.length - 1]}`);
      previous = parts;
    }
    if (files.length > maxEntries) lines.push(`... ${files.length - maxEntries} more files`);
    return lines.join('\n');
  }

  /**
   * Read a workspace file, optionally a line range (1-based, inclusive). Excluded and
   * sensitive files, paths outside the workspace and symlinks that escape it are refused.
   */
  readFile(relPath: string, range?: { start?: number; end?: number }): { path: string; startLine: number; endLine: number; text: string; totalLines: number } {
    const normalized = relPath.split(path.sep).join('/').replace(/^\.\//, '');
    const abs = resolveInside(this.root, normalized, 'file');
    if (!isPathInside(abs, this.root) || this.filter.isExcluded(normalized)) {
      throw new OaPracticeError('PATH_OUTSIDE_ROOT', `The tutor is not allowed to read ${normalized}.`);
    }
    let text = this.contents.get(normalized);
    if (text === undefined) {
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new OaPracticeError('INVALID_INPUT', `No such file: ${normalized}`);
      const buffer = fs.readFileSync(abs);
      if (buffer.length > this.options.maxFileBytes || looksBinary(buffer)) {
        throw new OaPracticeError('INVALID_INPUT', `${normalized} is binary or too large to read.`);
      }
      text = buffer.toString('utf8');
    }
    const lines = text.split('\n');
    const start = Math.max(1, range?.start ?? 1);
    const end = Math.min(lines.length, range?.end ?? lines.length);
    return { path: normalized, startLine: start, endLine: end, text: lines.slice(start - 1, end).join('\n'), totalLines: lines.length };
  }

  /** Case-insensitive literal search across indexed files. */
  searchText(query: string, limit = 50): SearchHit[] {
    this.ensure();
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const hits: SearchHit[] = [];
    for (const file of this.listFiles()) {
      const lines = (this.contents.get(file.path) ?? '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.toLowerCase().includes(needle)) {
          hits.push({ path: file.path, line: i + 1, text: lines[i]!.trim().slice(0, 200) });
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }

  /** Symbols whose name contains `query` (case-insensitive); all symbols when empty. */
  findSymbols(query = '', limit = 100): SymbolHit[] {
    this.ensure();
    const needle = query.trim().toLowerCase();
    const out: SymbolHit[] = [];
    for (const file of this.listFiles()) {
      for (const symbol of file.symbols) {
        if (symbol.kind === 'heading' && needle === '') continue;
        if (!needle || symbol.name.toLowerCase().includes(needle)) out.push({ ...symbol, path: file.path });
      }
    }
    out.sort((a, b) => {
      const exactA = a.name.toLowerCase() === needle ? 0 : 1;
      const exactB = b.name.toLowerCase() === needle ? 0 : 1;
      return exactA - exactB || a.path.localeCompare(b.path) || a.line - b.line;
    });
    return out.slice(0, limit);
  }

  /** Names of every function, method and class defined in the workspace. */
  definedNames(): Set<string> {
    this.ensure();
    const names = new Set<string>();
    for (const file of this.files.values()) {
      for (const symbol of file.symbols) if (symbol.kind !== 'heading' && symbol.kind !== 'key') names.add(symbol.name);
    }
    return names;
  }

  /**
   * Relevance-ranked snippets for a natural-language question, within a character budget.
   * Scoring is lexical: path matches, symbol-name matches and term frequency, with a bonus
   * for files named in `preferPaths` (open editor, changed files, failing test files).
   */
  retrieve(question: string, options: { budgetChars: number; preferPaths?: string[]; contextLines?: number; maxSnippets?: number }): Snippet[] {
    this.ensure();
    const terms = [...new Set(tokenize(question).map(stem))];
    const prefer = new Set(options.preferPaths ?? []);
    const contextLines = options.contextLines ?? 6;
    const scored: { file: IndexedFile; score: number; lines: number[]; reason: string[] }[] = [];

    // Inverse document frequency: a term found in nearly every file (often the project
    // name) says little about which file is relevant.
    const fileCount = Math.max(1, this.files.size);
    const idf = new Map<string, number>();
    for (const term of terms) {
      let df = 0;
      for (const file of this.files.values()) {
        if (file.path.toLowerCase().includes(term) || (this.contents.get(file.path) ?? '').toLowerCase().includes(term)) df++;
      }
      idf.set(term, Math.log(1 + fileCount / Math.max(1, df)));
    }

    for (const file of this.files.values()) {
      const text = this.contents.get(file.path) ?? '';
      const lower = text.toLowerCase();
      const pathLower = file.path.toLowerCase();
      let score = 0;
      const reason: string[] = prefer.has(file.path) ? ['in focus'] : [];
      const lineScores = new Map<number, number>();
      const bump = (line: number, by: number): void => {
        lineScores.set(line, (lineScores.get(line) ?? 0) + by);
      };
      for (const term of terms) {
        const weight = idf.get(term) ?? 1;
        if (path.posix.basename(pathLower).includes(term)) {
          score += 3 * weight;
          reason.push(`path:${term}`);
        }
        for (const symbol of file.symbols) {
          if (symbol.name.toLowerCase().includes(term)) {
            score += (symbol.kind === 'heading' ? 0.5 : 2) * weight;
            bump(symbol.line, 2 * weight);
          }
        }
        let from = 0;
        let count = 0;
        while (count < 25) {
          const at = lower.indexOf(term, from);
          if (at === -1) break;
          count++;
          from = at + term.length;
          bump(lower.slice(0, at).split('\n').length, weight);
        }
        if (count > 0) {
          score += Math.log2(1 + Math.min(count, 25)) * weight;
          reason.push(`text:${term}x${count}`);
        }
      }
      // "Where is X implemented?" is about source code; tests rank a little lower unless in focus.
      if (/(^|\/)(tests?|spec|__tests__)\//.test(pathLower) || /(^|\/)(test_[^/]+|[^/]+[._-](test|spec)\.\w+)$/.test(pathLower)) score *= 0.6;
      if (prefer.has(file.path)) score += 6;
      // The best lines first: they decide which windows of a large file are shown.
      const lines = [...lineScores.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([line]) => line);
      if (score > 0) scored.push({ file, score, lines, reason });
    }
    scored.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));

    // Broad questions ("how does this work?") may match nothing lexically. Fall back to the
    // README and the files that define the most symbols, so the model still sees real code.
    if (scored.length === 0 || scored.every((s) => s.reason.length === 0)) {
      const fallback = [...this.files.values()]
        .filter((f) => !scored.some((s) => s.file.path === f.path))
        .sort((a, b) => {
          const readme = (f: IndexedFile): number => (/^readme/i.test(path.posix.basename(f.path)) ? 1 : 0);
          return readme(b) - readme(a) || b.symbols.length - a.symbols.length || a.path.localeCompare(b.path);
        });
      for (const file of fallback) scored.push({ file, score: 0, lines: [], reason: ['overview'] });
    }

    // Candidate windows per file, best window first. Small files are one whole window.
    const candidates = scored.slice(0, 20).map((entry) => {
      const lines = (this.contents.get(entry.file.path) ?? '').split('\n');
      const windows: [number, number][] = [];
      if (lines.length <= 40 || entry.lines.length === 0) {
        windows.push([1, Math.min(lines.length, 60)]);
      } else {
        for (const line of entry.lines.slice(0, 4)) {
          const start = Math.max(1, line - contextLines);
          const end = Math.min(lines.length, line + contextLines);
          if (!windows.some(([s, e]) => start <= e && end >= s)) windows.push([start, end]);
        }
      }
      return { entry, lines, windows };
    });

    // Round-robin: the best window of every relevant file before any second window, so
    // one large file cannot use up the whole budget.
    const snippets: Snippet[] = [];
    const maxSnippets = options.maxSnippets ?? 12;
    let used = 0;
    for (let round = 0; round < 4; round++) {
      for (const { entry, lines, windows } of candidates) {
        const window = windows[round];
        if (!window || snippets.length >= maxSnippets) continue;
        const [start, end] = window;
        const text = lines.slice(start - 1, end).join('\n');
        if (used + text.length > options.budgetChars) {
          if (snippets.length === 0) {
            snippets.push({ path: entry.file.path, startLine: start, endLine: end, text: text.slice(0, options.budgetChars), reason: entry.reason.join(', ') });
            return snippets;
          }
          continue; // a smaller window from another file may still fit
        }
        used += text.length;
        snippets.push({ path: entry.file.path, startLine: start, endLine: end, text, reason: entry.reason.join(', ') });
      }
    }
    // Present snippets grouped by file and in line order.
    const order = new Map(candidates.map((c, i) => [c.entry.file.path, i]));
    return snippets.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || a.startLine - b.startLine);
  }
}
