function followed($, value) {
  return seq(value, repeat($._newline));
}

function keyword($, name) {
  return alias($[`_kw_${name}`], name);
}

function followedKeyword($, name) {
  return followed($, keyword($, name));
}

function assignment($, operands, op) {
  return seq(
    field("left", operands),
    followed($, field("operator", op)),
    field("right", operands),
  );
}

function comma($) {
  return followed($, ",");
}

function list($, item) {
  return seq(item, repeat(seq(comma($), item)));
}

const shortOperators = {
  "+": "_plus",
  "-": "_minus",
  "<": "_less",
  "&": "_ampersand",
  "/": "_slash",
};

function operator($, ...symbols) {
  const tokens = symbols.map((symbol) => {
    const name = shortOperators[symbol];
    return name ? alias($[name], symbol) : symbol;
  });
  return tokens.length === 1 ? tokens[0] : choice(...tokens);
}

const operators = [
  ["||"],
  ["&&"],
  ["==", "!=", "<", "<=", ">", ">="],
  ["+", "-", "|", "^"],
  ["*", "/", "%", "<<", ">>", "&", "&^"],
];

function binary($, left, right, symbols = operators.flat()) {
  return operators.flatMap((level, index) => {
    const accepted = level.filter((symbol) => symbols.includes(symbol));
    return accepted.length === 0
      ? []
      : prec.left(
          index + 1,
          seq(
            field("left", left),
            followed($, field("operator", operator($, ...accepted))),
            field("right", right),
          ),
        );
  });
}

function nameOrPrimary($) {
  return choice(alias($._name_primary, $.primary_expr), $.primary_expr);
}

function bindings($, left, names) {
  return choice(
    seq(field("left", left), followed($, "=")),
    seq(field("names", names), followed($, ":=")),
  );
}

function header($, name) {
  return alias($[`header_${name}`], $[name]);
}

function headerPart($, name, rule) {
  return choice(
    seq(field(name, header($, rule)), $._semicolon),
    followed($, ";"),
  );
}

function expressions(inHeader) {
  const rule = (name) => (inHeader ? `header_${name}` : name);
  const single = `_${rule("single_expression")}`;
  const ref = ($, name) => (inHeader ? header($, name) : $[name]);
  const primary = ($) =>
    inHeader ? header($, "primary_expr") : nameOrPrimary($);
  return {
    [rule("expression")]: ($) =>
      choice(
        ref($, "unary_expr"),
        ...binary($, ref($, "expression"), ref($, "expression")),
      ),
    [rule("expression_list")]: ($) => list($, ref($, "expression")),
    [rule("unary_expr")]: ($) =>
      choice(
        primary($),
        seq(
          followed(
            $,
            field("operator", operator($, "+", "-", "!", "^", "*", "&", "<-")),
          ),
          field("operand", ref($, "unary_expr")),
        ),
      ),
    [rule("primary_expr")]: ($) =>
      choice(
        ref($, "operand"),
        $.conversion,
        $.method_expr,
        seq(
          field("operand", primary($)),
          choice(
            $.selector,
            $.index,
            alias($._suffix_type_args, $.type_args),
            $.slice,
            $.type_assertion,
            $.arguments,
          ),
        ),
      ),
    [rule("operand")]: ($) =>
      choice(
        $.function_lit,
        ref($, "composite_lit"),
        $.basic_lit,
        ...(inHeader ? [$.identifier] : []),
        parenthesized($, $.expression),
      ),
    [rule("composite_lit")]: ($) =>
      seq(ref($, "literal_type"), $.literal_value),
    [rule("simple_stmt")]: ($) =>
      choice(
        ref($, "expression_stmt"),
        ref($, "send_stmt"),
        ref($, "inc_dec_stmt"),
        ref($, "assignment"),
        ref($, "short_var_decl"),
      ),
    [rule("expression_stmt")]: ($) => ref($, "expression"),
    [rule("send_stmt")]: ($) =>
      seq(
        field("channel", ref($, "expression")),
        followed($, "<-"),
        field("value", ref($, "expression")),
      ),
    [rule("inc_dec_stmt")]: ($) =>
      seq(ref($, "expression"), field("operator", choice("++", "--"))),
    [single]: ($) => ref($, "expression"),
    [rule("assignment")]: ($) =>
      choice(
        assignment($, ref($, "expression_list"), alias($._equals, $.assign_op)),
        assignment($, alias($[single], $.expression_list), $.assign_op),
      ),
    [rule("short_var_decl")]: ($) =>
      seq(
        field("names", $.identifier_list),
        followed($, ":="),
        field("value", ref($, "expression_list")),
      ),
  };
}

function clauses($, kind) {
  const name = `${kind}_clause`;
  return seq(
    followed($, "{"),
    repeat($[name]),
    optional(alias($[`_final_${name}`], $[name])),
    "}",
  );
}

function caseClauses(kind) {
  const item = kind === "comm" ? "comm_case" : kind;
  return {
    [`${kind}_clause`]: ($) =>
      seq(
        $[item],
        followed($, ":"),
        optional(alias($._terminated_list, $.statement_list)),
      ),
    [`_final_${kind}_clause`]: ($) =>
      seq($[item], followed($, ":"), alias($._final_list, $.statement_list)),
  };
}

function labeled($, statement) {
  return seq(field("label", $.identifier), followed($, ":"), statement);
}

function caseHead($, item) {
  return choice(
    seq(followedKeyword($, "case"), item),
    followedKeyword($, "default"),
  );
}

function group($, item, opening = "(", closing = ")") {
  return seq(
    followed($, opening),
    repeat(seq(item, $._semicolon)),
    optional(item),
    closing,
  );
}

function declaration($, name, item) {
  return seq(followedKeyword($, name), choice(item, group($, item)));
}

function parenthesized($, item) {
  return seq(followed($, "("), item, ")");
}

function parameters($, items) {
  return parenthesized($, optional(seq(items, optional(comma($)))));
}

function digits($, part, first = part) {
  return seq(
    alias(first, $.digits),
    repeat(seq($.digit_separator, alias(part, $.digits))),
  );
}

function based($, prefix, part) {
  return seq(
    alias(prefix, $.base_prefix),
    optional($.digit_separator),
    digits($, part),
  );
}

function exponent($, marker) {
  return seq(
    alias(marker, $.exponent_marker),
    optional(alias(token.immediate(/[-+]/), $.exponent_sign)),
    digits($, $._decimal_digits),
  );
}

function unnamedType($) {
  return field(
    "type",
    choice($.type, alias($._unqualified_instantiation, $.type)),
  );
}

function variadicType($) {
  return seq(followed($, "..."), field("type", $.type));
}

function enclosed($, opening, items, closing) {
  return seq(followed($, opening), items, optional(comma($)), closing);
}

function typeParameter(names, constraint) {
  return seq(field("names", names), field("constraint", constraint));
}

function typeElement($, first, rest = $.type_term) {
  return seq(first, repeat(seq(followed($, "|"), rest)));
}

function expressionType($) {
  return choice(
    alias($._definite_type, $.type),
    alias($._ambiguous_type, $.type),
  );
}

function expressionTerm($) {
  return choice(
    alias($._definite_term, $.type_term),
    alias($._ambiguous_term, $.type_term),
  );
}

function ambiguousStart($) {
  return choice(
    alias($._ambiguous_prefix_term, $.type_term),
    alias($._group_term, $.type_term),
  );
}

function throughTerm($, last) {
  return seq(
    repeat(seq(alias($._ambiguous_term, $.type_term), followed($, "|"))),
    alias(last, $.type_term),
  );
}

function constraintGroups(definite) {
  const prefix = definite ? "_definite_group" : "_group";
  const body = ($) => alias($[`${prefix}_body`], $.type_elem);
  return {
    [`${prefix}_term`]: ($) => enclosed($, "(", body($), ")"),
    [`${prefix}_body`]: ($) =>
      choice(
        definite
          ? typeElement($, throughTerm($, $._definite_term), expressionTerm($))
          : throughTerm($, $._ambiguous_term),
        alias($[`${prefix}_inner`], $.type_term),
      ),
    [`${prefix}_inner`]: ($) => parenthesized($, body($)),
  };
}

function prefixedTypes(kind) {
  const type = ($) => alias($[`_${kind}_type`], $.type);
  return {
    [`_${kind}_prefix_term`]: ($) => alias($[`_${kind}_prefix`], $.type),
    [`_${kind}_prefix`]: ($) =>
      choice(
        parenthesized($, type($)),
        alias($[`_${kind}_pointer_lit`], $.type_lit),
      ),
    [`_${kind}_pointer_lit`]: ($) =>
      alias($[`${kind}_pointer`], $.pointer_type),
    [`${kind}_pointer`]: ($) => seq(followed($, "*"), field("base", type($))),
  };
}

function typeForm($, literal) {
  return choice($._named_type, literal, parenthesized($, $.type));
}

function arrayType($, length) {
  return seq(
    followed($, "["),
    field("length", length),
    "]",
    field("element", $.type),
  );
}

function typeLiteral($, channel, array = $.array_type) {
  return choice(
    array,
    $.slice_type,
    $.struct_type,
    $.interface_type,
    channel,
    $.map_type,
    $.function_type,
  );
}

function blockComment($, opening) {
  return seq(
    alias(opening, "/*"),
    optional(alias($._block_text, $.comment_text)),
    token.immediate("*/"),
  );
}

export default grammar({
  name: "go",
  precedences: ($) => [
    [$.qualified_ident, $.type_name],
    [$._single_name, $.type_name],
    [$._ambiguous_prefix, $._ambiguous_term],
    [$._definite_prefix, $._definite_term],
    [$.type_argument, $.arguments],
  ],
  conflicts: ($) => [
    [$._single_name, $._name_operand],
    [$.header_expression_list, $._range_left],
    [$._range_names, $.identifier_list],
    [$.header_operand, $._range_names, $.identifier_list],
    [$._fixed_parameters],
    [$.parameter_list, $._fixed_parameters],
    [$.unary_expr, $.receive_unary],
    [$.type_switch_guard, $.identifier_list],
    [$.header_operand, $.identifier_list],
    [$._single_name, $.identifier_list, $.type_name],
    [$._channel_head, $._receive_head],
    [$.element_list],
    [$.type_list],
    [$._expression_type_list],
    [$._suffix_type_list],
    [$.identifier_list, $.type_name],
    [$._name_operand, $.qualified_ident],
    [$.identifier_list, $._name_operand],
    [$.expression_list],
    [$.type_name, $._name_operand],
  ],
  extras: ($) => [/[ \t\r]/, $.line_comment, $.block_comment],
  inline: ($) => [$._named_type, $._expression_named_type],
  externals: ($) => [
    ...Object.values(shortOperators).map((name) => $[name]),
    $._decimal_digits,
    $._octal_digits,
    $._binary_digits,
    $._hex_digits,
    $._octal_head,
    $.digit_separator,
    $._point,
    $._decimal_exponent,
    $._hex_exponent,
    $.imaginary_suffix,
    $._number_end,
    $._rune_content,
    $._string_content,
    $._raw_content,
    $._rune_close,
    $._string_close,
    $._raw_close,
    $.escape,
    $._byte_prefix,
    $._short_prefix,
    $._long_prefix,
    $._octal_prefix,
    $._byte_escape,
    $._short_escape,
    $._long_escape,
    $._octal_escape,
    $._empty_line,
    $._line_open,
    $._line_text,
    $._inline_open,
    $._multiline_open,
    $._block_text,
    $.identifier,
    $._func_name,
    $._signature_func,
    $._kw_break,
    $._kw_case,
    $._kw_chan,
    $._kw_const,
    $._kw_continue,
    $._kw_default,
    $._kw_defer,
    $._kw_else,
    $._kw_fallthrough,
    $._kw_for,
    $._kw_func,
    $._kw_go,
    $._kw_goto,
    $._kw_if,
    $._kw_import,
    $._kw_interface,
    $._kw_map,
    $._kw_package,
    $._kw_range,
    $._kw_return,
    $._kw_select,
    $._kw_struct,
    $._kw_switch,
    $._kw_type,
    $._kw_var,
    $._recovery,
  ],
  rules: {
    source_file: ($) =>
      seq(
        repeat($._newline),
        $.package_clause,
        repeat(seq($._semicolon, $.import_decl)),
        repeat(seq($._semicolon, $.top_level_decl)),
        optional($._semicolon),
      ),
    package_clause: ($) =>
      seq(followedKeyword($, "package"), field("name", $.identifier)),
    import_decl: ($) => declaration($, "import", $.import_spec),
    import_spec: ($) =>
      seq(
        optional(
          choice(field("name", $.identifier), followed($, field("name", "."))),
        ),
        field("path", $.string_lit),
      ),
    top_level_decl: ($) =>
      choice($.declaration, $.function_decl, $.method_decl),
    function_decl: ($) =>
      seq(
        followedKeyword($, "func"),
        field("name", alias($._func_name, $.identifier)),
        $._function_header,
        optional($.function_body),
      ),
    method_decl: ($) =>
      seq(
        followedKeyword($, "func"),
        $.receiver,
        field("name", $.identifier),
        $._function_header,
        optional($.function_body),
      ),
    _function_header: ($) => seq(optional($.type_parameters), $.signature),
    receiver: ($) =>
      enclosed($, "(", alias($.receiver_parameter, $.parameter_decl), ")"),
    receiver_parameter: ($) =>
      choice(
        seq(
          field("names", alias($._single_name, $.identifier_list)),
          field("type", $.type),
        ),
        unnamedType($),
      ),
    _single_name: ($) => $.identifier,
    _func_signature: ($) =>
      seq(followed($, alias($._signature_func, "func")), $.signature),
    function_lit: ($) => seq($._func_signature, $.function_body),
    function_body: ($) => $.block,
    block: ($) => seq(followed($, "{"), optional($.statement_list), "}"),
    statement_list: ($) => choice($._terminated_list, $._final_list),
    _terminated_statement: ($) =>
      choice(
        seq($.statement, $._semicolon),
        seq(optional($._bare_label), followed($, ";")),
      ),
    _bare_label: ($) => alias($._bare_statement, $.statement),
    _bare_statement: ($) => alias($.bare_labeled_stmt, $.labeled_stmt),
    bare_labeled_stmt: ($) => labeled($, optional($._bare_label)),
    statement: ($) =>
      choice(
        $.declaration,
        $.simple_stmt,
        $.go_stmt,
        $.defer_stmt,
        $.return_stmt,
        $.if_stmt,
        $.for_stmt,
        $.switch_stmt,
        $.select_stmt,
        $.labeled_stmt,
        $.goto_stmt,
        $.break_stmt,
        $.continue_stmt,
        $.fallthrough_stmt,
        $.block,
      ),
    ...expressions(false),
    ...expressions(true),
    _name_primary: ($) => alias($._name_operand, $.operand),
    _name_operand: ($) => $.identifier,
    _equals: () => alias("=", "="),
    assign_op: () =>
      choice(
        "+=",
        "-=",
        "|=",
        "^=",
        "*=",
        "/=",
        "%=",
        "<<=",
        ">>=",
        "&=",
        "&^=",
      ),
    labeled_stmt: ($) => labeled($, $.statement),
    break_stmt: ($) =>
      seq(keyword($, "break"), optional(field("label", $.identifier))),
    continue_stmt: ($) =>
      seq(keyword($, "continue"), optional(field("label", $.identifier))),
    goto_stmt: ($) =>
      seq(followedKeyword($, "goto"), field("label", $.identifier)),
    fallthrough_stmt: ($) => keyword($, "fallthrough"),
    _init: ($) => headerPart($, "init", "simple_stmt"),
    if_stmt: ($) =>
      seq(
        followedKeyword($, "if"),
        optional($._init),
        field("condition", header($, "expression")),
        field("body", $.block),
        optional(
          seq(
            followedKeyword($, "else"),
            field("alternative", choice($.if_stmt, $.block)),
          ),
        ),
      ),
    for_stmt: ($) =>
      seq(
        followedKeyword($, "for"),
        optional(
          choice(
            field("condition", header($, "expression")),
            $.for_clause,
            $.range_clause,
          ),
        ),
        field("body", $.block),
      ),
    for_clause: ($) =>
      seq(
        $._init,
        headerPart($, "condition", "expression"),
        optional(field("post", alias($._post_stmt, $.simple_stmt))),
      ),
    _post_stmt: ($) =>
      choice(
        header($, "expression_stmt"),
        header($, "send_stmt"),
        header($, "inc_dec_stmt"),
        header($, "assignment"),
      ),
    range_clause: ($) =>
      seq(
        optional(
          bindings(
            $,
            alias($._range_left, $.expression_list),
            alias($._range_names, $.identifier_list),
          ),
        ),
        followedKeyword($, "range"),
        field("value", header($, "expression")),
      ),
    _range_left: ($) =>
      seq(
        header($, "expression"),
        optional(seq(comma($), header($, "expression"))),
      ),
    _range_names: ($) =>
      seq($.identifier, optional(seq(comma($), $.identifier))),
    switch_stmt: ($) => choice($.expr_switch_stmt, $.type_switch_stmt),
    expr_switch_stmt: ($) =>
      seq(
        followedKeyword($, "switch"),
        optional($._init),
        optional(field("value", header($, "expression"))),
        clauses($, "expr_case"),
      ),
    type_switch_stmt: ($) =>
      seq(
        followedKeyword($, "switch"),
        optional($._init),
        $.type_switch_guard,
        clauses($, "type_case"),
      ),
    type_switch_guard: ($) =>
      seq(
        optional(seq(field("name", $.identifier), followed($, ":="))),
        header($, "primary_expr"),
        followed($, "."),
        parenthesized($, followedKeyword($, "type")),
      ),
    expr_case: ($) => caseHead($, $.expression_list),
    type_case: ($) => caseHead($, alias($._case_types, $.type_list)),
    _case_types: ($) => list($, expressionType($)),
    select_stmt: ($) => seq(followedKeyword($, "select"), clauses($, "comm")),
    comm_case: ($) => caseHead($, choice($.send_stmt, $.recv_stmt)),
    recv_stmt: ($) =>
      seq(
        optional(bindings($, $.expression_list, $.identifier_list)),
        field("value", alias($._receive_expression, $.expression)),
      ),
    _receive_expression: ($) => alias($.receive_unary, $.unary_expr),
    receive_unary: ($) =>
      choice(
        seq(
          followed($, field("operator", "<-")),
          field("operand", $.unary_expr),
        ),
        alias($._receive_primary, $.primary_expr),
      ),
    _receive_primary: ($) => alias($._receive_operand, $.operand),
    _receive_operand: ($) =>
      parenthesized($, alias($._receive_expression, $.expression)),
    ...caseClauses("expr_case"),
    ...caseClauses("type_case"),
    ...caseClauses("comm"),
    _terminated_list: ($) => repeat1($._terminated_statement),
    _final_list: ($) =>
      seq(optional($._terminated_list), choice($.statement, $._bare_label)),
    go_stmt: ($) => seq(followedKeyword($, "go"), $._call),
    defer_stmt: ($) => seq(followedKeyword($, "defer"), $._call),
    _call: ($) => alias($.call_expr, $.primary_expr),
    call_expr: ($) => seq(field("operand", nameOrPrimary($)), $.arguments),
    return_stmt: ($) => seq(keyword($, "return"), optional($.expression_list)),
    declaration: ($) => choice($.const_decl, $.var_decl, $.type_decl),
    const_decl: ($) =>
      seq(
        followedKeyword($, "const"),
        choice(
          $.const_spec,
          parenthesized(
            $,
            optional(
              seq(
                $.const_spec,
                repeat(
                  seq(
                    $._semicolon,
                    choice(
                      $.const_spec,
                      alias($.inherited_const_spec, $.const_spec),
                    ),
                  ),
                ),
                optional($._semicolon),
              ),
            ),
          ),
        ),
      ),
    inherited_const_spec: ($) => field("names", $.identifier_list),
    var_decl: ($) => declaration($, "var", $.var_spec),
    type_decl: ($) => declaration($, "type", $.type_spec),
    const_spec: ($) =>
      seq(
        field("names", $.identifier_list),
        optional(field("type", $.type)),
        $._initializer,
      ),
    var_spec: ($) =>
      seq(
        field("names", $.identifier_list),
        choice(
          seq(field("type", $.type), optional($._initializer)),
          $._initializer,
        ),
      ),
    _initializer: ($) =>
      seq(followed($, "="), field("value", $.expression_list)),
    type_spec: ($) => choice($.type_def, $.alias_decl),
    type_def: ($) =>
      seq(
        field("name", $.identifier),
        choice(
          seq(
            alias($._decl_parameters, $.type_parameters),
            field("type", $.type),
          ),
          field("type", alias($._declared_type, $.type)),
        ),
      ),
    alias_decl: ($) =>
      seq(
        field("name", $.identifier),
        optional(alias($._decl_parameters, $.type_parameters)),
        followed($, "="),
        field("type", $.type),
      ),
    _decl_parameters: ($) => {
      const rest = seq(
        comma($),
        optional(seq(list($, $.type_param_decl), optional(comma($)))),
      );
      return seq(
        followed($, "["),
        choice(
          seq(alias($.ambiguous_param, $.type_param_decl), rest),
          seq(
            choice(
              alias($.bracket_param, $.type_param_decl),
              alias($.definite_param, $.type_param_decl),
            ),
            optional(rest),
          ),
        ),
        "]",
      );
    },
    bracket_param: ($) =>
      typeParameter(
        alias($._bracket_param_name, $.identifier_list),
        alias($._bracket_constraint, $.type_constraint),
      ),
    _bracket_param_name: ($) => prec(1, $.identifier),
    _bracket_constraint: ($) => alias($._bracket_element, $.type_elem),
    _bracket_element: ($) =>
      typeElement($, alias($._bracket_term, $.type_term)),
    _bracket_term: ($) => alias($._bracket_type, $.type),
    _bracket_type: ($) => alias($._array_or_slice, $.type_lit),
    ambiguous_param: ($) =>
      typeParameter(
        alias($._single_name, $.identifier_list),
        alias($._ambiguous_constraint, $.type_constraint),
      ),
    _ambiguous_constraint: ($) => alias($._ambiguous_element, $.type_elem),
    _ambiguous_element: ($) =>
      seq(
        ambiguousStart($),
        optional(seq(followed($, "|"), throughTerm($, $._ambiguous_term))),
      ),
    ...constraintGroups(false),
    ...constraintGroups(true),
    definite_param: ($) =>
      choice(
        typeParameter(
          alias($._multiple_names, $.identifier_list),
          $.type_constraint,
        ),
        typeParameter(
          alias($._single_name, $.identifier_list),
          alias($._definite_constraint, $.type_constraint),
        ),
      ),
    _multiple_names: ($) =>
      seq($.identifier, repeat1(seq(comma($), $.identifier))),
    _definite_constraint: ($) => alias($._definite_element, $.type_elem),
    _definite_element: ($) =>
      prec.dynamic(
        1,
        choice(
          typeElement($, alias($._direct_term, $.type_term)),
          typeElement(
            $,
            choice(
              alias($._definite_prefix_term, $.type_term),
              alias($._definite_group_term, $.type_term),
              seq(
                ambiguousStart($),
                followed($, "|"),
                throughTerm($, $._definite_term),
              ),
            ),
            expressionTerm($),
          ),
        ),
      ),
    _direct_term: ($) =>
      choice(seq(followed($, "~"), $.type), alias($._direct_type, $.type)),
    _direct_type: ($) =>
      choice($._named_type, alias($._non_pointer_lit, $.type_lit)),
    _definite_term: ($) =>
      choice(
        seq(followed($, "~"), expressionType($)),
        alias($._definite_type, $.type),
      ),
    _ambiguous_term: ($) => alias($._ambiguous_type, $.type),
    ...prefixedTypes("definite"),
    ...prefixedTypes("ambiguous"),
    _definite_type: ($) =>
      choice($._definite_prefix, alias($._definite_lit, $.type_lit)),
    _definite_lit: ($) =>
      choice(
        typeLiteral($, $.channel_type),
        alias($.channel_chain, $.channel_type),
      ),
    _ambiguous_type: ($) =>
      choice($._ambiguous_prefix, $._expression_named_type),
    _declared_type: ($) => typeForm($, alias($._declared_lit, $.type_lit)),
    _declared_lit: ($) =>
      choice(
        typeLiteral($, $.channel_type, alias($.declared_array, $.array_type)),
        $.pointer_type,
      ),
    declared_array: ($) =>
      arrayType($, alias($.length_expression, $.expression)),
    length_expression: ($) => {
      const length = alias($.length_expression, $.expression);
      const constraint = alias($.constraint_expression, $.expression);
      const others = operators.flat().filter((symbol) => symbol !== "|");
      return choice(
        $.unary_expr,
        ...binary($, length, $.expression),
        ...binary($, constraint, $.expression, others),
      );
    },
    constraint_expression: ($) => {
      const constraint = alias($.constraint_expression, $.expression);
      return choice(
        alias($._constraint_unary, $.unary_expr),
        ...binary($, constraint, $.expression, ["|"]),
      );
    },
    _constraint_unary: ($) => alias($.constraint_call, $.primary_expr),
    constraint_call: ($) =>
      seq(
        field("operand", alias($._name_primary, $.primary_expr)),
        alias($.type_argument, $.arguments),
      ),
    type_argument: ($) =>
      enclosed($, "(", field("type", alias($._definite_type, $.type)), ")"),
    type_parameters: ($) => enclosed($, "[", list($, $.type_param_decl), "]"),
    type_param_decl: ($) => typeParameter($.identifier_list, $.type_constraint),
    type_constraint: ($) => $.type_elem,
    type_args: ($) => enclosed($, "[", $.type_list, "]"),
    _suffix_type_args: ($) =>
      enclosed($, "[", alias($._suffix_type_list, $.type_list), "]"),
    _suffix_type_list: ($) =>
      choice(
        alias($._definite_type, $.type),
        seq(expressionType($), repeat1(seq(comma($), $.type))),
      ),
    type_list: ($) => list($, $.type),
    identifier_list: ($) => list($, $.identifier),
    _named_type: ($) => seq($.type_name, optional($.type_args)),
    _expression_named_type: ($) =>
      seq($.type_name, optional(alias($._expression_type_args, $.type_args))),
    _expression_type_args: ($) =>
      enclosed($, "[", alias($._expression_type_list, $.type_list), "]"),
    _expression_type_list: ($) =>
      seq(expressionType($), repeat(seq(comma($), $.type))),
    _operand_type: ($) =>
      choice(
        alias($._operand_lit, $.type_lit),
        parenthesized($, alias($._definite_type, $.type)),
      ),
    _operand_lit: ($) =>
      typeLiteral($, alias($.operand_channel, $.channel_type)),
    operand_channel: ($) => seq($._channel_head, field("element", $.type)),
    type: ($) => typeForm($, $.type_lit),
    type_name: ($) => choice($.identifier, $.qualified_ident),
    qualified_ident: ($) =>
      seq(
        field("package", $.identifier),
        followed($, "."),
        field("name", $.identifier),
      ),
    type_lit: ($) => choice(typeLiteral($, $.channel_type), $.pointer_type),
    _non_pointer_lit: ($) => typeLiteral($, $.channel_type),
    _array_or_slice: ($) => choice($.array_type, $.slice_type),
    array_type: ($) => arrayType($, $.expression),
    slice_type: ($) => seq(followed($, "["), "]", field("element", $.type)),
    pointer_type: ($) => seq(followed($, "*"), field("base", $.type)),
    struct_type: ($) =>
      seq(followedKeyword($, "struct"), group($, $.field_decl, "{", "}")),
    field_decl: ($) =>
      seq(
        choice(
          seq(field("names", $.identifier_list), field("type", $.type)),
          $.embedded_field,
        ),
        optional(field("tag", $.string_lit)),
      ),
    embedded_field: ($) =>
      choice(
        seq(optional(followed($, "*")), $._named_type),
        $._unqualified_instantiation,
      ),
    _unqualified_instantiation: ($) =>
      seq(
        alias($._single_name, $.type_name),
        alias($._expression_type_args, $.type_args),
      ),
    interface_type: ($) =>
      seq(
        followedKeyword($, "interface"),
        group($, $.interface_elem, "{", "}"),
      ),
    interface_elem: ($) => choice($.method_elem, $.type_elem),
    method_elem: ($) => seq(field("name", $.identifier), $.signature),
    type_elem: ($) => typeElement($, $.type_term),
    type_term: ($) => seq(optional(followed($, "~")), $.type),
    channel_type: ($) =>
      seq(choice($._channel_head, $._receive_head), field("element", $.type)),
    channel_chain: ($) =>
      seq($._receive_head, field("element", alias($._chain_type, $.type))),
    _chain_type: ($) => alias($._chain_lit, $.type_lit),
    _chain_lit: ($) =>
      choice(
        alias($.channel_chain, $.channel_type),
        alias($.wrapped_channel, $.channel_type),
      ),
    wrapped_channel: ($) => seq(followed($, "<-"), $._wrapped_channel_body),
    _wrapped_channel_body: ($) =>
      parenthesized(
        $,
        choice(
          $._wrapped_channel_body,
          seq(
            followedKeyword($, "chan"),
            field("element", choice($.type, alias($._chain_type, $.type))),
          ),
        ),
      ),
    _channel_head: ($) =>
      prec.right(
        choice(
          followedKeyword($, "chan"),
          prec.dynamic(1, seq(followedKeyword($, "chan"), followed($, "<-"))),
        ),
      ),
    _receive_head: ($) => seq(followed($, "<-"), followedKeyword($, "chan")),
    map_type: ($) =>
      seq(
        followedKeyword($, "map"),
        followed($, "["),
        field("key", $.type),
        "]",
        field("element", $.type),
      ),
    function_type: ($) => $._func_signature,
    signature: ($) => prec.right(seq($.parameters, optional($.result))),
    parameters: ($) => parameters($, $.parameter_list),
    result: ($) =>
      choice(alias($._results, $.parameters), alias($._result_type, $.type)),
    _result_type: ($) => choice($._named_type, $.type_lit),
    _results: ($) =>
      parameters($, alias($._fixed_parameters, $.parameter_list)),
    parameter_list: ($) =>
      choice(
        $._fixed_parameters,
        seq(
          optional(seq(list($, $.parameter_decl), comma($))),
          alias($.named_variadic, $.parameter_decl),
        ),
        seq(
          optional(
            seq(
              list($, alias($.unnamed_parameter, $.parameter_decl)),
              comma($),
            ),
          ),
          alias($.variadic, $.parameter_decl),
        ),
      ),
    _fixed_parameters: ($) =>
      choice(
        list($, $.parameter_decl),
        list($, alias($.unnamed_parameter, $.parameter_decl)),
      ),
    parameter_decl: ($) =>
      seq(field("names", $.identifier_list), field("type", $.type)),
    unnamed_parameter: unnamedType,
    named_variadic: ($) =>
      seq(
        field("names", alias($._single_name, $.identifier_list)),
        variadicType($),
      ),
    variadic: ($) => variadicType($),
    literal_type: ($) =>
      choice($._expression_named_type, $._unnamed_literal_type),
    header_literal_type: ($) => $._unnamed_literal_type,
    _unnamed_literal_type: ($) =>
      choice(
        $.struct_type,
        $.array_type,
        $.slice_type,
        $.map_type,
        seq(
          followed($, "["),
          followed($, "..."),
          "]",
          field("element", $.type),
        ),
      ),
    literal_value: ($) =>
      seq(
        followed($, "{"),
        optional(seq($.element_list, optional(comma($)))),
        "}",
      ),
    element_list: ($) => list($, $.keyed_element),
    keyed_element: ($) =>
      seq(optional(seq($.key, followed($, ":"))), $.element),
    key: ($) => choice($.expression, $.literal_value),
    element: ($) => choice($.expression, $.literal_value),
    method_expr: ($) =>
      seq(
        field("type", alias($._operand_type, $.type)),
        followed($, "."),
        field("name", $.identifier),
      ),
    selector: ($) => seq(followed($, "."), field("name", $.identifier)),
    index: ($) => enclosed($, "[", $.expression, "]"),
    slice: ($) =>
      seq(
        followed($, "["),
        optional(field("low", $.expression)),
        followed($, ":"),
        optional(
          seq(
            field("high", $.expression),
            optional(seq(followed($, ":"), field("max", $.expression))),
          ),
        ),
        "]",
      ),
    type_assertion: ($) =>
      seq(followed($, "."), parenthesized($, field("type", $.type))),
    arguments: ($) =>
      parenthesized(
        $,
        optional(
          seq(
            choice(
              $.expression_list,
              seq(
                field("type", alias($._definite_type, $.type)),
                optional(seq(comma($), $.expression_list)),
              ),
            ),
            optional(followed($, "...")),
            optional(comma($)),
          ),
        ),
      ),
    conversion: ($) =>
      seq(
        field("type", alias($._operand_type, $.type)),
        enclosed($, "(", field("value", $.expression), ")"),
      ),
    basic_lit: ($) =>
      choice(
        seq(choice($.int_lit, $.float_lit, $.imaginary_lit), $._number_end),
        $.rune_lit,
        $.string_lit,
      ),
    int_lit: ($) =>
      choice(
        alias($._decimal_head, $.decimal_lit),
        $.binary_lit,
        $.octal_lit,
        alias($._hex_head, $.hex_lit),
      ),
    _decimal_head: ($) => digits($, $._decimal_digits, /[0-9]+/),
    binary_lit: ($) => based($, /0[bB]/, $._binary_digits),
    octal_lit: ($) =>
      choice(
        based($, /0[oO]/, $._octal_digits),
        digits($, $._octal_digits, $._octal_head),
      ),
    _hex_head: ($) => based($, /0[xX]/, $._hex_digits),
    float_lit: ($) => choice($.decimal_float_lit, $.hex_float_lit),
    decimal_float_lit: ($) => {
      const fraction = digits($, $._decimal_digits);
      const power = exponent($, $._decimal_exponent);
      return choice(
        seq($._decimal_head, power),
        seq(
          choice(
            seq(
              $._decimal_head,
              alias($._point, $.decimal_point),
              optional(fraction),
            ),
            seq(alias(".", $.decimal_point), fraction),
          ),
          optional(power),
        ),
      );
    },
    hex_float_lit: ($) => {
      const fraction = digits($, $._hex_digits);
      const point = alias($._point, $.decimal_point);
      return seq(
        choice(
          seq($._hex_head, optional(seq(point, optional(fraction)))),
          seq(alias(/0[xX]/, $.base_prefix), point, fraction),
        ),
        exponent($, $._hex_exponent),
      );
    },
    imaginary_lit: ($) =>
      seq(choice($.int_lit, $.float_lit), $.imaginary_suffix),
    string_lit: ($) => choice($.raw_string_lit, $.interpreted_string_lit),
    raw_string_lit: ($) =>
      seq(
        "\x60",
        optional(alias($._raw_content, $.string_content)),
        alias($._raw_close, "\x60"),
      ),
    interpreted_string_lit: ($) =>
      seq(
        '"',
        repeat(
          choice(
            alias($._string_content, $.string_content),
            $.escape,
            $.numeric_escape,
          ),
        ),
        alias($._string_close, '"'),
      ),
    rune_lit: ($) =>
      seq(
        "'",
        choice(
          alias($._rune_content, $.rune_content),
          $.escape,
          $.numeric_escape,
        ),
        alias($._rune_close, "'"),
      ),
    numeric_escape: ($) =>
      choice(
        ...["byte", "short", "long", "octal"].map((kind) =>
          seq(
            alias($[`_${kind}_prefix`], $.escape_prefix),
            alias($[`_${kind}_escape`], $.escape_digits),
          ),
        ),
      ),
    _semicolon: ($) =>
      choice(seq(";", repeat($._newline)), repeat1($._newline)),
    _newline: ($) =>
      choice($._lf, alias($._multiline_comment, $.block_comment)),
    _lf: () => /\n/,
    line_comment: ($) =>
      choice(
        alias($._empty_line, "//"),
        seq(alias($._line_open, "//"), alias($._line_text, $.comment_text)),
      ),
    block_comment: ($) => blockComment($, $._inline_open),
    _multiline_comment: ($) => blockComment($, $._multiline_open),
  },
});
