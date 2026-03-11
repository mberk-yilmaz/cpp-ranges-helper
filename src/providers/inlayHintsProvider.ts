import * as vscode from 'vscode';
import type Parser from 'web-tree-sitter';
import { findPipeChains, type PipeChain, type PipeSegment } from '../analyzer/pipelineAnalyzer';
import * as documentCache from '../cache/documentCache';
import { getTree } from '../parser/getTree';
import type { RangeMeta } from '../data/rangeMeta';
import { buildChainDataFlow, buildConcreteOutputPreview } from './dataFlowPreview';
import { checkPerformance } from '../diagnostics/performanceRules';

/**
 * InlayHints provider for C++ Range pipelines.
 *
 * Displays dim ghost text at the end of each pipe chain showing the
 * final output type and an optional data-flow ASCII preview.
 *
 * Example:
 *   v | views::filter(is_even) | views::transform(sq)
 *   => hint: "filter -> transform: transform_view<filter_view<range<auto>, ...>, ...>"
 */
export class RangeInlayHintsProvider implements vscode.InlayHintsProvider {
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChangeInlayHints = this._onDidChange.event;

  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  async provideInlayHints(
    document: vscode.TextDocument,
    range: vscode.Range,
    token: vscode.CancellationToken
  ): Promise<vscode.InlayHint[]> {
    if (!this._isEnabled()) {return [];}

    await yieldToEventLoop();
    if (token.isCancellationRequested) {return [];}

    const tree = await this._getTree(document, token);
    if (!tree || token.isCancellationRequested) {return [];}

    const config = vscode.workspace.getConfiguration('cppranges');
    const showPreview = config.get<boolean>('inlayHints.dataFlowPreview', true);
    const source = document.getText();

    return this._buildHints(
      findPipeChains(tree, source),
      document,
      range,
      showPreview,
      token
    );
  }

  /** Force hint refresh (e.g. after settings change). */
  refresh(): void {
    this._onDidChange.fire();
  }

  dispose(): void {
    this._onDidChange.dispose();
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private _isEnabled(): boolean {
    const config = vscode.workspace.getConfiguration('cppranges');
    return config.get<boolean>('enabled', true) &&
           config.get<boolean>('inlayHints.enabled', true);
  }

  private async _getTree(
    document: vscode.TextDocument,
    token: vscode.CancellationToken
  ): Promise<Parser.Tree | undefined> {
    const tree = await getTree(document, token, this.outputChannel);
    if (tree) {this._logCacheStats(document.fileName);}
    return tree;
  }

  private _logCacheStats(fileName: string): void {
    const config = vscode.workspace.getConfiguration('cppranges');
    if (!config.get<boolean>('debug', false)) {return;}
    const s = documentCache.stats();
    this.outputChannel.appendLine(
      `[InlayHints] Parsed ${fileName} — cache: ${s.hits}H/${s.misses}M (${s.hitRate})`
    );
  }

  private _buildHints(
    chains: PipeChain[],
    document: vscode.TextDocument,
    range: vscode.Range,
    showPreview: boolean,
    token: vscode.CancellationToken
  ): vscode.InlayHint[] {
    const hints: vscode.InlayHint[] = [];
    for (const chain of chains) {
      if (token.isCancellationRequested) {break;}
      const hint = this._chainToHint(chain, document, range, showPreview);
      if (hint) {hints.push(hint);}
    }
    return hints;
  }

  private _chainToHint(
    chain: PipeChain,
    document: vscode.TextDocument,
    range: vscode.Range,
    showPreview: boolean
  ): vscode.InlayHint | undefined {
    if (chain.segments.length === 0) {return undefined;}
    if (chain.hasParseError && chain.segments.every((s) => s.hasParseError)) {return undefined;}

    const endPos = document.positionAt(chain.nodeRange[1]);
    if (!range.contains(endPos)) {return undefined;}

    const perfWarnings = checkPerformance(chain);
    const hasWarning = perfWarnings.some((w) => w.severity === 'warning');
    const hasInfo    = perfWarnings.some((w) => w.severity === 'info');

    const labelParts: vscode.InlayHintLabelPart[] = [];

    // Main type label
    const typePart = new vscode.InlayHintLabelPart(buildHintLabel(chain, showPreview));
    labelParts.push(typePart);

    // Materialization badge (last segment is eager)
    const lastSeg = chain.segments.at(-1);
    if (lastSeg?.meta && !lastSeg.meta.isLazy) {
      const rocketPart = new vscode.InlayHintLabelPart(' $(rocket)');
      const rocketTooltip = new vscode.MarkdownString(
        '$(rocket) **Terminal** — materializes range to memory (eager allocation)',
        true
      );
      rocketTooltip.supportThemeIcons = true;
      rocketPart.tooltip = rocketTooltip;
      labelParts.push(rocketPart);
    }

    // Performance badge
    if (hasWarning) {
      const badge = new vscode.InlayHintLabelPart(' $(warning)');
      badge.tooltip = new vscode.MarkdownString(
        perfWarnings.filter((w) => w.severity === 'warning').map((w) => `- ${w.message}`).join('\n'),
        true
      );
      labelParts.push(badge);
    } else if (hasInfo) {
      const badge = new vscode.InlayHintLabelPart(' $(info)');
      badge.tooltip = new vscode.MarkdownString(
        perfWarnings.filter((w) => w.severity === 'info').map((w) => `- ${w.message}`).join('\n'),
        true
      );
      labelParts.push(badge);
    }

    const hint = new vscode.InlayHint(endPos, labelParts, vscode.InlayHintKind.Type);
    hint.paddingLeft = true;
    hint.tooltip = buildTooltip(chain, perfWarnings);
    return hint;
  }
}

// ─── Module-level helpers (pure, no 'this') ───────────────────────────────────

function buildHintLabel(chain: PipeChain, showPreview: boolean): string {
  const raw = chain.outputType;
  const displayType = raw.length > 60 ? `${raw.slice(0, 57)}...` : raw;

  if (!showPreview) {
    return `/* -> ${displayType} */`;
  }

  const steps = chain.segments
    .filter((s) => !s.hasParseError)
    .map((s) => s.name)
    .join(' -> ');

  return `/* ${steps}: ${displayType} */`;
}

function buildTooltip(
  chain: PipeChain,
  perfWarnings: import('../diagnostics/performanceRules').PerfWarning[] = []
): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.supportHtml = false;

  md.appendMarkdown('### Range Pipeline\n\n');
  md.appendMarkdown(`**Input:** \`${chain.inputRangeType}\`\n\n`);
  appendSegments(md, chain.segments);
  md.appendMarkdown(`\n**Output:** \`${chain.prettyOutputType}\`\n`);
  appendComplexityFooter(md, chain);

  if (perfWarnings.length > 0) {
    md.appendMarkdown('\n\n---\n\n');
    for (const w of perfWarnings) {
      const icon = w.severity === 'warning' ? '$(warning)' : '$(info)';
      md.appendMarkdown(`${icon} **\`${w.segmentName}\`** — ${w.message}\n\n`);
    }
  }

  const dataFlow = buildChainDataFlow(chain);
  if (dataFlow) {
    md.appendMarkdown('\n\n**Data flow:**\n\n');
    md.appendCodeblock(dataFlow, '');
  }

  const concreteOutput = buildConcreteOutputPreview(chain);
  if (concreteOutput) {
    md.appendMarkdown('\n\n**Concrete output (const input):**\n\n');
    md.appendCodeblock(concreteOutput, '');
  }

  return md;
}

function appendSegments(md: vscode.MarkdownString, segments: PipeSegment[]): void {
  if (segments.length === 0) {return;}
  md.appendMarkdown('**Steps:**\n\n');
  for (const seg of segments) {
    appendSegmentLine(md, seg);
  }
}

function appendSegmentLine(md: vscode.MarkdownString, seg: PipeSegment): void {
  const icon = seg.hasParseError ? '⚠' : '->';
  const args = seg.argsText ? `(${seg.argsText})` : '';
  const complexity = seg.meta ? ` — *${seg.meta.complexity}*` : '';
  md.appendMarkdown(`${icon} \`${seg.name}${args}\`${complexity}\n\n`);
  if (seg.meta?.asciiFlowchart) {
    md.appendCodeblock(seg.meta.asciiFlowchart, '');
  }
}

function appendComplexityFooter(md: vscode.MarkdownString, chain: PipeChain): void {
  const lastMeta = getLastKnownMeta(chain);
  if (!lastMeta) {return;}

  const space = lastMeta.spaceComplexity ? ` | Space: ${lastMeta.spaceComplexity}` : '';
  md.appendMarkdown(`\n**Complexity:** ${lastMeta.complexity}${space}\n`);

  if (lastMeta.requirements.length > 0) {
    md.appendMarkdown(`\n**Requires:** \`${lastMeta.requirements.join('`, `')}\`\n`);
  }
}

function getLastKnownMeta(chain: PipeChain): RangeMeta | undefined {
  for (let i = chain.segments.length - 1; i >= 0; i--) {
    if (chain.segments[i].meta) {return chain.segments[i].meta;}
  }
  return undefined;
}

/** Yield to the Node.js event loop to keep the UI responsive. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
