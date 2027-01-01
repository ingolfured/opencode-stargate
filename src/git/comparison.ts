import { sensitive } from "../common/files.js"
export { sensitive }
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { open, realpath, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { version, clean, inside, label, readSource, toolMissing } from "../common/files.js"
import { gitReader } from "./status.js"
import type { Context } from "@opencode/plugin/tui/context"

export const scopes = {
  branch: "All",
  committed: "Committed",
  working: "Uncommitted",
  staged: "Staged",
  turn: "Last turn",
  since: "Since last review",
  github: "GitHub PR",
} as const
export type Scope = keyof typeof scopes
export type Layout = "auto" | "split" | "unified"
export const context = 12
type Git = ReturnType<typeof gitReader>
type Client = Pick<Context["client"], "vcs" | "session">
type NativeFile = Awaited<ReturnType<Client["session"]["diff"]>>[number]
export type Change = {
  file: string
  previous?: string
  status: string
  additions: number
  deletions: number
  before?: string
  after?: string
  oldID?: string
  newID?: string
  binary?: boolean
  untracked?: boolean
  onDisk?: boolean
  patch?: string
}
export type Discussion = {
  id: string
  thread?: string
  time?: string
  author: string
  body: string
  path?: string
  line?: number
  side?: "old" | "new"
  state: string
}
export type Pull = {
  description?: string
  commitCount?: number
  cachedAt?: number
  retryAt?: number
  authenticated?: boolean
  draft?: boolean
  sameRepo: boolean
  slug: string
  number: number
  title: string
  author: string
  head: string
  branch: string
  base: string
  merge: string
  ci: string
  loadingDiscussion?: boolean
  approvals: string
  discussion: Discussion[]
  incomplete: string[]
  unresolved?: number
}
export type Snapshot = { id: string; tree: string; head: string; local?: string }
export type PullRef = Pick<Pull, "slug" | "number">
export type Repo = {
  fixes?: PullRef
  pull?: Pull
  root: string
  branch: string
  head: string
  defaultBase: string
  remote: string
  upstream?: { name: string; ahead?: number; behind?: number }
}
export type Comparison = Repo & {
  session?: string
  checkpoint?: Snapshot
  objects?: string
  scope: Scope
  base: string
  from: string
  files: Change[]
  staged: number
  local: number
  ahead?: number
  behind?: number
  problem?: string
}
const optional = (p: Promise<string>) =>
  p.then(
    (s) => s.replace(/\n$/, ""),
    () => "",
  )
const commit = (git: Git, ref: string) =>
  optional(git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}"))
const shortRef = (ref: string) => ref.replace(/^refs\/(remotes|heads)\//, "")
async function tracking(git: Git, head: string, current: string): Promise<Repo["upstream"]> {
  const ref = await optional(git("for-each-ref", "--format=%(upstream)", "refs/heads/" + current))
  if (!ref) return
  const name = shortRef(ref)
  const counts = await optional(git("rev-list", "--left-right", "--count", head + "..." + ref, "--"))
  if (!counts) return { name }
  const [ahead, behind] = counts.split(/\s+/).map(Number)
  return { name, ahead, behind }
}
export async function repository(dir: string, signal: AbortSignal): Promise<Repo> {
  const git = gitReader(dir, signal)
  const root = await optional(git("rev-parse", "--show-toplevel"))
  if (!isAbsolute(root)) {
    if (toolMissing("git")) throw Error("Install Git to review changes. Alt+E opens Explorer.")
    throw Error("No Git worktree here. Alt+E opens Explorer.")
  }
  const [head, current, master, originHead] = await Promise.all([
    commit(git, "HEAD"),
    optional(git("symbolic-ref", "--short", "HEAD")),
    commit(git, "refs/remotes/origin/master"),
    optional(git("symbolic-ref", "refs/remotes/origin/HEAD")),
  ])
  const [remote, upstream] = await Promise.all([
    current && optional(git("config", "--get", "branch." + current + ".remote")),
    head && current ? tracking(git, head, current) : undefined,
  ])
  const fallback =
    !master && !originHead && remote && remote !== "." && remote !== "origin"
      ? await optional(git("symbolic-ref", "refs/remotes/" + remote + "/HEAD"))
      : ""
  signal.throwIfAborted()
  return {
    root,
    head,
    branch: current || "detached " + head.slice(0, 8),
    defaultBase: master ? "origin/master" : shortRef(originHead || fallback),
    remote: remote || "origin",
    upstream,
  }
}

export async function branches(root: string, query: string, client: Client, signal: AbortSignal) {
  try {
    const result = await client.vcs.branch.list(
      { location: { directory: root }, search: query, limit: 100 },
      { signal },
    )
    if (result.data?.length) return result.data
  } catch {
    signal.throwIfAborted()
  }
  const names = await gitReader(root, signal)(
    "for-each-ref",
    "--format=%(refname:lstrip=2)",
    "refs/heads",
    "refs/remotes",
  )
  return names
    .split("\n")
    .filter((s) => s && !s.endsWith("/HEAD") && s.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 100)
}

// For net working-tree comparisons, teach a disposable index about new files.
// Never write to the user's index, object store or worktree. Git can then see
// both an unstaged move and a staged deletion followed by a replacement.
async function withNewFiles(
  root: string,
  signal: AbortSignal,
  files: string[],
  read: (git: Git) => Promise<string>,
  extra?: string,
) {
  const git = gitReader(
    root,
    signal,
    extra ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(extra) } : {},
  )
  if (!files.length) return read(git)
  const tmp = await mkdtemp(join(tmpdir(), "stargate-review-"))
  try {
    const index = join(tmp, "index")
    const objects = join(tmp, "objects")
    const list = join(tmp, "paths")
    const [original, db] = await Promise.all(
      ["index", "objects"].map((name) => git("rev-parse", "--path-format=absolute", "--git-path", name)),
    )
    await mkdir(objects)
    await copyFile(original.replace(/\n$/, ""), index).catch((e) => {
      if (e.code !== "ENOENT") throw e
    })
    await writeFile(list, files.join("\0") + "\0")
    const alternate = gitReader(root, signal, {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [db.replace(/\n$/, ""), ...(extra ? [extra] : [])]
        .map((p) => JSON.stringify(p))
        .join(":"),
    })
    await alternate(
      "-c",
      "core.splitIndex=false",
      "add",
      "--intent-to-add",
      "--pathspec-file-nul",
      "--pathspec-from-file=" + list,
    )
    return await read(alternate)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
const flags = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--find-renames",
  "-l500",
  "--ignore-submodules=dirty",
]
const range = (scope: Scope, from: string, head: string) => [
  ...(scope === "staged" ? ["--cached"] : []),
  ...(from ? [from] : []),
  ...(scope === "committed" ? [head] : []),
]
const tooMany = "Too many changes for one review. Choose a narrower source with d."
export function changes(data: string, untracked: Set<string>, uncertain?: Change[]) {
  const fields = data.split("\0")
  const files: Change[] = []
  let i = 0
  while (fields[i]?.startsWith(":")) {
    const [before, after, oldID, newID, code] = fields[i++].slice(1).split(" ")
    const previous = code.startsWith("R") ? fields[i++] : undefined
    const file = fields[i++]
    if (!file || file.includes("\uFFFD") || previous?.includes("\uFFFD")) throw Error("Unreadable Git path")
    files.push({
      file,
      previous,
      status: code[0],
      before,
      after,
      oldID,
      newID,
      additions: 0,
      deletions: 0,
      untracked: untracked.has(file),
    })
    if (files.length > 10000) throw Error(tooMany)
  }
  for (const row of files) {
    const stat = fields[i++] ?? ""
    const a = stat.indexOf("\t"),
      b = stat.indexOf("\t", a + 1)
    const file = stat.slice(b + 1)
    const name = file || fields[i++]
    // Git can report a stale index entry only in --raw, with no
    // --numstat record. Never omit one until its disk bytes are verified.
    if (
      uncertain &&
      row.status === "M" &&
      row.before === row.after &&
      row.after?.startsWith("100") &&
      (!file || file !== row.file)
    ) {
      i -= file ? 1 : 2
      uncertain.push(row)
      continue
    }
    if (a < 0 || b < 0 || name !== (row.previous ?? row.file) || (!file && fields[i++] !== row.file))
      throw Error("Git returned inconsistent file counts. Press r to retry.")
    if (stat.startsWith("-")) row.binary = true
    else {
      row.additions = Number(stat.slice(0, a))
      row.deletions = Number(stat.slice(a + 1, b))
    }
  }
  return files
}

export async function compare(
  repo: Repo,
  scope: Scope,
  selected: string,
  signal: AbortSignal,
  saved?: { snapshot: Snapshot; objects: string },
): Promise<Comparison> {
  if (scope === "github" || repo.pull) throw Error("Choose a local comparison first")
  const { root, head } = repo
  const git = gitReader(root, signal)
  const base = selected || repo.defaultBase
  const state: Comparison = { ...repo, scope, base, from: head, files: [], staged: 0, local: 0 }
  if (scope === "since") {
    if (!saved) return { ...state, problem: "No review snapshot available. Press d for All." }
    state.checkpoint = saved.snapshot
    state.objects = saved.objects
    state.from = saved.snapshot.tree
  }
  const needsBase = scope === "branch" || scope === "committed"
  if (needsBase) {
    if (!head) return { ...state, problem: "No commits yet. Use d → More for Uncommitted." }
    const tip = base && (await commit(git, selected ? base : "refs/remotes/" + base))
    if (!tip)
      return {
        ...state,
        problem:
          (base ? label(base) + " is unavailable." : "No default base found.") +
          " Press B to choose a branch or d → More for Uncommitted.",
      }
    const [fork, distance] = await Promise.all([
      optional(git("merge-base", "--all", tip, head)),
      optional(git("rev-list", "--left-right", "--count", head + "..." + tip)),
    ])
    if (!fork || fork.includes("\n"))
      return {
        ...state,
        problem:
          (fork ? "Multiple merge bases." : "No common ancestor available.") + " Press B to change base.",
      }
    state.from = fork
    if (distance) [state.ahead, state.behind] = distance.split(/\s+/).map(Number)
  }
  const disk = scope === "branch" || scope === "working" || scope === "since"
  if (!head && scope === "working") state.from = (await git("hash-object", "-t", "tree", "/dev/null")).trim()
  const status = await git(
    "status",
    "--porcelain=v1",
    "--no-renames",
    "-z",
    disk ? "--untracked-files=all" : "--untracked-files=normal",
  )
  const extras = new Set<string>()
  const onDisk = new Set<string>()
  for (const item of status.split("\0")) {
    if (!item) continue
    if (scope === "branch") onDisk.add(item.slice(3))
    const code = item.slice(0, 2)
    if (scope !== "committed" && (/U/.test(code) || code === "AA" || code === "DD"))
      return { ...state, problem: "Merge conflict in " + label(item.slice(3)) + ". Resolve it and press r." }
    if (code === "??") {
      if (!disk) {
        state.local++
        continue
      }
      if (item.endsWith("/")) continue
      if (item.includes("\uFFFD")) throw Error("Unreadable Git path")
      extras.add(item.slice(3))
    } else if (code[0] !== " ") state.staged++
    if (++state.local > 10000 && disk) throw Error(tooMany)
  }
  const data = await withNewFiles(
    root,
    signal,
    [...extras],
    (g) =>
      g("diff", ...flags, "--raw", "--no-abbrev", "--numstat", "-z", ...range(scope, state.from, head), "--"),
    state.objects,
  )
  signal.throwIfAborted()
  const uncertain: Change[] = []
  state.files = changes(data, extras, disk ? uncertain : undefined)
  if (onDisk.size) for (const f of state.files) if (onDisk.has(f.file)) f.onDisk = true
  if (uncertain.length) {
    for (const f of uncertain) {
      const bytes = await readDisk(root, f.file, 16 * 1024 * 1024, signal)
      if (blobID(bytes, f.oldID) !== f.oldID) throw Error("File changed · r to retry")
    }
    const omit = new Set(uncertain)
    state.files = state.files.filter((f) => !omit.has(f))
  }
  return state
}

const fromNative = (item: NativeFile): Change => ({
  file: item.file,
  patch: item.patch,
  additions: item.additions,
  deletions: item.deletions,
  status: { added: "A", deleted: "D", modified: "M" }[item.status],
})
export async function lastTurn(
  repo: Repo,
  client: Client,
  id: string | undefined,
  signal: AbortSignal,
): Promise<Comparison> {
  const files = id ? (await client.session.diff({ sessionID: id, context }, { signal })).map(fromNative) : []
  return {
    ...repo,
    scope: "turn",
    session: id,
    base: "",
    from: "",
    files,
    staged: 0,
    local: 0,
    problem: files.length
      ? undefined
      : id
        ? "No last-turn diff available. Press d to change source."
        : "Last turn needs a session. Press d to change source.",
  }
}

function special(row: Change) {
  if (sensitive(row.file) || (row.previous && sensitive(row.previous)))
    return "Sensitive path · preview hidden"
  if ([row.before, row.after].includes("120000")) return "Symbolic link · target not opened"
  if ([row.before, row.after].includes("160000")) return "Submodule · pointer changed"
  if (row.binary) return "Binary file · no text patch"
}

// /diff's public batch API supplies normal patches. Large changesets, Git
// text converters, and capped or renamed entries use literal, per-file Git.
export async function nativePatches(state: Comparison, client: Client, signal: AbortSignal) {
  const { scope, root, files } = state
  if (
    scope === "staged" ||
    scope === "since" ||
    scope === "turn" ||
    scope === "github" ||
    !files.length ||
    files.length > 128 ||
    files.some((f) => special(f) || f.file.startsWith(":")) ||
    files.reduce((n, f) => n + f.additions + f.deletions, 0) > 6000
  )
    return
  try {
    const git = gitReader(root, signal)
    if (await optional(git("config", "--get-regexp", "^diff\\..*\\.textconv$"))) return
    const result = await client.vcs.diff(
      {
        location: { directory: root },
        mode: scope,
        ...(scope === "working" ? {} : { base: state.from }),
        untracked: "files",
        context,
      },
      { signal },
    )
    const batch = new Map(result.data.map((item) => [item.file, item]))
    for (const f of files) {
      const item = batch.get(f.file)
      if (
        !f.previous &&
        item?.patch &&
        item.additions === f.additions &&
        item.deletions === f.deletions &&
        /^@@ /m.test(item.patch)
      )
        f.patch = item.patch
    }
  } catch {
    signal.throwIfAborted()
  }
}

export type Preview = { text: string; message?: string }
const note = (message: string): Preview => ({ text: "", message })
export async function detail(
  state: Comparison,
  row: Change,
  full: boolean,
  signal: AbortSignal,
): Promise<Preview> {
  const { scope, root, from, head } = state
  const why = special(row)
  if (why) return note(why)
  if (scope === "github" && (full || !row.patch))
    return note(
      row.previous && !row.additions && !row.deletions
        ? "Renamed without text changes"
        : "GitHub patch unavailable · binary or limited preview",
    )
  const git = gitReader(
    root,
    signal,
    state.objects ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(state.objects) } : {},
  )
  const file = row.file
  const deleted = row.status === "D"
  if (full) {
    if (scope === "turn") return note("Only the patch is available for Last turn")
    if (!deleted && (scope === "branch" || scope === "working" || scope === "since")) {
      const path = resolve(root, file)
      if (!inside(root, path)) return note("Outside the worktree")
      const data = await readSource(path, root, signal, 256 * 1024)
      return {
        text: data.display,
        message: data.partial ? "Partial file" : data.display ? undefined : "Empty file",
      }
    }
    const ref = deleted ? from : scope === "committed" ? head : ""
    const text = await git("show", "--no-textconv", "--no-ext-diff", ref + ":" + file)
    if (text.includes("\0")) return note("Binary file")
    return {
      text: clean(text.slice(0, 256 * 1024)),
      message: text.length > 256 * 1024 ? "Partial file" : text ? undefined : "Empty file",
    }
  }
  if (row.additions + row.deletions === 0 && scope !== "turn") {
    if (row.previous) return note("Renamed without text changes")
    if (row.before !== row.after && row.status === "M")
      return note("File mode changed · " + row.before + " → " + row.after)
    return note("No changed lines · empty file or metadata change")
  }
  const large = () =>
    note(
      scope === "turn" || scope === "github"
        ? "Large patch · preview limited"
        : "Large patch · f to read the file",
    )
  if (row.additions + row.deletions > 3000) return large()
  let patch = row.patch
  if (!patch && scope !== "turn") {
    const paths = row.previous ? [row.previous, file] : [file]
    // A Git pathspec also matches descendants. Check the literal path(s)
    // from the same invocation, even if only one replacement child remains.
    const [header, body] = (
      await withNewFiles(
        root,
        signal,
        row.untracked ? [file] : [],
        (g) =>
          g(
            "diff",
            ...flags,
            "--diff-filter=" + row.status,
            "--raw",
            "-z",
            "--patch",
            "--unified=" + context,
            ...range(scope, from, head),
            "--",
            ...paths,
          ),
        state.objects,
      )
    ).split("\0\0", 2)
    if (header.slice(header.indexOf("\0") + 1) === paths.join("\0")) patch = body
  }
  if (!patch || patch.includes("\ndiff --git ") || !/^@@ /m.test(patch))
    return note("Patch unavailable · r retry")
  if (patch.length > 256 * 1024 || patch.split("\n").some((line) => line.length > 16000)) return large()
  if (scope === "github") {
    // GitHub supplies hunk text. Exclude the two synthetic file headers.
    const body = patch.slice(patch.indexOf("@@ "))
    if (
      (body.match(/^\+/gm)?.length ?? 0) !== row.additions ||
      (body.match(/^-/gm)?.length ?? 0) !== row.deletions
    )
      return note("GitHub patch unavailable · partial diff")
  }
  return { text: clean(patch.replace(/\r\n/g, "\n")) }
}

const raced = "Files changed · refresh and check the review"
export async function readDisk(root: string, file: string, limit: number, signal: AbortSignal) {
  const path = resolve(root, file)
  if (!inside(root, path) || (await realpath(path)) !== path) throw Error(raced)
  const id = await version(path)
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const { size } = await fd.stat()
    if (size > limit) throw Error("Snapshot exceeds 16 MiB")
    const data = Buffer.allocUnsafe(size)
    let pos = 0
    while (pos < size) {
      signal.throwIfAborted()
      const { bytesRead } = await fd.read(data, pos, size - pos, pos)
      if (!bytesRead) throw Error(raced)
      pos += bytesRead
    }
    if (id !== (await version(path))) throw Error(raced)
    return data
  } finally {
    await fd.close()
  }
}

export function blobID(data: Buffer, id?: string) {
  return createHash(id?.length === 64 ? "sha256" : "sha1")
    .update("blob " + data.length + "\0")
    .update(data)
    .digest("hex")
}
