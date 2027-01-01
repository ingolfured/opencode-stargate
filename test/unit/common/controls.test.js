import test from "node:test"
import assert from "node:assert/strict"
import {
  command,
  editText,
  cursor,
  motion,
  pageStep,
  viewport,
  keyName,
  character,
  nextPane,
} from "../../../dist/common/controls.js"
import { hints } from "../../../dist/common/help.js"

test("printable text and terminal control sequences are distinct", () => {
  assert.equal(character({ sequence: "🪐" }), "🪐")
  for (const sequence of ["\x1b[A", "\r", "\t", "\x7f", "\x03", "", "ab"])
    assert.equal(character({ sequence }), "")
})
test("shift slash, literal question mark and Shift+Tab survive terminal encoding", () => {
  assert.equal(keyName({ name: "/", shift: true, sequence: "/" }), "?")
  assert.equal(keyName({ name: "?", sequence: "?" }), "?")
  assert.equal(keyName({ name: "tab", shift: true }), "backtab")
  assert.equal(keyName({ name: "escape" }), "escape")
  assert.equal(keyName({ name: "v", shift: true }), "V")
})
test("Ctrl+C and both find shortcuts normalize independently", () => {
  assert.equal(keyName({ ctrl: true, name: "C" }), "ctrl+c")
  assert.equal(keyName({ ctrl: true, name: "f" }), "ctrl+f")
  assert.equal(keyName({ ctrl: true, shift: true, name: "F" }), "ctrl+shift+f")
})
test("focus cycles in both directions including direct reader to prompt", () => {
  assert.equal(nextPane("tree"), "reader")
  assert.equal(nextPane("reader"), "prompt")
  assert.equal(nextPane("prompt"), "tree")
  for (const pane of ["tree", "reader", "prompt"]) assert.equal(nextPane(nextPane(pane), true), pane)
})
test("a single yank is immediate only in Visual mode", () => {
  assert.deepEqual(command("", "y", "reader", false), { pending: "y" })
  assert.deepEqual(command("y", "y", "reader", false), { action: "yy", count: 1 })
  assert.deepEqual(command("", "y", "reader", true), { action: "y", count: 1 })
  for (const pair of ["yy", "dd", "pp", "cw"]) {
    const prefix = command("", pair[0], "tree", false).pending
    assert.equal(prefix, pair[0])
    assert.equal(command(prefix, pair[1], "tree", false).action, pair)
  }
})
test("0 means line start unless it follows a count", () => {
  assert.deepEqual(command("", "0", "reader", false), { action: "0", count: 1 })
  assert.equal(command("1", "0", "reader", false).pending, "10")
  assert.deepEqual(command("10", "j", "reader", false), { action: "j", count: 10 })
  assert.deepEqual(command("10g", "g", "reader", false), { action: "gg", count: 10 })
  assert.equal(command("g", "0", "reader", false).action, "0")
})
test("help exposes the relevant escape path in every mode", () => {
  for (const state of ["tree", "reader", "markdown", "prompt", "file", "find", "grep", "visual", "command"]) {
    const items = hints(state)
    assert.ok(
      items.some(([key]) => /Esc|:q/.test(key)),
      state,
    )
    assert.equal(new Set(items.map(([key]) => key)).size, items.length)
  }
  assert.ok(hints("tree").some(([key]) => key === "C"))
  assert.ok(hints("prompt").some(([key]) => key === "Ctrl+G"))
})
const lines = ["A🪐Z", "hello, world!", "", ...Array.from({ length: 17 }, (_, i) => "line " + i)]
const p = (row, col = 0) => ({ row, col })
for (const [key, from, to, count = 1] of [
  ["gg", p(8), p(0)],
  ["gg", p(3), p(11), 12],
  ["G", p(2), p(19)],
  ["pageup", p(12), p(4)],
  ["pagedown", p(6), p(14)],
  ["ctrl+d", p(6), p(10)],
  ["ctrl+u", p(5), p(1)],
  ["j", p(18), p(19), 5],
  ["up", p(3), p(0), 5],
  ["down", p(1, 7), p(2)],
  ["$", p(0), p(0, 3)],
  ["0", p(1, 6), p(1)],
  ["l", p(0, 1), p(0, 3)],
  ["left", p(0, 3), p(0, 1)],
  ["w", p(1), p(1, 7), 2],
  ["b", p(3), p(1, 12)],
])
  test("reader " + count + key + " from " + JSON.stringify(from), () => {
    assert.deepEqual(motion(lines, from, key, count, 8), to)
  })
test("outdated cursor locations clamp to source and avoid half an emoji", () => {
  assert.deepEqual(cursor(lines, p(0, 2)), p(0, 1))
  assert.deepEqual(cursor(lines, p(-1, -2)), p(0))
  assert.deepEqual(cursor(lines, p(2, 30)), p(2))
  assert.equal(motion(lines, p(0), "e", 1, 8), undefined)
})
test("resizing always keeps the selected source line visible", () => {
  for (const height of [1, 2, 9, 15, 20, 40])
    for (let row = 0; row < 20; row++)
      for (const center of [true, false]) {
        const top = viewport(row, 15, height, 20, center)
        assert.ok(top >= 0 && top <= row && row < top + height)
        assert.ok(top <= Math.max(0, 20 - height))
      }
})

test("half-page jumps follow the visible height and always move at least one row", () => {
  assert.equal(pageStep("ctrl+d", 1), 1)
  assert.equal(pageStep("ctrl+u", 9), -4)
  assert.equal(pageStep("ctrl+d", 27), 13)
  assert.equal(pageStep("down", 9), 0)
})

test("review editors delegate suspended shortcuts without changing the host settings or repeating text", () => {
  const traits = { suspend: true, status: "host" }
  const edits = []
  const input = {
    traits,
    handleKeyPress(key) {
      if (key.name === "backspace" && this.traits.suspend) return false
      if (key.name === "delete" && !this.traits.suspend) throw Error("edit failed")
      if (key.name === "delete") return false
      edits.push(key.name)
      return true
    },
  }
  editText(input, { name: "a" })
  editText(input, { name: "backspace" })
  assert.deepEqual(edits, ["a", "backspace"])
  assert.equal(input.traits, traits)
  assert.throws(() => editText(input, { name: "delete" }), /edit failed/)
  assert.equal(input.traits, traits)
})
