import test from "node:test"
import assert from "node:assert/strict"
import { join, resolve } from "node:path"
import {
  inside,
  label,
  clean,
  language,
  short,
  flatten,
  word,
  selection,
} from "../../../dist/common/files.js"
import { fuzzy, matches } from "../../../dist/common/search.js"
test("root matching requires a whole path segment", () => {
  const root = resolve("app")
  assert.equal(inside(root, join(root, "..assets", "a")), true)
  assert.equal(inside(root, root), true)
  assert.equal(inside(root, resolve("app-old/file")), false)
  assert.equal(inside(root, resolve(".")), false)
})
test("terminal escapes and bidi formatting cannot rewrite labels", () => {
  assert.equal(clean("\u001b[2J\nfoo\tbar\u202E"), "�[2J\nfoo\tbar�")
  assert.equal(label("a\nb\tc\rd"), "a b c�d")
  assert.equal(short("abc", 5), "abc")
  const s = short("project/src/main.ts", 12)
  assert.ok(s.endsWith(".ts") && s.includes("…") && s.length === 12)
})
test("unknown extensions never resolve inherited object properties", () => {
  assert.equal(language("a.constructor"), undefined)
  assert.equal(language("a.__proto__"), undefined)
  assert.equal(language("/dev/Dockerfile"), "dockerfile")
  assert.equal(language("app.TSX"), "typescriptreact")
})
test("source files and named configuration files use the host's grammar IDs", () => {
  for (const [file, name] of Object.entries({
    "a.jsx": "javascript",
    "foo.cts": "typescript",
    "test.cs": "csharp",
    "view.mdown": "markdown",
    "a.MDX": "markdown",
    Makefile: "make",
    "Dockerfile.dev": "dockerfile",
    ".env.test": "bash",
    "settings.jsonc": "json",
    ".vimrc": "vim",
    ".eslintrc": "json",
    ".editorconfig": "ini",
    "changes.patch": "diff",
    "main.tf": "hcl",
    README: undefined,
  })) {
    assert.equal(language(file), name, file)
  }
})
test("extensionless scripts use the shebang without treating ordinary text as code", () => {
  assert.equal(language("cmd", "#!/bin/sh"), "bash")
  assert.equal(language("cmd", "#!/usr/bin/env python3.11"), "python")
  assert.equal(language("cmd", "#!/usr/bin/node"), "javascript")
  assert.equal(language("cmd", "#!/usr/bin/env ruby"), "ruby")
  assert.equal(language("cmd", "#! /bin/unknown"), undefined)
  assert.equal(language("cmd", "Please install python3"), undefined)
})
test("collapsed parents hide descendants even when descendants remain expanded", () => {
  const folders = new Map([
    ["root", [{ folder: true, path: "dir" }]],
    ["dir", [{ folder: true, path: "dir/sub" }]],
    ["dir/sub", [{ folder: false, path: "leaf" }]],
  ])
  assert.deepEqual(
    flatten("root", folders, new Set(["dir/sub"])).map((e) => e.path),
    ["dir"],
  )
  assert.deepEqual(
    flatten("root", folders, new Set(["dir", "dir/sub"])).map((e) => e.depth),
    [0, 1, 2],
  )
})
test("line and character yanks preserve original endings, empty lines and reverse anchors", () => {
  const src = { lines: ["\tstart", "", "🪐 end"], endings: ["\r\n", "\n", ""] }
  const left = { row: 0, col: 1 },
    right = { row: 2, col: 0 }
  assert.equal(selection(src, right, { ...left, whole: false }), "start\r\n\n🪐")
  assert.equal(selection(src, left, { ...right, whole: false }), "start\r\n\n🪐")
  assert.equal(selection(src, left, { ...right, whole: true }), "\tstart\r\n\n🪐 end")
  assert.equal(selection(src, { row: 1, col: 0 }), "\n")
})
test("word navigation handles punctuation, blank lines and boundaries", () => {
  const lines = ["α_1!", "", "  β"]
  assert.deepEqual(word(lines, { row: 0, col: 0 }, 1), { row: 0, col: 3 })
  assert.deepEqual(word(lines, { row: 2, col: 2 }, -1), { row: 0, col: 3 })
  assert.deepEqual(word(lines, { row: 0, col: 0 }, -1), { row: 0, col: 0 })
})
test("fuzzy scoring rewards filename boundaries and preserves order", () => {
  assert.ok(fuzzy("log", "a/log.ts") > fuzzy("log", "a/long.ts"))
  assert.equal(fuzzy("Log", "app/main.ts"), -Infinity)
  assert.equal(fuzzy("FOO", "foo"), fuzzy("foo", "foo"))
})
test("find uses literal smart case and caps matches even in one line", () => {
  assert.deepEqual(matches(["Ab aB ab"], "Ab"), [{ row: 0, col: 0 }])
  assert.deepEqual(matches(["Ab aB ab"], "ab", 2), [
    { row: 0, col: 0 },
    { row: 0, col: 3 },
  ])
  assert.deepEqual(matches([".*.*"], ".*"), [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
  ])
  assert.deepEqual(matches(["foo"], ""), [])
})
