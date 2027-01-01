import { relative } from "node:path"
import { readSource, sensitive } from "./files.js"
import { locations } from "./lsp.js"
import { search } from "./search.js"

type Word = { name: string; col: number }
export type Place = { line?: number; path: string; row: number; col: number; detail?: string }
export type Target = Omit<Place, "col"> & {
  root: string
  text: string
  col?: number
  hidden?: boolean
  typeDefinition?: boolean
  revision?: {
    search: (word: string, signal: AbortSignal) => Promise<Place[]>
    read: (path: string, signal: AbortSignal) => Promise<string[]>
    name: string
  }
}
const ignored = new Set(
  "if else return for while const export def function async await var import from let class pub public static new type fn func".split(
    " ",
  ),
)
export function names(text: string, col?: number) {
  const found = [...text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)].map((m) => ({ name: m[0], col: m.index }))
  const start =
    found.find((w) => col !== undefined && w.col <= col && col < w.col + w.name.length) ??
    found.find((w) => !ignored.has(w.name))
  if (!start) return []
  const selected = new Map([[start.name, start]])
  for (const w of found) if (!selected.has(w.name) && !ignored.has(w.name)) selected.set(w.name, w)
  return [...selected.values()]
}

function rank(list: Place[], definition: boolean, semantic = false) {
  const priority = new Map<string, number>()
  const hits = list
    .filter((p) => !sensitive(p.path))
    .map((p) => {
      const text = p.detail ?? ""
      const declare = semantic
        ? definition
        : /\b(function|def|fn|func|class|interface|type|enum|struct|const|let|var|trait|record)\s+(?:async\s+)?$/.test(
            text.slice(0, p.col),
          ) || /^\s*([\w<>]+\s+)*[\w$]+\s*\([^)]*\)\s*(?::[^={]*)?\{/.test(text)
      const test = /(?:^|[./_])(?:__)?(?:tests?|specs?)(?:__)?[./_]/i.test(p.path)
      const call =
        /^[\p{L}_$][\p{L}\p{N}_$]*\s*\(/u.test(text.slice(p.col)) &&
        !/\b(?:function|def|func|fn)\s+$/.test(text.slice(0, p.col))
      const kind = declare ? "Definition" : test ? "Test" : call ? "Call" : "Reference"
      const score = declare ? 0 : test ? 1 : call ? 2 : 3
      priority.set(p.path, Math.min(priority.get(p.path) ?? score, score))
      return { ...p, kind, score }
    })
    .sort((a, b) =>
      definition
        ? a.score - b.score
        : priority.get(a.path)! - priority.get(b.path)! ||
          a.path.localeCompare(b.path) ||
          a.score - b.score ||
          a.row - b.row ||
          a.col - b.col,
    )
  return definition && hits[0]?.score === 0 ? hits.filter((h) => h.score === 0) : hits
}

export async function lookup(t: Target, w: Word, definition: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  if (t.revision) {
    const list = await t.revision.search(w.name, signal)
    return { source: t.revision.name, items: rank(list, definition) }
  }
  if (sensitive(t.path)) return { source: "Sensitive path", items: [] }
  const semantic = await locations(
    t.root,
    t.path,
    { line: t.row, character: w.col },
    t.typeDefinition && definition ? "type" : definition,
    signal,
  ).catch(() => [])
  signal.throwIfAborted()
  if (semantic.length) {
    // Include snippets for calls without opening every file in a large result.
    const entries: Place[] = semantic
    if (!definition) {
      const files = [...new Set(entries.map((p) => p.path))].slice(0, 24)
      for (let i = 0; i < files.length; i += 4) {
        signal.throwIfAborted()
        await Promise.all(
          files.slice(i, i + 4).map(async (path) => {
            const file = await readSource(path, t.root, signal, 128 * 1024).catch(() => undefined)
            if (!file) return
            for (const p of entries) if (p.path === path) p.detail = file.lines[p.row]?.slice(0, 1024)
          }),
        )
      }
      signal.throwIfAborted()
    }
    return {
      source:
        !definition && entries.some((p) => !p.detail)
          ? "Language server · partial snippets"
          : "Language server",
      items: rank(entries, definition, true),
    }
  }
  if (t.typeDefinition && definition) return { source: "Type not available in this project", items: [] }
  const page = await new Promise<import("./search.js").Results>((resolve, reject) => {
    const abort = () => {
      stop()
      reject(signal.reason)
    }
    signal.addEventListener("abort", abort, { once: true })
    const stop = search(
      t.root,
      w.name,
      true,
      !!t.hidden,
      (page) => {
        if (page.status === "Searching…") return
        signal.removeEventListener("abort", abort)
        resolve(page)
      },
      undefined,
      true,
    )
  })
  return { source: "Text · " + page.status, items: rank(page.items, definition) }
}
export async function excerpt(t: Target, p: Place, signal: AbortSignal) {
  const lines = t.revision
    ? await t.revision.read(p.path, signal)
    : (await readSource(p.path, t.root, signal)).lines
  signal.throwIfAborted()
  if (p.row >= lines.length) throw Error("Outside preview")
  return lines
}
export const displayPath = (t: Target, p: Place) => relative(t.root, p.path) + ":" + (p.line ?? p.row + 1)
