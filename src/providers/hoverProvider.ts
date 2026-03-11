import * as vscode from 'vscode';
import * as rangeRegistry from '../data/rangeRegistry';
import type { RangeMeta } from '../data/rangeMeta';
import { getTree } from '../parser/getTree';
import { findPipeChains, findSegmentAtPipe, type PipeChain } from '../analyzer/pipelineAnalyzer';
import { getProjectionInfo, type ProjectionInfo } from '../data/projectionMeta';
import { buildIconFlow, buildSegmentIconFlow, buildAsciiFlow } from '../utils/themeIconFlow';
import { buildConcreteOutputPreview } from './dataFlowPreview';

const CONCEPT_HIERARCHY = `
\`input_range\` ⊆ \`forward_range\` ⊆ \`bidirectional_range\` ⊆ \`random_access_range\` ⊆ \`contiguous_range\`
`;

/**
 * HoverProvider for std::views::* and std::ranges::* symbols.
 *
 * Provides:
 *  - Per-symbol: complexity, requirements, ASCII flowchart
 *  - On a pipe chain: full type-propagation summary
 */
export class RangeHoverProvider implements vscode.HoverProvider {
  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<vscode.Hover | undefined> {
    const config = vscode.workspace.getConfiguration('cppranges');
    if (!config.get<boolean>('enabled', true)) {return undefined;}
    if (!config.get<boolean>('hover.enabled', true)) {return undefined;}

    // Debounce: yield first
    await yieldToEventLoop();
    if (token.isCancellationRequested) {return undefined;}

    // Try to identify the word under cursor as a range symbol
    const wordRange = document.getWordRangeAtPosition(
      position,
      // Match qualified identifiers: std::views::filter, views::filter, filter
      /[\w:]+/
    );
    if (!wordRange) {return undefined;}

    const word = document.getText(wordRange);
    const meta = rangeRegistry.get(word);

    if (meta) {
      return new vscode.Hover(buildSymbolHover(meta), wordRange);
    }

    // Check projection algorithms (std::sort, std::find_if, etc.)
    const projInfo = getProjectionInfo(word);
    if (projInfo) {
      return new vscode.Hover(buildProjectionHover(projInfo), wordRange);
    }

    // No direct symbol match — check if cursor is on a pipe chain
    const tree = await getTree(document, token, this.outputChannel);
    if (!tree || token.isCancellationRequested) {return undefined;}

    const source = document.getText();
    const offset = document.offsetAt(position);
    const chains = findPipeChains(tree, source);

    // Check for pipe-operator hover first (more specific)
    const pipeHit = findSegmentAtPipe(chains, offset);
    if (pipeHit) {
      const pipePos = document.positionAt(offset);
      return new vscode.Hover(
        buildPipeHover(pipeHit.chain, pipeHit.segIndex),
        new vscode.Range(pipePos, document.positionAt(offset + 1))
      );
    }

    for (const chain of chains) {
      if (offset >= chain.nodeRange[0] && offset <= chain.nodeRange[1]) {
        return new vscode.Hover(
          buildChainHover(chain, source),
          new vscode.Range(
            document.positionAt(chain.nodeRange[0]),
            document.positionAt(chain.nodeRange[1])
          )
        );
      }
    }

    return undefined;
  }
}

// ─── Content builders ─────────────────────────────────────────────────────────

function buildSymbolHover(meta: RangeMeta): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.supportThemeIcons = true;

  // Title
  md.appendMarkdown(`## \`${meta.symbol}\`\n\n`);
  md.appendMarkdown(
    `**Category:** ${meta.category} | **${meta.cppVersion}** | Header: \`${meta.header}\`\n\n`
  );

  // Description
  md.appendMarkdown(`${meta.description}\n\n`);

  // Separator
  md.appendMarkdown('---\n\n');

  // Complexity
  md.appendMarkdown(`**Time Complexity:** ${meta.complexity}\n\n`);
  md.appendMarkdown(`**Space Complexity:** ${meta.spaceComplexity}\n\n`);

  // Requirements
  if (meta.requirements.length > 0) {
    md.appendMarkdown(
      `**Requires:** \`${meta.requirements.join('`, `')}\`\n\n`
    );
    md.appendMarkdown(`${CONCEPT_HIERARCHY}\n`);
  }

  // Lazy/Eager
  md.appendMarkdown(
    `**Evaluation:** ${meta.isLazy ? 'Lazy (view)' : '$(rocket) Eager (algorithm)'}\n\n`
  );

  // Output type — theme-icon single-step visual
  md.appendMarkdown(`**Data flow:**\n\n`);
  md.appendMarkdown(`$(circle-small) **${meta.symbol}** → \`${meta.outputConcept}\`\n\n`);

  // Transformation logic
  if (meta.transformationLogic) {
    md.appendMarkdown(`**Logic:** ${meta.transformationLogic}\n\n`);
  }

  // Refactoring patterns
  if (meta.refactoringPatterns.length > 0) {
    md.appendMarkdown(
      `**Can replace:** ${meta.refactoringPatterns.map((p) => '`' + p + '`').join(', ')}\n\n`
    );
  }

  // Notes
  if (meta.notes) {
    md.appendMarkdown(`> **Note:** ${meta.notes}\n\n`);
  }

  // Deep-link
  md.appendMarkdown(`[$(book) Open cppreference](${cpprefUrl(meta)})\n`);

  return md;
}

function buildChainHover(
  chain: import('../analyzer/pipelineAnalyzer').PipeChain,
  _source: string
): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.supportThemeIcons = true;

  md.appendMarkdown('## Range Pipeline\n\n');
  md.appendMarkdown(`\`${buildAsciiFlow(chain)}\`\n\n`);
  md.appendMarkdown(buildIconFlow(chain));
  md.appendMarkdown('\n\n---\n\n');

  // Per-segment detail table
  for (const seg of chain.segments) {
    if (seg.meta) {
      md.appendMarkdown(`**\`${seg.qualifiedName}\`** — ${seg.meta.description}\n\n`);
      md.appendMarkdown(`&nbsp;&nbsp;Complexity: *${seg.meta.complexity}* | Output: \`${seg.prettyOutputType}\`\n\n`);
    }
  }

  const complexitySection = buildPipelineComplexitySection(chain);
  if (complexitySection) {
    md.appendMarkdown('**Pipeline complexity (stage-by-stage):**\n\n');
    md.appendMarkdown(complexitySection);
    md.appendMarkdown('\n');
  }

  const lastSeg = chain.segments.at(-1);
  if (lastSeg?.meta && !lastSeg.meta.isLazy) {
    md.appendMarkdown('\n$(rocket) **Terminal:** Materializes to memory — breaks lazy chain\n');
  }

  md.appendMarkdown(`\n**Final output:** \`${chain.prettyOutputType}\`\n\n`);

  const concreteOutput = buildConcreteOutputPreview(chain);
  if (concreteOutput) {
    md.appendMarkdown('**Concrete output (const input):**\n\n');
    md.appendCodeblock(concreteOutput, '');
    md.appendMarkdown('\n');
  }

  // Deep-link to the last known segment's cppreference page
  const lastKnown = [...chain.segments].reverse().find((s) => s.meta !== undefined);
  if (lastKnown?.meta) {
    md.appendMarkdown(`[$(book) Open cppreference](${cpprefUrl(lastKnown.meta)})\n`);
  }

  return md;
}

function buildPipeHover(chain: PipeChain, segIndex: number): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;
  md.supportThemeIcons = true;

  const seg = chain.segments[segIndex];
  const inputType = segIndex === 0
    ? chain.inputRangeType
    : chain.segments[segIndex - 1].outputType;
  const inputPretty = segIndex === 0
    ? chain.inputRangeType
    : chain.segments[segIndex - 1].prettyOutputType;

  md.appendMarkdown('## Pipe `|` — Intermediate State\n\n');
  md.appendMarkdown(`**Input into this stage:** \`${inputPretty}\`\n\n`);

  if (seg) {
    md.appendMarkdown(buildSegmentIconFlow(inputType, seg, seg.prettyOutputType));
    md.appendMarkdown('\n\n');
    if (seg.meta) {
      md.appendMarkdown(`**Complexity:** ${seg.meta.complexity}\n\n`);
      if (seg.meta.requirements.length > 0) {
        md.appendMarkdown(`**Requires:** \`${seg.meta.requirements.join('`, `')}\`\n\n`);
      }
    }
    md.appendMarkdown(`**Output of this stage:** \`${seg.prettyOutputType}\`\n`);
  }

  return md;
}

function buildProjectionHover(info: ProjectionInfo): vscode.MarkdownString {
  const md = new vscode.MarkdownString('', true);
  md.isTrusted = true;

  md.appendMarkdown(`## \`${info.symbol}\`\n\n`);
  md.appendMarkdown('**C++20** | Header: `<algorithm>`\n\n');
  md.appendMarkdown('Supports **projection** — transforms each element before processing.\n\n');
  md.appendMarkdown('---\n\n');

  md.appendMarkdown(`**Signature:** \`${info.signature}\`\n\n`);

  md.appendMarkdown('**Before (boilerplate lambda):**\n\n');
  md.appendCodeblock(info.oldStyle, 'cpp');

  md.appendMarkdown('**After (with projection):**\n\n');
  md.appendCodeblock(info.example, 'cpp');

  if (info.projectionCount === 2) {
    md.appendMarkdown('> **Note:** This algorithm accepts **two** independent projections (one per range).\n\n');
  }

  md.appendMarkdown('**Projection** is any callable: `&T::member`, lambda, or `std::identity{}`.\n');

  return md;
}

function cpprefUrl(meta: RangeMeta): string {
  const symbol = meta.symbol;
  const name = symbol
    .replace(/^std::ranges::/, '')
    .replace(/^std::views::/, '')
    .replace(/^ranges::/, '')
    .replace(/^views::/, '')
    .toLowerCase();

  const exactUrlOverrides: Record<string, string> = {
    'std::ranges::count': 'https://en.cppreference.com/w/cpp/algorithm/ranges/count.html',
    'std::ranges::count_if': 'https://en.cppreference.com/w/cpp/algorithm/ranges/count_if',
    'std::ranges::find_if': 'https://en.cppreference.com/w/cpp/algorithm/ranges/find_if',
    'std::ranges::find_if_not': 'https://en.cppreference.com/w/cpp/algorithm/ranges/find_if_not',
    'std::ranges::copy_if': 'https://en.cppreference.com/w/cpp/algorithm/ranges/copy_if',
    'std::ranges::remove_if': 'https://en.cppreference.com/w/cpp/algorithm/ranges/remove',
  };
  const exactOverride = exactUrlOverrides[symbol];
  if (exactOverride) {
    return exactOverride;
  }

  // std::ranges algorithms live under /cpp/algorithm/ranges/*
  const algorithmNames = new Set([
    'for_each',
    'find',
    'find_if',
    'count',
    'count_if',
    'copy',
    'transform',
    'sort',
    'fold_left',
    'fold_right',
  ]);
  if (/^(std::)?ranges::/.test(symbol) && algorithmNames.has(name)) {
    return `https://en.cppreference.com/w/cpp/algorithm/ranges/${name}`;
  }

  // std::views adapters are usually documented as *_view pages.
  if (/^(std::)?views::/.test(symbol)) {
    const conceptPage = meta.outputConcept.replace(/<.*$/, '').toLowerCase();
    if (conceptPage.endsWith('_view')) {
      return `https://en.cppreference.com/w/cpp/ranges/${conceptPage}`;
    }
  }

  // Remaining ranges entities (subrange, to, begin/end/size/empty/distance, etc.)
  return `https://en.cppreference.com/w/cpp/ranges/${name}`;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function buildPipelineComplexitySection(chain: PipeChain): string {
  const lines: string[] = [];

  for (const seg of chain.segments) {
    if (!seg.meta) { continue; }
    lines.push(`- \`${seg.name}\`: ${seg.meta.complexity}`);
  }

  const lastKnown = [...chain.segments].reverse().find((s) => s.meta !== undefined);
  if (lastKnown?.meta) {
    lines.push(`- Space (final stage): ${lastKnown.meta.spaceComplexity}`);
  }

  return lines.join('\n');
}
