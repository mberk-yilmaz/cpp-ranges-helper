import * as vscode from 'vscode';
import type Parser from 'web-tree-sitter';
import * as documentCache from '../cache/documentCache';
import { enqueueParseJob } from '../worker/parserWorker';

/**
 * Shared helper used by all providers.
 *
 * Returns the parse tree for a document:
 *  1. Cache hit  → returns immediately (sync-fast path)
 *  2. Cache miss → enqueues a background parse job and awaits it
 *
 * Respects CancellationToken: returns undefined if cancelled before parse finishes.
 */
export async function getTree(
  document: vscode.TextDocument,
  token: vscode.CancellationToken,
  outputChannel: vscode.OutputChannel
): Promise<Parser.Tree | undefined> {
  const cached = documentCache.getCached(document);
  if (cached) {return cached;}

  if (token.isCancellationRequested) {return undefined;}

  const tree = await enqueueParseJob(document);
  if (token.isCancellationRequested) {return undefined;}

  if (!tree) {
    outputChannel.appendLine(
      `[Parser] Background parse failed or timed out for ${document.fileName}`
    );
  }
  return tree ?? undefined;
}
