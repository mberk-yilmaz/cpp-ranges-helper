/**
 * Theme Icon Flow builder for C++ range pipeline hover docs.
 *
 * Produces a Markdown string using VS Code Fluent/Codicon theme icons
 * to visualise the data-flow through a pipeline. Requires
 * `MarkdownString.supportThemeIcons = true` at the call site.
 *
 * Example output:
 *   $(database) **Input:** `range<auto>`
 *     $(arrow-small-down)
 *   $(symbol-method) **views::transform** → `[ f(x) ]`
 *     $(arrow-small-down)
 *   $(filter) **views::filter** → `[ x | pred(x) ]`
 *     $(arrow-small-down)
 *   $(output) **Output:** `Source (range<auto>) ➜ Transform ➜ Filter`
 */

import type { PipeChain, PipeSegment } from '../analyzer/pipelineAnalyzer';

// ─── Icon map ─────────────────────────────────────────────────────────────────

const ICON: Record<string, string> = {
  filter:              '$(filter)',
  transform:           '$(symbol-method)',
  reverse:             '$(arrow-swap)',
  take:                '$(fold)',
  drop:                '$(unfold)',
  take_while:          '$(fold)',
  drop_while:          '$(unfold)',
  join:                '$(type-hierarchy)',
  join_with:           '$(type-hierarchy)',
  zip:                 '$(git-merge)',
  zip_transform:       '$(git-merge)',
  enumerate:           '$(list-ordered)',
  chunk:               '$(split-horizontal)',
  chunk_by:            '$(split-horizontal)',
  stride:              '$(diff-renamed)',
  slide:               '$(diff-renamed)',
  adjacent:            '$(diff-renamed)',
  adjacent_transform:  '$(diff-renamed)',
  cartesian_product:   '$(table)',
  iota:                '$(symbol-numeric)',
  repeat:              '$(sync)',
  single:              '$(circle-small)',
  empty:               '$(circle-outline)',
  to:                  '$(rocket)',
  default:             '$(circle-small)',
};

function iconFor(segName: string): string {
  return ICON[segName] ?? ICON['default'];
}

// ─── Inline description per view ─────────────────────────────────────────────

function descFor(seg: PipeSegment): string {
  if (seg.meta?.description) {
    // Keep it short: first sentence only
    const dot = seg.meta.description.indexOf('.');
    return dot > 0 ? seg.meta.description.slice(0, dot + 1) : seg.meta.description;
  }

  const builtIn: Record<string, string> = {
    filter:    '[ x | pred(x) ]',
    transform: '[ f(x) ]',
    reverse:   '[ ←→ ]',
    take:      '[ first N ]',
    drop:      '[ skip N ]',
    join:      '[ flatten ]',
    zip:       '[ (a,b) pairs ]',
    enumerate: '[ (i,x) pairs ]',
    chunk:     '[ N-size chunks ]',
    stride:    '[ every Nth ]',
  };
  return builtIn[seg.name] ?? '';
}

// ─── Builder ─────────────────────────────────────────────────────────────────

const ARROW = '&nbsp;&nbsp;$(arrow-small-down)';

/**
 * Build a Markdown string visualising the full pipeline with theme icons.
 * Caller must set `md.supportThemeIcons = true`.
 */
export function buildIconFlow(chain: PipeChain): string {
  const lines: string[] = [];

  // Input row
  lines.push(`$(database) **Input:** \`${chain.inputRangeType}\``);

  for (const seg of chain.segments) {
    lines.push(ARROW);
    const icon = iconFor(seg.name);
    const args = seg.argsText ? `(${seg.argsText})` : '';
    const desc = descFor(seg);
    const descPart = desc ? ` → \`${desc}\`` : '';
    lines.push(`${icon} **${seg.qualifiedName}${args}**${descPart}`);
  }

  lines.push(ARROW);
  lines.push(`$(output) **Output:** \`${chain.prettyOutputType}\``);

  return lines.join('\n\n');
}

/**
 * Build a horizontal ASCII flow chart for the pipeline.
 * Example: `[Input] ──> (filter) ──> (transform) ──> [Output]`
 */
export function buildAsciiFlow(chain: PipeChain): string {
  const parts: string[] = [];
  parts.push(`[ ${chain.inputRangeType} ]`);
  
  for (const seg of chain.segments) {
    parts.push(`──> ( ${seg.name} )`);
  }
  
  parts.push(`──> [ ${chain.prettyOutputType} ]`);
  return parts.join(' ');
}

/**
 * Build a single-step icon visual for a specific segment.
 * Used in pipe-operator hover.
 */
export function buildSegmentIconFlow(
  inputType: string,
  seg: PipeSegment,
  outputPretty: string
): string {
  const lines: string[] = [];
  lines.push(`$(database) **Input:** \`${inputType}\``);
  lines.push(ARROW);

  const icon = iconFor(seg.name);
  const args = seg.argsText ? `(${seg.argsText})` : '';
  const desc = descFor(seg);
  const descPart = desc ? ` → \`${desc}\`` : '';
  lines.push(`${icon} **${seg.qualifiedName}${args}**${descPart}`);

  lines.push(ARROW);
  lines.push(`$(output) **Output:** \`${outputPretty}\``);

  return lines.join('\n\n');
}
