import test from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { hostname } from "node:os"
import { join } from "node:path"
import { readFile, writeFile, mkdir, symlink } from "node:fs/promises"
import { tempDirectory } from "../support/temp.js"
import { local, refreshGit, copy, paste, openInDefaultApp } from "../../dist/services.js"
import { search } from "../../dist/search.js"
const exec = promisify(execFile)
const git = async (dir, ...args) => exec("git", args, { cwd: dir })
function env(t, key, value) {
  const previous = process.env[key]
  t.after(() => {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  })
  process.env[key] = value
}
test("verify host identity before local access", async () => {
  const host = { hostname: hostname(), pid: process.pid }
  const ctx = { client: { server: { info: async () => host } } }
  assert.equal(await local(ctx), true)
  assert.equal(await local({ ...ctx, location: { workspaceID: "external" } }), false)
  host.hostname = "other-" + hostname()
  assert.equal(await local(ctx), false)
  host.hostname = hostname()
  host.pid = Number.MAX_SAFE_INTEGER
  assert.equal(await local(ctx), false)
})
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
test(
  "clipboard backend round-trips raw text and reports write failure",
  { skip: process.platform !== "linux" },
  async (t) => {
    const bin = await tempDirectory(t)
    env(t, "WAYLAND_DISPLAY", "fake")
    env(t, "PATH", bin)
    env(t, "TEST_CLIP", join(bin, "clipboard"))
    const executable = async (name, cmd) =>
      writeFile(join(bin, name), "#!/bin/sh\n" + cmd + "\n", { mode: 0o755 })
    await executable("wl-copy", '/bin/cat > "$TEST_CLIP"')
    await executable("wl-paste", '/bin/cat "$TEST_CLIP"')
    const text = "\t🌱 hello\r\n$() -n\n"
    await copy(text)
    assert.equal(await paste(), text)
    await executable("wl-copy", "exit 1")
    await assert.rejects(copy("failure"))
  },
)
function query(dir, text, content = true, hidden = false) {
  return new Promise((resolve) =>
    search(dir, text, content, hidden, (r) => {
      if (r.status !== "Searching…") resolve(r)
    }),
  )
}
test("ripgrep honours ignore rules and a missing executable has its own state", async (t) => {
  const dir = await tempDirectory(t)
  await writeFile(join(dir, ".ignore"), "ignored.txt\n")
  await writeFile(join(dir, "ignored.txt"), "secret")
  await writeFile(join(dir, ".notes"), "secret")
  await writeFile(join(dir, "readme"), "public")
  assert.equal((await query(dir, "secret")).status, "No matches")
  assert.equal((await query(dir, "secret", true, true)).items.length, 1)
  env(t, "PATH", dir)
  const missing = await query(dir, "public")
  assert.match(missing.status, /Cannot start ripgrep/)
  assert.equal(missing.items.length, 0)
})
test("content matches use editor columns after multibyte text, not raw byte offsets", async (t) => {
  const dir = await tempDirectory(t)
  const file = join(dir, "🌱 notes.md")
  await writeFile(file, "first\n🪐 λ two\n")
  const { items } = await query(dir, "two")
  assert.equal(items.length, 1)
  assert.equal(items[0].path, file)
  assert.equal(items[0].row, 1)
  assert.equal(items[0].col, 5)
})
test("excess content hits are capped with an explicit partial-results notice", async (t) => {
  const dir = await tempDirectory(t)
  await writeFile(join(dir, "many.txt"), "needle\n".repeat(900))
  const result = await query(dir, "needle")
  assert.equal(result.items.length, 500)
  assert.match(result.status, /Limit reached/)
})
test("filename ranking survives result batches, including hidden and unusual paths", async (t) => {
  const dir = await tempDirectory(t)
  for (let i = 0; i < 1600; i += 40)
    await Promise.all(Array.from({ length: 40 }, (_, n) => writeFile(join(dir, "similar-x" + (i + n)), "")))
  await writeFile(join(dir, "x"), "")
  const result = await query(dir, "x", false)
  assert.equal(result.items.length, 500)
  assert.match(result.status, /Top 500/)
  assert.equal(result.items[0].path, join(dir, "x"))
})

test("reuse complete filename lists only within their scope and lifetime", async (t) => {
  const root = await tempDirectory(t)
  const cache = { generation: 1 }
  const find = (hidden = false) =>
    new Promise((resolve) =>
      search(
        root,
        "note",
        false,
        hidden,
        (r) => {
          if (r.status !== "Searching…") resolve(r)
        },
        cache,
      ),
    )
  await writeFile(join(root, "note"), "")
  await writeFile(join(root, ".note"), "")
  assert.equal((await find()).items.length, 1)
  const first = cache.current
  assert.equal(first.names.length, 1)
  assert.equal((await find()).items.length, 1)
  assert.equal(cache.current, first)
  assert.equal((await find(true)).items.length, 2)
  await writeFile(join(root, "note2"), "")
  cache.current.expires = 0
  assert.equal((await find(true)).items.length, 3)
  cache.current = undefined
  const pending = find()
  cache.generation++
  await pending
  assert.equal(cache.current, undefined)
})
test("cached ranking yields, supports cancellation and keeps globally best 500", async (t) => {
  const root = await tempDirectory(t)
  const names = Array.from({ length: 5000 }, (_, i) => "x" + String(5000 - i).padStart(4, "0"))
  const cache = { current: { root, hidden: false, names, expires: Infinity } }
  let updates = 0
  const stop = search(root, "x", false, false, () => updates++, cache)
  stop()
  const atStop = updates
  const final = await new Promise((resolve) =>
    search(
      root,
      "x",
      false,
      false,
      (r) => {
        if (r.status !== "Searching…") resolve(r)
      },
      cache,
    ),
  )
  assert.equal(updates, atStop)
  assert.equal(final.items.length, 500)
  assert.equal(final.items[499].path, join(root, "x0500"))
  assert.match(final.status, /5000 results/)
})
test("missing ripgrep never leaves a pending filename scan or an empty cache entry", async (t) => {
  const root = await tempDirectory(t)
  env(t, "PATH", root)
  const cache = {}
  const result = await new Promise((resolve) =>
    search(
      root,
      "file",
      false,
      false,
      (r) => {
        if (r.status !== "Searching…") resolve(r)
      },
      cache,
    ),
  )
  assert.match(result.status, /Cannot start ripgrep/)
  assert.equal(cache.current, undefined)
})
test("streamed filename search skips traversal and discards incomplete discovery", async (t) => {
  const root = await tempDirectory(t)
  env(t, "PATH", root)
  await writeFile(
    join(root, "rg"),
    "#!/bin/sh\nprintf './good.txt\\000../bad.txt\\000/bad.txt\\000./sub/../../bad.txt\\000'\nexit 2\n",
    { mode: 0o755 },
  )
  const cache = {}
  const result = await new Promise((resolve) =>
    search(
      root,
      "txt",
      false,
      false,
      (r) => {
        if (r.status !== "Searching…") resolve(r)
      },
      cache,
    ),
  )
  assert.deepEqual(
    result.items.map((x) => x.path),
    [join(root, "good.txt")],
  )
  assert.match(result.status, /Incomplete/)
  assert.equal(cache.current, undefined)
})

test("text search publishes matches while the scan runs and leaves progress unchanged without new matches", async (t) => {
  const root = await tempDirectory(t)
  env(t, "PATH", root)
  const match = {
    type: "match",
    data: {
      path: { text: "./doc.ts" },
      lines: { text: "needle\n" },
      line_number: 1,
      submatches: [{ start: 0 }],
    },
  }
  await writeFile(
    join(root, "rg"),
    "#!/bin/sh\nprintf '%s\\n' '" +
      JSON.stringify(match) +
      "'\n" +
      "/bin/sleep 0.10\nprintf '%s\\n' '{\"type\":\"end\"}'\n/bin/sleep 0.10\n",
    { mode: 0o755 },
  )
  const updates = []
  const final = await new Promise((resolve) =>
    search(root, "needle", true, false, (result) => {
      if (result.status === "Searching…") updates.push(result.items.length)
      else resolve(result)
    }),
  )
  assert.deepEqual(updates, [0, 1])
  assert.equal(final.status, "1 result")
  assert.equal(final.items[0].path, join(root, "doc.ts"))
})

test(
  "default app receives one literal file argument and refuses invalid targets",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await tempDirectory(t)
    const bin = await tempDirectory(t)
    const target = join(root, "-holiday photos & notes.pdf")
    const received = join(bin, "received")
    const handler = join(bin, "xdg-open")
    env(t, "PATH", bin)
    env(t, "STARGATE_TEST_OUTPUT", received)
    await writeFile(target, Buffer.from([0, 1, 2]))
    await writeFile(
      handler,
      '#!/bin/sh\n[ "$#" -eq 1 ] || exit 1\nprintf "%s" "$1" > "$STARGATE_TEST_OUTPUT"\n',
      { mode: 0o755 },
    )
    await assert.rejects(openInDefaultApp(target, root, AbortSignal.abort()), { name: "AbortError" })
    await openInDefaultApp(target, root)
    assert.equal(await readFile(received, "utf8"), target)
    await assert.rejects(openInDefaultApp(root, root), /regular file/)
    await assert.rejects(openInDefaultApp(received, root), /Outside/)
    const link = join(root, "linked.pdf")
    await symlink(received, link)
    await assert.rejects(openInDefaultApp(link, root), /Link skipped/)
    await writeFile(handler, "#!/bin/sh\nexit 3\n", { mode: 0o755 })
    await assert.rejects(openInDefaultApp(target, root), /default app/)
    process.env.PATH = root // The first env() call restores the original PATH.
    await assert.rejects(openInDefaultApp(target, root), /xdg-open is unavailable/)
  },
)
