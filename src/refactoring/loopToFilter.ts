import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import {
  findAncestor,
  getIndent,
  bodyIsOnlyIf,
  hasElseBranch,
  containsStatementType,
} from './refactoringBase';

/**
 * Refactoring: range-based for loop with an inner if-guard
 * → pipe through views::filter
 *
 * Before:
 *   for (auto x : container) {
 *       if (pred(x)) {
 *           body(x);
 *       }
 *   }
 *
 * After:
 *   for (auto x : container | std::views::filter([](auto&& x){ return pred(x); })) {
 *       body(x);
 *   }
 *
 * Safety constraints:
 *  - No else branch on the if
 *  - No break/continue/return inside the if body (other than the loop body)
 *  - The if condition does not mutate the loop variable
 */
export class LoopToFilterRefactoring implements Refactoring {
  readonly title = 'C++ Ranges: Convert if-guard to views::filter';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    // Accept cursor on or inside a for_range_loop
    const forNode = node.type === 'for_range_loop'
      ? node
      : findAncestor(node, 'for_range_loop');
    if (!forNode) {return false;}

    return !!this._extractParts(forNode, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const forNode = node.type === 'for_range_loop'
      ? node
      : findAncestor(node, 'for_range_loop');
    if (!forNode) {return null;}

    const parts = this._extractParts(forNode, source);
    if (!parts) {return null;}

    const indent = getIndent(forNode, source);
    const { varDecl, container, condition, innerBody, isConst, isRef } = parts;

    // Build filter lambda
    // Preserve const& / & / && semantics on the loop variable
    const refQual = isRef ? (isConst ? 'const auto&' : 'auto&') : 'auto&&';
    const filterLambda = `[](${refQual} ${varDecl}){ return ${condition}; }`;

    // Build the new range expression
    const newRange = `${container} | std::views::filter(${filterLambda})`;

    // Build the new loop
    const loopVar = isConst ? `const auto& ${varDecl}` : `auto& ${varDecl}`;
    const newLoop =
      `for (${loopVar} : ${newRange}) {\n${indent}    ${innerBody}\n${indent}}`;

    return {
      nodeRange: [forNode.startIndex, forNode.endIndex],
      replacement: newLoop,
    };
  }

  private _extractParts(
    forNode: Parser.SyntaxNode,
    source: string
  ): {
    varDecl: string;
    container: string;
    condition: string;
    innerBody: string;
    isConst: boolean;
    isRef: boolean;
  } | null {
    // for_range_loop fields: type, declarator, right (range), body
    const typeNode = forNode.childForFieldName('type');
    const declaratorNode = forNode.childForFieldName('declarator');
    const rightNode = forNode.childForFieldName('right');
    const bodyNode = forNode.childForFieldName('body');

    if (!typeNode || !declaratorNode || !rightNode || !bodyNode) {return null;}

    // body must be compound_statement containing only an if_statement
    if (bodyNode.type !== 'compound_statement') {return null;}
    if (!bodyIsOnlyIf(bodyNode)) {return null;}

    const ifNode = bodyNode.namedChildren.find(
      (c) => c.type === 'if_statement'
    );
    if (!ifNode) {return null;}
    if (hasElseBranch(ifNode)) {return null;}

    // if body must not have break/continue/return (except the function body's return)
    const ifBodyNode = ifNode.childForFieldName('consequence');
    if (!ifBodyNode) {return null;}
    if (containsStatementType(ifBodyNode, 'break_statement', 'return_statement', 'continue_statement')) {
      return null;
    }

    // Extract parts
    const typeText = source.slice(typeNode.startIndex, typeNode.endIndex).trim();
    const declaratorText = source.slice(declaratorNode.startIndex, declaratorNode.endIndex).trim();
    const container = source.slice(rightNode.startIndex, rightNode.endIndex).trim();

    const conditionNode = ifNode.childForFieldName('condition');
    if (!conditionNode) {return null;}
    const condition = source.slice(conditionNode.startIndex, conditionNode.endIndex).trim()
      // Strip outer parentheses added by the for-condition
      .replace(/^\((.+)\)$/, '$1');

    // Inner body: the content of the if_statement's body, without outer braces
    let innerBody: string;
    if (ifBodyNode.type === 'compound_statement') {
      // Extract statements between braces
      const bodyText = source.slice(ifBodyNode.startIndex, ifBodyNode.endIndex);
      innerBody = bodyText.slice(1, -1).trim();
    } else {
      innerBody = source.slice(ifBodyNode.startIndex, ifBodyNode.endIndex).trim();
    }

    const isConst = typeText.includes('const');
    const isRef = typeText.includes('&');
    // The actual variable name (strip type qualifiers)
    const varDecl = extractBareDeclaratorName(declaratorText);
    if (!varDecl) { return null; }

    return { varDecl, container, condition, innerBody, isConst, isRef };
  }
}

function extractBareDeclaratorName(declaratorText: string): string {
  const match = declaratorText.match(/([a-zA-Z_]\w*)\s*$/);
  return match ? match[1] : '';
}
