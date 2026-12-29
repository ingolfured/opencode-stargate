export type Pane = "tree" | "reader" | "prompt"
export type Picker = "file" | "grep" | "find" | "command"
type Hint = [string, string]
const common: Hint[] = [
  ["Tab / Shift+Tab", "Switch pane forward / back"],
  ["Esc / :q", "Back one layer / exit to chat"],
  ["Alt+E / /sge", "Toggle Explorer"],
  ["Ctrl+C", "Cancel a layer or stay here"],
  ["Ctrl+P", "Fuzzy file search"],
  ["Ctrl+Shift+F / :grep", "Search file contents"],
  ["r", "Refresh files and fetch Git"],
  ["? / F1", "Show or hide shortcuts"],
]
const keys: Record<Pane | Picker | "visual", Hint[]> = {
  tree: [
    ["Enter", "Open file or toggle directory"],
    ["j k / ↓ ↑", "Move and preview"],
    ["h l / ← →", "Collapse / expand"],
    ["Ctrl+F / /", "Filter the tree by path"],
    ["C", "Set root to selected directory"],
    ["u / U", "Root up / keep folder open"],
    [":root", "Reset to the session root"],
    [".", "Toggle dotfiles"],
    ["gg / G", "First / last row"],
    ["[ / ]", "Narrow / widen the tree"],
  ],
  reader: [
    ["V / v", "Select lines / characters"],
    ["yy", "Copy the current line"],
    ["Ctrl+F / /", "Find in this file"],
    ["e", "Edit in Vim, :q to return"],
    ["j k / h l", "Down and up / left and right"],
    ["w / b", "Next / previous word"],
    ["0 / $", "Start / end of line"],
    ["gg / G / :42", "First / last / specific line"],
    ["n / N", "Next / previous match"],
    ["PgUp / PgDn", "Move by page"],
    ["Ctrl+U / Ctrl+D", "Move by half a page"],
    [":wrap", "Toggle soft wrapping"],
    ["5j", "Move down five lines"],
  ],
  visual: [
    ["y", "Copy original text"],
    ["Esc / Ctrl+C", "Cancel selection"],
    ["j k / h l", "Extend selection"],
    ["gg / G", "Extend to start / end"],
  ],
  prompt: [
    ["Enter", "Send to this session and exit"],
    ["Esc / Ctrl+C", "Keep draft and return to reader"],
    ["Ctrl+V", "Paste clipboard text"],
    ["Shift+Enter", "Insert a newline"],
    ["Tab", "Keep draft and go to the tree"],
    ["F1", "Help · ? enters text"],
  ],
  command: [
    [":q", "Exit Stargate"],
    [":root", "Reset browsing directory"],
    [":42", "Jump to line 42"],
    [":grep", "Search the directory"],
    [":wrap", "Toggle line wrapping"],
  ],
  file: [],
  grep: [],
  find: [],
}
export function hints(state: keyof typeof keys): Hint[] {
  if (state === "prompt" || state === "command" || state === "visual") return keys[state]
  if (state === "file" || state === "grep" || state === "find")
    return [
      ["Enter", "Open selected match"],
      ["Esc / Ctrl+C", "Cancel and restore"],
      ["↑ ↓ / Ctrl+P Ctrl+N", "Previous / next result"],
      ["F1", "Toggle this help"],
    ]
  return [
    ...keys[state].slice(0, 2),
    ...common.slice(0, 3),
    ...keys[state].slice(2, 4),
    ...common.slice(3),
    ...keys[state].slice(4),
  ]
}
