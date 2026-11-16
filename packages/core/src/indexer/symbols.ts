import * as path from 'node:path';

export type FileKind = 'cpp' | 'python' | 'javascript' | 'typescript' | 'json' | 'yaml' | 'markdown' | 'cmake' | 'text';

export type SymbolKind = 'class' | 'struct' | 'function' | 'method' | 'namespace' | 'enum' | 'heading' | 'key';

export interface SymbolInfo {
  name: string;
  kind: SymbolKind;
  /** 1-based line number of the definition. */
  line: number;
  /** Enclosing class for methods, when known. */
  container?: string;
}

export function fileKindOf(relPath: string): FileKind {
  const name = path.posix.basename(relPath);
  if (name === 'CMakeLists.txt' || name.endsWith('.cmake')) return 'cmake';
  const ext = path.posix.extname(name).toLowerCase();
  if (['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx', '.ipp'].includes(ext)) return 'cpp';
  if (ext === '.py' || ext === '.pyi') return 'python';
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(ext)) return 'javascript';
  if (['.ts', '.mts', '.cts', '.tsx'].includes(ext)) return 'typescript';
  if (ext === '.json') return 'json';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  return 'text';
}

const CPP_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'catch', 'sizeof', 'decltype', 'static_assert', 'alignof', 'new', 'delete', 'throw', 'do', 'else', 'case', 'using', 'typedef', 'requires']);
const JS_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'catch', 'function', 'typeof', 'new', 'await', 'do', 'else', 'super', 'constructor']);

function extractCpp(lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  lines.forEach((raw, index) => {
    const line = raw.replace(/\/\/.*$/, '');
    const lineNo = index + 1;
    let m = /^\s*namespace\s+([A-Za-z_][\w:]*)\s*\{?/.exec(line);
    if (m?.[1]) {
      out.push({ name: m[1], kind: 'namespace', line: lineNo });
      return;
    }
    m = /^\s*(?:template\s*<[^>]*>\s*)?(class|struct)\s+([A-Za-z_]\w*)(?:\s+final)?\s*(?::[^;{]*)?\{?\s*$/.exec(line);
    if (m?.[2]) {
      out.push({ name: m[2], kind: m[1] === 'class' ? 'class' : 'struct', line: lineNo });
      return;
    }
    m = /^\s*enum(?:\s+class)?\s+([A-Za-z_]\w*)/.exec(line);
    if (m?.[1]) {
      out.push({ name: m[1], kind: 'enum', line: lineNo });
      return;
    }
    // Out-of-line member definitions: `ReturnType Class::method(args) ... {`
    m = /^\s*(?:[\w:<>,*&\s]+?\s+)?([A-Za-z_]\w*)::(~?[A-Za-z_]\w*)\s*\([^;]*$/.exec(line);
    if (m?.[1] && m[2] && !CPP_KEYWORDS.has(m[2])) {
      out.push({ name: m[2], kind: 'method', line: lineNo, container: m[1] });
      return;
    }
    // Free functions and in-class declarations: `type name(args)` at the start of a line.
    m = /^\s*(?:(?:static|inline|virtual|constexpr|explicit|friend|extern|\[\[nodiscard\]\])\s+)*[\w:<>,*&]+(?:\s+[\w:<>,*&]+)*\s+[*&]*([A-Za-z_]\w*)\s*\([^)]*\)?\s*(?:const)?\s*(?:noexcept)?\s*(?:override)?\s*(?:=\s*\w+)?\s*[;{]?\s*$/.exec(line);
    if (m?.[1] && !CPP_KEYWORDS.has(m[1]) && !/^\s*(return|else|case)\b/.test(line)) {
      out.push({ name: m[1], kind: 'function', line: lineNo });
    }
  });
  return out;
}

function extractPython(lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  const classStack: { name: string; indent: number }[] = [];
  lines.forEach((line, index) => {
    const indent = line.length - line.trimStart().length;
    if (line.trim() && !line.trim().startsWith('#')) {
      while (classStack.length > 0 && indent <= classStack[classStack.length - 1]!.indent) classStack.pop();
    }
    let m = /^(\s*)class\s+([A-Za-z_]\w*)/.exec(line);
    if (m?.[2]) {
      out.push({ name: m[2], kind: 'class', line: index + 1, container: classStack[classStack.length - 1]?.name });
      classStack.push({ name: m[2], indent });
      return;
    }
    m = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(line);
    if (m?.[2]) {
      const container = classStack[classStack.length - 1]?.name;
      out.push({ name: m[2], kind: container ? 'method' : 'function', line: index + 1, container });
    }
  });
  return out;
}

function extractJs(lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  let currentClass: { name: string; depth: number } | undefined;
  let depth = 0;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\/\/.*$/, '');
    const lineNo = index + 1;
    let m = /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (m?.[1]) {
      out.push({ name: m[1], kind: 'class', line: lineNo });
      currentClass = { name: m[1], depth };
    } else if ((m = /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/.exec(line))?.[1]) {
      out.push({ name: m[1], kind: 'function', line: lineNo });
    } else if ((m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.exec(line))?.[1]) {
      out.push({ name: m[1], kind: 'function', line: lineNo });
    } else if ((m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/.exec(line))?.[1]) {
      out.push({ name: m[1], kind: 'function', line: lineNo });
    } else if (currentClass && (m = /^\s*(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?([A-Za-z_$#][\w$]*)\s*\([^)]*\)\s*\{/.exec(line))?.[1] && !JS_KEYWORDS.has(m[1])) {
      out.push({ name: m[1], kind: 'method', line: lineNo, container: currentClass.name });
    } else if (currentClass && /^\s*constructor\s*\(/.test(line)) {
      out.push({ name: 'constructor', kind: 'method', line: lineNo, container: currentClass.name });
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (currentClass && depth <= currentClass.depth) currentClass = undefined;
      }
    }
  });
  return out;
}

function extractMarkdown(lines: string[]): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  let inFence = false;
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) return;
    const m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m?.[2]) out.push({ name: m[2], kind: 'heading', line: index + 1 });
  });
  return out;
}

export function extractSymbols(kind: FileKind, text: string): SymbolInfo[] {
  const lines = text.split(/\r?\n/);
  switch (kind) {
    case 'cpp':
      return extractCpp(lines);
    case 'python':
      return extractPython(lines);
    case 'javascript':
    case 'typescript':
      return extractJs(lines);
    case 'markdown':
      return extractMarkdown(lines);
    default:
      return [];
  }
}

/** Workspace-relative import targets referenced by a file (best effort, resolved later). */
export function extractImports(kind: FileKind, text: string): string[] {
  const out = new Set<string>();
  const add = (value: string | undefined): void => {
    if (value) out.add(value);
  };
  if (kind === 'cpp') {
    for (const m of text.matchAll(/^\s*#\s*include\s+"([^"]+)"/gm)) add(m[1]);
  } else if (kind === 'python') {
    for (const m of text.matchAll(/^\s*from\s+([.\w]+)\s+import\b/gm)) add(m[1]);
    for (const m of text.matchAll(/^\s*import\s+([\w.]+)/gm)) add(m[1]);
  } else if (kind === 'javascript' || kind === 'typescript') {
    for (const m of text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1]);
    for (const m of text.matchAll(/^\s*import\s+(?:[^'"]*\s+from\s+)?['"]([^'"]+)['"]/gm)) add(m[1]);
  }
  return [...out];
}
