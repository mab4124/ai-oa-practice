import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RepositoryIndex, extractSymbols, tokenize } from '../../src/index';
import { REPO_ROOT, cleanupTempDirs, tempDir, writeFiles } from '../helpers';

afterAll(cleanupTempDirs);

const OPTIONS = { maxFileBytes: 200_000, maxFiles: 1000, extraExcludes: ['private/**'] };

describe('symbol extraction', () => {
  it('finds Python classes, methods and functions', () => {
    const symbols = extractSymbols('python', 'class Cache:\n    def get(self, key):\n        pass\n\ndef helper():\n    pass\n');
    expect(symbols).toEqual([
      { name: 'Cache', kind: 'class', line: 1, container: undefined },
      { name: 'get', kind: 'method', line: 2, container: 'Cache' },
      { name: 'helper', kind: 'function', line: 5, container: undefined },
    ]);
  });

  it('finds JavaScript classes, methods and function declarations', () => {
    const symbols = extractSymbols('javascript', "class TokenBucket {\n  take(state, now) {\n    return 1;\n  }\n}\nfunction createRateLimiter(options) {}\nconst sendJson = (res) => {};\n");
    expect(symbols.map((s) => `${s.kind}:${s.container ? `${s.container}.` : ''}${s.name}`)).toEqual([
      'class:TokenBucket',
      'method:TokenBucket.take',
      'function:createRateLimiter',
      'function:sendJson',
    ]);
  });

  it('finds C++ classes and out-of-line member definitions', () => {
    const symbols = extractSymbols('cpp', 'namespace minigit {\nclass Repository {\n public:\n  Blob read(std::string_view id) const;\n};\nBlob Repository::read(std::string_view id) const {\n}\n}\n');
    const names = symbols.map((s) => `${s.kind}:${s.name}`);
    expect(names).toContain('namespace:minigit');
    expect(names).toContain('class:Repository');
    expect(symbols.find((s) => s.kind === 'method' && s.name === 'read')?.container).toBe('Repository');
  });

  it('splits identifiers into search terms', () => {
    expect(tokenize('Where is cacheExpiry_ttl handled?')).toEqual(expect.arrayContaining(['cacheexpiry_ttl', 'cache', 'expiry', 'ttl', 'handled']));
  });
});

describe('repository index', () => {
  function workspace(): string {
    const root = tempDir();
    writeFiles(root, {
      'src/cache.py': 'class Cache:\n    def expire(self):\n        """Remove expired entries."""\n        return 1\n',
      'src/eviction.py': 'from .cache import Cache\n\nclass LRUPolicy:\n    pass\n',
      'README.md': '# Demo\n\n## Expiry\n',
      '.env': 'API_KEY=secret\n',
      'node_modules/pkg/index.js': 'module.exports = 1;\n',
      'private/notes.md': 'do not index\n',
      'build/out.txt': 'generated\n',
    });
    fs.writeFileSync(path.join(root, 'src', 'blob.bin'), Buffer.from([1, 0, 2, 0]));
    return root;
  }

  it('indexes source files and skips secrets, dependencies, build output, binaries and user exclusions', () => {
    const index = new RepositoryIndex(workspace(), OPTIONS);
    index.update();
    expect(index.listFiles().map((f) => f.path)).toEqual(['README.md', 'src/cache.py', 'src/eviction.py']);
  });

  it('refuses to read excluded files or paths outside the workspace', () => {
    const index = new RepositoryIndex(workspace(), OPTIONS);
    expect(() => index.readFile('.env')).toThrow();
    expect(() => index.readFile('../outside.txt')).toThrow();
    expect(() => index.readFile('node_modules/pkg/index.js')).toThrow();
    expect(index.readFile('src/cache.py', { start: 2, end: 2 }).text).toContain('def expire');
  });

  it('searches text with line numbers and finds symbols', () => {
    const index = new RepositoryIndex(workspace(), OPTIONS);
    expect(index.searchText('expired')).toEqual([{ path: 'src/cache.py', line: 3, text: '"""Remove expired entries."""' }]);
    expect(index.findSymbols('lru').map((s) => `${s.path}:${s.line}:${s.name}`)).toEqual(['src/eviction.py:3:LRUPolicy']);
  });

  it('resolves relative imports into file relationships', () => {
    const index = new RepositoryIndex(workspace(), OPTIONS);
    expect(index.getFile('src/eviction.py')?.imports).toEqual(['src/cache.py']);
    expect(index.importersOf('src/cache.py')).toEqual(['src/eviction.py']);
  });

  it('re-reads only changed files', () => {
    const root = workspace();
    const index = new RepositoryIndex(root, OPTIONS);
    expect(index.update().reindexed).toBe(3);
    expect(index.update().reindexed).toBe(0);
    fs.writeFileSync(path.join(root, 'src/cache.py'), 'class Cache:\n    def purge(self):\n        pass\n');
    fs.utimesSync(path.join(root, 'src/cache.py'), new Date(), new Date(Date.now() + 5000));
    expect(index.update().reindexed).toBe(1);
    expect(index.findSymbols('purge')).toHaveLength(1);
  });

  it('retrieves relevant snippets within a budget', () => {
    const index = new RepositoryIndex(path.join(REPO_ROOT, 'challenges/python/cachebox/starter'), OPTIONS);
    const snippets = index.retrieve('Where is the cache expiration logic implemented?', { budgetChars: 3000 });
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(3000);
    expect(snippets.map((s) => s.path)).toEqual(expect.arrayContaining(['cachebox/storage.py']));
  });
});
