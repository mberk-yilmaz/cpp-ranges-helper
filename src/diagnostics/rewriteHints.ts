import * as vscode from 'vscode';
import type Parser from 'web-tree-sitter';
import type { Refactoring } from '../refactoring/refactoringBase';
import { LoopToFilterRefactoring } from '../refactoring/loopToFilter';
import { ForEachToRangeRefactoring } from '../refactoring/forEachToRange';
import { TransformToViewRefactoring } from '../refactoring/transformToView';
import { ProjectionRefactoring } from '../refactoring/projectionRefactoring';

const REWRITE_REFACTORINGS: Refactoring[] = [
  new LoopToFilterRefactoring(),
  new ForEachToRangeRefactoring(),
  new TransformToViewRefactoring(),
  new ProjectionRefactoring(),
];

export interface RewriteOpportunity {
  nodeRange: [number, number];
  title: string;
}

export function findRewriteOpportunities(
  root: Parser.SyntaxNode,
  source: string
): RewriteOpportunity[] {
  const opportunities: RewriteOpportunity[] = [];
  const seen = new Set<string>();

  walk(root, (node) => {
    if (!isCandidateNode(node.type)) { return; }

    for (const refactoring of REWRITE_REFACTORINGS) {
      if (!refactoring.detect(node, source)) { continue; }
      const result = refactoring.transform(node, source);
      if (!result) { continue; }

      const key = `${result.nodeRange[0]}:${result.nodeRange[1]}`;
      if (seen.has(key)) { continue; }
      seen.add(key);

      opportunities.push({
        nodeRange: result.nodeRange,
        title: refactoring.title,
      });
    }
  });

  return opportunities;
}

/**
 * Build lightweight hint diagnostics for code regions that have rewrite options.
 * The user sees a subtle underline and can open Quick Fix to apply rewrites.
 */
export function buildRewriteHintDiagnostics(
  root: Parser.SyntaxNode,
  source: string,
  document: vscode.TextDocument
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  const opportunities = findRewriteOpportunities(root, source);
  for (const op of opportunities) {
    const range = new vscode.Range(
      document.positionAt(op.nodeRange[0]),
      document.positionAt(op.nodeRange[1])
    );

    const diag = new vscode.Diagnostic(
      range,
      `Rewrite available: ${op.title}. Use Quick Fix (Ctrl+.) to apply.`,
      vscode.DiagnosticSeverity.Hint
    );
    diag.source = 'cppranges';
    diag.code = 'rewrite-hint';
    diagnostics.push(diag);
  }

  return diagnostics;
}

function isCandidateNode(type: string): boolean {
  return type === 'for_range_loop' || type === 'call_expression' || type === 'expression_statement';
}

function walk(node: Parser.SyntaxNode, visit: (node: Parser.SyntaxNode) => void): void {
  visit(node);
  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (child) { walk(child, visit); }
  }
}
