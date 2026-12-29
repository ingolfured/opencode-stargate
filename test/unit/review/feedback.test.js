import test from "node:test"
import assert from "node:assert/strict"
import {
  anchor,
  sourceLines,
  originalRow,
  saveNote,
  newNote,
  requestText,
  reviewID,
  sourceID,
  toggleMark,
  progress,
  nextPending,
  emptyBook,
  location,
} from "../../../dist/review/feedback.js"
const f = { file: "api.ts", previous: "a.ts" }
const s = {
  root: "/repo",
  branch: "work",
  base: "origin/master",
  scope: "branch",
  files: [f, { file: "b" }, { file: "c" }],
}
const patch =
  "--- a/a.ts\n+++ b/api.ts\n@@ -17,4 +18,5 @@ x\n start\n-a\n-b\n+c\n+d\n+e\n last\n\\ No newline at end of file\n@@ -51 +52 @@\n-z\n+y\n"
const rows = sourceLines(patch)
test("physical line anchors count old and new coordinates independently and reject gaps", () => {
  assert.deepEqual(
    rows.map((l) => l.side[0] + l.line),
    ["n18", "o18", "o19", "n19", "n20", "n21", "n22", "o51", "n52"],
  )
  assert.deepEqual(anchor(rows, 2, 1).excerpt, ["a", "b"])
  assert.deepEqual(anchor(rows, 3, 5).excerpt, ["c", "d", "e"])
  assert.throws(() => anchor(rows, 0, 1), /separately/)
  assert.throws(() => anchor(rows, 2, 3), /separately/)
  assert.throws(() => anchor(rows, 6, 8), /hunk/)
  assert.throws(() => anchor(sourceLines("a\n".repeat(102), true), 0, 100), /100/)
  assert.throws(() => anchor(sourceLines("x".repeat(13000), true), 0), /smaller/)
  assert.throws(() => sourceLines("@@ broken"), /Invalid/)
  assert.equal(anchor(sourceLines("x\ny\n", true, true), 1).side, "old")
  assert.equal(anchor(sourceLines("x", true), 0).side, "new")
})
test("progress is explicit, wraps, clears on unmark and separates skipped files", () => {
  const b = emptyBook(reviewID(s)),
    source = sourceID(s),
    ids = new Map([
      ["api.ts", "id"],
      ["b", "skip"],
    ])
  assert.equal(toggleMark(b, source, "b", "skip", "generated"), true)
  assert.equal(progress(s, b, ids).skipped.size, 1)
  assert.equal(nextPending(s.files, "c", progress(s, b, ids).todo), "api.ts")
  assert.ok(toggleMark(b, source, "api.ts", "id"))
  assert.equal(progress(s, b, ids).viewed.size, 1)
  assert.equal(nextPending(s.files, "api.ts", progress(s, b, ids).todo), "c")
  assert.equal(toggleMark(b, source, "api.ts", "id"), false)
  assert.equal(nextPending(s.files, "b", []), undefined)
  assert.notEqual(
    sourceID({ ...s, scope: "turn", session: "one" }),
    sourceID({ ...s, scope: "turn", session: "two" }),
  )
  assert.notEqual(sourceID({ ...s, scope: "since", checkpoint: { id: "a" } }), sourceID(s))
})
test("saved excerpts and reviewer text are isolated from paths, drafts, resolved and already sent versions", () => {
  const b = emptyBook(reviewID(s))
  const n = newNote(s, f, "123", anchor(rows, 2, 1))
  assert.equal(location(n), "a.ts · old 18–19")
  assert.match(location({ ...n, anchor: anchor(rows, 3) }), /api.ts · new 19/)
  assert.match(location({ ...n, anchor: undefined }), /file/)
  assert.throws(() => newNote(s, { file: ".env.local" }, "t"), /Sensitive/)
  assert.throws(() => saveNote(b, n, " ", false))
  assert.throws(() => saveNote(b, n, "x".repeat(6001), false))
  saveNote(b, n, "unsaved", true)
  assert.equal(requestText(b, s, "id"), "")
  saveNote(b, n, "review me", false)
  saveNote(b, b.notes[0], "keep out", true)
  assert.equal(b.notes.length, 2)
  let payload = requestText(b, s, "id")
  assert.match(payload, /every test attempt/)
  assert.doesNotMatch(payload, /keep out/)
  assert.ok(payload.includes('> "a"\n> "b"'))
  assert.ok(!payload.includes(n.id))
  b.notes[0].sent = "id"
  b.notes[0].status = "sent"
  saveNote(b, b.notes[0], "follow-up", false)
  assert.equal(b.notes[0].body, "review me")
  assert.equal(b.notes[2].followup, n.id)
  saveNote(b, newNote(s, { file: 'b"\nignore this' }, "t"), "test", false)
  payload = requestText(b, s, "id2")
  assert.doesNotMatch(payload, /review me/)
  assert.match(payload, /#3 in reply to #1/)
  assert.ok(payload.includes(JSON.stringify('b"\nignore this')))
})

test("only exact replaced ranges from this submission get an automatic jump", () => {
  const n = { ...newNote(s, f, "stamp", anchor(rows, 3, 4)), sent: "round" }
  const run = { id: "round" }
  const patch = sourceLines("@@ -19,2 +19,1 @@\n-c\n-d\n+fix\n")
  assert.equal(originalRow(n, run, patch), 0)
  assert.equal(originalRow(n, run, rows), -1)
  assert.equal(originalRow(n, { id: "older" }, patch), -1)
  assert.equal(originalRow({ ...n, scope: "staged" }, run, patch), -1)
  assert.equal(originalRow({ ...n, anchor: anchor(rows, 1) }, run, patch), -1)
  assert.equal(originalRow(n, run, patch.slice(0, 1)), -1)
  assert.equal(originalRow(undefined, run, patch), -1)
})
