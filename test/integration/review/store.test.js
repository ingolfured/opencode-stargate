import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile, unlink, readFile, mkdir, symlink, stat } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { git, feature } from "../../support/review.js"
import { compare, detail, repository } from "../../../dist/git/comparison.js"
import {
  emptyBook,
  sourceID,
  reviewID,
  toggleMark,
  progress,
  newNote,
  saveNote,
} from "../../../dist/review/feedback.js"
import {
  checkpoint,
  snapshot,
  discard,
  identity,
  stampsFor,
  loadBook,
  writeBook,
  omitReason,
  directory,
} from "../../../dist/review/store.js"
const signal = new AbortController().signal
async function setup(t) {
  const root = await tempDirectory(t),
    dir = join(await tempDirectory(t), "private")
  await feature(root)
  const g = (...args) => git(root, ...args)
  const repo = await repository(root, signal)
  const working = await compare(repo, "working", "", signal)
  const all = await compare(repo, "branch", "", signal)
  const delta = async (point) =>
    compare(await repository(root, signal), "since", "", signal, checkpoint(dir, point))
  return { root, dir, g, repo, working, all, delta }
}
test("snapshot preserves dirty and untracked content across commits and net reversals without writing the real index", async (t) => {
  const { root, dir, g, working, delta } = await setup(t)
  const before = await readFile(join(root, ".git/index"))
  const point = await snapshot(dir, working, signal)
  assert.deepEqual((await delta(point)).files, [])
  assert.deepEqual(await readFile(join(root, ".git/index")), before)
  await g("add", ".")
  await g("commit", "-qm", "same bytes")
  assert.equal((await delta(point)).files.length, 0)
  await writeFile(join(root, "config.ts"), "export const timeout = 42\n")
  await unlink(join(root, "notes.md"))
  await g("commit", "-qam", "rework")
  await writeFile(join(root, "other"), "new\n")
  const changes = await delta(point)
  assert.deepEqual(
    changes.files.map((f) => f.file),
    ["config.ts", "notes.md", "other"],
  )
  assert.match((await detail(changes, changes.files[0], false, signal)).text, /-export const timeout = 2000/)
  assert.match((await detail(changes, changes.files[1], true, signal)).text, /Retry notes/)
  assert.match((await detail(changes, changes.files[2], false, signal)).text, /\+new/)
  await discard(dir, point)
  // Committing identical bytes made the exact same tree available in the checkout.
  assert.equal((await delta(point)).files.length, 3)
  await assert.rejects(delta({ ...point, tree: "1".repeat(40) }))
  assert.throws(() => checkpoint(dir, { ...point, id: "../" }))
})
test("private review revisions reject simultaneous writers and survive a new session", async (t) => {
  const { repo, dir } = await setup(t)
  assert.ok(!directory(repo).startsWith(repo.root))
  const key = reviewID(repo),
    zero = await loadBook(dir, key)
  assert.notEqual(key, reviewID({ ...repo, branch: "other" }))
  assert.notEqual(key, reviewID({ ...repo, root: "x" }))
  const result = await Promise.allSettled(
    ["a", "b"].map((x) => writeBook(dir, zero, (b) => toggleMark(b, "a", "test", x))),
  )
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1)
  const one = await loadBook(dir, key)
  assert.equal(one.revision, 1)
  assert.equal((await stat(join(dir, "1.json"))).mode & 0o777, 0o600)
  await assert.rejects(loadBook(dir, "wrong"), /Unsupported/)
  await assert.rejects(
    writeBook(dir, zero, () => {}),
    /another window/,
  )
  assert.equal((await writeBook(dir, one, () => {})).revision, 2)
})
test("marks use content on both sides, survive identical commits, separate scopes and invalidate on same-size changes", async (t) => {
  const { all, root, g, working } = await setup(t)
  const b = emptyBook(reviewID(all))
  for (const f of all.files) {
    const tag = await identity(all, f, signal)
    toggleMark(b, sourceID(all), f.file, tag)
    saveNote(b, newNote(all, f, tag), "test", false)
  }
  const remaining = async (s) => progress(s, b, await stampsFor(s, b, signal)).todo
  assert.deepEqual(await remaining(all), [])
  assert.equal((await remaining(working)).length, 2)
  await g("add", ".")
  await g("commit", "-qm", "reviewed")
  const current = async () => compare(await repository(root, signal), "branch", "", signal)
  assert.deepEqual(await remaining(await current()), [])
  await writeFile(join(root, "config.ts"), "export const retries = 4\nexport const timeout = 2000\n")
  assert.deepEqual(await remaining(await current()), ["config.ts"])
  await unlink(join(root, "notes.md"))
  assert.equal((await remaining(all)).length, 2)
})
test("an unavailable or unsafe overlay never produces a false clean checkpoint", async (t) => {
  const { repo, dir, root, working, delta } = await setup(t)
  assert.match((await compare(repo, "since", "", signal)).problem, /No review/)
  assert.match(omitReason({ ...working, head: "" }), /baseline/)
  assert.match(omitReason({ ...working, files: Array(513) }), /512/)
  await writeFile(join(root, ".env"), "not for storage")
  await assert.rejects(snapshot(dir, await compare(repo, "working", "", signal), signal), /Sensitive/)
  await assert.rejects(snapshot(dir, working, signal), /changed/)
  await unlink(join(root, ".env"))
  await symlink("config.ts", join(root, "link"))
  const link = await compare(repo, "working", "", signal)
  assert.ok(
    await identity(
      link,
      link.files.find((f) => f.file === "link"),
      signal,
    ),
  )
  await assert.rejects(snapshot(dir, link, signal), /linked/)
  await unlink(join(root, "link"))
  await unlink(join(root, "notes.md"))
  await unlink(join(root, "retry.ts"))
  await mkdir(join(root, "src"))
  const deleted = await compare(repo, "working", "", signal)
  assert.deepEqual((await delta(await snapshot(dir, deleted, signal))).files, [])
})
