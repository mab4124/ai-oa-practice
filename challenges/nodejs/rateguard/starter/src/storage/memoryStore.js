'use strict';

/**
 * In-memory state store. The middleware keeps one opaque state object per client key;
 * only the algorithm that produced a state knows how to interpret it.
 *
 * Every entry carries an expiry time after which it is equivalent to having no state at
 * all (a full bucket, an empty window), so idle clients can be forgotten.
 */
class MemoryStore {
  constructor() {
    this.entries = new Map();
  }

  get size() {
    return this.entries.size;
  }

  /** The stored state for `key`, or undefined. */
  get(key) {
    const entry = this.entries.get(key);
    return entry ? entry.state : undefined;
  }

  /** Store `state` for `key`. `expiresAt` is a clock time in milliseconds. */
  set(key, state, expiresAt) {
    this.entries.set(key, { state, expiresAt });
  }

  delete(key) {
    return this.entries.delete(key);
  }

  /** Forget entries that expired at or before `now`. Returns how many were removed. */
  prune(now) {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}

module.exports = { MemoryStore };
