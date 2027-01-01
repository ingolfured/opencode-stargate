import { test } from "node:test"
import assert from "node:assert/strict"
import { anchor, sourceLines } from "../../../dist/review/feedback.js"
import { blankDraft, reviewPayload, draftLocation, staleDraft } from "../../../dist/review/publication.js"

const pull = { head: "a".repeat(40), base: "b".repeat(40) }
const lines = sourceLines("@@ -12,2 +13,3 @@\n-old\n+new\n+another\n context")
test("the public payload contains only visible review text, with old and new GitHub coordinates", () => {
  const d = blankDraft(pull)
  d.body = " I checked the changes. "
  d.comments.push(
    { file: "file.ts", body: "Deletion", anchor: anchor(lines, 0) },
    { file: "file.ts", body: "Range", anchor: anchor(lines, 2, 1) },
    { file: "name" + String.fromCharCode(96) + ".ts", body: "File note" },
  )
  assert.match(draftLocation(d.comments[1]), /new 13–14/)
  assert.match(draftLocation(d.comments[2]), /file summary/)
  const payload = reviewPayload(pull, d, "REQUEST_CHANGES")
  assert.deepEqual(payload, {
    event: "REQUEST_CHANGES",
    commit_id: pull.head,
    body:
      "I checked the changes.\n\n" +
      String.fromCharCode(96).repeat(2) +
      " name" +
      String.fromCharCode(96) +
      ".ts " +
      String.fromCharCode(96).repeat(2) +
      "\n\nFile note",
    comments: [
      { path: "file.ts", body: "Deletion", side: "LEFT", line: 12 },
      { path: "file.ts", body: "Range", side: "RIGHT", line: 14, start_line: 13, start_side: "RIGHT" },
    ],
  })
})
test("each decision validates required input and refuses unresolved, stale or oversized drafts", () => {
  const d = blankDraft(pull)
  assert.deepEqual(reviewPayload(pull, d, "APPROVE"), {
    event: "APPROVE",
    commit_id: pull.head,
    comments: [],
  })
  assert.throws(() => reviewPayload(pull, d, "COMMENT"), /Add a summary/)
  d.comments.push({ file: "a", body: "   ", anchor: anchor(lines, 1) })
  assert.throws(() => reviewPayload(pull, d, "COMMENT"), /Remove empty/)
  d.comments[0].body = "Line"
  assert.equal(reviewPayload(pull, d, "COMMENT").body, "Please see my inline comment.")
  assert.throws(() => reviewPayload(pull, d, "REQUEST_CHANGES"), /explaining/)
  assert.equal(staleDraft(d, { ...pull, base: "new" }), true)
  assert.throws(() => reviewPayload({ ...pull, head: "different" }, d, "APPROVE"), /PR changed/)
  assert.throws(() => reviewPayload(pull, { ...d, sending: {} }, "COMMENT"), /Delivery unknown/)
  d.comments = Array(101).fill(d.comments[0])
  assert.throws(() => reviewPayload(pull, d, "COMMENT"), /Split/)
})
