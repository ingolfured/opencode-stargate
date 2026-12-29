import test from "node:test"
import assert from "node:assert/strict"
import { changes, sensitive } from "../../dist/review.js"
import { reviewRows, patchHunks, patchLayout } from "../../dist/review-tree.js"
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
test("reject inconsistent NUL-delimited stats and sensitive path previews", () => {
  assert.throws(() => changes(":100644 100644 a b M\0file\0" + "1\t2\tother\0", new Set()), /inconsistent/)
  assert.throws(() => changes(":100644 100644 a b M\0\uFFFD\0", new Set()), /Unreadable/)
  for (const path of ["secret.pem", "src/.env.local", "keys/id_ed25519", "x/.npmrc"])
    assert.ok(sensitive(path))
  assert.equal(sensitive("src/Environment.tsx"), false)
})
