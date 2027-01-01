import test from "node:test"
import { sourceLines, anchor } from "../../../dist/review/feedback.js"
import assert from "node:assert/strict"
import {
  reviewRows,
  patchHunks,
  patchLayout,
  annotated,
  fileParts,
  personalNotes,
  pageRows,
  threadCounts,
  timestamp,
} from "../../../dist/review/tree.js"
test("review tree folds changed directories and keeps duplicate filenames distinct", () => {
  const files = ["a/b/c.ts", "a/b/d.ts", "a/z.ts", "other/c.ts", "z"].map((file) => ({ file }))
  const all = reviewRows(files, new Set())
  assert.deepEqual(
    all.map((r) => r.path),
    ["a/", "a/b/", "a/b/c.ts", "a/b/d.ts", "a/z.ts", "other/", "other/c.ts", "z"],
  )
  assert.deepEqual(
    all.map((r) => r.depth),
    [0, 1, 2, 2, 1, 0, 1, 0],
  )
  assert.deepEqual(
    reviewRows(files, new Set(["a/b/", "other/"])).map((r) => r.path),
    ["a/", "a/b/", "a/z.ts", "other/", "z"],
  )
  assert.equal(
    reviewRows(
      Array.from({ length: 5000 }, (_, i) => ({ file: "src/" + i })),
      new Set(["src/"]),
    ).length,
    1,
  )
})
test("patch hunks retain headers, source coordinates and the no-newline marker", () => {
  const prefix = "--- a/file\n+++ b/file\n"
  const one = "@@ -1 +1 @@\n-hello\n+earth\n"
  const two = "@@ -99,2 +99,2 @@ method\n foo\n-yes\n+no\n\\ No newline at end of file\n"
  assert.deepEqual(patchHunks(prefix + one + two), [
    { header: "@@ -1 +1 @@", patch: prefix + one },
    { header: "@@ -99,2 +99,2 @@ method", patch: prefix + two },
  ])
  assert.deepEqual(patchHunks("Binary files differ"), [])
})
test("auto layout uses patch width, preserving native unified adds and deletes", () => {
  assert.equal(patchLayout("auto", 100, "M"), "split")
  assert.equal(patchLayout("auto", 99, "M"), "unified")
  assert.equal(patchLayout("split", 71, "M"), "unified")
  assert.equal(patchLayout("split", 80, "M"), "split")
  assert.equal(patchLayout("unified", 120, "M"), "unified")
  for (const status of ["A", "D"]) assert.equal(patchLayout("split", 120, status), "unified")
})
test("PR metadata never shadows real filenames and unresolved counts do not double count replies", () => {
  assert.ok(pageRows.every((row) => row.path !== row.name && !row.change))
  assert.equal(timestamp("2026-08-21T03:04:05Z"), "2026-08-21 03:04 UTC")
  assert.equal(timestamp("unknown"), "")
  const root = { id: "x", state: "Unresolved", path: "a" }
  const threads = threadCounts([
    root,
    { ...root, id: "reply", thread: "x" },
    { ...root, id: "y" },
    { ...root, path: "b", state: "Inline" },
    { ...root, id: "z", state: "Resolved" },
  ])
  assert.deepEqual([...threads.get("a")], ["x", "y"])
  assert.equal(threads.has("b"), false)
})
test("inline segments preserve source rows, side coordinates, headers and trailing markers", () => {
  const prefix = "--- a/file\n+++ b/file\n"
  const one = "@@ -2,2 +5,3 @@ function\n-a\n+b\n+c\n x\n"
  const two = "@@ -99 +101 @@ method\n-yes\n+no\n\\ No newline at end of file\n"
  const hunks = patchHunks(prefix + one + two)
  const old = { side: "old", line: 2 },
    reply = { side: "new", line: 6 },
    end = { side: "new", line: 101 }
  const segments = annotated(hunks, [old, reply, end, { side: "old", line: 20 }, {}])
  assert.deepEqual(
    segments.map((b) => [b.hunk, b.start, b.end]),
    [
      [0, 0, 1],
      [0, 1, 3],
      [0, 3, 4],
      [1, 0, 2],
    ],
  )
  assert.deepEqual(
    segments.map((b) => b.comments),
    [[old], [reply], [], [end]],
  )
  assert.equal(segments[1].patch, prefix + "@@ -3,0 +5,2 @@\n+b\n+c\n")
  assert.equal(segments[2].patch, prefix + "@@ -3,1 +7,1 @@\n x\n")
  assert.ok(segments[3].patch.endsWith("\\ No newline at end of file\n"))
  assert.deepEqual(
    segments.filter((s) => s.header).map((s) => s.header),
    hunks.map((h) => h.header),
  )
  assert.equal(annotated(hunks, [])[0].patch, prefix + one)
})

test("personal comments attach below the exact side and range, keeping overlapping drafts distinct", () => {
  const patch = "@@ -3,2 +3,3 @@\n-old\n-older\n+new\n+newer\n+last\n"
  const lines = sourceLines(patch)
  const note = {
    status: "pending",
    body: "First line\n" + "explain ".repeat(50),
    anchor: anchor(lines, 3, 2),
  }
  const old = { status: "draft", body: "Keep this", anchor: anchor(lines, 0) }
  const draft = { body: "Consider this", anchor: anchor(lines, 3) }
  const { comments, covered } = personalNotes(lines, [note, old], [draft])
  assert.deepEqual([...covered.keys()].sort(), [0, 2, 3])
  assert.equal(covered.get(2), comments[0])
  assert.equal(covered.get(3), comments[2])
  assert.deepEqual(
    comments.map((q) => [q.kind, q.side, q.first, q.line]),
    [
      ["Private note", "new", 3, 4],
      ["Private draft", "old", 3, 3],
      ["GitHub draft", "new", 4, 4],
    ],
  )
  const published = { side: "new", line: 4, body: "From another reviewer" }
  const blocks = annotated(patchHunks(patch), [...comments, published])
  assert.deepEqual(
    blocks.map((b) => b.comments.map((q) => q.body)),
    [[old.body], [note.body, draft.body, published.body], []],
  )
  assert.deepEqual(
    blocks.map((b) => [b.start, b.end]),
    [
      [0, 1],
      [1, 4],
      [4, 5],
    ],
  )
})
test("a partial, changed or stale excerpt never marks unrelated source lines", () => {
  const lines = sourceLines("one\ntwo\nthree\n", true)
  const n = { anchor: anchor(lines, 0, 2), status: "pending", body: "note" }
  for (const changed of [
    [],
    lines.slice(0, 2),
    lines.slice(1),
    sourceLines("one\nTwo\nthree", true),
    sourceLines("one\ntwo\nthree", true, true),
    sourceLines("@@ -1,0 +1,1 @@\n+one\n@@ -3,0 +2,2 @@\n+two\n+three"),
  ]) {
    assert.equal(personalNotes(changed, [n], []).covered.size, 0)
  }
  assert.deepEqual(personalNotes(lines, [{ ...n, quick: true }, { body: "file" }], []).comments, [])
  assert.deepEqual(personalNotes(lines, [], []).comments, [])
})
test("full file comments preserve offsets, blank lines and the original unannotated preview", () => {
  const text = "one\n\ntwo\nthree\n"
  const lines = sourceLines(text, true)
  const { comments } = personalNotes(
    lines,
    [],
    [3, 0, 0].map((i) => ({ body: String(i), anchor: anchor(lines, i) })),
  )
  assert.equal(fileParts(text, lines, [])[0].patch, text)
  const parts = fileParts(text, lines, comments)
  assert.deepEqual(
    parts.map((p) => [p.start, p.end, p.patch, p.comments.length]),
    [
      [0, 1, "one", 2],
      [1, 4, "\ntwo\nthree", 1],
    ],
  )
})
