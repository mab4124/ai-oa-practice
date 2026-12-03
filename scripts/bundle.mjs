// Bundles the CLI and the VS Code extension with esbuild.
//
// @ai-oa-practice/core is consumed as TypeScript source and bundled into each app, so there is
// no separate build step for it. The SQLite WebAssembly binary is copied next to each
// bundle because the driver loads it from its own directory at runtime.
import { build, context } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const wasmSource = join(dirname(require.resolve('node-sqlite3-wasm')), 'node-sqlite3-wasm.wasm');

function copyWasm(outdir) {
  mkdirSync(outdir, { recursive: true });
  copyFileSync(wasmSource, join(outdir, 'node-sqlite3-wasm.wasm'));
}

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: production ? false : 'linked',
  minify: production,
  logLevel: 'info',
  legalComments: 'none',
};

const targets = [
  {
    name: 'cli',
    entry: join(root, 'apps/cli/src/main.ts'),
    outfile: join(root, 'apps/cli/dist/oa-practice.cjs'),
    options: { banner: { js: '#!/usr/bin/env node' } },
  },
  {
    name: 'extension',
    entry: join(root, 'apps/vscode-extension/src/extension.ts'),
    outfile: join(root, 'apps/vscode-extension/dist/extension.js'),
    options: { external: ['vscode'] },
  },
].filter((target) => existsSync(target.entry));

for (const target of targets) {
  const options = { ...common, ...target.options, entryPoints: [target.entry], outfile: target.outfile };
  copyWasm(dirname(target.outfile));
  if (watch) {
    const ctx = await context(options);
    await ctx.watch();
  } else {
    await build(options);
  }
}

if (watch) console.log('Watching for changes...');
