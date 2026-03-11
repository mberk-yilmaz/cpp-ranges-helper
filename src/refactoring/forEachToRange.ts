import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import { getIndent } from './refactoringBase';

/**
 * Refactoring: std::for_each(begin, end, lambda)
 *  → range-based for loop
 *
 * Before:
 *   std::for_each(v.begin(), v.end(), [](auto& x) { body(x); });
 *
 * After:
 *   for (auto& x : v) { body(x); }
 */
export class ForEachToRangeRefactoring implements Refactoring {
  readonly title = 'C++ Ranges: Convert std::for_each to range-based for';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    return !!findForEachCall(node, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const callNode = findForEachCall(node, source);
    if (!callNode) {return null;}

    // The replacement range is the whole expression_statement (including semicolon)
    const stmtNode = findExprStmt(callNode) ?? callNode;

    const argsNode = callNode.childForFieldName('arguments');
    if (!argsNode) {return null;}

    const args = argsNode.namedChildren;
    if (args.length < 3) {return null;}

    // arg[0]: begin  arg[1]: end  arg[2]: callable
    const beginText = source.slice(args[0].startIndex, args[0].endIndex).trim();
    const lambdaText = source.slice(args[2].startIndex, args[2].endIndex).trim();

    const rangeExpr = extractRangeFromBegin(beginText) ?? beginText;
    const lambdaParts = parseLambda(lambdaText);
    if (!lambdaParts) {return null;}

    const indent = getIndent(stmtNode, source);
    const { paramDecl, body } = lambdaParts;

    const newLoop = `for (${paramDecl} : ${rangeExpr}) {\n${indent}    ${body}\n${indent}}`;

    return {
      nodeRange: [stmtNode.startIndex, stmtNode.endIndex],
      replacement: newLoop,
    };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Walk UP through all ancestors, checking every call_expression node.
 * The first `call_expression` encountered might be an inner call like `v.begin()`.
 * We keep climbing until we find one whose function text is `std::for_each`.
 */
function findForEachCall(node: Parser.SyntaxNode, source: string): Parser.SyntaxNode | null {
  let current: Parser.SyntaxNode | null = node;
  while (current) {
    if (current.type === 'call_expression') {
      const funcNode = current.childForFieldName('function');
      if (funcNode) {
        const text = source.slice(funcNode.startIndex, funcNode.endIndex).trim();
        if (text === 'std::for_each' || text === 'for_each') {
          return current;
        }
      }
    }
    current = current.parent;
  }
  return null;
}

/** Walk up to the enclosing expression_statement (contains the semicolon). */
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

interface LambdaParts { paramDecl: string; body: string; }

/**
 * Extract (paramDecl, body) from a lambda like `[](auto& x) { body; }`.
 * Uses balanced-paren/brace scanning — no regex on code structure.
 */
function parseLambda(text: string): LambdaParts | null {
  const parenStart = text.indexOf('(');
  if (parenStart < 0) {return null;}
  const parenEnd = findMatching(text, parenStart, '(', ')');
  if (parenEnd < 0) {return null;}

  const paramDecl = text.slice(parenStart + 1, parenEnd).trim();

  const braceStart = text.indexOf('{', parenEnd);
  if (braceStart < 0) {return null;}
  const braceEnd = findMatching(text, braceStart, '{', '}');
  if (braceEnd < 0) {return null;}

  const body = text.slice(braceStart + 1, braceEnd).trim();
  return { paramDecl, body };
}

function findMatching(text: string, openIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === open) {depth++;}
    else if (text[i] === close) {
      if (--depth === 0) {return i;}
    }
  }
  return -1;
}
