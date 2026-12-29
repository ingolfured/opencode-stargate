import type { Change, Layout } from "../git/comparison.js"

export type ReviewRow = { path: string; name: string; depth: number; change?: Change }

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
