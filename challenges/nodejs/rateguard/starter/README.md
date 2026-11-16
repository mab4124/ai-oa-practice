# RateGuard

Dependency-free rate limiting middleware for Node.js HTTP servers. It works with any
framework that uses connect-style middleware (`(req, res, next)`) and with plain
`http.createServer`.

```js
const http = require('node:http');
const { createRateLimiter } = require('./src');

const limiter = createRateLimiter({ algorithm: 'sliding-window', limit: 60, windowMs: 60_000 });

http.createServer((req, res) => {
  limiter(req, res, () => res.end('hello'));
}).listen(3000);
```

## Layout

| File                             | Responsibility                                          |
| -------------------------------- | ------------------------------------------------------- |
| `src/middleware/rateLimiter.js`  | HTTP adapter: identify client, decide, write response   |
| `src/middleware/clientKey.js`    | default key generator and client key normalisation      |
| `src/algorithms/tokenBucket.js`  | token bucket algorithm (pure)                           |
| `src/algorithms/slidingWindow.js`| sliding window log algorithm (pure)                     |
| `src/storage/memoryStore.js`     | per-client state with expiry                            |
| `src/config.js`                  | option validation and defaults                          |
| `src/clock.js`                   | `systemClock` and `createManualClock`                   |
| `src/app.js`                     | small demo server wired with the middleware             |

The algorithms are independent of HTTP: `take(previousState, now)` returns a decision and
the next state. The middleware is the only code that touches requests and responses.

## Algorithms

### Token bucket (`algorithm: 'token-bucket'`)

Options: `capacity` (positive integer), `refillPerSecond` (positive number).

* A client's bucket starts **full** with `capacity` tokens.
* Tokens refill continuously at `refillPerSecond`, and the bucket **never holds more
  than `capacity`** tokens no matter how long the client was idle.
* A request is allowed when at least one token is available, and takes exactly one.
* A **denied request takes nothing**: hammering a limited endpoint does not postpone
  recovery.
* Decision fields: `remaining` is the number of whole tokens left after the decision
  (never negative); `retryAfterMs` is `0` when allowed, otherwise the milliseconds until
  one whole token is available; `resetAfterMs` is the milliseconds until the bucket is
  full again.

### Sliding window (`algorithm: 'sliding-window'`)

Options: `limit` (positive integer), `windowMs` (positive number).

* At most `limit` requests are allowed in any `windowMs` interval.
* An allowed request made at time `t` counts while `now - t < windowMs`; at exactly
  `t + windowMs` it no longer counts.
* **Denied requests are not recorded**, so they never extend a lockout and the stored
  state never holds more than `limit` timestamps.
* Decision fields: `remaining` is `limit` minus the counted requests after the decision;
  `retryAfterMs` is `0` when allowed, otherwise the milliseconds until the oldest counted
  request leaves the window; `resetAfterMs` is the milliseconds until the newest counted
  request leaves the window (when the window would be empty again).

Both algorithms are pure functions: they never modify the state object they are given.

## Middleware contract

### Identifying the client

`keyGenerator(req)` returns the client identifier. The default uses `req.ip` and falls
back to `req.socket.remoteAddress`. The result is normalised by `normalizeClientKey`:

* strings are trimmed; finite numbers are converted to strings;
* a port is removed from an address, so one client on several ports is one client:
  `203.0.113.9:51234` becomes `203.0.113.9`, `[2001:db8::1]:443` becomes `2001:db8::1`;
* a bare IPv6 address such as `2001:db8::1` and identifiers such as `tenant:a` are kept
  intact - their colons are not port separators;
* an empty string, `undefined`, `null`, objects and non-finite numbers are **not**
  identifiers.

A request that cannot be identified (including when `keyGenerator` throws) is handled
according to `onMissingKey`:

* `'reject'` (default): respond `400` with `{"error":"client_unidentified"}`. The handler
  is not called.
* `'allow'`: call the handler without rate limiting.

Unidentified requests are **never** counted against a shared bucket, create no stored
state, and receive no `RateLimit-*` headers.

### Every identified request

These headers are set whether or not the request is allowed:

| Header                | Value                                                        |
| --------------------- | ------------------------------------------------------------ |
| `RateLimit-Limit`     | the configured `limit` / `capacity`                          |
| `RateLimit-Remaining` | the decision's `remaining`                                   |
| `RateLimit-Reset`     | the decision's `resetAfterMs` in **seconds**, rounded up     |

### Requests over the limit

* The handler (`next`) is not called.
* Status `statusCode` (default `429`).
* `Retry-After`: the decision's `retryAfterMs` in seconds, rounded up, never less than `1`.
* Body: `{"error":"rate_limited","retryAfter":<same number of seconds>}` as JSON.

### Configuration

`createRateLimiter(options)` validates options immediately and throws `ConfigError`
(a `TypeError`) when:

* `options` is not an object, or `algorithm` is not one of the two supported names;
* `limit` / `capacity` is missing or not a positive integer;
* `windowMs` / `refillPerSecond` is missing or not a positive finite number;
* `keyGenerator` is given but is not a function;
* `onMissingKey` is not `'reject'` or `'allow'`;
* `statusCode` is not an integer from 400 to 599;
* `store` does not implement `get` and `set`, or `clock` does not implement `now`.

Numeric options must be real numbers: the string `"10"` is rejected.

## Running

```
npm test     # node --test tests/
npm start    # demo server on http://localhost:3000
```
