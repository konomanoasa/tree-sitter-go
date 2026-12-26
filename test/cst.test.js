import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildParser, createTreeSitter } from "../scripts/tree-sitter.js";
import { createParser } from "./support/parser.js";

function parseCst(runner, library, input) {
  const result = runner.run(
    [
      "parse",
      "--lib-path",
      library,
      "--lang-name",
      "go",
      "--cst",
      "--encoding",
      "utf8",
    ],
    { input },
  );
  assert.ifError(result.error);
  return result;
}

function snapshot(root) {
  const lines = root.text.split("\n");
  function point({ row, column }) {
    return `${row}:${Buffer.byteLength(lines[row].slice(0, column))}`;
  }
  const rows = [];
  function visit(node, depth, field) {
    const type = node.isNamed ? node.type : JSON.stringify(node.type);
    const label = field ? `${field}: ${type}` : type;
    rows.push([
      point(node.startPosition),
      point(node.endPosition),
      depth,
      label,
    ]);
    node.children.forEach((child, i) => {
      visit(child, depth + 1, node.fieldNameForChild(i));
    });
  }
  visit(root, 0, null);
  return rows;
}

test("UTF-8 bytes and UTF-16 code units identify the same nodes and fields", () => {
  using runner = createTreeSitter();
  const library = buildParser(runner);
  const source = 'package 𖺠\nvar 変数="a🌈"\n';
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  const result = parseCst(runner, library, Buffer.from(source));
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split("\n");
  const indent = lines[0].indexOf("source_file");
  const utf8 = lines.map((line) => {
    const match = /^(\d+:\d+) +- (\d+:\d+) +((?:\w+: )?(?:\w+|".*"))/.exec(
      line,
    );
    assert.ok(match, line);
    const [, start, end, label] = match;
    return [start, end, (line.indexOf(label) - indent) / 2, label];
  });
  assert.deepEqual(utf8, snapshot(root));
  for (const bytes of [
    [0xff],
    [0xc0, 0x80],
    [0xed, 0xa0, 0x80],
    [0xf0, 0x9f],
  ]) {
    const invalid = Buffer.concat([
      Buffer.from("package p //"),
      Buffer.from(bytes),
    ]);
    const parsed = parseCst(runner, library, invalid);
    assert.equal(parsed.status, 1);
    assert.match(parsed.stdout, /ERROR/);
  }
});

test("A surrogate pair split across input buffers stays in a single source leaf", () => {
  const parser = createParser();
  for (const [source, type, text] of [
    ["//aaaa😀\npackage p", "comment_text", "aaaa😀"],
    ["/*aaaa😀b*/\npackage p", "comment_text", "aaaa😀b"],
    ["package p\nvar x = 1 /*a😀\nb*/ var y = 2", "comment_text", "a😀\nb"],
    ['package p\nvar x = "a😀b"', "string_content", "a😀b"],
    ["package p\nvar x = `a😀b`", "string_content", "a😀b"],
    ["package p\nvar x = '😀'", "rune_content", "😀"],
  ]) {
    const bufferSize = source.indexOf("😀") + 2;
    const root = parser.parse(source, null, { bufferSize }).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.descendantsOfType(type).map((node) => node.text),
      [text],
      source,
    );
  }
});

test("Identifiers keep supplementary letters and noninitial digits across input buffers", () => {
  const parser = createParser();
  for (const name of ["aaaaaa𝒜x", "𐌰𐌰𐌰𐌰", "return𝒜", "aaaaaa𝟙x"]) {
    const source = `package ${name}`;
    const root = parser.parse(source, null, { bufferSize: 8 }).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(
      root.descendantsOfType("identifier").map((node) => node.text),
      [name],
    );
  }
  for (const { source, bufferSize } of [
    { source: "package 𝟙𝒜", bufferSize: 8 },
    { source: "package １𝒜", bufferSize: 8 },
    { source: "package aaaaaa😀x", bufferSize: 8 },
    { source: "package𝒜", bufferSize: 9 },
    { source: "package p\nvar𝒜 = 1", bufferSize: 5 },
  ]) {
    assert.equal(
      parser.parse(source, null, { bufferSize }).rootNode.hasError,
      true,
      source,
    );
  }
});

test("BOM is allowed only at the start and invalid code units cannot hide in comments or literals", () => {
  const parser = createParser();
  for (const input of [
    "\ufeffpackage p",
    'package p;var s="\\x00\\uFEFF"',
    "package p //🌈",
  ]) {
    assert.equal(parser.parse(input).rootNode.hasError, false, input);
  }
  for (const invalid of ["\0", "\ufeff", "\ud800", "\udfff"]) {
    for (const context of [
      "@",
      "//@",
      "/*@*/",
      ';var x="@"',
      ";var x=`@`",
      ";var x='@'",
    ]) {
      const input = `package p${context.replace("@", invalid)}`;
      assert.equal(
        parser.parse(input).rootNode.hasError,
        true,
        JSON.stringify(input),
      );
    }
  }
});

test("Public metadata describes the children and required fields of declarations and statements", () => {
  const metadata = new Map();
  const path = new URL("../src/node-types.json", import.meta.url);
  for (const info of JSON.parse(readFileSync(path, "utf8"))) {
    if (info.named) metadata.set(info.type, info);
  }
  function verify(node) {
    const info = metadata.get(node.type);
    assert.ok(info, node.type);
    const fields = new Map();
    for (const name of Object.keys(info.fields ?? {}))
      fields.set(name, info.fields[name]);
    if (info.children) fields.set(null, info.children);
    const seen = new Set();
    node.children.forEach((child, index) => {
      if (child.isExtra) return;
      const name = node.fieldNameForChild(index) ?? null;
      if (!name && !child.isNamed) return;
      const group = fields.get(name);
      const key = `${node.type}.${name ?? "children"}`;
      assert.ok(group, key);
      assert.ok(
        group.types.some(
          (t) => t.type === child.type && t.named === child.isNamed,
        ),
        `${key} -> ${child.type}`,
      );
      assert.ok(group.multiple || !seen.has(name), key);
      seen.add(name);
      if (child.isNamed) verify(child);
    });
    for (const [name, group] of fields) {
      if (group.required) assert.ok(seen.has(name), `${node.type}.${name}`);
    }
  }
  const source = `package p
import x "m"
const (A = 1; B)
type Box[T (~int | ~string,)] struct { value T }
func (b Box[T]) F[U any](k func(T) U, vs ...T) (U) {
  if x := k(b.value); x != nil { return x }
  for i := range vs { vs[i] += 1 }
  select { case ch <- v: return k(v); default: go f() }
  return k(vs[0])
}`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  verify(root);
});

test("A field lookup by name returns only the first child with that field", () => {
  const fields = new Set();
  const path = new URL("../src/node-types.json", import.meta.url);
  for (const info of JSON.parse(readFileSync(path, "utf8"))) {
    for (const name of Object.keys(info.fields ?? {})) fields.add(name);
  }
  function verify(node) {
    for (const name of fields) {
      const index = node.children.findIndex(
        (_, i) => node.fieldNameForChild(i) === name,
      );
      assert.equal(
        node.childForFieldName(name)?.id ?? null,
        index < 0 ? null : node.children[index].id,
        `${node.type}.${name} at ${node.startIndex}`,
      );
    }
    for (const child of node.children) verify(child);
  }
  const source = `package p
const (A = iota; B)
type (C[P ~int] int; D[P, Q interface{}] int; E[P *[]int] int)
type F[P (int | string), Q any] int
type G[P ([]int) | 0 + 1] int
var c = make(<-chan<-((chan<-(chan int))))
func (b *Box[T]) M(int, ...string) {}
func N(a int, b ...int) {}
func f() {
  if v, ok := m[k]; a+b > c {}
  for i := 0; i < n && ok; *p-- {}
  for ; ; ch <- a + b {}
  for k, v := range a + b - c {}
  for range [...]int{1} {}
  switch v := a.b.(type) {}
  select { case v := <-ch: }
  go f(x)
  _ = chan int(nil)
}`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  verify(root);
});
