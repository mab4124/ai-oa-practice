// Copy the assets the extension needs at runtime into apps/vscode-extension/bundled:
// the built-in challenges, the Dockerfiles, the user-facing docs and the licence.
// During development (F5) the extension reads them from the repository root instead.
import { cpSync, existsSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extension = join(root, 'apps', 'vscode-extension');
const bundled = join(extension, 'bundled');

const SKIP = new Set(['build', '__pycache__', '.pytest_cache', 'node_modules', '.DS_Store']);
const filter = (source) => !SKIP.has(basename(source));

rmSync(bundled, { recursive: true, force: true });
mkdirSync(bundled, { recursive: true });
cpSync(join(root, 'challenges'), join(bundled, 'challenges'), { recursive: true, filter });
cpSync(join(root, 'docker'), join(bundled, 'docker'), { recursive: true, filter });
mkdirSync(join(bundled, 'docs'), { recursive: true });
for (const doc of ['OLLAMA_SETUP.md']) {
  const from = join(root, 'docs', doc);
  if (existsSync(from)) copyFileSync(from, join(bundled, 'docs', doc));
}
copyFileSync(join(root, 'LICENSE'), join(extension, 'LICENSE'));
copyFileSync(join(root, 'README.md'), join(extension, 'README.md'));
console.log(`Prepared extension assets in ${bundled}`);
