/**
 * Metadata schema for a single C++ Range adapter, factory, terminator or utility.
 * This is the canonical type used throughout the extension for all range symbol lookups.
 */
export interface RangeMeta {
  /** Fully qualified symbol, e.g. "std::views::filter" */
  symbol: string;
  /** Short name used in code, e.g. "filter" */
  shortName: string;
  /** Required header, e.g. "<ranges>" */
  header: string;
  /** Functional category of this symbol */
  category: 'adapter' | 'factory' | 'terminator' | 'utility';
  /** Which C++ standard introduced this */
  cppVersion: 'C++20' | 'C++23' | 'C++26';
  /** Range concept requirements on the input, e.g. ["input_range", "indirect_unary_predicate"] */
  requirements: string[];
  /** The range concept / view type the output satisfies, e.g. "filter_view<V, Pred>" */
  outputConcept: string;
  /** Time complexity description */
  complexity: string;
  /** Space complexity description */
  spaceComplexity: string;
  /** True for lazy views, false for eager algorithms */
  isLazy: boolean;
  /** Supports the pipe operator | */
  pipeSupport: boolean;
  /** 1–2 sentence human-readable description */
  description: string;
  /** How this view transforms the input, as a string template */
  transformationLogic: string;
  /** Simple ASCII art showing data flow */
  asciiFlowchart: string;
  /** Code patterns that can be refactored to use this view */
  refactoringPatterns: string[];
  /** Extra notes, edge cases, gotchas */
  notes: string;
  /**
   * True if this algorithm accepts an optional projection parameter.
   * e.g. std::ranges::sort(range, comp, proj)
   * Projection transforms each element before comparison/processing.
   */
  supportsProjection?: boolean;
  /**
   * Signature of the projection parameter, e.g.
   * "Proj proj = {}" or "Proj1 proj1 = {}, Proj2 proj2 = {}"
   */
  projectionSignature?: string;
  /**
   * Example showing projection usage, e.g.
   * "std::ranges::sort(people, {}, &Person::age)"
   */
  projectionExample?: string;
}
