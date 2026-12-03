# ConfigMerge: Fix Layered Configuration

**Language:** Node.js 22+ · **Difficulty:** Easy · **Estimated time:** 30 minutes

## Background

ConfigMerge builds a service's configuration from schema defaults, JSON files and
environment variables, later layers winning. `README.md` in the repository is the
specification of merging, environment variables and validation.

Several teams have reported problems since they adopted it:

* "Our test suite loads the config twice. The second load still has the staging host
  from the first one."
* "`features: ["search"]` in `local.json` on top of `["search", "beta", "export"]` in
  `base.json` gives us all three features back."
* "A layer with `port: undefined` wipes out the port from the layer below."
* "`APP_DEBUG=no` turns debug mode **on**, `APP_SERVER__PORT=8080abc` starts the server
  on 8080 instead of failing, and `APP_FEATURES=search, beta` gives a feature called
  `" beta"`."
* A security review flagged that a configuration file containing `__proto__` can change
  `Object.prototype`.

## Your task

Fix the defects so that ConfigMerge behaves exactly as `README.md` describes. Where the
code and the README disagree, the code is wrong. Keep the public API (function names,
signatures and exports) unchanged.

## Requirements

1. Merging never modifies its inputs, and the result shares no plain objects or arrays
   with them.
2. Arrays from a later layer replace earlier arrays as a whole.
3. `undefined` in a later layer is ignored; `null` replaces the earlier value.
4. The keys `__proto__`, `constructor` and `prototype` are ignored and can never pollute
   prototypes.
5. Numbers from environment variables must be complete, finite decimal numbers.
6. Booleans accept `true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off` in any case and
   reject anything else.
7. Lists are split at commas, trimmed, and empty items are dropped.
8. Loading the same schema twice gives independent results, whatever was done with the
   first result.

## Working on the challenge

* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Several of
  them already pass; they describe behaviour you must keep.
* Your submission is also checked against additional tests for edge cases from the
  specification (number formats, list edge cases, shared references, prototype keys).
* The files under `tests/` and `package.json` are restored to their original contents
  when your submission is evaluated. You may add your own test files.
* Only built-in Node.js modules are available; there is no `npm install`.

## Hints for getting started

Start with `src/merge.js` and ask what `deepMerge` returns and what it changes on the
way. Then look at how `src/loader.js` reuses the defaults, and finally at `src/coerce.js`.
