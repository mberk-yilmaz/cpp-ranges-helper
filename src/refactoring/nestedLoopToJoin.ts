import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import { findAncestor, getIndent, containsStatementType } from './refactoringBase';

/**
 * Refactoring: nested range-based for loops → views::join or views::cartesian_product
 *
 * Pattern A — range-of-ranges (join):
 *   for (auto& inner : outer) {
 *       for (auto& elem : inner) { body; }
 *   }
 *   →
 *   for (auto& elem : outer | std::views::join) { body; }
 *
 * Pattern B — independent ranges (cartesian_product):
 *   for (auto& a : A) {
 *       for (auto& b : B) { body(a, b); }
 *   }
 *   →
 *   for (auto& [a, b] : std::views::cartesian_product(A, B)) { body(a, b); }
 *
 * Safety constraints (either pattern):
 *  - No break/continue/return in either loop body
 *  - Outer loop variable is NOT used directly inside inner body (Pattern A)
 *  - Inner loop range does NOT depend on outer loop variable (Pattern B) OR
 *    inner loop range IS the outer loop variable (Pattern A)
 */
export class NestedLoopToJoinRefactoring implements Refactoring {
  readonly title = 'C++ Ranges: Flatten nested loops with views::join / cartesian_product';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    const outer = this._findOuterLoop(node);
    if (!outer) {return false;}
    return !!this._classify(outer, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const outer = this._findOuterLoop(node);
    if (!outer) {return null;}

    const kind = this._classify(outer, source);
    if (!kind) {return null;}

    return kind === 'join'
      ? this._transformJoin(outer, source)
      : this._transformCartesian(outer, source);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private _findOuterLoop(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
    return node.type === 'for_range_loop'
      ? node
      : findAncestor(node, 'for_range_loop');
  }

  /** Returns 'join', 'cartesian', or null if not applicable. */
  private _classify(
    outer: Parser.SyntaxNode,
    source: string
  ): 'join' | 'cartesian' | null {
    const outerBody = outer.childForFieldName('body');
    if (!outerBody || outerBody.type !== 'compound_statement') {return null;}

    // Outer body must contain exactly one for_range_loop
    const innerStatements = outerBody.namedChildren.filter((c) => c.type !== 'comment');
    if (innerStatements.length !== 1) {return null;}
    const inner = innerStatements[0];
    if (inner.type !== 'for_range_loop') {return null;}

    // Neither loop body should have break/continue/return
    const innerBody = inner.childForFieldName('body');
    if (!innerBody) {return null;}
    if (containsStatementType(outerBody, 'break_statement', 'return_statement')) {return null;}
    if (containsStatementType(innerBody, 'break_statement', 'return_statement', 'continue_statement')) {
      return null;
    }

    const outerVar = source.slice(
      outer.childForFieldName('declarator')?.startIndex ?? 0,
      outer.childForFieldName('declarator')?.endIndex ?? 0
    ).trim();

    const innerRange = source.slice(
      inner.childForFieldName('right')?.startIndex ?? 0,
      inner.childForFieldName('right')?.endIndex ?? 0
    ).trim();

    // Pattern A (join): inner range IS the outer variable
    if (innerRange === outerVar) {return 'join';}

    // Pattern B (cartesian_product): inner range does NOT reference the outer variable
    if (!containsIdentifier(innerRange, outerVar)) {return 'cartesian';}

    return null;
  }

  private _transformJoin(outer: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const outerBody = outer.childForFieldName('body')!;
    const inner = outerBody.namedChildren.find((c) => c.type === 'for_range_loop');
    if (!inner) {return null;}

    const outerRange = source.slice(
      outer.childForFieldName('right')?.startIndex ?? 0,
      outer.childForFieldName('right')?.endIndex ?? 0
    ).trim();

    const innerTypeNode = inner.childForFieldName('type');
    const innerDeclNode = inner.childForFieldName('declarator');
    if (!innerTypeNode || !innerDeclNode) {return null;}

    const innerType = source.slice(innerTypeNode.startIndex, innerTypeNode.endIndex).trim();
    const innerDecl = source.slice(innerDeclNode.startIndex, innerDeclNode.endIndex).trim();

    const innerBody = inner.childForFieldName('body');
    const innerBodyText = innerBody
      ? source.slice(innerBody.startIndex, innerBody.endIndex).trim()
      : '{}';

    const indent = getIndent(outer, source);
    const newLoop =
      `for (${innerType} ${innerDecl} : ${outerRange} | std::views::join) ${innerBodyText}`;

    return {
      nodeRange: [outer.startIndex, outer.endIndex],
      replacement: `${indent}${newLoop}`,
    };
  }

  private _transformCartesian(outer: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const outerBody = outer.childForFieldName('body')!;
    const inner = outerBody.namedChildren.find((c) => c.type === 'for_range_loop');
    if (!inner) {return null;}

    const outerRange = source.slice(
      outer.childForFieldName('right')?.startIndex ?? 0,
      outer.childForFieldName('right')?.endIndex ?? 0
    ).trim();
    const innerRange = source.slice(
      inner.childForFieldName('right')?.startIndex ?? 0,
      inner.childForFieldName('right')?.endIndex ?? 0
    ).trim();

    const outerDeclNode = outer.childForFieldName('declarator');
    const innerDeclNode = inner.childForFieldName('declarator');
    if (!outerDeclNode || !innerDeclNode) {return null;}

    const outerDecl = source.slice(outerDeclNode.startIndex, outerDeclNode.endIndex).trim();
    const innerDecl = source.slice(innerDeclNode.startIndex, innerDeclNode.endIndex).trim();

    const innerBody = inner.childForFieldName('body');
    const innerBodyText = innerBody
      ? source.slice(innerBody.startIndex, innerBody.endIndex).trim()
      : '{}';

    const indent = getIndent(outer, source);

    // Use structured binding: auto& [outerName, innerName]
    // The declarator text may include leading & or * qualifiers (e.g. "& row") — strip them,
    // as structured binding names must be bare identifiers; `auto&` outside handles the reference.
    const newLoop =
      `for (auto& [${bindingName(outerDecl)}, ${bindingName(innerDecl)}] : std::views::cartesian_product(${outerRange}, ${innerRange})) ${innerBodyText}`;

    return {
      nodeRange: [outer.startIndex, outer.endIndex],
      replacement: `${indent}${newLoop}`,
    };
  }
}

/**
 * Strip leading pointer/reference qualifiers from a declarator string.
 * "& row" → "row", "* ptr" → "ptr", "row" → "row"
 * Used to produce valid structured binding names inside `[...]`.
 */
function bindingName(declarator: string): string {
  return declarator.replace(/^[&*\s]+/, '').trim();
}

/** Simple identifier presence check (no regex on structure — just text scan). */
function containsIdentifier(text: string, ident: string): boolean {
  const idx = text.indexOf(ident);
  if (idx < 0) {return false;}
  // Check word boundaries using char codes
  const before = idx > 0 ? text.charCodeAt(idx - 1) : 0;
  const after = idx + ident.length < text.length ? text.charCodeAt(idx + ident.length) : 0;
  const isWordChar = (c: number) =>
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
  return !isWordChar(before) && !isWordChar(after);
}
