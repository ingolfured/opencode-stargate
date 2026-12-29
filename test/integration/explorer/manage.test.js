import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { readFile, readlink, unlink, mkdir, symlink, writeFile } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import {
  create,
  renameItem,
  transfer,
  selected,
  trash,
  restore,
  question,
} from "../../../dist/explorer/manage.js"

test("prompt provides only quoted paths, even outside the session", () => {
  assert.equal(question("ask", "/work", []), "ask")
  const result = question("ask", "/work", ['/work/a "note"', "/work/src", "/work2/a\nb"])
  assert.deepEqual(JSON.parse(result.split("\n").at(-1)), ['a "note"', "src", "/work2/a\nb"])
})

test("copy a directory without following links, move a batch, rename literally", async (t) => {
  const root = await tempDirectory(t)
  const dir = await create(root, root, "folder", true)
  const dest = await create(root, root, "target", true)
  const file = await create(root, dir, "hello", false)
  await writeFile(file, "original")
  await symlink("..", join(dir, "back"))
  await transfer({ action: "copy", root, paths: [dir] }, root, dest)
  assert.equal(await readFile(join(dest, "folder", "hello"), "utf8"), "original")
  assert.equal(await readlink(join(dest, "folder", "back")), "..")
  const other = await create(root, dir, "-report & notes", false)
  await transfer({ action: "move", root, paths: [file, other] }, root, dest)
  await assert.rejects(readFile(file), { code: "ENOENT" })
  await assert.rejects(renameItem(root, join(dest, "hello"), "-report & notes"), /Already exists/)
  const renamed = await renameItem(root, join(dest, "hello"), "new & name")
  assert.equal(await readFile(renamed, "utf8"), "original")
})

test("preflight prevents partial collisions, duplicates, escape and recursive paste", async (t) => {
  const root = await tempDirectory(t)
  const dir = await create(root, root, "source", true)
  const dest = await create(root, root, "target", true)
  const first = await create(root, dir, "a", false)
  const second = await create(root, dir, "b", false)
  const conflict = await create(root, dest, "b", false)
  await writeFile(conflict, "keep")
  const put = (paths, to = dest) => transfer({ root, paths, action: "move" }, root, to)
  await assert.rejects(put([first, second]), /Already exists/)
  assert.equal(await readFile(first, "utf8"), "")
  assert.equal(await readFile(conflict, "utf8"), "keep")
  await assert.rejects(put([dir], dir), /itself/)
  await assert.rejects(put([first, dir]), /both/)
  await assert.rejects(put([second, conflict], root), /Duplicate destination/)
  await assert.rejects(put([first, first]), /distinct/)
  await assert.rejects(put([root]), /Outside/)
  await assert.rejects(put([first], first), /Invalid/)
  await assert.rejects(create(root, dir, "a", false), { code: "EEXIST" })
  for (const bad of ["../out", "a/b", ".git", ".", "..", "x\ny", " "])
    await assert.rejects(create(root, root, bad, false), /single/)
  const link = join(root, "link")
  await symlink(dir, link)
  await assert.rejects(create(root, link, "a", false), /Links/)
  await assert.rejects(selected({ root, paths: [join(link, "a")] }), /Links/)
})

async function wastebasket(t) {
  const root = await tempDirectory(t)
  const data = join(root, "data")
  await mkdir(data)
  for (const [key, value] of [
    ["HOME", root],
    ["XDG_DATA_HOME", data],
  ]) {
    const old = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (old === undefined) delete process.env[key]
      else process.env[key] = old
    })
  }
  return root
}

test("trash never falls back to permanent deletion when the helper fails", async (t) => {
  const root = await wastebasket(t)
  const file = await create(root, root, "keep", false)
  const prev = process.env.PATH
  try {
    process.env.PATH = root
    await assert.rejects(trash({ root, paths: [file] }), /0\/1 complete/)
    assert.equal(await readFile(file, "utf8"), "")
  } finally {
    process.env.PATH = prev
  }
})

test("undo restores only the last batch, including folders and reused names, without overwriting", async (t) => {
  const root = await wastebasket(t)
  const file = join(root, "a % & λ.txt")
  await writeFile(file, "old")
  const old = []
  await trash({ root, paths: [file] }, old)
  await writeFile(file, "latest")
  const folder = await create(root, root, "folder", true)
  await writeFile(join(folder, "nested"), "child")
  const batch = []
  await trash({ root, paths: [file, folder] }, batch)
  assert.equal(batch.length, 2)
  await writeFile(file, "replacement")
  await assert.rejects(restore(batch), /Already exists/)
  assert.equal(await readFile(file, "utf8"), "replacement")
  await assert.rejects(readFile(join(folder, "nested")), { code: "ENOENT" })
  await unlink(file)
  await restore(batch)
  assert.equal(batch.length, 0)
  assert.equal(await readFile(file, "utf8"), "latest")
  assert.equal(await readFile(join(folder, "nested"), "utf8"), "child")
  assert.equal(await readFile(old[0].stored, "utf8"), "old")
  await assert.rejects(trash({ root, paths: [old[0].stored] }), /nothing moved/)
})

test("undo refuses a replaced wastebasket item", async (t) => {
  const root = await wastebasket(t)
  const file = await create(root, root, "trial", false)
  const items = []
  await trash({ root, paths: [file] }, items)
  await renameItem(root, items[0].stored, "displaced")
  await writeFile(items[0].stored, "wrong item")
  await assert.rejects(restore(items), /changed/)
  await assert.rejects(readFile(file), { code: "ENOENT" })
})
