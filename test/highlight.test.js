import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import go from "@konomanoasa/tree-sitter-go";
import Parser from "tree-sitter";
import { createTreeSitter, root } from "../scripts/tree-sitter.js";
import { applyEdit, createParser } from "./support/parser.js";

const query = new Parser.Query(go, go.HIGHLIGHTS_QUERY);
function finalCaptures(node) {
  const result = new Map();
  for (const capture of query.captures(node)) {
    assert.equal(capture.node.childCount, 0);
    assert.equal(capture.node.isMissing, false);
    assert.ok(capture.node.startIndex < capture.node.endIndex);
    result.set(capture.node.startIndex, [capture.node.text, capture.name]);
  }
  return [...result.values()];
}

test("Only written separators and individual comment leaves are captured", () => {
  const node = createParser().parse("package p; /*x\ny*/").rootNode;
  assert.deepEqual(finalCaptures(node), [
    ["package", "keyword.import"],
    ["p", "module"],
    [";", "punctuation.delimiter"],
    ["/*", "comment"],
    ["x\ny", "comment"],
    ["*/", "comment"],
  ]);
});

test("The final capture depends on the written role of each name and delimiter", () => {
  const source = `package p
import lib "x"
const N = 0x1_fp2i
type S[T ~int] struct { X lib.V }
func (s S[T]) M(a ...T) {
Loop: for { if s.X == 'x' { break Loop }; go F(a...); return }
}
func F[T any](v T) { defer f("\\x41") }`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const groups = {};
  const captures = finalCaptures(root);
  for (const [text, name] of captures) {
    groups[name] ??= [];
    groups[name].push(text);
  }
  assert.deepEqual(groups, {
    "keyword.import": ["package", "import"],
    module: ["p", "lib", "lib"],
    "punctuation.delimiter": [
      '"',
      '"',
      ".",
      ":",
      ".",
      "'",
      "'",
      ";",
      ";",
      '"',
      '"',
    ],
    string: ["x"],
    keyword: ["const", "break", "defer"],
    constant: ["N"],
    operator: ["=", "~", "...", "==", "..."],
    number: ["0x", "1", "_", "f", "p", "2", "i"],
    "keyword.type": ["type", "struct"],
    "type.definition": ["S", "T", "T"],
    type: ["int", "V", "S", "T", "T", "any", "T"],
    "punctuation.bracket": [..."[]{}([])(){{{}()}}[](){()}"],
    "variable.member": ["X", "X"],
    "keyword.function": ["func", "func"],
    "variable.parameter": ["s", "a", "v"],
    "function.method": ["M"],
    label: ["Loop", "Loop"],
    "keyword.repeat": ["for"],
    "keyword.conditional": ["if"],
    variable: ["s", "a"],
    character: ["x"],
    "keyword.coroutine": ["go"],
    "function.call": ["F", "f"],
    "keyword.return": ["return"],
    function: ["F"],
    "string.escape": ["\\x", "41"],
  });
  assert.equal(
    captures.map(([text]) => text).join(""),
    source.replace(/[ \n]/g, ""),
  );
});

test("Only real floats color their mantissa and exponent as floating-point leaves", () => {
  const source = "package p; var x = 1_2.5e-3, 0x1.fp+2, 1.5i";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  const values = root.descendantsOfType("expression_list")[0];
  assert.ok(values);
  assert.deepEqual(finalCaptures(values), [
    ["1", "number.float"],
    ["_", "number.float"],
    ["2", "number.float"],
    [".", "number.float"],
    ["5", "number.float"],
    ["e", "number.float"],
    ["-", "number.float"],
    ["3", "number.float"],
    [",", "punctuation.delimiter"],
    ["0x", "number.float"],
    ["1", "number.float"],
    [".", "number.float"],
    ["f", "number.float"],
    ["p", "number.float"],
    ["+", "number.float"],
    ["2", "number.float"],
    [",", "punctuation.delimiter"],
    ["1", "number"],
    [".", "number"],
    ["5", "number"],
    ["i", "number"],
  ]);
});

test("Alias definitions and direct method calls keep their syntactic roles", () => {
  const source =
    "package p; type A = T; var m = struct{}.F, struct{}.F(a), p.F(a)";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    finalCaptures(root).filter(([text]) => ["A", "T", "F"].includes(text)),
    [
      ["A", "type.definition"],
      ["T", "type"],
      ["F", "function.method"],
      ["F", "function.method.call"],
      ["F", "variable.member"],
    ],
  );
});

test("A name is captured as a call only when the syntax excludes a conversion", () => {
  const source = `package p
func f() {
  F(); F(/* a */ /* b */); F(a, b); F(a...); F([]int); F(a); F(a,)
  p.F(); p.F(a, b); p.F(a); p.q.F(a); (p).F(a)
  go F(a); defer p.F(a)
}`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    finalCaptures(root).flatMap(([text, name]) => (text === "F" ? [name] : [])),
    [
      "function.call",
      "function.call",
      "function.call",
      "function.call",
      "function.call",
      "variable",
      "variable",
      "function.method.call",
      "function.method.call",
      "variable.member",
      "function.method.call",
      "function.method.call",
      "function.call",
      "function.method.call",
    ],
  );
});

test("A dot inside a channel type qualifies a type name, while a dot after it selects a method", () => {
  const root = createParser().parse(
    "package q; var a,b = make(chan p.T), (chan p).T",
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    finalCaptures(root).filter(([text]) => text === "p" || text === "T"),
    [
      ["p", "module"],
      ["T", "type"],
      ["p", "type"],
      ["T", "function.method"],
    ],
  );
});

test("Type declarations do not determine the captures or structure of ambiguous expressions", () => {
  const parser = createParser();
  const expressions = [];
  for (const decl of ["type T int", "var T func(int) int"]) {
    const root = parser.parse(
      `package p; ${decl}; var a,b = T(x),f[T]`,
    ).rootNode;
    assert.equal(root.hasError, false, decl);
    const expr = root.descendantsOfType("expression_list")[0];
    assert.ok(expr, decl);
    expressions.push(expr.toString());
    assert.deepEqual(
      finalCaptures(expr),
      [
        ["T", "variable"],
        ["(", "punctuation.bracket"],
        ["x", "variable"],
        [")", "punctuation.bracket"],
        [",", "punctuation.delimiter"],
        ["f", "variable"],
        ["[", "punctuation.bracket"],
        ["T", "variable"],
        ["]", "punctuation.bracket"],
      ],
      decl,
    );
  }
  assert.equal(expressions[0], expressions[1]);
});

test("An unfinished string has no capture for a missing quote and recovers after repair", () => {
  const parser = createParser();
  const source = 'package p; var x = "ab"';
  const tree = parser.parse(source);
  const original = finalCaptures(tree.rootNode);
  const startIndex = source.length - 1;
  const broken = applyEdit(
    parser,
    { source, tree },
    { startIndex, deleteCount: 1 },
  );
  assert.equal(broken.tree.rootNode.hasError, true);
  assert.deepEqual(finalCaptures(broken.tree.rootNode), original.slice(0, -1));
  const fixed = applyEdit(parser, broken, { startIndex, insert: '"' });
  assert.equal(fixed.tree.rootNode.hasError, false);
  assert.deepEqual(finalCaptures(fixed.tree.rootNode), original);
});

test("A newline changes statement ownership without changing comment or call captures", () => {
  const parser = createParser();
  const source = "package p;func f(){return /**/ f()}";
  const startIndex = source.indexOf("*/");
  const tree = parser.parse(source);
  const before = finalCaptures(tree.rootNode);
  const split = applyEdit(
    parser,
    { source, tree },
    { startIndex, insert: "\n" },
  );
  assert.deepEqual(finalCaptures(split.tree.rootNode).slice(-8), [
    ["return", "keyword.return"],
    ["/*", "comment"],
    ["\n", "comment"],
    ["*/", "comment"],
    ["f", "function.call"],
    ["(", "punctuation.bracket"],
    [")", "punctuation.bracket"],
    ["}", "punctuation.bracket"],
  ]);
  const restored = applyEdit(parser, split, { startIndex, deleteCount: 1 });
  assert.deepEqual(finalCaptures(restored.tree.rootNode), before);
});

test("The CLI accepts every highlight capture in the Go query", () => {
  using runner = createTreeSitter();
  const config = JSON.parse(
    readFileSync(join(root, ".tsqueryrc.json"), "utf8"),
  );
  const captures = join(runner.directory, "captures.txt");
  writeFileSync(
    captures,
    `${Object.keys(config.valid_captures.highlights).join("\n")}\n`,
  );
  const source = join(runner.directory, "sample.go");
  writeFileSync(source, "package p\n");
  const result = runner.run([
    "highlight",
    "--check",
    "--captures-path",
    captures,
    "--scope",
    "source.go",
    "--config-path",
    runner.configPath,
    "--quiet",
    source,
  ]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
