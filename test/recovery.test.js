import assert from "node:assert/strict";
import { test } from "node:test";
import { buildParser, createTreeSitter } from "../scripts/tree-sitter.js";
import { snapshot } from "./support/cst.js";
import { applyEdit, createParser } from "./support/parser.js";

const before = {
  text: "func Before() int { return 0 }",
  kind: "function_decl",
};
const after = { text: "func After() int { return 1 }", kind: "function_decl" };
const last = { text: "func Last() int { return 2 }", kind: "function_decl" };
const commented = {
  text: "func /* next */ After() int { return 1 }",
  kind: "function_decl",
};
const method = { text: "func (t T) After() {}", kind: "method_decl" };
const variable = { text: "var After = 1", kind: "var_decl" };
const prefix = `package p\n\n${before.text}\n\n`;
const all = [before, after, last];

const cases = [
  {
    name: "A missing function close preserves the following functions",
    declaration: "func F() { run() }",
    remove: "}",
    kept: all,
  },
  {
    name: "A missing call close preserves the surrounding functions",
    declaration: "func F() { run() }",
    remove: ") }",
    insert: " }",
    kept: all,
  },
  {
    name: "A missing if block opener preserves the surrounding declarations",
    declaration: "func F() {\n  if ok {\n    run()\n  }\n}",
    remove: "ok {",
    insert: "ok ",
    kept: all,
  },
  {
    name: "A missing function name before a method preserves the last function",
    declaration: "func F() { run() }",
    next: method,
    remove: "F",
    kept: [before, last],
  },
  {
    name: "A missing call close on its own line preserves the next method",
    declaration: "func F() {\n  g(a, b)\n}",
    next: method,
    remove: "b)",
    insert: "b",
    kept: [before, method, last],
  },
  {
    name: "A missing receiver close preserves the next method",
    declaration: "func (t *T) F(xs ...int) error { return t.run(xs...) }",
    next: method,
    remove: "T) F",
    insert: "T F",
    kept: [before, method, last],
  },
  {
    name: "A broken type parameter list stays between the surrounding functions",
    declaration: "func F[T any](x T) T { return x }",
    remove: "]",
    kept: all,
  },
  {
    name: "An empty initializer preserves a function separated from its name by comments",
    declaration: "var x = 1",
    next: commented,
    remove: "1",
    kept: [before, commented, last],
  },
  {
    name: "A missing variable name before another variable preserves the last function",
    declaration: "var x = 1",
    next: variable,
    remove: "x = 1",
    kept: [before, last],
  },
  {
    name: "A space inside a hexadecimal number preserves the following functions",
    declaration: "var x = 0x12",
    remove: "x1",
    insert: "x 1",
    kept: all,
  },
  {
    name: "Inserting a name after a function literal's comment preserves the following functions",
    declaration: "var f = func /* a\nb */ () {}",
    remove: "()",
    insert: "𝒜()",
    kept: all,
  },
  {
    name: "An empty index before a call preserves the last function",
    declaration: "var x = F[T](3)",
    next: variable,
    remove: "T",
    kept: [before, last],
  },
  {
    name: "An unclosed composite literal preserves the following functions",
    declaration: "var x = []int{1, 2}",
    remove: "}",
    kept: all,
  },
  {
    name: "An unclosed declaration group preserves the following functions",
    declaration: "const (\n A = 1\n B = 2\n)",
    remove: ")",
    kept: all,
  },
  {
    name: "An unclosed struct preserves the following functions",
    declaration: "type S struct {\n  Value int\n}",
    remove: "}",
    kept: all,
  },
  {
    name: "An invalid escape before the closing quote preserves later declarations",
    declaration: 'var x = "abc"',
    remove: "b",
    insert: "\\q",
    kept: all,
  },
  {
    name: "A newline after an unfinished interpreted string preserves the following functions",
    declaration: 'var x = "abc"',
    remove: 'c"',
    insert: "c",
    kept: all,
  },
  {
    name: "An open raw string preserves the preceding function until repair",
    declaration: "var x = `abc`",
    remove: "c`",
    insert: "c",
    kept: [before],
  },
  {
    name: "An open block comment preserves the preceding function until repair",
    declaration: "var x = 1 /* ok */",
    remove: "*/",
    kept: [before],
  },
  {
    name: "A later comment terminator allows the last function to survive",
    declaration: "var x = 1 /* ok */",
    next: commented,
    remove: "*/",
    kept: [before, last],
  },
  {
    name: "An unclosed block followed by a method preserves the last function",
    declaration: "func F() { run() }",
    next: method,
    remove: "}",
    kept: [before, last],
  },
  {
    name: "An unclosed block followed by a variable preserves the last function",
    declaration: "func F() { run() }",
    next: variable,
    remove: "}",
    kept: [before, last],
  },
  {
    name: "A missing func keyword preserves the surrounding functions",
    declaration: "func F(x int, y string) (int,error) { return x, nil }",
    remove: "func",
    kept: all,
  },
];

function fixture({ declaration, next = after, remove, insert = "" }) {
  const index = declaration.indexOf(remove);
  assert.ok(
    index >= 0 && index === declaration.lastIndexOf(remove),
    declaration,
  );
  const suffix = `\n\n${next.text}\n\n${last.text}\n`;
  return {
    source: prefix + declaration + suffix,
    damaged: prefix + declaration.replace(remove, insert) + suffix,
    edit: {
      startIndex: prefix.length + index,
      deleteCount: remove.length,
      insert,
    },
    repair: {
      startIndex: prefix.length + index,
      deleteCount: insert.length,
      insert: remove,
    },
  };
}

function assertRetained(result, damaged, kept, stage) {
  assert.ifError(result.error);
  assert.equal(result.signal, null, stage);
  assert.equal(result.status, 1, result.stderr || stage);
  const tree = result.stdout.trim().split(/\r?\nstdin\b/)[0];
  assert.match(tree, /^\(source_file /, stage);
  const children = tree.split(/\r?\n {2}(?=\()/);
  for (const { text, kind } of kept) {
    const row = damaged.slice(0, damaged.indexOf(text)).split("\n").length - 1;
    const range = `[${row}, 0] - [${row}, ${Buffer.byteLength(text)}]`;
    const decl = children.find((child) =>
      child.startsWith(`(top_level_decl ${range}`),
    );
    assert.ok(decl, `${stage}: ${text}`);
    assert.ok(decl.includes(`(${kind} ${range}`), stage);
    assert.doesNotMatch(decl, /\((?:ERROR|MISSING)\b/, stage);
  }
}

test("The CLI retains surrounding declarations in fresh and incremental parses", async (t) => {
  using runner = createTreeSitter();
  const library = buildParser(runner);
  const args = ["parse", "--lib-path", library, "--lang-name", "go"];
  for (const entry of cases) {
    await t.test(entry.name, () => {
      const { source, damaged, edit } = fixture(entry);
      const byte = Buffer.byteLength(source.slice(0, edit.startIndex));
      const deleteBytes = Buffer.byteLength(entry.remove);
      const change = `${byte} ${deleteBytes} ${edit.insert}`;
      const fresh = runner.run(args, { input: damaged });
      assertRetained(fresh, damaged, entry.kept, "fresh");
      const incremental = runner.run([...args, "--edits", change], {
        input: source,
      });
      assertRetained(incremental, damaged, entry.kept, "incremental");
    });
  }
});

test("Repeated fresh parses agree during damage and repair restores the original tree", () => {
  for (const entry of cases) {
    const parser = createParser();
    const { source, damaged, edit, repair } = fixture(entry);
    const tree = parser.parse(source);
    assert.equal(tree.rootNode.hasError, false, source);
    const expected = snapshot(tree.rootNode);
    const current = applyEdit(parser, { source, tree }, edit);
    assert.equal(current.source, damaged);
    const fresh = parser.parse(damaged).rootNode;
    assert.deepEqual(
      snapshot(parser.parse(damaged).rootNode),
      snapshot(fresh),
      damaged,
    );

    const repaired = applyEdit(parser, current, repair);
    assert.equal(repaired.source, source);
    assert.deepEqual(snapshot(repaired.tree.rootNode), expected, source);
  }
});
