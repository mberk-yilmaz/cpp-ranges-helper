/**
 * Concept Guard — cross-references each view's iterator requirements
 * against the actual input range concept, flagging mismatches as diagnostics.
 *
 * Example violations:
 *   views::reverse on a forward_range  → error (needs bidirectional_range)
 *   views::sort    on a list-like type → error (needs random_access_range)
 */

import * as vscode from 'vscode';
import type { PipeChain } from '../analyzer/pipelineAnalyzer';

export interface ConceptViolation {
  /** Byte offsets for the view call node */
  nodeRange: [number, number];
  /** Human-readable violation message */
  message: string;
  /** VS Code diagnostic severity */
  severity: vscode.DiagnosticSeverity;
}

// ─── Concept tier ordering ────────────────────────────────────────────────────

/**
 * Maps both range concept keywords AND common STL container names to tier.
 * Higher tier = stronger iterator guarantee.
 *
 * Range concept keywords let existing type strings like "bidirectional_range" work.
 * Container names let real C++ types like "vector<int>" resolve correctly.
 */
export const CONCEPT_TIER: Record<string, number> = {
  // Concept keywords (appear literally in outputConcept / inputType strings)
  input_range:              0,
  forward_range:            1,
  bidirectional_range:      2,
  random_access_range:      3,
  contiguous_range:         4,
  // STL containers — strongest concept each satisfies
  forward_list:             1,
  unordered_set:            1,
  unordered_map:            1,
  unordered_multiset:       1,
  unordered_multimap:       1,
  list:                     2,
  set:                      2,
  map:                      2,
  multiset:                 2,
  multimap:                 2,
  vector:                   3,  // random_access_range
  deque:                    3,
  string:                   4,  // contiguous_range
  string_view:              4,
  array:                    4,
  span:                     4,
  // Lazy views — conservative defaults (depends on input, use lower bound)
  iota_view:                3,
  repeat_view:              3,
  filter_view:              1,  // only guarantees forward_range minimum
  transform_view:           1,
};

/**
 * Return the highest concept tier found in a type/concept string,
 * or -1 if no known concept keyword or container name is present.
 */
export function conceptTier(typeStr: string): number {
  // Normalise: strip std:: prefix, collapse whitespace
  const s = typeStr.replace(/std::/g, '').replace(/\s+/g, ' ');
  let best = -1;
  for (const [name, tier] of Object.entries(CONCEPT_TIER)) {
    // Use word-boundary-aware match: "vector" should not match "unordered_vector"
    if (new RegExp(`\\b${name}\\b`).test(s) && tier > best) {
      best = tier;
    }
  }
  return best;
}

/** Human-readable name for a tier index. */
function tierName(tier: number): string {
  return Object.entries(CONCEPT_TIER).find(([, t]) => t === tier)?.[0] ?? 'unknown_range';
}

// ─── Requirement extraction ───────────────────────────────────────────────────

/**
 * Determine the minimum required concept tier for a view segment,
 * using its RangeMeta requirements list or a hardcoded fallback table.
 */
function requiredTier(segName: string, metaRequirements: string[]): number {
  // First: derive from RangeMeta if available
  let best = -1;
  for (const req of metaRequirements) {
    const t = CONCEPT_TIER[req];
    if (t !== undefined && t > best) { best = t; }
  }
  if (best >= 0) { return best; }

  // Fallback hardcoded table for views not in registry
  const HARDCODED: Record<string, number> = {
    reverse:          CONCEPT_TIER['bidirectional_range'],
    sort:             CONCEPT_TIER['random_access_range'],
    slide:            CONCEPT_TIER['forward_range'],
    adjacent:         CONCEPT_TIER['forward_range'],
    adjacent_transform: CONCEPT_TIER['forward_range'],
    chunk_by:         CONCEPT_TIER['forward_range'],
  };
  return HARDCODED[segName] ?? -1;
}

// ─── Main checker ─────────────────────────────────────────────────────────────

/**
 * Check all concept requirements for a pipeline chain.
 * Returns violations (empty = all satisfied).
 */
export function checkConceptViolations(chain: PipeChain): ConceptViolation[] {
  const violations: ConceptViolation[] = [];

  for (const seg of chain.segments) {
    const requirements = seg.meta?.requirements ?? [];
    const required = requiredTier(seg.name, requirements);
    if (required < 0) { continue; }   // no known requirement

    const actualTier = conceptTier(seg.inputType);
    if (actualTier < 0) { continue; } // input type unknown — skip silently

    if (actualTier < required) {
      violations.push({
        nodeRange: seg.nodeRange,
        message:
          `\`${seg.qualifiedName}\` requires \`${tierName(required)}\` ` +
          `but input satisfies only \`${tierName(actualTier)}\``,
        severity: vscode.DiagnosticSeverity.Error,
      });
    }
  }

  return violations;
}

/**
 * Convert ConceptViolation objects to VS Code Diagnostic objects.
 * Caller must supply the document so byte offsets can be converted to positions.
 */
export function violationsToDiagnostics(
  violations: ConceptViolation[],
  document: vscode.TextDocument,
  code = 'concept-violation'
): vscode.Diagnostic[] {
  return violations.map((v) => {
    const range = new vscode.Range(
      document.positionAt(v.nodeRange[0]),
      document.positionAt(v.nodeRange[1])
    );
    const diag = new vscode.Diagnostic(range, v.message, v.severity);
    diag.source = 'cppranges';
    diag.code = code;
    return diag;
  });
}

// ─── C++ version compatibility check ─────────────────────────────────────────

/** Numeric tier for each supported standard. Higher = newer. */
const VERSION_TIER: Partial<Record<string, number>> = {
  'C++20': 20,
  'C++23': 23,
  'C++26': 26,
};

/**
 * Flags pipeline segments whose required C++ version exceeds the project target.
 *
 * @param chain       The pipe chain to inspect.
 * @param targetVer   The configured version string, e.g. "20", "23", "26".
 */
export function checkVersionCompatibility(
  chain: PipeChain,
  targetVer: string
): ConceptViolation[] {
  const targetTier = VERSION_TIER[`C++${targetVer}`] ?? 20;
  const violations: ConceptViolation[] = [];

  for (const seg of chain.segments) {
    if (!seg.meta) { continue; }
    const required = VERSION_TIER[seg.meta.cppVersion] ?? 20;
    if (required > targetTier) {
      violations.push({
        nodeRange: seg.nodeRange,
        message:
          `\`${seg.qualifiedName}\` requires ${seg.meta.cppVersion} ` +
          `but the project is configured for C++${targetVer}`,
        severity: vscode.DiagnosticSeverity.Warning,
      });
    }
  }

  return violations;
}
