import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { mkdir, readFile, writeFile, rename, symlink, chmod, unlink } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { git, feature } from "../../support/review.js"
import {
  repository,
  compare,
  branches,
  nativePatches,
  lastTurn,
  detail,
} from "../../../dist/git/comparison.js"
const signal = new AbortController().signal
async function setup(t) {
  const root = await tempDirectory(t)
  await feature(root)
  const g = (...args) => git(root, ...args)
  const repo = await repository(root, signal)
  const load = (scope = "branch", base = "") => compare(repo, scope, base, signal)
  return { root, g, repo, load }
}
const find = (s, file) => s.files.find((f) => f.file === file)
const get = async (s, file, full = false) => detail(s, find(s, file), full, signal)
test("all is the single net diff from the fork, even after master moves and from another subdirectory", async (t) => {
  const { root, repo, g, load } = await setup(t)
  await mkdir(join(root, "sub"))
  const other = await repository(join(root, "sub"), signal)
  assert.equal(other.root, root)
  assert.equal(other.defaultBase, "origin/master")
  const parent = await g("rev-parse", "main")
  const behind = await g("commit-tree", "HEAD^{tree}", "-p", parent, "-m", "only on master")
  await g("update-ref", "refs/remotes/origin/master", behind)
  const index = join(root, ".git", "index")
  const before = await readFile(index)
  const all = await load()
  assert.equal(all.from, parent)
  assert.equal(all.ahead, 2)
  assert.equal(all.behind, 1)
  assert.equal(all.staged, 1)
  assert.deepEqual(
    all.files.map((f) => f.file),
    ["config.ts", "notes.md", "retry.ts"],
  )
  const patch = (await get(all, "config.ts")).text
  assert.match(patch, /-export const retries = 1/)
  assert.match(patch, /\+export const timeout = 2000/)
  assert.doesNotMatch(patch, /1200/)
  assert.equal((await get(all, "notes.md", true)).text, "# Retry notes")
  assert.match((await get(all, "notes.md")).text, /\+# Retry notes/)
  const committed = await load("committed")
  assert.equal(committed.files.length, 2)
  assert.match((await get(committed, "config.ts", true)).text, /500/)
  const staged = await load("staged")
  assert.equal(staged.files.length, 1)
  assert.match((await get(staged, "config.ts", true)).text, /1200/)
  assert.match((await get(staged, "config.ts")).text, /1200/)
  const local = await load("working")
  assert.deepEqual(
    local.files.map((f) => f.file),
    ["config.ts", "notes.md"],
  )
  assert.deepEqual(await readFile(index), before)
  assert.equal(await g("rev-parse", "HEAD"), repo.head)
})
test("empty net changes keep staged work accessible, committed features survive clean status", async (t) => {
  const { root, g, load } = await setup(t)
  await unlink(join(root, "notes.md"))
  await writeFile(join(root, "config.ts"), (await g("show", "HEAD:config.ts")) + "\n")
  const work = await load("working")
  assert.equal(work.files.length, 0)
  assert.equal(work.staged, 1)
  assert.equal((await load("staged")).files.length, 1)
  await g("add", "config.ts")
  assert.equal(await g("status", "--porcelain"), "")
  assert.equal((await load()).files.length, 2)
})
test("untracked paths are literal, filtered by Git, and matched to reinstated files", async (t) => {
  const { g, root, load } = await setup(t)
  await g("rm", "--cached", "-f", "config.ts")
  const weird = 'new/:(glob) odd\t"name\n.ts'
  await mkdir(join(root, "new"))
  await writeFile(join(root, weird), "first\n")
  await writeFile(join(root, ".git", "info", "exclude"), "ignored.txt\n")
  await writeFile(join(root, "ignored.txt"), "do not show")
  const all = await load()
  assert.equal(find(all, "ignored.txt"), undefined)
  assert.match((await get(all, weird)).text, /\+first/)
  assert.equal(find(all, "config.ts").status, "M")
  assert.match((await get(all, "config.ts")).text, /\+export const timeout = 2000/)
  assert.equal(await g("ls-files", "--", "config.ts"), "")
  await writeFile(join(root, "config.ts"), (await g("show", "main:config.ts")) + "\n")
  assert.equal(find(await load(), "config.ts"), undefined)
})
test("rename, removal, binary, empty, mode and link changes stay distinct", async (t) => {
  const { root, g, load } = await setup(t)
  await writeFile(join(root, ".env"), "SECRET=never-render")
  await symlink("config.ts", join(root, "link"))
  await writeFile(join(root, "blob"), Buffer.from([1, 0, 2]))
  await writeFile(join(root, "blank"), "")
  await rename(join(root, "retry.ts"), join(root, "moved.ts"))
  const work = await load("working")
  const moved = find(work, "moved.ts")
  assert.equal(moved.previous, "retry.ts")
  assert.equal(moved.status, "R")
  assert.match((await get(work, "moved.ts")).message, /Renamed/)
  for (const [file, kind] of [
    [".env", "Sensitive"],
    ["link", "Symbolic"],
    ["blob", "Binary"],
    ["blank", "empty"],
  ]) {
    const result = await get(work, file)
    assert.equal(result.text, "")
    assert.ok(result.message.includes(kind))
  }
  await unlink(join(root, "moved.ts"))
  await writeFile(join(root, "config.ts"), (await g("show", "HEAD:config.ts")) + "\n")
  await g("config", "core.filemode", "true")
  await chmod(join(root, "config.ts"), 0o755)
  const updated = await load("working")
  assert.match((await get(updated, "config.ts")).message, /mode changed/)
  assert.match((await get(updated, "retry.ts", true)).text, /function retry/)
  assert.equal(find(updated, "retry.ts").status, "D")
})
test("upstream and PR base distances are separate, even with a local branch called origin/master", async (t) => {
  const { root, g, repo } = await setup(t)
  assert.equal(repo.upstream, undefined)
  await g("remote", "add", "origin", root)
  await g("update-ref", "refs/remotes/origin/feature/retry", "HEAD~1")
  await g("branch", "-u", "origin/feature/retry")
  await g("branch", "origin/master", "HEAD")
  const tracked = await repository(root, signal)
  assert.deepEqual(tracked.upstream, { name: "origin/feature/retry", ahead: 1, behind: 0 })
  assert.equal((await compare(tracked, "branch", "", signal)).ahead, 2)
  await g("update-ref", "-d", "refs/remotes/origin/feature/retry")
  assert.deepEqual((await repository(root, signal)).upstream, { name: "origin/feature/retry" })
})
test("base choices prefer origin/master, respect remote HEAD, handle a missing base and detached checkout", async (t) => {
  const { g, root, load } = await setup(t)
  await g("update-ref", "refs/remotes/origin/main", "HEAD")
  await g("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
  assert.equal((await repository(root, signal)).defaultBase, "origin/master")
  await g("update-ref", "-d", "refs/remotes/origin/master")
  assert.equal((await repository(root, signal)).defaultBase, "origin/main")
  assert.match((await load("branch", "--bad")).problem, /unavailable/)
  const orphan = await g("commit-tree", "HEAD^{tree}", "-m", "other")
  await g("branch", "unrelated", orphan)
  assert.match((await load("branch", "unrelated")).problem, /No common/)
  const result = await branches(root, "unrelated", {}, signal)
  assert.deepEqual(result, ["unrelated"])
  await g("switch", "--detach", "-q")
  assert.match((await repository(root, signal)).branch, /detached/)
  await assert.rejects(repository(root, AbortSignal.abort()))
})
test("no worktree, unborn and initial staged files are explained without a false clean result", async (t) => {
  const root = await tempDirectory(t)
  await assert.rejects(repository(root, signal), /No Git/)
  await git(root, "init", "-q", "-b", "main")
  const repo = await repository(root, signal)
  assert.match((await compare(repo, "branch", "", signal)).problem, /No commits/)
  await writeFile(join(root, "draft"), "start")
  assert.equal((await compare(repo, "working", "", signal)).files.length, 1)
  await git(root, "add", "draft")
  assert.equal((await compare(repo, "working", "", signal)).files.length, 1)
  assert.equal((await compare(repo, "staged", "", signal)).files.length, 1)
})
test("public /diff client supplies normal patches and session data, with per-file fallback for capped responses", async (t) => {
  const { repo, load } = await setup(t)
  const state = await load()
  const patch = (await get(state, "config.ts")).text
  const item = { file: "config.ts", patch, additions: 2, deletions: 2, status: "modified" }
  let request
  const client = {
    vcs: {
      diff: async (q) => {
        request = q
        return { data: [item, { ...item, file: "retry.ts", patch: "" }] }
      },
      branch: { list: async () => ({ data: ["remote/topic"] }) },
    },
    session: { diff: async () => [item] },
  }
  await nativePatches(state, client, signal)
  assert.equal(request.mode, "branch")
  assert.equal(request.base, state.from)
  assert.equal(request.context, 12)
  assert.equal(request.location.directory, repo.root)
  assert.equal(find(state, "config.ts").patch, patch)
  assert.match((await get(state, "retry.ts")).text, /function retry/)
  assert.deepEqual(await branches(repo.root, "", client, signal), ["remote/topic"])
  const turn = await lastTurn(repo, client, "session", signal)
  assert.equal((await get(turn, "config.ts")).text, patch)
  assert.match((await get(turn, "config.ts", true)).message, /Only the patch/)
  assert.match((await lastTurn(repo, client, undefined, signal)).problem, /needs a session/)
  assert.match(
    (await lastTurn(repo, { session: { diff: async () => [] } }, "session", signal)).problem,
    /No last-turn/,
  )
  await nativePatches(await load("working"), {}, signal)
  await nativePatches(await load("staged"), client, signal)
  assert.match((await detail(turn, { file: "a", patch: "" }, false, signal)).message, /unavailable/)
  assert.match(
    (await detail(state, { file: "a", patch: "@@ " + "x".repeat(260000) }, false, signal)).message,
    /Large patch/,
  )
})

test("replacing a file with a directory or the reverse isolates each fallback patch", async (t) => {
  const { root, g } = await setup(t)
  const path = join(root, "layout")
  await writeFile(path, "plain file\n")
  await g("add", "layout")
  await g("commit", "-qm", "plain")
  await unlink(path)
  await mkdir(path)
  await writeFile(join(path, "nested"), "child file\n")
  await writeFile(join(path, ".env"), "HIDDEN_FIXTURE=1\n")
  await g("add", "layout")
  for (const side of ["D", "A"]) {
    if (side === "A") {
      await g("commit", "-qm", "folder")
      await g("rm", "-qr", "layout")
      await writeFile(path, "plain file\n")
      await g("add", "layout")
    }
    for (const scope of ["staged", "working"]) {
      const s = await compare(await repository(root, signal), scope, "", signal)
      assert.equal(find(s, "layout").status, side)
      const patch = (await get(s, "layout")).text
      assert.match(patch, /plain file/)
      assert.doesNotMatch(patch, /child file|HIDDEN_FIXTURE/)
      assert.equal((patch.match(/^diff --git /gm) ?? []).length, 1)
      assert.match((await get(s, "layout/nested")).text, /child file/)
      assert.match((await get(s, "layout/.env")).message, /Sensitive/)
    }
  }
})

test("a stale added path cannot silently switch to a single child with the same status", async (t) => {
  const { root, g, load } = await setup(t)
  const path = join(root, "new-file")
  await writeFile(path, "added\n")
  await g("add", "new-file")
  const state = await load("staged")
  await unlink(path)
  await mkdir(path)
  await writeFile(join(path, ".env"), "HIDDEN_FIXTURE=1\n")
  await g("add", "new-file")
  const result = await get(state, "new-file")
  assert.equal(result.text, "")
  assert.match(result.message, /unavailable/)
})

test("an edited rename still shows its patch and rejects an extra file", async (t) => {
  const { root, g, load } = await setup(t)
  await g("mv", "retry.ts", "moved.ts")
  await writeFile(join(root, "moved.ts"), (await g("show", "HEAD:retry.ts")) + "\n// moved\n")
  await g("add", "moved.ts")
  const state = await load("staged")
  const row = find(state, "moved.ts")
  assert.equal(row.previous, "retry.ts")
  const patch = (await get(state, row.file)).text
  assert.match(patch, /\+\/\/ moved/)
  row.patch = patch + "\ndiff --git a/another b/another\n@@ -1 +1 @@\n-before\n+after"
  assert.equal((await get(state, row.file)).text, "")
})
