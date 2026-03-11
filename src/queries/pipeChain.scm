; ============================================================
; Tree-sitter S-expression queries for C++ Range pipeline detection
; Target: binary_expression nodes where operator is "|"
; ============================================================

; --- Top-level pipe chain capture ---
; Captures the entire binary_expression tree for a pipe chain:
;   range | views::filter(pred) | views::transform(fn)
(binary_expression
  operator: "|"
  left: (_) @pipe.left
  right: (_) @pipe.right) @pipe.chain

; --- View call on the RHS of a pipe ---
; Captures a qualified call: views::filter(...) or std::views::filter(...)
(binary_expression
  operator: "|"
  right: (call_expression
    function: [
      (qualified_identifier
        scope: (namespace_identifier) @view.namespace
        name: (identifier) @view.name)
      (qualified_identifier
        scope: (qualified_identifier
          scope: (namespace_identifier) @view.outer_namespace
          name: (namespace_identifier) @view.inner_namespace)
        name: (identifier) @view.name)
      (identifier) @view.name
    ]
    arguments: (argument_list) @view.args) @view.call) @pipe.segment

; --- Range factory: iota, repeat, single, empty, istream ---
; Captures standalone factory calls (start of a chain or RHS of |)
(call_expression
  function: [
    (qualified_identifier
      scope: (_) @factory.ns
      name: (identifier) @factory.name)
    (identifier) @factory.name
  ]
  arguments: (argument_list) @factory.args) @factory.call

; --- std::ranges / std::views namespace references ---
; Captures any qualified identifier starting with "views" or "ranges"
(qualified_identifier
  scope: [
    (namespace_identifier) @ns (#match? @ns "^(std|ranges|views)$")
    (qualified_identifier
      scope: (namespace_identifier) @ns.outer (#eq? @ns.outer "std")
      name: (namespace_identifier) @ns.inner (#match? @ns.inner "^(views|ranges)$"))
  ]
  name: (identifier) @range.symbol) @range.qualified

; --- Variable declaration with pipe chain initializer ---
; auto result = range | views::filter(f) | views::transform(t);
(declaration
  type: (placeholder_type_specifier) @decl.auto
  declarator: (init_declarator
    declarator: (identifier) @decl.name
    value: (binary_expression operator: "|") @decl.pipeline)) @pipeline.declaration

; --- Range-based for loop ---
; for (auto x : range | views::filter(f)) { ... }
(for_range_loop
  right: (binary_expression operator: "|") @for.pipeline) @range_for.with_pipeline
