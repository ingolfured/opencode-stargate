import test from "node:test"
import assert from "node:assert/strict"
import { filesLeft } from "./review-count.mjs"

test("counts files left to review", () => {
  assert.equal(filesLeft(5, 2), 3)
  assert.equal(filesLeft(3, 3), 0)
})

test("clamps remaining files at zero when viewed exceeds total", () => {
  assert.equal(filesLeft(2, 3), 0)
  assert.equal(filesLeft(0, 5), 0)
})
