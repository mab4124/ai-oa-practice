// Build a production bundle and package the VS Code extension as a VSIX.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extension = join(root, 'apps', 'vscode-extension');

function run(command, args, cwd) {
  // Only npx needs a shell on Windows (it is a .cmd file); node is run directly so paths
  // with spaces such as "C:\Program Files\nodejs\node.exe" are passed safely.
  const viaShell = process.platform === 'win32' && command === 'npx';
  const quoted = viaShell ? args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args;
  const result = spawnSync(command, quoted, { cwd, stdio: 'inherit', shell: viaShell });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, [join(root, 'scripts', 'bundle.mjs'), '--production'], root);
run(process.execPath, [join(root, 'scripts', 'prepare-extension.mjs')], root);

const { version } = JSON.parse(readFileSync(join(extension, 'package.json'), 'utf8'));
const out = join(root, `ai-oa-practice-${version}.vsix`);
// The extension is fully bundled, so node_modules are not packaged.
run('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '--out', out], extension);
console.log(`\nPackaged ${out}\nInstall with: code --install-extension ${out}`);
