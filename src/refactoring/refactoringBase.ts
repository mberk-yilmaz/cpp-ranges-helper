import type Parser from 'web-tree-sitter';

/**
 * Result returned by a successful Refactoring.transform() call.
 */
export interface RefactoringResult {
  /** Byte range [start, end] of the node to replace in the source */
  nodeRange: [number, number];
  /** The replacement text */
  replacement: string;
  /** Optional: insert a line of text before the replaced node (e.g. an #include) */
  insertBefore?: {
    offset: number;
    text: string;
  };
}

/**
 * Interface all refactoring transformations must implement.
 */
export interface Refactoring {
  /** Human-readable title shown in the Code Actions menu */
  readonly title: string;
  /**
   * Return true if this refactoring is applicable at the given AST node.
   * Should be fast — called on every cursor movement.
   */
  detect(node: Parser.SyntaxNode, source: string): boolean;
  /**
   * Produce the transformation result.
   * Called only when detect() returned true.
   * Return null if the transformation cannot be safely applied.
   */
  transform(node: Parser.SyntaxNode, source: string): RefactoringResult | null;
}

// ─── Shared AST helpers ───────────────────────────────────────────────────────

/**
 * Walk up the ancestor chain until a node of one of the given types is found.
 */
export function findAncestor(
  node: Parser.SyntaxNode,
  ...types: string[]
): Parser.SyntaxNode | null {
  let current: Parser.SyntaxNode | null = node.parent;
  while (current) {
    if (types.includes(current.type)) {return current;}
    current = current.parent;
  }
  return null;
}

/**
 * Return the text of a named field child, trimmed.
 */
export function fieldText(node: Parser.SyntaxNode, field: string, source: string): string {
  const child = node.childForFieldName(field);
  return child ? source.slice(child.startIndex, child.endIndex).trim() : '';
}

/**
 * Get indentation of the line containing the given node.
 */
export function getIndent(node: Parser.SyntaxNode, source: string): string {
  const lineStart = source.lastIndexOf('\n', node.startIndex - 1) + 1;
  const match = source.slice(lineStart).match(/^(\s*)/);
  return match ? match[1] : '';
}

/**
 * Check if a compound_statement contains only an if_statement (no else).
 */
export function bodyIsOnlyIf(node: Parser.SyntaxNode): boolean {
  const stmts = node.namedChildren.filter(
    (c) => c.type !== 'comment'
  );
  return stmts.length === 1 && stmts[0].type === 'if_statement';
}

/**
 * Check if an if_statement has an else branch.
 */
export function hasElseBranch(ifNode: Parser.SyntaxNode): boolean {
  return !!ifNode.childForFieldName('alternative');
}

/**
 * Check if a compound_statement contains any of the given statement types.
 */
export function containsStatementType(node: Parser.SyntaxNode, ...types: string[]): boolean {
  function check(n: Parser.SyntaxNode): boolean {
    if (types.includes(n.type)) {return true;}
    for (let i = 0; i < n.childCount; i++) {
      const child = n.child(i);
      if (child && check(child)) {return true;}
    }
    return false;
  }
  return check(node);
}
