/**
 * Projection support metadata for std::ranges algorithms.
 *
 * Many C++20 range algorithms accept an optional `proj` parameter that
 * transforms each element before comparison or processing. This allows
 * writing clean, expressive code without boilerplate lambdas.
 *
 * Pattern:
 *   algorithm(range, comp_or_{}, proj)
 *   algorithm(range, proj)   // for unary algorithms
 *
 * Examples:
 *   std::ranges::sort(people, {}, &Person::age)
 *   std::ranges::find(people, "Alice", &Person::name)
 *   std::ranges::count_if(people, pred, &Person::active)
 */

export interface ProjectionInfo {
  /** Fully qualified algorithm symbol */
  symbol: string;
  /** Short display name */
  shortName: string;
  /** Parameter signature with projection */
  signature: string;
  /** Concrete usage example */
  example: string;
  /** Old-style code this replaces */
  oldStyle: string;
  /** Whether it takes a binary comparator before the projection */
  hasBinaryComparator: boolean;
  /** Whether it takes a unary predicate before the projection */
  hasUnaryPredicate: boolean;
  /** Number of projection parameters (most have 1, zip-like have 2) */
  projectionCount: 1 | 2;
}

export const PROJECTION_ALGORITHMS: ProjectionInfo[] = [
  // ── Sorting ──────────────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::sort',
    shortName: 'sort',
    signature: 'sort(range, comp = {}, proj = {})',
    example: 'std::ranges::sort(people, {}, &Person::age)',
    oldStyle: 'std::sort(v.begin(), v.end(), [](const T& a, const T& b){ return a.age < b.age; })',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::stable_sort',
    shortName: 'stable_sort',
    signature: 'stable_sort(range, comp = {}, proj = {})',
    example: 'std::ranges::stable_sort(people, std::greater{}, &Person::age)',
    oldStyle: 'std::stable_sort(v.begin(), v.end(), comparator)',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::partial_sort',
    shortName: 'partial_sort',
    signature: 'partial_sort(range, middle, comp = {}, proj = {})',
    example: 'std::ranges::partial_sort(v, v.begin()+3, {}, &T::score)',
    oldStyle: 'std::partial_sort(begin, middle, end, comp)',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  // ── Searching ─────────────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::find',
    shortName: 'find',
    signature: 'find(range, value, proj = {})',
    example: 'std::ranges::find(people, "Alice", &Person::name)',
    oldStyle: 'std::find_if(v.begin(), v.end(), [](const T& x){ return x.name == "Alice"; })',
    hasBinaryComparator: false,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::find_if',
    shortName: 'find_if',
    signature: 'find_if(range, pred, proj = {})',
    example: 'std::ranges::find_if(people, is_adult, &Person::age)',
    oldStyle: 'std::find_if(v.begin(), v.end(), [](const T& x){ return pred(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::find_if_not',
    shortName: 'find_if_not',
    signature: 'find_if_not(range, pred, proj = {})',
    example: 'std::ranges::find_if_not(people, is_adult, &Person::age)',
    oldStyle: 'std::find_if_not(v.begin(), v.end(), [](const T& x){ return pred(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  // ── Counting ──────────────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::count',
    shortName: 'count',
    signature: 'count(range, value, proj = {})',
    example: 'std::ranges::count(people, "Smith", &Person::surname)',
    oldStyle: 'std::count_if(v.begin(), v.end(), [](const T& x){ return x.surname == "Smith"; })',
    hasBinaryComparator: false,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::count_if',
    shortName: 'count_if',
    signature: 'count_if(range, pred, proj = {})',
    example: 'std::ranges::count_if(people, is_adult, &Person::age)',
    oldStyle: 'std::count_if(v.begin(), v.end(), [](const T& x){ return is_adult(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  // ── Min / Max ─────────────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::min_element',
    shortName: 'min_element',
    signature: 'min_element(range, comp = {}, proj = {})',
    example: 'std::ranges::min_element(people, {}, &Person::age)',
    oldStyle: 'std::min_element(v.begin(), v.end(), [](const T& a, const T& b){ return a.age < b.age; })',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::max_element',
    shortName: 'max_element',
    signature: 'max_element(range, comp = {}, proj = {})',
    example: 'std::ranges::max_element(people, {}, &Person::age)',
    oldStyle: 'std::max_element(v.begin(), v.end(), [](const T& a, const T& b){ return a.age < b.age; })',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::min',
    shortName: 'min',
    signature: 'min(range, comp = {}, proj = {})',
    example: 'std::ranges::min(scores, {}, &Score::value)',
    oldStyle: 'std::min({...}, [](const T& a, const T& b){ return a.value < b.value; })',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::max',
    shortName: 'max',
    signature: 'max(range, comp = {}, proj = {})',
    example: 'std::ranges::max(scores, {}, &Score::value)',
    oldStyle: 'std::max({...}, comparator)',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  // ── Transforming ──────────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::transform',
    shortName: 'transform',
    signature: 'transform(range, out, func, proj = {})',
    example: 'std::ranges::transform(people, out, to_string, &Person::age)',
    oldStyle: 'std::transform(v.begin(), v.end(), out, [](const T& x){ return to_string(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  // ── Filtering / Partitioning ───────────────────────────────────────────────
  {
    symbol: 'std::ranges::remove_if',
    shortName: 'remove_if',
    signature: 'remove_if(range, pred, proj = {})',
    example: 'std::ranges::remove_if(people, is_minor, &Person::age)',
    oldStyle: 'std::remove_if(v.begin(), v.end(), [](const T& x){ return is_minor(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::partition',
    shortName: 'partition',
    signature: 'partition(range, pred, proj = {})',
    example: 'std::ranges::partition(people, is_adult, &Person::age)',
    oldStyle: 'std::partition(v.begin(), v.end(), [](const T& x){ return is_adult(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::stable_partition',
    shortName: 'stable_partition',
    signature: 'stable_partition(range, pred, proj = {})',
    example: 'std::ranges::stable_partition(people, is_adult, &Person::age)',
    oldStyle: 'std::stable_partition(v.begin(), v.end(), pred)',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::copy_if',
    shortName: 'copy_if',
    signature: 'copy_if(range, out, pred, proj = {})',
    example: 'std::ranges::copy_if(people, out, is_adult, &Person::age)',
    oldStyle: 'std::copy_if(v.begin(), v.end(), out, [](const T& x){ return is_adult(x.age); })',
    hasBinaryComparator: false,
    hasUnaryPredicate: true,
    projectionCount: 1,
  },
  // ── Uniqueness / Equality ─────────────────────────────────────────────────
  {
    symbol: 'std::ranges::unique',
    shortName: 'unique',
    signature: 'unique(range, comp = {}, proj = {})',
    example: 'std::ranges::unique(people, {}, &Person::id)',
    oldStyle: 'std::unique(v.begin(), v.end(), [](const T& a, const T& b){ return a.id == b.id; })',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
  {
    symbol: 'std::ranges::equal',
    shortName: 'equal',
    signature: 'equal(range1, range2, pred = {}, proj1 = {}, proj2 = {})',
    example: 'std::ranges::equal(a, b, {}, &T::id, &T::id)',
    oldStyle: 'std::equal(a.begin(), a.end(), b.begin(), b.end(), pred)',
    hasBinaryComparator: true,
    hasUnaryPredicate: false,
    projectionCount: 2,
  },
  // ── Folding (C++23) ───────────────────────────────────────────────────────
  {
    symbol: 'std::ranges::fold_left',
    shortName: 'fold_left',
    signature: 'fold_left(range, init, func)',
    example: 'std::ranges::fold_left(scores | std::views::transform(&Score::value), 0, std::plus{})',
    oldStyle: 'std::accumulate(v.begin(), v.end(), init, func)',
    hasBinaryComparator: false,
    hasUnaryPredicate: false,
    projectionCount: 1,
  },
];

/** Map from short name and full symbol to ProjectionInfo */
const _projMap = new Map<string, ProjectionInfo>();
for (const p of PROJECTION_ALGORITHMS) {
  _projMap.set(p.symbol, p);
  _projMap.set(p.shortName, p);
  // Also register without "std::ranges::" prefix
  _projMap.set(p.symbol.replace('std::ranges::', ''), p);
}

export function getProjectionInfo(symbol: string): ProjectionInfo | undefined {
  return _projMap.get(symbol);
}

export function isProjectionAlgorithm(symbol: string): boolean {
  return _projMap.has(symbol);
}
