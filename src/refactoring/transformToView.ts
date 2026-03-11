import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import { getIndent } from './refactoringBase';

/**
 * Refactoring: std::transform(first, last, out, func)
 *  → range | std::views::transform(func)
 *
 * Before:
 *   std::transform(v.begin(), v.end(), std::back_inserter(result), func);
 *
 * After (back_inserter pattern):
 *   std::ranges::copy(v | std::views::transform(func), std::back_inserter(result));
 *
 * After (generic):
 *   auto transformed = v | std::views::transform(func);
 */
export class TransformToViewRefactoring implements Refactoring {
  readonly title = 'C++ Ranges: Convert std::transform to views::transform';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    return !!findTransformCall(node, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const callNode = findTransformCall(node, source);
    if (!callNode) {return null;}

    const stmtNode = findExprStmt(callNode) ?? callNode;

    const argsNode = callNode.childForFieldName('arguments');
    if (!argsNode) {return null;}

    const args = argsNode.namedChildren;
    if (args.length < 4) {return null;}

    const beginText = source.slice(args[0].startIndex, args[0].endIndex).trim();
    const outputText = source.slice(args[2].startIndex, args[2].endIndex).trim();
    const funcText  = source.slice(args[3].startIndex, args[3].endIndex).trim();

    const rangeExpr = extractRangeFromBegin(beginText) ?? beginText;
    const indent    = getIndent(stmtNode, source);

    const backInsertMatch = /std::back_inserter\((\w+)\)/.exec(outputText);
    if (backInsertMatch) {
      const outputVar = backInsertMatch[1];
      const replacement =
        `std::ranges::copy(\n${indent}    ${rangeExpr} | std::views::transform(${funcText}),\n${indent}    std::back_inserter(${outputVar})\n${indent});`;
      return { nodeRange: [stmtNode.startIndex, stmtNode.endIndex], replacement };
    }

    return {
      nodeRange: [stmtNode.startIndex, stmtNode.endIndex],
      replacement: `auto transformed = ${rangeExpr} | std::views::transform(${funcText});`,
    };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Walk UP through all ancestors checking each call_expression.
 * Stops at the first one whose function text is `std::transform` or `transform`.
 */
function findTransformCall(node: Parser.SyntaxNode, source: string): Parser.SyntaxNode | null {
  let current: Parser.SyntaxNode | null = node;
  while (current) {
    if (current.type === 'call_expression') {
      const funcNode = current.childForFieldName('function');
      if (funcNode) {
        const text = source.slice(funcNode.startIndex, funcNode.endIndex).trim();
        if (text === 'std::transform' || text === 'transform') {
          return current;
        }
      }
    }
    current = current.parent;
  }
  return null;
}

function findExprStmt(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let cur: Parser.SyntaxNode | null = node.parent;
  while (cur) {
    if (cur.type === 'expression_statement') {return cur;}
    cur = cur.parent;
  }
  return null;
}

function extractRangeFromBegin(text: string): string | null {
  const m = /^(\w+)\.begin\(\)$/.exec(text);
  return m ? m[1] : null;
}
