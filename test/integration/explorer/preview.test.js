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
} from "../../../dist/common/files.js"
import { fuzzy, matches, search } from "../../../dist/common/search.js"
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
