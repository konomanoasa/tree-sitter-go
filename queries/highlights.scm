((identifier) @variable
  (#not-eq? @variable ""))

([
  "//"
  "/*"
  "*/"
  (comment_text)
] @comment
  (#not-eq? @comment ""))

([
  (digits)
  (base_prefix)
  (digit_separator)
  (decimal_point)
  (exponent_marker)
  (exponent_sign)
  (imaginary_suffix)
] @number
  (#not-eq? @number ""))

(basic_lit
  (float_lit
    (_
      [
        (digits)
        (base_prefix)
        (digit_separator)
        (decimal_point)
        (exponent_marker)
        (exponent_sign)
      ] @number.float))
  (#not-eq? @number.float ""))

((rune_content) @character
  (#not-eq? @character ""))

((string_content) @string
  (#not-eq? @string ""))

([
  (escape)
  (escape_prefix)
  (escape_digits)
] @string.escape
  (#not-eq? @string.escape ""))

([
  "var"
  "const"
  "defer"
  "break"
  "continue"
  "goto"
  "fallthrough"
] @keyword
  (#not-eq? @keyword ""))

([
  "package"
  "import"
] @keyword.import
  (#not-eq? @keyword.import ""))

([
  "type"
  "chan"
  "struct"
  "interface"
  "map"
] @keyword.type
  (#not-eq? @keyword.type ""))

("func" @keyword.function
  (#not-eq? @keyword.function ""))

("go" @keyword.coroutine
  (#not-eq? @keyword.coroutine ""))

("return" @keyword.return
  (#not-eq? @keyword.return ""))

([
  "if"
  "else"
  "switch"
  "case"
  "default"
  "select"
] @keyword.conditional
  (#not-eq? @keyword.conditional ""))

([
  "for"
  "range"
] @keyword.repeat
  (#not-eq? @keyword.repeat ""))

([
  "("
  ")"
  "["
  "]"
  "{"
  "}"
] @punctuation.bracket
  (#not-eq? @punctuation.bracket ""))

([
  "'"
  "\""
  "`"
  ","
  "."
  ":"
  ";"
] @punctuation.delimiter
  (#not-eq? @punctuation.delimiter ""))

([
  "+"
  "-"
  "*"
  "/"
  "%"
  "|"
  "&"
  "^"
  "&^"
  "!"
  "<<"
  ">>"
  "<-"
  "<"
  ">"
  "<="
  ">="
  "=="
  "!="
  "&&"
  "||"
  "..."
  "~"
  "++"
  "--"
  "="
  ":="
  "+="
  "-="
  "|="
  "^="
  "*="
  "/="
  "%="
  "<<="
  ">>="
  "&="
  "&^="
] @operator
  (#not-eq? @operator ""))

(package_clause
  name: (identifier) @module
  (#not-eq? @module ""))

(import_spec
  name: (identifier) @module
  (#not-eq? @module ""))

(qualified_ident
  package: (identifier) @module
  (#not-eq? @module ""))

(const_spec
  names: (identifier_list
    (identifier) @constant)
  (#not-eq? @constant ""))

(type_name
  (identifier) @type
  (#not-eq? @type ""))

(qualified_ident
  name: (identifier) @type
  (#not-eq? @type ""))

(type_def
  name: (identifier) @type.definition
  (#not-eq? @type.definition ""))

(alias_decl
  name: (identifier) @type.definition
  (#not-eq? @type.definition ""))

(type_param_decl
  names: (identifier_list
    (identifier) @type.definition)
  (#not-eq? @type.definition ""))

(parameter_decl
  names: (identifier_list
    (identifier) @variable.parameter)
  (#not-eq? @variable.parameter ""))

(field_decl
  names: (identifier_list
    (identifier) @variable.member)
  (#not-eq? @variable.member ""))

(selector
  name: (identifier) @variable.member
  (#not-eq? @variable.member ""))

(function_decl
  name: (identifier) @function
  (#not-eq? @function ""))

(method_decl
  name: (identifier) @function.method
  (#not-eq? @function.method ""))

(method_elem
  name: (identifier) @function.method
  (#not-eq? @function.method ""))

(method_expr
  name: (identifier) @function.method
  (#not-eq? @function.method ""))

(primary_expr
  operand: (primary_expr
    [
      (method_expr
        name: (identifier) @function.method.call)
      (selector
        name: (identifier) @function.method.call)
    ])
  (arguments)
  (#not-eq? @function.method.call ""))

(primary_expr
  operand: (primary_expr
    operand: (primary_expr
      (operand
        (identifier)))
    (selector
      name: (identifier) @variable.member))
  (arguments)
  (#not-eq? @variable.member ""))

(primary_expr
  operand: (primary_expr
    (selector
      name: (identifier) @function.method.call))
  (arguments
    "("
    .
    [
      (line_comment)
      (block_comment)
    ]*
    .
    ")")
  (#not-eq? @function.method.call ""))

(primary_expr
  operand: (primary_expr
    (selector
      name: (identifier) @function.method.call))
  (arguments
    [
      type: (_)
      "..."
      (expression_list
        ",")
    ])
  (#not-eq? @function.method.call ""))

(primary_expr
  operand: (primary_expr
    (operand
      (identifier) @function.call))
  (arguments
    "("
    .
    [
      (line_comment)
      (block_comment)
    ]*
    .
    ")")
  (#not-eq? @function.call ""))

(primary_expr
  operand: (primary_expr
    (operand
      (identifier) @function.call))
  (arguments
    [
      type: (_)
      "..."
      (expression_list
        ",")
    ])
  (#not-eq? @function.call ""))

(_
  [
    "go"
    "defer"
  ]
  (primary_expr
    operand: (primary_expr
      (selector
        name: (identifier) @function.method.call)))
  (#not-eq? @function.method.call ""))

(_
  [
    "go"
    "defer"
  ]
  (primary_expr
    operand: (primary_expr
      (operand
        (identifier) @function.call)))
  (#not-eq? @function.call ""))

(labeled_stmt
  label: (identifier) @label
  (#not-eq? @label ""))

(goto_stmt
  label: (identifier) @label
  (#not-eq? @label ""))

(break_stmt
  label: (identifier) @label
  (#not-eq? @label ""))

(continue_stmt
  label: (identifier) @label
  (#not-eq? @label ""))
