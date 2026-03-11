/**
 * Resolves constant values from `constexpr` / `const` array declarations in the AST.
 *
 * When the left-hand side of a pipe chain is a named variable that was declared as
 * a constant array, this module extracts the actual initializer values so the
 * visualization can show concrete data instead of generic placeholders.
 *
 * Supported patterns:
 *   static constexpr std::array<char, 6> prefix{'V', 'm', 'R', 'S', 'S', ':'};
 *   const int arr[] = {1, 2, 3};
 *   constexpr int primes[]{2, 3, 5, 7, 11};
 */

import type Parser from 'web-tree-sitter';

const MAX_VALUES = 8;

export interface ResolvedConstArray {
  /** Type label derived from the declaration, e.g. 'array<char, 6>' or 'int' */
  typeLabel: string;
  /** Extracted literal values (max MAX_VALUES), e.g. ["'V'", "'m'", "'R'"] */
  values: string[];
  /** True if the original initializer had more than MAX_VALUES elements */
  truncated: boolean;
}

/**
 * Given the base node of a pipe chain (the leftmost operand, e.g. an identifier
 * `prefix` in `prefix | views::filter(...)`), try to find a `const` or
 * `constexpr` declaration of that variable in the enclosing scope and extract
 * its initializer values.
 *
 * Returns `null` when:
 *  - The base node is not a plain identifier
 *  - No matching `const`/`constexpr` declaration is found in scope
 *  - The declaration has no initializer list
 */
export function resolveConstArray(
  baseNode: Parser.SyntaxNode,
  source: string
): ResolvedConstArray | null {
  // Only handle plain identifiers
  const varName = source.slice(baseNode.startIndex, baseNode.endIndex).trim();
  if (!/^[a-zA-Z_]\w*$/.test(varName)) { return null; }

  // Walk up to find the nearest enclosing compound_statement or translation_unit
  let scopeNode = findEnclosingScope(baseNode);
  if (!scopeNode) { return null; }

  // Search the immediate scope
  const result = searchScopeForDecl(scopeNode, varName, source);
  if (result) { return result; }

  // If we started inside a function body, also check the file-level scope
  if (scopeNode.type !== 'translation_unit') {
    const fileScope = findEnclosingScope(scopeNode);
    if (fileScope) {
      return searchScopeForDecl(fileScope, varName, source);
    }
  }

  return null;
}

// ─── Scope traversal ─────────────────────────────────────────────────────────

function findEnclosingScope(node: Parser.SyntaxNode): Parser.SyntaxNode | null {
  let cur: Parser.SyntaxNode | null = node.parent;
  while (cur) {
    if (cur.type === 'compound_statement' || cur.type === 'translation_unit') {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

function searchScopeForDecl(
  scope: Parser.SyntaxNode,
  varName: string,
  source: string
): ResolvedConstArray | null {
  for (let i = 0; i < scope.namedChildCount; i++) {
    const child = scope.namedChild(i);
    if (child?.type === 'declaration') {
      const result = tryExtract(child, varName, source);
      if (result) { return result; }
    }
  }
  return null;
}

// ─── Declaration extraction ───────────────────────────────────────────────────

function tryExtract(
  declNode: Parser.SyntaxNode,
  varName: string,
  source: string
): ResolvedConstArray | null {
  // 1. Check for const / constexpr qualifier among all children (includes anonymous tokens)
  let hasConstQualifier = false;
  for (let i = 0; i < declNode.childCount; i++) {
    const c = declNode.child(i);
    if (c && (c.text === 'constexpr' || c.text === 'const')) {
      hasConstQualifier = true;
      break;
    }
  }
  if (!hasConstQualifier) { return null; }

  // 2. Get the declarator (may be init_declarator or array_declarator)
  const declaratorNode = declNode.childForFieldName('declarator');
  if (!declaratorNode) { return null; }

  // 3. Resolve the actual identifier and initializer from the declarator
  const resolved = resolveDeclarator(declaratorNode, varName, source);
  if (!resolved) { return null; }

  // 4. Build type label from the declaration's type field
  const typeNode = declNode.childForFieldName('type');
  const rawType = typeNode ? source.slice(typeNode.startIndex, typeNode.endIndex).trim() : 'array';
  const typeLabel = rawType
    .replace(/^std::/, '')
    .replace(/^std::ranges::/, '')
    .trim();

  return { typeLabel, values: resolved.values, truncated: resolved.truncated };
}

interface ExtractedDecl { values: string[]; truncated: boolean; }

/**
 * Walk the declarator node to find a matching identifier and extract initializer values.
 * Handles: init_declarator, array_declarator (C-style arrays).
 */
function resolveDeclarator(
  declNode: Parser.SyntaxNode,
  varName: string,
  source: string
): ExtractedDecl | null {
  if (declNode.type === 'init_declarator') {
    // init_declarator has: declarator (identifier/array_declarator) and value (initializer_list)
    const inner = declNode.childForFieldName('declarator');
    if (!inner) { return null; }

    // Resolve the name from the inner declarator
    const name = extractIdentifierName(inner, source);
    if (name !== varName) { return null; }

    // Get the initializer list
    const valueNode = declNode.childForFieldName('value');
    if (!valueNode) { return null; }

    return extractInitList(valueNode, source);
  }

  if (declNode.type === 'array_declarator') {
    // C-style array without initializer: this won't have values directly
    const inner = declNode.childForFieldName('declarator');
    if (!inner) { return null; }
    const name = extractIdentifierName(inner, source);
    if (name !== varName) { return null; }
    // No value field on array_declarator — fall through to return null
    return null;
  }

  if (declNode.type === 'identifier') {
    // Plain declaration without initializer — no values to extract
    const name = source.slice(declNode.startIndex, declNode.endIndex).trim();
    if (name !== varName) { return null; }
    return null;
  }

  // For brace-init without = syntax: std::array<char,6> name{...}
  // tree-sitter-cpp may represent this as an init_declarator too, but
  // the value field may be an argument_list or initializer_list
  return null;
}

/** Extract the bare identifier name from an identifier or array_declarator node. */
function extractIdentifierName(node: Parser.SyntaxNode, source: string): string {
  if (node.type === 'init_declarator') {
    const inner = node.childForFieldName('declarator');
    if (inner) { return extractIdentifierName(inner, source); }
  }
  if (node.type === 'identifier') {
    return source.slice(node.startIndex, node.endIndex).trim();
  }
  if (node.type === 'array_declarator') {
    const inner = node.childForFieldName('declarator');
    if (inner) { return extractIdentifierName(inner, source); }
  }
  if (
    node.type === 'reference_declarator' ||
    node.type === 'pointer_declarator' ||
    node.type === 'parenthesized_declarator'
  ) {
    const inner = node.childForFieldName('declarator');
    if (inner) { return extractIdentifierName(inner, source); }
  }

  // Fallback: locate the first identifier in declarator subtree.
  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (!child) { continue; }
    const name = extractIdentifierName(child, source);
    if (name) { return name; }
  }
  return '';
}

/** Extract up to MAX_VALUES literal values from an initializer_list node. */
function extractInitList(
  node: Parser.SyntaxNode,
  source: string
): ExtractedDecl | null {
  // Accept initializer_list or argument_list (brace-init of std::array)
  if (node.type !== 'initializer_list' && node.type !== 'argument_list') {
    return null;
  }

  const children = node.namedChildren;
  if (children.length === 0) { return null; }

  const truncated = children.length > MAX_VALUES;
  const values = children
    .slice(0, MAX_VALUES)
    .map((c) => source.slice(c.startIndex, c.endIndex).trim());

  return { values, truncated };
}

// ─── Variable type resolver ───────────────────────────────────────────────────

/**
 * Resolve the declared C++ type for any named variable in the enclosing scope.
 * Unlike resolveConstArray this works for non-const variables too — it just
 * returns the raw type text from the declaration without extracting values.
 *
 * Example: for `std::vector<int> v = {...}`, returns `"std::vector<int>"`.
 * Returns null when the variable cannot be found or has no type node.
 */
export function resolveVarType(
  baseNode: Parser.SyntaxNode,
  source: string
): string | null {
  const varName = source.slice(baseNode.startIndex, baseNode.endIndex).trim();
  if (!/^[a-zA-Z_]\w*$/.test(varName)) { return null; }

  let scopeNode = findEnclosingScope(baseNode);
  if (!scopeNode) { return null; }

  const result = findVarTypeInScope(scopeNode, varName, source);
  if (result) { return result; }

  if (scopeNode.type !== 'translation_unit') {
    const fileScope = findEnclosingScope(scopeNode);
    if (fileScope) { return findVarTypeInScope(fileScope, varName, source); }
  }

  return null;
}

function findVarTypeInScope(
  scope: Parser.SyntaxNode,
  varName: string,
  source: string
): string | null {
  for (let i = 0; i < scope.namedChildCount; i++) {
    const child = scope.namedChild(i);
    if (child?.type === 'declaration') {
      const t = extractTypeForVar(child, varName, source);
      if (t) { return t; }
    }
  }
  return null;
}

function extractTypeForVar(
  declNode: Parser.SyntaxNode,
  varName: string,
  source: string
): string | null {
  const declaratorNode = declNode.childForFieldName('declarator');
  if (!declaratorNode) { return null; }
  const name = extractIdentifierName(declaratorNode, source);
  if (name !== varName) { return null; }
  const typeNode = declNode.childForFieldName('type');
  if (!typeNode) { return null; }
  return source.slice(typeNode.startIndex, typeNode.endIndex).trim();
}
