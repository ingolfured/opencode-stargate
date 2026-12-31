import test from "node:test"
import assert from "node:assert/strict"
import {
  reviewRows,
  patchHunks,
  patchLayout,
  annotated,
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
