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
