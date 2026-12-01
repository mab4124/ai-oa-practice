'use strict';

const { HttpError } = require('./errors');

/** Segment kinds, most specific first. Lower ranks win when two routes match. */
const RANK = { static: 0, param: 1, wildcard: 2 };

/**
 * Removes a trailing slash ("/users/" -> "/users"); the root path stays "/".
 * @param {string} path
 */
function normalizePath(path) {
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

function splitPath(path) {
  return path === '/' ? [] : path.slice(1).split('/');
}

function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new HttpError(400, 'Malformed URL encoding');
  }
}

function parseSegment(text, index, count, pattern) {
  if (text === '*') {
    if (index !== count - 1) throw new TypeError(`"*" must be the last segment: ${pattern}`);
    return { kind: 'wildcard', name: '*' };
  }
  if (text.startsWith(':')) {
    const name = text.slice(1);
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new TypeError(`invalid parameter name "${name}" in ${pattern}`);
    return { kind: 'param', name };
  }
  return { kind: 'static', value: text };
}

/**
 * Compiles a route pattern into a matcher.
 *
 * Segments are static text ("users"), parameters (":id", exactly one non-empty segment) or a
 * final wildcard ("*", the rest of the path, possibly empty). Parameter values are
 * URL-decoded; malformed encoding raises HttpError(400).
 *
 * @param {string} pattern
 */
function compilePattern(pattern) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) {
    throw new TypeError(`route pattern must start with "/": ${String(pattern)}`);
  }
  const normalized = normalizePath(pattern);
  const texts = splitPath(normalized);
  const segments = texts.map((text, index) => parseSegment(text, index, texts.length, normalized));

  const names = segments.filter((s) => s.kind === 'param').map((s) => s.name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate !== undefined) throw new TypeError(`duplicate parameter "${duplicate}" in ${normalized}`);

  return {
    pattern: normalized,
    /** One rank per segment; compared element by element to pick the most specific route. */
    ranks: segments.map((s) => RANK[s.kind]),
    match(path) {
      const parts = splitPath(path);
      const raw = {};
      for (let i = 0; i < segments.length; i += 1) {
        const segment = segments[i];
        if (segment.kind === 'wildcard') {
          raw['*'] = parts.slice(i);
          break;
        }
        if (i >= parts.length) return null;
        if (segment.kind === 'static') {
          if (parts[i] !== segment.value) return null;
        } else {
          if (parts[i] === '') return null;
          raw[segment.name] = parts[i];
        }
      }
      if (!('*' in raw) && parts.length !== segments.length) return null;
      // Decode only once the whole path matched, so a malformed segment cannot turn
      // another route's 404 into a 400.
      const params = {};
      for (const [name, value] of Object.entries(raw)) {
        params[name] = Array.isArray(value) ? value.map(decode).join('/') : decode(value);
      }
      return params;
    },
  };
}

/**
 * Orders two compiled patterns by specificity: negative when `a` is more specific.
 * Static segments beat parameters, which beat a wildcard; at the first difference the more
 * specific segment wins. Equal patterns compare as 0 (registration order decides).
 */
function compareSpecificity(a, b) {
  const length = Math.max(a.ranks.length, b.ranks.length);
  for (let i = 0; i < length; i += 1) {
    // Two patterns of different length match the same path only when the longer one ends
    // in a wildcard that captured nothing ("/files" and "/files/*" for "/files"). The exact
    // pattern is the more specific one, so a pattern that has ended ranks first.
    const left = a.ranks[i] ?? -1;
    const right = b.ranks[i] ?? -1;
    if (left !== right) return left - right;
  }
  return 0;
}

module.exports = { compareSpecificity, compilePattern, normalizePath };
