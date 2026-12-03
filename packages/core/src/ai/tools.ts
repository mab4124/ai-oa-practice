import type { ExecutionResult } from '../execution/results';
import { toCandidateView } from '../execution/results';
import type { RepositoryIndex, SearchHit, SymbolHit } from '../indexer/repositoryIndex';
import { OaPracticeError } from '../shared/errors';

/**
 * The complete set of operations the AI orchestrator can perform on a workspace.
 *
 * Every one of them is read-only. There is deliberately no write_file, apply_patch,
 * execute_shell, run_command or submit_solution: the capability does not exist, so no
 * prompt, model output or bug in response handling can make AI OA Practice modify candidate
 * files, run commands or submit on the candidate's behalf through the tutor.
 */
export const READ_ONLY_TOOL_NAMES = [
  'list_files',
  'read_file',
  'search_text',
  'find_symbols',
  'get_repository_tree',
  'get_visible_test_results',
  'get_candidate_diff',
] as const;
export type ReadOnlyToolName = (typeof READ_ONLY_TOOL_NAMES)[number];

/** Names that must never be added. A unit test asserts none of them exists. */
export const FORBIDDEN_TOOL_NAMES = ['write_file', 'apply_patch', 'execute_shell', 'run_arbitrary_command', 'submit_solution'] as const;

export interface ToolSources {
  index: RepositoryIndex;
  /** Latest visible test run. Evaluation-suite details are stripped before use. */
  latestResult: () => ExecutionResult | undefined;
  /** Unified diff of the candidate's changes, sensitive files removed. */
  candidateDiff: (paths?: string[]) => Promise<string>;
}

export class ReadOnlyRepositoryTools {
  constructor(private readonly sources: ToolSources) {}

  /** Introspection used by tests and documentation. */
  static names(): readonly ReadOnlyToolName[] {
    return READ_ONLY_TOOL_NAMES;
  }

  list_files(): string[] {
    return this.sources.index.listFiles().map((f) => f.path);
  }

  read_file(relPath: string, range?: { start?: number; end?: number }): { path: string; startLine: number; endLine: number; text: string; totalLines: number } {
    return this.sources.index.readFile(relPath, range);
  }

  search_text(query: string, limit = 40): SearchHit[] {
    return this.sources.index.searchText(query, limit);
  }

  find_symbols(query: string, limit = 60): SymbolHit[] {
    return this.sources.index.findSymbols(query, limit);
  }

  get_repository_tree(): string {
    return this.sources.index.tree();
  }

  get_visible_test_results(): ExecutionResult | undefined {
    const result = this.sources.latestResult();
    return result ? toCandidateView(result) : undefined;
  }

  get_candidate_diff(paths?: string[]): Promise<string> {
    return this.sources.candidateDiff(paths);
  }
}

/** Guard used by the orchestrator: anything not on the allowlist is refused. */
export function assertReadOnlyTool(name: string): asserts name is ReadOnlyToolName {
  if (!(READ_ONLY_TOOL_NAMES as readonly string[]).includes(name)) {
    throw new OaPracticeError('INVALID_INPUT', `"${name}" is not an available tutor tool. The tutor can only read the repository.`);
  }
}

/** Remove whole file sections for sensitive files from a unified diff. */
export function filterDiff(diff: string, isHidden: (path: string) => boolean): string {
  const sections = diff.split(/(?=^diff --git )/m);
  return sections
    .filter((section) => {
      const m = /^diff --git a\/(\S+) b\/(\S+)/.exec(section);
      return !m || (!isHidden(m[1] ?? '') && !isHidden(m[2] ?? ''));
    })
    .join('');
}
