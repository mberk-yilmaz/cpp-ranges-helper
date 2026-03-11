import * as assert from 'assert';
import { LRUCache } from '../cache/lruCache';

suite('LRUCache', () => {
  test('stores and retrieves values', () => {
    const cache = new LRUCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    assert.strictEqual(cache.get('a'), 1);
    assert.strictEqual(cache.get('b'), 2);
    assert.strictEqual(cache.get('c'), undefined);
  });

  test('evicts the LRU entry when full', () => {
    const cache = new LRUCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    // Access 'a' to make it recently used
    cache.get('a');
    // Insert 'd' — should evict 'b' (the least recently used)
    cache.set('d', 4);

    assert.strictEqual(cache.has('b'), false, "'b' should be evicted");
    assert.strictEqual(cache.has('a'), true, "'a' should still be present");
    assert.strictEqual(cache.has('c'), true, "'c' should still be present");
    assert.strictEqual(cache.has('d'), true, "'d' should be present");
  });

  test('updates existing key without eviction', () => {
    const cache = new LRUCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 10); // update — should not evict 'b'
    assert.strictEqual(cache.get('a'), 10);
    assert.strictEqual(cache.has('b'), true);
    assert.strictEqual(cache.size, 2);
  });

  test('reports correct hit/miss stats', () => {
    const cache = new LRUCache<string, number>(5);
    cache.set('x', 42);
    cache.get('x');  // hit
    cache.get('y');  // miss
    cache.get('x');  // hit
    const stats = cache.stats;
    assert.strictEqual(stats.hits, 2);
    assert.strictEqual(stats.misses, 1);
    assert.strictEqual(stats.hitRate, '66.7%');
  });

  test('throws on capacity <= 0', () => {
    assert.throws(() => new LRUCache(0), RangeError);
    assert.throws(() => new LRUCache(-1), RangeError);
  });

  test('clear resets cache and stats', () => {
    const cache = new LRUCache<string, number>(3);
    cache.set('a', 1);
    cache.get('a');
    cache.clear();
    assert.strictEqual(cache.size, 0);
    assert.strictEqual(cache.stats.hits, 0);
    assert.strictEqual(cache.stats.misses, 0);
  });
});
