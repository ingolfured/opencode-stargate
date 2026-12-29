import test from "node:test"
import assert from "node:assert/strict"
import { pullChoices } from "../../dist/github.js"
import { fitHints } from "../../dist/help.js"
import { retainHit } from "../../dist/search.js"
import { activeFixes, emptyBook, inView, noteFiles, threads } from "../../dist/review-feedback.js"

test("partial numbers keep a visible match first and offer a distinct direct lookup", () => {
  const rows = ["#73  Cap  @mary", "#171  Fix  @jo"]
  assert.deepEqual(pullChoices("7", rows), [...rows, "#7  Open by number"])
  assert.deepEqual(pullChoices("#7", rows), ["#7  Open by number", rows[0]])
  assert.deepEqual(pullChoices("73", rows), [rows[0]])
  assert.equal(pullChoices("7", [...rows, "#7  Original"])[0], "#7  Original")
  assert.deepEqual(pullChoices("  MARY  ", rows), [rows[0]])
  const url = "https://github.com/acme/relay/pull/7"
  assert.deepEqual(pullChoices(url, rows, "acme/relay"), ["#7  Open from URL"])
  assert.deepEqual(pullChoices(url, rows, "other/repo"), [])
})

test("keep a chosen path when rankings change, even beyond the 500th position", () => {
  const picked = { path: "docs/first.md" }
  const items = Array.from({ length: 500 }, (_, n) => ({ path: "doc-" + n }))
  const page = { status: "Searching…", items }
  assert.equal(retainHit(page, items[397]).index, 397)
  const stable = retainHit(page, picked)
  assert.equal(stable.page.items.length, 500)
  assert.equal(stable.page.items[stable.index], picked)
  assert.equal(stable.page.status, page.status)
  assert.notEqual(items[499], picked)
})

test("narrow shortcut rows preserve whole actions, including Trash and Undo", () => {
  const actions = ["Tab Ask", "Del Trash", "u Undo", "Esc Clear", "yy Copy"]
  assert.deepEqual(fitHints(actions, 37), actions.slice(0, 3))
  for (let width = 0; width < 90; width++) {
    assert.ok(fitHints(actions, width).join("   ").length <= width)
  }
})

test("only analysis attached to a local thread remains visible in local verification", () => {
  const book = emptyBook("pr")
  const fixes = { scope: "since", files: [], fixes: { slug: "acme/relay", number: 42 } }
  const first = { id: "1", file: "x", sent: "a", scope: "github", status: "addressed" }
  const next = { ...first, id: "2", sent: "b", status: "sent", followup: "1", analysis: true }
  const separate = { ...first, id: "3", sent: "b", analysis: true }
  book.notes.push(first, next, separate)
  const h = threads(book)
  assert.deepEqual(
    book.notes.filter((n) => inView(n, fixes, h)),
    [first, next],
  )
  assert.deepEqual(noteFiles(fixes, book).get("x"), [next])
  assert.equal(activeFixes(book), true)
  first.status = next.status = "resolved"
  assert.equal(activeFixes(book), false)
  book.run = { id: "b" }
  assert.equal(activeFixes(book), true)
  book.run.outcome = "succeeded"
  book.notes.push({ scope: "since", status: "draft", id: "4" })
  assert.equal(activeFixes(book), true)
})
