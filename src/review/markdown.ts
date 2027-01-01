import type { SourceLine } from "./feedback.js"
import type { annotated, Annotation } from "./tree.js"

// A rendered table or wrapped heading need not have the same height as its
// source. Retain the original patch indices separately for selection.
export type Run = {
  first: number
  end: number
  hunk: number
  sign: string
  text: string
  comments: Annotation[]
}

export function markdownRuns(lines: SourceLine[], parts: ReturnType<typeof annotated>) {
  const runs: Run[] = []
  let block = 0
  let fences = { old: "", new: "" }
  for (let i = 0; i < lines.length;) {
    const start = lines[i]
    if (!start.row) fences = { old: "", new: "" }
    const first = i
    const chunk: string[] = []
    const open = fences[start.side]
    const part = parts[block]
    let comments: Annotation[] = []
    while (i < lines.length && lines[i].sign === start.sign && lines[i].hunk === start.hunk) {
      const l = lines[i++]
      chunk.push(l.text)
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l.text)
      if (marker) {
        for (const side of ["old", "new"] as const) {
          if (l.sign !== " " && l.side !== side) continue
          const fence = fences[side]
          if (!fence) fences[side] = marker[1]
          else if (marker[1].startsWith(fence) && !marker[2].trim()) fences[side] = ""
        }
      }
      if (part && (l.row + 1 === part.end || lines[i]?.hunk !== start.hunk)) {
        comments = part.comments
        block++
        break
      }
    }
    if (open) chunk.unshift(open)
    if (fences[start.side]) chunk.push(fences[start.side])
    runs.push({ first, end: i, hunk: start.hunk, sign: start.sign, text: chunk.join("\n"), comments })
    // A heavily interleaved patch is clearer and cheaper in the source viewer.
    if (runs.length > 80) return []
  }
  return runs
}
