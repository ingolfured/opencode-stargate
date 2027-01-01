import { join, relative } from "node:path"
import { inside } from "../common/files.js"
import type { Place, Target } from "../common/symbols.js"
import { sensitive, type Comparison } from "../git/comparison.js"
import { gitReader } from "../git/status.js"
import { sourceLines, type SourceLine } from "./feedback.js"

export function target(s: Comparison, file: string, line: SourceLine): Target {
  const { root } = s
  const result: Target = { root, path: join(root, file), row: line.line - 1, text: line.text }
  // Never substitute this checkout for a different PR, deleted line or Git tree.
  const old = line.side === "old"
  if (!old && ["branch", "working", "since"].includes(s.scope)) return result
  let sha = s.pull
    ? old
      ? undefined
      : s.pull.head
    : old
      ? s.from
      : s.scope === "committed"
        ? s.head
        : undefined
  const git = (signal: AbortSignal) => gitReader(root, signal, { GIT_NO_LAZY_FETCH: "1" })
  const pull = s.pull
  let patchOnly = false
  const partial = new Map<string, string[]>()
  result.revision = {
    get name() {
      return patchOnly || !sha ? "Patch only" : "Git " + sha.slice(0, 8)
    },
    async search(word, signal) {
      patchOnly = false
      partial.clear()
      const hits: Place[] = []
      if (old && pull && s.from && !sha && [pull.head, pull.base].every((h) => /^[a-f\d]{40,64}$/.test(h))) {
        sha = (await git(signal)("merge-base", pull.base, pull.head).catch(() => "")).trim()
        signal.throwIfAborted()
      }
      if (sha && /^[a-f\d]{40,64}$/.test(sha)) {
        try {
          const data = await git(signal)(
            "grep",
            "--no-textconv",
            "-I",
            "-n",
            "-z",
            "-w",
            "-F",
            "-e",
            word,
            sha,
            "--",
          )
          for (const row of data.split("\n", 501)) {
            const [entry, num, detail] = row.split("\0")
            if (!entry.startsWith(sha + ":") || !num || !detail) continue
            const path = join(root, entry.slice(sha.length + 1))
            if (inside(root, path) && !sensitive(path))
              hits.push({ path, row: Number(num) - 1, col: detail.indexOf(word), detail })
            if (hits.length === 500) break
          }
          return hits
        } catch {
          signal.throwIfAborted()
        }
      }
      // GitHub's patch is still useful without a local object. Use compact
      // excerpt indices here; never allocate an array by a remote line number.
      patchOnly = true
      let count = 0
      for (const f of s.files) {
        if (!f.patch || sensitive(f.file) || f.patch.length > 256 * 1024 || !f.patch.includes(word)) continue
        const path = join(root, old ? (f.previous ?? f.file) : f.file)
        if (!inside(root, path) || sensitive(path)) continue
        const rows = sourceLines(f.patch).filter((l) => l.sign !== (old ? "+" : "-"))
        const text = rows.map((l) => l.text)
        for (const [i, l] of rows.entries()) {
          const col = l.text.indexOf(word)
          if (
            col < 0 ||
            /[\p{L}\p{N}_$]/u.test(l.text[col - 1] ?? "") ||
            /[\p{L}\p{N}_$]/u.test(l.text[col + word.length] ?? "")
          )
            continue
          partial.set(path, text)
          hits.push({ path, row: i, col, detail: l.text, line: l.line })
          if (hits.length === 500) return hits
        }
        if (++count % 8 === 0) {
          await new Promise((r) => setImmediate(r))
          signal.throwIfAborted()
        }
      }
      return hits
    },
    async read(path, signal) {
      if (!inside(root, path) || sensitive(path)) throw Error("Unavailable")
      if (patchOnly || !sha) return partial.get(path) ?? []
      const text = await git(signal)(
        "show",
        "--no-textconv",
        "--no-ext-diff",
        sha + ":" + relative(root, path),
      )
      if (text.length > 1024 * 1024 || text.includes("\0")) throw Error("Preview limited")
      return text.split("\n")
    },
  }
  return result
}
