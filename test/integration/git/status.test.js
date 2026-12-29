import test from "node:test"
import assert from "node:assert/strict"
import { git } from "../../support/review.js"
import { join } from "node:path"
import { writeFile, mkdir } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { env } from "../../support/env.js"
import { refreshGit } from "../../../dist/git/status.js"

test("local Git status handles spaces, newlines and paths starting with dashes in a subdirectory", async (t) => {
  const dir = await tempDirectory(t)
  await git(dir, "init", "-q", "-b", "topic")
  const sub = join(dir, "source files")
  await mkdir(sub)
  const file = join(sub, "-strange\nname.ts")
  await writeFile(file, "hello")
  await git(dir, "add", "--", file)
  const states = []
  await refreshGit(sub, new AbortController().signal, (g) => states.push(g), false)
  assert.equal(states.at(-1).status.get(file), "A")
  assert.equal(states.at(-1).note, "")
})
test("with no configured Git remote local status still works", async (t) => {
  const dir = await tempDirectory(t)
  await git(dir, "init", "-q", "-b", "preview")
  await writeFile(join(dir, "draft"), "hi")
  const states = []
  await refreshGit(dir, new AbortController().signal, (g) => states.push(g))
  assert.equal(states.length, 1)
  assert.equal(states[0].status.get(join(dir, "draft")), "?")
  assert.match(states[0].branch, /preview/)
})
test("fetch failure retains local changes and reports cached data", async (t) => {
  const dir = await tempDirectory(t)
  await git(dir, "init", "-q", "-b", "preview")
  await git(dir, "remote", "add", "origin", join(dir, "missing.git"))
  await writeFile(join(dir, "draft"), "hello")
  const states = []
  await refreshGit(dir, new AbortController().signal, (g) => states.push(g))
  assert.match(states.at(-1).note, /Fetch failed/)
  assert.equal(states.at(-1).status.size, 1)
})
test("cancelled Git work never paints after the panel closes", async (t) => {
  const dir = await tempDirectory(t)
  const job = new AbortController(),
    states = []
  const task = refreshGit(dir, job.signal, (g) => states.push(g))
  job.abort()
  await task
  assert.deepEqual(states, [])
})
test("ordinary folders without Git stay browsable", async (t) => {
  const dir = await tempDirectory(t),
    states = []
  env(t, "GIT_CEILING_DIRECTORIES", dir)
  await refreshGit(dir, new AbortController().signal, (g) => states.push(g))
  assert.equal(states[0].branch, "")
  assert.equal(states[0].status.size, 0)
})
