import test from "node:test"
import assert from "node:assert/strict"
import { retainHit } from "../../../dist/common/search.js"
test("keep a chosen path when rankings change, even beyond the 500th position", () => {
  const picked = { path: "docs/first.md" }
  const items = Array.from({ length: 500 }, (_, n) => ({ path: "doc-" + n }))
  const page = { status: "Searching…", items }
  assert.equal(retainHit(page, items[397]).index, 397)
  const stable = retainHit(page, picked)
  assert.equal(stable.page.items.length, 500)
  assert.equal(stable.page.items[stable.index], picked)
  assert.equal(stable.page.status, page.status)
  assert.notEqual(items[499], picked)
})
