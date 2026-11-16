'use strict';

const { EventEmitter } = require('node:events');

/**
 * Lifecycle events. Every listener receives a frozen job snapshot as its first argument;
 * `retrying` additionally receives `{ delayMs, error }`.
 */
const EVENTS = Object.freeze({
  ADDED: 'added',
  STARTED: 'started',
  COMPLETED: 'completed',
  RETRYING: 'retrying',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

/** A thin wrapper so the queue does not expose a raw EventEmitter. */
class LifecycleEvents {
  constructor() {
    this.emitter = new EventEmitter();
  }

  on(event, listener) {
    this.emitter.on(event, listener);
  }

  off(event, listener) {
    this.emitter.off(event, listener);
  }

  emit(event, ...args) {
    this.emitter.emit(event, ...args);
  }
}

module.exports = { EVENTS, LifecycleEvents };
