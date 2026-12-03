# RateGuard (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `rateguard-rate-limiting` |
| Language | Node.js 22+ (CommonJS, no dependencies) |
| Difficulty | Medium |
| Category | Bug fixing, feature development |
| Runner profile | `node-test` |

## Layout

* `starter/` - the repository the candidate receives.
* `evaluation/` - additional tests, copied next to the visible tests only inside the
  evaluation sandbox. They reuse `starter/tests/helpers.js`.
* `solution/` - reference implementation overlay (five files under `src/`).
* `problem.md` - candidate-facing problem statement.

## Seeded defects and missing behaviour

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `algorithms/tokenBucket.js` | refill is not capped at `capacity` | 3 |
| 2 | `algorithms/tokenBucket.js` | a denied request still subtracts a token (tokens go negative) | 3, 10 |
| 3 | `algorithms/tokenBucket.js` | `retryAfterMs` is missing the seconds-to-milliseconds factor | 7 |
| 4 | `algorithms/slidingWindow.js` | denied requests are pushed into the log | 4 |
| 5 | `algorithms/slidingWindow.js` | expiry uses `<=`, so a request still counts at exactly `t + windowMs` | 4 |
| 6 | `middleware/clientKey.js` | `String(value).split(':')[0]` merges IPv6 clients and namespaced keys, and turns `undefined` into the key `"undefined"` | 5, 8 |
| 7 | `middleware/rateLimiter.js` | unidentified clients fall back to a shared `'global'` bucket; `onMissingKey` is not implemented; a throwing key generator crashes the request | 8 |
| 8 | `middleware/rateLimiter.js` | `RateLimit-Reset` is sent in milliseconds; `Retry-After` and the `retryAfter` body field are missing | 6, 7 |
| 9 | `config.js` | only presence is checked, so `0`, negatives, strings, `NaN` and bad `keyGenerator` / `statusCode` / `store` / `clock` values are accepted | 9 |

## Verifying

`oa-practice challenges verify rateguard-rate-limiting`
