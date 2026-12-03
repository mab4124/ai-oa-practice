# RateGuard: Rate Limiting Middleware

**Language:** Node.js 22+ · **Difficulty:** Medium · **Estimated time:** 50 minutes

## Background

RateGuard is a dependency-free rate limiting middleware. It offers two algorithms (token
bucket and sliding window), keeps per-client state in a store, and translates decisions
into HTTP responses. `README.md` in the repository documents the intended behaviour.

It has been deployed in front of a public API and the on-call log is not encouraging:

* "A client that was idle overnight sent thousands of requests in one burst and none were
  limited."
* "Once a client is limited it stays limited for much longer than the window if it keeps
  retrying."
* "Clients told us our `Retry-After` hint is useless, and some responses do not have one."
* "`RateLimit-Reset` shows values like `60000`."
* "All of our IPv6 customers appear to share one quota."
* "Requests with no API key are all counted together, so one anonymous script locked
  everyone else out."
* "Someone deployed `limit: 0` by mistake and nothing complained."

## Your task

Fix the defects and complete the missing behaviour so that RateGuard works as documented
in `README.md`. The README is the specification; where code and README disagree, the code
is wrong.

Keep the public API unchanged: module exports, function names, option names, and the
shape of the decision objects returned by the algorithms.

## Requirements

1. **Within the limit** - requests inside the configured limit reach the handler.
2. **Over the limit** - excess requests get the configured status (default `429`), a JSON
   body, and never reach the handler.
3. **Token bucket** - refills continuously, never exceeds `capacity`, and a denied request
   consumes nothing.
4. **Sliding window** - a request stops counting exactly `windowMs` after it was made, and
   denied requests are not recorded.
5. **Client isolation** - each client has its own counters; IPv4, IPv6 and custom
   identifiers are normalised without merging distinct clients.
6. **Response headers** - `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`
   (seconds) describe the current state on every identified request.
7. **Retry timing** - `retryAfterMs` is correct for both algorithms, and `Retry-After` is
   sent in whole seconds (rounded up, at least 1) with limited responses.
8. **Missing client identifiers** - handled according to `onMissingKey`, never through a
   shared bucket, and without creating state.
9. **Invalid configuration** - rejected with `ConfigError` when the limiter is created.
10. **Repeated use** - behaviour stays correct over many request/recovery cycles.

## Working on the challenge

* Tests use `createManualClock()`; nothing waits for real time to pass.
* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Your
  submission is also checked against additional edge-case tests, so follow the README
  rather than only the visible assertions.
* The files under `tests/` and `package.json` are restored to their original contents
  when your submission is evaluated. You may add your own test files.
* No third-party packages are available in the sandbox, and none are needed.

## Hints for getting started

The algorithms can be understood and tested without any HTTP. Start with
`src/algorithms/`, then read `src/middleware/rateLimiter.js` and follow the client key
from the request to the store.
