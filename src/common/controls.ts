import type { KeyEvent, TextareaRenderable } from "@opentui/core"
import { clamp, type Point, word } from "./files.js"
import type { Pane } from "./help.js"

type Stroke = Pick<KeyEvent, "sequence" | "ctrl" | "shift" | "name">
// Older builds taught function keys. Accept them without requiring an Fn layer.
const legacy: Record<string, string> = {
  f1: "ctrl+g",
  f2: "ctrl+s",
  f4: "ctrl+k",
  f6: "ctrl+o",
  f7: "ctrl+left",
  f8: "ctrl+right",
}
export function keyName(e: Stroke) {
  if (e.ctrl) return "ctrl+" + (e.shift ? "shift+" : "") + e.name.toLowerCase()
  if (Object.hasOwn(legacy, e.name)) return legacy[e.name]
  if (e.name === "tab" && e.shift) return "backtab"
  if (e.name === "escape") return "escape"
  if (e.shift && e.name === "/") return "?"
  return character(e) || (e.shift && e.name.length === 1 ? e.name.toUpperCase() : e.name)
}

export function character(e: Stroke) {
  return e.sequence && e.sequence >= " " && e.sequence !== "\x7f" && Array.from(e.sequence).length === 1
    ? e.sequence
    : ""
}

// OpenCode suspends the textarea's built-in editing shortcuts while it owns
// input. Our panel consumes these events first. Delegate unhandled keys to
// the widget for this event only, preserving the host's capture settings.
export function editText(input: TextareaRenderable | undefined, key: KeyEvent) {
  if (!input || input.handleKeyPress(key) || !input.traits.suspend) return
  const traits = input.traits
  input.traits = { ...traits, suspend: false }
  try {
    input.handleKeyPress(key)
  } finally {
    input.traits = traits
  }
}

export function nextPane(current: Pane, back = false) {
  const panes: Pane[] = ["tree", "reader", "prompt"]
  return panes[(panes.indexOf(current) + (back ? 2 : 1)) % panes.length]
}

// Keep file commands separate from reader motions and visual yanks.
export function command(prefix: string, key: string, pane: Pane, visual: boolean) {
  const count = parseInt(prefix, 10) || 1
  if (pane === "tree") {
    if (prefix === "c" && key === "w") return { action: "cw", count: 1 }
    if (["y", "d", "p", "c"].includes(key))
      return prefix === key && key !== "c" ? { action: key + key, count: 1 } : { pending: key }
  }
  if (key === "g" || (key === "y" && pane === "reader" && !visual)) {
    if (prefix.endsWith(key)) return { action: key + key, count }
    return { pending: (prefix.replace(/\D/g, "") + key).slice(-6) }
  }
  if (/^[1-9]$/.test(key) || (key === "0" && /^\d+$/.test(prefix))) {
    return { pending: ((/^\d+$/.test(prefix) ? prefix : "") + key).slice(-5) }
  }
  return { action: key, count }
}

export function cursor(lines: string[], dest: Point) {
  const row = clamp(dest.row, 0, lines.length - 1)
  const line = lines[row]
  let col = clamp(dest.col, 0, line.length - 1)
  if (col > 0 && /[\uDC00-\uDFFF]/.test(line[col])) col--
  return { row, col }
}

export function viewport(row: number, top: number, height: number, length: number, center = false) {
  return clamp(center ? row - Math.floor(height / 2) : clamp(top, row - height + 1, row), 0, length - height)
}

export function pageStep(key: string, height: number) {
  const half = Math.max(1, Math.floor(height / 2))
  switch (key) {
    case "ctrl+d":
      return half
    case "ctrl+u":
      return -half
    case "pagedown":
      return height
    case "pageup":
      return -height
    default:
      return 0
  }
}

export function motion(lines: string[], p: Point, key: string, n: number, height: number): Point | undefined {
  let { row, col } = p
  const line = lines[row]
  switch (key) {
    case "j":
    case "down":
      row += n
      break
    case "k":
    case "up":
      row -= n
      break
    case "h":
    case "left":
      col = Array.from(line.slice(0, col)).slice(0, -n).join("").length
      break
    case "l":
    case "right":
      col += Array.from(line.slice(col)).slice(0, n).join("").length
      break
    case "0":
      col = 0
      break
    case "$":
      col = line.length
      break
    case "gg":
      row = n - 1
      col = 0
      break
    case "G":
      row = lines.length - 1
      col = 0
      break
    case "pageup":
    case "pagedown":
    case "ctrl+u":
    case "ctrl+d":
      row += pageStep(key, height) * n
      break
    case "w":
    case "b": {
      let dest = p
      for (let i = 0; i < Math.min(100, n); i++) {
        const next = word(lines, dest, key === "w" ? 1 : -1)
        if (next === dest) break
        dest = next
      }
      return dest
    }
    default:
      return
  }
  return cursor(lines, { row, col })
}
