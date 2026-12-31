import { constants } from "node:fs"
import { lstat, open, opendir, realpath } from "node:fs/promises"
import { basename, extname, join, relative, sep } from "node:path"

// OpenCode runs on Bun. A missing binary can close its pipe before the
// child process emits an error. Check on demand, never when mounting a view.
export function toolMissing(name: "rg" | "git" | "vim") {
  const runtime = (globalThis as { Bun?: { which?: (name: string) => string | null } }).Bun
  return runtime?.which?.(name) === null
}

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
  tsx: "typescriptreact",
  jsx: "javascript",
  js: "javascript",
  cjs: "javascript",
  mjs: "javascript",
  json: "json",
  jsonc: "json",
  jsonl: "json",
  ipynb: "json",
  geojson: "json",
  webmanifest: "json",
  py: "python",
  pyi: "python",
  rb: "ruby",
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hh: "cpp",
  hxx: "cpp",
  cs: "csharp",
  fs: "fsharp",
  fsx: "fsharp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  swift: "swift",
  toml: "toml",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  mdown: "markdown",
  mkd: "markdown",
  html: "html",
  htm: "html",
  xml: "xml",
  xsl: "xml",
  plist: "xml",
  vue: "vue",
  css: "css",
  scss: "scss",
  sql: "sql",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  properties: "ini",
  lua: "lua",
  php: "php",
  yaml: "yaml",
  yml: "yaml",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  env: "bash",
  tf: "hcl",
  tfvars: "hcl",
  hcl: "hcl",
  patch: "diff",
  diff: "diff",
  nix: "nix",
  vim: "vim",
  hs: "haskell",
  jl: "julia",
  ml: "ocaml",
  mli: "ocaml",
  clj: "clojure",
  cljs: "clojure",
  ex: "elixir",
  exs: "elixir",
  mk: "make",
  r: "r",
  agda: "agda",
  zig: "zig",
}
export function extension(file: string) {
  return extname(file).slice(1).toLowerCase()
}
export function language(file: string, firstLine = "") {
  const name = basename(file).toLowerCase()
  if (/^(dockerfile|containerfile)(\.|$)/.test(name)) return "dockerfile"
  if (/^(makefile|gnumakefile)(\.|$)/.test(name)) return "make"
  if (/^\.(env(\..*)?|bashrc|bash_profile|zshrc|profile)$/.test(name)) return "bash"
  if (/^\.(vimrc|gvimrc)$/.test(name)) return "vim"
  if (/^\.(eslintrc|prettierrc|babelrc|swcrc)$/.test(name)) return "json"
  if (/^\.(gitconfig|editorconfig|npmrc)$/.test(name)) return "ini"
  if (/^\.(git|docker|prettier|eslint|npm|rg)?ignore$/.test(name)) return "ignore"
  if (name === ".nvmrc") return "bash"
  const ext = extension(file)
  if (Object.hasOwn(languages, ext)) return languages[ext]
  if (firstLine.startsWith("#!")) {
    const interpreter = firstLine.slice(0, 256)
    if (/\b(bash|sh|zsh|dash)\b/.test(interpreter)) return "bash"
    if (/\bpython[\d.]*\b/.test(interpreter)) return "python"
    if (/\b(node|bun)\b/.test(interpreter)) return "javascript"
    if (/\bruby\b/.test(interpreter)) return "ruby"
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
function visible(name: string, hidden: boolean) {
  return name !== ".git" && (hidden || !name.startsWith("."))
}

// Only inspect the first level. Unknown folders keep a normal disclosure arrow.
export async function folderHint(path: string, hidden: boolean, signal: AbortSignal) {
  try {
    const stat = await lstat(path)
    if (signal.aborted || !stat.isDirectory()) return
    const dir = await opendir(path, { bufferSize: 8 })
    let skipped = 0
    for await (const item of dir) {
      if (signal.aborted || visible(item.name, hidden) || ++skipped > 256) return
    }
    return skipped ? "filtered" : "empty"
  } catch {
    return
  }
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
    if (!visible(ent.name, hidden)) continue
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
export class UnsupportedPreview extends Error {}
// A shell association can execute launchers directly. Keep these preview-only on Enter.
const launcher =
  /\.(exe|com|bat|cmd|msi|scr|pif|lnk|url|desktop|appimage|jar|ps1|vbs|hta|command|sh|app|scf|wsf|reg)[. ]*$/i
function unsupported(path: string, message: string) {
  return launcher.test(path) ? Error(message) : new UnsupportedPreview(message)
}
const imageFormats = new Set(
  "png apng jpg jpeg jfif gif webp svg svgz bmp ico tiff tif avif heic heif jxl".split(" "),
)

export function isImage(file: string) {
  return imageFormats.has(extension(file))
}

export async function readSource(path: string, root: string, signal: AbortSignal, byteLimit = limit) {
  if (!inside(root, path) || !inside(root, await realpath(path))) throw Error("Outside the browsing root")
  const id = await version(path)
  const ext = extension(path)
  if (ext === "pdf") throw unsupported(path, "PDF file · no preview")
  if (isImage(path)) throw unsupported(path, "Image file · no preview")
  const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const size = (await fh.stat()).size
    const data = Buffer.allocUnsafe(Math.min(byteLimit + 1, size))
    let n = 0
    while (n < data.length) {
      signal.throwIfAborted()
      const { bytesRead } = await fh.read(data, n, data.length - n, n)
      if (!bytesRead) break
      n += bytesRead
    }
    if ((await version(path)) !== id) throw Error("File changed · r to reload")
    if (data.subarray(0, n).includes(0)) throw unsupported(path, "Binary file · no preview")
    let partial = n > byteLimit
    if (partial) {
      n = data.lastIndexOf(10, byteLimit - 1) + 1
      if (!n)
        throw unsupported(
          path,
          byteLimit === limit ? "First line exceeds 1 MiB" : "First line too long for preview",
        )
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
    if (!lines.length && partial) throw unsupported(path, "Line too long for preview")
    if (!lines.length) {
      lines.push("")
      endings.push("")
    }
    return {
      path,
      version: id,
      lines,
      endings,
      language: language(path, lines[0]),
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

export function sensitive(name: string) {
  return /(^|\/)(\.env($|\.)|\.npmrc$|\.netrc$|id_(rsa|ed25519)|credentials\.json$)|\.(key|pem|p12|pfx)$/i.test(
    name,
  )
}
