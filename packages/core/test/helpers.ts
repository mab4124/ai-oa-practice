import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A temporary directory removed after the test file finishes. */
export function tempDir(prefix = 'rj-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const tempDirs: string[] = [];
export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

/** A minimal but valid challenge bundle for tests that do not need a real one. */
export function makeChallengeBundle(root: string, overrides: Record<string, string> = {}): string {
  const dir = path.join(root, 'demo');
  writeFiles(dir, {
    'challenge.yaml': [
      'id: demo-challenge',
      'title: Demo Challenge',
      'language: python',
      'difficulty: easy',
      'category: bug-fixing',
      'estimated_minutes: 15',
      'summary: A small demo challenge used by the unit tests.',
      'description: problem.md',
      'requirements:',
      '  - Make the demo work.',
      'starter_directory: starter/',
      'visible_tests_directory: starter/tests/',
      'evaluation_tests_directory: evaluation/',
      'reference_solution_directory: solution/',
      'runner:',
      '  profile: python-pytest',
      '',
    ].join('\n'),
    'problem.md': '# Demo\n\nFix it.\n',
    'starter/demo/__init__.py': '',
    'starter/demo/core.py': 'def add(a, b):\n    return a - b\n',
    'starter/tests/test_core.py': 'from demo.core import add\n\ndef test_add():\n    assert add(1, 2) == 3\n',
    'evaluation/test_secret.py': 'def test_hidden_edge_case():\n    assert True\n',
    'solution/demo/core.py': 'def add(a, b):\n    return a + b\n',
    ...overrides,
  });
  return dir;
}
