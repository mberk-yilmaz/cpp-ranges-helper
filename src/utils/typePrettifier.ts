/**
 * Type Prettifier — converts raw C++ range template types into human-readable breadcrumbs.
 *
 * Raw:    filter_view<transform_view<ref_view<std::vector<int>>, ...>, ...>
 * Pretty: Source (vector<int>) ➜ Transform ➜ Filter
 */

const PRETTY: Record<string, string> = {
  filter_view:           'Filter',
  transform_view:        'Transform',
  reverse_view:          'Reverse',
  take_view:             'Take',
  drop_view:             'Drop',
  take_while_view:       'TakeWhile',
  drop_while_view:       'DropWhile',
  join_view:             'Join',
  zip_view:              'Zip',
  zip_transform_view:    'ZipTransform',
  enumerate_view:        'Enumerate',
  chunk_view:            'Chunk',
  chunk_by_view:         'ChunkBy',
  stride_view:           'Stride',
  slide_view:            'Slide',
  adjacent_view:         'Adjacent',
  adjacent_transform_view: 'AdjacentTransform',
  cartesian_product_view: 'CartesianProduct',
  iota_view:             'Iota',
  single_view:           'Single',
  empty_view:            'Empty',
  repeat_view:           'Repeat',
  ref_view:              '',   // transparent wrapper — skip label
  owning_view:           '',   // transparent wrapper — skip label
  subrange:              '',   // transparent wrapper — skip label
};

/**
 * Strip common C++ namespace prefixes from a type string.
 */
function stripNamespace(type: string): string {
  return type
    .replace(/^std::ranges::/g, '')
    .replace(/^std::views::/g, '')
    .replace(/^ranges::/g, '')
    .replace(/^views::/g, '')
    .trim();
}

/**
 * Extract the root type name and its first template argument from a string like:
 *   filter_view<transform_view<...>, Pred>
 * Returns { root: 'filter_view', inner: 'transform_view<...>' } or null if no template.
 */
function splitRootAndInner(type: string): { root: string; inner: string } | null {
  const lt = type.indexOf('<');
  if (lt < 0) { return null; }

  const root = type.slice(0, lt).trim();

  // Find the matching '>' — skip nested angle brackets
  let depth = 0;
  let gt = -1;
  for (let i = lt; i < type.length; i++) {
    if (type[i] === '<') { depth++; }
    else if (type[i] === '>') {
      depth--;
      if (depth === 0) { gt = i; break; }
    }
  }
  if (gt < 0) { return null; }

  // First template argument: up to the first top-level comma
  const args = type.slice(lt + 1, gt);
  let firstArg = args;
  let argDepth = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '<') { argDepth++; }
    else if (args[i] === '>') { argDepth--; }
    else if (args[i] === ',' && argDepth === 0) {
      firstArg = args.slice(0, i).trim();
      break;
    }
  }

  return { root, inner: firstArg.trim() };
}

/**
 * Recursively build a breadcrumb chain from a raw C++ template type.
 * Returns an array of labels, outermost last.
 * e.g. ['Source (vector<int>)', 'Transform', 'Filter']
 */
function buildCrumbs(type: string): string[] {
  const stripped = stripNamespace(type);
  const split = splitRootAndInner(stripped);

  if (!split) {
    // Leaf type — treat as source
    return [stripped];
  }

  const { root, inner } = split;

  if (!(root in PRETTY)) {
    // Unknown view — treat as opaque source
    return [stripped];
  }

  const label = PRETTY[root];
  const innerCrumbs = buildCrumbs(inner);

  if (label === '') {
    // Transparent wrapper — skip this level
    return innerCrumbs;
  }

  return [...innerCrumbs, label];
}

/**
 * Convert a raw C++ type to a readable arrow-breadcrumb string.
 *
 * @example
 * prettifyType('filter_view<transform_view<ref_view<std::vector<int>>,F>,P>')
 * // → 'vector<int> ➜ Transform ➜ Filter'
 */
export function prettifyType(rawType: string): string {
  try {
    const crumbs = buildCrumbs(rawType.trim());
    return crumbs.join(' ➜ ');
  } catch {
    return rawType;
  }
}

/**
 * Like prettifyType but wraps the innermost (source) label as "Source (X)"
 * if X is not itself a known view.
 *
 * @example
 * breadcrumbType('filter_view<transform_view<ref_view<std::vector<int>>,F>,P>')
 * // → 'Source (vector<int>) ➜ Transform ➜ Filter'
 */
export function breadcrumbType(rawType: string): string {
  try {
    const crumbs = buildCrumbs(rawType.trim());
    if (crumbs.length === 0) { return rawType; }

    // Wrap the first crumb as "Source (...)" only if it looks like a container, not a view label
    const isViewLabel = Object.values(PRETTY).includes(crumbs[0]) && crumbs[0] !== '';
    if (!isViewLabel && crumbs.length > 1) {
      crumbs[0] = `Source (${crumbs[0]})`;
    }

    return crumbs.join(' ➜ ');
  } catch {
    return rawType;
  }
}
