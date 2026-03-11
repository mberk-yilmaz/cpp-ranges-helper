import * as assert from 'assert';
import { checkPerformance } from '../diagnostics/performanceRules';
import type { PipeChain, PipeSegment } from '../analyzer/pipelineAnalyzer';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeSeg(name: string, inputType: string, overrides: Partial<PipeSegment> = {}): PipeSegment {
  return {
    name,
    qualifiedName: `std::views::${name}`,
    meta: undefined,
    inputType,
    outputType: `${name}_view<${inputType}>`,
    prettyOutputType: name,
    argsText: '',
    nodeRange: [0, 10],
    hasParseError: false,
    ...overrides,
  };
}

function makeChain(segments: PipeSegment[]): PipeChain {
  return {
    sourceText: '',
    inputRangeType: segments[0]?.inputType ?? 'range<auto>',
    segments,
    outputType: segments.at(-1)?.outputType ?? 'range<auto>',
    prettyOutputType: '',
    nodeRange: [0, 100],
    hasParseError: false,
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

suite('performanceRules', () => {

  test('no warnings for clean filter+transform chain', () => {
    const chain = makeChain([
      makeSeg('transform', 'range<auto>'),
      makeSeg('filter',    'transform_view<range<auto>,F>'),
    ]);
    assert.deepStrictEqual(checkPerformance(chain), []);
  });

  test('warns when reverse applied to input_range', () => {
    const chain = makeChain([
      makeSeg('reverse', 'input_range'),
    ]);
    const warnings = checkPerformance(chain);
    assert.ok(warnings.length > 0, 'expected at least one warning');
    assert.strictEqual(warnings[0].severity, 'warning');
    assert.ok(warnings[0].message.includes('reverse'));
  });

  test('no warning when reverse applied to bidirectional_range', () => {
    const chain = makeChain([
      makeSeg('reverse', 'bidirectional_range'),
    ]);
    assert.deepStrictEqual(checkPerformance(chain), []);
  });

  test('info warning for join', () => {
    const chain = makeChain([
      makeSeg('join', 'range<auto>'),
    ]);
    const warnings = checkPerformance(chain);
    assert.ok(warnings.length > 0);
    assert.strictEqual(warnings[0].severity, 'info');
    assert.ok(warnings[0].message.includes('join'));
  });

  test('info warning for ranges::to materialisation', () => {
    const chain = makeChain([
      makeSeg('to', 'range<auto>', { qualifiedName: 'std::ranges::to' }),
    ]);
    const warnings = checkPerformance(chain);
    assert.ok(warnings.length > 0);
    assert.strictEqual(warnings[0].severity, 'info');
  });

  test('warns on 3 consecutive transforms', () => {
    const chain = makeChain([
      makeSeg('transform', 'range<auto>'),
      makeSeg('transform', 'transform_view<range<auto>,F>'),
      makeSeg('transform', 'transform_view<transform_view<range<auto>,F>,G>'),
    ]);
    const warnings = checkPerformance(chain);
    assert.ok(warnings.some((w) => w.message.includes('3')), 'expected consecutive transform warning');
  });

  test('no consecutive-transform warning for 2 transforms', () => {
    const chain = makeChain([
      makeSeg('transform', 'range<auto>'),
      makeSeg('transform', 'transform_view<range<auto>,F>'),
    ]);
    const warnings = checkPerformance(chain);
    assert.ok(!warnings.some((w) => w.message.includes('3')));
  });
});
