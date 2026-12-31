import type { Change, Discussion, Layout } from "../git/comparison.js"

export type ReviewRow = { path: string; name: string; depth: number; page?: Page; change?: Change }

// Git orders paths together by directory. Only materialise this comparison,
// never enumerate the rest of the checkout to build the review tree.
export function reviewRows(files: Change[], collapsed: ReadonlySet<string>) {
  const rows: ReviewRow[] = []
  const seen = new Set<string>()
  for (const change of files) {
    const parts = change.file.split("/")
    let prefix = ""
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]
      if (i === parts.length - 1) {
        rows.push({ path: change.file, name, depth: i, change })
        break
      }
      // A deleted file and its replacement directory can coexist in a diff.
      // Only directory keys end with a slash, so file keys stay literal Git paths.
      const path = prefix + name + "/"
      if (!seen.has(path)) {
        rows.push({ path, name, depth: i })
        seen.add(path)
      }
      if (collapsed.has(path)) break
      prefix = path
    }
  }
  return rows
}

export function patchLayout(layout: Layout, width: number, status: string) {
  return status !== "A" && status !== "D" && layout !== "unified" && width >= (layout === "split" ? 72 : 100)
    ? "split"
    : "unified"
}

// Feed OpenTUI one complete unified patch per hunk, just like /diff. Each
// keeps its own source coordinates even when the surrounding lines are folded.
export function patchHunks(patch: string) {
  const headers = [...patch.matchAll(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@[^\n]*/gm)]
  if (!headers.length) return []
  const prefix = patch.slice(0, headers[0].index)
  return headers.map((h, i) => ({
    header: h[0],
    patch: prefix + patch.slice(h.index, headers[i + 1]?.index),
  }))
}

export const pages = ["Description.md", "Discussion", "Commits"] as const
export type Page = (typeof pages)[number]
// NUL is not a Git path character. A real Description.md remains selectable.
export const pageRows: ReviewRow[] = pages.map((name) => ({ path: "\0" + name, name, depth: 0, page: name }))

export function threadCounts(items: Discussion[]) {
  const open = new Map<string, Set<string>>()
  for (const q of items) {
    if (!q.path || q.state !== "Unresolved") continue
    const ids = open.get(q.path) ?? new Set<string>()
    ids.add(q.thread ?? q.id)
    open.set(q.path, ids)
  }
  return open
}

type Block = {
  header: string
  patch: string
  hunk: number
  start: number
  end: number
  comments: Discussion[]
}

// Divide only the rendered patch. Draft anchors, visual selections, hunk
// navigation and verification always use the original PR source lines.
export function annotated(hunks: ReturnType<typeof patchHunks>, notes: Discussion[]) {
  const blocks: Block[] = []
  const anchors = new Map<string, Discussion[]>()
  for (const q of notes) {
    if (!q.line || !q.side) continue
    const key = q.side + q.line
    const values = anchors.get(key) ?? []
    values.push(q)
    anchors.set(key, values)
  }
  for (const [hunk, part] of hunks.entries()) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(part.header)
    if (!anchors.size || !m) {
      blocks.push({ ...part, hunk, start: 0, end: Infinity, comments: [] })
      continue
    }
    let old = Number(m[1]),
      next = Number(m[2])
    let left = old,
      right = next,
      start = 0,
      row = 0
    const prefix = part.patch.slice(0, part.patch.indexOf(part.header))
    const lines = part.patch.slice(prefix.length + part.header.length + 1).split("\n")
    if (!lines.at(-1)) lines.pop()
    let body: string[] = []
    function emit(comments: Discussion[]) {
      if (!body.length) return
      const header = "@@ -" + left + "," + (old - left) + " +" + right + "," + (next - right) + " @@"
      blocks.push({
        hunk,
        start,
        end: row,
        header: start ? "" : part.header,
        comments,
        patch: prefix + header + "\n" + body.join("\n") + "\n",
      })
      start = row
      left = old
      right = next
      body = []
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      body.push(line)
      if (!/^[-+ ]/.test(line)) continue
      const a = line[0] !== "+" ? anchors.get("old" + old++) : undefined
      const b = line[0] !== "-" ? anchors.get("new" + next++) : undefined
      row++
      if (lines[i + 1]?.startsWith("\\ ")) body.push(lines[++i])
      if (a || b) emit([...(a ?? []), ...(b ?? [])])
    }
    emit([])
  }
  return blocks
}

export function timestamp(time?: string) {
  const date = time && Date.parse(time)
  return typeof date === "number" && Number.isFinite(date)
    ? new Date(date).toISOString().slice(0, 16).replace("T", " ") + " UTC"
    : ""
}
