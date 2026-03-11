import * as vscode from 'vscode';
import { getTree } from '../parser/getTree';
import { findRewriteOpportunities } from '../diagnostics/rewriteHints';

export class RewriteInlayHintProvider implements vscode.InlayHintsProvider {
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChangeInlayHints = this._onDidChange.event;

  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  async provideInlayHints(
    document: vscode.TextDocument,
    _range: vscode.Range,
    token: vscode.CancellationToken
  ): Promise<vscode.InlayHint[]> {
    if (document.languageId !== 'cpp' && document.languageId !== 'c') { return []; }

    const config = vscode.workspace.getConfiguration('cppranges');
    if (!config.get<boolean>('enabled', true)) { return []; }
    if (!config.get<boolean>('refactoring.enabled', true)) { return []; }
    if (!config.get<boolean>('inlayHints.rewriteOverlay', true)) { return []; }

    const tree = await getTree(document, token, this.outputChannel);
    if (!tree || token.isCancellationRequested) { return []; }

    const source = document.getText();
    const opportunities = findRewriteOpportunities(tree.rootNode, source);
    const hints: vscode.InlayHint[] = [];
    const seenLines = new Set<number>();

    for (const op of opportunities) {
      const start = document.positionAt(op.nodeRange[0]);
      if (seenLines.has(start.line)) { continue; }
      seenLines.add(start.line);

      const line = document.lineAt(start.line);
      const pos = new vscode.Position(start.line, line.firstNonWhitespaceCharacterIndex);

      const hint = new vscode.InlayHint(
        pos,
        `Rewrite: ${op.title.replace(/^C\+\+23 Ranges:\s*/i, '')} (Ctrl+.)`,
        vscode.InlayHintKind.Type
      );
      hint.paddingRight = true;
      hint.tooltip = 'Use Quick Fix to apply a C++ ranges rewrite for this code block.';
      hints.push(hint);
    }

    return hints;
  }

  refresh(): void {
    this._onDidChange.fire();
  }

  dispose(): void {
    this._onDidChange.dispose();
  }
}
