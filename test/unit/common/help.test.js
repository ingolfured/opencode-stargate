import test from "node:test"
import assert from "node:assert/strict"
import { fitHints } from "../../../dist/common/help.js"
test("narrow shortcut rows preserve whole actions, including Trash and Undo", () => {
  const actions = ["Tab Ask", "Del Trash", "u Undo", "Esc Clear", "yy Copy"]
  assert.deepEqual(fitHints(actions, 37), actions.slice(0, 3))
  for (let width = 0; width < 90; width++) {
    assert.ok(fitHints(actions, width).join("   ").length <= width)
  }
})
