'use strict';

/**
 * Time sources. Algorithms and middleware never call Date.now() themselves; they are
 * given a clock, so tests can move time forward without sleeping.
 */

const systemClock = {
  now: () => Date.now(),
};

/** A clock that only moves when told to. Times are in milliseconds. */
function createManualClock(start = 0) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('a clock cannot move backwards');
      current += ms;
    },
  };
}

module.exports = { systemClock, createManualClock };
