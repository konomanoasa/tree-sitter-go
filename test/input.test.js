import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParser, createTreeSitter } from "../scripts/tree-sitter.js";
import { createParser } from "./support/parser.js";

function parseUtf8(runner, library, input) {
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

function byteRanges(root) {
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
  const result = parseUtf8(runner, library, Buffer.from(source));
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
  assert.deepEqual(utf8, byteRanges(root));
});

test("Undecodable UTF-8 bytes are errors while an encoded U+FFFD is text in comments and literals", () => {
  using runner = createTreeSitter();
  const library = buildParser(runner);
  for (const { before, after, replacement } of [
    { before: "", after: "", replacement: 1 },
    { before: "//", after: "", replacement: 0 },
    { before: "/*", after: "*/", replacement: 0 },
    { before: ';var x="', after: '"', replacement: 0 },
    { before: ";var x=`", after: "`", replacement: 0 },
    { before: ";var x='", after: "'", replacement: 0 },
  ]) {
    for (const { bytes, status } of [
      { bytes: [0xff], status: 1 },
      { bytes: [0xc0, 0x80], status: 1 },
      { bytes: [0xed, 0xa0, 0x80], status: 1 },
      { bytes: [0xf0, 0x9f], status: 1 },
      { bytes: [0xef, 0xbf, 0xbd], status: replacement },
    ]) {
      const source = Buffer.concat([
        Buffer.from(`package p${before}`),
        Buffer.from(bytes),
        Buffer.from(after),
      ]);
      const result = parseUtf8(runner, library, source);
      const label = source.toString("latin1");
      assert.equal(result.status, status, result.stderr || label);
      assert.equal(result.stdout.includes("ERROR"), status === 1, label);
    }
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
    'package p;var s="\ufffd" //🌈\ufffd',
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
