import { resolve } from "node:path"
import { inside } from "./files.js"
export function filePosition(root: string, value: string) {
  const found = /^(.+?):([1-9]\d{0,7})(?::([1-9]\d{0,6}))?$/.exec(value.trim())
  if (!found) return
  const path = resolve(root, found[1])
  if (!inside(root, path) || /(^|[\\/])\.git([\\/]|$)/.test(path)) return
  return { path, row: Number(found[2]) - 1, col: Number(found[3] ?? 1) - 1 }
}

// OpenTUI gives us cells. JavaScript and the LSP default to UTF-16 offsets.
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
export function sourceColumn(line: string, cell: number, tab = 4) {
  if (cell < 0) return -1
  if (/^[ -~]*$/.test(line)) return cell
  const bun = (globalThis as { Bun?: { stringWidth?: (s: string) => number } }).Bun
  for (const { segment, index } of segmenter.segment(line)) {
    const width =
      segment === "\t"
        ? tab
        : (bun?.stringWidth?.(segment) ??
          (/[\p{Extended_Pictographic}\u3000-\u9fff\uac00-\ud7af]/u.test(segment) ? 2 : 1))
    if (cell < width) return index
    cell -= width
  }
  return line.length
}
// OpenTUI's lineStartCols can be absolute buffer offsets. Only wrapped
// continuation rows need an offset relative to their own logical line.
export function wrapOffset(
  info: { lineSources: ArrayLike<number>; lineStartCols: ArrayLike<number> },
  index: number,
) {
  let first = index
  while (first > 0 && info.lineSources[first - 1] === info.lineSources[index]) first--
  return Math.max(0, (info.lineStartCols[index] ?? 0) - (info.lineStartCols[first] ?? 0))
}
export function identifierAt(text: string, col: number) {
  if (col < 0 || col >= text.length) return false
  for (const m of text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)) {
    if (m.index > col) break
    if (col < m.index + m[0].length) return true
  }
  return false
}
