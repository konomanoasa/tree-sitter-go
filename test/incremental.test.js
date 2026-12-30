import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot } from "./support/cst.js";
import { applyEdit, createParser } from "./support/parser.js";

function editHistory(source, edits, observe) {
  const parser = createParser();
  let current = { source, tree: parser.parse(source) };
  assert.equal(current.tree.rootNode.hasError, false, source);
  const results = [observe(current.tree.rootNode)];
  for (const edit of edits) {
    current = applyEdit(parser, current, edit);
    const fresh = parser.parse(current.source).rootNode;
    assert.equal(fresh.hasError, edit.hasError ?? false, current.source);
    const comparison = fresh.hasError
      ? parser.parse(current.source).rootNode
      : current.tree.rootNode;
    assert.deepEqual(snapshot(comparison), snapshot(fresh), current.source);
    results.push(fresh.hasError ? null : observe(comparison));
  }
  assert.equal(current.source, source);
  return results;
}

test("A line feed inside a comment separates a return from the following call", () => {
  const source = "package p; func f(){return /**/ f()}";
  const startIndex = source.indexOf("*/");
  const counts = editHistory(
    source,
    [
      { startIndex, insert: "\n" },
      { startIndex, deleteCount: 1 },
    ],
    (root) => root.descendantsOfType("statement").length,
  );
  assert.deepEqual(counts, [1, 2, 1]);
});

test("Editing past a comment changes a function into a method and back", () => {
  const source = "package p\nfunc /* a\nb */ 𝒜() {}";
  const startIndex = source.indexOf("𝒜");
  const receiver = "(t T) ";
  const kinds = editHistory(
    source,
    [
      { startIndex, insert: receiver },
      { startIndex, deleteCount: receiver.length },
    ],
    (root) => root.descendantsOfType("top_level_decl")[0].firstNamedChild.type,
  );
  assert.deepEqual(kinds, ["function_decl", "method_decl", "function_decl"]);
});

test("Changing a suffix forces a new reading of preceding octal digits", () => {
  const source = "package p\nvar n = 077";
  const startIndex = source.length;
  const kinds = editHistory(
    source,
    [
      { startIndex, insert: "i" },
      { startIndex, deleteCount: 1, insert: "e", hasError: true },
      { startIndex: startIndex + 1, insert: "2" },
      { startIndex, deleteCount: 2 },
    ],
    (root) => root.descendantsOfType("digits")[0].parent.type,
  );
  assert.deepEqual(kinds, [
    "octal_lit",
    "decimal_lit",
    null,
    "decimal_float_lit",
    "octal_lit",
  ]);
});

test("Editing a bracket list revises its owner and restores the original reading", () => {
  for (const [input, insert, before, after] of [
    ["type A[P *C] int", ",", "array_type", "type_parameters"],
    ["type T[P (int | string,)] int", ",", "array_type", "type_parameters"],
    ["type T[P (chan C) | D] int", "+1", "type_parameters", "array_type"],
    ["type T[P] int", "[0]byte", "array_type", "type_parameters"],
    ["var x = f[T]", ",U", "index", "type_args"],
    ["var x = f[T]", ":U", "index", "slice"],
  ]) {
    const source = `package p\n${input}`;
    const startIndex = source.indexOf("]");
    const kinds = editHistory(
      source,
      [
        { startIndex, insert },
        {
          startIndex: startIndex + insert.length,
          deleteCount: 1,
          hasError: true,
        },
        { startIndex: startIndex + insert.length, insert: "]" },
        { startIndex, deleteCount: insert.length },
      ],
      (root) => root.descendantsOfType([before, after])[0].type,
    );
    assert.deepEqual(kinds, [before, after, null, after, before], source);
  }
});

test("Adding a conversion operand turns a channel direction into a receive operator", () => {
  const source = "package p; var v = f(<-chan<-(chan int))";
  const startIndex = source.lastIndexOf(")");
  const channels = editHistory(
    source,
    [
      { startIndex, insert: "(c)" },
      { startIndex, deleteCount: 3 },
    ],
    (root) => root.descendantsOfType("channel_type")[0].text,
  );
  assert.deepEqual(channels, [
    "<-chan<-(chan int)",
    "chan<-(chan int)",
    "<-chan<-(chan int)",
  ]);
});

test("Parenthesizing a channel switches a qualified type to a method expression", () => {
  const source = "package q; var _ = f(chan p.T)";
  const startIndex = source.indexOf("chan");
  const dot = source.indexOf(".");
  const kinds = editHistory(
    source,
    [
      { startIndex, insert: "(", hasError: true },
      { startIndex: dot + 1, insert: ")" },
      { startIndex: dot + 1, deleteCount: 1, hasError: true },
      { startIndex, deleteCount: 1 },
    ],
    (root) =>
      root.descendantsOfType(["qualified_ident", "method_expr"])[0].type,
  );
  assert.deepEqual(kinds, [
    "qualified_ident",
    null,
    "method_expr",
    null,
    "qualified_ident",
  ]);
});

test("Parentheses restore a named composite literal in an if header", () => {
  const source = "package p\nfunc f(){if (T{}) == x {}}";
  const startIndex = source.indexOf("(T");
  const values = editHistory(
    source,
    [
      { startIndex, deleteCount: 5, insert: "T{}", hasError: true },
      { startIndex, insert: "(", hasError: true },
      { startIndex: startIndex + 4, insert: ")" },
    ],
    (root) => root.descendantsOfType("composite_lit")[0].text,
  );
  assert.deepEqual(values, ["T{}", null, null, "T{}"]);
});

test("Moving a BOM away from the start and back preserves the package range", () => {
  const source = "\ufeffpackage 𖺠\nvar n = 1";
  const offsets = editHistory(
    source,
    [
      { startIndex: 0, insert: "//\n", hasError: true },
      { startIndex: 0, deleteCount: 3 },
      { startIndex: 0, deleteCount: 1 },
      { startIndex: 0, insert: "\ufeff" },
    ],
    (root) => root.descendantsOfType("package_clause")[0].startIndex,
  );
  assert.deepEqual(offsets, [1, null, 1, 0, 1]);
});

test("Restoring a raw string delimiter keeps multiline contents inside the literal", () => {
  const source = "package p\nvar s = `a\r\n/*b*/`";
  const startIndex = source.length - 1;
  const values = editHistory(
    source,
    [
      { startIndex, deleteCount: 1, hasError: true },
      { startIndex, insert: "`" },
    ],
    (root) => root.descendantsOfType("string_content")[0].text,
  );
  assert.deepEqual(values, ["a\r\n/*b*/", null, "a\r\n/*b*/"]);
});

test("Independent edits reach the same file in either order", () => {
  const source =
    "package p\nvar s = `🌈`\nfunc f(){ if f[T]() { return /**/ f() } }";
  const edits = [
    { remove: "🌈", insert: "a\n" },
    { remove: "[T]", insert: "[T,U]" },
    { remove: "/**/", insert: "/*\n*/" },
  ];
  const seed = 0x1b27;
  let state = seed;
  const pending = edits.slice();
  const shuffled = [];
  while (pending.length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    shuffled.push(...pending.splice(state % pending.length, 1));
  }
  function roundTrip(steps) {
    const forward = [];
    const reverse = [];
    let text = source;
    for (const { remove, insert } of steps) {
      const startIndex = text.indexOf(remove);
      assert.ok(startIndex >= 0, remove);
      assert.equal(startIndex, text.lastIndexOf(remove), remove);
      forward.push({ startIndex, insert, deleteCount: remove.length });
      reverse.unshift({
        startIndex,
        deleteCount: insert.length,
        insert: remove,
      });
      text = text.replace(remove, insert);
    }
    return editHistory(source, [...forward, ...reverse], (root) => root.text)[
      steps.length
    ];
  }
  assert.notDeepEqual(shuffled, edits);
  const expected =
    "package p\nvar s = `a\n`\nfunc f(){ if f[T,U]() { return /*\n*/ f() } }";
  assert.equal(roundTrip(edits), expected);
  assert.equal(roundTrip(shuffled), expected);
});

test("Joining a comparison and negation turns them into a channel send", () => {
  const source = "package p; func f(){x< -y}";
  const startIndex = source.indexOf(" -");
  const kinds = editHistory(
    source,
    [
      { startIndex, deleteCount: 1 },
      { startIndex, insert: " " },
    ],
    (root) => root.descendantsOfType(["expression_stmt", "send_stmt"])[0].type,
  );
  assert.deepEqual(kinds, ["expression_stmt", "send_stmt", "expression_stmt"]);
});

test("Removing the disambiguating comma from an alias requires repair", () => {
  const source = "package p; type X[P *C,] = P";
  const startIndex = source.indexOf(",");
  const names = editHistory(
    source,
    [
      { startIndex, deleteCount: 1, hasError: true },
      { startIndex, insert: "," },
    ],
    (root) => root.descendantsOfType("type_param_decl")[0].text,
  );
  assert.deepEqual(names, ["P *C", null, "P *C"]);
});

test("Repairing a split surrogate pair restores the entire identifier, comment or string leaf", () => {
  for (const [source, leaf, expected] of [
    ["package a𖺠", "identifier", "a𖺠"],
    ["package p\n//x🌈", "comment_text", "x🌈"],
    ["package p\n/*x🌈*/", "comment_text", "x🌈"],
    ["package p\n/*x🌈\n*/var n = 1", "comment_text", "x🌈\n"],
    ['package p;var s="x🌈"', "string_content", "x🌈"],
    ["package p;var s=`x🌈`", "string_content", "x🌈"],
  ]) {
    const startIndex = source.search(/[\udc00-\udfff]/);
    assert.ok(startIndex > 0, source);
    const values = editHistory(
      source,
      [
        { startIndex, deleteCount: 1, hasError: true },
        { startIndex, insert: source[startIndex] },
      ],
      (root) => root.descendantsOfType(leaf).map((node) => node.text),
    );
    assert.deepEqual(values, [[expected], null, [expected]], source);
  }
});
