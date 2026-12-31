import test from "node:test"
import assert from "node:assert/strict"
import { filesLeft } from "./review-count.mjs"

test("counts files left to review", () => {
  assert.equal(filesLeft(5, 2), 3)
  assert.equal(filesLeft(3, 3), 0)
})
