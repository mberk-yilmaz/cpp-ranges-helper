import type Parser from 'web-tree-sitter';
import { getParser } from '../parser/treeSitterInit';
import * as documentCache from '../cache/documentCache';
import * as vscode from 'vscode';

/**
 * TASK-016: Background parse queue.
 *
 * Wraps Tree-sitter parsing in a setImmediate-based queue so that:
 *  1. The VS Code UI thread is never blocked.
 *  2. If a document changes again before its queued parse runs,
 *     the old request is superseded (deduplicated by URI).
 *  3. A configurable timeout aborts very long parses gracefully.
 *
 * We use setImmediate (Node.js native, available in the extension host)
 * instead of worker_threads to avoid WASM cross-thread transfer complexity.
 * For documents larger than WORKER_THREADS_THRESHOLD lines, we yield
 * between phases to keep the event loop responsive.
 */

const PARSE_TIMEOUT_MS = 500;

/** Pending parse requests keyed by document URI string. */
const _queue = new Map<string, ParseRequest>();

interface ParseRequest {
  document: vscode.TextDocument;
  /** Resolve when parse completes (or null on timeout/error). */
  resolve: (tree: Parser.Tree | null) => void;
  /** true once the request has been picked up for processing. */
  dispatched: boolean;
}

/**
 * Enqueue a document for background parsing.
 * If a request for the same URI is already queued and not yet dispatched,
 * it will be superseded by this newer request (deduplication).
 *
 * Returns a Promise that resolves with the parse Tree (or null on failure).
 */
export function enqueueParseJob(document: vscode.TextDocument): Promise<Parser.Tree | null> {
  const key = document.uri.toString();

  // Cancel any not-yet-dispatched request for this document
  const existing = _queue.get(key);
  if (existing && !existing.dispatched) {
    existing.resolve(null); // release the old caller
  }

  return new Promise<Parser.Tree | null>((resolve) => {
    const req: ParseRequest = { document, resolve, dispatched: false };
    _queue.set(key, req);

    setImmediate(() => void dispatchRequest(key));
  });
}

async function dispatchRequest(key: string): Promise<void> {
  const req = _queue.get(key);
  if (!req) {return;}

  // Mark as dispatched so supersession no longer applies
  req.dispatched = true;
  _queue.delete(key);

  const { document, resolve } = req;

  // Fast-path: document not modified since last parse
  const cached = documentCache.getCached(document);
  if (cached) {
    resolve(cached);
    return;
  }

  // Set a timeout guard
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    resolve(null);
  }, PARSE_TIMEOUT_MS);

  try {
    const parser = await getParser();
    if (timedOut) {return;}

    // Yield before the heavy parse
    await yieldToEventLoop();
    if (timedOut) {return;}

    const source = document.getText();
    const tree = parser.parse(source);

    clearTimeout(timer);
    if (timedOut) {return;}

    documentCache.setCached(document, tree, source);
    resolve(tree);
  } catch {
    clearTimeout(timer);
    if (!timedOut) {resolve(null);}
  }
}

/** How many parse requests are currently pending. */
export function pendingCount(): number {
  return _queue.size;
}

/** Clear all pending requests (e.g. on extension deactivation). */
export function clearQueue(): void {
  for (const req of _queue.values()) {
    req.resolve(null);
  }
  _queue.clear();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
