import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { search } from "../../../dist/common/search.js"
import { env } from "../../support/env.js"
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
  assert.match(missing.status, /Install ripgrep \(rg\)/)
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
  assert.match(result.status, /Install ripgrep \(rg\)/)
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
