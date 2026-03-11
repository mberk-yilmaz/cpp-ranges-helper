/**
 * Generic Least-Recently-Used cache.
 * Uses a Map to preserve insertion order; evicts the oldest entry when full.
 */
export class LRUCache<K, V> {
  private readonly _map: Map<K, V> = new Map();
  private _hits = 0;
  private _misses = 0;

  constructor(private readonly capacity: number) {
    if (capacity <= 0) {
      throw new RangeError('LRUCache capacity must be > 0');
    }
  }

  get(key: K): V | undefined {
    if (!this._map.has(key)) {
      this._misses++;
      return undefined;
    }
    // Refresh recency: delete + re-insert moves entry to the end
    const value = this._map.get(key)!;
    this._map.delete(key);
    this._map.set(key, value);
    this._hits++;
    return value;
  }

  set(key: K, value: V): void {
    if (this._map.has(key)) {
      this._map.delete(key);
    } else if (this._map.size >= this.capacity) {
      // Evict least recently used (first entry in Map)
      const lruKey = this._map.keys().next().value;
      if (lruKey !== undefined) {
        this._map.delete(lruKey);
      }
    }
    this._map.set(key, value);
  }

  has(key: K): boolean {
    return this._map.has(key);
  }

  delete(key: K): boolean {
    return this._map.delete(key);
  }

  clear(): void {
    this._map.clear();
    this._hits = 0;
    this._misses = 0;
  }

  get size(): number {
    return this._map.size;
  }

  get stats(): { hits: number; misses: number; hitRate: string } {
    const total = this._hits + this._misses;
    const hitRate = total === 0 ? '0%' : `${((this._hits / total) * 100).toFixed(1)}%`;
    return { hits: this._hits, misses: this._misses, hitRate };
  }
}
