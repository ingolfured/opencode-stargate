import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { constants } from "node:fs"
import {
  readFile,
  unlink,
  copyFile,
  lstat,
  mkdir,
  opendir,
  readlink,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises"
import { basename, dirname, join, relative, sep } from "node:path"
import { promisify } from "node:util"
import { inside, label, version } from "../common/files.js"

const run = promisify(execFile)
export type Batch = { root: string; paths: string[]; roots?: ReadonlyMap<string, string> }
const origin = (batch: Batch, path: string) => batch.roots?.get(path) ?? batch.root
export type Transfer = Batch & { action: "copy" | "move" }
export type Action = "file" | "folder" | "rename"

export function question(text: string, base: string, paths: string[]) {
  if (!paths.length) return text
  const names = paths.map((path) => (inside(base, path) ? relative(base, path) : path))
  return (
    text + "\n\nSelected paths (relative to the session directory unless absolute):\n" + JSON.stringify(names)
  )
}

function child(dir: string, name: string) {
  if (
    !name.trim() ||
    label(name) !== name ||
    /[\\/]/.test(name) ||
    [".", "..", ".git"].includes(name.toLowerCase())
  )
    throw Error("Enter a single file or folder name")
  return join(dir, name)
}
async function checked(root: string, path: string, directory = false) {
  if (
    !inside(root, path) ||
    (!directory && root === path) ||
    relative(root, path).split(sep).includes(".git")
  )
    throw Error("Outside the allowed folder")
  const stat = await lstat(path)
  if (stat.isSymbolicLink() || (await realpath(path)) !== path) throw Error("Links are not supported")
  if (!stat.isDirectory() && (directory || !stat.isFile())) throw Error("Invalid file or directory")
  return stat
}
async function absent(path: string) {
  const found = await lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err
  })
  if (found) throw Error("Already exists · " + basename(path))
}

export async function selected(batch: Batch) {
  const { paths } = batch
  const set = new Set(paths)
  if (!paths.length || set.size !== paths.length) throw Error("Choose distinct items")
  for (const path of paths) {
    await checked(origin(batch, path), path)
    for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir))
      if (set.has(dir)) throw Error("Select the folder or its contents, not both")
  }
}

export async function create(root: string, dir: string, name: string, folder: boolean) {
  await checked(root, dir, true)
  const dest = child(dir, name)
  if (folder) await mkdir(dest)
  else await writeFile(dest, "", { flag: "wx" })
  return dest
}

// Keep links inside a copied directory as links. Never descend through them.
async function duplicate(path: string, dest: string) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink()) return symlink(await readlink(path), dest)
  if (stat.isFile()) return copyFile(path, dest, constants.COPYFILE_EXCL)
  if (!stat.isDirectory()) throw Error("Cannot copy special file")
  await mkdir(dest, { mode: stat.mode & 0o777 })
  for await (const entry of await opendir(path))
    await duplicate(join(path, entry.name), join(dest, entry.name))
}

async function move(path: string, dest: string) {
  // rename() can overwrite a target created after preflight. Use no-clobber
  // and check the source because mv can silently skip a collision.
  if (process.platform === "win32") throw Error("No safe move helper available")
  await run("mv", process.platform === "darwin" ? ["-n", path, dest] : ["-nT", "--", path, dest])
  await absent(path)
}
export async function renameItem(root: string, path: string, name: string) {
  await checked(root, path)
  const dest = child(dirname(path), name)
  await absent(dest)
  await move(path, dest)
  return dest
}

// Validate the complete plan before the first move. Existing names,
// including swaps and cycles, are never overwritten.
export async function bulkRename(batch: Batch, names: string[]) {
  await selected(batch)
  if (names.length !== batch.paths.length) throw Error("Enter one name per item")
  const targets = new Set<string>()
  const jobs = new Map<string, string>()
  for (const [index, path] of batch.paths.entries()) {
    const dest = child(dirname(path), names[index])
    if (dest === path) continue
    if (targets.has(dest)) throw Error("Duplicate destination · " + basename(dest))
    targets.add(dest)
    await absent(dest)
    jobs.set(path, dest)
  }
  await apply({ ...batch, paths: [...jobs.keys()] }, (path) => move(path, jobs.get(path)!))
}

export async function transfer(batch: Transfer, root: string, dir: string) {
  await checked(root, dir, true)
  await selected(batch)
  const targets = new Set<string>()
  for (const path of batch.paths) {
    const dest = child(dir, basename(path))
    if (inside(path, dir)) throw Error("Cannot paste into itself")
    if (targets.has(dest)) throw Error("Duplicate destination · " + basename(path))
    targets.add(dest)
    await absent(dest)
  }
  await apply(batch, async (path) => {
    await checked(root, dir, true)
    const dest = join(dir, basename(path))
    if (batch.action === "copy") await duplicate(path, dest)
    else await move(path, dest)
  })
}
async function apply(batch: Batch, action: (path: string) => Promise<void>) {
  let done = 0
  for (const path of batch.paths) {
    try {
      await checked(origin(batch, path), path)
      await action(path)
      done++
    } catch (err) {
      const message = err instanceof Error ? err.message : "Operation failed"
      throw Error(done + "/" + batch.paths.length + " complete · " + basename(path) + " · " + message)
    }
  }
}
// Keep the identity of the actual item and its GNOME metadata. A basename or
// original path alone is ambiguous after repeated deletes of the same file.
export type Receipt = {
  root: string
  path: string
  stored: string
  info: string
  metadata: string
  identity: string
}
async function identity(path: string) {
  const stat = await lstat(path, { bigint: true })
  return stat.dev + ":" + stat.ino + ":" + stat.birthtimeNs
}
async function receipt(root: string, path: string, bin: string, id: string): Promise<Receipt> {
  const files = join(bin, "files")
  async function match(name: string) {
    const stored = join(files, name)
    const info = join(bin, "info", name + ".trashinfo")
    try {
      if ((await identity(stored)) !== id) return
      const metadata = await version(info)
      const original = /^Path=(.*)$/m.exec(await readFile(info, "utf8"))?.[1]
      if (original && decodeURIComponent(original) === path)
        return { root, path, stored, info, metadata, identity: id }
    } catch {
      // Missing or concurrently removed item. Never guess from a filename.
    }
  }
  const direct = await match(basename(path))
  if (direct) return direct
  // GIO disambiguates duplicate names. Only scan on a collision.
  for await (const item of await opendir(files)) {
    const found = await match(item.name)
    if (found) return found
  }
  throw Error("Moved to Wastebasket · restore manually in Files")
}

export async function trash(batch: Batch, undo: Receipt[] = []) {
  await selected(batch)
  const data = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  const bin = join(data, "Trash")
  const device = (await lstat(homedir())).dev
  for (const path of batch.paths) {
    if (
      process.platform !== "linux" ||
      (await lstat(path)).dev !== device ||
      inside(bin, path) ||
      inside(path, bin)
    )
      throw Error("Undo unavailable here · nothing moved")
  }
  await apply(batch, async (path) => {
    const id = await identity(path)
    await run("gio", ["trash", path])
    undo.push(await receipt(origin(batch, path), path, bin, id))
  })
}

export async function restore(undo: Receipt[]) {
  async function verify(item: Receipt) {
    await checked(item.root, dirname(item.path), true)
    await absent(item.path)
    if ((await identity(item.stored)) !== item.identity || (await version(item.info)) !== item.metadata)
      throw Error("Wastebasket item changed · check Files")
  }
  // Preflight the entire group so a known conflict restores nothing.
  for (const item of undo) await verify(item)
  while (undo.length) {
    const item = undo[undo.length - 1]
    await verify(item)
    await move(item.stored, item.path)
    undo.pop()
    // Only remove the corresponding sidecar after a successful no-clobber move.
    if ((await version(item.info)) === item.metadata) await unlink(item.info)
  }
}
