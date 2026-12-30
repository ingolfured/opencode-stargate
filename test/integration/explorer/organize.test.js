import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { readFile, writeFile, symlink } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { tempDirectory } from "../../support/temp.js"
import { bulkRename, transfer, selected } from "../../../dist/explorer/manage.js"
import { archive, children, clipboardPaths, fileList, history } from "../../../dist/explorer/organize.js"

test("cross-root batches track the allowed folder of each item and validate before moving anything", async (t) => {
  const a = await tempDirectory(t),
    b = await tempDirectory(t),
    c = await tempDirectory(t)
  const x = join(a, "one"),
    y = join(b, "two")
  await writeFile(x, "1")
  await writeFile(y, "2")
  const group = { root: a, paths: [x, y], roots: new Map([[y, b]]) }
  await assert.rejects(selected({ ...group, roots: new Map() }), /Outside/)
  await transfer({ ...group, action: "copy" }, c, c)
  assert.equal(await readFile(join(c, "two"), "utf8"), "2")
  await writeFile(join(b, "taken"), "3")
  await assert.rejects(bulkRename(group, ["new", "taken"]), /Already exists/)
  await assert.rejects(bulkRename(group, ["new", ".."]), /single/)
  await assert.rejects(bulkRename(group, ["new"]), /name/)
  assert.equal(await readFile(x, "utf8"), "1")
  await bulkRename(group, ["new", "two"])
  assert.equal(await readFile(join(a, "new"), "utf8"), "1")
  await assert.rejects(bulkRename({ root: b, paths: [y, join(b, "taken")] }, ["same", "same"]), /Duplicate/)
})
test("navigation restores the selected file and a new jump clears forward history", () => {
  const h = history()
  const a = { root: "a", selected: "a/first", expanded: [] },
    b = { ...a, root: "b" }
  h.visit(a)
  assert.deepEqual(h.go(b, -1), a)
  assert.deepEqual(h.go(a, 1), b)
  h.go(b, -1)
  h.visit(a)
  assert.equal(h.go(b, 1), undefined)
})
test("clipboard uses local URIs, including encoded newlines and spaces, and refuses other schemes", () => {
  const paths = ["/tmp/my photo", "/tmp/notes#\n.txt"]
  assert.deepEqual(clipboardPaths(fileList(paths)), paths)
  assert.deepEqual(clipboardPaths("cut\nfile:///tmp/a"), ["/tmp/a"])
  for (const value of [
    "https://host/file",
    "file://example.org/home",
    "/etc/passwd",
    "file:///",
    "file:///tmp/.git/config",
    "",
  ])
    assert.throws(() => clipboardPaths(value))
})
test("read only archive navigation ignores unsafe names and links, previews a member in memory", async (t) => {
  const root = await tempDirectory(t)
  for (const kind of ["zip", "tar"]) {
    const path = join(root, "data." + kind)
    execFileSync("python3", [
      "-c",
      `import sys,tarfile,zipfile,io
if sys.argv[1].endswith(".zip"):
 with zipfile.ZipFile(sys.argv[1],"w") as f:
  f.writestr("../unsafe","x")
  f.writestr("src/name","hello")
else:
 with tarfile.open(sys.argv[1],"w") as f:
  a=tarfile.TarInfo("src/name");a.size=5;f.addfile(a,io.BytesIO(b"hello"))
  b=tarfile.TarInfo("link");b.type=tarfile.SYMTYPE;b.linkname="src/name";f.addfile(b)`,
      path,
    ])
    const signal = new AbortController().signal
    const list = await archive(root, path, signal)
    assert.deepEqual(children(list, ""), ["src/"])
    assert.deepEqual(children(list, "src/"), ["src/name"])
    assert.deepEqual(await archive(root, path, signal, "src/name"), ["hello"])
    await assert.rejects(readFile(join(root, "src/name")))
    await assert.rejects(archive(root, path, signal, "../unsafe"))
    await symlink(path, path + ".link")
    await assert.rejects(archive(root, path + ".link", signal))
  }
})
