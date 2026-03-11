import * as vscode from 'vscode';
import { getTree } from '../parser/getTree';
import { findRewriteOpportunities } from '../diagnostics/rewriteHints';

export class RewriteCodeLensProvider implements vscode.CodeLensProvider {
  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  async provideCodeLenses(
    document: vscode.TextDocument,
    token: vscode.CancellationToken
  ): Promise<vscode.CodeLens[]> {
    if (document.languageId !== 'cpp' && document.languageId !== 'c') { return []; }

    const config = vscode.workspace.getConfiguration('cppranges');
    if (!config.get<boolean>('enabled', true)) { return []; }
    if (!config.get<boolean>('refactoring.enabled', true)) { return []; }
    if (!config.get<boolean>('codeLens.rewriteHints', true)) { return []; }

    const tree = await getTree(document, token, this.outputChannel);
    if (!tree || token.isCancellationRequested) { return []; }

    const source = document.getText();
    const opportunities = findRewriteOpportunities(tree.rootNode, source);

    return opportunities.map((op) => {
      const start = document.positionAt(op.nodeRange[0]);
      const range = new vscode.Range(start, start);
      const lens = new vscode.CodeLens(range, {
        title: 'Rewrite options available',
        command: 'cppranges.showRewriteOptions',
        arguments: [document.uri, start.line, start.character],
      });
      return lens;
    });
  }
}
