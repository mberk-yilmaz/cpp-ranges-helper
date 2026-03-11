/**
 * Performance heuristics for C++ range pipelines.
 *
 * Analyzes a PipeChain and returns zero or more PerfWarning objects
 * describing suboptimal patterns found in the pipeline.
 */

import type { PipeChain } from '../analyzer/pipelineAnalyzer';
import { conceptTier, CONCEPT_TIER } from './conceptGuard';

export interface PerfWarning {
  /** The segment short name that triggered this warning, e.g. 'reverse' */
  segmentName: string;
  /** Human-readable warning message */
  message: string;
  /** Severity level */
  severity: 'warning' | 'info';
  /** Byte range [start, end] of the triggering node — used for diagnostic squiggle placement */
  nodeRange: [number, number];
}

// ─── Rules ────────────────────────────────────────────────────────────────────

/**
 * Check all performance rules against a pipeline chain.
 * Returns an array of warnings (empty = all good).
 */
export function checkPerformance(chain: PipeChain): PerfWarning[] {
  const warnings: PerfWarning[] = [];

  let consecutiveTransforms = 0;

  for (let i = 0; i < chain.segments.length; i++) {
    const seg = chain.segments[i];
    const inputConcept = seg.inputType;

    // ── Rule 1: views::reverse requires bidirectional_range ─────────────────
    if (seg.name === 'reverse') {
      const inputTier = conceptTier(inputConcept);
      if (inputTier >= 0 && inputTier < CONCEPT_TIER['bidirectional_range']) {
        warnings.push({
          segmentName: seg.name,
          message: `views::reverse requires bidirectional_range — input is weaker (${inputConcept}), causing O(N) latency`,
          severity: 'warning',
          nodeRange: seg.nodeRange,
        });
      }
    }

    // ── Rule 2: views::join — O(N) flattening note ───────────────────────────
    if (seg.name === 'join') {
      warnings.push({
        segmentName: seg.name,
        message: 'views::join flattens lazily but iterating is O(N) over all inner elements',
        severity: 'info',
        nodeRange: seg.nodeRange,
      });
    }

    // ── Rule 3: ranges::to / terminal materialisation ────────────────────────
    if (seg.name === 'to' || seg.qualifiedName?.includes('ranges::to')) {
      warnings.push({
        segmentName: seg.name,
        message: 'ranges::to<vector> materializes the entire range into heap memory (eager allocation)',
        severity: 'info',
        nodeRange: seg.nodeRange,
      });
    }

    // ── Rule 4: sort on non-random-access ────────────────────────────────────
    if (seg.name === 'sort') {
      const inputTier = conceptTier(inputConcept);
      if (inputTier >= 0 && inputTier < CONCEPT_TIER['random_access_range']) {
        warnings.push({
          segmentName: seg.name,
          message: `views::sort / ranges::sort requires random_access_range — input is weaker (${inputConcept})`,
          severity: 'warning',
          nodeRange: seg.nodeRange,
        });
      }
    }

    // ── Rule 5: 3+ consecutive transforms without a filter ───────────────────
    if (seg.name === 'transform') {
      consecutiveTransforms++;
    } else if (seg.name !== 'filter') {
      consecutiveTransforms = 0;
    }

    if (consecutiveTransforms >= 3) {
      warnings.push({
        segmentName: seg.name,
        message: '3 or more consecutive transforms — consider merging into a single transform for clarity',
        severity: 'info',
        nodeRange: seg.nodeRange,
      });
      // Reset so we don't emit this on every subsequent transform
      consecutiveTransforms = 0;
    }
  }

  return warnings;
}
