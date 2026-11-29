'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** A schema used by most tests. Build a fresh one or share it; both must work. */
function makeSchema() {
  return {
    server: {
      host: { type: 'string', default: 'localhost' },
      port: { type: 'number', default: 8080 },
    },
    database: {
      url: { type: 'string' },
      poolSize: { type: 'number', default: 10 },
    },
    features: { type: 'list', default: [] },
    debug: { type: 'boolean', default: false },
  };
}

/** Write a JSON file into a fresh temporary directory and return its path. */
function writeJson(name, value) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'configmerge-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
}

module.exports = { makeSchema, writeJson };
