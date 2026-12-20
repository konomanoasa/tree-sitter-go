import assert from "node:assert/strict";
import go from "@konomanoasa/tree-sitter-go";
import Parser from "tree-sitter";

export function createParser() {
  const parser = new Parser();
  parser.setLanguage(go);
  return parser;
}

function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}

export function applyEdit(
  parser,
  { source, tree },
  { startIndex, deleteCount = 0, insert = "" },
) {
  const oldEndIndex = startIndex + deleteCount;
  const newEndIndex = startIndex + insert.length;
  assert.ok(
    startIndex >= 0 && deleteCount >= 0 && oldEndIndex <= source.length,
  );
  const next = source.slice(0, startIndex) + insert + source.slice(oldEndIndex);
  tree.edit({
    startIndex,
    oldEndIndex,
    newEndIndex,
    startPosition: point(source, startIndex),
    oldEndPosition: point(source, oldEndIndex),
    newEndPosition: point(next, newEndIndex),
  });
  return { source: next, tree: parser.parse(next, tree) };
}
