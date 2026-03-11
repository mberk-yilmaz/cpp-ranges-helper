import * as assert from 'assert';
import { prettifyType, breadcrumbType } from '../utils/typePrettifier';

suite('typePrettifier', () => {

  suite('prettifyType', () => {
    test('plain unknown type passes through', () => {
      assert.strictEqual(prettifyType('std::vector<int>'), 'std::vector<int>');
    });

    test('single known view', () => {
      assert.strictEqual(prettifyType('filter_view<range<auto>,Pred>'), 'range<auto> ➜ Filter');
    });

    test('two nested views', () => {
      const raw = 'filter_view<transform_view<range<auto>,F>,P>';
      assert.strictEqual(prettifyType(raw), 'range<auto> ➜ Transform ➜ Filter');
    });

    test('transparent wrapper ref_view is skipped', () => {
      const raw = 'filter_view<ref_view<std::vector<int>>,P>';
      assert.strictEqual(prettifyType(raw), 'std::vector<int> ➜ Filter');
    });

    test('deeply nested chain', () => {
      const raw = 'take_view<reverse_view<filter_view<transform_view<range<auto>,F>,P>>,N>';
      assert.strictEqual(prettifyType(raw), 'range<auto> ➜ Transform ➜ Filter ➜ Reverse ➜ Take');
    });

    test('unknown intermediate type stays as-is', () => {
      const raw = 'my_custom_view<range<auto>>';
      assert.strictEqual(prettifyType(raw), 'my_custom_view<range<auto>>');
    });

    test('no crash on empty string', () => {
      assert.doesNotThrow(() => prettifyType(''));
    });

    test('strips std::ranges:: prefix before matching', () => {
      assert.strictEqual(prettifyType('std::ranges::filter_view<range<auto>,P>'), 'range<auto> ➜ Filter');
    });
  });

  suite('breadcrumbType', () => {
    test('wraps source in "Source (...)" for multi-step chains', () => {
      const raw = 'filter_view<ref_view<std::vector<int>>,P>';
      assert.strictEqual(breadcrumbType(raw), 'Source (std::vector<int>) ➜ Filter');
    });

    test('does not double-wrap if only one crumb', () => {
      // single plain type — no wrapping
      const result = breadcrumbType('std::vector<int>');
      assert.ok(!result.startsWith('Source (Source'));
    });

    test('two-step chain has Source prefix', () => {
      const raw = 'transform_view<range<auto>,F>';
      assert.strictEqual(breadcrumbType(raw), 'Source (range<auto>) ➜ Transform');
    });

    test('no crash on garbage input', () => {
      assert.doesNotThrow(() => breadcrumbType('<<<>>>'));
    });
  });
});
