import test from "node:test"
import assert from "node:assert/strict"
import { markdownRuns } from "../../../dist/review/markdown.js"
import { sourceLines } from "../../../dist/review/feedback.js"
import { annotated, patchHunks } from "../../../dist/review/tree.js"

test("Markdown preview separates removals, additions, unchanged sections and inline conversations", () => {
  const text = "@@ -2,2 +2,4 @@\n # Title\n-old\n+**one**\n+two\n+three\n@@ -10 +12 @@\n+next\n"
  const message = { line: 3, side: "new", body: "Is this right?" }
  const runs = markdownRuns(sourceLines(text), annotated(patchHunks(text), [message]))
  assert.deepEqual(
    runs.map((r) => [r.first, r.end, r.sign, r.text]),
    [
      [0, 1, " ", "# Title"],
      [1, 2, "-", "old"],
      [2, 3, "+", "**one**"],
      [3, 5, "+", "two\nthree"],
      [5, 6, "+", "next"],
    ],
  )
  assert.deepEqual(runs[2].comments, [message])
  assert.deepEqual(runs[3].comments, [])
})
test("Markdown runs preserve code fences on both sides, hide no blank changes and bound rendering", () => {
  const patch = "@@ -1,3 +1,4 @@\n ```text\n-# example\n+**literal**\n ```\n+\n"
  const runs = markdownRuns(sourceLines(patch), [])
  assert.equal(runs[1].text, "```\n# example\n```")
  assert.equal(runs[2].text, "```\n**literal**\n```")
  assert.equal(runs[4].text, "")
  const many = sourceLines("@@ -1,50 +1,50 @@\n" + "-a\n+b\n".repeat(50))
  assert.deepEqual(markdownRuns(many, []), [])
  assert.equal(markdownRuns(sourceLines("# Header\n\nplain", true), [])[0].text, "# Header\n\nplain")
})
