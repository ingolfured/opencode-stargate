import { constants } from "node:fs"
import { lstat, open, opendir, realpath } from "node:fs/promises"
import { basename, extname, join, relative, sep } from "node:path"

export type Entry = { path: string; name: string; folder: boolean; link: boolean }
export type Row = Entry & { depth: number }
export type Source = {
  path: string
  lines: string[]
  endings: string[]
  language?: string
  partial: boolean
  version: string
  display: string
}
export const limit = 1024 * 1024
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
// Strip terminal controls from previews, preserving the original bytes for copying.
// oxlint-disable-next-line no-control-regex
export const clean = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "�")
export const label = (s: string) => clean(s).replace(/[\n\t]/g, " ")
export const short = (s: string, n: number) =>
  s.length <= n
    ? s
    : s.slice(0, Math.max(0, Math.floor(n * 0.3))) + "…" + s.slice(-Math.max(1, n - Math.floor(n * 0.3) - 1))
export function inside(root: string, file: string) {
  const rel = relative(root, file)
  return rel !== ".." && !rel.startsWith(".." + sep) && join(root, rel) === file
}
const languages: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  jsx: "javascript",
  js: "javascript",
  cjs: "javascript",
  mjs: "javascript",
  json: "json",
  jsonc: "json",
  py: "python",
  pyi: "python",
  rb: "ruby",
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cs: "c_sharp",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  toml: "toml",
  md: "markdown",
  mdx: "markdown",
  html: "html",
  vue: "vue",
  css: "css",
  scss: "scss",
  sql: "sql",
  lua: "lua",
  php: "php",
  yaml: "yaml",
  yml: "yaml",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  zig: "zig",
}
export function extension(file: string) {
  return extname(file).slice(1).toLowerCase()
}
export function language(file: string) {
  if (basename(file) === "Dockerfile") return "dockerfile"
  const ext = extension(file)
  return Object.hasOwn(languages, ext) ? languages[ext] : undefined
}
export function icon(file: string) {
  switch (language(file)) {
    case "typescript":
    case "tsx":
      return "TS"
    case "javascript":
      return "JS"
    case "python":
      return "Py"
    case "markdown":
      return "¶ "
    case "json":
      return "{}"
    case "bash":
      return "$ "
    case "rust":
      return "Rs"
    case "html":
      return "<>"
    default:
      return (extension(file).slice(0, 2).toUpperCase() || "·").padEnd(2)
  }
}
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
function compare(a: Entry, b: Entry) {
  return Number(b.folder) - Number(a.folder) || order.compare(a.name, b.name)
}
// Bound each sorting pass so an enormous directory never monopolises input.
async function sort(entries: Row[], signal: AbortSignal) {
  const step = 2048
  if (entries.length <= step) return entries.sort(compare)
  let sorted: Row[] = []
  for (let i = 0; i < entries.length && !signal.aborted; i += step) {
    sorted.push(...entries.slice(i, i + step).sort(compare))
    await pause()
  }
  for (let width = step; width < entries.length && !signal.aborted; width *= 2) {
    const merged: Row[] = []
    for (let start = 0; start < entries.length; start += width * 2) {
      const mid = Math.min(start + width, entries.length),
        end = Math.min(mid + width, entries.length)
      let a = start,
        b = mid
      while (a < mid || b < end) {
        merged.push(b >= end || (a < mid && compare(sorted[a], sorted[b]) <= 0) ? sorted[a++] : sorted[b++])
        if (merged.length % 4096 === 0) {
          await pause()
          if (signal.aborted) return []
        }
      }
    }
    sorted = merged
  }
  return sorted
}
// Retain at most one root listing. Only reopens can reuse it, after checking
// directory identity and nanosecond timestamps. Explicit refresh bypasses it.
let expiry: ReturnType<typeof setTimeout> | undefined
let listing: { key: string; rows: Row[]; expires: number } | undefined
export async function directory(
  path: string,
  hidden: boolean,
  signal: AbortSignal,
  progress?: (entries: Row[]) => void,
  mode?: "restore" | "refresh",
) {
  const list: Row[] = []
  const stat = await lstat(path, { bigint: true })
  if (stat.isSymbolicLink()) throw Error("Link skipped")
  const key = [stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs, hidden, path].join(":")
  if (mode === "restore" && !signal.aborted && listing?.key === key && listing.expires > performance.now())
    return listing.rows
  if (mode) {
    clearTimeout(expiry)
    listing = undefined
  }
  let chars = 0
  const prefix = path.endsWith(sep) ? path : path + sep
  const dir = await opendir(path, { bufferSize: 256 })
  for await (const ent of dir) {
    if (signal.aborted) break
    if (ent.name === ".git" || (!hidden && ent.name.startsWith("."))) continue
    chars += prefix.length + ent.name.length
    list.push({
      depth: 0,
      name: ent.name,
      path: prefix + ent.name,
      folder: ent.isDirectory(),
      link: ent.isSymbolicLink(),
    })
    if (list.length === 256) progress?.(list.slice().sort(compare))
    if (list.length % 1024 === 0) await pause()
  }
  if (signal.aborted) return []
  const rows = await sort(list, signal)
  if (mode && !signal.aborted && rows.length <= 100000 && chars <= 12 * 1024 * 1024) {
    clearTimeout(expiry)
    listing = { key, rows, expires: performance.now() + 30000 }
    expiry = setTimeout(() => {
      listing = undefined
    }, 30000)
    expiry.unref()
  }
  return rows
}
export function flatten(root: string, folders: Map<string, Entry[]>, expanded: Set<string>) {
  const out: Row[] = []
  function walk(path: string, depth: number) {
    for (const item of folders.get(path) ?? []) {
      out.push({ ...item, depth })
      if (item.folder && expanded.has(item.path)) walk(item.path, depth + 1)
    }
  }
  walk(root, 0)
  return out
}
export async function version(path: string) {
  const stat = await lstat(path)
  if (!stat.isFile()) throw Error(stat.isSymbolicLink() ? "Link skipped" : "Not a regular file")
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":")
}
export async function readSource(path: string, root: string, signal: AbortSignal) {
  if (!inside(root, path) || !inside(root, await realpath(path))) throw Error("Outside the browsing root")
  const id = await version(path)
  const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const size = (await fh.stat()).size
    const data = Buffer.allocUnsafe(Math.min(limit + 1, size))
    let n = 0
    while (n < data.length) {
      signal.throwIfAborted()
      const { bytesRead } = await fh.read(data, n, data.length - n, n)
      if (!bytesRead) break
      n += bytesRead
    }
    if ((await version(path)) !== id) throw Error("File changed · r to reload")
    if (data.subarray(0, n).includes(0)) throw Error("Binary file · no preview")
    let partial = n > limit
    if (partial) {
      n = data.lastIndexOf(10, limit - 1) + 1
      if (!n) throw Error("First line exceeds 1 MiB")
    }
    const raw = data.toString("utf8", 0, n)
    const lines: string[] = [],
      endings: string[] = []
    let start = 0
    let displayEnd = 0
    let crlf = false
    while (start < raw.length) {
      const newline = raw.indexOf("\n", start)
      const end = newline < 0 ? raw.length : newline
      const carriage = newline > start && raw.charCodeAt(newline - 1) === 13
      displayEnd = end - Number(carriage)
      if (displayEnd - start > 16000 || lines.length === 50000) {
        displayEnd = Math.max(0, start - (endings.at(-1)?.length ?? 0))
        partial = true
        break
      }
      lines.push(raw.slice(start, displayEnd))
      endings.push(carriage ? "\r\n" : newline < 0 ? "" : "\n")
      crlf ||= carriage
      start = end + 1
      if ((lines.length & 8191) === 0) {
        await pause()
        signal.throwIfAborted()
      }
    }
    if (!lines.length && partial) throw Error("Line too long for preview")
    if (!lines.length) {
      lines.push("")
      endings.push("")
    }
    return {
      path,
      version: id,
      lines,
      endings,
      language: language(path),
      partial,
      display: clean(crlf ? lines.join("\n") : raw.slice(0, displayEnd)),
    } satisfies Source
  } finally {
    await fh.close()
  }
}
export type Point = { row: number; col: number }
export type Mark = Point & { whole: boolean }
export function selection(src: Source, cur: Point, start?: Mark) {
  const a = start ?? cur
  const [from, to] = a.row < cur.row || (a.row === cur.row && a.col <= cur.col) ? [a, cur] : [cur, a]
  const whole = start?.whole ?? true
  let s = ""
  for (let i = from.row; i <= to.row; i++) {
    const text = src.lines[i]
    const left = whole || i !== from.row ? 0 : from.col
    const right =
      whole || i !== to.row ? text.length : to.col + ((text.codePointAt(to.col) ?? 0) > 65535 ? 2 : 1)
    s += text.slice(left, right) + (whole || i < to.row ? src.endings[i] : "")
  }
  return s
}
export function word(lines: string[], point: Point, dir: number): Point {
  for (let row = point.row; row >= 0 && row < lines.length; row += dir) {
    const indices = [...lines[row].matchAll(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu)].map((m) => m.index)
    if (dir < 0) indices.reverse()
    const col = indices.find((i) => row !== point.row || dir * (i - point.col) > 0)
    if (col !== undefined) return { row, col }
  }
  return point
}
