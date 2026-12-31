import { actions as contextActions } from "../common/actions.js"
import { filePosition, identifierAt, sourceColumn, wrapOffset } from "../common/navigation.js"
import { treeActions } from "./context.js"
import { lineHistory } from "../git/inspect.js"
import { Markdown, renderable } from "../common/markdown.js"
import { symbolPeek } from "../common/peek.js"
import { syntaxRules, withFallback } from "../common/syntax.js"
import {
  getTreeSitterClient,
  resolveImageRenderProtocol,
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
  ScrollBoxRenderable,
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
import { basename, dirname, relative, resolve } from "node:path"
import {
  inside,
  folderHint,
  toolMissing,
  extension,
  language,
  readSource,
  UnsupportedPreview,
  version,
  label,
  short,
  clamp,
  selection,
  type Source,
  type Mark,
  type Point,
} from "../common/files.js"
import {
  character,
  keyName,
  command,
  nextPane,
  pageStep,
  cursor,
  viewport,
  motion,
} from "../common/controls.js"
import {
  create,
  question,
  transfer,
  renameItem,
  trash,
  restore,
  type Receipt,
  type Transfer,
  type Action,
  type Batch,
} from "./manage.js"
import { hasThumbnail, previewImages, type Thumbnail } from "./thumbnail.js"
import { history } from "./organize.js"
import { places } from "./places.js"
import { treeState, type Nav } from "./tree.js"
import {
  type Props,
  locationFor,
  isToggleKey,
  copy,
  paste,
  submit,
  homeSender,
  openInDefaultApp,
} from "../common/host.js"
import {
  fuzzy,
  matches,
  retainHit,
  search,
  type Hit,
  type PathCache,
  type Results,
} from "../common/search.js"
import { Vim, type Edit } from "./vim.js"
import { refreshGit, type GitState } from "../git/status.js"
import { fitHints, hints, type Pane, type Picker } from "../common/help.js"

type LargeSyntax = { file: Source; tokens: SimpleHighlight[]; offsets: number[] }
const deletions = new Map<string, Receipt[]>()
const drafts = new Map<string, { text: string; paths?: string[] }>()
const pending = new Set<string>()
const origin = { row: 0, col: 0 }
function canRender(file?: Source) {
  return file?.language === "markdown" && !file.partial && renderable(file.display, file.lines.length)
}
function languageName(file: Source) {
  return file.language === "typescriptreact" ? "TSX" : (file.language ?? "Plain text")
}
// OpenTUI only invokes onHighlight after a parser error if a chunk
// processor is present. Avoid allocating ranges on the large-file path.
function fallbackFor(file: Source) {
  return file.language && file.display.length <= 64 * 1024 ? <T,>(chunks: T[]) => chunks : undefined
}
// OpenTUI bundles these grammars. Warm at most one visible grammar on first
// use, without scanning the filesystem or requesting optional remote parsers.
const primed = new Set<string>()
function warmParser(path?: string) {
  const type = path && language(path)
  if (
    !type ||
    primed.has(type) ||
    !["typescript", "typescriptreact", "javascript", "markdown"].includes(type)
  )
    return
  primed.add(type)
  void getTreeSitterClient()
    .highlightOnce(" ", type)
    .catch(() => primed.delete(type))
}
export function Workspace({
  ctx,
  panel,
  base,
  sessionDir,
  switchView,
}: Props & { base: string; sessionDir: string }) {
  const sessionID = panel.sessionID
  // A Home draft or undo stack belongs to this launch directory, never a chat.
  const id = sessionID ?? "home:" + base
  const [state, save] = ctx.storage.store("explorer-v1", { initial: { projects: {} as Record<string, Nav> } })
  const saved = untrack(() => state.projects[base])
  const overlays: (() => boolean)[] = []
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
  const peek = symbolPeek(ctx, () => rows() + 3)
  const ui = contextActions(
    ctx,
    () => panel.width,
    () => ctx.renderer.height,
    notice,
  )
  overlays.push(peek.active, ui.active)
  const [attached, setAttached] = createSignal<string[] | undefined>(drafts.get(id)?.paths)
  function attach(paths?: string[]) {
    setAttached(paths)
    const saved = drafts.get(id)
    if (saved) saved.paths = paths
  }
  const attachments = () => (mode() === "prompt" && attached() ? new Set(attached()) : marks())
  const [inFolder, restrict] = createSignal<string>()
  function filesMenu(row = tree.current(), point?: MouseEvent) {
    if (!row || blocked() || busy() || mode() === "prompt") return
    seq("")
    lastPath = ""
    const root = tree.root()
    treeActions(
      ui,
      row,
      root,
      marks(),
      origins,
      hasThumbnail(row.path),
      !!staged(),
      (key, paths) => {
        if (stopped || blocked() || busy() || root !== tree.root() || !tree.rows().includes(row))
          return notice("Selection changed")
        if (key === "ask") {
          attach(paths)
          return setMode("prompt")
        }
        if (key === "cancel") return stage(undefined)
        if (key === "external") return launchFile(row.path, root)
        if (key === "find") {
          ask("grep")
          restrict(row.path)
          return
        }
        if (["C", "B", "return"].includes(key)) {
          tree.select(row.path)
          setMode("tree")
          return browse(key, 1)
        }
        fileCommand(key, paths, row.folder ? row.path : dirname(row.path))
      },
      point,
    )
  }
  function hitMenu(hit: Hit, e?: MouseEvent) {
    const title = relative(tree.root(), hit.path)
    ui.menu(
      title,
      [
        {
          name: "Reveal in tree",
          run: () => {
            dismiss()
            setMode("tree")
            void tree.reveal(hit.path).then((ok) => {
              if (ok) previewSelected({ dest: hit, immediate: true })
            })
          },
        },
        { name: "Copy relative path", run: () => copy(title) },
        {
          name: "Ask OpenCode…",
          run: () => {
            dismiss()
            attach([hit.path])
            setMode("prompt")
          },
        },
      ],
      e,
    )
  }
  function codeMenu(e?: MouseEvent) {
    const s = src()
    if (!s) return
    const pos = point(),
      root = tree.root()
    const target = { root, path: s.path, ...pos, text: s.lines[pos.row], hidden: tree.hidden() }
    const where = relative(base, s.path) + ":" + (pos.row + 1)
    const excerpt = selection(s, pos, mark())
    ui.menu(
      where,
      [
        { name: "Follow definition", hint: "gd", run: () => peek.open(target, true, true) },
        { name: "Find references", hint: "gr", run: () => peek.open(target, false) },
        { name: "Type and documentation", hint: "K", run: () => peek.inspect(target, ui) },
        {
          name: "File outline",
          hint: ":outline",
          run: () =>
            peek.outline(target, ui, (row) => {
              setRaw(true)
              setMode("reader")
              position({ row, col: 0 }, true)
            }),
        },
        {
          name: "Line history",
          run: () =>
            ui.load("Line history", async (signal) => {
              const info = await lineHistory(root, s.path, pos.row, signal)
              return {
                title: where,
                body: info.body,
                items: info.link
                  ? [
                      { name: "Read linked PR", run: () => switchView("github", info.link) },
                      { name: "Copy PR link", run: () => copy(info.link!) },
                    ]
                  : [],
              }
            }),
        },
        { name: "Copy path and line", run: () => copy(where) },
        {
          name: "Ask about selection…",
          run: () => {
            saveDraft(draft() + (draft() ? "\n" : "") + where + "\n" + excerpt + "\n")
            attach([])
            setMode("prompt")
          },
        },
      ],
      e,
    )
  }
  function contextMenu() {
    if (help() || edit() || dialog() || tools.active() || mode() === "prompt") return
    if (overlay()) {
      const h = result().items[choice()]
      if (h) hitMenu(h)
      return
    }
    if (mode() === "tree") filesMenu()
    else codeMenu()
  }
  const [treeRows, treeHeight] = createSignal(20)
  const visibleRows = createMemo(() => tree.rows().slice(tree.offset(), tree.offset() + treeRows()))
  const [hintsByPath, setHints] = createSignal(new Map<string, "empty" | "filtered">())
  const [hintRevision, checkFolders] = createSignal(0)
  createEffect(() => {
    hintRevision()
    const folders = visibleRows().filter((row) => row.folder && !row.link)
    const hidden = tree.hidden()
    if (!folders.length) {
      setHints(new Map())
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    // Let scrolling settle before probing. Never enumerate the rest of the tree.
    const timer = setTimeout(async () => {
      const next = new Map<string, "empty" | "filtered">()
      for (const row of folders) {
        const hint = await folderHint(row.path, hidden, signal)
        if (signal.aborted) return
        if (hint) next.set(row.path, hint)
      }
      setHints(next)
    }, 40)
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })
  const [width, resize] = createSignal(saved?.width ?? 0)
  const narrow = () => panel.width < 60
  const left = () =>
    narrow()
      ? panel.width
      : clamp(width() || Math.round(panel.width * 0.28), 18, Math.min(42, panel.width - 38))
  const [src, source] = createSignal<Source>()
  const [raw, setRaw] = createSignal(false)
  const rendered = () => !raw() && canRender(src())
  let documentView: ScrollBoxRenderable | undefined
  let documentTop = 0
  function rememberScroll() {
    if (rendered() && documentView && !documentView.isDestroyed) documentTop = documentView.scrollTop
  }
  const [path, showPath] = createSignal("")
  const [error, fail] = createSignal("")
  const [point, setPoint] = createSignal<Point>(origin)
  const [top, scroll] = createSignal(saved?.top ?? 0)
  const [mark, select] = createSignal<Mark>()
  const [wrap, setWrap] = createSignal(false)
  const [edit, editing] = createSignal<Edit>()
  const [git, setGit] = createSignal<GitState>()
  const working = () => !!sessionID && ctx.data.session.status(sessionID) === "running"
  const [overlay, picker] = createSignal<Picker>()
  const [slashFind, setSlashFind] = createSignal(false)
  const [query, update] = createSignal("")
  const closeCommand = () => overlay() === "find" && slashFind() && query() === "sge"
  const [result, results] = createSignal<Results>({ items: [], status: "" })
  const [choice, choose] = createSignal(0)
  let pinned: Hit | undefined
  function moveResult(by: number) {
    const hits = result().items
    const index = clamp(choice() + by, 0, hits.length - 1)
    if (overlay() === "file") pinned = hits[index]
    choose(index)
  }
  const [help, explain] = createSignal(false)
  const [page, turn] = createSignal(0)
  const [marks, setMarks] = createSignal(new Set<string>(), { equals: false })
  const origins = new Map<string, string>()
  function clearMarked() {
    origins.clear()
    setMarks(new Set<string>())
  }
  const [staged, stage] = createSignal<Transfer>()
  const visits = history()
  const tools = places(ctx, {
    base,
    root: tree.root,
    rows,
    notice,
    jump: (dir) => void changeRoot(dir),
    toggle: toggleMark,
    marks,
    stage,
    perform,
  })
  overlays.push(tools.active)
  const [dialog, modal] = createSignal<Batch & { action: Action; dir: string }>()
  const [name, rename] = createSignal("")
  let undoRequested = false
  const [busy, doing] = createSignal("")
  const [draft, changeDraft] = createSignal(drafts.get(id)?.text ?? "")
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
  let pendingPreview: (() => void) | undefined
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
  const thumbnails = previewImages()
  let treePage: ReturnType<typeof thumbnails.watch>
  let resultPage: ReturnType<typeof thumbnails.watch>
  const thumbnailError = (file: string) =>
    extension(file) === "pdf" ? "PDF file · no preview" : "Image file · no preview"
  function mediaInfo(file: string, image: Thumbnail) {
    if (extension(file) !== "pdf") return extension(file).toUpperCase() + "  ·  Enter Open"
    const total = image.pages ? "/" + image.pages : ""
    const arrows = image.pages === 1 ? "" : "  ← →"
    return "PDF · Page " + image.page + total + arrows + "  ·  Enter Open"
  }
  function pixels(columns: number, lines: number) {
    const renderer = ctx.renderer
    const resolution = renderer.resolution
    if (resolveImageRenderProtocol("auto", renderer.capabilities, !!resolution) === "blocks") return
    return {
      width: columns * (resolution ? resolution.width / renderer.terminalWidth : 10),
      height: lines * (resolution ? resolution.height / renderer.terminalHeight : 20),
    }
  }
  const [picture, showPicture] = createSignal<Thumbnail>()
  const highlighted = createMemo(() =>
    SyntaxStyle.fromTheme(syntaxRules(ctx.theme), ctx.renderer.nativeScene),
  )
  const t = () => ctx.theme
  const accent = () => t().syntax.function
  const green = () => t().diff.text.added
  const dim = () => t().text.muted
  const bg = () => t().background.raised.base
  const active = () => t().background.raised.max
  const location = () => locationFor(ctx, sessionID)?.directory
  createEffect(() => {
    if (!sessionID || location() === sessionDir || edit()) return
    ctx.ui.toast.show({
      message: "Location changed. Reopen Stargate to browse the new directory.",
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
    treePage = undefined
    showPicture(undefined)
    read?.abort()
    syntaxWindow = undefined
    parseFull = undefined
    cancelSyntaxFrame?.()
    cancelSyntaxFrame = undefined
    clearTimeout(timer)
    pendingPreview = undefined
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
  type PreviewOptions = { immediate?: boolean; dest?: Point; keep?: boolean; activate?: "edit" | "open" }
  function preview(file: string, { immediate, dest = origin, keep, activate }: PreviewOptions = {}) {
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
      documentTop = 0
      setRaw(activate === "open" && mode() === "reader")
      scroll(0)
      remember("")
    }
    if (hasThumbnail(file)) {
      if (activate) void launchFile(file, root)
      treePage = thumbnails.watch(
        file,
        root,
        c.signal,
        () => pixels(reader?.width || panel.width, rows()),
        (image) => {
          if (tree.root() !== root) return
          fail("")
          showPicture(image)
        },
        () => fail(thumbnailError(file)),
        rapid && !activate && !immediate ? 50 : 0,
      )
      return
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
        if (activate === "edit" && mode() === "reader") void editFile()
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
          if (activate && err instanceof UnsupportedPreview && tree.root() === root)
            void launchFile(file, root, c.signal)
        }
      }
    }
    if (rapid && !activate && !immediate && !cached) {
      pendingPreview = () => {
        clearTimeout(timer)
        pendingPreview = undefined
        void fetchFile()
      }
      timer = setTimeout(pendingPreview, 50)
    } else void fetchFile()
  }
  function previewSelected(options?: PreviewOptions) {
    const item = tree.current()
    if (item && !item.folder) preview(item.path, options)
  }
  function move(to: number) {
    steps++
    const prior = tree.current()
    const row = tree.move(to)
    if (row?.path === prior?.path && path() === row?.path && treePage) return
    previewSelected()
  }
  function open() {
    const item = tree.current()
    if (!item) return
    if (item.folder) {
      const hint = hintsByPath().get(item.path)
      if (hint) notice(hint === "empty" ? "Empty folder" : "No visible entries · . toggles dotfiles")
      void tree.toggle(item.path)
      return
    }
    if (hasThumbnail(item.path)) {
      if (path() !== item.path) preview(item.path, { immediate: true })
      void launchFile(item.path, tree.root())
      return
    }
    setMode("reader")
    if (item.path !== src()?.path) preview(item.path, { activate: "edit" })
    else void editFile()
  }
  async function openExternally() {
    const file = overlay()
      ? result().items[choice()]?.path
      : mode() === "tree"
        ? tree.current()?.path
        : path()
    if (!file || (mode() === "tree" && !overlay() && tree.current()?.folder)) {
      notice("Choose a file to open")
      return
    }
    if (overlay()) {
      dismiss()
      steps++
      preview(file, { immediate: true })
    }
    if (tree.current()?.path !== file) void tree.reveal(file)
    return launchFile(file, tree.root())
  }
  async function launchFile(file: string, root: string, signal?: AbortSignal) {
    // Desktop launchers can exit before the viewer closes. Set focus now so
    // a late exit cannot pull the user away from a new pane or prompt.
    if (mode() === "reader") setMode("tree")
    notice("Opening in the default app…")
    try {
      await openInDefaultApp(file, root, signal)
      if (!stopped && !signal?.aborted) notice("Sent to the default app")
    } catch (error) {
      if (!stopped && !signal?.aborted) notice(error instanceof Error ? error.message : "Could not open file")
    }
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
  const here = () => ({
    root: tree.root(),
    selected: tree.current()?.path ?? "",
    expanded: [...tree.expanded()],
  })
  function travel(by: number) {
    const to = visits.go(here(), by)
    if (to) void changeRoot(to.root, false, false, to)
    else notice("No more history")
  }
  async function changeRoot(dir: string, up = false, show = false, restore?: ReturnType<typeof here>) {
    peek.close()
    const previous = tree.root()
    if (!restore && dir !== previous) visits.visit(here())
    steps++
    recentSyntax = undefined
    stopRead()
    source(undefined)
    showPath("")
    fail("")
    select(undefined)
    focus("tree")
    await tree.change(
      dir,
      restore?.expanded ?? (show ? [previous] : []),
      restore?.selected ?? (up ? previous : ""),
    )
    previewSelected({ immediate: true })
  }
  // Incoming events are local invalidations. Only entry and r fetch from a remote.
  let changedMedia: string | undefined
  onCleanup(
    ctx.data.on("filesystem.changed", (event) => {
      if (edit() || stopped) return
      invalidatePaths()
      const changed = resolve(event.location?.directory ?? base, event.data.file)
      if (recentSyntax?.file.path === changed) recentSyntax = undefined
      const parent = dirname(changed)
      if (visibleRows().some((row) => row.folder && row.path === parent)) checkFolders((n) => n + 1)
      if (parent !== tree.root() && !tree.expanded().has(parent) && changed !== path()) return
      cache.delete(changed)
      if (changed === path() && hasThumbnail(changed)) changedMedia = changed
      clearTimeout(changedTimer)
      changedTimer = setTimeout(() => {
        if (stopped || edit()) return
        void tree.refresh()
        gitRefresh(false)
        // A change to a neighbouring file should not jump a PDF back to page one.
        const reload = hasThumbnail(path()) ? changedMedia === path() : !cache.has(path())
        changedMedia = undefined
        if (path() && reload) {
          if (mark()) notice("File changed · r reloads after selection")
          else preview(path(), { immediate: true, dest: point(), keep: true })
        }
      }, 200)
    }),
  )
  function refresh() {
    invalidatePaths()
    recentSyntax = undefined
    void tree.refresh()
    gitRefresh("force")
    if (path()) preview(path(), { immediate: true, dest: point(), keep: true })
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
      preview(saved.file, { immediate: true, dest: { row: saved.row, col: saved.col }, keep: true })
    else previewSelected({ immediate: true })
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
    if (pane !== "prompt" && !draft()) attach(undefined)
    seq("")
    say("")
    select(undefined)
    focus(pane)
  }
  function toggleMark(file?: string) {
    if (!file || busy()) return
    if (staged()) {
      notice("Esc cancels staging before selecting")
      return
    }
    const next = marks()
    if (!next.delete(file)) {
      next.add(file)
      origins.set(file, tree.root())
    } else origins.delete(file)
    setMarks(next)
    say("")
  }
  function targets() {
    const item = tree.current()
    return marks().size ? [...marks()] : item ? [item.path] : []
  }
  function destination() {
    const row = tree.current()
    return !row ? tree.root() : row.folder ? row.path : dirname(row.path)
  }
  function fileCommand(key: string, chosen?: string[], at?: string) {
    if (busy()) {
      if (key === "u" && busy() === "Trashing…") undoRequested = true
      else notice("File operation in progress")
      return
    }
    const root = tree.root(),
      paths = chosen ?? targets(),
      dir = at ?? destination()
    say("")
    const group = { root, paths, roots: new Map(origins) }
    if (key === "pp") {
      if (marks().size && !staged()) return notice("Esc clears marks before pasting")
      const batch = staged()
      if (!batch) return notice("Use yy to copy or dd to cut first")
      void perform(
        batch.action === "copy" ? "Copying" : "Moving",
        async () => {
          await transfer(batch, root, dir)
          stage(undefined)
        },
        undefined,
        batch.paths,
      )
      return
    }
    if (staged()) return notice("Paste with pp or cancel with Esc first")
    if (key === "u") {
      const last = deletions.get(id)
      if (!last?.length) return notice("Nothing to undo")
      const count = last.length
      void perform(
        "Restoring",
        async () => {
          await restore(last)
          deletions.delete(id)
        },
        "Restored " + count + (count === 1 ? " item" : " items"),
      )
      return
    }
    if (!paths.length && key !== "a" && key !== "A") return notice("Choose an item")
    if (key === "Y") return tools.exportFiles(group)
    if ((key === "dd" || key === "cw") && paths.some((path) => inside(path, root)))
      return notice("Move outside the selected folder first")
    if (key === "yy" || key === "dd") {
      stage({ action: key === "yy" ? "copy" : "move", ...group })
      removeMarks(paths)
      return
    }
    if (key === "delete") {
      if (paths.some((path) => !inside(root, path)))
        return notice("Items outside this root · M Review marks before trashing")
      const undo: Receipt[] = []
      void perform(
        "Trashing",
        async () => {
          try {
            await trash({ root, paths }, undo)
          } finally {
            if (undo.length) {
              deletions.delete(id)
              if (deletions.size >= 32) deletions.delete(deletions.keys().next().value!)
              deletions.set(id, undo)
            } else undoRequested = false
          }
        },
        paths.length + (paths.length === 1 ? " item" : " items") + " moved to Wastebasket · u Undo",
        paths,
      )
      return
    }
    if (key === "cw" && paths.length > 1) return tools.rename(group)
    const actions: Record<string, Action> = { cw: "rename", a: "file", A: "folder" }
    const action = actions[key]
    if (!action) return
    rename(action === "rename" ? basename(paths[0]) : "")
    modal({ root: action === "rename" ? (origins.get(paths[0]) ?? root) : root, paths, action, dir })
  }
  function removeMarks(paths: string[]) {
    const next = marks()
    for (const p of paths) {
      next.delete(p)
      origins.delete(p)
    }
    setMarks(next)
  }
  async function perform(
    title: string,
    work: () => Promise<string | void>,
    success?: string,
    removed?: string[],
  ) {
    doing(title + "…")
    const initial = path()
    try {
      const result = await work()
      if (stopped) return
      if (removed) removeMarks(removed)
      else clearMarked()
      if (path() && path() === initial && !edit() && !mark()) {
        const previous = path()
        const missing = await version(previous).then(
          () => false,
          () => true,
        )
        if (!stopped && missing && previous === path() && !edit() && !mark()) {
          stopRead()
          showPath("")
          source(undefined)
          fail("")
        }
      }
      if (!stopped) notice(success ?? (result ? "Done · " + basename(result) : title + " complete"))
    } catch (error) {
      if (!stopped) notice(error instanceof Error ? error.message : "File operation failed")
    } finally {
      doing("")
      if (!stopped) {
        invalidatePaths()
        cache.clear()
        recentSyntax = undefined
        gitRefresh(false)
        void tree.refresh()
        if (path() && !edit() && !mark()) preview(path(), { immediate: true, keep: true, dest: point() })
        if (undoRequested) {
          undoRequested = false
          fileCommand("u")
        }
      }
    }
  }
  function dialogKey(key: string, ch: string) {
    const d = dialog()!
    if (key === "escape" || key === "ctrl+c") {
      modal(undefined)
      return
    }
    if (key === "return") {
      const value = name()
      if (!value.trim()) return
      modal(undefined)
      if (d.action === "rename")
        void perform("Renaming", () => renameItem(d.root, d.paths[0], value), undefined, d.paths)
      else void perform("Creating", () => create(d.root, d.dir, value, d.action === "folder"), undefined, [])
    } else if (key === "ctrl+u") rename("")
    else if (key === "backspace") rename((s) => Array.from(s).slice(0, -1).join(""))
    else if (ch) rename((s) => (s + ch).slice(0, 255))
  }
  function tab(back = false) {
    if (!back && mode() === "tree" && marks().size) return setMode("prompt")
    if (!back && mode() === "tree") pendingPreview?.()
    setMode(nextPane(mode(), back))
  }
  function saveDraft(value: string) {
    changeDraft(value)
    if (value) drafts.set(id, { text: value, paths: attached() })
    else drafts.delete(id)
  }
  const sendFromHome = homeSender(ctx, sessionDir, () => !stopped && panel.focused)
  async function send() {
    if (!draft().trim() || pending.has(id)) return
    pending.add(id)
    sendingNow(true)
    try {
      const text = question(draft(), base, [...attachments()])
      if (!sessionID) {
        const created = await sendFromHome(text)
        saveDraft("")
        if (!stopped && panel.focused) ctx.ui.router.navigate({ type: "session", sessionID: created })
        return
      }
      await submit(ctx, sessionID, sessionDir, text)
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
    if (working()) {
      notice("Agent working · wait before editing")
      return
    }
    try {
      if ((await version(s.path)) !== s.version) {
        notice("File changed · r to reload before editing")
        return
      }
      if (
        stopped ||
        s !== src() ||
        mode() !== "reader" ||
        overlay() ||
        help() ||
        edit() ||
        mark() ||
        working() ||
        location() !== sessionDir
      )
        return
      if (toolMissing("vim")) {
        notice("Install Vim to edit · browsing still works")
        return
      }
      say("")
      // The tree can be on a folder while the reader still shows a file.
      if (tree.current()?.path !== s.path) void tree.reveal(s.path)
      rememberScroll()
      editing({ file: s.path, line: point().row + 1 })
    } catch {
      notice("File unavailable")
    }
  }
  function finishEdit(message: string) {
    const file = edit()?.file
    batch(() => {
      setMode("tree")
      setRaw(false)
      source(undefined)
      editing(undefined)
    })
    if (!file || stopped) return
    invalidatePaths()
    cache.delete(file)
    if (recentSyntax?.file.path === file) recentSyntax = undefined
    preview(file, { immediate: true, dest: point(), keep: true })
    void tree.refresh()
    gitRefresh(false)
    if (message) notice(message)
  }

  const pickerTitle = () =>
    ({
      file: "Find files",
      grep: inFolder() ? "Find in " + basename(inFolder()!) : "Find text · files ≤4 MiB",
      find: mode() === "tree" ? "Filter paths" : "Find in file",
      command: "Command",
    })[overlay() ?? "file"]
  function ask(kind: Picker, slash = false) {
    restrict(undefined)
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
    pinned = undefined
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
    onCleanup(
      search(
        inFolder() ?? root,
        kind === "file" && filePosition(root, q) ? relative(root, filePosition(root, q)!.path) : q,
        kind === "grep",
        tree.hidden(),
        (page) => {
          if (!pinned || kind !== "file") return results(page)
          const stable = retainHit(page, pinned)
          batch(() => {
            results(stable.page)
            choose(stable.index)
          })
        },
        paths,
      ),
    )
  })
  function accept(readOnly = false) {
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
        case "actions":
          contextMenu()
          break
        case "outline": {
          const s = src()
          if (s)
            peek.outline(
              { root: tree.root(), path: s.path, ...point(), text: s.lines[point().row] },
              ui,
              (row) => {
                setRaw(true)
                setMode("reader")
                position({ row, col: 0 }, true)
              },
            )
          break
        }
        case "grep":
          ask("grep")
          break
        case "wrap":
          setRaw(true)
          setWrap(!wrap())
          break
        case "root":
          void changeRoot(base)
          break
        default:
          if (/^\d+$/.test(q)) {
            setMode("reader")
            setRaw(true)
            position({ row: Number(q) - 1, col: 0 }, true)
          } else notice("Use :q, :root, :wrap, :grep or a line number")
      }
      return
    }
    const pos = kind === "file" ? filePosition(tree.root(), q) : undefined
    if (pos) {
      dismiss()
      void tree.reveal(pos.path)
      setMode("reader")
      setRaw(true)
      preview(pos.path, { dest: pos, immediate: true })
      return
    }
    const hit = result().items[choice()]
    if (!hit) return
    dismiss()
    if (kind === "find") {
      if (mode() === "tree") {
        tree.select(hit.path)
        previewSelected({ activate: "open" })
      } else {
        setRaw(true)
        remember(q)
        position(hit, true)
      }
      return
    }
    steps++
    void tree.reveal(hit.path)
    setMode("reader")
    preview(hit.path, {
      immediate: true,
      activate: readOnly ? undefined : kind === "file" ? "edit" : "open",
      dest: hit,
    })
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
    if (rendered() && documentView && !documentView.isDestroyed) {
      const by = key === "j" || key === "down" ? 1 : key === "k" || key === "up" ? -1 : pageStep(key, rows())
      if (by) return documentView.scrollBy(by * n)
      if (key === "gg" || key === "G")
        return documentView.scrollTo(key === "gg" ? 0 : documentView.scrollHeight)
      if (key !== "return" && key !== "e") return
    }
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
      case "return":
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
      case " ":
      case "space":
        if (item && !item.link && !busy() && !staged()) {
          toggleMark(item.path)
          move(tree.index() + 1)
        } else if (item?.link) notice("Links are not supported")
        else if (staged()) notice("Esc cancels staging before selecting")
        break
      case "b":
        return tools.open("Places")
      case "B":
        return tools.bookmark(item?.folder && !item.link ? item.path : tree.root())
      case "H":
        return travel(-1)
      case "L":
        return travel(1)
      case "M":
        return marks().size ? tools.open("Selected") : notice("Space to mark items")
      case "P":
        if (staged() || marks().size) return notice("Esc clears selection before importing")
        return tools.importFiles()
      case "z":
        if (
          item &&
          !item.folder &&
          !item.link &&
          /\.(zip|tar|tgz|tbz2|txz|tar\.(gz|bz2|xz))$/i.test(item.name)
        )
          return tools.browse(item.path)
        return notice("Choose a ZIP or tar archive")
      case "Y":
      case "yy":
      case "dd":
      case "pp":
      case "cw":
      case "a":
      case "A":
      case "u":
      case "delete":
        fileCommand(key)
        break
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
      case "pagedown":
      case "ctrl+d":
      case "ctrl+u":
        move(tree.index() + pageStep(key, treeRows()) * n)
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
      case "backspace":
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
  const kind = () =>
    overlay() ?? (mark() ? "visual" : mode() === "reader" && rendered() ? "markdown" : mode())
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
    else if (mode() === "prompt") setMode(marks().size ? "tree" : "reader")
    else if (marks().size) {
      clearMarked()
      say("")
    } else if (staged()) {
      stage(undefined)
      say("")
    } else leave()
  }
  function pasteText(text: string) {
    if (tools.active()) return
    if (dialog()) {
      rename((s) => (s + label(text)).slice(0, 255))
      return
    }
    if (overlay()) {
      update((q) => (q + label(text)).slice(0, 1024))
      choose(0)
    } else if (mode() === "prompt" && !sending()) input?.insertText(text)
  }
  function onPaste(e: PasteEvent) {
    if (!panel.focused) return
    e.preventDefault()
    e.stopPropagation()
    if (ui.active()) return ui.paste(new TextDecoder().decode(e.bytes))
    if (edit()) {
      editor?.handlePaste(e)
      return
    }
    if (!help() && !peek.active()) pasteText(new TextDecoder().decode(e.bytes))
  }
  function onKey(e: KeyEvent) {
    if (!panel.focused || e.eventType === "release") return
    e.preventDefault()
    e.stopPropagation()
    if (ui.active()) return ui.key(e)
    if (peek.active()) return void peek.key(keyName(e), character(e))
    if (edit()) {
      editor?.handleKeyPress(e)
      return
    }
    if (tools.active()) {
      if (!e.repeated || ["up", "down", "backspace"].includes(e.name))
        tools.key(keyName(e), e.ctrl || e.meta ? "" : character(e))
      return
    }
    if (dialog()) {
      if (!e.repeated || ["up", "down", "backspace"].includes(e.name))
        dialogKey(keyName(e), e.ctrl || e.meta ? "" : character(e))
      return
    }
    if (isToggleKey(e)) {
      if (!e.repeated) leave()
      return
    }
    if (isToggleKey(e, "r") || isToggleKey(e, "g")) {
      if (!e.repeated && !overlay() && !help() && mode() !== "prompt" && !busy())
        switchView(e.name === "g" ? "github" : "review")
      return
    }
    const ch = character(e)
    const key = keyName(e)
    if (key === "f8" && !overlay() && !help() && mode() !== "prompt") return peek.forward()
    if ((key === "f4" || key === "menu") && !e.repeated) return contextMenu()
    if (key === "K" && !overlay() && !help() && mode() === "reader" && src())
      return void peek.inspect(
        { root: tree.root(), path: src()!.path, ...point(), text: src()!.lines[point().row] },
        ui,
      )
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
        key === "j" || key === "down" ? 1 : key === "k" || key === "up" ? -1 : pageStep(key, helpSize())
      turn((p) => clamp(p + by, 0, guide().length - helpSize()))
      return
    }
    if (key === "return" && e.repeated) return
    const pickerKind = overlay()
    const browsing = !pickerKind && mode() !== "prompt" && !mark()
    if (browsing && key === "m" && !e.meta && !e.option && canRender(src())) {
      rememberScroll()
      if (!e.repeated) setRaw(!raw())
      seq("")
      return
    }
    if ((key === "left" || key === "right") && !e.meta && !e.option && !e.shift) {
      const flip =
        pickerKind === "file"
          ? resultPage
          : browsing && (mode() === "reader" || tree.current()?.path === path())
            ? treePage
            : undefined
      if (flip) {
        seq("")
        flip(key === "right" ? 1 : -1)
        return
      }
    }
    if (
      (key === "ctrl+o" && ((pickerKind && pickerKind !== "command" && !closeCommand()) || browsing)) ||
      (key === "o" && browsing && !e.meta && !e.option && !e.super && !e.hyper)
    ) {
      if (!e.repeated) void openExternally()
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
      const step = pageStep(key, maxHits())
      if (overlay() !== "command" && step) {
        moveResult(step)
        return
      }
      if (overlay() === "file" && key === "ctrl+t") {
        const hit = result().items[choice()]
        if (hit) {
          toggleMark(hit.path)
          moveResult(1)
        }
        return
      }
      if (overlay() === "file" && key === "tab") {
        if (marks().size) {
          dismiss()
          setMode("prompt")
        } else accept(true)
        return
      }
      switch (key) {
        case "return":
          accept()
          break
        case "backspace":
          update((q) => Array.from(q).slice(0, -1).join(""))
          choose(0)
          break
        case "ctrl+u":
        case "ctrl+w":
          update("")
          choose(0)
          break
        case "up":
        case "ctrl+p":
          moveResult(-1)
          break
        case "down":
        case "ctrl+n":
          moveResult(1)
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
      if (key === "ctrl+p") {
        const list = [...attachments()]
        return ui.open({
          title: "Private · " + (sessionID ?? "New session") + " · " + base,
          body: question(draft(), base, list) || "Empty draft",
          items: list.map((p) => ({
            name: "Remove " + relative(base, p),
            run: () => attach(list.filter((item) => item !== p)),
          })),
        })
      }
      if (key === "ctrl+u" && attachments().size) {
        if (attached()) attach([])
        else clearMarked()
        return
      }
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
    if (
      e.meta ||
      e.option ||
      (e.repeated && mode() === "tree" && ["d", "p", "y", "a", "A", "delete", "u"].includes(key))
    )
      return
    clearTimeout(keyTimer)
    if (sequence() === "g" && mode() === "reader" && !mark() && !rendered() && (key === "d" || key === "r")) {
      seq("")
      const file = src()
      if (file)
        peek.open(
          {
            root: tree.root(),
            path: file.path,
            ...point(),
            text: file.lines[point().row],
            hidden: tree.hidden(),
          },
          key === "d",
        )
      return
    }
    const binding = command(sequence(), key, mode(), !!mark())
    if (binding.pending !== undefined) {
      seq(binding.pending)
      keyTimer = setTimeout(() => seq(""), 1200)
      return
    }
    seq("")
    if (mode() === "reader" && key === "return" && !e.repeated && picture()) {
      void openExternally()
      return
    }
    if (mode() === "tree" && (busy() || e.repeated) && ["Y", "P", "z", "B", "b", "H", "L", "M"].includes(key))
      return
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

  const fileListWidth = () => (narrow() ? panel.width : clamp(Math.round(panel.width * 0.39), 28, 66))
  const fileListHeight = () => Math.max(4, Math.floor((rows() + 1) * 0.42))
  const maxHits = () =>
    overlay() === "file"
      ? Math.max(1, narrow() ? fileListHeight() - 3 : rows() - 2)
      : Math.max(1, Math.min(9, rows() - 5))
  const start = () => Math.max(0, Math.min(choice() - 2, result().items.length - maxHits()))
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
    rendered()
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
    if (dialog() || help() || overlay() || edit()) return
    if (rendered()) return setMode("reader")
    if (!code || code.isDestroyed) return
    const idx = Math.max(0, event.y - code.y + code.scrollY)
    const row = wrap() ? (code.lineInfo.lineSources[idx] ?? idx) : idx
    const file = src()
    const cell = event.x - code.x + code.scrollX + (wrap() ? wrapOffset(code.lineInfo, idx) : 0)
    const col = sourceColumn(file?.lines[row] ?? "", cell)
    if (!drag && event.button === 2) {
      if (!mark()) position({ row, col: Math.max(0, col) })
      return codeMenu(event)
    }
    if (!drag && event.button !== 0) return
    if (!drag && event.modifiers.ctrl) {
      if (file && identifierAt(file.lines[row] ?? "", col))
        peek.open(
          { root: tree.root(), path: file.path, row, col, text: file.lines[row], hidden: tree.hidden() },
          true,
          true,
        )
      return
    }
    if (!drag) setMode("reader")
    else if (!mark()) select({ ...point(), whole: false })
    position({ row, col: Math.max(0, col) })
  }
  function wheel(e: MouseEvent) {
    return e.scroll?.direction === "up" ? -3 : 3
  }
  let lastClick = 0,
    lastPath = ""
  function clickTree(i: number) {
    if (dialog() || help() || overlay() || edit()) return
    const item = tree.rows()[i]
    if (!item) return
    const double = lastPath === item.path && performance.now() - lastClick < 350
    ctx.renderer.clearSelection()
    lastPath = item.path
    lastClick = performance.now()
    setMode("tree")
    if (double && item.folder) return
    move(i)
    if (item.folder || double) open()
  }
  const info = () =>
    picture()
      ? mediaInfo(path(), picture()!)
      : src()
        ? rendered()
          ? "Markdown"
          : (plain() ? "Plain text" : languageName(src()!)) +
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
  const actions = createMemo(() => {
    if (help()) return ["↑↓ Scroll", "Ctrl+D/U Half page", "Esc Back"]
    if (edit()) return ["i Insert", "Esc Normal", ":q Tree", ":w Save", ":wq Save & quit"]
    if (overlay() === "command") return ["Enter Run", "Esc Cancel"]
    if (overlay() === "file")
      return ["↑↓ Preview", "Enter Open", marks().size ? "Tab Ask" : "Tab Read", "Ctrl+T Select", "Esc Back"]
    if (overlay()) return ["↑↓ Move", "Enter Choose", "Ctrl+O Default app", "Esc Cancel"]
    if (mode() === "prompt")
      return [sessionID ? "Enter Send & close" : "Enter Start new session", "Ctrl+V Paste", "Esc Back"]
    if (mark()) return ["y Copy", "Esc Cancel"]
    const markdown = canRender(src()) ? [raw() ? "m Render" : "m Source"] : []
    if (mode() === "reader") {
      if (rendered()) return ["j/k Scroll", "m Source", "Enter Edit", "Shift+Tab Tree", "Tab Ask"]
      if (!src()) return ["Shift+Tab Tree", "Tab Ask", "Esc Close"]
      return ["V Select", "yy Copy", "/ Find", "Enter Edit", ...markdown, "Tab Ask"]
    }
    if (marks().size)
      return ["Tab Ask", "Del Trash", "u Undo", "M Marks", "cw Rename", "Esc Clear", "yy Copy", "dd Cut"]
    if (staged()) return ["pp Paste here", "Esc Cancel"]
    const editing = src() && tree.current()?.path === path() && !working()
    return [
      editing ? "Enter Edit" : "Enter Open",
      "Tab Read",
      ...markdown,
      "Space Select",
      "Ctrl+P Files",
      "Esc Close",
    ]
  })
  const footer = createMemo(() => {
    const label = edit() ? "VIM" : kind().toUpperCase()
    const right = edit()
      ? ":help"
      : help()
        ? "Esc Back"
        : mode() === "prompt" || overlay()
          ? "F1 Help"
          : "? Help"
    return fitHints(actions(), panel.width - label.length - right.length - sequence().length - 9)
  })
  function Document(props: { file: Source; primary?: boolean }) {
    return (
      <scrollbox
        width="100%"
        height="100%"
        scrollX={false}
        ref={(el) => {
          if (!props.primary) return
          documentView = el
          // The rendered document and source have different line wrapping.
          // Restore the rendered offset only after its new layout exists.
          const offset = documentTop
          if (offset)
            ctx.renderer.once("frame", () => {
              if (!el.isDestroyed && el === documentView) el.scrollTo(offset)
            })
        }}
        contentOptions={{ paddingX: 2, paddingY: 1 }}
      >
        <Markdown ctx={ctx} text={props.file.display} syntax={highlighted()} />
      </scrollbox>
    )
  }
  const markedLabel = createMemo(() => {
    const list = attachments()
    const first: string[] = []
    for (const file of list) {
      first.push(file)
      if (first.length === 6) break
    }
    return (
      list.size +
      " selected · " +
      first.map((p) => label(relative(tree.root(), p))).join("   ") +
      (list.size > 6 ? " …" : "")
    )
  })
  function resultName(file: string) {
    const text = label(relative(tree.root(), file))
    return overlay() === "file" ? short(text, fileListWidth() - 7) : text
  }
  function ResultRows() {
    return (
      <Index each={result().items.slice(start(), start() + maxHits())}>
        {(hit, i) => (
          <box
            height={1}
            backgroundColor={choice() === start() + i ? active() : bg()}
            onMouseDown={(e) => {
              if (e.button === 2 && !help()) return hitMenu(hit(), e)
              if (!help() && e.button === 0) {
                choose(start() + i)
                accept()
              }
            }}
          >
            <text truncate fg={choice() === start() + i ? accent() : t().text.base}>
              {(choice() === start() + i ? "▸ " : "  ") +
                (marks().has(hit().path) ? "✓ " : "") +
                resultName(hit().path) +
                (hit().detail ? ":" + (hit().row + 1) + "  " + hit().detail : "")}
            </text>
          </box>
        )}
      </Index>
    )
  }

  // A result is a tentative selection. Keep the original reader, selection,
  // cursor and expanded directories untouched until Enter commits a result.
  function ResultPreview(props: { file: string }) {
    const file = props.file
    const root = tree.root()
    const [image, setImage] = createSignal<Thumbnail>()
    const [snippet, setSnippet] = createSignal<Source>()
    const [message, setMessage] = createSignal("Loading…")
    const controller = new AbortController()
    const signal = controller.signal
    const unavailable = () => {
      setImage(undefined)
      setMessage(thumbnailError(file))
    }
    async function loadText() {
      try {
        const source = await readSource(file, root, signal, 32 * 1024)
        if (!signal.aborted) setSnippet(source)
      } catch (error) {
        if (signal.aborted) return
        setMessage(error instanceof UnsupportedPreview ? error.message : "Preview unavailable")
      }
    }
    // Only the settled result may request a decoder or syntax work.
    if (hasThumbnail(file)) {
      resultPage = thumbnails.watch(
        file,
        root,
        signal,
        () =>
          narrow()
            ? pixels(panel.width, rows() - fileListHeight())
            : pixels(panel.width - fileListWidth() - 1, rows()),
        setImage,
        unavailable,
        45,
      )
    } else {
      const task = setTimeout(loadText, 45)
      onCleanup(() => clearTimeout(task))
    }
    onCleanup(() => {
      resultPage = undefined
      controller.abort()
    })
    return (
      <box
        flexGrow={1}
        minHeight={0}
        minWidth={0}
        overflow="hidden"
        backgroundColor={t().background.base}
        onMouseScroll={(e) => {
          if (!resultPage || help()) return
          e.stopPropagation()
          resultPage(Math.sign(wheel(e)))
        }}
      >
        <box height={1} paddingX={1} gap={1} flexDirection="row" backgroundColor={bg()}>
          <box flexGrow={1} minWidth={0}>
            <text truncate fg={t().text.base}>
              {label(relative(root, file))}
            </text>
          </box>
          <text fg={dim()}>
            {image() ? mediaInfo(file, image()!) : snippet() ? languageName(snippet()!) : ""}
          </text>
        </box>
        <box flexGrow={1} minHeight={0} overflow="hidden">
          <Show when={image()}>
            <image
              width="100%"
              height="100%"
              fit="fit"
              protocol="auto"
              onError={unavailable}
              source={image()?.bytes}
            />
          </Show>
          <Show when={snippet()} keyed>
            {(data) =>
              canRender(data) ? (
                <Document file={data} />
              ) : (
                <line_number width="100%" height="100%" fg={dim()} paddingRight={2}>
                  <code
                    width="100%"
                    height="100%"
                    selectable={false}
                    filetype={data.language}
                    onHighlight={withFallback}
                    onChunks={fallbackFor(data)}
                    syntaxStyle={highlighted()}
                    fg={t().text.base}
                    content={data.display.slice(0, 16384)}
                    wrapMode="none"
                    conceal={false}
                  />
                </line_number>
              )
            }
          </Show>
          <Show when={!image() && !snippet()}>
            <text fg={dim()}>{" " + message()}</text>
          </Show>
        </box>
      </box>
    )
  }

  const blocked = () => !!(dialog() || help() || overlay() || edit() || overlays.some((active) => active()))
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
              <Index each={visibleRows()}>
                {(row, i) => {
                  const hint = () => (row().folder ? hintsByPath().get(row().path) : undefined)
                  const checked = () => marks().has(row().path)
                  const picked = () => tree.index() === tree.offset() + i
                  const status = () => git()?.status.get(row().path)
                  return (
                    <box
                      flexDirection="row"
                      height={1}
                      backgroundColor={picked() ? active() : checked() ? t().background.base : bg()}
                      onMouseDown={(e) => {
                        if (e.button === 2) filesMenu(row(), e)
                        else if (e.button === 0) clickTree(tree.offset() + i)
                      }}
                    >
                      <text fg={checked() ? green() : picked() ? accent() : dim()}>
                        {(checked() ? "✓" : picked() ? "▎" : " ") +
                          " ".repeat(1 + Math.min(2 * row().depth, Math.floor(left() / 3)))}
                      </text>
                      <text
                        fg={
                          hint() || row().link ? dim() : row().folder ? t().syntax.keyword : t().syntax.type
                        }
                      >
                        {row().link
                          ? "↗ "
                          : row().folder
                            ? hint() === "empty"
                              ? "○ "
                              : hint() === "filtered"
                                ? "◐ "
                                : tree.expanded().has(row().path)
                                  ? "▼ "
                                  : "▶ "
                            : "  "}
                      </text>
                      <box flexGrow={1} minWidth={0}>
                        <text
                          truncate
                          fg={
                            hint()
                              ? dim()
                              : picked()
                                ? t().text.base
                                : row().folder
                                  ? accent()
                                  : t().text.base
                          }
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
            <text fg={dim()}>{edit() && src() ? languageName(src()!) : info()}</text>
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
              if (blocked() || rendered()) return
              if (treePage) treePage(Math.sign(wheel(e)))
              else scrollReader(clamp(top() + wheel(e), 0, (src()?.lines.length ?? 0) - rows()))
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
                    <Show
                      when={picture()}
                      fallback={
                        <box padding={2} gap={1}>
                          <text fg={accent()}>{error() ? label(error()) : "Choose a file to preview"}</text>
                          <Show when={path() && error() && error() !== "Loading…"}>
                            <text fg={dim()}>o Open in the default app</text>
                          </Show>
                          <text fg={dim()}>Ctrl+P Find a file</text>
                          <text fg={dim()}>:grep Search file contents</text>
                          <text fg={dim()}>? Keyboard shortcuts</text>
                        </box>
                      }
                    >
                      <image
                        visible={overlay() !== "file"}
                        width="100%"
                        height="100%"
                        fit="fit"
                        protocol="auto"
                        onError={() => {
                          showPicture(undefined)
                          fail(thumbnailError(path()))
                        }}
                        source={picture()?.bytes}
                      />
                    </Show>
                  }
                >
                  {(file) => (
                    <Show when={!rendered()} fallback={<Document file={file} primary />}>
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
                          onChunks={fallbackFor(file)}
                          onHighlight={(native, context) => {
                            const tokens = withFallback(native, context)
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
                    </Show>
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
        <Show when={overlay() === "file"}>
          <box
            position="absolute"
            top={0}
            left={0}
            width="100%"
            height="100%"
            backgroundColor={t().background.base}
            flexDirection={narrow() ? "column" : "row"}
            onMouseScroll={(e) => {
              if (!help()) moveResult(wheel(e) > 0 ? 1 : -1)
            }}
          >
            <box
              width={fileListWidth()}
              height={narrow() ? fileListHeight() : "100%"}
              paddingX={1}
              backgroundColor={bg()}
              overflow="hidden"
            >
              <box flexDirection="row" height={1} justifyContent="space-between">
                <text fg={accent()}>
                  <b>Find files</b>
                </text>
                <text fg={dim()}>
                  {result().items.length ? choice() + 1 + "/" + result().items.length : ""}
                </text>
              </box>
              <text height={1} truncate fg={t().text.base}>
                {"› " + query() + "▏"}
              </text>
              <text height={1} truncate fg={dim()}>
                {result().status}
              </text>
              <ResultRows />
            </box>
            <Show when={!narrow()}>
              <box width={1} backgroundColor={t().border.base} />
            </Show>
            <Show
              when={result().items[choice()]?.path}
              keyed
              fallback={
                <box flexGrow={1} alignItems="center" justifyContent="center">
                  <text fg={dim()}>Select a result to preview</text>
                </box>
              }
            >
              {(file) => <ResultPreview file={file} />}
            </Show>
          </box>
        </Show>
      </box>
      <Show when={attachments().size > 0 || staged() || busy()}>
        <box height={1} paddingX={1} backgroundColor={bg()}>
          <text truncate fg={green()}>
            {busy() ||
              (attachments().size && !staged()
                ? markedLabel()
                : staged()?.paths.length +
                  " ready to " +
                  staged()?.action +
                  " → " +
                  label(relative(tree.root(), destination()) || "."))}
          </text>
        </box>
      </Show>
      <box
        visible={!edit()}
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
            placeholder={sessionID ? "Message this session…" : "Start a new session…"}
            onContentChange={() => {
              if (input && !sending()) saveDraft(input.plainText)
            }}
          />
        </Show>
      </box>
      <box height={1} flexDirection="row" paddingX={1} gap={2}>
        <text flexShrink={0} fg={t().syntax.keyword}>
          <b>{edit() ? "VIM" : kind().toUpperCase()}</b>
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={dim()}>
            <Show when={!msg()} fallback={<span style={{ fg: t().syntax.number }}>{msg()}</span>}>
              <Index each={footer()}>
                {(item, i) => (
                  <span>
                    <span style={{ fg: accent() }}>{(i ? "   " : "") + item().split(" ")[0]}</span>
                    {item().slice(item().indexOf(" "))}
                  </span>
                )}
              </Index>
            </Show>
          </text>
        </box>
        <text fg={green()}>{sequence()}</text>
        <Show when={!blocked() && mode() !== "prompt" && panel.width >= 78}>
          <text flexShrink={0} fg={accent()} onMouseDown={contextMenu}>
            F4 Actions
          </text>
        </Show>
        <text
          flexShrink={0}
          fg={accent()}
          onMouseDown={() => {
            if (!edit() && !dialog()) showHelp()
          }}
        >
          {edit() ? ":help" : help() ? "Esc Back" : mode() === "prompt" || overlay() ? "F1 Help" : "? Help"}
        </text>
      </box>
      <tools.Overlay />
      <Show when={dialog()} keyed>
        {(d) => (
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
            <text truncate fg={accent()}>
              {d.action === "rename"
                ? "Rename " + label(relative(d.root, d.paths[0]))
                : "New " + d.action + " in " + label(relative(d.root, d.dir) || ".")}
            </text>
            <text truncate>{name() + "▏"}</text>
            <text fg={dim()}>Enter Confirm Ctrl+U Clear Esc Cancel</text>
          </box>
        )}
      </Show>
      <Show when={overlay() && overlay() !== "file"}>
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
            <ResultRows />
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
      <peek.Overlay />
      <ui.Overlay />
    </box>
  )
}
