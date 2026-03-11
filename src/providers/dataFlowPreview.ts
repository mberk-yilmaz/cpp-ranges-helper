import type { PipeChain, PipeSegment } from '../analyzer/pipelineAnalyzer';

/**
 * TASK-008: Data flow preview generator for range pipelines.
 *
 * Generates a concrete example of how data flows through a pipe chain,
 * targeting the C++23 proof-of-concept views: enumerate and zip.
 * Falls back to ASCII-art descriptions from ranges-meta.json for other views.
 */

interface DataFlowExample {
  /** Short label shown inline: "[0,'a'],[1,'b']..." */
  inline: string;
  /** Multi-line ASCII art for tooltip */
  ascii: string;
}

// ─── View-specific example generators ────────────────────────────────────────

type ExampleGen = (input: string, args: string) => DataFlowExample;

const VIEW_EXAMPLES: Record<string, ExampleGen> = {
  // C++23 proof-of-concept: enumerate
  enumerate: (input) => ({
    inline: `[(0,${sampleFirst(input)}),(1,${sampleSecond(input)}),(2,...)...]`,
    ascii:
      `Input:    ${input}\n` +
      `          ↓  views::enumerate\n` +
      `Output:  [(0,${sampleFirst(input)}), (1,${sampleSecond(input)}), (2,...), ...]`,
  }),

  // C++23 proof-of-concept: zip
  zip: (_input, args) => {
    const ranges = args ? args.split(',').map((a) => a.trim()) : ['r1', 'r2'];
    const r1 = ranges[0] ?? 'r1';
    const r2 = ranges[1] ?? 'r2';
    return {
      inline: `[(${r1}[0],${r2}[0]),(${r1}[1],${r2}[1]),...]`,
      ascii:
        `Input A:  ${r1} → [a₀, a₁, a₂, ...]\n` +
        `Input B:  ${r2} → [b₀, b₁, b₂, ...]\n` +
        `          ↓  views::zip\n` +
        `Output:  [(a₀,b₀), (a₁,b₁), (a₂,b₂), ...]`,
    };
  },

  // zip_transform
  zip_transform: (_input, args) => {
    const parts = args ? args.split(',').map((a) => a.trim()) : ['f', 'r1', 'r2'];
    const fn = parts[0] ?? 'f';
    return {
      inline: `[${fn}(a₀,b₀), ${fn}(a₁,b₁), ...]`,
      ascii:
        `Input A:  [a₀, a₁, a₂, ...]\n` +
        `Input B:  [b₀, b₁, b₂, ...]\n` +
        `          ↓  views::zip_transform(${fn})\n` +
        `Output:  [${fn}(a₀,b₀), ${fn}(a₁,b₁), ...]`,
    };
  },

  // Common adapters for completeness
  filter: (input, args) => {
    const pred = compactArg(args) || 'pred';
    return {
      inline: `[e ∈ ${input} | ${pred}(e)]`,
      ascii:
        `Input:   ${input} → [1, 2, 3, 4, 5, ...]\n` +
        `         ↓  views::filter(${pred})\n` +
        `Output:  [elements where ${pred}(e) == true]`,
    };
  },

  transform: (input, args) => {
    const fn = compactArg(args) || 'f';
    return {
      inline: `[${fn}(e) for e ∈ ${input}]`,
      ascii:
        `Input:   ${input} → [e₀, e₁, e₂, ...]\n` +
        `         ↓  views::transform(${fn})\n` +
        `Output:  [${fn}(e₀), ${fn}(e₁), ${fn}(e₂), ...]`,
    };
  },

  take: (input, args) => {
    const n = compactArg(args) || 'n';
    return {
      inline: `first ${n} of ${input}`,
      ascii:
        `Input:   ${input} → [e₀, e₁, ..., eₙ₋₁, eₙ, ...]\n` +
        `         ↓  views::take(${n})\n` +
        `Output:  [e₀, e₁, ..., eₙ₋₁]`,
    };
  },

  drop: (input, args) => {
    const n = compactArg(args) || 'n';
    return {
      inline: `${input} after ${n}`,
      ascii:
        `Input:   ${input} → [e₀, ..., eₙ₋₁, eₙ, eₙ₊₁, ...]\n` +
        `         ↓  views::drop(${n})\n` +
        `Output:  [eₙ, eₙ₊₁, ...]`,
    };
  },

  reverse: (input) => ({
    inline: `${input} reversed`,
    ascii:
      `Input:   ${input} → [e₀, e₁, e₂, e₃]\n` +
      `         ↓  views::reverse\n` +
      `Output:  [e₃, e₂, e₁, e₀]`,
  }),

  chunk: (input, args) => {
    const n = compactArg(args) || 'n';
    return {
      inline: `${input} in chunks of ${n}`,
      ascii:
        `Input:   ${input} → [e₀, e₁, e₂, e₃, e₄, e₅, ...]\n` +
        `         ↓  views::chunk(${n})\n` +
        `Output:  [[e₀,e₁,...,eₙ₋₁], [eₙ,...,e₂ₙ₋₁], ...]`,
    };
  },

  stride: (input, args) => {
    const n = compactArg(args) || 'n';
    return {
      inline: `every ${n}th of ${input}`,
      ascii:
        `Input:   ${input} → [e₀, e₁, e₂, e₃, e₄, e₅, ...]\n` +
        `         ↓  views::stride(${n})\n` +
        `Output:  [e₀, eₙ, e₂ₙ, ...]`,
    };
  },

  adjacent: (input, args) => {
    const n = compactArg(args) || 'N';
    return {
      inline: `${n}-tuples from ${input}`,
      ascii:
        `Input:   ${input} → [e₀, e₁, e₂, e₃, ...]\n` +
        `         ↓  views::adjacent<${n}>\n` +
        `Output:  [(e₀,e₁,...), (e₁,e₂,...), ...]`,
    };
  },

  slide: (input, args) => {
    const n = compactArg(args) || 'n';
    return {
      inline: `sliding windows of ${n}`,
      ascii:
        `Input:   ${input} → [e₀, e₁, e₂, e₃, ...]\n` +
        `         ↓  views::slide(${n})\n` +
        `Output:  [[e₀..eₙ₋₁], [e₁..eₙ], [e₂..eₙ₊₁], ...]`,
    };
  },

  cartesian_product: (_input, args) => {
    const ranges = args ? args.split(',').map((a) => a.trim()) : ['A', 'B'];
    const r1 = ranges[0] ?? 'A';
    const r2 = ranges[1] ?? 'B';
    return {
      inline: `all (${r1}ᵢ,${r2}ⱼ) pairs`,
      ascii:
        `Input A: ${r1} → [a₀, a₁]\n` +
        `Input B: ${r2} → [b₀, b₁]\n` +
        `         ↓  views::cartesian_product\n` +
        `Output:  [(a₀,b₀),(a₀,b₁),(a₁,b₀),(a₁,b₁)]`,
    };
  },
};

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * Build a data flow preview for the entire chain.
 * Returns the ASCII art for tooltip display.
 */
export function buildChainDataFlow(chain: PipeChain): string {
  if (chain.segments.length === 0) {return '';}

  const lines: string[] = [];
  let currentLabel = chain.inputRangeType;

  for (const seg of chain.segments) {
    if (seg.hasParseError) {continue;}
    const example = getSegmentExample(seg, currentLabel);
    if (example) {
      lines.push(example.ascii);
      lines.push('');
      currentLabel = seg.outputType;
    }
  }

  return lines.join('\n').trimEnd();
}

/**
 * Build a short inline example for a single segment.
 */
export function buildSegmentInline(seg: PipeSegment, inputLabel: string): string {
  const example = getSegmentExample(seg, inputLabel);
  return example?.inline ?? seg.meta?.asciiFlowchart ?? '';
}

/**
 * Try to simulate the final output values for constant inputs.
 *
 * This is intentionally conservative: only adapters that can be evaluated
 * safely from text patterns are applied. Unknown steps stop simulation.
 */
export function buildConcreteOutputPreview(chain: PipeChain): string | undefined {
  if (!chain.inputValues || chain.inputValues.length === 0) {return undefined;}

  let values = [...chain.inputValues];

  for (const seg of chain.segments) {
    if (seg.hasParseError) {return undefined;}

    switch (seg.name) {
    case 'filter': {
      const next = applyFilter(values, seg.argsText);
      if (!next) {return undefined;}
      values = next;
      break;
    }
    case 'take': {
      const count = firstInt(seg.argsText);
      if (count === undefined) {return undefined;}
      values = values.slice(0, Math.max(0, count));
      break;
    }
    case 'drop': {
      const count = firstInt(seg.argsText);
      if (count === undefined) {return undefined;}
      values = values.slice(Math.max(0, count));
      break;
    }
    case 'reverse':
      values = [...values].reverse();
      break;
    case 'stride': {
      const step = firstInt(seg.argsText);
      if (step === undefined || step <= 0) {return undefined;}
      values = values.filter((_, i) => i % step === 0);
      break;
    }
    default:
      return undefined;
    }
  }

  const suffix = chain.inputValuesTruncated ? ', ...' : '';
  return `[${values.join(', ')}${suffix}]`;
}

// ─── Internal ─────────────────────────────────────────────────────────────────

/**
 * Collapse a multi-line or long argument string to a compact single-line form
 * suitable for display inside ASCII art / inlay hint labels.
 *
 * Lambda bodies are replaced with a λ placeholder.
 * Other long strings are truncated at maxLen characters.
 */
function compactArg(text: string, maxLen = 28): string {
  if (!text) { return ''; }
  // Collapse whitespace/newlines to single spaces
  const oneLine = text.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();

  // Lambda: always compress to a stable, short display token.
  const lambdaMatch = oneLine.match(/^\[[^\]]*\]\s*\([^)]*\)\s*\{\s*return\s+(.+?)\s*;/);
  if (lambdaMatch) { return `λ: ${lambdaMatch[1].slice(0, 20).trim()}`; }
  if (/^\[/.test(oneLine)) { return 'λ'; }

  if (oneLine.length <= maxLen) { return oneLine; }
  return `${oneLine.slice(0, maxLen - 1)}…`;
}

function getSegmentExample(seg: PipeSegment, inputLabel: string): DataFlowExample | null {
  const gen = VIEW_EXAMPLES[seg.name];
  if (gen) {
    return gen(inputLabel, seg.argsText);
  }
  // Fall back to meta's asciiFlowchart as a static description
  if (seg.meta?.asciiFlowchart) {
    return {
      inline: seg.meta.asciiFlowchart,
      ascii: seg.meta.asciiFlowchart,
    };
  }
  return null;
}

function sampleFirst(label: string): string {
  // Guess a sample element based on the range label
  if (label.includes('int') || label.includes('iota')) {return '0';}
  if (label.includes('char') || label.includes('string')) {return "'a'";}
  if (label.includes('float') || label.includes('double')) {return '0.0';}
  return 'e₀';
}

function sampleSecond(label: string): string {
  if (label.includes('int') || label.includes('iota')) {return '1';}
  if (label.includes('char') || label.includes('string')) {return "'b'";}
  if (label.includes('float') || label.includes('double')) {return '1.0';}
  return 'e₁';
}

function firstInt(text: string): number | undefined {
  const m = text.match(/-?\d+/);
  return m ? Number.parseInt(m[0], 10) : undefined;
}

function applyFilter(values: string[], argsText: string): string[] | undefined {
  const allowed = extractEqualityLiterals(argsText);
  if (allowed.length > 0) {
    const set = new Set(allowed);
    return values.filter((v) => set.has(v));
  }

  const comparison = extractNumericComparison(argsText);
  if (comparison) {
    return values.filter((v) => {
      const n = Number(v.replace(/'/g, ''));
      if (!Number.isFinite(n)) { return false; }
      switch (comparison.op) {
      case '>': return n > comparison.rhs;
      case '>=': return n >= comparison.rhs;
      case '<': return n < comparison.rhs;
      case '<=': return n <= comparison.rhs;
      default: return false;
      }
    });
  }

  // Common shorthand names: even / odd
  if (/\beven\b/i.test(argsText)) {
    return values.filter((v) => {
      const n = Number(v.replace(/'/g, ''));
      return Number.isFinite(n) && n % 2 === 0;
    });
  }
  if (/\bodd\b/i.test(argsText)) {
    return values.filter((v) => {
      const n = Number(v.replace(/'/g, ''));
      return Number.isFinite(n) && Math.abs(n % 2) === 1;
    });
  }

  // Basic modulo predicates: x % 2 == 0
  const modMatch = argsText.match(/%\s*(\d+)\s*==\s*(-?\d+)/);
  if (modMatch) {
    const mod = Number.parseInt(modMatch[1], 10);
    const eq = Number.parseInt(modMatch[2], 10);
    if (!Number.isFinite(mod) || mod === 0) {return undefined;}
    return values.filter((v) => {
      const n = Number(v.replace(/'/g, ''));
      return Number.isFinite(n) && n % mod === eq;
    });
  }

  return undefined;
}

function extractEqualityLiterals(argsText: string): string[] {
  const out: string[] = [];
  const re = /==\s*('(?:\\.|[^'])*'|"(?:\\.|[^"])*"|-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(argsText)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function extractNumericComparison(argsText: string): { op: '>' | '>=' | '<' | '<='; rhs: number } | null {
  const flat = argsText.replace(/\s+/g, ' ');

  // x > 2 / x >= 2 / x < 2 / x <= 2
  const lhsVar = flat.match(/\b[a-zA-Z_]\w*\b\s*(<=|>=|<|>)\s*(-?\d+(?:\.\d+)?)/);
  if (lhsVar) {
    const rhs = Number(lhsVar[2]);
    if (Number.isFinite(rhs)) {
      return { op: lhsVar[1] as '>' | '>=' | '<' | '<=', rhs };
    }
  }

  // 2 < x  (flip operator)
  const rhsVar = flat.match(/(-?\d+(?:\.\d+)?)\s*(<=|>=|<|>)\s*\b[a-zA-Z_]\w*\b/);
  if (rhsVar) {
    const lhsNum = Number(rhsVar[1]);
    if (!Number.isFinite(lhsNum)) { return null; }
    const flip: Record<string, '>' | '>=' | '<' | '<='> = {
      '<': '>',
      '<=': '>=',
      '>': '<',
      '>=': '<=',
    };
    return { op: flip[rhsVar[2]], rhs: lhsNum };
  }

  return null;
}
