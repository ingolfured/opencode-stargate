import test from "node:test"
import assert from "node:assert/strict"
import { writeFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { git } from "../../support/review.js"
import { tempDirectory } from "../../support/temp.js"
import { refreshGit } from "../../../dist/git/status.js"

const signal = () => new AbortController().signal

test("opening a repo refreshes status and fetches only its configured test remote", async (t) => {
  const root = await tempDirectory(t)
  const repo = join(root, "repo")
  await mkdir(join(root, "src"))
  await writeFile(join(root, "src", "hello.ts"), "original")
  await git(root, "init", "-q", "-b", "main")
  await git(root, "add", "src")
  await git(root, "commit", "-qm", "initial")
  await git(root, "clone", "-q", "--local", ".", repo)
  await writeFile(join(root, "src", "hello.ts"), "upstream")
  await git(root, "commit", "-qam", "advance")
  const file = join(repo, "src", "hello.ts")
  await writeFile(file, "local")
  const updates = []
  await refreshGit(repo, signal(), (g) => updates.push(g))
  assert.equal(updates.at(-1).status.get(file), "M")
  assert.match(updates.at(-1).branch, /behind 1/)
  assert.equal(updates.at(-1).note, "Fetched")
  assert.equal(await git(repo, "rev-parse", "origin/main"), await git(root, "rev-parse", "HEAD"))
  assert.notEqual(await git(repo, "rev-parse", "HEAD"), await git(root, "rev-parse", "HEAD"))

  await writeFile(join(root, "src", "hello.ts"), "new upstream")
  await git(root, "commit", "-qam", "advance again")
  await writeFile(join(repo, "draft"), "new")
  await refreshGit(repo, signal(), (g) => updates.push(g))
  assert.match(updates.at(-1).note, /cached/)
  assert.equal(updates.at(-1).status.get(join(repo, "draft")), "?")
  assert.notEqual(await git(repo, "rev-parse", "origin/main"), await git(root, "rev-parse", "HEAD"))
  await refreshGit(repo, signal(), (g) => updates.push(g), "force")
  assert.equal(updates.at(-1).note, "Fetched")
  assert.equal(await git(repo, "rev-parse", "origin/main"), await git(root, "rev-parse", "HEAD"))
})
