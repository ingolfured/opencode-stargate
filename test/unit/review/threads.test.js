import test from "node:test"
import assert from "node:assert/strict"
import { activeFixes, emptyBook, inView, noteFiles, threads } from "../../../dist/review/feedback.js"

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
