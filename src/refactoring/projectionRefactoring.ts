import type Parser from 'web-tree-sitter';
import type { Refactoring, RefactoringResult } from './refactoringBase';
import { getIndent } from './refactoringBase';
import { getProjectionInfo } from '../data/projectionMeta';

/**
 * Refactoring: std::algorithm with boilerplate lambda → std::ranges:: equivalent with projection
 *
 * Detects two patterns:
 *
 * PATTERN A — Binary comparator accessing single member (sort, min_element, …):
 *   std::sort(v.begin(), v.end(),
 *       [](const Person& a, const Person& b){ return a.age < b.age; });
 *   →
 *   std::ranges::sort(v, {}, &Person::age);
 *
 * PATTERN B — Unary accessor / predicate applied to single member (find, count_if, …):
 *   std::find_if(v.begin(), v.end(),
 *       [](const Person& x){ return x.name == "Alice"; });
 *   →
 *   std::ranges::find_if(v, [](auto n){ return n == "Alice"; }, &Person::name);
 *
 * PATTERN C — Unary transform accessing single member (transform, …):
 *   std::transform(v.begin(), v.end(), out,
 *       [](const Person& x){ return x.name; });
 *   →
 *   std::ranges::transform(v, out, std::identity{}, &Person::name);
 *
 * Safety: only applies when the lambda body accesses exactly ONE member field
 * with no side effects or complex logic.
 */
export class ProjectionRefactoring implements Refactoring {
  // Title will be overridden per case; this is the fallback
  readonly title = 'C++ Ranges: Use projection instead of lambda';

  detect(node: Parser.SyntaxNode, source: string): boolean {
    return !!this._analyze(node, source);
  }

  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    return this._analyze(node, source);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private _analyze(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const callNode = findStdAlgorithmCall(node, source);
    if (!callNode) {
      return this._analyzeRangesCall(node, source);
    }

    const funcNode = callNode.childForFieldName('function');
    if (!funcNode) {return null;}
    const funcText = source.slice(funcNode.startIndex, funcNode.endIndex).trim();

    // Determine which std:: algorithm we're dealing with
    const shortName = funcText.split('::').pop() ?? '';
    const projInfo = getProjectionInfo(shortName) ?? getProjectionInfo(funcText);
    if (!projInfo) {return null;}

    const argsNode = callNode.childForFieldName('arguments');
    if (!argsNode) {return null;}
    const args = argsNode.namedChildren;
    if (args.length < 3) {return null;}  // need at least (begin, end, lambda)

    // Extract begin/end → range expression
    const beginText = source.slice(args[0].startIndex, args[0].endIndex).trim();
    const rangeExpr = extractRangeFromBegin(beginText) ?? beginText;

    // Find the lambda argument (last named arg, or 3rd/4th depending on algorithm)
    const lambdaNode = findLambdaArg(args, source);
    if (!lambdaNode) {return null;}
    const lambdaText = source.slice(lambdaNode.startIndex, lambdaNode.endIndex).trim();

    // Parse the lambda and detect its projection pattern
    const parsed = parseLambdaForProjection(lambdaText);
    if (!parsed) {return null;}

    const indent = getIndent(callNode, source);
    const rangesName = `std::ranges::${shortName}`;

    let replacement: string;

    if (parsed.kind === 'binary-member-compare') {
      // [](const T& a, const T& b){ return a.MEMBER OP b.MEMBER; }
      // → std::ranges::sort(range, comp_for_op, &T::MEMBER)
      const comp = comparatorForOp(parsed.op);
      replacement =
        `${rangesName}(${rangeExpr}, ${comp}, &${parsed.typeName}::${parsed.member})`;

    } else if (parsed.kind === 'unary-member-access') {
      // [](const T& x){ return x.MEMBER; }  (pure projection, no condition)
      // For transform: std::ranges::transform(range, out, std::identity{}, &T::MEMBER)
      // For others:    std::ranges::algo(range, proj)
      if (shortName === 'transform' && args.length >= 4) {
        const outText = source.slice(args[2].startIndex, args[2].endIndex).trim();
        replacement =
          `${rangesName}(${rangeExpr}, ${outText}, std::identity{}, &${parsed.typeName}::${parsed.member})`;
      } else {
        replacement =
          `${rangesName}(${rangeExpr}, &${parsed.typeName}::${parsed.member})`;
      }

    } else if (parsed.kind === 'unary-member-predicate') {
      // [](const T& x){ return pred(x.MEMBER); } or [](const T& x){ return x.MEMBER OP val; }
      
      // Feature: drop _if if it is a simple equality comparison
      // std::find_if(..., [](T x){ return x.m == val; }) -> std::ranges::find(range, val, &T::m)
      const isEqualityVal = extractEqualityValue(parsed.predExpr);
      if (isEqualityVal && shortName.endsWith('_if')) {
        const baseName = shortName.slice(0, -3); // drop '_if'
        replacement =
          `std::ranges::${baseName}(${rangeExpr}, ${isEqualityVal}, &${parsed.typeName}::${parsed.member})`;
      } else {
        const innerLambda = buildInnerLambda(parsed);
        replacement =
          `${rangesName}(${rangeExpr}, ${innerLambda}, &${parsed.typeName}::${parsed.member})`;
      }


    } else {
      return null;
    }

    // Add newline indent for multi-line replacement
    const lines = replacement.split('\n');
    const indentedReplacement = lines
      .map((l, i) => i === 0 ? l : `${indent}${l}`)
      .join('\n');

    return {
      nodeRange: [callNode.startIndex, callNode.endIndex],
      replacement: indentedReplacement,
    };
  }

  private _analyzeRangesCall(node: Parser.SyntaxNode, source: string): RefactoringResult | null {
    const callNode = findRangesAlgorithmCall(node, source);
    if (!callNode) { return null; }

    const funcNode = callNode.childForFieldName('function');
    if (!funcNode) { return null; }
    const funcText = source.slice(funcNode.startIndex, funcNode.endIndex).trim();
    const shortName = funcText.split('::').pop() ?? '';

    const argsNode = callNode.childForFieldName('arguments');
    if (!argsNode) { return null; }
    const args = argsNode.namedChildren;
    if (args.length === 0) { return null; }

    const lambdaNode = findLambdaArg(args, source);
    if (!lambdaNode) { return null; }
    const lambdaIndex = args.findIndex((a) => a === lambdaNode);
    if (lambdaIndex < 0) { return null; }

    // If a projection is already present, skip.
    if (hasProjectionAlready(shortName, args.length, lambdaIndex)) { return null; }

    const lambdaText = source.slice(lambdaNode.startIndex, lambdaNode.endIndex).trim();
    const parsed = parseLambdaForProjection(lambdaText);
    if (!parsed) { return null; }

    const argTexts = args.map((a) => source.slice(a.startIndex, a.endIndex).trim());
    const replacement = buildRangesProjectionCall(shortName, argTexts, lambdaIndex, parsed);
    if (!replacement) { return null; }

    const indent = getIndent(callNode, source);
    const lines = replacement.split('\n');
    const indentedReplacement = lines.map((l, i) => i === 0 ? l : `${indent}${l}`).join('\n');

    return {
      nodeRange: [callNode.startIndex, callNode.endIndex],
      replacement: indentedReplacement,
    };
  }
}

function hasProjectionAlready(shortName: string, argCount: number, lambdaIndex: number): boolean {
  // Conservative check per supported algorithm family.
  switch (shortName) {
    case 'sort':
    case 'stable_sort':
    case 'partial_sort':
    case 'min_element':
    case 'max_element':
    case 'unique':
      return argCount >= 3 && lambdaIndex === 1;
    case 'find_if':
    case 'find_if_not':
    case 'count_if':
    case 'remove_if':
    case 'partition':
    case 'stable_partition':
      return argCount >= 3 && lambdaIndex === 1;
    case 'copy_if':
      return argCount >= 4 && lambdaIndex === 2;
    case 'transform':
      return argCount >= 4 && lambdaIndex === 2;
    default:
      return false;
  }
}

function buildRangesProjectionCall(
  shortName: string,
  args: string[],
  lambdaIndex: number,
  parsed: ParsedLambda
): string | null {
  const rangesName = `std::ranges::${shortName}`;

  if (parsed.kind === 'binary-member-compare') {
    // sort(range, compLambda) -> sort(range, comp, &T::member)
    if (args.length >= 2 && lambdaIndex === 1) {
      return `${rangesName}(${args[0]}, ${comparatorForOp(parsed.op)}, &${parsed.typeName}::${parsed.member})`;
    }
    return null;
  }

  if (parsed.kind === 'unary-member-access') {
    // transform(range, out, lambda) -> transform(range, out, identity, &T::member)
    if (shortName === 'transform' && args.length >= 3 && lambdaIndex === 2) {
      return `${rangesName}(${args[0]}, ${args[1]}, std::identity{}, &${parsed.typeName}::${parsed.member})`;
    }
    return null;
  }

  if (parsed.kind === 'unary-member-predicate') {
    const innerLambda = buildInnerLambda(parsed);

    if (args.length >= 2 && lambdaIndex === 1) {
      // find_if/count_if/remove_if/partition/stable_partition family
      const isEqualityVal = extractEqualityValue(parsed.predExpr);
      if (isEqualityVal && shortName.endsWith('_if')) {
        const baseName = shortName.slice(0, -3);
        return `std::ranges::${baseName}(${args[0]}, ${isEqualityVal}, &${parsed.typeName}::${parsed.member})`;
      }
      return `${rangesName}(${args[0]}, ${innerLambda}, &${parsed.typeName}::${parsed.member})`;
    }

    if (shortName === 'copy_if' && args.length >= 3 && lambdaIndex === 2) {
      return `${rangesName}(${args[0]}, ${args[1]}, ${innerLambda}, &${parsed.typeName}::${parsed.member})`;
    }

    return null;
  }

  return null;
}

// ─── Lambda pattern parser ────────────────────────────────────────────────────

type ProjectionKind =
  | 'binary-member-compare'   // (a, b) => a.m OP b.m
  | 'unary-member-access'     // (x) => x.m
  | 'unary-member-predicate'; // (x) => pred(x.m) or x.m OP val

interface ParsedLambda {
  kind: ProjectionKind;
  typeName: string;   // The type T (extracted from param declaration)
  member: string;     // The accessed member field name
  op: string;         // For binary: '<', '>', '<=', '>='
  predExpr: string;   // For unary-predicate: the condition expression with member replaced
}

function parseLambdaForProjection(lambdaText: string): ParsedLambda | null {
  // Find parameters section: [captures](params)
  const parenStart = lambdaText.indexOf('(');
  if (parenStart < 0) {return null;}
  const parenEnd = findMatching(lambdaText, parenStart, '(', ')');
  if (parenEnd < 0) {return null;}

  const paramsText = lambdaText.slice(parenStart + 1, parenEnd).trim();

  // Find body: { ... }
  const braceStart = lambdaText.indexOf('{', parenEnd);
  if (braceStart < 0) {return null;}
  const braceEnd = findMatching(lambdaText, braceStart, '{', '}');
  if (braceEnd < 0) {return null;}

  const body = lambdaText.slice(braceStart + 1, braceEnd).trim();

  // Body must be a single return statement
  if (!body.startsWith('return ')) {return null;}
  const expr = body.slice('return '.length).replace(/;$/, '').trim();

  const params = splitParams(paramsText);

  // ── PATTERN A: Binary — (const T& a, const T& b) => a.m OP b.m ──────────
  if (params.length === 2) {
    const p0 = extractParamName(params[0]);
    const p1 = extractParamName(params[1]);
    const typeName0 = extractTypeName(params[0]);
    if (!p0 || !p1) {return null;}

    // expr should be: a.MEMBER OP b.MEMBER
    const binaryMatch = parseBinaryMemberCompare(expr, p0, p1);
    if (binaryMatch) {
      return {
        kind: 'binary-member-compare',
        typeName: typeName0 ?? p0,
        member: binaryMatch.member,
        op: binaryMatch.op,
        predExpr: '',
      };
    }
    return null;
  }

  // ── PATTERN B/C: Unary — (const T& x) => x.MEMBER or pred(x.MEMBER) ─────
  if (params.length === 1) {
    const p0 = extractParamName(params[0]);
    const typeName = extractTypeName(params[0]);
    if (!p0) {return null;}

    // Pure member access: x.MEMBER
    const pureAccess = /^(\w+)\.(\w+)$/.exec(expr);
    if (pureAccess && pureAccess[1] === p0) {
      return {
        kind: 'unary-member-access',
        typeName: typeName ?? p0,
        member: pureAccess[2],
        op: '',
        predExpr: '',
      };
    }

    // Member in a condition: x.MEMBER OP val  or  pred(x.MEMBER)
    const memberInExpr = extractMemberFromUnaryExpr(expr, p0);
    if (memberInExpr) {
      // Replace `x.MEMBER` with `__proj__` to get the inner predicate
      const innerExpr = expr.replace(`${p0}.${memberInExpr}`, '__proj__');
      return {
        kind: 'unary-member-predicate',
        typeName: typeName ?? p0,
        member: memberInExpr,
        op: '',
        predExpr: innerExpr,
      };
    }
  }

  return null;
}

// ─── AST helpers ──────────────────────────────────────────────────────────────

/**
 * Walk UP through all ancestor call_expressions.
 * Returns the first one whose function is a known std:: algorithm (not std::ranges::).
 */
function findStdAlgorithmCall(
  node: Parser.SyntaxNode,
  source: string
): Parser.SyntaxNode | null {
  let cur: Parser.SyntaxNode | null = node;
  while (cur) {
    if (cur.type === 'call_expression') {
      const funcNode = cur.childForFieldName('function');
      if (funcNode) {
        const text = source.slice(funcNode.startIndex, funcNode.endIndex).trim();
        const shortName = text.split('::').pop() ?? '';
        // Only match std:: calls, not std::ranges:: (those are already modern)
        if (
          (text.startsWith('std::') || !text.includes('::')) &&
          !text.includes('ranges::') &&
          getProjectionInfo(shortName)
        ) {
          return cur;
        }
      }
    }
    cur = cur.parent;
  }
  return null;
}

function findRangesAlgorithmCall(
  node: Parser.SyntaxNode,
  source: string
): Parser.SyntaxNode | null {
  let cur: Parser.SyntaxNode | null = node;
  while (cur) {
    if (cur.type === 'call_expression') {
      const funcNode = cur.childForFieldName('function');
      if (funcNode) {
        const text = source.slice(funcNode.startIndex, funcNode.endIndex).trim();
        if (!text.startsWith('std::ranges::')) {
          cur = cur.parent;
          continue;
        }
        const shortName = text.split('::').pop() ?? '';
        if (getProjectionInfo(shortName)) {
          return cur;
        }
      }
    }
    cur = cur.parent;
  }
  return null;
}

// (removed findExprStmt as it's no longer used)

/** Find the lambda/callable argument among the named children of argument_list. */
function findLambdaArg(
  args: Parser.SyntaxNode[],
  source: string
): Parser.SyntaxNode | null {
  // Lambdas start with '[' in source
  for (let i = args.length - 1; i >= 0; i--) {
    const text = source.slice(args[i].startIndex, args[i].endIndex).trimStart();
    if (text.startsWith('[')) {return args[i];}
  }
  return null;
}

function extractRangeFromBegin(text: string): string | null {
  const m = /^(\w+)\.begin\(\)$/.exec(text);
  return m ? m[1] : null;
}

// ─── Text-level lambda analysis (no regex on structure) ───────────────────────

function splitParams(paramsText: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < paramsText.length; i++) {
    const c = paramsText[i];
    if (c === '(' || c === '<' || c === '[') {depth++;}
    else if (c === ')' || c === '>' || c === ']') {depth--;}
    else if (c === ',' && depth === 0) {
      result.push(paramsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (start < paramsText.length) {
    result.push(paramsText.slice(start).trim());
  }
  return result.filter(Boolean);
}

/** Extract the parameter variable name from a declaration like "const Person& a" → "a" */
function extractParamName(param: string): string | null {
  // Last token (word characters only) after stripping ref/pointer
  const m = /(\w+)\s*$/.exec(param.trim());
  return m ? m[1] : null;
}

/** Extract the type name from "const Person& a" → "Person" */
function extractTypeName(param: string): string | null {
  // Pattern: optional const, type_name, optional & or *, param_name
  const m = /(?:const\s+)?(\w+)\s*[&*]?\s*\w+\s*$/.exec(param.trim());
  return m ? m[1] : null;
}

interface BinaryMatchResult { member: string; op: string; }

/**
 * Detect `a.MEMBER OP b.MEMBER` where OP is <, >, <=, >=, ==.
 * Returns {member, op} or null.
 */
function parseBinaryMemberCompare(
  expr: string,
  paramA: string,
  paramB: string
): BinaryMatchResult | null {
  // Try each comparison operator
  const OPS = ['<=', '>=', '!=', '<', '>', '=='];
  for (const op of OPS) {
    const idx = expr.indexOf(op);
    if (idx < 0) {continue;}

    const lhs = expr.slice(0, idx).trim();
    const rhs = expr.slice(idx + op.length).trim();

    // lhs = paramA.MEMBER, rhs = paramB.MEMBER
    const lhsMatch = /^(\w+)\.(\w+)$/.exec(lhs);
    const rhsMatch = /^(\w+)\.(\w+)$/.exec(rhs);

    if (
      lhsMatch && rhsMatch &&
      lhsMatch[1] === paramA &&
      rhsMatch[1] === paramB &&
      lhsMatch[2] === rhsMatch[2]
    ) {
      return { member: lhsMatch[2], op };
    }
  }
  return null;
}

/** Detect `param.MEMBER` appearing exactly once in a unary expression. */
function extractMemberFromUnaryExpr(expr: string, param: string): string | null {
  // Look for param.IDENTIFIER pattern
  const re = new RegExp(`\\b${param}\\.(\\w+)\\b`);
  const m = re.exec(expr);
  if (!m) {return null;}

  // Make sure it only appears once
  const allMatches = [...expr.matchAll(new RegExp(`\\b${param}\\.(\\w+)\\b`, 'g'))];
  if (allMatches.length !== 1) {return null;}

  return m[1];
}

/** Convert comparison operator to std:: comparator */
function comparatorForOp(op: string): string {
  switch (op) {
    case '<':  return '{}';             // default = std::less
    case '>':  return 'std::greater{}';
    case '<=': return 'std::less_equal{}';
    case '>=': return 'std::greater_equal{}';
    case '==': return 'std::equal_to{}';
    default:   return '{}';
  }
}

/** Build a short inner lambda replacing __proj__ with the param name. */
function buildInnerLambda(parsed: ParsedLambda): string {
  const innerExpr = parsed.predExpr.replace('__proj__', 'v');
  return `[](auto v){ return ${innerExpr}; }`;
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

/** Check if __proj__ is compared for equality like `__proj__ == val` or `val == __proj__` */
function extractEqualityValue(predExpr: string): string | null {
  const match1 = /^__proj__\s*==\s*(.+)$/.exec(predExpr.trim());
  if (match1) {return match1[1];}
  
  const match2 = /^(.+)\s*==\s*__proj__$/.exec(predExpr.trim());
  if (match2) {return match2[1];}
  
  return null;
}
