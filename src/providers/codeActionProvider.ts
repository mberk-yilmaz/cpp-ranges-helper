import * as vscode from 'vscode';
import { getTree } from '../parser/getTree';
import type { Refactoring } from '../refactoring/refactoringBase';
import { LoopToFilterRefactoring } from '../refactoring/loopToFilter';
import { ForEachToRangeRefactoring } from '../refactoring/forEachToRange';
import { TransformToViewRefactoring } from '../refactoring/transformToView';
import { LoopToFilterTransformRefactoring } from '../refactoring/loopToFilterTransform';
import { NestedLoopToJoinRefactoring } from '../refactoring/nestedLoopToJoin';
import { ProjectionRefactoring } from '../refactoring/projectionRefactoring';

/** All registered refactorings, evaluated in order. */
const REFACTORINGS: Refactoring[] = [
  new LoopToFilterRefactoring(),
  new LoopToFilterTransformRefactoring(),
  new ForEachToRangeRefactoring(),
  new TransformToViewRefactoring(),
  new NestedLoopToJoinRefactoring(),
  new ProjectionRefactoring(),
];

export class RangeCodeActionProvider implements vscode.CodeActionProvider {
  static readonly providedCodeActionKinds = [
    vscode.CodeActionKind.QuickFix,
    vscode.CodeActionKind.RefactorRewrite,
  ];

  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  async provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.CodeAction[]> {
    const config = vscode.workspace.getConfiguration('cppranges');
    if (!config.get<boolean>('enabled', true)) {return [];}
    if (!config.get<boolean>('refactoring.enabled', true)) {return [];}

    await yieldToEventLoop();
    if (token.isCancellationRequested) {return [];}

    const tree = await getTree(document, token, this.outputChannel);
    if (!tree || token.isCancellationRequested) {return [];}

    const source = document.getText();
    const cursorOffset = document.offsetAt(range.start);

    // Find the smallest AST node that contains the cursor
    const cursorNode = tree.rootNode.descendantForIndex(cursorOffset);
    if (!cursorNode) {return [];}

    const actions: vscode.CodeAction[] = [];
    const rewriteDiagnostics = context.diagnostics.filter((d) => d.code === 'rewrite-hint');
    const requestedQuickFix = !!context.only?.contains(vscode.CodeActionKind.QuickFix);
    const useQuickFix = rewriteDiagnostics.length > 0 || requestedQuickFix;

    for (const refactoring of REFACTORINGS) {
      if (token.isCancellationRequested) {break;}
      try {
        const action = this._tryBuildAction(
          refactoring,
          cursorNode,
          source,
          document,
          useQuickFix,
          rewriteDiagnostics
        );
        if (action) {actions.push(action);}
      } catch (err) {
        this.outputChannel.appendLine(
          `[CodeAction] Refactoring "${refactoring.title}" error: ${String(err)}`
        );
      }
    }

    return actions;
  }

  private _tryBuildAction(
    refactoring: import('../refactoring/refactoringBase').Refactoring,
    cursorNode: import('web-tree-sitter').SyntaxNode,
    source: string,
    document: vscode.TextDocument,
    useQuickFix: boolean,
    rewriteDiagnostics: vscode.Diagnostic[]
  ): vscode.CodeAction | null {
    if (!refactoring.detect(cursorNode, source)) {return null;}
    const result = refactoring.transform(cursorNode, source);
    if (!result) {return null;}

    const edit = new vscode.WorkspaceEdit();
    const nodeStart = document.positionAt(result.nodeRange[0]);
    const nodeEnd = document.positionAt(result.nodeRange[1]);
    edit.replace(document.uri, new vscode.Range(nodeStart, nodeEnd), result.replacement);

    if (result.insertBefore) {
      edit.insert(document.uri, document.positionAt(result.insertBefore.offset), result.insertBefore.text);
    }

    const kind = useQuickFix
      ? vscode.CodeActionKind.QuickFix
      : vscode.CodeActionKind.RefactorRewrite;
    const action = new vscode.CodeAction(refactoring.title, kind);
    action.edit = edit;
    if (useQuickFix) {
      if (rewriteDiagnostics.length > 0) {
        action.diagnostics = rewriteDiagnostics;
      }
      action.isPreferred = true;
    }
    return action;
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
