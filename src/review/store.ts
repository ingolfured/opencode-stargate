import { randomUUID } from "node:crypto"
import { mkdir, readFile, readlink, readdir, link, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, isAbsolute, dirname, basename } from "node:path"
import { inside } from "../common/files.js"
import { remote } from "../github/pulls.js"
import { gitReader } from "../git/status.js"
import {
  readDisk as disk,
  blobID,
  compare,
  repository,
  type Change,
  type Comparison,
  type Repo,
  type PullRef,
  type Snapshot,
} from "../git/comparison.js"
import {
  digest,
  emptyBook,
  protectedFile,
  localID,
  reviewID,
  sourceID,
  markID,
  markSource,
  type Book,
} from "./feedback.js"

const cap = 16 * 1024 * 1024
const stale = "Review changed in another window · r to reload"
const raced = "Files changed · refresh and check the review"
export function directory(repo: Repo) {
  const xdg = process.env.XDG_STATE_HOME
  const path = join(
    xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "state"),
    "opencode-stargate",
    "reviews",
    reviewID(repo),
  )
  if (inside(repo.root, path)) throw Error("Private review storage must be outside this worktree")
  return path
}
// The PR book owns the checkpoint. The branch keeps just a reference,
// leaving its own drafts, viewed marks and previous checkpoint intact.
export async function linkFixes(dir: string, book: Book, link: PullRef) {
  const id = book.snapshot?.local
  if (!id || !/^[a-f0-9]{64}$/.test(id) || basename(dir) !== book.review) return
  const local = join(dirname(dir), id)
  for (let retry = 0; ; retry++) {
    const branch = await loadBook(local, id)
    if (branch.link?.slug === link.slug && branch.link.number === link.number) return
    try {
      await writeBook(local, branch, (b) => {
        b.link = link
      })
      return
    } catch (e) {
      if (retry || !(e instanceof Error) || e.message !== stale) throw e
    }
  }
}

// Resolve the binding using local Git only. A branch name can be reused
// after a checkout, force push or change of remote.
export async function verifyFixes(repo: Repo, b: Book, signal: AbortSignal) {
  const snap = b.snapshot
  if (
    !repo.fixes ||
    !snap?.local ||
    b.review !== reviewID(repo) ||
    snap.local !== localID(repo) ||
    (await remote(repo, signal)).toLowerCase() !== repo.fixes.slug.toLowerCase()
  )
    throw Error("No matching PR checkpoint · d for local sources")
  if (repo.head !== snap.head) {
    if (!/^[0-9a-f]{40,64}$/.test(snap.head)) throw Error("Invalid checkpoint commit")
    await gitReader(repo.root, signal)("merge-base", "--is-ancestor", snap.head, repo.head).catch(() => {
      signal.throwIfAborted()
      throw Error("Branch history changed · d for local sources")
    })
  }
}
export function checkpoint(dir: string, snapshot?: Snapshot) {
  if (!snapshot) return
  if (!/^[0-9a-f-]{36}$/.test(snapshot.id) || !/^[0-9a-f]{40,64}$/.test(snapshot.tree))
    throw Error("Invalid review snapshot")
  return { snapshot, objects: join(dir, snapshot.id, "objects") }
}
async function latest(dir: string) {
  const list = await readdir(dir).catch((e) => {
    if (e.code === "ENOENT") return [] as string[]
    throw e
  })
  let n = 0
  for (const file of list) if (/^\d+\.json$/.test(file)) n = Math.max(n, parseInt(file))
  return n
}
export async function loadBook(dir: string, review: string, retry = true): Promise<Book> {
  const n = await latest(dir)
  if (!n) return emptyBook(review)
  const data = await readFile(join(dir, n + ".json"), "utf8").catch((e) => {
    if (retry && e.code === "ENOENT") return
    throw e
  })
  if (data === undefined) return loadBook(dir, review, false)
  const b = JSON.parse(data) as Book
  if (b.version !== 1 || b.review !== review || b.revision !== n) throw Error("Unsupported local review data")
  return b
}
// A complete, private file is linked into the next revision slot atomically.
// Only one window can publish a given revision. Never overwrite another draft.
export async function writeBook(dir: string, book: Book, mutate: (b: Book) => void) {
  const next = structuredClone(book)
  mutate(next)
  next.revision++
  const data = JSON.stringify(next)
  if (Buffer.byteLength(data) > 8 * 1024 * 1024) throw Error("Local review exceeds 8 MiB")
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = join(dir, randomUUID() + ".tmp")
  const dest = join(dir, next.revision + ".json")
  try {
    await writeFile(tmp, data, { flag: "wx", mode: 0o600, flush: true })
    if ((await latest(dir)) !== book.revision) throw Error(stale)
    await link(tmp, dest).catch((e) => {
      if (e.code === "EEXIST") throw Error(stale)
      throw e
    })
    if ((await latest(dir)) !== next.revision) throw Error(stale)
    if (book.revision) await rm(join(dir, book.revision + ".json"), { force: true }).catch(() => {})
    return next
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

const live = (s: Comparison) => s.scope === "branch" || s.scope === "working" || s.scope === "since"
export async function identity(s: Comparison, f: Change, signal: AbortSignal) {
  signal.throwIfAborted()
  if (s.scope === "github") {
    // A patch alone misses edits outside its context. Without both a blob
    // and a patch, limit even explicit skips to the current PR revision.
    const blob = f.patch && f.newID ? f.newID : sourceID(s)
    return digest(JSON.stringify([blob, f.previous, f.file, f.patch, f.status, f.additions, f.deletions]))
  }
  if (protectedFile(f))
    return digest(JSON.stringify([f.oldID, f.newID, f.additions, f.deletions, f.before, f.after]))
  let after = f.newID
  if (s.scope === "turn") {
    if (!f.patch) throw Error("Missing patch")
    after = digest(f.patch)
  } else if (live(s) && f.after !== "000000" && f.after !== "160000") {
    const data =
      f.after === "120000"
        ? await readlink(join(s.root, f.file), { encoding: "buffer" })
        : await disk(s.root, f.file, cap, signal)
    after = blobID(data, f.oldID)
  }
  return digest(JSON.stringify([f.previous, f.file, f.before, f.after, f.oldID, after]))
}
export async function stampsFor(s: Comparison, b: Book, signal: AbortSignal) {
  const stamps = new Map<string, string>()
  const source = sourceID(s)
  const noted = new Set(b.notes.filter((n) => n.source === source).map((n) => n.file))
  const marks = markSource(s)
  const relevant = s.files.filter((f) => b.marks[markID(marks, f.file)] || noted.has(f.file))
  let i = 0
  const worker = async () => {
    while (i < relevant.length) {
      const f = relevant[i++]
      try {
        stamps.set(f.file, await identity(s, f, signal))
      } catch {
        signal.throwIfAborted()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(relevant.length, 4) }, worker))
  return stamps
}

export function omitReason(s: Comparison) {
  if (s.problem || !s.head) return "No complete Git baseline"
  if (s.files.length > 512) return "More than 512 local paths"
  const unsafe = s.files.find(
    (f) => protectedFile(f) || f.binary || [f.before, f.after].some((m) => m === "120000" || m === "160000"),
  )
  if (unsafe) return "Sensitive, binary, linked or submodule changes"
}

// Store just a tree and changed blobs in an isolated object directory. Git
// resolves unchanged objects from the checkout, including in linked worktrees.
export async function snapshot(
  dir: string,
  working: Comparison,
  signal: AbortSignal,
  progress?: (done: number, total: number) => void,
): Promise<Snapshot> {
  const why = omitReason(working)
  if (why) throw Error(why)
  const { root, head } = working
  const id = randomUUID()
  const folder = join(dir, id)
  const objects = join(folder, "objects")
  await mkdir(objects, { recursive: true, mode: 0o700 })
  const index = join(folder, "index")
  try {
    const main = await gitReader(root, signal)("rev-parse", "--path-format=absolute", "--git-path", "objects")
    const env = {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(main.trimEnd()),
    }
    const git = gitReader(root, signal, env)
    await git("-c", "core.splitIndex=false", "read-tree", head)
    let left = cap
    const remove: string[] = [],
      add: string[] = []
    // Hash bounded batches of validated bytes. Never let Git reopen live paths,
    // follow a replacement symlink, or run a checkout's conversion filters.
    const files = working.files.filter((f) => f.status !== "D")
    for (const f of working.files) {
      if (f.previous || f.status === "D")
        remove.push("0 " + "0".repeat(head.length) + "\t" + (f.previous || f.file) + "\0")
    }
    const staging = join(folder, "batch")
    if (files.length > 1) await mkdir(staging, { mode: 0o700 })
    for (let start = 0; start < files.length; start += 32) {
      const group = files.slice(start, start + 32)
      const paths: string[] = []
      let single: Buffer | undefined
      for (const f of group) {
        signal.throwIfAborted()
        const bytes = await disk(root, f.file, left, signal)
        if (bytes.includes(0)) throw Error("Binary file in snapshot")
        left -= bytes.length
        if (group.length === 1) single = bytes
        else {
          const path = join(staging, String(paths.length))
          await writeFile(path, bytes, { mode: 0o600, signal })
          paths.push(path)
        }
      }
      const ids = (
        single
          ? await gitReader(root, signal, env, single)("hash-object", "-w", "--stdin")
          : await git("hash-object", "-w", "--no-filters", "--", ...paths)
      )
        .trim()
        .split("\n")
      if (
        ids.length !== group.length ||
        ids.some((id) => id.length !== head.length || !/^[0-9a-f]+$/.test(id))
      )
        throw Error(raced)
      group.forEach((f, i) => add.push(f.after + " " + ids[i] + "\t" + f.file + "\0"))
      progress?.(start + group.length, files.length)
    }
    if (files.length > 1) await rm(staging, { recursive: true, force: true })
    signal.throwIfAborted()
    if (remove.length || add.length)
      await gitReader(root, signal, env, Buffer.from([...remove, ...add].join("")))(
        "-c",
        "core.splitIndex=false",
        "update-index",
        "-z",
        "--index-info",
      )
    const tree = (await git("-c", "core.splitIndex=false", "write-tree")).trim()
    const value = { id, tree, head }
    const now = await repository(root, signal)
    if (now.head !== head || now.branch !== working.branch) throw Error(raced)
    const delta = await compare(now, "since", "", signal, checkpoint(dir, value))
    if (delta.problem || delta.files.length) throw Error(raced)
    await rm(index, { force: true })
    return value
  } catch (e) {
    await rm(folder, { recursive: true, force: true })
    throw e
  }
}
export async function discard(dir: string, value?: Snapshot) {
  if (value && checkpoint(dir, value)) await rm(join(dir, value.id), { recursive: true, force: true })
}
