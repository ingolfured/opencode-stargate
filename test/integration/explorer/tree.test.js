import test from "node:test"
import assert from "node:assert/strict"
import { mkdir, writeFile, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { createRoot } from "solid-js"
import { treeState } from "../../../dist/explorer/tree.js"
import { directory, folderHint, readSource, limit } from "../../../dist/common/files.js"
import { tempDirectory } from "../../support/temp.js"

async function setup(t) {
  const base = await tempDirectory(t)
  const parent = join(base, "dir"),
    sub = join(parent, "nested"),
    file = join(sub, "file.ts")
  await mkdir(sub, { recursive: true })
  await writeFile(file, "hello")
  await writeFile(join(base, ".env"), "")
  await writeFile(join(base, "plan.md"), "")
  const messages = []
  const tree = createRoot((dispose) => {
    t.after(dispose)
    return treeState(base, undefined, (message) => messages.push(message))
  })
  await tree.change(base)
  return { tree, base, parent, sub, file, messages }
}
test("reveal expands collapsed ancestors and selects the requested file", async (t) => {
  const { tree, file, sub, parent } = await setup(t)
  assert.equal(tree.rows().length, 2)
  assert.equal(await tree.reveal(file), true)
  assert.equal(tree.current().path, file)
  assert.equal(tree.index(), 2)
  await tree.toggle(parent)
  assert.equal(tree.rows().length, 2)
  await tree.toggle(parent)
  assert.equal(tree.current().path, file)
  assert.ok(tree.expanded().has(sub))
})
test("refresh resolves selection by path even when another file changes row indices", async (t) => {
  const { tree, file, base } = await setup(t)
  await tree.reveal(file)
  await mkdir(join(base, "aardvark"))
  await tree.refresh()
  assert.equal(tree.current().path, file)
  assert.equal(tree.index(), 3)
  await rm(file)
  await tree.refresh()
  assert.equal(tree.current().path, tree.rows()[0].path)
  assert.equal(tree.selection(), tree.current().path)
})
test("dotfile visibility and bounded tree navigation preserve the current file", async (t) => {
  const { tree, file } = await setup(t)
  await tree.reveal(file)
  await tree.dotfiles()
  assert.equal(tree.hidden(), true)
  assert.equal(tree.current().path, file)
  assert.ok(tree.rows().some((row) => row.name === ".env"))
  tree.move(999)
  assert.equal(tree.current().name, "plan.md")
  tree.move(-99)
  assert.equal(tree.index(), 0)
})
test("a missing saved root falls back to the session directory with a notice", async (t) => {
  const { tree, base, messages } = await setup(t)
  await tree.change(join(base, "missing"))
  assert.equal(tree.root(), base)
  assert.equal(tree.loading(), false)
  assert.match(messages.at(-1), /back at session root/)
})
test("changing roots cancels a stale reveal and preserves the new selection", async (t) => {
  const { tree, file, parent, sub } = await setup(t)
  const pending = tree.reveal(file)
  await tree.change(parent)
  assert.equal(await pending, false)
  assert.equal(tree.current().path, sub)
  assert.equal(await tree.reveal(join(parent, "..", "plan.md")), false)
  assert.equal(tree.root(), parent)
  assert.equal(tree.loading(), false)
})
test("saved expanded folders restore in depth order, never crossing directory symlinks", async (t) => {
  const { tree, base, sub, parent, file } = await setup(t)
  const link = join(base, "loop")
  await symlink(base, link)
  await tree.change(base, [sub, link, parent], file)
  assert.equal(tree.current().path, file)
  assert.equal(await tree.reveal(join(link, "dir", "nested", "file.ts")), false)
  assert.ok(!tree.expanded().has(link))
})
test("a stale collapsed subtree can be revealed again after files are added", async (t) => {
  const { tree, parent } = await setup(t)
  await tree.toggle(parent)
  await tree.toggle(parent)
  const added = join(parent, "new.ts")
  await writeFile(added, "new")
  await tree.refresh()
  assert.equal(await tree.reveal(added), true)
  assert.equal(tree.current().path, added)
})
test("large folders paint early, sort naturally across batches, and can be cancelled", async (t) => {
  const dir = await tempDirectory(t)
  for (let i = 0; i < 4100; i += 50)
    await Promise.all(Array.from({ length: 50 }, (_, n) => writeFile(join(dir, "f" + (i + n)), "")))
  const progress = []
  const rows = await directory(dir, false, new AbortController().signal, (items) =>
    progress.push(items.length),
  )
  assert.deepEqual(progress, [256])
  assert.equal(rows.length, 4100)
  assert.ok(rows.every((item, i) => item.name === "f" + i))
  const controller = new AbortController()
  assert.deepEqual(await directory(dir, false, controller.signal, () => controller.abort()), [])
})
test("empty, clipped and cancelled reads preserve complete logical lines only", async (t) => {
  const { base, file } = await setup(t)
  const c = new AbortController()
  await writeFile(file, "")
  assert.deepEqual((await readSource(file, base, c.signal)).lines, [""])
  await writeFile(file, ("x".repeat(1023) + "\n").repeat(limit / 1024) + "clipped")
  const result = await readSource(file, base, c.signal)
  assert.equal(result.partial, true)
  assert.equal(result.lines.length, 1024)
  assert.ok(!result.display.includes("clipped"))
  await writeFile(file, "x".repeat(limit + 1))
  await assert.rejects(readSource(file, base, c.signal), /exceeds/)
  c.abort()
  await assert.rejects(readSource(file, base, c.signal), { name: "AbortError" })
})
test("file links and links through outside ancestors are refused", async (t) => {
  const { base, file } = await setup(t)
  const other = await tempDirectory(t)
  await symlink(file, join(base, "alias"))
  await symlink(other, join(base, "external"))
  await writeFile(join(other, "outside"), "outside")
  const read = (name) => readSource(join(base, name), base, new AbortController().signal)
  await assert.rejects(read("alias"), /Link/)
  await assert.rejects(read("external/outside"), /Outside/)
  await assert.rejects(read("dir"), /regular file/)
})

test("a slow search result cannot steal a newer tree selection", async (t) => {
  const { tree, file } = await setup(t)
  const pending = tree.reveal(file)
  tree.move(1)
  assert.equal(await pending, false)
  assert.equal(tree.current().name, "plan.md")
})
test("a newly created folder is revealed from a stale root listing", async (t) => {
  const { tree, base } = await setup(t)
  const folder = join(base, "just-created")
  const file = join(folder, "file.ts")
  await mkdir(folder)
  await writeFile(file, "new")
  assert.equal(await tree.reveal(file), true)
  assert.equal(tree.current().path, file)
})
test("only reuse an unchanged root listing, refresh and hidden toggles bypass it", async (t) => {
  const root = await tempDirectory(t)
  await writeFile(join(root, "a"), "")
  await writeFile(join(root, ".secret"), "")
  const list = (hidden = false, mode = "restore") =>
    directory(root, hidden, new AbortController().signal, undefined, mode)
  const first = await list()
  assert.equal(first, await list())
  assert.notEqual(first, await list(false, "refresh"))
  assert.equal((await list(true)).length, 2)
  assert.equal((await list()).length, 1)
  await writeFile(join(root, "b"), "")
  assert.equal((await list()).length, 2)
})

test("folder hints never present hidden, inaccessible or cancelled entries as empty", async (t) => {
  const root = await tempDirectory(t)
  const path = join(root, "visible")
  const hint = (hidden = false) => folderHint(root, hidden, new AbortController().signal)
  assert.equal(await hint(), "empty")
  assert.equal(await folderHint(root, false, AbortSignal.abort()), undefined)
  assert.equal(await folderHint(path, false, new AbortController().signal), undefined)
  await writeFile(join(root, ".env"), "")
  assert.equal(await hint(), "filtered")
  assert.equal(await hint(true), undefined)
  await mkdir(path)
  assert.equal(await hint(), undefined)
  await symlink(path, join(root, "alias"))
  assert.equal(await folderHint(join(root, "alias"), false, new AbortController().signal), undefined)
})

test("refresh respects a folder collapsed while directories are loading", async (t) => {
  const { tree, parent } = await setup(t)
  await tree.toggle(parent)
  const refreshing = tree.refresh()
  await tree.toggle(parent)
  await refreshing
  assert.equal(tree.expanded().has(parent), false)
})
