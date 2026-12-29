import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, writeFile, mkdir, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  directory,
  readSource,
  UnsupportedPreview,
  flatten,
  selection,
  version,
  label,
  language,
  word,
  limit,
} from "../../dist/files.js"
import { fuzzy, matches, search } from "../../dist/search.js"
import { homeSender, submit } from "../../dist/services.js"

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "stargate-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, "src"))
  const path = join(root, "src", "hello.ts")
  await writeFile(path, "  one\r\nλ two 🪐\r\nthree")
  return { root, path }
}
const signal = () => new AbortController().signal

test("directory is shallow, sorted, skips internals and never follows links", async (t) => {
  const { root } = await fixture(t)
  await mkdir(join(root, ".git"))
  await writeFile(join(root, ".env"), "")
  await symlink(root, join(root, "link"))
  const entries = await directory(root, false, signal())
  assert.deepEqual(
    entries.map((x) => x.name),
    ["src", "link"],
  )
  assert.ok(entries[1].link && !entries[1].folder)
  await assert.rejects(directory(entries[1].path, true, signal()), /Link/)
  const folders = new Map([
    [root, entries],
    [entries[0].path, await directory(entries[0].path, false, signal())],
  ])
  assert.equal(flatten(root, folders, new Set()).length, 2)
  assert.equal(flatten(root, folders, new Set([entries[0].path]))[1].depth, 1)
  assert.deepEqual(
    (await directory(root, true, signal())).map((x) => x.name),
    ["src", ".env", "link"],
  )
})
test("safe preview and exact forward and backward yanks preserve CRLF, emoji and missing final newline", async (t) => {
  const { root, path } = await fixture(t),
    s = await readSource(path, root, signal())
  assert.equal(s.language, "typescript")
  assert.equal(selection(s, { row: 2, col: 0 }), "three")
  assert.equal(selection(s, { row: 0, col: 0 }, { row: 1, col: 0, whole: true }), "  one\r\nλ two 🪐\r\n")
  assert.equal(selection(s, { row: 1, col: 6 }, { row: 1, col: 2, whole: false }), "two 🪐")
  assert.equal(selection(s, { row: 0, col: 3 }, { row: 1, col: 0, whole: false }), "ne\r\nλ")
  assert.deepEqual(word(s.lines, { row: 0, col: 2 }, 1), { row: 1, col: 0 })
  assert.equal(label("a\x1b\nb"), "a� b")
  assert.equal(language("README.md"), "markdown")
  assert.equal(language("x.py"), "python")
  assert.equal(language("x.json"), "json")
})
test("preview bounds, version invalidation, binary and outside-root checks", async (t) => {
  const { root, path } = await fixture(t)
  const v = await version(path)
  await writeFile(path, "before\n" + "abc\n".repeat(limit / 4))
  assert.notEqual(await version(path), v)
  const s = await readSource(path, root, signal())
  assert.ok(s.partial && s.lines.length <= 50000)
  await writeFile(path, Buffer.from([0, 10, 11]))
  await assert.rejects(readSource(path, root, signal()), /Binary/)
  await assert.rejects(readSource(path, join(root, "other"), signal()), /Outside/)
  await writeFile(path, "x".repeat(20000))
  await assert.rejects(readSource(path, root, signal()), /too long/)
})
test("search is empty until asked, fuzzy scoring and literal smart case work", () => {
  search("/no-such-folder", "", false, false, (r) => assert.equal(r.status, "Type to search"))()
  assert.ok(fuzzy("ast", "ast.ts") > fuzzy("ast", "abstop.ts"))
  assert.equal(fuzzy("xz", "hello.ts"), -Infinity)
  assert.deepEqual(matches(["abc.ABC", "xABC"], "ABC"), [
    { row: 0, col: 4 },
    { row: 1, col: 1 },
  ])
  assert.deepEqual(matches(["abc.ABC"], "."), [{ row: 0, col: 3 }])
})
const query = (root, q, content) =>
  new Promise((resolve) =>
    search(root, q, content, false, (r) => {
      if (r.status !== "Searching…") resolve(r)
    }),
  )
test("ripgrep returns real paths, UTF-16 columns and line numbers, ignoring hidden files", async (t) => {
  const { root, path } = await fixture(t)
  await writeFile(join(root, ".hidden"), "two")
  const byName = await query(root, "hlo", false)
  assert.equal(byName.items[0].path, path)
  const byContent = await query(root, "two", true)
  assert.deepEqual(
    byContent.items.map((h) => [h.path, h.row, h.col]),
    [[path, 1, 2]],
  )
  assert.deepEqual((await query(root, "--not-a-flag", true)).items, [])
})
test("cancellation does not deliver late search results", async (t) => {
  const { root } = await fixture(t)
  const events = []
  search(root, "one", true, false, (r) => events.push(r.status))()
  await new Promise((r) => setTimeout(r, 80))
  assert.deepEqual(events, ["Searching…"])
})
test("handoff uses the current session, preserves pasted text, rejects cross-session targets and uncertain receipts", async () => {
  const calls = []
  const d = "/sample",
    text = "/quit\n!ls\n@src/a"
  let sessionID = "one"
  const ctx = {
    ui: {
      router: { current: () => ({ type: "session", sessionID }) },
      panel: { current: () => ({ sessionID }) },
    },
    data: { session: { get: () => ({ location: { directory: d } }) } },
    client: {
      session: {
        prompt: async (payload) => {
          calls.push(payload)
          return { sessionID }
        },
      },
    },
  }
  await submit(ctx, "one", d, text)
  assert.deepEqual(calls, [{ sessionID: "one", text }])
  sessionID = "two"
  await assert.rejects(submit(ctx, "one", d, text), /changed/)
  await assert.rejects(submit(ctx, "two", "/other", text), /changed/)
  await assert.rejects(submit(ctx, "two", d, "  "), /Empty/)
  assert.equal(calls.length, 1)
  ctx.client.session.prompt = async () => ({ sessionID: "different" })
  await assert.rejects(submit(ctx, "two", d, text), /confirmation/)
})

test("Home waits for a question, targets the original directory and rechecks any retry", async () => {
  const location = { directory: "/start" }
  const session = { id: "fresh", location: { ...location } }
  const creates = [],
    messages = []
  const ctx = {
    location,
    ui: { model: { current: () => ({ providerID: "local", modelID: "selected", variant: "fast" }) } },
    client: {
      session: {
        create: async (request) => {
          creates.push(request)
          return session
        },
        get: async ({ sessionID }) => {
          assert.equal(sessionID, session.id)
          return session
        },
        prompt: async (request) => {
          messages.push(request)
          return messages.length === 1 ? {} : { sessionID: session.id }
        },
      },
    },
  }
  const send = homeSender(ctx, location.directory, () => true)
  await assert.rejects(send(" "), /Empty/)
  assert.equal(creates.length, 0)
  await assert.rejects(send("Explain"), /confirmation/)
  assert.deepEqual(creates, [{ location, model: { providerID: "local", id: "selected", variant: "fast" } }])
  session.location.directory = "/moved"
  await assert.rejects(send("Explain"), /Session changed/)
  session.location.directory = location.directory
  assert.equal(await send("Explain"), session.id)
  assert.equal(creates.length, 1)
  assert.deepEqual(messages, Array(2).fill({ sessionID: session.id, text: "Explain" }))
})

test("a switch away from Home during creation or a remote location prevents delivery", async () => {
  const location = { directory: "/start" }
  let focused = true,
    created = 0,
    sent = 0
  const ctx = {
    location,
    ui: { model: { current: () => undefined } },
    client: {
      session: {
        create: async () => {
          focused = false
          created++
          return { id: "fresh", location }
        },
        prompt: async () => {
          sent++
        },
      },
    },
  }
  const send = homeSender(ctx, location.directory, () => focused)
  await assert.rejects(send("question"), /Location changed/)
  focused = true
  location.workspaceID = "remote"
  await assert.rejects(send("question"), /Location changed/)
  assert.equal(created, 1)
  assert.equal(sent, 0)
})

test("opening a repo refreshes status and fetches only its configured test remote", async (t) => {
  const { execFile } = await import("node:child_process")
  const { refreshGit } = await import("../../dist/services.js")
  const { root } = await fixture(t)
  const repo = join(root, "repo")
  const { promisify } = await import("node:util")
  const run = promisify(execFile)
  const git = async (cwd, ...args) =>
    (
      await run(
        "git",
        [
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "user.name=Test",
          "-c",
          "user.email=sample@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd, env: { ...process.env, LC_ALL: "C" } },
      )
    ).stdout.trim()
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

test("preview normalises mixed line endings and excludes the overlong line", async (t) => {
  const { root, path } = await fixture(t)
  await writeFile(path, "a\r\n\nλ\r\n" + "x".repeat(16001) + "\nlast")
  const mixed = await readSource(path, root, signal())
  assert.deepEqual(mixed.lines, ["a", "", "λ"])
  assert.deepEqual(mixed.endings, ["\r\n", "\n", "\r\n"])
  assert.equal(mixed.display, "a\n\nλ")
  assert.equal(mixed.partial, true)
  await writeFile(path, "a\n\nλ\n" + "x".repeat(16001))
  const lf = await readSource(path, root, signal())
  assert.equal(lf.display, mixed.display)
  assert.deepEqual(lf.endings, ["\n", "\n", "\n"])
  await writeFile(path, "literal\r")
  const plain = await readSource(path, root, signal())
  assert.deepEqual(plain.lines, ["literal\r"])
  assert.equal(plain.display, "literal�")
})

test("unsupported previews are distinct from unsafe paths and read errors", async (t) => {
  const { root, path } = await fixture(t)
  for (const [name, content] of [
    ["paper.PDF", "%PDF-1.7"],
    ["vector.svg", "<svg/>"],
    ["image.jpeg", "image"],
    ["raw.bin", "a\0b"],
  ]) {
    const file = join(root, name)
    await writeFile(file, content)
    await assert.rejects(readSource(file, root, signal()), UnsupportedPreview)
  }
  await symlink(path, join(root, "link.pdf"))
  await writeFile(join(root, "program.exe"), "a\0b")
  for (const name of ["missing.pdf", "link.pdf", "src", "program.exe"])
    await assert.rejects(
      readSource(join(root, name), root, signal()),
      (err) => !(err instanceof UnsupportedPreview),
    )
})
