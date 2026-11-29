# ConfigMerge

Layered, validated configuration for Node.js services, without dependencies. A
configuration is built from three kinds of layers, later layers winning:

1. the **defaults** declared in a schema,
2. zero or more **JSON files**, in the order given,
3. **environment variables** with a prefix.

```js
const { loadConfig } = require('./src');

const schema = {
  server: {
    host: { type: 'string', default: 'localhost' },
    port: { type: 'number', default: 8080 },
  },
  database: { poolSize: { type: 'number', default: 10 } },
  features: { type: 'list', default: [] },
  debug: { type: 'boolean', default: false },
};

const config = loadConfig({
  schema,
  files: ['config/base.json', { path: 'config/local.json', optional: true }],
  env: process.env, // APP_SERVER__PORT=9090, APP_DEBUG=yes, APP_FEATURES=search,beta
  prefix: 'APP_',
});
```

## Layout

| File            | Responsibility                                                   |
| --------------- | ---------------------------------------------------------------- |
| `src/loader.js` | `loadConfig`: builds the layers, merges and validates them       |
| `src/merge.js`  | `deepMerge`, `mergeAll`, `isPlainObject`                         |
| `src/coerce.js` | `coerce`: environment strings to schema types                    |
| `src/env.js`    | `fromEnv`: environment variables to a configuration layer       |
| `src/schema.js` | schema helpers: `defaultsFrom`, `leafAt`, `validate`             |
| `src/file.js`   | `loadJsonFile`                                                   |
| `src/errors.js` | `ConfigError`                                                    |

## Schema

A schema is a nested object. A node with a string `type` is a **leaf** (a setting); any
other object is a group. Types are `string`, `number` (finite), `boolean` and `list`
(an array of strings). `default` is optional.

## Merging

`deepMerge(base, override)` returns the merged value of two layers; `mergeAll(...layers)`
merges any number of layers, earliest first.

* Two **plain objects** (object literals, `JSON.parse` results, `Object.create(null)`)
  are merged key by key, recursively.
* In every other case the override **replaces** the base value. In particular **arrays
  are replaced as a whole**, never merged or concatenated by index, and an object
  replaces an array (and the other way round). Non-plain objects such as a `Date` are
  values, not groups.
* A key whose value is **`undefined`** in the override is ignored: the base value stays.
  **`null`** is a real value and replaces the base value.
* Merging **never modifies its inputs**, and the result **shares no plain objects or
  arrays** with them: changing the result never changes a layer, a schema default or an
  earlier result.
* The keys `__proto__`, `constructor` and `prototype` are ignored at every level, so a
  configuration file can never change an object's prototype.

## Environment variables

Only variables that start with the prefix (`APP_` by default) are read. The rest of the
name is split at **double** underscores into path segments; each segment is lower-cased
and single underscores become camelCase:

| Variable                  | Setting             |
| ------------------------- | ------------------- |
| `APP_SERVER__PORT`        | `server.port`       |
| `APP_DATABASE__POOL_SIZE` | `database.poolSize` |
| `APP_DEBUG`               | `debug`             |

Variables that do not name a setting in the schema are ignored, and so are variables
with an empty value. The value is converted with `coerce(raw, type)`:

| Type      | Rule                                                                                       |
| --------- | ------------------------------------------------------------------------------------------ |
| `string`  | the value exactly as it is                                                                 |
| `number`  | surrounding whitespace is ignored; the rest must be a **complete** decimal number (optional sign, digits, optional fraction, optional exponent) that is finite. `"8080abc"`, `"0x10"`, `"1,5"`, `"Infinity"` and `"NaN"` are errors |
| `boolean` | case-insensitive and trimmed: `true`, `1`, `yes`, `on` are `true`; `false`, `0`, `no`, `off` are `false`; anything else is an error |
| `list`    | split at commas, each item trimmed, empty items dropped: `" a, b,,c "` is `["a", "b", "c"]` |

A value that cannot be converted throws a `ConfigError` whose message names the variable.

## Files and validation

`loadJsonFile(path, { optional })` reads a JSON file whose top level is an object. A
missing optional file is `{}`; a missing required file, unreadable file or invalid JSON
throws a `ConfigError` naming the file.

After merging, `validate` checks every value against the schema. A value of the wrong
type or a key the schema does not know throws a `ConfigError` whose `path` is the
dotted setting name.

Every `loadConfig` call returns a new, independent object: loading the same schema again
(with other files or variables) is never affected by an earlier call or by changes made to
an earlier result.

## Tests

```bash
npm test
```
