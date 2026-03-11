import type Parser from 'web-tree-sitter';
import * as rangeRegistry from '../data/rangeRegistry';
import type { RangeMeta } from '../data/rangeMeta';
import { breadcrumbType } from '../utils/typePrettifier';
import { resolveConstArray, resolveVarType } from './constValueResolver';

// ─── Public types ────────────────────────────────────────────────────────────

export interface PipeSegment {
  /** Resolved short name, e.g. "filter" */
  name: string;
  /** Fully qualified symbol, e.g. "std::views::filter" */
  qualifiedName: string;
  /** RangeMeta if the symbol is known, undefined for unknown/user adapters */
  meta: RangeMeta | undefined;
  /** The inferred input range concept coming into this segment */
  inputType: string;
  /** The inferred output range concept leaving this segment */
  outputType: string;
  /** Human-readable breadcrumb version of outputType, e.g. "Source (vector<int>) ➜ Transform ➜ Filter" */
  prettyOutputType: string;
  /** Raw argument text from source */
  argsText: string;
  /** Source range [startByte, endByte] of this segment's call node */
  nodeRange: [number, number];
  /** True if the Tree-sitter node contains an ERROR child */
  hasParseError: boolean;
}

export interface PipeChain {
  /** The source of the entire pipe expression */
  sourceText: string;
  /** The inferred type of the "left-most" input (range source) */
  inputRangeType: string;
  /** All pipe segments in order */
  segments: PipeSegment[];
  /** Final output type after all segments */
  outputType: string;
  /** Human-readable breadcrumb version of outputType */
  prettyOutputType: string;
  /** Byte range in source [start, end] */
  nodeRange: [number, number];
  /** True if any segment or the base has an ERROR node */
  hasParseError: boolean;
  /** Actual constant values from a constexpr/const initializer, if resolved */
  inputValues?: string[];
  /** True if inputValues was truncated (original had > 8 elements) */
  inputValuesTruncated?: boolean;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Known namespace prefixes that indicate a std::ranges / std::views call.
 */
const RANGE_NAMESPACES = new Set([
  'views', 'ranges', 'std::views', 'std::ranges',
]);

/**
 * Recursively collect all "|" binary_expression nodes from a subtree,
 * flattening left-associative chains into a flat list.
 *
 * For `a | b | c`, tree-sitter gives:
 *   binary_expression(
 *     left: binary_expression(left: a, op: |, right: b),
 *     op: |,
 *     right: c
 *   )
 * We flatten this into [a, b, c].
 */
function flattenPipeChain(node: Parser.SyntaxNode): Parser.SyntaxNode[] {
  if (node.type !== 'binary_expression') {
    return [node];
  }
  const op = node.childForFieldName('operator');
  if (op?.text !== '|') {
    return [node];
  }
  const left = node.childForFieldName('left');
  const right = node.childForFieldName('right');
  if (!left || !right) {
    return [node];
  }
  return [...flattenPipeChain(left), right];
}

/**
 * Resolve a call_expression node's function name to a qualified symbol.
 * Handles:
 *   - views::filter          → "std::views::filter"
 *   - std::views::filter     → "std::views::filter"
 *   - filter                 → "std::views::filter" (if in registry)
 */
function resolveSymbol(segmentNode: Parser.SyntaxNode): { short: string; qualified: string } | null {
  const rawText = getSegmentSymbolText(segmentNode);
  if (!rawText) {return null;}

  // Try direct registry lookup first
  const directMeta = rangeRegistry.get(rawText);
  if (directMeta) {
    return { short: directMeta.shortName, qualified: directMeta.symbol };
  }

  // Extract the final identifier from a qualified name
  const parts = rawText.split('::');
  const shortName = parts.at(-1) ?? '';
  const ns = parts.slice(0, -1).join('::');

  // Only consider range namespace qualifiers
  if (ns && !RANGE_NAMESPACES.has(ns)) {
    return null;
  }

  // Attempt to look up by short name
  const meta = rangeRegistry.get(shortName);
  if (meta) {
    return { short: meta.shortName, qualified: meta.symbol };
  }

  // Unknown symbol but in range namespace — keep it
  if (RANGE_NAMESPACES.has(ns)) {
    const qualified = ns.startsWith('std')
      ? rawText
      : `std::${ns}::${shortName}`;
    return { short: shortName, qualified };
  }

  return null;
}

function getSegmentSymbolText(segmentNode: Parser.SyntaxNode): string {
  if (segmentNode.type === 'call_expression') {
    const funcNode = segmentNode.childForFieldName('function');
    return funcNode?.text.trim() ?? '';
  }

  // Adaptor objects can appear without call syntax, e.g. `| std::views::reverse`
  // so the segment node itself is the symbol expression.
  let text = segmentNode.text.trim();
  while (text.startsWith('(') && text.endsWith(')')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

/**
 * Extract raw argument text from a call_expression node.
 */
function extractArgsText(callNode: Parser.SyntaxNode, source: string): string {
  const argsNode = callNode.childForFieldName('arguments');
  if (!argsNode) {return '';}
  // Strip outer parentheses
  const raw = source.slice(argsNode.startIndex, argsNode.endIndex);
  return raw.slice(1, -1).trim();
}

/**
 * Check if a subtree contains any ERROR or MISSING nodes.
 */
function hasErrorNode(node: Parser.SyntaxNode): boolean {
  if (node.type === 'ERROR' || node.isMissing) {return true;}
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child && hasErrorNode(child)) {return true;}
  }
  return false;
}

// ─── Type Inference ───────────────────────────────────────────────────────────

/**
 * Propagate types through a chain of segments.
 * For each segment, the inputType = previous segment's outputType.
 * The outputType is derived from the RangeMeta.outputConcept,
 * substituting the input type token.
 */
function propagateTypes(segments: PipeSegment[], baseInputType: string): void {
  let currentType = baseInputType;
  for (const seg of segments) {
    seg.inputType = currentType;
    if (seg.meta) {
      seg.outputType = seg.meta.outputConcept.replace(/\bV\b/, currentType);
    } else {
      seg.outputType = `unknown_view<${currentType}>`;
    }
    seg.prettyOutputType = breadcrumbType(seg.outputType);
    currentType = seg.outputType;
  }
}

// ─── Main Analyzer ───────────────────────────────────────────────────────────

/**
 * Given a byte offset in the source (e.g. cursor position on a `|` operator),
 * find which chain and segment index the pipe belongs to.
 *
 * The pipe operator between segment[i-1] and segment[i] occupies the gap
 * between segment[i-1].nodeRange[1] and segment[i].nodeRange[0].
 * For the pipe before segment[0], the gap is between the chain start and segment[0].
 *
 * Returns the chain + segIndex (the segment to the RIGHT of the pipe).
 */
export function findSegmentAtPipe(
  chains: PipeChain[],
  offset: number
): { chain: PipeChain; segIndex: number } | undefined {
  for (const chain of chains) {
    if (offset < chain.nodeRange[0] || offset > chain.nodeRange[1]) {continue;}

    for (let i = 0; i < chain.segments.length; i++) {
      const seg = chain.segments[i];
      const pipeStart = i === 0
        ? chain.nodeRange[0]
        : chain.segments[i - 1].nodeRange[1];
      const pipeEnd = seg.nodeRange[0];

      if (offset >= pipeStart && offset <= pipeEnd) {
        return { chain, segIndex: i };
      }
    }
  }
  return undefined;
}

/**
 * Walk the AST and find all top-level pipe chains.
 *
 * A "top-level" chain is a `|` binary_expression that is NOT itself
 * the left child of another `|` binary_expression (to avoid duplicates).
 */
export function findPipeChains(tree: Parser.Tree, source: string): PipeChain[] {
  const chains: PipeChain[] = [];

  function visit(node: Parser.SyntaxNode): void {
    if (
      node.type === 'binary_expression' &&
      node.childForFieldName('operator')?.text === '|'
    ) {
      const parent = node.parent;
      const isNestedLeft =
        parent?.type === 'binary_expression' &&
        parent.childForFieldName('operator')?.text === '|' &&
        parent.childForFieldName('left') === node;

      if (!isNestedLeft) {
        const chain = buildChain(node, source);
        if (chain.segments.length > 0) {
          chains.push(chain);
        }
        // Don't recurse into the chain — we've already handled it
        return;
      }
    }

    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (child) {visit(child);}
    }
  }

  visit(tree.rootNode);
  return chains;
}

/**
 * Build a PipeChain from a top-level `|` binary_expression node.
 */
function buildChain(node: Parser.SyntaxNode, source: string): PipeChain {
  const flatNodes = flattenPipeChain(node);

  // First element is the range source (input)
  const [baseNode, ...segmentNodes] = flatNodes;
  const constArray = resolveConstArray(baseNode, source);
  const inputRangeType = constArray?.typeLabel ?? inferBaseType(baseNode, source);

  const segments: PipeSegment[] = [];

  for (const segNode of segmentNodes) {
    const resolved = resolveSymbol(segNode);
    if (!resolved) {
      // Could be a partial/error parse — emit unknown segment
      segments.push({
        name: '?',
        qualifiedName: '?',
        meta: undefined,
        inputType: '',
        outputType: 'unknown_range',
        prettyOutputType: 'unknown_range',
        argsText: '',
        nodeRange: [segNode.startIndex, segNode.endIndex],
        hasParseError: true,
      });
      continue;
    }

    const meta = rangeRegistry.get(resolved.qualified);
    const argsText = segNode.type === 'call_expression'
      ? extractArgsText(segNode, source)
      : '';
    const parseError = hasErrorNode(segNode);

    segments.push({
      name: resolved.short,
      qualifiedName: resolved.qualified,
      meta,
      inputType: '',           // filled by propagateTypes
      outputType: '',          // filled by propagateTypes
      prettyOutputType: '',    // filled by propagateTypes
      argsText,
      nodeRange: [segNode.startIndex, segNode.endIndex],
      hasParseError: parseError,
    });
  }

  propagateTypes(segments, inputRangeType);

  const outputType = segments.length > 0
    ? (segments.at(-1)!.outputType)
    : inputRangeType;

  const chainHasError = hasErrorNode(node) ||
    segments.some((s) => s.hasParseError);

  return {
    sourceText: source.slice(node.startIndex, node.endIndex),
    inputRangeType,
    segments,
    outputType,
    prettyOutputType: breadcrumbType(outputType),
    nodeRange: [node.startIndex, node.endIndex],
    hasParseError: chainHasError,
    ...(constArray
      ? {
          inputValues: constArray.values,
          inputValuesTruncated: constArray.truncated,
        }
      : {}),
  };
}

/**
 * Infer a human-readable type label for the leftmost (base) node.
 */
function inferBaseType(node: Parser.SyntaxNode, source: string): string {
  const text = source.slice(node.startIndex, node.endIndex).trim();

  // iota(0, 10) → iota_view<int>
  if (/\biota\b/.test(text)) { return 'iota_view<int>'; }
  // repeat(...) → repeat_view<T>
  if (/\brepeat\b/.test(text)) { return 'repeat_view<T>'; }
  // single(...) → single_view<T>
  if (/\bsingle\b/.test(text)) { return 'single_view<T>'; }
  // empty<T>() → empty_view<T>
  if (/\bempty\b/.test(text)) { return 'empty_view<T>'; }
  // String literals
  if (text.startsWith('"')) { return 'range<char>'; }

  // Named variable — try to resolve real declared C++ type from the AST
  if (/^[a-zA-Z_]\w*$/.test(text)) {
    const declType = resolveVarType(node, source);
    if (declType) {
      // Keep word boundaries intact (for concept/container matching),
      // but strip noisy qualifiers and duplicate whitespace.
      return declType
        .replace(/\bstd::/g, '')
        .replace(/\bconstexpr\b/g, '')
        .replace(/\bconst\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    return 'range<auto>';
  }

  return 'range<auto>';
}
