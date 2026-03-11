/**
 * Diagnostics provider — runs concept violation checks on C++ documents
 * and pushes results into a VS Code DiagnosticCollection.
 */

import * as vscode from 'vscode';
import { getTree } from '../parser/getTree';
import { findPipeChains } from '../analyzer/pipelineAnalyzer';
import { checkConceptViolations, checkVersionCompatibility, violationsToDiagnostics } from './conceptGuard';
import { checkPerformance } from './performanceRules';
import { buildRewriteHintDiagnostics } from './rewriteHints';

/**
 * Analyse a single document for concept violations and update the collection.
 * Safe to call on every keystroke — bails out early on cancellation.
 */
export async function updateDiagnostics(
  document: vscode.TextDocument,
  collection: vscode.DiagnosticCollection,
  outputChannel: vscode.OutputChannel,
  token?: vscode.CancellationToken
): Promise<void> {
  if (document.languageId !== 'cpp') {
    collection.delete(document.uri);
    return;
  }

  const config = vscode.workspace.getConfiguration('cppranges');
  if (!config.get<boolean>('enabled', true)) {
    collection.delete(document.uri);
    return;
  }

  const tree = await getTree(document, token ?? new vscode.CancellationTokenSource().token, outputChannel);
  if (!tree) {
    collection.delete(document.uri);
    return;
  }

  if (token?.isCancellationRequested) { return; }

  const source = document.getText();
  const chains = findPipeChains(tree, source);

  const targetVersion = config.get<string>('cppVersion', '23');

  const diagnostics: vscode.Diagnostic[] = [];

  for (const chain of chains) {
    // Concept requirement violations (red squiggles)
    const conceptViolations = checkConceptViolations(chain);
    diagnostics.push(...violationsToDiagnostics(conceptViolations, document));

    // C++ version compatibility (yellow squiggles)
    const versionViolations = checkVersionCompatibility(chain, targetVersion);
    diagnostics.push(...violationsToDiagnostics(versionViolations, document, 'version-mismatch'));

    // Performance / style hints (yellow squiggles for 'warning', grey dots for 'info')
    const perfWarnings = checkPerformance(chain);
    for (const w of perfWarnings) {
      const range = new vscode.Range(
        document.positionAt(w.nodeRange[0]),
        document.positionAt(w.nodeRange[1])
      );
      const severity = w.severity === 'warning'
        ? vscode.DiagnosticSeverity.Warning
        : vscode.DiagnosticSeverity.Hint;
      const diag = new vscode.Diagnostic(range, w.message, severity);
      diag.source = 'cppranges';
      diag.code = 'perf-hint';
      diagnostics.push(diag);
    }
  }

  // Refactoring rewrite opportunities (subtle hint underline + Quick Fix)
  diagnostics.push(...buildRewriteHintDiagnostics(tree.rootNode, source, document));

  collection.set(document.uri, diagnostics);
}
