import assert from "node:assert/strict";
import Parser from "tree-sitter";
import language from "../../bindings/node/index.js";

export function createParser() {
  const parser = new Parser();
  parser.setLanguage(language);
  return parser;
}

function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}

function editTree(tree, source, startIndex, deleteCount, insert) {
  const oldEndIndex = startIndex + deleteCount;
  assert.ok(
    startIndex >= 0 && deleteCount >= 0 && oldEndIndex <= source.length,
  );
  const newEndIndex = startIndex + insert.length;
  const next = source.slice(0, startIndex) + insert + source.slice(oldEndIndex);
  tree.edit({
    startIndex,
    oldEndIndex,
    newEndIndex,
    startPosition: point(source, startIndex),
    oldEndPosition: point(source, oldEndIndex),
    newEndPosition: point(next, newEndIndex),
  });
  return next;
}

export function applyEdit(
  parser,
  { source, tree },
  { startIndex, deleteCount = 0, insert = "" },
) {
  const next = editTree(tree, source, startIndex, deleteCount, insert);
  return { source: next, tree: parser.parse(next, tree) };
}
