import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { syntaxRules } from "./syntax.js"
import {
  getTreeSitterClient,
  Selection,
  SyntaxStyle,
  StyledText,
  treeSitterToTextChunks,
} from "@opentui/core"
import type {
  KeyEvent,
  PasteEvent,
  EmbeddedTerminalRenderable,
  TextareaRenderable,
  CodeRenderable,
  SimpleHighlight,
  MouseEvent,
  BoxRenderable,
} from "@opentui/core"
import {
  createMemo,
  createSignal,
  createEffect,
  onCleanup,
  onMount,
  For,
  Show,
  Index,
  batch,
  untrack,
} from "solid-js"
import { dirname, relative, resolve } from "node:path"
import { realpath } from "node:fs/promises"
import {
  language,
  readSource,
  version,
  icon,
  label,
  short,
  clamp,
  selection,
  type Source,
  type Mark,
  type Point,
} from "./files.js"
import { character, keyName, command, nextPane, cursor, viewport, motion } from "./controls.js"
import { treeState, type Nav } from "./tree.js"
import { local, refreshGit, copy, paste, submit, type GitState } from "./services.js"
import { fuzzy, matches, search, type PathCache, type Results } from "./search.js"
import { Vim, type Edit } from "./vim.js"
import { hints, type Pane, type Picker } from "./help.js"

type Props = { ctx: Context; panel: PanelInput }
type LargeSyntax = { file: Source; tokens: SimpleHighlight[]; offsets: number[] }
const drafts = new Map<string, string>()
const pending = new Set<string>()
const origin = { row: 0, col: 0 }
const isToggleKey = (e: KeyEvent) =>
  e.name === "e" && (e.meta || e.option) && !e.ctrl && !e.shift && !e.super && !e.hyper
export function Explorer({ ctx, panel }: Props) {
  const [base, ready] = createSignal("")
  const [status, report] = createSignal("Checking local session…")
  let disposed = false
  const directory = () => ctx.data.session.get(panel.sessionID)?.location.directory
  function close(e: KeyEvent) {
    if (!panel.focused || base() || e.eventType === "release") return
    e.preventDefault()
    e.stopPropagation()
    if (e.name === "escape" || e.name === "q" || (isToggleKey(e) && !e.repeated)) panel.close()
  }
  ctx.renderer.keyInput.prependListener("keypress", close)
  onCleanup(() => {
    disposed = true
    ctx.renderer.keyInput.off("keypress", close)
  })
  createEffect(() => {
    const dir = directory()
    if (!dir) return
    if (base()) return
    local(ctx)
      .then(async (ok) => {
        if (!ok) {
          report("Only local OpenCode sessions are supported.")
          return
        }
        const root = await realpath(dir)
        if (!disposed && directory() === dir) ready(root)
      })
      .catch(() => report("Could not verify the local session directory."))
  })
  return (
    <Show when={base()} keyed fallback={<text>{" Stargate   " + status() + "   Esc Close"}</text>}>
      {(path) => <Workspace ctx={ctx} panel={panel} base={path} sessionDir={directory()!} />}
    </Show>
  )
}
// OpenTUI bundles these grammars. Warm at most one visible grammar on first
// use, without scanning the filesystem or requesting optional remote parsers.
const primed = new Set<string>()
function warmParser(path?: string) {
  const type = path && language(path)
  if (!type || primed.has(type) || !["typescript", "javascript", "markdown"].includes(type)) return
  primed.add(type)
  void getTreeSitterClient()
    .highlightOnce(" ", type)
    .catch(() => primed.delete(type))
}
function Workspace({ ctx, panel, base, sessionDir }: Props & { base: string; sessionDir: string }) {
  const id = panel.sessionID
  const [state, save] = ctx.storage.store("explorer-v1", { initial: { projects: {} as Record<string, Nav> } })
  const saved = untrack(() => state.projects[base])
  const [mode, focus] = createSignal<Pane>("tree")
  const [msg, say] = createSignal("")
  let messageTimer: ReturnType<typeof setTimeout>
  function notice(text: string) {
    say(label(text))
    clearTimeout(messageTimer)
    messageTimer = setTimeout(() => say(""), 3500)
  }
  const tree = treeState(base, saved, notice)
  const [rows, height] = createSignal(Math.max(1, ctx.renderer.height - 4))
  const [treeRows, treeHeight] = createSignal(20)
  const [width, resize] = createSignal(saved?.width ?? 0)
  const narrow = () => panel.width < 60
  const left = () =>
    narrow()
      ? panel.width
      : clamp(width() || Math.round(panel.width * 0.28), 18, Math.min(42, panel.width - 38))
  const [src, source] = createSignal<Source>()
  const [path, showPath] = createSignal("")
  const [error, fail] = createSignal("")
  const [point, setPoint] = createSignal<Point>(origin)
  const [top, scroll] = createSignal(saved?.top ?? 0)
  const [mark, select] = createSignal<Mark>()
  const [wrap, setWrap] = createSignal(false)
  const [edit, editing] = createSignal<Edit>()
  const [git, setGit] = createSignal<GitState>()
  const working = () => ctx.data.session.status(id) === "running"
  const [overlay, picker] = createSignal<Picker>()
  const [slashFind, setSlashFind] = createSignal(false)
  const [query, update] = createSignal("")
  const closeCommand = () => overlay() === "find" && slashFind() && query() === "sge"
  const [result, results] = createSignal<Results>({ items: [], status: "" })
  const [choice, choose] = createSignal(0)
  const [help, explain] = createSignal(false)
  const [page, turn] = createSignal(0)
  const [draft, changeDraft] = createSignal(drafts.get(id) ?? "")
  const [sending, sendingNow] = createSignal(pending.has(id))
  const [sequence, seq] = createSignal("")
  const [find, remember] = createSignal("")
  const [plain, unstyled] = createSignal(false)
  let editor: EmbeddedTerminalRenderable | undefined
  let input: TextareaRenderable | undefined
  let code: CodeRenderable | undefined
  let reader: BoxRenderable
  let changedTimer: ReturnType<typeof setTimeout>
  let stopped = false,
    read: AbortController | undefined,
    gitJob: AbortController | undefined,
    lastMove = 0,
    steps = 0
  let settleTimer: ReturnType<typeof setTimeout>,
    timer: ReturnType<typeof setTimeout>,
    keyTimer: ReturnType<typeof setTimeout>,
    paintTimer: ReturnType<typeof setTimeout>
  const paths: PathCache = { generation: 0 }
  function invalidatePaths() {
    paths.current = undefined
    paths.generation = (paths.generation ?? 0) + 1
  }
  const [deferSyntax, defer] = createSignal(false)
  let prefixEnd = 0
  let syntaxWindow:
    | (LargeSyntax & { first: number; last: number; style?: SyntaxStyle; renderable?: CodeRenderable })
    | undefined
  // Keep at most one large parse while browsing nearby files in this panel.
  let recentSyntax: LargeSyntax | undefined
  let parseFull: (() => void) | undefined
  let cancelSyntaxFrame: (() => void) | undefined
  const cache = new Map<string, Source>()
  const highlighted = createMemo(() =>
    SyntaxStyle.fromTheme(syntaxRules(ctx.theme), ctx.renderer.nativeScene),
  )
  const t = () => ctx.theme
  const accent = () => t().syntax.function
  const green = () => t().diff.text.added
  const dim = () => t().text.muted
  const bg = () => t().background.raised.base
  const active = () => t().background.raised.max
  const location = () => ctx.data.session.get(id)?.location.directory
  createEffect(() => {
    if (location() === sessionDir || edit()) return
    ctx.ui.toast.show({
      message: "Session moved. Reopen Stargate to browse its new location.",
      variant: "warning",
    })
    panel.close()
  })
  function position(p: Point, center = false) {
    const file = src()
    if (!file) return
    const dest = cursor(file.lines, p)
    setPoint(dest)
    scrollReader(viewport(dest.row, top(), rows(), file.lines.length, center))
  }
  function scrollReader(row: number) {
    scroll(row)
    // A committed move past the coloured prefix needs the full parse now.
    if (row >= prefixEnd && parseFull) {
      clearTimeout(settleTimer)
      parseFull()
    }
  }
  function stopRead() {
    read?.abort()
    syntaxWindow = undefined
    parseFull = undefined
    cancelSyntaxFrame?.()
    cancelSyntaxFrame = undefined
    clearTimeout(timer)
    clearTimeout(paintTimer)
    clearTimeout(settleTimer)
  }
  // Style a complete-line prefix while the full parse is pending. Keep the
  // entire source in the same renderer so motions and selections stay valid.
  async function paintPrefix(file: Source, end: number, openingFrame: number, signal: AbortSignal) {
    if (!file.language) return
    const { highlights } = await getTreeSitterClient().highlightOnce(
      file.display.slice(0, end),
      file.language,
    )
    if (signal.aborted || !highlights?.length) return
    afterOpeningFrame(openingFrame, () => {
      if (signal.aborted || src() !== file || syntaxWindow || !code || code.isDestroyed) return
      const chunks = treeSitterToTextChunks(file.display, highlights, highlighted(), { enabled: false })
      code.initialStyledText = new StyledText(chunks)
      syncCode()
    })
  }
  function afterOpeningFrame(openingFrame: number, paint: () => void) {
    // Wait for the renderer's first plain-text pass before we set styles.
    if (ctx.renderer.frameId !== openingFrame) {
      paint()
      return
    }
    const apply = () => {
      cancelSyntaxFrame = undefined
      paint()
    }
    ctx.renderer.once("frame", apply)
    cancelSyntaxFrame = () => ctx.renderer.off("frame", apply)
  }
  function applyLargeSyntax(data: LargeSyntax) {
    syntaxWindow = { ...data, first: -1, last: -1 }
    paintSyntaxWindow()
    syncCode()
  }
  // The worker sees the whole file, preserving multi-line syntax and
  // injections. Only materialise styles for lines near the viewport.
  function paintSyntaxWindow() {
    const state = syntaxWindow
    if (!state || src() !== state.file || !code || code.isDestroyed) return
    const firstVisible = wrap() ? Math.max(0, point().row - rows() + 1) : top()
    const lastVisible = (wrap() ? point().row : firstVisible) + rows()
    const style = highlighted()
    if (
      state.renderable === code &&
      state.style === style &&
      firstVisible >= state.first &&
      lastVisible <= state.last
    )
      return

    const start = Math.max(0, firstVisible - 32)
    const end = Math.max(start + 1, lastVisible + 32)
    const low = state.offsets[start] ?? 0
    const high = state.offsets[end] ?? state.file.display.length
    const visible: SimpleHighlight[] = []
    for (const token of state.tokens) {
      if (token[0] >= high) break
      if (token[1] > low) visible.push(token)
    }
    state.first = start
    state.last = end
    state.style = style
    state.renderable = code
    const chunks = treeSitterToTextChunks(state.file.display, visible, style, { enabled: false })
    code.initialStyledText = new StyledText(chunks)
  }
  async function parseLarge(file: Source, signal: AbortSignal) {
    if (!file.language || signal.aborted) return
    const { highlights } = await getTreeSitterClient().highlightOnce(file.display, file.language)
    if (signal.aborted || src() !== file) return
    if (!highlights?.length) {
      unstyled(true)
      return
    }
    const offsets = [0]
    for (const line of file.lines) offsets.push(offsets[offsets.length - 1] + line.length + 1)
    const data = { file, tokens: highlights, offsets }
    if (highlights.length <= 200_000) recentSyntax = data
    applyLargeSyntax(data)
  }
  function preview(file: string, immediate = false, dest: Point = origin, keep = false) {
    if (edit() || stopped) return
    stopRead()
    const c = (read = new AbortController())
    const now = performance.now()
    const cached = cache.get(file)
    const rapid = now - lastMove < 100
    lastMove = now
    const root = tree.root()
    if (!keep || src()?.path !== file) source(undefined)
    showPath(file)
    fail("Loading…")
    select(undefined)
    if (!keep) {
      scroll(0)
      remember("")
    }
    async function fetchFile() {
      try {
        const data =
          cached && cached.version === (await version(file)) ? cached : await readSource(file, root, c.signal)
        if (c.signal.aborted || tree.root() !== root) return
        if (!cached && cache.size >= 8) cache.delete(cache.keys().next().value!)
        cache.set(file, data)
        const large = !!data.language && data.display.length >= 256 * 1024
        const reuse = recentSyntax?.file === data ? recentSyntax : undefined
        if (large && !reuse) recentSyntax = undefined
        const end = large && !reuse && dest.row === 0 ? data.display.lastIndexOf("\n", 4096) + 1 : 0
        prefixEnd = end ? data.display.slice(0, end).split("\n").length - 1 : 0
        const openingFrame = ctx.renderer.frameId
        batch(() => {
          defer(large)
          unstyled(!data.language)
          source(data)
          fail("")
          position(dest, !keep && dest.row > 0)
        })
        if (end)
          void paintPrefix(data, end, openingFrame, c.signal).catch(() => {
            /* Full highlighting remains scheduled. */
          })
        if (reuse) {
          afterOpeningFrame(openingFrame, () => {
            if (!c.signal.aborted && src() === data) applyLargeSyntax(reuse)
          })
        } else if (large) {
          parseFull = () => {
            parseFull = undefined
            void parseLarge(data, c.signal).catch(() => {
              if (!c.signal.aborted && src() === data) defer(false)
            })
          }
          // Avoid queuing a large parse for a passing selection.
          if (end) settleTimer = setTimeout(parseFull, 70)
          else parseFull()
        }
      } catch (err) {
        if (!c.signal.aborted) {
          source(undefined)
          fail(err instanceof Error ? err.message : "Cannot read file")
        }
      }
    }
    if (rapid && !immediate && !cached) timer = setTimeout(fetchFile, 50)
    else void fetchFile()
  }
  function previewSelected(force = false) {
    const item = tree.current()
    if (item && !item.folder) preview(item.path, force)
  }
  function move(to: number) {
    steps++
    tree.move(to)
    previewSelected()
  }
  function open() {
    const item = tree.current()
    if (!item) return
    if (item.folder) {
      void tree.toggle(item.path)
      return
    }
    if (item.path !== src()?.path) preview(item.path, true)
    focus("reader")
  }
  function gitRefresh(fetch: boolean | "force" = true) {
    if (gitJob && !gitJob.signal.aborted && fetch !== "force") return
    const job = (gitJob = new AbortController())
    void refreshGit(
      base,
      job.signal,
      (state) => {
        if (!stopped && job === gitJob) setGit(state)
      },
      fetch,
    ).finally(() => {
      if (job === gitJob) gitJob = undefined
    })
  }
  async function changeRoot(dir: string, up = false, show = false) {
    const previous = tree.root()
    steps++
    recentSyntax = undefined
    stopRead()
    source(undefined)
    showPath("")
    fail("")
    select(undefined)
    focus("tree")
    await tree.change(dir, show ? [previous] : [], up ? previous : "")
    previewSelected(true)
  }
  // Incoming events are local invalidations. Only entry and r fetch from a remote.
  onCleanup(
    ctx.data.on("filesystem.changed", (event) => {
      if (edit() || stopped) return
      invalidatePaths()
      const changed = resolve(event.location?.directory ?? base, event.data.file)
      if (recentSyntax?.file.path === changed) recentSyntax = undefined
      const parent = dirname(changed)
      if (parent !== tree.root() && !tree.expanded().has(parent) && changed !== path()) return
      cache.delete(changed)
      clearTimeout(changedTimer)
      changedTimer = setTimeout(() => {
        if (stopped || edit()) return
        void tree.refresh()
        gitRefresh(false)
        if (path() && !cache.has(path())) {
          if (mark()) notice("File changed · r reloads after selection")
          else preview(path(), true, point(), true)
        }
      }, 200)
    }),
  )
  function refresh() {
    invalidatePaths()
    recentSyntax = undefined
    void tree.refresh()
    gitRefresh("force")
    if (path()) preview(path(), true, point(), true)
    notice("Refreshing…")
  }
  onMount(async () => {
    gitRefresh()
    const initial = steps
    await tree.change(tree.root(), saved?.expanded ?? [], saved?.selected)
    if (stopped || initial !== steps) return
    warmParser(
      saved?.file ||
        tree
          .rows()
          .slice(0, 32)
          .find((row) => !row.folder && !row.link)?.name,
    )
    if (saved?.file && tree.root() === saved.root)
      preview(saved.file, true, { row: saved.row, col: saved.col }, true)
    else previewSelected(true)
  })
  createEffect(() => {
    const n = tree.index(),
      size = treeRows(),
      count = tree.rows().length
    if (!count) return
    tree.scroll((prev) => clamp(clamp(prev, n - size + 1, n), 0, count - size))
  })
  function persist() {
    const nav: Nav = {
      root: tree.root(),
      expanded: [...tree.expanded()],
      hidden: tree.hidden(),
      selected: tree.current()?.path ?? "",
      file: path(),
      ...point(),
      top: top(),
      offset: tree.offset(),
      width: width(),
    }
    void save((d) => {
      d.projects[base] = nav
    }).catch(() =>
      ctx.ui.toast.show({ message: "Stargate could not save your position", variant: "warning" }),
    )
  }
  onCleanup(() => {
    persist()
    stopped = true
    stopRead()
    gitJob?.abort()
    clearTimeout(changedTimer)
    clearTimeout(messageTimer)
    clearTimeout(keyTimer)
    highlighted().destroy()
  })
  function leave() {
    if (!edit() && !sending()) panel.close()
  }
  function setMode(pane: Pane) {
    seq("")
    say("")
    select(undefined)
    focus(pane)
  }
  function tab(back = false) {
    setMode(nextPane(mode(), back))
  }
  function saveDraft(value: string) {
    changeDraft(value)
    if (value) drafts.set(id, value)
    else drafts.delete(id)
  }
  async function send() {
    if (!draft().trim() || pending.has(id)) return
    pending.add(id)
    sendingNow(true)
    try {
      await submit(ctx, id, sessionDir, draft())
      saveDraft("")
      if (!stopped && ctx.ui.panel.current()?.sessionID === id) panel.close()
    } catch {
      if (!stopped) notice("Delivery unconfirmed · draft kept. Check chat before retrying.")
    } finally {
      pending.delete(id)
      sendingNow(false)
    }
  }
  async function yank() {
    const s = src()
    if (!s) return
    const text = selection(s, point(), mark())
    try {
      await copy(text)
      if (stopped) return
      notice("Copied to clipboard")
    } catch {
      if (stopped) return
      if (!ctx.renderer.copyToClipboardOSC52(text)) {
        notice("Clipboard unavailable · select with the mouse")
        return
      }
      notice("Sent to terminal clipboard · verify paste")
    }
    if (s === src()) select(undefined)
  }
  async function editFile() {
    const s = src()
    if (!s || mark() || edit()) return
    if (ctx.data.session.status(id) === "running") {
      notice("Agent working · wait before editing")
      return
    }
    try {
      if ((await version(s.path)) !== s.version) {
        notice("File changed · r to reload before editing")
        return
      }
      if (stopped || s !== src() || mode() !== "reader" || overlay() || help() || location() !== sessionDir)
        return
      editing({ file: s.path, line: point().row + 1 })
    } catch {
      notice("File unavailable")
    }
  }
  function finishEdit(message: string) {
    const file = edit()?.file
    editing(undefined)
    if (!file || stopped) return
    invalidatePaths()
    cache.delete(file)
    if (recentSyntax?.file.path === file) recentSyntax = undefined
    preview(file, true, point(), true)
    void tree.refresh()
    gitRefresh(false)
    notice(message)
  }

  const pickerTitle = () =>
    ({
      file: "Find files",
      grep: "Find text · files ≤4 MiB",
      find: mode() === "tree" ? "Filter paths" : "Find in file",
      command: "Command",
    })[overlay() ?? "file"]
  function ask(kind: Picker, slash = false) {
    setSlashFind(slash)
    seq("")
    update("")
    choose(0)
    picker(kind)
  }
  function dismiss() {
    picker(undefined)
    update("")
    choose(0)
  }
  createEffect(() => {
    const kind = overlay(),
      q = query(),
      root = tree.root()
    if (!kind || kind === "command") return
    if (!q) {
      results({ items: [], status: "Start typing to search" })
      return
    }
    if (kind === "find") {
      if (mode() === "tree") {
        const rows = tree.rows()
        const items: Results["items"] = []
        let index = 0
        let task: ReturnType<typeof setImmediate> | undefined
        const scan = () => {
          const start = performance.now()
          while (index < rows.length && items.length < 500) {
            const row = rows[index++]
            if (Number.isFinite(fuzzy(q, row.depth === 0 ? row.name : relative(root, row.path))))
              items.push({ path: row.path, score: 0, detail: "", ...origin })
            if ((index & 511) === 0 && performance.now() - start >= 3) break
          }
          const more = index < rows.length && items.length < 500
          results({
            items: items.slice(),
            status: more
              ? "Searching…"
              : items.length
                ? items.length + (items.length === 500 ? "+" : "") + " matches"
                : "No matches",
          })
          if (more) task = setImmediate(scan)
        }
        onCleanup(() => clearImmediate(task))
        scan()
        return
      }
      const file = src()
      const items = file
        ? matches(file.lines, q).map((p) => ({
            ...p,
            path: file.path,
            detail: label(file.lines[p.row]).trim(),
            score: 0,
          }))
        : []
      results({
        items,
        status: items.length ? items.length + (items.length === 500 ? "+" : "") + " matches" : "No matches",
      })
      return
    }
    onCleanup(search(root, q, kind === "grep", tree.hidden(), results, paths))
  })
  function accept() {
    const kind = overlay(),
      q = query()
    if (closeCommand()) {
      leave()
      return
    }
    if (kind === "command") {
      dismiss()
      switch (q.trim()) {
        case "q":
          leave()
          break
        case "grep":
          ask("grep")
          break
        case "wrap":
          setWrap(!wrap())
          break
        case "root":
          void changeRoot(base)
          break
        default:
          if (/^\d+$/.test(q)) {
            setMode("reader")
            position({ row: Number(q) - 1, col: 0 }, true)
          } else notice("Use :q, :root, :wrap, :grep or a line number")
      }
      return
    }
    const hit = result().items[choice()]
    if (!hit) return
    dismiss()
    if (kind === "find") {
      if (mode() === "tree") {
        tree.select(hit.path)
        previewSelected(true)
      } else {
        remember(q)
        position(hit, true)
      }
      return
    }
    steps++
    void tree.reveal(hit.path)
    setMode("reader")
    preview(hit.path, true, hit)
    if (kind === "grep") remember(q)
  }
  function nextMatch(direction: number) {
    const s = src()
    if (!s || !find()) return
    const list = matches(s.lines, find())
    if (direction === -1) list.reverse()
    const match = list.find((p) => (p.row - point().row || p.col - point().col) * direction > 0) ?? list[0]
    if (match) position(match, true)
  }
  function navigate(key: string, n: number) {
    const s = src()
    if (!s) return
    const { row, col } = point()
    switch (key) {
      case "V":
      case "v":
        select(mark()?.whole === (key === "V") ? undefined : { row, col, whole: key === "V" })
        return
      case "yy":
      case "y":
        void yank()
        return
      case "n":
      case "N":
        nextMatch(key === "n" ? 1 : -1)
        return
      case "e":
        void editFile()
        return
      default: {
        const target = motion(s.lines, point(), key, n, rows())
        if (target) position(target)
      }
    }
  }
  function browse(key: string, n: number) {
    const item = tree.current()
    switch (key) {
      case "j":
      case "down":
        move(tree.index() + n)
        break
      case "k":
      case "up":
        move(tree.index() - n)
        break
      case "gg":
        move(0)
        break
      case "G":
        move(tree.rows().length - 1)
        break
      case "pageup":
        move(tree.index() - treeRows())
        break
      case "pagedown":
        move(tree.index() + treeRows())
        break
      case "h":
      case "left":
        if (item?.folder && tree.expanded().has(item.path)) void tree.toggle(item.path)
        else if (item && dirname(item.path) !== tree.root()) tree.select(dirname(item.path))
        break
      case "l":
      case "right":
        if (!item?.folder) break
        if (!tree.expanded().has(item.path)) void tree.toggle(item.path)
        else if (tree.rows()[tree.index() + 1]?.depth > item.depth) move(tree.index() + 1)
        break
      case "return":
        open()
        break
      case "C":
        if (item?.folder) void changeRoot(item.path)
        else notice("Choose a folder first")
        break
      case "u":
      case "U":
        void changeRoot(dirname(tree.root()), true, key === "U")
        break
      case ".":
        void tree.dotfiles()
        break
      case "[":
      case "]":
        resize(left() + (key === "]" ? 2 : -2))
        break
    }
  }
  const kind = () => overlay() ?? (mark() ? "visual" : mode())
  const guide = createMemo(() => hints(kind()))
  const helpSize = () => Math.max(2, Math.min(rows() - (narrow() ? 1 : 4), 14))
  function showHelp() {
    turn(0)
    seq("")
    explain(!help())
  }
  function back() {
    if (help()) explain(false)
    else if (overlay()) dismiss()
    else if (mark()) select(undefined)
    else if (mode() === "prompt") setMode("reader")
    else leave()
  }
  function pasteText(text: string) {
    if (overlay()) {
      update((q) => (q + label(text)).slice(0, 1024))
      choose(0)
    } else if (mode() === "prompt" && !sending()) input?.insertText(text)
  }
  function onPaste(e: PasteEvent) {
    if (!panel.focused) return
    e.preventDefault()
    e.stopPropagation()
    if (edit()) {
      editor?.handlePaste(e)
      return
    }
    if (!help()) pasteText(new TextDecoder().decode(e.bytes))
  }
  function onKey(e: KeyEvent) {
    if (!panel.focused || e.eventType === "release") return
    e.preventDefault()
    e.stopPropagation()
    if (edit()) {
      editor?.handleKeyPress(e)
      return
    }
    if (isToggleKey(e)) {
      if (!e.repeated) leave()
      return
    }
    const ch = character(e)
    const key = keyName(e)
    if (key === "f1" || (key === "?" && (help() || (!overlay() && mode() !== "prompt")))) {
      showHelp()
      return
    }
    if (key === "escape" || key === "ctrl+c") {
      seq("")
      if (key === "escape" || help() || overlay() || mark() || mode() === "prompt") back()
      return
    }
    if (help()) {
      const by =
        key === "j" || key === "down"
          ? 1
          : key === "k" || key === "up"
            ? -1
            : key === "pagedown"
              ? helpSize()
              : key === "pageup"
                ? -helpSize()
                : 0
      turn((p) => clamp(p + by, 0, guide().length - helpSize()))
      return
    }
    if ((overlay() || mode() === "prompt") && key === "ctrl+v") {
      const target = kind()
      void paste()
        .then((s) => {
          if (!stopped && kind() === target && !help()) pasteText(s)
        })
        .catch(() => notice("Use your terminal paste shortcut"))
      return
    }
    if (overlay()) {
      switch (key) {
        case "return":
          accept()
          break
        case "backspace":
          update((q) => Array.from(q).slice(0, -1).join(""))
          choose(0)
          break
        case "ctrl+u":
          update("")
          choose(0)
          break
        case "up":
        case "ctrl+p":
          choose((i) => Math.max(0, i - 1))
          break
        case "down":
        case "ctrl+n":
          choose((i) => clamp(i + 1, 0, result().items.length - 1))
          break
        default:
          if (ch && !e.ctrl && !e.meta) {
            update((q) => (q + ch).slice(0, 1024))
            choose(0)
          }
      }
      return
    }
    if (key === "tab" || key === "backtab") {
      tab(key === "backtab")
      return
    }
    if (mode() === "prompt") {
      if (sending()) return
      if (key === "return" && !e.shift) {
        if (!e.repeated) {
          if (input?.plainText === "/sge") {
            saveDraft("")
            leave()
          } else void send()
        }
        return
      }
      if (e.shift && key === "return") input?.insertText("\n")
      else input?.handleKeyPress(e)
      return
    }
    if (key === "ctrl+p") {
      ask("file")
      return
    }
    if (key === "ctrl+shift+f") {
      ask("grep")
      return
    }
    if (key === "ctrl+f" || key === "/") {
      ask("find", key === "/")
      return
    }
    if (key === ":") {
      ask("command")
      return
    }
    if (key === "r") {
      refresh()
      return
    }
    if (e.meta || e.option) return
    clearTimeout(keyTimer)
    const binding = command(sequence(), key, mode(), !!mark())
    if (binding.pending !== undefined) {
      seq(binding.pending)
      keyTimer = setTimeout(() => seq(""), 1200)
      return
    }
    seq("")
    if (mode() === "tree") browse(binding.action, binding.count)
    else navigate(binding.action, binding.count)
  }
  const keys = ctx.renderer.keyInput
  keys.prependListener("keypress", onKey)
  keys.prependListener("paste", onPaste)
  onCleanup(() => {
    keys.off("keypress", onKey)
    keys.off("paste", onPaste)
  })

  const start = () => Math.max(0, Math.min(choice() - 2, result().items.length - maxHits()))
  const maxHits = () => Math.max(1, Math.min(9, rows() - 5))
  const lineColors = createMemo(() => {
    const p = point().row,
      anchor = mark()?.row ?? p
    const colors = new Map<number, { gutter: ReturnType<typeof accent>; content: ReturnType<typeof bg> }>()
    for (
      let i = Math.max(top(), Math.min(p, anchor));
      i <= Math.min(top() + rows(), Math.max(p, anchor));
      i++
    ) {
      colors.set(i, {
        gutter: i === p ? active() : bg(),
        content: mark()?.whole ? t().background.selection : mode() === "reader" ? bg() : t().background.base,
      })
    }
    return colors
  })
  function syncCode() {
    if (!code || code.isDestroyed || !src() || edit() || code.width < 4 || code.height < 1) return
    const { row, col } = point()
    if (wrap()) {
      const sources = code.lineInfo.lineSources
      const y = sources.indexOf(row)
      code.scrollY = y >= 0 ? clamp(code.scrollY, y - rows() + 1, y) : top()
      code.scrollX = 0
    } else {
      code.scrollY = top()
      code.scrollX = clamp(code.scrollX, col - code.width + 2, col)
    }
    code.onSelectionChanged(null)
    const anchor = mark()
    if (mode() !== "reader" || anchor?.whole || wrap()) {
      return
    }
    const screen = (p: Point) => ({
      x: code!.x + p.col - code!.scrollX,
      y: code!.y + p.row - code!.scrollY,
    })
    const a = anchor ?? point(),
      b = point()
    const forward = a.row < b.row || (a.row === b.row && a.col <= b.col)
    const last = screen(forward ? b : a)
    if (a.row === b.row && a.col === b.col) last.x++
    const visible = new Selection(code, screen(forward ? a : b), last)
    visible.isActive = true
    visible.isStart = true
    code.onSelectionChanged(visible)
  }
  createEffect(() => {
    src()
    point()
    rows()
    top()
    wrap()
    void panel.width
    highlighted()
    mode()
    mark()
    edit()
    clearTimeout(paintTimer)
    paintTimer = setTimeout(() => {
      paintSyntaxWindow()
      syncCode()
    }, 0)
  })
  function clickCode(event: MouseEvent, drag = false) {
    if (help() || overlay() || edit() || !code) return
    const idx = Math.max(0, event.y - code.y + code.scrollY)
    const row = wrap() ? (code.lineInfo.lineSources[idx] ?? idx) : idx
    if (!drag) setMode("reader")
    else if (!mark()) select({ ...point(), whole: false })
    position({ row, col: Math.max(0, event.x - code.x + code.scrollX) })
  }
  function wheel(e: MouseEvent) {
    return e.scroll?.direction === "up" ? -3 : 3
  }
  let lastClick = 0,
    lastPath = ""
  function clickTree(i: number) {
    if (help() || overlay() || edit()) return
    const item = tree.rows()[i]
    if (!item) return
    const double = lastPath === item.path && performance.now() - lastClick < 350
    lastPath = item.path
    lastClick = performance.now()
    setMode("tree")
    if (double && item.folder) return
    move(i)
    if (item.folder || double) open()
  }
  const info = () =>
    src()
      ? (plain() ? "Plain text" : (src()?.language ?? "Plain text")) +
        (src()?.partial ? " · partial" : "") +
        "  " +
        (point().row + 1) +
        ":" +
        (point().col + 1) +
        "/" +
        src()!.lines.length
      : ""
  const gitText = () => [git()?.branch, git()?.note].filter(Boolean).join(" · ")
  const readerPath = () => (path() ? label(relative(tree.root(), path())) : "Preview")
  const directoryName = () => label(ctx.ui.format.path(tree.root()))
  const sessionHint = () => (tree.root() === base ? "" : "  ·  Agent " + label(ctx.ui.format.path(base)))
  const statusText = () =>
    help()
      ? "↑ ↓ Scroll   Esc Back"
      : edit()
        ? "Vim owns keyboard   :q Return"
        : overlay()
          ? "↑ ↓ Move   Enter Choose   Esc Cancel"
          : mode() === "prompt"
            ? "Enter Send & close   Ctrl+V Paste   Esc Back"
            : mark()
              ? "y Copy   Esc Cancel"
              : mode() === "reader"
                ? "V Select   yy Copy   / Find   e Vim   Tab Prompt   Esc Close"
                : "Enter Open   Ctrl+P Files   :grep Text   Tab Reader   Esc Close"
  const blocked = () => !!(help() || overlay() || edit())
  return (
    <box flexGrow={1} width="100%" minHeight={0} backgroundColor={t().background.base}>
      <box height={1} flexDirection="row" backgroundColor={bg()} paddingX={1} gap={2}>
        <text fg={accent()}>
          <b>✧ STARGATE</b>
        </text>
        <text fg={t().syntax.keyword}>Explorer</text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={dim()}>
            {directoryName() + sessionHint()}
          </text>
        </box>
        <Show when={working() && !narrow()}>
          <text fg={t().syntax.number}>Agent working</text>
        </Show>
        <Show when={!narrow() && gitText()}>
          <text fg={green()}>{short(label(gitText()), Math.floor(panel.width * 0.36))}</text>
        </Show>
      </box>
      <box flexGrow={1} minHeight={0} flexDirection={narrow() ? "column" : "row"}>
        <box
          width={left()}
          height={narrow() ? "32%" : "100%"}
          backgroundColor={bg()}
          paddingX={1}
          onMouseScroll={(e) => {
            if (!blocked()) tree.scroll((y) => clamp(y + wheel(e), 0, tree.rows().length - treeRows()))
          }}
        >
          <box height={1} flexDirection="row" justifyContent="space-between">
            <text fg={mode() === "tree" ? accent() : dim()}>
              <b>{(mode() === "tree" ? "▸ " : "  ") + "FILES"}</b>
            </text>
            <text fg={dim()}>
              {tree.loading() ? "…" : (tree.rows().length ? tree.index() + 1 : 0) + "/" + tree.rows().length}
            </text>
          </box>
          <box
            flexGrow={1}
            minHeight={0}
            overflow="hidden"
            onSizeChange={function (this: BoxRenderable) {
              treeHeight(Math.max(1, this.height))
            }}
          >
            <Show
              when={tree.rows().length}
              fallback={<text fg={dim()}>{tree.loading() ? "Reading…" : "Empty folder"}</text>}
            >
              <Index each={tree.rows().slice(tree.offset(), tree.offset() + treeRows())}>
                {(row, i) => {
                  const picked = () => tree.index() === tree.offset() + i
                  const status = () => git()?.status.get(row().path)
                  return (
                    <box
                      flexDirection="row"
                      height={1}
                      backgroundColor={picked() ? active() : bg()}
                      onMouseDown={() => clickTree(tree.offset() + i)}
                    >
                      <text fg={picked() ? accent() : dim()}>
                        {(picked() ? "▎" : " ") +
                          " ".repeat(Math.min(2 * row().depth, Math.floor(left() / 3)))}
                      </text>
                      <text fg={row().folder ? t().syntax.keyword : row().link ? dim() : t().syntax.type}>
                        {row().link
                          ? "↗ "
                          : row().folder
                            ? tree.expanded().has(row().path)
                              ? "▾ "
                              : "▸ "
                            : icon(row().name)}
                      </text>
                      <box flexGrow={1} minWidth={0} paddingLeft={1}>
                        <text
                          truncate
                          fg={picked() ? t().text.base : row().folder ? accent() : t().text.base}
                        >
                          {label(row().name)}
                        </text>
                      </box>
                      <Show when={status()}>
                        <text fg={status() === "M" ? t().syntax.number : green()}>{status()}</text>
                      </Show>
                    </box>
                  )
                }}
              </Index>
            </Show>
          </box>
        </box>
        <Show when={!narrow()}>
          <box
            width={1}
            backgroundColor={t().border.base}
            onMouseDrag={(e) => {
              if (!blocked()) resize(e.x)
            }}
          />
        </Show>
        <box flexGrow={1} minWidth={0} minHeight={0}>
          <box
            height={1}
            paddingX={1}
            flexDirection="row"
            gap={1}
            backgroundColor={mode() === "reader" ? active() : bg()}
          >
            <text fg={mode() === "reader" ? accent() : dim()}>
              {edit()
                ? "VIM"
                : mark()
                  ? mark()?.whole
                    ? "VISUAL LINE"
                    : "VISUAL"
                  : mode() === "reader"
                    ? "▸"
                    : " "}
            </text>
            <box flexGrow={1} minWidth={0}>
              <text truncate fg={t().text.base}>
                {readerPath()}
              </text>
            </box>
            <text fg={dim()}>{edit() ? ":q Return" : info()}</text>
          </box>
          <box
            ref={(el) => (reader = el)}
            flexGrow={1}
            minHeight={0}
            overflow="hidden"
            onSizeChange={() => {
              height(Math.max(1, reader?.height || 1))
              if (src()) position(point())
            }}
            onMouseScroll={(e) => {
              if (!blocked()) {
                scrollReader(clamp(top() + wheel(e), 0, (src()?.lines.length ?? 0) - rows()))
              }
            }}
            onMouseDown={(e) => clickCode(e)}
            onMouseDrag={(e) => clickCode(e, true)}
          >
            <Show
              when={edit()}
              keyed
              fallback={
                <Show
                  when={src()}
                  keyed
                  fallback={
                    <box padding={2} gap={1}>
                      <text fg={accent()}>{error() ? label(error()) : "Choose a file to preview"}</text>
                      <text fg={dim()}>Ctrl+P Find a file</text>
                      <text fg={dim()}>:grep Search file contents</text>
                      <text fg={dim()}>? Keyboard shortcuts</text>
                    </box>
                  }
                >
                  {(file) => (
                    <line_number
                      width="100%"
                      height="100%"
                      fg={dim()}
                      paddingRight={2}
                      lineColors={lineColors()}
                      lineSigns={new Map([[point().row, { before: "▸", beforeColor: accent() }]])}
                    >
                      <code
                        ref={(el) => {
                          code = el
                        }}
                        width="100%"
                        height="100%"
                        filetype={deferSyntax() ? undefined : file.language}
                        content={file.display}
                        selectionBg={t().syntax.function}
                        selectionFg={t().background.base}
                        onSizeChange={() => {
                          clearTimeout(paintTimer)
                          paintTimer = setTimeout(syncCode, 0)
                        }}
                        fg={t().text.base}
                        syntaxStyle={highlighted()}
                        conceal={false}
                        selectable={false}
                        wrapMode={wrap() ? "char" : "none"}
                        onHighlight={(tokens) => {
                          if (src() === file) {
                            unstyled(tokens.length === 0)
                            // OpenTUI replaces the text buffer when it applies these tokens.
                            // Restore the viewport after that replacement.
                            clearTimeout(paintTimer)
                            paintTimer = setTimeout(syncCode, 0)
                          }
                          return tokens
                        }}
                      />
                    </line_number>
                  )}
                </Show>
              }
            >
              {(target) => (
                <Vim ctx={ctx} edit={target} attach={(term) => (editor = term)} done={finishEdit} />
              )}
            </Show>
          </box>
        </box>
      </box>
      <box
        height={mode() === "prompt" ? 3 : 1}
        flexDirection="row"
        paddingX={1}
        backgroundColor={mode() === "prompt" ? active() : bg()}
        onMouseDown={() => {
          if (!blocked()) setMode("prompt")
        }}
      >
        <text fg={mode() === "prompt" ? green() : accent()}>{sending() ? " Sending… " : " › "}</text>
        <Show
          when={mode() === "prompt"}
          fallback={
            <text truncate fg={dim()}>
              {draft() ? label(draft()) : "Ask OpenCode…  ·  Tab to focus" + sessionHint()}
            </text>
          }
        >
          <textarea
            ref={(el) => {
              input = el
            }}
            initialValue={draft()}
            flexGrow={1}
            minWidth={0}
            height={3}
            focused={!help() && !sending()}
            textColor={t().text.base}
            focusedTextColor={t().text.base}
            placeholder="Message this session…"
            onContentChange={() => {
              if (input && !sending()) saveDraft(input.plainText)
            }}
          />
        </Show>
      </box>
      <box height={1} flexDirection="row" paddingX={1} gap={2}>
        <text fg={t().syntax.keyword}>
          <b>{edit() ? "VIM" : kind().toUpperCase()}</b>
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={msg() ? t().syntax.number : dim()}>
            {msg() || statusText()}
          </text>
        </box>
        <text fg={green()}>{sequence()}</text>
        <text
          fg={accent()}
          onMouseDown={() => {
            if (!edit()) showHelp()
          }}
        >
          {edit() ? ":q" : help() ? "Esc Back" : mode() === "prompt" || overlay() ? "F1 Help" : "? Help"}
        </text>
      </box>
      <Show when={overlay()}>
        <box
          position="absolute"
          top={2}
          left="5%"
          width="90%"
          backgroundColor={bg()}
          border
          borderColor={accent()}
          paddingX={1}
        >
          <text truncate fg={dim()}>
            {pickerTitle() +
              "    " +
              (overlay() === "find" && mode() === "reader" ? readerPath() : directoryName())}
          </text>
          <text truncate fg={accent()}>
            {(overlay() === "command" ? ": " : "› ") + query() + "▏"}
          </text>
          <Show
            when={overlay() !== "command"}
            fallback={<text fg={dim()}>q Close grep Search root Reset wrap Toggle 42 Go to line</text>}
          >
            <text fg={dim()}>{closeCommand() ? "Enter Close Explorer" : result().status}</text>
            <For each={result().items.slice(start(), start() + maxHits())}>
              {(hit, i) => (
                <box
                  height={1}
                  backgroundColor={choice() === start() + i() ? active() : bg()}
                  onMouseDown={() => {
                    if (!help()) {
                      choose(start() + i())
                      accept()
                    }
                  }}
                >
                  <text truncate fg={choice() === start() + i() ? accent() : t().text.base}>
                    {(choice() === start() + i() ? "▸ " : "  ") +
                      label(relative(tree.root(), hit.path)) +
                      (hit.detail ? ":" + (hit.row + 1) + "  " + hit.detail : "")}
                  </text>
                </box>
              )}
            </For>
          </Show>
        </box>
      </Show>
      <Show when={help()}>
        <box
          position="absolute"
          top={1}
          left="5%"
          width="90%"
          paddingX={2}
          border
          borderColor={accent()}
          backgroundColor={bg()}
          onMouseScroll={(e) => turn((i) => clamp(i + wheel(e), 0, guide().length - helpSize()))}
        >
          <text fg={accent()}>
            <b>
              {kind().toUpperCase() +
                "   /   SHORTCUTS     " +
                (page() + 1) +
                "–" +
                Math.min(page() + helpSize(), guide().length) +
                " of " +
                guide().length}
            </b>
          </text>
          <For each={guide().slice(page(), page() + helpSize())}>
            {([key, action], i) => (
              <box flexDirection="row" height={1}>
                <text width={Math.min(22, Math.floor(panel.width * 0.35))} truncate fg={t().syntax.keyword}>
                  {key}
                </text>
                <box flexGrow={1} minWidth={0}>
                  <text truncate fg={t().text.base}>
                    {action}
                  </text>
                </box>
                <text fg={accent()}>
                  {guide().length <= helpSize()
                    ? " "
                    : i() === Math.round(((helpSize() - 1) * page()) / (guide().length - helpSize()))
                      ? "█"
                      : "│"}
                </text>
              </box>
            )}
          </For>
          <text fg={dim()} onMouseDown={showHelp}>
            ↑ ↓ Scroll PgDn More ? or Esc Close
          </text>
        </box>
      </Show>
    </box>
  )
}
