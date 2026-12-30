import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("Numeric separators and escape arguments preserve their own leaves", () => {
  const parser = createParser();
  for (const [literal, expected] of Object.entries({
    "0x1_f.fp+2i": ["0x", "1", "_", "f", ".", "f", "p", "+", "2", "i"],
    "0b_11": ["0b", "_", "11"],
    "0_77": ["0", "_", "77"],
    "09i": ["09", "i"],
    ".5e-2": [".", "5", "e", "-", "2"],
    '"/*x*/\\x41a\\n"': ['"', "/*x*/", "\\x", "41", "a", "\\n", '"'],
    "'\\U0001F30A'": ["'", "\\U", "0001F30A", "'"],
    "`//\r\n`": ["`", "//\r\n", "`"],
  })) {
    const root = parser.parse(`package p; var x = ${literal}`).rootNode;
    assert.equal(root.hasError, false, literal);
    const leaves = [];
    function visit(node) {
      if (node.childCount === 0) leaves.push(node.text);
      else for (const child of node.children) visit(child);
    }
    visit(root.descendantsOfType("basic_lit")[0]);
    assert.deepEqual(leaves, expected, literal);
  }
});

test("Spaces and comments cannot interrupt a numeric token", () => {
  const parser = createParser();
  for (const gap of [" ", "/**/"]) {
    for (const [left, right] of [
      ["1", "i"],
      ["1", "e+2"],
      [".", "5"],
      ["0x", "a"],
      ["1_", "2"],
    ]) {
      const source = `package p; var x = ${left}${gap}${right}`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    }
  }
});

test("A radix point after prefixed integer digits belongs to the number", () => {
  const parser = createParser();
  for (const [literal, hasError] of Object.entries({
    "0b1.x": true,
    "0B1_1.i": true,
    "0o7.x": true,
    "0O7. (int)": true,
    "0x1.x": true,
    "0b1 .x": false,
    "0b1i.x": false,
    "0x1p1.x": false,
    "1e5.x": false,
    "0_7.5": false,
  })) {
    const source = `package p; var x = ${literal}`;
    assert.equal(parser.parse(source).rootNode.hasError, hasError, literal);
  }
});

test("Binary operations preserve precedence and left associativity", () => {
  const parser = createParser();
  for (const [input, left, operator, right] of [
    ["a+b*c", "a", "+", "b*c"],
    ["(a+b)*c", "(a+b)", "*", "c"],
    ["a-b-c", "a-b", "-", "c"],
  ]) {
    const root = parser.parse(`package p; var v = ${input}`).rootNode;
    assert.equal(root.hasError, false, input);
    const expr = root.descendantsOfType("expression")[0];
    assert.deepEqual(
      ["left", "operator", "right"].map(
        (name) => expr.childForFieldName(name)?.text,
      ),
      [left, operator, right],
    );
  }
});

test("Selectors, calls and slices nest in source order", () => {
  const source = "package p; var x = a.b(c)[i:j:k]";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType(["selector", "arguments", "slice"])
      .map((n) => n.text),
    [".b", "(c)", "[i:j:k]"],
  );
});

test("A comma disambiguates a type parameter declaration but not a single index", () => {
  const parser = createParser();
  for (const [source, kind] of [
    ["type A[P *C] int", "array_type"],
    ["type A[P *C,] int", "type_parameters"],
    ["var x = f[T]", "index"],
    ["var x = f[T,]", "index"],
    ["var x = f[(*p.T)]", "index"],
    ["var x = f[chan p.T]", "type_args"],
    ["var x = f[T,U]", "type_args"],
    ["var x = f[T:U]", "slice"],
    ["var x f[T]", "type_args"],
  ]) {
    const root = parser.parse(`package p\n${source}`).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root
        .descendantsOfType([
          "array_type",
          "type_parameters",
          "index",
          "type_args",
          "slice",
        ])
        .map((n) => n.type),
      [kind],
      source,
    );
  }
});

test("The arrow binds to the first channel unless parentheses change it", () => {
  const parser = createParser();
  for (const [source, channels] of Object.entries({
    "type C chan<-chan T": ["chan<-chan T", "chan T"],
    "type C chan (<-chan T)": ["chan (<-chan T)", "<-chan T"],
    "var x = (<-chan<-chan T)(c)": ["<-chan<-chan T", "<-chan T"],
    "var x = (<-chan<-chan T(c))": ["chan<-chan T", "chan T"],
    "var x = (<-chan<-(chan T))(c)": ["<-chan<-(chan T)", "<-(chan T)"],
    "var x = <-chan<-(chan T)(c)": ["chan<-(chan T)", "chan T"],
    "var x = (<-chan<-(chan T)).M": ["<-chan<-(chan T)", "<-(chan T)"],
    "var x = f(<-chan<-chan p.T.M)": ["chan<-chan p.T", "chan p.T"],
    "var x = a[<-chan<-chan<-chan T(c)]": [
      "chan<-chan<-chan T",
      "chan<-chan T",
      "chan T",
    ],
  })) {
    const root = parser.parse(`package p; ${source}`).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.descendantsOfType("channel_type").map((n) => n.text),
      channels,
      source,
    );
  }
});

test("Each receive direction owns its parentheses and the enclosed channel's element", () => {
  const source = "package p; var c = new(*<-chan<-chan<-((chan<-(chan int))))";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const channels = root.descendantsOfType("channel_type");
  assert.deepEqual(
    channels.map((node) => node.childForFieldName("element")?.text),
    [
      "<-chan<-((chan<-(chan int)))",
      "<-((chan<-(chan int)))",
      "<-(chan int)",
      "int",
    ],
  );
  assert.deepEqual(
    channels[2].children.map((child) => child.type),
    ["<-", "(", "(", "chan", "type", ")", ")"],
  );
});

test("Parenthesized channel elements allow a leading arrow only where a type can start as an expression", () => {
  const parser = createParser();
  const channel = "<-chan<-(chan int)";
  for (const [input, owner] of [
    [`var x = f[${channel}, int]`, "type_args"],
    [`var x = G[${channel}]{}`, "literal_type"],
    [
      `func f(x any) { switch x.(type) { case int, ${channel}: } }`,
      "type_case",
    ],
    [`func f(G[${channel}]) {}`, "parameter_decl"],
    [`type S struct{ G[${channel}] }`, "embedded_field"],
    [`type C[P (int | ${channel})] int`, "type_constraint"],
    [`type C[P *int | ${channel}] int`, "type_constraint"],
  ]) {
    const root = parser.parse(`package p; ${input}`).rootNode;
    assert.equal(root.hasError, false, input);
    const [parent] = root.descendantsOfType(owner);
    assert.equal(
      parent.descendantsOfType("channel_type")[0]?.text,
      channel,
      input,
    );
  }
  for (const input of [
    `type C ${channel}`,
    `var x = make([]${channel})`,
    `var x = v.(${channel})`,
    `var x = f[int, ${channel}]`,
    `var x G[${channel}]`,
    `func f(x G[${channel}]) {}`,
    `type S struct{ *G[${channel}] }`,
    `type C[P ${channel}] int`,
    `type C[P ~int | ${channel}] int`,
    `type C[P any, Q (${channel})] int`,
  ]) {
    assert.equal(
      parser.parse(`package p; ${input}`).rootNode.hasError,
      true,
      input,
    );
  }
});

test("A receive chain requires an initial chan and a channel for every arrow", () => {
  const parser = createParser();
  for (const input of [
    "<-(chan int)",
    "<-chan<-(int)",
    "<-chan<-(<-chan int)",
    "<-chan<-(chan<- int)",
    "<-chan (<-chan<-(chan int))",
  ]) {
    const root = parser.parse(`package p; var c = make(${input})`).rootNode;
    assert.equal(root.hasError, true, input);
  }
});

test("Composite literals preserve nested values without inferred types", () => {
  const root = createParser().parse(
    'package p; var a = map[string][]int{"x": {1,2}}',
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType(["literal_type", "key", "literal_value"])
      .map((n) => n.text),
    ["map[string][]int", '{"x": {1,2}}', '"x"', "{1,2}"],
  );
});

test("Comments and newlines after func preserve its range and the role of the next token", () => {
  const parser = createParser();
  for (const gap of ["\n", " /* a\nb */ ", "// c\r\n", "\t/**/ // c\n "]) {
    for (const [prefix, rest, kind, name] of [
      ["", "𝒜() {}", "function_decl", "𝒜"],
      ["", "(t T) M() {}", "method_decl", "M"],
      ["type F ", "(x T) T", "function_type"],
      ["var f = ", "(x T) T { return x }", "function_lit"],
    ]) {
      const source = `package p\n${prefix}func${gap}${rest}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const [node] = root.descendantsOfType(kind);
      assert.equal(node.firstChild?.type, "func", source);
      assert.equal(node.firstChild.text, "func", source);
      assert.equal(node.childForFieldName("name")?.text, name, source);
    }
    for (const prefix of ["type F ", "var f = "]) {
      const source = `package p\n${prefix}func${gap}𝒜()`;
      assert.equal(parser.parse(source).rootNode.hasError, true, source);
    }
  }
});

test("Generic methods keep receiver arguments and method parameters separate", () => {
  const source = "package p; func (b Box[T]) Map[U any](f func(T) U) {}";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType(["type_args", "type_parameters"])
      .map((n) => [n.type, n.text]),
    [
      ["type_args", "[T]"],
      ["type_parameters", "[U any]"],
    ],
  );
});

test("Send, receive and channel direction have different owners", () => {
  const root = createParser().parse(
    "package p; func f(){var ch <-chan T; x := <-ch; out <- x}",
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.descendantsOfType("<-").map((n) => n.parent?.type),
    ["channel_type", "unary_expr", "send_stmt"],
  );
});

test("Control headers reserve braces after a type name only at the outer level", () => {
  const parser = createParser();
  for (const [input, expected] of Object.entries({
    "if (T{}) == x {}": ["T{}"],
    "if []int{} == nil {}": ["[]int{}"],
    "for f(T{}) {}": ["T{}"],
    "switch a[T{}] {}": ["T{}"],
    "switch map[int]int.y {} {}": ["map[int]int.y {}"],
    "for range [2]int.y {} {}": ["[2]int.y {}"],
    "if ok {}": [],
    "for range xs {}": [],
  })) {
    const root = parser.parse(`package p;func f(){${input}}`).rootNode;
    assert.equal(root.hasError, false, input);
    assert.deepEqual(
      root.descendantsOfType("composite_lit").map((n) => n.text),
      expected,
      input,
    );
  }
});

test("Switch and select own distinct cases and the last statement may omit its separator", () => {
  const parser = createParser();
  for (const [input, kind] of [
    ["switch x:=v();x {case 1,2: break; default: f()}", "expr_case_clause"],
    [
      "switch x:=v.(type){case T,*U: f(x); default: return}",
      "type_case_clause",
    ],
    [
      "select{case x,ok := (<-ch): f(x,ok);case out <- value: return}",
      "comm_clause",
    ],
  ]) {
    const root = parser.parse(`package p;func f(){${input}}`).rootNode;
    assert.equal(root.hasError, false, input);
    assert.equal(root.descendantsOfType(kind).length, 2, input);
  }
});

test("All semicolon triggers separate statements across a line break or multiline comment", () => {
  const parser = createParser();
  for (const end of [
    "x",
    "1",
    ".2",
    "3i",
    "'a'",
    '"x"',
    "`x`",
    "break",
    "continue",
    "fallthrough",
    "return",
    "x++",
    "y--",
    "g()",
    "a[i]",
    "{}",
  ]) {
    for (const gap of ["\n", "//t\n", "/*a\nb*/", "/**/\r\n"]) {
      const source = `package p\nfunc f(){${end}${gap}f()}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.equal(root.descendantsOfType("statement").length, 2, source);
      assert.equal(root.descendantsOfType(";").length, 0, source);
    }
  }
});

test("A label owns the statement after a line break regardless of indentation", () => {
  const parser = createParser();
  for (const before of ["", "x();", "x()\n"]) {
    for (const indent of ["", " "]) {
      for (const gap of ["\n", "\n ", "//t\n", "/*a\nb*/"]) {
        const labeled = `L:${gap}for {}`;
        const source = `package p\nfunc f(){${before}${indent}${labeled}\n}`;
        const root = parser.parse(source).rootNode;
        assert.equal(root.hasError, false, source);
        assert.deepEqual(
          root.descendantsOfType("labeled_stmt").map((n) => n.text),
          [labeled],
          source,
        );
      }
    }
  }
});

test("A line break after an empty labeled statement does not end it before another clause", () => {
  const parser = createParser();
  for (const [head, next] of [
    ["switch{case a:", "case b:}"],
    ["switch x.(type){case T:", "default:}"],
    ["select{case <-a:", "case <-b:}"],
  ]) {
    for (const label of ["L:", "L:M:"]) {
      for (const [gap, valid] of [
        [";", true],
        ["\n;\n", true],
        ["\n", false],
        ["//t\n", false],
        ["/*a\nb*/", false],
      ]) {
        const source = `package p\nfunc f(){${head}${label}${gap}${next}}`;
        assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
      }
    }
  }
});

test("Binary operators permit continuation through a line break and file endings permit a final comment", () => {
  const parser = createParser();
  for (const operator of [
    "||",
    "&&",
    "==",
    "!=",
    "<",
    "<=",
    ">",
    ">=",
    "+",
    "-",
    "|",
    "^",
    "*",
    "/",
    "%",
    "<<",
    ">>",
    "&",
    "&^",
  ]) {
    const source = `package p\nvar x = a ${operator} /*\n*/ b //end`;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.equal(
      root.descendantsOfType("expression")[0].childForFieldName("operator")
        ?.text,
      operator,
    );
    assert.equal(root.lastNamedChild?.text, "//end", source);
  }
});

test("Qualified element and result types belong to the first argument", () => {
  const parser = createParser();
  for (const [input, type] of [
    ["make(chan p.T)", "chan p.T"],
    ["make([]p.T, 0)", "[]p.T"],
    ["make(map[K]p.T)", "map[K]p.T"],
    ["new([N]*p.T)", "[N]*p.T"],
    ["new(func() p.T)", "func() p.T"],
    ["f(chan p.T[A[B]])", "chan p.T[A[B]]"],
  ]) {
    const root = parser.parse(`package q; var _ = ${input}`).rootNode;
    assert.equal(root.hasError, false, input);
    const [args] = root.descendantsOfType("arguments");
    assert.equal(args.childForFieldName("type")?.text, type, input);
    assert.deepEqual(
      args.descendantsOfType("qualified_ident").map((node) => node.text),
      ["p.T"],
      input,
    );
  }
});

test("Parentheses end the receiver type before a dot that would qualify a type name", () => {
  const parser = createParser();
  for (const [statement, receiver] of Object.entries({
    "x := chan T.M": null,
    "x := []int.a[1]": null,
    "x := ([]int).a[1]": "([]int)",
    "x := map[int]int.a[:]": null,
    "x := (map[int]int).a[:]": "(map[int]int)",
    "x := func() p.T[i+1]": null,
    "x := f([]*p.T[1])": null,
    "if []p.T[A] {}": null,
    "switch map[int]int.y {}": null,
    "switch (map[int]int).y {}": "(map[int]int)",
    "for range [2]int.y {}": null,
    "for range ([2]int).y {}": "([2]int)",
  })) {
    const root = parser.parse(`package p; func f(){ ${statement} }`).rootNode;
    assert.equal(root.hasError, receiver === null, statement);
    if (receiver === null) continue;
    const [method] = root.descendantsOfType("method_expr");
    assert.equal(method.childForFieldName("type")?.text, receiver, statement);
  }
});

test("Only an unambiguous receiver type owns a method expression", () => {
  const parser = createParser();
  for (const [left, expected] of [
    ["chan p.T", "method_expr"],
    ["(chan T)", "method_expr"],
    ["struct{T}", "method_expr"],
    ["interface{M()}", "method_expr"],
    ["(struct{T})", "method_expr"],
    ["(*struct{T})", "method_expr"],
    ["p", "selector"],
    ["(*T)", "selector"],
    ["f[T]", "selector"],
  ]) {
    const root = parser.parse(`package p; var x = ${left}.M`).rootNode;
    assert.equal(root.hasError, false, left);
    const [owner] = root.descendantsOfType(["method_expr", "selector"]);
    assert.equal(owner.type, expected, left);
    assert.equal(owner.childForFieldName("name")?.text, "M", left);
    assert.equal(
      owner.childForFieldName("type")?.text,
      expected === "method_expr" ? left : undefined,
      left,
    );
  }
});

test("A conversion needs parentheses around a leading operator or a function type without results", () => {
  const parser = createParser();
  for (const [input, types] of Object.entries({
    "<-chan T(c)": ["chan T"],
    "*[]T(p)": ["[]T"],
    "[]p.T[A[B]](x)": ["[]p.T[A[B]]"],
    "p.T[A,B](x)": [],
    "(<-chan <-chan T)(c)": ["(<-chan <-chan T)"],
    "make(<-chan <-chan T)": [],
    "func() T(x)": ["func() T"],
    "func()(T)(x)": ["func()(T)"],
    "func()(x)": undefined,
    "[]func()(x)": undefined,
  })) {
    const root = parser.parse(`package p; var v = ${input}`).rootNode;
    assert.equal(root.hasError, types === undefined, input);
    if (types === undefined) continue;
    assert.deepEqual(
      root
        .descendantsOfType("conversion")
        .map((node) => node.childForFieldName("type")?.text),
      types,
      input,
    );
  }
});

test("Long operators cannot be split to satisfy an expression context", () => {
  const parser = createParser();
  for (const [joined, separated] of [
    ["++1", "+ +1"],
    ["1++2", "1+/**/+2"],
    ["1--2", "1- -2"],
    ["1<-2", "1< -2"],
    ["&&x", "& &x"],
    ["&^x", "& ^x"],
  ]) {
    for (const input of [joined, separated]) {
      const source = `package p; var v = ${input}`;
      assert.equal(
        parser.parse(source).rootNode.hasError,
        input === joined,
        input,
      );
    }
  }
});

test("A comment that a bracket does not allow cannot become a division by an indirection", () => {
  const parser = createParser();
  for (const [input, valid] of [
    ["a/ *b", true],
    ["a/ /*x*/ *b", true],
    ["a/ /*\n*/ *b", true],
    ["a/*x*/ *b", true],
    ["a/*b", false],
    ["a/*\nb", false],
    ["a/*\n*/ *b", false],
    ["a/*\n/**/b", false],
  ]) {
    for (const [open, close] of [
      ["(", ")"],
      ["f(", ")"],
      ["m[", "]"],
      ["T{", "}"],
    ]) {
      const source = `package p\nvar v = ${open}${input}${close}\n`;
      assert.equal(parser.parse(source).rootNode.hasError, !valid, source);
    }
  }
});

test("Only plain assignment permits lists on either side of the operator", () => {
  const parser = createParser();
  for (const op of [
    "=",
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
  ]) {
    for (const [left, right] of [
      ["a", "b"],
      ["a, b", "f()"],
      ["a", "b, c"],
    ]) {
      const input = `${left} ${op} ${right}`;
      const root = parser.parse(`package p;func f(){${input}}`).rootNode;
      const hasError =
        op !== "=" && (left.includes(",") || right.includes(","));
      assert.equal(root.hasError, hasError, input);
      if (hasError) continue;
      const [assignment] = root.descendantsOfType("assignment");
      assert.deepEqual(
        ["left", "operator", "right"].map((name) => {
          const field = assignment.childForFieldName(name);
          return [field?.type, field?.text];
        }),
        [
          ["expression_list", left],
          ["assign_op", op],
          ["expression_list", right],
        ],
      );
      assert.equal(
        assignment.childForFieldName("operator")?.firstChild?.type,
        op,
      );
    }
  }
});

test("Control headers distinguish range bindings from unrestricted lists in plain assignments", () => {
  const parser = createParser();
  for (const [header, hasError] of Object.entries({
    "for i, v := range xs": false,
    "for i, v, w := range xs": true,
    "for a[i], v = range xs": false,
    "for i, v, w = range xs": true,
    "for a, b, c = f(); ; i += 1": false,
    "for ;; i += 1, 2": true,
    "if x += 1; x > 0": false,
    "if x,y += 1; x > 0": true,
    "switch x, y, z := f(); x": false,
    "switch x += y,z; x": true,
  })) {
    const root = parser.parse(`package p; func f(){ ${header} {} }`).rootNode;
    assert.equal(root.hasError, hasError, header);
  }
});

test("An array length cannot start with an index where type parameters can begin", () => {
  const parser = createParser();
  for (const [input, lengths] of Object.entries({
    "type T[P[0]+1] int": null,
    "type T[P/**/[i]] int": null,
    "type T[P[X]{}] int": null,
    "type T[(P[0])] int": ["(P[0])"],
    "type T[1+P[0]] int": ["1+P[0]"],
    "type T[p.P[0]] int": ["p.P[0]"],
    "type T = [P[0]]int": ["P[0]"],
    "type T[X any] [P[0]]int": ["P[0]"],
    "type T [1][P[0]]int": ["1", "P[0]"],
  })) {
    const root = parser.parse(`package p; ${input}`).rootNode;
    assert.equal(root.hasError, lengths === null, input);
    if (lengths === null) continue;
    assert.deepEqual(
      root
        .descendantsOfType("array_type")
        .map((node) => node.childForFieldName("length")?.text),
      lengths,
      input,
    );
  }
});

test("A type alias cannot reinterpret an array length as type parameters", () => {
  const parser = createParser();
  for (const params of [
    "P *C",
    "P (C)",
    "P *C | Q",
    "P *pkg.C[T]",
    "P *(C) | *D",
  ]) {
    for (const suffix of ["int", "= int"]) {
      const source = `package p; type A[${params}] ${suffix}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, suffix === "= int", source);
      if (!root.hasError)
        assert.equal(root.descendantsOfType("array_type").length, 1, source);
    }
    const func = `package p; func F[${params}]() {}`;
    assert.equal(parser.parse(func).rootNode.hasError, false, func);
  }
});

test("Definite constraints and commas select type parameters in definitions and aliases", () => {
  const parser = createParser();
  for (const params of [
    "P *C,",
    "P, Q *C",
    "P *C, Q any",
    "P [0]*int",
    "P [0](int)",
    "P [0]byte,",
    "P []byte | [2]byte, Q any",
    "P ([]int)",
    "P ([]int,)",
    "P (~int)",
    "P (int | []byte)",
    "P (int | string) | bool | ~byte",
    "P (int | string), Q any",
    "P (*struct{})",
    "P (chan int)",
    "P *C | ~int",
    "P *C | Q | []int",
    "P *map[int]Q",
    "P C | D",
  ]) {
    for (const suffix of ["int", "= int"]) {
      const source = `package p; type A[${params}] ${suffix}`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      assert.equal(
        root.descendantsOfType("type_parameters")[0]?.text,
        `[${params}]`,
        source,
      );
    }
  }
});

test("Only a comma outside an expression-like group forces a type parameter", () => {
  const parser = createParser();
  for (const group of ["(int,)", "(int | string)", "(int | string,)"]) {
    const call = `P ${group}`;
    const root = parser.parse(`package p; type T[${call}] int`).rootNode;
    assert.equal(root.hasError, false, call);
    const [array] = root.descendantsOfType("array_type");
    assert.equal(array.childForFieldName("length")?.text, call);
    const alias = `package p; type T[${call}] = int`;
    assert.equal(parser.parse(alias).rootNode.hasError, true, alias);
    for (const suffix of ["int", "= int"]) {
      const source = `package p; type T[${call},] ${suffix}`;
      const forced = parser.parse(source).rootNode;
      assert.equal(forced.hasError, false, source);
      const [param] = forced.descendantsOfType("type_param_decl");
      assert.equal(param.childForFieldName("constraint")?.text, group, source);
    }
  }
});

test("A value cannot turn a definite constraint into a term of an array length", () => {
  const parser = createParser();
  for (const params of [
    "P ([]int) | 0",
    "P ([]int,) | 0",
    "P ([]int) | string | 0",
    "P (([]int)) | (0)",
    "P (*chan int) | f()",
  ]) {
    const source = `package p; type T[${params}] int`;
    assert.equal(parser.parse(source).rootNode.hasError, true, source);
  }
  for (const [declaration, length, left] of [
    ["type T[P ([]int) | 0 + 1] int", "P ([]int) | 0 + 1", "P ([]int) | 0"],
    ["type T[P ([]int) | 0 == 1] int", "P ([]int) | 0 == 1", "P ([]int) | 0"],
    ["type T[P ([]int) * 2 | 0] int", "P ([]int) * 2 | 0", "P ([]int) * 2"],
    ["type T[P ([]int)(x) | 0] int", "P ([]int)(x) | 0", "P ([]int)(x)"],
    ["type T[P ([]int, x) | 0] int", "P ([]int, x) | 0", "P ([]int, x)"],
    ["type T[p.P ([]int) | 0] int", "p.P ([]int) | 0", "p.P ([]int)"],
    ["type T[x | P ([]int) | 0] int", "x | P ([]int) | 0", "x | P ([]int)"],
    ["type T = [P ([]int) | 0]int", "P ([]int) | 0", "P ([]int)"],
    ["var x [P ([]int) | 0]int", "P ([]int) | 0", "P ([]int)"],
  ]) {
    const root = parser.parse(`package p; ${declaration}`).rootNode;
    assert.equal(root.hasError, false, declaration);
    const [array] = root.descendantsOfType("array_type");
    const expression = array.childForFieldName("length");
    assert.deepEqual(
      [expression?.text, expression?.childForFieldName("left")?.text],
      [length, left],
      declaration,
    );
  }
});

test("Nested constraint groups keep their parentheses, operators and trailing comma", () => {
  const source = "package p; type T[P ((~int | ~string),) | []byte] int";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const [outer, inner, union] = root.descendantsOfType("type_elem");
  assert.deepEqual(
    outer.children.map((n) => n.text),
    ["((~int | ~string),)", "|", "[]byte"],
  );
  assert.deepEqual(
    outer.firstChild?.children.map((n) => n.type),
    ["(", "type_elem", ",", ")"],
  );
  assert.deepEqual(
    inner.firstChild?.children.map((n) => n.type),
    ["(", "type_elem", ")"],
  );
  assert.deepEqual(
    union.children.map((n) => n.text),
    ["~int", "|", "~string"],
  );
  for (const term of union.namedChildren)
    assert.deepEqual(
      term.children.map((n) => n.type),
      ["~", "type"],
    );
});

test("Constraint groups require a single leading name in a type declaration", () => {
  const parser = createParser();
  for (const input of [
    "type T[P, Q (~int)] int",
    "type T[P any, Q (~int)] int",
    "type T[P int | (~string)] int",
    "type T[P (~int | (~string))] int",
    "type T[P ((~int,))] int",
    "type T[P (int, string),] int",
    "type I interface{ (~int) }",
    "func F[P (~int)]() {}",
    "func (T) M[P ([]int,)]() {}",
  ]) {
    const root = parser.parse(`package p; ${input}`).rootNode;
    assert.equal(root.hasError, true, input);
  }
});
