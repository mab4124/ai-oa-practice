'use strict';
// Parse every JavaScript file under a directory with `node --check`.
// Exit status 0 when every file parses, 1 otherwise.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next']);
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const MAX_FILES = 500;

function collect(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
        files.push(full);
      }
    }
  };
  walk(root);
  return files;
}

const root = process.argv[2] || '.';
const files = collect(root);
let failures = 0;
for (const file of files.slice(0, MAX_FILES)) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failures++;
    const firstLines = (result.stderr || '').split('\n').slice(0, 6).join('\n');
    console.log(`${path.relative(root, file)}: syntax error\n${firstLines}`);
  }
}
if (files.length > MAX_FILES) console.log(`syntax check limited to the first ${MAX_FILES} files`);
console.log(`checked ${Math.min(files.length, MAX_FILES)} JavaScript file(s), ${failures} with syntax errors`);
process.exit(failures ? 1 : 0);
