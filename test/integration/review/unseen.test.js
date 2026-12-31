import test from "node:test"
import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tempDirectory } from "../../support/temp.js"
import { feature, git } from "../../support/review.js"
import { compare, repository } from "../../../dist/git/comparison.js"
import { identity } from "../../../dist/review/store.js"
import { baseline, comparisons } from "../../../dist/review/unseen.js"

const sinceViewed = comparisons()
const signal = new AbortController().signal
test("per-file baselines include disk edits and survive separate commits", async (t) => {
  const root = await tempDirectory(t)
  await feature(root)
  const load = async (scope = "branch") => compare(await repository(root, signal), scope, "", signal)
  const before = await load()
  const file = before.files.find((f) => f.file === "config.ts")
  const mark = await baseline(before, file, await identity(before, file, signal), signal)
  assert.ok(mark.local)
  const edit = async (n) => {
    await writeFile(join(root, file.file), "export const retries = 3\nexport const timeout = " + n + "\n")
    await git(root, "commit", "-qam", "update")
  }
  await edit(2300)
  const second = await load("committed")
  const row = second.files.find((f) => f.file === file.file)
  const mark2 = await baseline(second, row, await identity(second, row, signal), signal)
  assert.equal(mark2.local, undefined)
  await edit(2900)
  for (const [scope, old, value] of [
    ["branch", mark, 2000],
    ["committed", mark2, 2300],
  ]) {
    const s = await load(scope)
    const f = s.files.find((f) => f.file === file.file)
    const result = await sinceViewed(s, f, old, signal)
    assert.match(result.text, new RegExp("-export const timeout = " + value))
    assert.match(result.text, /\+export const timeout = 2900/)
    assert.equal(result.delta, true)
    assert.equal(result.stamp, await identity(s, f, signal))
    assert.equal((await sinceViewed(s, f, { ...old, blob: "bad" }, signal)).delta, undefined)
    assert.equal((await sinceViewed(s, f, undefined, signal)).delta, undefined)
  }
  assert.equal(await baseline(before, { ...file, file: ".env" }, "", signal), undefined)
  await assert.rejects(baseline(before, file, "stale", signal), /changed/)
})
