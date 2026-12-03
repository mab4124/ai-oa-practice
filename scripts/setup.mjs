// One-time local setup: build the bundles, create the database, build the Docker
// execution images (needs network access once) and print the doctor report.
//
//   npm run setup            full setup
//   npm run setup -- --skip-images
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'apps', 'cli', 'dist', 'oa-practice.cjs');
const skipImages = process.argv.includes('--skip-images');

function step(title, command, args) {
  console.log(`\n==> ${title}`);
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  return result.status === 0;
}

if (!step('Bundling the CLI and the VS Code extension', process.execPath, [join(root, 'scripts', 'bundle.mjs')])) process.exit(1);
if (!step('Creating the local database', process.execPath, [cli, 'db', 'migrate'])) process.exit(1);

let imagesOk = true;
if (!skipImages) {
  imagesOk = step('Building the Docker execution images (C++, Python, Node.js)', process.execPath, [cli, 'images', 'build']);
  if (!imagesOk) console.log('\nThe images could not be built. Start Docker and run "npm run docker:build" later; everything else works without them.');
}

step('Checking dependencies', process.execPath, [cli, 'doctor']);
console.log('\nSetup finished. Open this folder in VS Code and press F5 to launch AI OA Practice, or install the VSIX with "npm run package".');
process.exit(imagesOk ? 0 : 2);
