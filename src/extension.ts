import * as vscode from 'vscode';
import { RangeInlayHintsProvider } from './providers/inlayHintsProvider';
import { RangeHoverProvider } from './providers/hoverProvider';
import { RangeCodeActionProvider } from './providers/codeActionProvider';
import { RewriteCodeLensProvider } from './providers/rewriteCodeLensProvider';
import { RewriteInlayHintProvider } from './providers/rewriteInlayHintProvider';
import * as documentCache from './cache/documentCache';
import { disposeParser } from './parser/treeSitterInit';
import { clearQueue } from './worker/parserWorker';
import { updateDiagnostics } from './diagnostics/diagnosticsProvider';

const CPP_SELECTOR: vscode.DocumentSelector = [
  { language: 'cpp', scheme: 'file' },
  { language: 'cpp', scheme: 'untitled' },
  { language: 'c', scheme: 'file' },
];

export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel('C++ Ranges Helper');
  context.subscriptions.push(outputChannel);

  outputChannel.appendLine('[C++ Ranges Helper] Activating...');

  // ── Providers ───────────────────────────────────────────────────────────────

  const inlayHintsProvider = new RangeInlayHintsProvider(outputChannel);
  context.subscriptions.push(
    vscode.languages.registerInlayHintsProvider(CPP_SELECTOR, inlayHintsProvider),
    inlayHintsProvider
  );

  const rewriteInlayHintProvider = new RewriteInlayHintProvider(outputChannel);
  context.subscriptions.push(
    vscode.languages.registerInlayHintsProvider(CPP_SELECTOR, rewriteInlayHintProvider),
    rewriteInlayHintProvider
  );

  const hoverProvider = new RangeHoverProvider(outputChannel);
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(CPP_SELECTOR, hoverProvider)
  );

  const codeActionProvider = new RangeCodeActionProvider(outputChannel);
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      CPP_SELECTOR,
      codeActionProvider,
      { providedCodeActionKinds: RangeCodeActionProvider.providedCodeActionKinds }
    )
  );

  const rewriteCodeLensProvider = new RewriteCodeLensProvider(outputChannel);
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(CPP_SELECTOR, rewriteCodeLensProvider)
  );

  // ── Diagnostics ──────────────────────────────────────────────────────────────

  const conceptDiagnostics = vscode.languages.createDiagnosticCollection('cppranges-concepts');
  context.subscriptions.push(conceptDiagnostics);

  let diagDebounce: ReturnType<typeof setTimeout> | undefined;
  const scheduleDiagnostics = (doc: vscode.TextDocument): void => {
    if (diagDebounce) { clearTimeout(diagDebounce); }
    diagDebounce = setTimeout(() => {
      updateDiagnostics(doc, conceptDiagnostics, outputChannel).catch(() => {/* silent */});
    }, 400);
  };

  // Run on the active editor immediately on activation
  if (vscode.window.activeTextEditor?.document.languageId === 'cpp') {
    scheduleDiagnostics(vscode.window.activeTextEditor.document);
  }

  // ── Document lifecycle hooks ─────────────────────────────────────────────────

  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((doc) => {
      documentCache.evict(doc);
      conceptDiagnostics.delete(doc.uri);
    }),

    vscode.workspace.onDidChangeTextDocument((event) => {
      // Invalidate stale cache entry; re-parse will happen lazily on next provider call
      documentCache.evict(event.document);
      // Trigger inlay hint refresh
      inlayHintsProvider.refresh();
      rewriteInlayHintProvider.refresh();
      // Schedule concept diagnostics
      scheduleDiagnostics(event.document);
    }),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor?.document.languageId === 'cpp') {
        scheduleDiagnostics(editor.document);
      }
    }),

    // Settings change: reset cache capacity and refresh
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('cppranges')) {
        const config = vscode.workspace.getConfiguration('cppranges');
        const newSize = config.get<number>('cache.maxSize', 50);
        documentCache.resetCapacity(newSize);
        documentCache.clearAll();
        inlayHintsProvider.refresh();
        rewriteInlayHintProvider.refresh();
        updateStatusBar();
        outputChannel.appendLine('[C++ Ranges Helper] Configuration reloaded.');
      }
    })
  );

  // ── Status bar — C++ version picker ──────────────────────────────────────────

  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = 'cppranges.selectCppVersion';
  statusBarItem.tooltip = 'C++ Ranges Helper: click to change target C++ version';
  context.subscriptions.push(statusBarItem);

  function updateStatusBar(): void {
    const ver = vscode.workspace
      .getConfiguration('cppranges')
      .get<string>('cppVersion', '23');
    statusBarItem.text = `$(versions) C++${ver}`;
    const lang = vscode.window.activeTextEditor?.document.languageId;
    if (lang === 'cpp' || lang === 'c') {
      statusBarItem.show();
    } else {
      statusBarItem.hide();
    }
  }

  updateStatusBar();

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar())
  );

  // ── Commands ─────────────────────────────────────────────────────────────────

  context.subscriptions.push(
    vscode.commands.registerCommand('cppranges.selectCppVersion', async () => {
      const current = vscode.workspace
        .getConfiguration('cppranges')
        .get<string>('cppVersion', '23');

      const VERSIONS = [
        { ver: '20', desc: 'filter, transform, take, drop, join, reverse, iota, ...' },
        { ver: '23', desc: 'adds stride, chunk, zip, enumerate, cartesian_product, repeat, to, ...' },
        { ver: '26', desc: 'future/proposed extensions — no version warnings' },
      ];

      const items: vscode.QuickPickItem[] = VERSIONS.map((v) => {
        const item: vscode.QuickPickItem = {
          label: `C++${v.ver}`,
          description: v.desc,
        };
        if (current === v.ver) { item.detail = '$(check) currently selected'; }
        return item;
      });

      const picked = await vscode.window.showQuickPick(items, {
        title: 'Select Target C++ Standard',
        placeHolder: `Current: C++${current}`,
      });

      if (!picked) { return; }
      const ver = picked.label.match(/\d+/)?.[0];
      if (!ver) { return; }

      await vscode.workspace
        .getConfiguration('cppranges')
        .update('cppVersion', ver, vscode.ConfigurationTarget.Global);
    }),

    vscode.commands.registerCommand('cppranges.showCacheStats', () => {
      const s = documentCache.stats();
      vscode.window.showInformationMessage(
        `C++ Ranges Helper Cache — Hits: ${s.hits} | Misses: ${s.misses} | Rate: ${s.hitRate}`
      );
    }),

    vscode.commands.registerCommand('cppranges.clearCache', () => {
      documentCache.clearAll();
      inlayHintsProvider.refresh();
      vscode.window.showInformationMessage('C++ Ranges Helper: Parse cache cleared.');
    }),

    vscode.commands.registerCommand(
      'cppranges.showRewriteOptions',
      async (uri: vscode.Uri, line: number, character: number) => {
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc, { preview: false });
        const pos = new vscode.Position(line, character);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        await vscode.commands.executeCommand('editor.action.quickFix');
      }
    )
  );

  outputChannel.appendLine('[C++ Ranges Helper] Ready.');
}

export function deactivate(): void {
  clearQueue();
  disposeParser();
  documentCache.clearAll();
}

export { updateDiagnostics } from './diagnostics/diagnosticsProvider';
