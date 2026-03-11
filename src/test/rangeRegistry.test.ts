import * as assert from 'assert';
import { reload, get, allSymbols, byCategory, isKnownRangeSymbol } from '../data/rangeRegistry';
import type { RangeMeta } from '../data/rangeMeta';

const SAMPLE_META: RangeMeta[] = [
  {
    symbol: 'std::views::filter',
    shortName: 'filter',
    header: '<ranges>',
    category: 'adapter',
    cppVersion: 'C++20',
    requirements: ['input_range', 'indirect_unary_predicate'],
    outputConcept: 'filter_view<V, Pred>',
    complexity: 'O(1) construction, O(n) traversal',
    spaceComplexity: 'O(1)',
    isLazy: true,
    pipeSupport: true,
    description: 'Filters elements satisfying a predicate.',
    transformationLogic: 'yields elements e where pred(e) == true',
    asciiFlowchart: '[1,2,3,4] | filter(even) => [2,4]',
    refactoringPatterns: ['for-loop-with-if', 'std::copy_if'],
    notes: '',
  },
  {
    symbol: 'std::views::transform',
    shortName: 'transform',
    header: '<ranges>',
    category: 'adapter',
    cppVersion: 'C++20',
    requirements: ['input_range'],
    outputConcept: 'transform_view<V, F>',
    complexity: 'O(1) construction, O(n) traversal',
    spaceComplexity: 'O(1)',
    isLazy: true,
    pipeSupport: true,
    description: 'Applies a transformation function to each element.',
    transformationLogic: 'yields f(e) for each element e',
    asciiFlowchart: '[1,2,3] | transform(sq) => [1,4,9]',
    refactoringPatterns: ['std::transform'],
    notes: '',
  },
  {
    symbol: 'std::views::iota',
    shortName: 'iota',
    header: '<ranges>',
    category: 'factory',
    cppVersion: 'C++20',
    requirements: [],
    outputConcept: 'iota_view<W, Bound>',
    complexity: 'O(1)',
    spaceComplexity: 'O(1)',
    isLazy: true,
    pipeSupport: false,
    description: 'Generates a sequence of incrementing values.',
    transformationLogic: 'yields w, w+1, w+2, ... up to bound',
    asciiFlowchart: 'iota(0,5) => [0,1,2,3,4]',
    refactoringPatterns: [],
    notes: '',
  },
];

suite('RangeRegistry', () => {
  setup(() => {
    reload(SAMPLE_META);
  });

  test('lookup by full symbol', () => {
    const meta = get('std::views::filter');
    assert.ok(meta);
    assert.strictEqual(meta.shortName, 'filter');
  });

  test('lookup by short name alias', () => {
    const meta = get('filter');
    assert.ok(meta);
    assert.strictEqual(meta.symbol, 'std::views::filter');
  });

  test('lookup by views:: prefix alias', () => {
    const meta = get('views::filter');
    assert.ok(meta);
    assert.strictEqual(meta.symbol, 'std::views::filter');
  });

  test('returns undefined for unknown symbol', () => {
    assert.strictEqual(get('std::views::nonexistent'), undefined);
  });

  test('allSymbols returns all registered symbols', () => {
    const symbols = allSymbols();
    assert.ok(symbols.includes('std::views::filter'));
    assert.ok(symbols.includes('std::views::transform'));
    assert.ok(symbols.includes('std::views::iota'));
  });

  test('byCategory returns correct entries', () => {
    const adapters = byCategory('adapter');
    assert.strictEqual(adapters.length, 2);
    assert.ok(adapters.every((m) => m.category === 'adapter'));
  });

  test('isKnownRangeSymbol works for all alias forms', () => {
    assert.ok(isKnownRangeSymbol('std::views::filter'));
    assert.ok(isKnownRangeSymbol('views::filter'));
    assert.ok(isKnownRangeSymbol('filter'));
    assert.ok(!isKnownRangeSymbol('nonexistent'));
  });
});
