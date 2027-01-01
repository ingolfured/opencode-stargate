import assert from "node:assert/strict"
import test from "node:test"
import { checkModules } from "../../../scripts/modules.mjs"

test("the host can compose both views while Explorer and Review stay independent", () => {
  const files = new Map([
    ["tui.js", 'import "./explorer/view.js"; import "./review/view.js"'],
    ["explorer/view.js", 'import { files } from "../common/files.js"'],
    ["review/view.js", 'import type { Repo } from "../git/repo.js"'],
    ["git/repo.js", ""],
    ["common/files.js", ""],
  ])
  checkModules(files)
  for (const statement of [
    'import type { Props } from "../review/view.js"',
    'export * from "./nested/../../review/view.js"',
    'const view = import("../review/view.js")',
    'type View = import("../review/view.js").View',
    'export type { View } from "../review/view.js"',
    'import view = require("../review/view.js")',
    'const view = require("../review/view.js")',
    "const view = import(`../review/view.js`)",
  ]) {
    files.set("explorer/view.js", statement)
    assert.throws(() => checkModules(files), /Forbidden dependency: explorer\/view.js -> review\/view.js/)
  }
})

test("shared modules reject reverse dependencies and cycles within a module", () => {
  const files = new Map([
    ["common/a.js", 'import "./b.js"'],
    ["common/b.js", 'import "../git/repo.js"'],
    ["git/repo.js", ""],
  ])
  assert.throws(() => checkModules(files), /Forbidden dependency/)
  files.set("common/b.js", 'import "./a.js"')
  assert.throws(() => checkModules(files), /Circular import/)
})

test("the module check parses TS assertions and TSX without treating example text as imports", () => {
  const files = new Map([
    ["common/id.js", "const id = <number>value"],
    [
      "explorer/view.js",
      `// import "./fake.js"
      const example = 'import "../review/view.js"'
      const view = <box>{example}</box>`,
    ],
  ])
  const jsx = new Set(["explorer/view.js"])
  checkModules(files, jsx)
  files.set("explorer/view.js", 'const view = <box>{import("./missing.js")}</box>')
  assert.throws(() => checkModules(files, jsx), /Unknown import: explorer\/view.js -> explorer\/missing.js/)
})
