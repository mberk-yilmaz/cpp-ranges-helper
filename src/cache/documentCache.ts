import * as vscode from 'vscode';
import type Parser from 'web-tree-sitter';
import { LRUCache } from './lruCache';

interface CachedDocument {
  /** Version at which this tree was parsed */
  version: number;
  tree: Parser.Tree;
  /** Source text used for this parse (needed for incremental edits) */
  source: string;
}

let _cache: LRUCache<string, CachedDocument> | null = null;

function getCache(): LRUCache<string, CachedDocument> {
  if (!_cache) {
    const config = vscode.workspace.getConfiguration('cppranges');
    const maxSize = config.get<number>('cache.maxSize', 50);
    _cache = new LRUCache(maxSize);
  }
  return _cache;
}

/**
 * Retrieve a cached parse tree for a document.
 * Returns undefined on cache miss OR if the document has been modified since
 * the last parse (version mismatch).
 */
export function getCached(document: vscode.TextDocument): Parser.Tree | undefined {
  const entry = getCache().get(document.uri.toString());
  if (!entry) {return undefined;}
  if (entry.version !== document.version) {return undefined;}
  return entry.tree;
}

/**
 * Store a freshly parsed tree for a document.
 */
export function setCached(document: vscode.TextDocument, tree: Parser.Tree, source: string): void {
  getCache().set(document.uri.toString(), { version: document.version, tree, source });
}

/**
 * Evict a document from the cache (e.g. on document close).
 */
export function evict(document: vscode.TextDocument): void {
  getCache().delete(document.uri.toString());
}

/**
 * Clear the entire cache (e.g. on settings change or extension deactivation).
 */
export function clearAll(): void {
  getCache().clear();
}

/** Cache statistics for the debug output channel. */
export function stats(): { hits: number; misses: number; hitRate: string } {
  return getCache().stats;
}

/**
 * Reset capacity when settings change.
 */
export function resetCapacity(newCapacity: number): void {
  _cache = new LRUCache(newCapacity);
}
