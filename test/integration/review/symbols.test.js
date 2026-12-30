import test from "node:test"
import assert from "node:assert/strict"
import { tempDirectory } from "../../support/temp.js"
import { feature, git } from "../../support/review.js"
import { target } from "../../../dist/review/symbols.js"
import { lookup, excerpt } from "../../../dist/common/symbols.js"

test("symbols follow the Git revision rather than an unrelated working copy", async (t) => {
  const root = await tempDirectory(t)
  await feature(root)
  const head = await git(root, "rev-parse", "HEAD")
  const line = { line: 2, text: "export const timeout = 500", side: "new" }
  const s = {
    root,
    scope: "github",
    pull: { head },
    files: [{ file: "config.ts", patch: "@@ -1 +1 @@\n-const timeout = 90\n+const timeout = 9999" }],
  }
  const signal = new AbortController().signal
  for (const [sha, side, n] of [
    [head, "new", 500],
    ["f".repeat(40), "new", 9999],
    [head, "old", 90],
  ]) {
    s.pull.head = sha
    const dest = target(s, "config.ts", { ...line, side })
    const result = await lookup(dest, { name: "timeout", col: 13 }, true, signal)
    assert.equal(result.items.length, 1)
    assert.equal(result.source, n === 500 ? "Git " + head.slice(0, 8) : "Patch only")
    const p = result.items[0]
    const lines = await excerpt(dest, p, signal)
    assert.ok(lines[p.row].endsWith("= " + n))
  }
  assert.equal(target({ ...s, scope: "branch", pull: undefined }, "config.ts", line).revision, undefined)
})
