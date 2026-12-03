# ConfigMerge (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `configmerge-layered-config` |
| Language | Node.js 22+ |
| Difficulty | Easy |
| Category | Bug fixing, repository comprehension |
| Runner profile | `node-test` |

## Layout

* `starter/` - the repository the candidate receives (CommonJS, built-in modules only,
  visible tests, README with the specification).
* `evaluation/` - additional tests, copied next to the visible tests only inside the
  evaluation sandbox. They reuse `starter/tests/helpers.js`.
* `solution/` - the reference implementation as an overlay (`src/merge.js`,
  `src/coerce.js`).
* `problem.md` - the candidate-facing problem statement.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `merge.js` | `deepMerge` writes into `base` and returns it; with the per-schema defaults cache in `loader.js` one load leaks into the next | 1, 8 |
| 2 | `merge.js` | `isPlainObject` accepts arrays (and dates), so arrays are merged by index | 2 |
| 3 | `merge.js` | `undefined` override values are copied | 3 |
| 4 | `merge.js` | `__proto__` is copied as a key, which reaches and pollutes `Object.prototype` | 4 |
| 5 | `coerce.js` | numbers use `Number.parseFloat`, which accepts `8080abc`, `0x10` (as 0) and `Infinity` | 5 |
| 6 | `coerce.js` | booleans are `value !== 'false'`, so `no`, `0`, `off` and typos are `true` | 6 |
| 7 | `coerce.js` | lists are split without trimming or dropping empty items | 7 |

The defaults cache in `loader.js` is intentional and correct once merging copies its
inputs; a candidate may also remove it, which is accepted.

## Test counts

15 visible tests (8 pass on the starter) and 16 evaluation tests. The starter passes 11 of
31 in total; the starter with the solution overlay passes 31 of 31.

## Verifying

`oa-practice challenges verify configmerge-layered-config`
