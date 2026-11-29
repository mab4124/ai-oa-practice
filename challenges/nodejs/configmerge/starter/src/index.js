'use strict';

const { ConfigError } = require('./errors');
const { coerce } = require('./coerce');
const { deepMerge, mergeAll } = require('./merge');
const { defaultsFrom, validate } = require('./schema');
const { fromEnv } = require('./env');
const { loadJsonFile } = require('./file');
const { loadConfig } = require('./loader');

module.exports = {
  ConfigError,
  coerce,
  deepMerge,
  defaultsFrom,
  fromEnv,
  loadConfig,
  loadJsonFile,
  mergeAll,
  validate,
};
