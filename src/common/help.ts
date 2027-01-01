export type Pane = "tree" | "reader" | "prompt"
export type Picker = "file" | "grep" | "find" | "command"
type Hint = [string, string]
export function fitHints(actions: string[], width: number) {
  const visible: string[] = []
  for (const action of actions) {
    const length = Array.from(action).length + (visible.length ? 3 : 0)
    if (length > width) break
    visible.push(action)
    width -= length
  }
  return visible
}
const paging: Hint = ["Ctrl+D / Ctrl+U", "Half page down / up"]
const pdf: Hint = ["← → / Wheel on PDF", "Previous / next PDF page"]
const common: Hint[] = [
  ["Tab / Shift+Tab", "Tree → reader → prompt / reverse"],
  ["Esc / :q", "Back to tree, then close / exit to chat"],
  ["Alt+E / /sge", "Toggle Explorer"],
  ["Ctrl+C", "Cancel a layer or stay here"],
  ["Ctrl+P", "Fuzzy file search"],
  ["Ctrl+Shift+F / :grep", "Search file contents"],
  ["r", "Refresh files and fetch Git"],
  ["Alt+R", "Switch to Review"],
  ["Alt+G", "Open the current PR or pick one"],
  ["? / Ctrl+G", "Show or hide shortcuts"],
]
const keys: Record<Pane | Picker | "visual" | "markdown", Hint[]> = {
  tree: [
    ["Ctrl+K / right-click", "Actions on this item or selected group"],
    ["Enter", "Read Markdown, edit code, open media or toggle folder"],
    ["Space", "Mark or unmark and step down"],
    pdf,
    ["Tab", "Read preview or ask about marked paths"],
    ["m", "Toggle Markdown preview and source"],
    ["yy / dd", "Stage copy / cut"],
    ["pp", "Paste into folder or file’s parent"],
    ["a / A", "Create file / folder"],
    ["cw", "Rename one or edit marked names together"],
    ["M", "Inspect all marks · Space removes one"],
    ["b / B", "Places / bookmark selected folder or root"],
    ["H / L", "Previous / next browsing root"],
    ["Y / P", "System clipboard · copy files / import, then pp"],
    ["z", "Browse a ZIP or tar file without extracting"],
    ["Delete", "Move to Wastebasket immediately"],
    ["u", "Undo last deletion in this session"],
    ["Esc", "Clear marks or cancel staging"],
    ["o / Ctrl+O", "Open with the default app"],
    paging,
    ["j k / ↓ ↑", "Move and preview"],
    ["h l / ← →", "Collapse / expand"],
    ["Ctrl+F / /", "Filter the tree by path"],
    ["C", "Set root to selected directory"],
    ["Backspace / U", "Root up / keep folder open"],
    [":root", "Reset to the session root"],
    ["▶ / ▼", "Collapsed / expanded folder"],
    ["○ / ◐", "Empty / only filtered entries"],
    [".", "Toggle dotfiles"],
    ["gg / G", "First / last row"],
    ["[ / ]", "Narrow / widen the tree"],
  ],
  reader: [
    ["Ctrl+click / gd", "Follow a name · f Follow · R Refs · Ctrl+Left/Ctrl+Right History"],
    ["Ctrl+K / K", "Actions / type and docs · :outline Symbols"],
    ["V / v", "Select lines / characters"],
    ["yy", "Copy the current line"],
    ["gd / gr", "Peek definition / references"],
    pdf,
    ["o / Ctrl+O", "Open with the default app"],
    ["Ctrl+F / /", "Find in this file"],
    ["Enter / e", "Edit in Vim, :q returns to the tree"],
    ["m", "Toggle Markdown preview and source"],
    ["j k / h l", "Down and up / left and right"],
    ["w / b", "Next / previous word"],
    ["0 / $", "Start / end of line"],
    ["gg / G / :42", "First / last / specific line"],
    ["n / N", "Next / previous match"],
    ["PgUp / PgDn", "Move by page"],
    paging,
    [":wrap", "Toggle soft wrapping"],
    ["5j", "Move down five lines"],
  ],
  markdown: [
    ["Enter / e", "Edit source in Vim, :q returns to the tree"],
    ["m", "Show raw Markdown to select and copy"],
    ["j k / ↓ ↑", "Scroll down or up"],
    paging,
    ["PgUp / PgDn", "Scroll a page"],
    ["gg / G", "Top / bottom"],
    ["Ctrl+F / /", "Find a match in the source"],
    ["o / Ctrl+O", "Open with the default app"],
  ],
  visual: [
    ["y", "Copy original text"],
    ["Esc / Ctrl+C", "Cancel selection"],
    paging,
    ["j k / h l", "Extend selection"],
    ["gg / G", "Extend to start / end"],
  ],
  prompt: [
    ["Ctrl+P", "Preview private message or remove paths"],
    ["Enter", "Send and open the conversation"],
    ["Esc", "Keep draft and return to the tree"],
    ["Ctrl+U", "Remove marked paths if present"],
    ["Ctrl+V", "Paste clipboard text"],
    ["Shift+Enter", "Insert a newline"],
    ["Tab", "Keep draft and go to the tree"],
    ["Ctrl+G", "Help · ? enters text"],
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
      [
        "Enter",
        state === "file" ? "Edit text in Vim or open in default app" : "Preview match or open in default app",
      ],
      ...(state === "file"
        ? ([
            pdf,
            ["Ctrl+T", "Toggle mark and step down"],
            ["200k path cap", "Esc, then C on a folder to narrow the root"],
            ["Tab", "Read preview or ask about marked paths"],
          ] as Hint[])
        : []),
      ["Ctrl+O", "Open with the default app"],
      ["Esc / Ctrl+C", "Cancel and restore"],
      ["↑ ↓ / Ctrl+P Ctrl+N", state === "file" ? "Move and preview results" : "Previous / next result"],
      paging,
      ["Ctrl+W", "Clear query"],
      ["Ctrl+G", "Toggle this help"],
    ]
  return [
    ...keys[state].slice(0, 2),
    ...common.slice(0, 3),
    ...keys[state].slice(2, 4),
    ...common.slice(3),
    ...keys[state].slice(4),
  ]
}
