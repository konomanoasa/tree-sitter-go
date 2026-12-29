import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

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
