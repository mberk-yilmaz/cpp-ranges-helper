import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import {
  findAncestor,
  getIndent,
  bodyIsOnlyIf,
  hasElseBranch,
} from './refactoringBase';

/**
 * Refactoring: range-based for loop with if and push_back
 * → pipe through views::filter and views::transform
 *
 * Before:
 *   for (auto x : container) {
 *       if (pred(x)) {
 *           res.push_back(x * 2);
 *       }
 *   }
 *
 * After:
 *   std::ranges::copy(
 *       container | std::views::filter([](auto&& x){ return pred(x); })
 *                 | std::views::transform([](auto&& x){ return x * 2; }),
 *       std::back_inserter(res)
 *   );
 */
export class LoopToFilterTransformRefactoring implements Refactoring {
  readonly title = 'C++ Ranges: Convert if-guard + push_back to filter + transform pipeline';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    const forNode = node.type === 'for_range_loop'
      ? node
      : findAncestor(node, 'for_range_loop');
    if (!forNode) {return false;}
    return !!this._extractParts(forNode, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const forNode = node.type === 'for_range_loop' ? node : findAncestor(node, 'for_range_loop');
    if (!forNode) {return null;}

    const parts = this._extractParts(forNode, source);
    if (!parts) {return null;}

    const indent = getIndent(forNode, source);
    const { varDecl, container, condition, transformExpr, targetContainer, isConst, isRef } = parts;

    const refQual = isRef ? (isConst ? 'const auto&' : 'auto&') : 'auto&&';
    const filterLambda = `[](${refQual} ${varDecl}){ return ${condition}; }`;
    const transformLambda = `[](${refQual} ${varDecl}){ return ${transformExpr}; }`;

    const replacement = 
      `std::ranges::copy(\n` +
      `${indent}    ${container} | std::views::filter(${filterLambda})\n` +
      `${indent}              | std::views::transform(${transformLambda}),\n` +
      `${indent}    std::back_inserter(${targetContainer})\n` +
      `${indent});`;

    return {
      nodeRange: [forNode.startIndex, forNode.endIndex],
      replacement,
    };
  }

  private _extractParts(forNode: Parser.SyntaxNode, source: string) {
    const typeNode = forNode.childForFieldName('type');
    const declaratorNode = forNode.childForFieldName('declarator');
    const rightNode = forNode.childForFieldName('right');
    const bodyNode = forNode.childForFieldName('body');

    if (!typeNode || !declaratorNode || !rightNode || !bodyNode) {return null;}
    if (bodyNode.type !== 'compound_statement' || !bodyIsOnlyIf(bodyNode)) {return null;}

    const ifNode = bodyNode.namedChildren.find(c => c.type === 'if_statement');
    if (!ifNode || hasElseBranch(ifNode)) {return null;}

    const conditionNode = ifNode.childForFieldName('condition');
    if (!conditionNode) {return null;}
    const condition = source.slice(conditionNode.startIndex, conditionNode.endIndex).trim().replace(/^\((.+)\)$/, '$1');

    const ifBodyNode = ifNode.childForFieldName('consequence');
    if (!ifBodyNode) {return null;}

    // Determine the statement inside if's consequence
    let innerStmt = ifBodyNode;
    if (ifBodyNode.type === 'compound_statement') {
      const stmts = ifBodyNode.namedChildren.filter(c => c.type !== 'comment');
      if (stmts.length !== 1) {return null;}
      innerStmt = stmts[0];
    }

    if (innerStmt.type !== 'expression_statement') {return null;}
    
    // Look for `target.push_back(expr)` or `target.emplace_back(expr)`
    const callExpr = innerStmt.namedChildren[0];
    if (!callExpr || callExpr.type !== 'call_expression') {return null;}

    const funcNode = callExpr.childForFieldName('function');
    const argsNode = callExpr.childForFieldName('arguments');
    if (!funcNode || !argsNode || funcNode.type !== 'field_expression') {return null;}

    const funcNameNode = funcNode.childForFieldName('field');
    const targetNode = funcNode.childForFieldName('argument');
    if (!funcNameNode || !targetNode) {return null;}

    const funcNameText = source.slice(funcNameNode.startIndex, funcNameNode.endIndex).trim();
    if (funcNameText !== 'push_back' && funcNameText !== 'emplace_back') {return null;}

    const targetContainer = source.slice(targetNode.startIndex, targetNode.endIndex).trim();

    const args = argsNode.namedChildren;
    if (args.length !== 1) {return null;}
    const transformExpr = source.slice(args[0].startIndex, args[0].endIndex).trim();

    // Variable info
    const typeText = source.slice(typeNode.startIndex, typeNode.endIndex).trim();
    const isConst = typeText.includes('const');
    const isRef = typeText.includes('&');
    const declaratorText = source.slice(declaratorNode.startIndex, declaratorNode.endIndex).trim();
    const match = declaratorText.match(/([a-zA-Z_]\w*)\s*$/);
    const varDecl = match ? match[1] : '';
    if (!varDecl) {return null;}

    // Avoid self-transform (filter-only)
    if (transformExpr === varDecl) {return null;}

    const container = source.slice(rightNode.startIndex, rightNode.endIndex).trim();

    return { varDecl, container, condition, transformExpr, targetContainer, isConst, isRef };
  }
}
