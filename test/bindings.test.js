import assert from "node:assert/strict";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-go";
import Parser from "tree-sitter";

test("Node.js parses a package and exposes module captures and source_file metadata", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  assert.equal(parser.getLanguage(), language);
  const source = "package sample //demo";
  const root = parser.parse(source).rootNode;
  assert.equal(root.type, "source_file");
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  assert.ok(
    language.nodeTypeInfo.some(
      (node) => node.named && node.type === "source_file",
    ),
  );
  const captures = new Parser.Query(
    language,
    language.HIGHLIGHTS_QUERY,
  ).captures(root);
  assert.deepEqual(
    captures.filter((c) => c.name === "module").map((c) => c.node.text),
    ["sample"],
  );
  assert.deepEqual(
    captures.filter((c) => c.name === "comment").map((c) => c.node.text),
    ["//", "demo"],
  );
});
