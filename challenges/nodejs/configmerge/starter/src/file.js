'use strict';

const fs = require('node:fs');
const { ConfigError } = require('./errors');
const { isPlainObject } = require('./merge');

/**
 * Read one JSON configuration file.
 * @param {string} filePath
 * @param {{ optional?: boolean }} [options] an optional file that does not exist is `{}`
 */
function loadJsonFile(filePath, options = {}) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && options.optional) return {};
    throw new ConfigError(`${filePath}: cannot read file (${error.code ?? error.message})`, { source: filePath });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`${filePath}: invalid JSON (${error.message})`, { source: filePath });
  }
  if (!isPlainObject(parsed) || Array.isArray(parsed)) {
    throw new ConfigError(`${filePath}: the top level must be an object`, { source: filePath });
  }
  return parsed;
}

module.exports = { loadJsonFile };
