import { Annotations, DocumentDiff } from "./document.js"
import { markdownRuns, type Run } from "./markdown.js"
import { renderable } from "../common/markdown.js"
import { actions as contextActions, type Choice } from "../common/actions.js"
import { sourceColumn, identifierAt, wrapOffset } from "../common/navigation.js"
import { lineHistory } from "../git/inspect.js"
import { linkFile, mergeBase, prLink } from "../github/investigate.js"
import { accountInfo } from "../github/login.js"
import { agentPrompt } from "../common/prompt.js"
import { pullSource } from "./feedback.js"
import { workflows } from "./workflows.js"
import { symbolPeek } from "../common/peek.js"
import { target as symbolTarget } from "./symbols.js"
import {
  type BranchLookup,
  commitFiles,
  github,
  PullChoiceRequired,
  pullNumber,
  remote,
} from "../github/pulls.js"
import { githubLogin } from "./login.js"
import { pullPicker } from "./picker.js"
import { fitHints, type Pane } from "../common/help.js"
import { comparisons, type ViewedPreview } from "./unseen.js"
import { finishRun, type Wait } from "./turn.js"
import { reviewNotes } from "./notes.js"
import { activeFixes, localID, sourceLines, type Note, type SourceLine } from "./feedback.js"
import { checkpoint, directory, verifyFixes } from "./store.js"
import {
  type BoxRenderable,
  type CodeRenderable,
  type MouseEvent,
  type DiffRenderable,
  type LineNumberRenderable,
  RGBA,
  SyntaxStyle,
  type ScrollBoxRenderable,
  type KeyEvent,
  type PasteEvent,
} from "@opentui/core"
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js"
import { copy, homeSender, paste as clipboard, submit, type Props } from "../common/host.js"
import { targetReady } from "./send.js"
import { dirname } from "node:path"
import { clamp, label, language } from "../common/files.js"
import { character, keyName, nextPane, pageStep } from "../common/controls.js"
import { syntaxRules } from "../common/syntax.js"
import { fuzzy } from "../common/search.js"
import { fetchRemote } from "../git/status.js"
import {
  branches,
  compare,
  detail,
  lastTurn,
  nativePatches,
  repository,
  scopes,
  type Comparison,
  type Layout,
  type Preview,
  type Repo,
  type Discussion,
  type Pull,
  type PullRef,
  type Scope,
} from "../git/comparison.js"
import { pullPages } from "./pages.js"
import {
  annotated,
  personalNotes,
  fileParts,
  type Personal,
  pageRows,
  threadCounts,
  timestamp,
  patchHunks,
  patchLayout,
  reviewRows,
  type ReviewRow,
} from "./tree.js"

type Menu = "pull" | "discussion" | "source" | "more" | "base" | "help" | "files" | "command" | "summary"
type Source = Scope | "fixes" | "more" | "base" | "commit"
type Place = { head: string; path: string; offset: number; raw?: boolean }
const navigation = [
  "Enter / Esc     Read selection / return to tree",
  "Tab / Shift+Tab Tree → reader → private prompt · reverse",
]
const promptHelp = [
  "Enter           Send only your message to OpenCode",
  "Shift+Enter     Insert a newline",
  "Ctrl+V          Paste from the clipboard",
  "Esc / Tab       Keep draft and return to tree",
  "Shift+Tab       Return to the reader",
  "Ctrl+G          Toggle help · ? types a question mark",
]
const help = [
  "Ctrl+K / Ctrl+O Review actions / actions on selected item",
  ...navigation,
  "j k / ↑ ↓       Move through files or lines",
  "c               Reply to visible thread, otherwise comment",
  "C               New comment on file or line",
  "z               Resolve after checking the fix",
  ", .             Previous or next thread in this file",
  "V               Select lines · c to comment · Esc cancel",
  "m               Toggle viewed and advance",
  "u               Unseen only · since viewed / full comparison",
  "R / :review     Summary · t thread · T tests · z resolve/reopen",
  "s               Skip a file with a reason",
  "Ctrl+Enter      Save comment or send from summary",
  "Ctrl+S / :submit Save locally / send from summary",
  "gd / gr         Peek definition / references · arrows pick symbol",
  "n p / Alt+↓ ↑   Next or previous changed file",
  "[ ]             Previous or next hunk",
  "M               Markdown · rendered changes / source diff",
  "f               Toggle patch and full file",
  "v               Toggle split and unified where wide enough",
  "d               Diff source · a Local · p Published PR · g PR picker",
  "S               Review the published PR · local notes stay private",
  "d then f        Local fixes since PR feedback",
  "d then c        Check a commit prompt for local changes",
  "B               Search local and remote branches",
  "r               Refresh files and fetch configured remotes",
  "Ctrl+P / /      Find a changed file",
  "gs              Show Git comparison details",
  "h l / ← →       Collapse / expand directory",
  "Ctrl+D/U        Half page down / up",
  "PgDn / PgUp     Full page down / up",
  "gg / G          First / last row",
  ":layout auto    Choose layout by available width",
  "Alt+E           Switch to Explorer",
  "Alt+R / /sgr    Toggle Review · /sgg opens the PR picker",
  "Esc / :q        Back one level / exit Review",
  "Ctrl+C          Dismiss a menu or stay in Review",
]
const sourceNames = {
  ...scopes,
  branch: "All changes · branch + local",
  working: "Uncommitted · vs HEAD",
  commit: "Ask agent to commit…",
  github: "GitHub PR…",
  more: "More…",
  base: "Change base…",
}
const problem = (e: unknown) =>
  e instanceof Error && !e.message.startsWith("Command failed")
    ? label(e.message)
    : "Git comparison unavailable. Press r to retry or B to change base."
const plural = (n: number) => n + " file" + (n === 1 ? "" : "s")

export function Review({
  ctx,
  panel,
  switchView,
  github: startGithub,
  linkedPR,
  base,
  sessionDir,
}: Props & { base: string; sessionDir: string }) {
  const theme = () => ctx.theme
  const accent = () => theme().syntax.function
  const green = () => theme().diff.text.added
  // Leave contrast for the diff's +/- signs, which use the same green.
  const marked = createMemo(() => {
    const color = RGBA.clone(theme().diff.highlight.added)
    color.a = 0.32
    return color
  })
  const red = () => theme().diff.text.removed
  const muted = () => theme().text.muted
  const surface = () => theme().background.raised.base
  const active = () => theme().background.raised.max
  const syntax = createMemo(() => SyntaxStyle.fromTheme(syntaxRules(theme()), ctx.renderer.nativeScene))
  const [prefs, save] = ctx.storage.store("review-v1", {
    initial: {
      bases: {} as Record<string, string>,
      sources: {} as Record<string, Scope>,
      positions: {} as Record<string, string>,
      places: {} as Record<string, Place>,
      layout: "auto" as Layout,
    },
  })
  const [layout, setLayout] = createSignal<Layout>(untrack(() => prefs.layout))
  const [repo, setRepo] = createSignal<Repo>()
  const [state, setState] = createSignal<Comparison>()
  let openPicker = startGithub && !linkedPR
  const [scope, setScope] = createSignal<Scope>(startGithub ? "github" : "branch")
  const [signedIn, auth] = createSignal<boolean>()
  const remoteView = () => scope() === "github"
  // A delayed CI result must never remount the active diff, reset the cursor,
  // or attach to another PR after a switch.
  const [extra, setExtra] = createSignal<{ original: Pull; updated: Pull }>()
  const pull = createMemo(() => {
    const p = state()?.pull,
      metadata = extra()
    return metadata && metadata.original === p ? metadata.updated : p
  })
  const reviewState = createMemo(() => {
    const s = state()
    return s?.pull ? { ...s, pull: pull() } : s
  })
  // GitHub context is for display only. Only an explicit source switch
  // may change the selected patch, the review book or public line anchors.
  const [related, setRelated] = createSignal<Comparison>()
  const context = createMemo(() => {
    const pr = related()?.pull,
      update = extra()
    return pull() ?? (update && update.original === pr ? update.updated : pr)
  })
  const [revision, rediscover] = createSignal(0)
  const lookup = createMemo(() => {
    const s = state()
    if (!s || s.scope !== "branch" || s.branch.startsWith("detached ") || !s.head) return
    return JSON.stringify([s.root, s.remote, s.branch, s.head, s.upstream?.name, revision()])
  })
  let forceLookup = false
  let branchLookup: BranchLookup | undefined
  createEffect(() => {
    const key = lookup()
    setRelated(undefined)
    if (!key) return
    const info = untrack(repo)!
    const request = { controller: new AbortController() }
    branchLookup = request
    const { signal } = request.controller
    // Let the first patch paint. Re-reading the worktree on a file event
    // shouldn't restart a pending request for the same branch.
    const timer = setTimeout(() => {
      void github(
        info,
        undefined,
        signal,
        (original, updated) => {
          if (!signal.aborted) setExtra({ original, updated })
        },
        !forceLookup,
        auth,
        request,
      ).then(
        (s) => {
          if (!signal.aborted && s.pull?.sameRepo && !["Closed", "Merged"].includes(s.pull.merge))
            setRelated(s)
        },
        () => {
          /* Optional context. Explicit PR requests report errors. */
        },
      )
      forceLookup = false
    }, 80)
    onCleanup(() => {
      clearTimeout(timer)
      if (branchLookup === request) {
        branchLookup = undefined
        request.controller.abort()
      }
    })
  })
  function retryLookup() {
    forceLookup = true
    rediscover((n) => n + 1)
  }
  const [branchNotes, setBranchNotes] = createSignal(0)
  let pullID: number | undefined
  let requestedFixes: PullRef | undefined
  const [linked, setLinked] = createSignal<PullRef>()
  const [hasSnapshot, setHasSnapshot] = createSignal(false)
  let pendingLine: Pick<Discussion, "side" | "line" | "path"> | undefined
  let discussionScroll: ScrollBoxRenderable | undefined
  const [override, setOverride] = createSignal("")
  const [fetchNote, setFetchNote] = createSignal("")
  const [error, setError] = createSignal("")
  const [loading, setLoading] = createSignal(true)
  const [waiting, wait] = createSignal<Wait | "checking" | "unavailable">()
  const session = panel.sessionID
  let watching: string | undefined
  let awaitingPR: Repo | undefined
  let retryTimer: ReturnType<typeof setTimeout>
  const [pane, setPane] = createSignal<Pane>("tree")
  const reading = () => pane() === "reader"
  const asking = () => pane() === "prompt"
  function focus(read: boolean) {
    setPane(read ? "reader" : "tree")
  }
  const [full, showFull] = createSignal(false)
  const [preview, show] = createSignal<ViewedPreview>()
  const [unseen, filterPending] = createSignal(false)
  const sinceViewed = comparisons()
  const [current, select] = createSignal("")
  const [collapsed, fold] = createSignal(new Set<string>())
  const [hunk, jump] = createSignal(0)
  const [menu, openMenu] = createSignal<Menu>()
  const [menuHelp, setMenuHelp] = createSignal(false)
  const refreshingPR = () => remoteView() && loading() && !!state()?.pull
  const shortcuts: Record<Menu, string[]> = {
    discussion: [
      "j/k  Choose a discussion",
      "Ctrl+D/U  Scroll the selected reply",
      "Enter  Jump to the code",
      "Space  Select for agent · R review",
      "a  Reply, react, resolve or reopen on GitHub",
      "c  Quote privately for the agent",
    ],
    pull: [
      "↑↓  Select a PR · Enter opens the row · Ctrl+K actions",
      "Ctrl+K  Sign in or check GitHub account & limits",
      "Ctrl+R  Requested from me · recently updated first",
      "Tab  Open / merged / closed without merge / all",
      "Ctrl+A  Anyone / me / others · @  Find an author",
      "Type to fuzzy find · Ctrl+F toggles GitHub text search",
      "Ctrl+L  Load more · Ctrl+W  Reset filters",
      "#number or URL opens a PR directly",
      "Include team requests with review-requested:@me",
    ],
    files: ["Type a path to filter changes", "↑↓  Choose a file · Enter opens it", "Ctrl+W  Clear filter"],
    source: [
      "↑↓  Choose source · Enter opens it",
      "a  Local · p  Published · g  PR picker · f  Local PR fixes",
      "c  Check a commit prompt when there are changes",
      "More…  Other comparisons · B  Change base",
    ],
    more: ["↑↓  Choose source · Enter opens it", "B  Change base · Esc  Back to diff sources"],
    base: ["Type to filter branches", "↑↓  Choose a base · Enter applies it"],
    command: [
      ":q  Close Review",
      ":scope  Choose source",
      ":review  Review comments",
      ":layout auto  Reset layout",
    ],
    summary: ["j/k  Scroll Git summary", "Esc  Return to Review"],
    help: [],
  }
  const [choice, choose] = createSignal(0)
  const [query, type] = createSignal("")
  const [refs, setRefs] = createSignal<string[]>([])
  const [refStatus, setRefStatus] = createSignal("")
  const [height, resize] = createSignal(ctx.renderer.height)
  const peek = symbolPeek(ctx, height)
  const ui = contextActions(ctx, () => panel.width, height, notice)
  const [sequence, seq] = createSignal("")
  const [hint, say] = createSignal("")
  const narrow = () => panel.width < 68
  const left = () => (narrow() ? panel.width : clamp(Math.floor(panel.width * 0.29), 23, 44))
  const paneWidth = () => (narrow() ? panel.width : panel.width - left() - 1)
  const dirty = () => !remoteView() && !state()?.problem && !!state()?.local
  const rows = () =>
    Math.max(
      1,
      height() -
        4 -
        (asking() ? 3 : 1) -
        (context() ? 1 : 0) -
        (dirty() ? 1 : 0) -
        (state() && feedback.warningText() ? 1 : 0),
    )
  const files = createMemo(() => {
    const all = state()?.files ?? []
    if (!unseen()) return all
    const paths = new Set(feedback.marks().todo)
    return all.filter((f) => paths.has(f.file))
  })
  const totals = createMemo(() => files().reduce((n, f) => [n[0] + f.additions, n[1] + f.deletions], [0, 0]))
  const sections = createMemo(() => (context() && !unseen() ? pageRows : []))
  const published = createMemo(() => new Map(related()?.files.map((f) => [f.file, f])))
  function localBadge(row: ReviewRow) {
    const f = row.change
    if (!related() || !f) return
    const pr = published().get(f.file)
    if (!pr) return "local"
    if (f.onDisk) return "+local"
    // Compare the Git blob IDs already supplied by both diffs. An agent
    // may have committed another edit to an existing PR file without pushing.
    if (f.status === "D" || pr.status === "D") return f.status === pr.status ? undefined : "differs"
    if (f.newID && pr.newID && f.newID !== pr.newID) return "differs"
  }
  const paths = createMemo(() => reviewRows(files(), collapsed()))
  const tree = createMemo(() => [...sections(), ...paths()])
  const fileRows = () => Math.max(1, rows() - (sections().length ? 4 : 0))
  const index = createMemo(() =>
    Math.max(
      0,
      tree().findIndex((r) => r.path === current()),
    ),
  )
  const row = () => tree()[index()]
  const change = createMemo(() => row()?.change)
  const page = createMemo(() => row()?.page)
  // Expanding the prompt costs two rows. Keep the line being discussed
  // in view, including on terminals that fit only one pane above the prompt.
  const showReader = () => reading() || (asking() && !!(page() || change()))
  const first = createMemo(
    (old: number) =>
      clamp(clamp(old, index() - fileRows() + 1, index()), sections().length, tree().length - fileRows()),
    0,
  )
  const visible = createMemo(() => tree().slice(first(), first() + fileRows()))
  const view = () => patchLayout(layout(), paneWidth(), change()?.status ?? "")
  const hunks = createMemo(() => (full() ? [] : patchHunks(preview()?.text ?? "")))
  const title = () => {
    const s = state()
    if (!s) return scopes[scope()]
    if (s.pull) return s.pull.slug + " #" + s.pull.number + "  " + s.pull.title
    if (s.scope === "working" || s.scope === "staged")
      return scopes[s.scope] + (s.head ? " vs HEAD" : " · initial files")
    if (s.fixes) return "PR #" + s.fixes.number + " · Local fixes since feedback"
    if (s.scope === "since") return scopes.since
    if (s.scope === "turn") return scopes.turn
    return scopes[s.scope] + " vs " + label(s.base || "no base") + (s.scope === "branch" ? " + local" : "")
  }
  const key = (s: Comparison) =>
    JSON.stringify(
      s.pull
        ? [s.root, s.pull.slug, s.pull.number]
        : s.fixes
          ? [s.root, s.branch, "fixes", s.fixes.slug, s.fixes.number]
          : [s.root, s.branch, s.scope, s.base],
    )
  const positions = new Map<string, string>()
  const places = new Map<string, Place>()
  function savedPlace(s: Comparison) {
    if (!s.pull) return
    const place = places.get(key(s)) ?? prefs.places?.[key(s)]
    if (place?.head === s.pull.head && place.path === current()) return place
  }
  let stopped = false,
    loadJob: AbortController | undefined,
    fetchJob: AbortController | undefined
  let native: Promise<void> | undefined
  let scroll: ScrollBoxRenderable | undefined
  let timer: ReturnType<typeof setTimeout>,
    keyTimer: ReturnType<typeof setTimeout>,
    refreshTimer: ReturnType<typeof setTimeout>
  function notice(s: string) {
    clearTimeout(timer)
    say(s)
    timer = setTimeout(() => say(""), 2400)
  }
  const [cursor, moveLine] = createSignal(0)
  const [visual, selectFrom] = createSignal<number>()
  const lines = createMemo(() => sourceLines(preview()?.text || "", full(), change()?.status === "D"))
  const line = () => lines()[cursor()]
  const lineTitle = () => {
    const l = line()
    if (!l || !showReader() || documentMode()) return ""
    const a = visual() === undefined ? undefined : lines()[visual()!]
    return "  ·  " + (a ? a.side + " " + a.line + " → " : "") + l.side + " " + l.line
  }
  let visiting: Note | undefined
  function jumpToComment(item: NonNullable<typeof pendingLine>) {
    const wasFiltered = unseen()
    filterPending(false)
    if (!item.path || !files().some((f) => f.file === item.path))
      return notice("No matching file in this patch")
    setSourcePath(item.path)
    pick(item.path)
    focus(true)
    pendingLine = item
    if (!wasFiltered && preview() && item.path === lastFile) revealComment()
  }
  function revealComment() {
    const item = pendingLine
    pendingLine = undefined
    if (!item?.line || current() !== item.path) return
    const i = lines().findIndex(
      (l) =>
        (l.line === item.line && l.side === item.side) || (item.side === "old" && l.contextOld === item.line),
    )
    if (i >= 0) goLine(i)
    else notice("Line outside this patch")
  }
  function visit(n: Note) {
    setSourcePath(n.file)
    filterPending(false)
    if (remoteView() && n.scope === "github")
      return jumpToComment(n.quote ?? { path: n.file, side: n.anchor?.side, line: n.anchor?.first })
    if (n.sent) {
      const file = files().find((f) => f.file === n.file || f.previous === n.file)
      if (file) {
        pick(file.file)
        focus(true)
        revealThread()
        return
      }
      if (n.scope === "since" || state()?.fixes)
        return notice("No further edits here · R for the original discussion")
    }
    visiting = n
    showFull(!!n.full)
    focus(!!n.anchor)
    fold(new Set<string>())
    setScope(n.scope)
    if (n.scope === "branch" || n.scope === "committed") setOverride(n.base)
    void refresh(undefined, n.file)
  }
  const feedback = reviewNotes({
    ctx,
    panel,
    switchView,
    sessionDir,
    height,
    state: reviewState,
    prNumber: () => context()?.number,
    openGitHubReview,
    change,
    preview,
    reading,
    full,
    lines,
    cursor,
    visual,
    cancel: () => selectFrom(undefined),
    pick,
    visit,
    jumpToComment,
    notice,
    reload: schedule,
  })
  // A submitted working-copy line is on the old side of this round's
  // checkpoint diff. Do not guess if it moved or was already a deletion.
  function revealThread() {
    if (full() || state()?.scope !== "since") return
    const index = feedback.originalRow()
    if (index >= 0) moveLine(index)
  }
  const { publishing, actions } = feedback
  const locked = () => !!(ui.active() || peek.active() || feedback.open() || feedback.busy())
  const pages = pullPages({
    ctx,
    syntax,
    pull: context,
    state: () => related() ?? state(),
    page,
    reading,
    focus,
    rows,
    blocked: () => !!(related() || locked() || menu() || refreshingPR()),
    quote: feedback.quote,
    context: conversationMenu,
    actions: actions.open,
    quick: feedback.quick,
    badge: actions.badge,
    jump: jumpToComment,
    notice,
    savedPlace,
  })
  const discussion = pages.comments
  const counts = createMemo(() => threadCounts(discussion()))
  const personal = createMemo(() =>
    personalNotes(
      preview()?.delta ? [] : lines(),
      feedback.inline(),
      publishing.visible().get(current()) ?? [],
    ),
  )
  const noteBoxes = new WeakMap<Personal, BoxRenderable>()
  const mountNote = (q: Personal, box: BoxRenderable) => noteBoxes.set(q, box)
  const parts = createMemo(() => {
    const mine = personal().comments
    if (full()) return fileParts(preview()?.text ?? "", lines(), mine)
    const remote = state()?.pull && !preview()?.delta ? discussion().filter((q) => q.path === current()) : []
    return annotated(hunks(), [...mine, ...remote])
  })
  const [sourcePath, setSourcePath] = createSignal("")
  const documentRuns = createMemo(() => {
    const data = preview()
    if (!data?.text || language(current()) !== "markdown" || !renderable(data.text, lines().length)) return []
    return markdownRuns(lines(), parts())
  })
  const documentMode = () => sourcePath() !== current() && documentRuns().length > 0
  const positionsMD = new Map<Run, BoxRenderable>()
  function showSource(index?: number) {
    if (index === undefined && scroll && !scroll.isDestroyed) {
      const top = scroll.y
      const first = documentRuns().find((r) => {
        const el = positionsMD.get(r)
        return el && !el.isDestroyed && el.y + el.height > top
      })
      if (first) index = first.first
    }
    if (index !== undefined) goLine(index)
    setSourcePath(current())
  }
  function selectBlock(run: Run, e: MouseEvent) {
    if (locked() || menu()) return
    if (e.button !== 0 && e.button !== 2) return
    focus(true)
    moveLine(run.first)
    if (e.button === 2) {
      showSource(run.first)
      patchContext(lines()[run.first], undefined, e)
    }
  }
  function revealRun(index: number) {
    const run = documentRuns().find((r) => r.first <= index && index < r.end)
    if (run && scroll && !scroll.isDestroyed)
      scroll.scrollChildIntoView("md-run-" + run.first, { align: "start" })
  }
  function readComment(q: Discussion) {
    if (locked() || menu() || refreshingPR()) return
    dialog("discussion")
    choose(Math.max(0, discussion().indexOf(q)))
  }
  const blocks = new Map<number, DiffRenderable | LineNumberRenderable>()
  function sides(hunk: number) {
    const block = blocks.get(hunk)
    if (!block || block.isDestroyed) return []
    return "getLineNumbers" in block
      ? [block]
      : block.getChildren().filter((c): c is LineNumberRenderable => "getLineNumbers" in c)
  }
  function rendered(l: SourceLine) {
    const i = parts().findIndex((b) => b.hunk === l.hunk && b.start <= l.row && l.row < b.end)
    const columns = sides(i)
    const side = columns.length === 1 ? columns[0] : columns[l.side === "old" ? 0 : 1]
    if (!side) return
    if (columns.length === 1) return { side, ix: l.row - (parts()[i]?.start ?? 0) }
    for (const [ix, num] of side.getLineNumbers()) if (num === l.line) return { side, ix }
  }
  function sourceRows(side: LineNumberRenderable) {
    const code = side.getChildren().find((c): c is CodeRenderable => "lineInfo" in c)
    return code?.lineInfo.lineSources
  }
  function clickLine(block: number, x: number, y: number, e: MouseEvent) {
    if (locked() || menu()) return
    const segment = parts()[block]
    const columns = sides(block)
    const side = columns.find((s) => x >= s.x && x < s.x + s.width)
    if (!side) return
    const ix = sourceRows(side)?.[y - side.y] ?? y - side.y
    const number = side.getLineNumbers().get(ix)
    const i = lines().findIndex(
      (l) =>
        l.hunk === (segment?.hunk ?? 0) &&
        (columns.length === 1
          ? l.row === ix + (segment?.start ?? 0)
          : l.line === number && (columns[0] === side ? l.side === "old" : l.side === "new")),
    )
    if (i < 0) return
    if (e.button === 2 || e.modifiers.ctrl) {
      const code = side.getChildren().find((c): c is CodeRenderable => "lineInfo" in c)
      if (!code) return
      const l = lines()[i]
      const offset = x - code.x + code.scrollX + wrapOffset(code.lineInfo, y - code.y)
      return patchContext(l, sourceColumn(l.text, offset), e)
    }
    if (e.button !== 0) return
    focus(true)
    moveLine(i)
  }
  let restoreColors: (() => void)[] = []
  let scrolledNote = false
  function paint(reveal: boolean) {
    for (const undo of restoreColors) undo()
    restoreColors = []
    const selected = line()
    if (!selected) return
    const a = visual() ?? cursor(),
      b = cursor()
    const { covered } = personal()
    const targets = new Map<number, "note" | "current" | "selection">()
    for (const i of covered.keys()) targets.set(i, "note")
    const original = state()?.scope === "since" && !full() && !preview()?.delta ? feedback.originalRow() : -1
    if (original >= 0) targets.set(original, "note")
    if (reveal) {
      for (let i = Math.min(a, b); i <= Math.max(a, b) && i < Math.min(a, b) + 100; i++)
        targets.set(i, "selection")
      targets.set(b, "current")
    }
    const colors = new Map<LineNumberRenderable, ReturnType<LineNumberRenderable["getLineColors"]>>()
    for (const [i, kind] of targets) {
      const row = rendered(lines()[i])
      if (!row) continue
      const { side, ix } = row
      if (!colors.has(side)) colors.set(side, side.getLineColors())
      const { gutter, content } = colors.get(side)!
      const prev = { gutter: gutter.get(ix), content: content.get(ix) }
      side.setLineColor(ix, {
        gutter:
          covered.has(i) || kind === "note"
            ? marked()
            : kind === "current"
              ? accent()
              : theme().syntax.keyword,
        content:
          kind === "selection" || (kind === "current" && (visual() !== undefined || covered.has(i)))
            ? active()
            : (prev.content ?? theme().background.base),
      })
      restoreColors.push(() => {
        if (side.isDestroyed) return
        if (prev.gutter || prev.content) side.setLineColor(ix, prev)
        else side.clearLineColor(ix)
      })
      if ((reveal ? kind === "current" : i === original) && scroll && !scroll.isDestroyed) {
        const visualRow = sourceRows(side)?.indexOf(ix) ?? ix
        const pos = side.y - scroll.y + (visualRow < 0 ? ix : visualRow)
        const note = covered.get(i)
        const box = note && visual() === undefined && noteBoxes.get(note)
        const bottom = box && !box.isDestroyed ? box.y + box.height - scroll.y : pos + 1
        // Reveal the annotation together with its source whenever both fit.
        const by = Math.min(pos, Math.max(0, bottom + (box ? 2 : 0) - scroll.height))
        // A late highlight pass must not undo Page Down in a long note.
        if (by && !scrolledNote) scroll.scrollBy(by)
      }
    }
  }
  createEffect(() => {
    scrolledNote = false
    const selected = line()
    const showCursor = showReader()
    const md = documentMode()
    parts()
    visual()
    view()
    paneWidth()
    feedback.thread()
    if (selected) jump(selected.hunk)
    let ended = false
    const draw = () => {
      if (!ended && !stopped && !md) untrack(() => paint(showCursor))
    }
    ctx.renderer.once("frame", draw)
    const timer = setTimeout(draw, 55)
    onCleanup(() => {
      ended = true
      clearTimeout(timer)
    })
  })
  function goLine(i: number) {
    const ix = clamp(i, 0, lines().length - 1)
    if (visual() !== undefined && Math.abs(ix - visual()!) >= 100) return notice("Select up to 100 lines")
    moveLine(ix)
  }
  function remember() {
    const s = state()
    if (s && (change() || page())) positions.set(key(s), current())
    if (s?.pull && !unseen() && (page() || change())) {
      places.set(key(s), {
        head: s.pull.head,
        path: current(),
        ...(page() ? pages.location() : { offset: cursor() }),
      })
    }
  }
  async function refreshRemote(info: Repo, force: boolean) {
    fetchJob?.abort()
    const { signal } = (fetchJob = new AbortController())
    const baseRef = override() || info.defaultBase
    const remote = baseRef.includes("/") ? baseRef.split("/")[0] : "origin"
    const targets = [...new Set([info.remote, remote])].filter((r) => r && r !== ".")
    const requests = await Promise.all(targets.map((r) => fetchRemote(info.root, r, signal, force)))
    if (signal.aborted) return
    const notes = requests.filter((r) => r.note)
    if (!notes.some((n) => n.active)) {
      setFetchNote(notes.length ? "Fetched · cached" : "Local refs")
      return
    }
    setFetchNote("Fetching…")
    const done = await Promise.all(notes.map((n) => n.active ?? n.note))
    if (signal.aborted) return
    setFetchNote(done.some((n) => n.includes("failed")) ? "Fetch failed · cached" : "Fetched")
    if (done.includes("Fetched")) void refresh()
  }
  function pause(reason: Wait | "unavailable" | "checking") {
    ui.close()
    peek.close()
    wait(reason)
    setState(undefined)
    openMenu(undefined)
    focus(false)
    clearTimeout(retryTimer)
    // Idle events normally wake us instantly. Also recover after reconnects
    // and when a different OpenCode window owns the original prompt.
    if (reason !== "checking")
      retryTimer = setTimeout(() => void refresh(), reason === "running" || reason === "queued" ? 2000 : 5000)
  }
  type PRIntent = { path?: string; submit?: boolean; expected?: PullRef; lookup?: BranchLookup }
  function openGitHubReview() {
    if (pull()) publishing.summary()
    else openPublished(current(), true)
  }
  function openPublished(path?: string, submit = false) {
    const expected = related()?.pull
    // Transfer ownership of pending checks and discussion to the published view.
    const lookup = expected ? branchLookup : undefined
    if (lookup) branchLookup = undefined
    changeSource("github", undefined, undefined, { path, submit, expected, lookup })
  }
  async function refresh(
    fetch?: "open" | "force",
    preferred?: string,
    acknowledge = false,
    intent?: PRIntent,
  ) {
    if (feedback.defer()) return
    clearTimeout(retryTimer)
    remember()
    loadJob?.abort()
    const { signal } = (loadJob = new AbortController())
    const handoff = intent?.lookup
    if (handoff) signal.addEventListener("abort", () => handoff.controller.abort(), { once: true })
    setLoading(true)
    setError("")
    let mode = scope()
    try {
      if (session && ctx.data.session.status(session) === "running") return pause("running")
      let info = await repository(base, signal)
      if (signal.aborted) return
      if (openPicker) {
        openPicker = false
        setRepo(info)
        return dialog("pull", true)
      }
      let remoteState: Comparison | undefined
      if (mode === "github") {
        // A waiting prompt can take minutes. Poll OpenCode, never GitHub,
        // until the original turn is complete.
        if (awaitingPR) {
          const b = await feedback.restore(awaitingPR)
          if (signal.aborted) return
          if (b.run && !b.run.outcome) {
            const done = await finishRun(ctx, directory(awaitingPR), b, signal, acknowledge, info.root)
            if (signal.aborted) return
            if (typeof done === "string") return pause(done)
          }
          awaitingPR = undefined
          watching = undefined
        }
        fetchJob?.abort()
        setFetchNote("")
        if (repo()?.root !== info.root) setOverride(prefs.bases[info.root] ?? "")
        setRepo(info)
        if (linkedPR) {
          pullID = pullNumber(linkedPR, await remote(info, signal))
          linkedPR = undefined
        }
        remoteState = await github(
          info,
          pullID,
          signal,
          (original, updated) => {
            if (!signal.aborted) setExtra({ original, updated })
          },
          fetch === "open",
          auth,
          handoff,
        )
        if (signal.aborted) return
        const expected = intent?.expected
        if (
          expected &&
          (remoteState.pull?.slug !== expected.slug || remoteState.pull.number !== expected.number)
        )
          throw Error("Branch PR changed · d g to choose")
        info = remoteState
      }
      let saved = await feedback.restore(info)
      if (signal.aborted || feedback.defer()) return
      const old = repo()
      const entering = !old || old.root !== info.root || old.branch !== info.branch
      if (info.pull) {
        const { slug, number } = info.pull
        // d f opens this PR's checkpoint. Alt+R follows the current branch's
        // latest handoff only while that review still needs attention.
        const here = saved.snapshot?.local === localID(info)
        const branch = here
          ? await feedback.restore({ ...info, pull: undefined }).catch(() => undefined)
          : undefined
        if (signal.aborted || feedback.defer()) return
        setHasSnapshot(!!branch?.snapshot)
        setLinked(here ? { slug, number } : undefined)
      } else {
        setHasSnapshot(!!saved.snapshot)
        setLinked(saved.link)
        setBranchNotes(saved.notes.filter((n) => n.status === "draft" || n.status === "pending").length)
        // Local Review follows the most recent PR handoff only on entry.
        // An explicit d → All / Since last review still uses the branch book.
        if (entering) {
          requestedFixes = saved.attempt ? undefined : saved.link
          mode = requestedFixes || saved.snapshot ? "since" : "branch"
        }
        if (mode === "since" && requestedFixes) {
          setLinked(requestedFixes)
          const fixes = { ...info, fixes: requestedFixes }
          const pr = await feedback.restore(fixes)
          if (signal.aborted || feedback.defer()) return
          if (entering && !activeFixes(pr)) {
            requestedFixes = undefined
            const preferred = prefs.sources?.[localID(info)]
            mode =
              preferred &&
              preferred !== "github" &&
              (preferred !== "since" || saved.snapshot) &&
              (preferred !== "turn" || session)
                ? preferred
                : "branch"
          } else {
            info = fixes
            saved = pr
          }
        }
      }
      watching = saved.run && !saved.run.outcome ? saved.run.target : undefined
      if (watching) {
        if (!waiting()) pause("checking")
        const result = await finishRun(ctx, directory(info), saved, signal, acknowledge, info.root)
        if (signal.aborted) return
        if (typeof result === "string") {
          if (info.pull) awaitingPR = info
          return pause(result)
        }
        saved = result
        watching = undefined
      }
      if (session && ctx.data.session.status(session) === "running") return pause("running")
      if (waiting()) {
        wait(undefined)
        setRepo(undefined)
      }
      if (entering || !repo()) {
        setScope(mode)
        setOverride(prefs.bases[info.root] ?? "")
        fold(new Set<string>())
        setState(undefined)
      }
      setRepo(info)
      if (!info.fixes && fetchNote() === "Local only") setFetchNote("Local refs")
      if (info.fixes) {
        setFetchNote("Local only")
        await verifyFixes(info, saved, signal)
        if (signal.aborted) return
      }
      if (fetch && !remoteState && !info.fixes)
        void refreshRemote(info, fetch === "force").catch(() => {
          if (!stopped) setFetchNote("Fetch unavailable")
        })
      const result =
        remoteState ??
        (mode === "turn"
          ? await lastTurn(info, ctx.client, panel.sessionID, signal)
          : await compare(info, mode, override(), signal, checkpoint(directory(info), saved.snapshot)))
      if (signal.aborted || !(await feedback.prepare(result, saved, signal))) return
      const target =
        preferred ??
        (state() && key(state()!) === key(result)
          ? current()
          : (positions.get(key(result)) ?? prefs.positions[key(result)]))
      native = nativePatches(result, ctx.client, signal)
      void native.catch(() => {})
      if (
        state()?.pull?.head !== result.pull?.head ||
        state()?.from !== result.from ||
        state()?.scope !== result.scope ||
        state()?.root !== result.root ||
        state()?.head !== result.head ||
        state()?.pull?.number !== result.pull?.number
      )
        peek.close()
      batch(() => {
        setState(result)
        const list = tree()
        const picked =
          list.find((r) => r.path === target) ??
          (result.pull?.description?.trim() ? list[0] : list.find((r) => r.change)) ??
          list[0]
        select(picked?.path ?? "")
        if (!picked?.change && !asking()) focus(false)
      })
      if (result.pull && intent && !locked() && !menu() && !asking()) {
        if (intent.submit) publishing.summary()
        else if (page() && intent.path) focus(true)
      }
    } catch (e) {
      if (!signal.aborted) {
        if (watching && waiting()) pause("unavailable")
        else wait(undefined)
        // The account panel can open while the initial branch lookup is still running.
        const pick =
          e instanceof PullChoiceRequired &&
          !state() &&
          !menu() &&
          (!locked() || ui.title() === accountTitle || ui.title() === "GitHub") &&
          !asking()
        setState(undefined)
        setError(problem(e))
        if (!asking()) focus(false)
        if (pick) dialog("pull", true)
      }
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }
  function schedule() {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => void refresh(), 200)
  }
  onMount(() => void refresh("open"))
  const startDir = session ? ctx.data.session.get(session)?.location.directory : undefined
  createEffect((previous) => {
    if (!session) return
    if (ctx.data.session.get(session)?.location.directory !== startDir) {
      panel.close()
      return
    }
    const status = ctx.data.session.status(session)
    if (previous === "running" && status === "idle") schedule()
    if (previous === "idle" && status === "running") untrack(() => void refresh())
    return status
  })
  for (const event of [
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
  ] as const)
    onCleanup(
      ctx.data.on(event, (e) => {
        if (watching && e.data.sessionID === watching) schedule()
      }),
    )
  onCleanup(
    ctx.data.on("filesystem.changed", () => {
      if (!waiting() && !remoteView()) schedule()
    }),
  )
  onCleanup(() => {
    stopped = true
    remember()
    const chosen = layout()
    void save((p) => {
      p.layout = chosen
      for (const [id, path] of positions) p.positions[id] = path
      p.places ??= {}
      for (const [id, point] of places) p.places[id] = point
    }).catch(() => {})
    loadJob?.abort()
    fetchJob?.abort()
    clearTimeout(refreshTimer)
    clearTimeout(retryTimer)
    clearTimeout(timer)
    clearTimeout(keyTimer)
    syntax().destroy()
  })

  let lastSelection = 0,
    lastFile: string | undefined,
    lastScope: Scope | undefined,
    lastFull = false
  createEffect(() => {
    const item = change(),
      comparison = state(),
      file = full(),
      onlyPending = unseen()
    const old = untrack(() => (scroll && !scroll.isDestroyed ? scroll.scrollTop : 0))
    const at = untrack(cursor)
    const keep = item && item.file === lastFile && comparison?.scope === lastScope && file === lastFull
    const restore = comparison && !onlyPending ? untrack(() => savedPlace(comparison)) : undefined
    if (item?.file !== untrack(sourcePath)) setSourcePath("")
    lastFile = item?.file
    lastScope = comparison?.scope
    lastFull = file
    blocks.clear()
    show(undefined)
    moveLine(0)
    selectFrom(undefined)
    jump(0)
    if (!item || !comparison) return
    const c = new AbortController()
    const pending = native
    const rapid = performance.now() - lastSelection < 95
    lastSelection = performance.now()
    async function load() {
      if (!item || !comparison) return
      try {
        if (!file && pending) await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 85))])
        if (c.signal.aborted) return
        const result =
          onlyPending && !file
            ? await sinceViewed(comparison, item, feedback.prior(comparison, item.file), c.signal)
            : await detail(comparison, item, file, c.signal)
        if (c.signal.aborted) return
        show(result)
        if (pendingLine) revealComment()
        else if (visiting) {
          const n = visiting
          visiting = undefined
          const a = n.anchor
          if (n.file !== item.file) notice("File no longer in this comparison")
          else if (a) {
            const ix = lines().findIndex(
              (l) => l.side === a.side && l.line === a.first && l.text === a.excerpt[0],
            )
            if (ix >= 0) moveLine(ix)
            else notice("Needs recheck · anchor has changed")
          }
        } else if (restore) goLine(restore.offset)
        else if (keep) goLine(at)
        else revealThread()
        if (keep && old)
          ctx.renderer.once("frame", () => {
            if (!c.signal.aborted && scroll && !scroll.isDestroyed) scroll.scrollTo(old)
          })
      } catch (e) {
        if (!c.signal.aborted)
          show({
            text: "",
            message:
              e instanceof Error && e.message.startsWith("Command failed")
                ? "Patch unavailable · r retry"
                : problem(e),
          })
      }
    }
    const delay = setTimeout(load, rapid ? 40 : 0)
    onCleanup(() => {
      c.abort()
      clearTimeout(delay)
    })
  })
  // Only a deliberate pointer pause in the focused tree moves the selection.
  // Never let a pending hover redirect a keystroke or an open review.
  let hoverTimer: ReturnType<typeof setTimeout> | undefined
  let hoverPath: string | undefined
  function cancelHover() {
    clearTimeout(hoverTimer)
    hoverPath = undefined
  }
  onCleanup(cancelHover)
  function hoverFile(r: () => ReviewRow) {
    const path = r().path
    if (hoverPath === path) return
    cancelHover()
    const available = () =>
      panel.focused &&
      pane() === "tree" &&
      !locked() &&
      !menu() &&
      !waiting() &&
      !refreshingPR() &&
      visual() === undefined
    if (!available() || !r().change || current() === path) return
    hoverPath = path
    hoverTimer = setTimeout(() => {
      cancelHover()
      if (available() && r().path === path) select(path)
    }, 90)
  }
  function move(i: number) {
    const r = tree()[clamp(i, 0, tree().length - 1)]
    if (r) select(r.path)
  }
  function pick(file: string) {
    batch(() => {
      if (collapsed().size) {
        const opened = new Set(collapsed())
        for (const dir of opened) if (file.startsWith(dir)) opened.delete(dir)
        if (opened.size !== collapsed().size) fold(opened)
      }
      select(file)
    })
  }
  function next(by: number) {
    const list = files()
    if (!list.length) return
    const i = list.findIndex((f) => f.file === current())
    pick(list[((i === -1 && by < 0 ? 0 : i) + by + list.length) % list.length].file)
  }
  function toggle(r?: ReviewRow) {
    if (!r) return
    if (r.change || r.page) {
      focus(true)
      return
    }
    const next = new Set(collapsed())
    if (!next.delete(r.path)) next.add(r.path)
    fold(next)
  }
  function goHunk(by: number) {
    if (!hunks().length) return
    const n = clamp(hunk() + by, 0, hunks().length - 1)
    jump(n)
    goLine(lines().findIndex((l) => l.hunk === n))
    focus(true)
    if (documentMode()) return revealRun(cursor())
    if (scroll && !scroll.isDestroyed) scroll.scrollChildIntoView("review-hunk-" + n, { align: "start" })
  }
  function toggleLayout() {
    if (full() || !change()) return
    if (["A", "D"].includes(change()!.status)) return notice("Added and deleted files use unified view")
    if (paneWidth() < 72) return notice("Widen the terminal for split view")
    setLayout(view() === "split" ? "unified" : "split")
  }
  const sourceMenu = () => menu() === "source" || menu() === "more"
  const compactMenu = () => sourceMenu() && panel.width >= 54
  let initialPicker = false
  function sources(kind: "source" | "more"): Source[] {
    if (kind === "source") {
      const main: Source[] = ["branch", "github"]
      if (linked()) main.push("fixes")
      if (dirty()) main.push("commit")
      return [...main, "more"]
    }
    const extra: Source[] = ["committed", "working", "staged"]
    if (session) extra.push("turn")
    if (hasSnapshot()) extra.push("since")
    return [...extra, "base"]
  }
  function dialog(kind?: Menu, initial = false) {
    initialPicker = initial
    if (kind === "pull") picker.reset()
    setMenuHelp(false)
    seq("")
    type("")
    say("")
    if (kind === "source" || kind === "more") {
      const rows = sources(kind)
      const index = rows.indexOf(state()?.fixes ? "fixes" : scope())
      choose(index >= 0 ? index : kind === "source" ? rows.indexOf("more") : 0)
    } else choose(0)
    openMenu(kind)
  }
  const summary = createMemo(() => {
    const s = state()
    if (!s) return [error() || "Reading repository…"]
    const p = pull()
    if (p)
      return [
        title(),
        "@" + p.author + "  " + p.branch + " → " + s.base,
        "Head  " + p.head,
        "Base  " + p.base,
        "CI " + p.ci + "  ·  " + p.approvals + "  ·  " + p.merge,
        p.unresolved === undefined ? "Thread resolution unknown" : p.unresolved + " unresolved threads",
        ...(freshness() ? [freshness()] : []),
        ...(p.incomplete.length ? ["Unavailable  " + p.incomplete.join(", ")] : []),
        "S GitHub review · R private feedback for OpenCode",
      ]
    const u = s.upstream
    return [
      "Branch   " + label(s.branch),
      "Upstream " +
        (!u
          ? "No upstream"
          : label(u.name) +
            (u.ahead === undefined ? " · Unknown" : " · " + u.ahead + " ahead · " + u.behind + " behind")),
      "Review   " + title(),
      "Base     " + (s.ahead === undefined ? "—" : s.ahead + " ahead · " + s.behind + " behind"),
      "From     " + (s.from.slice(0, 12) || "—"),
      "HEAD     " + (s.head.slice(0, 12) || "—"),
      "Changes  " + plural(s.files.length) + "   +" + totals()[0] + " −" + totals()[1],
      ...(s.scope === "turn" ? [] : ["Index    " + s.staged + " staged · d → More to inspect"]),
      "Remote   " + (fetchNote() || "Local refs"),
      "Root     " + label(s.root),
    ]
  })
  const matches = createMemo(() =>
    menu() === "files"
      ? files()
          .map((f) => ({ file: f.file, score: fuzzy(query(), f.file) }))
          .filter((f) => Number.isFinite(f.score))
          .sort((a, b) => b.score - a.score)
          .map((f) => f.file)
      : [],
  )
  let lastAction: string | undefined
  const details = () => discussion()[choice()]
  const entries = createMemo(() =>
    discussion().map(
      (c) =>
        actions.badge(c) +
        c.state +
        "  @" +
        c.author +
        "  " +
        (c.path ? label(c.path) + (c.line ? ":" + c.line : "") + "  " : "") +
        timestamp(c.time) +
        "  " +
        label(c.body.slice(0, 100)),
    ),
  )
  const picker = pullPicker(
    ctx,
    () => (menu() === "pull" ? repo() : undefined),
    query,
    type,
    choice,
    choose,
    problem,
    auth,
  )
  const login = githubLogin(ctx, () => {
    auth(true)
    if (menu() === "pull") picker.reload()
    else if (!remoteView()) retryLookup()
    if (remoteView() && (menu() !== "pull" || state()?.pull)) void refresh("force")
    notice("Signed in to GitHub")
  })
  createEffect(() => {
    if (waiting()) login.cancel()
  })
  const canLogin = () =>
    signedIn() === false &&
    !waiting() &&
    !locked() &&
    !menuHelp() &&
    (menu() === "pull" || ((remoteView() || !!related()) && !menu() && !asking() && visual() === undefined))
  const signIn = { name: "Sign in to GitHub", run: login.start }
  const accountTitle = "GitHub account & limits"
  function showAccount() {
    void ui.load(accountTitle, async (signal) => {
      const { authenticated, body } = await accountInfo(signal)
      const items: Choice[] = [{ name: "Refresh limits", run: showAccount }]
      if (!authenticated) items.push(signIn)
      return { title: accountTitle, width: 55, body: body + "\n", items }
    })
  }
  const accountActions = () => [
    ...(signedIn() === false ? [signIn] : []),
    { name: accountTitle, run: showAccount },
  ]
  const remoteHelp = [
    "Ctrl+K          PR actions, sign-in and GitHub account & limits",
    "Ctrl+O          Selected file, commit or conversation",
    ...navigation,
    "n               First diff from a PR page",
    "Description     m source/render · V select · y copy · yy copy",
    "Discussion      j/k choose · Enter jump · C quote privately",
    "Space / R       Select comments for the agent / review request",
    "a               GitHub reply, reaction or thread status in Discussion",
    "Commits         Enter diff · n/p files · Esc back",
    "c / V then c    GitHub draft on a file, line or selection",
    "S               Preview a review · c Comment · a Approve · r Request changes",
    "Ctrl+S          Save a draft or private note locally",
    "Ctrl+Enter      Post to GitHub only from the final preview",
    "C / R           Private agent note / review for OpenCode",
    "d then g        Choose another PR · #number or URL",
    "t               Read GitHub discussion · c quote privately",
    "Alt+R           Close Review · d a returns to local changes",
    "d then f        Revisit saved fixes, even after resolving",
    "r               Reload the PR from GitHub",
    ...help.filter(
      (x) =>
        !navigation.includes(x) &&
        !["Ctrl+K ", "r ", "B ", "f ", "Alt+R ", "c ", "C ", "V ", "Ctrl+Enter ", "Ctrl+S ", "R /"].some(
          (k) => x.startsWith(k),
        ),
    ),
  ]
  function items() {
    const kind = menu()
    switch (kind) {
      case "pull":
        return picker.items()
      case "discussion":
        return entries()
      case "source":
      case "more":
        return sources(kind).map((id) =>
          id === "fixes" ? "PR #" + linked()!.number + " · local fixes since feedback" : sourceNames[id],
        )
      case "base":
        return refs()
      case "files":
        return matches()
      case "summary":
        return summary()
      case "help":
        return asking() ? promptHelp : remoteView() ? remoteHelp : help
      default:
        return []
    }
  }
  const maxItems = () =>
    Math.max(
      1,
      Math.min(
        menu() === "discussion" ? Math.min(5, Math.floor(rows() / 3)) : 14,
        rows() - (menu() === "pull" ? 9 : 5),
      ),
    )
  const start = () => clamp(choice() - maxItems() + 2, 0, items().length - maxItems())
  createEffect(() => {
    const root = repo()?.root
    if (menu() !== "base" || !root) return
    const q = query()
    const c = new AbortController()
    setRefs([])
    setRefStatus("Reading branches…")
    const timer = setTimeout(
      () =>
        void branches(root, q, ctx.client, c.signal)
          .then((list) => {
            if (c.signal.aborted) return
            setRefs(list)
            setRefStatus(list.length ? "" : "No matching branches")
          })
          .catch(() => {
            if (!c.signal.aborted) setRefStatus("Branches unavailable")
          }),
      q ? 70 : 0,
    )
    onCleanup(() => {
      clearTimeout(timer)
      c.abort()
    })
  })
  createEffect(() => {
    choice()
    if (discussionScroll && !discussionScroll.isDestroyed) discussionScroll.scrollTo(0)
  })
  function changeSource(next: Scope, id?: number, fixes?: PullRef, intent?: PRIntent) {
    dialog()
    const here = repo()
    if (here && !fixes && next !== "github") {
      const branch = localID(here)
      void save((p) => {
        p.sources ??= {}
        p.sources[branch] = next
      }).catch(() => notice("Could not remember review source"))
    }
    filterPending(false)
    requestedFixes = fixes
    if (fixes) fetchJob?.abort()
    remember()
    awaitingPR = undefined
    pullID = id
    pendingLine = undefined
    visiting = undefined
    setScope(next)
    setState(undefined)
    fold(new Set<string>())
    showFull(false)
    focus(false)
    void refresh(next === "github" ? "open" : undefined, intent?.path, false, intent)
  }
  let prompting = false
  const commitJob = new AbortController()
  onCleanup(() => commitJob.abort())
  const activePanel = () => !stopped && panel.focused
  const sendHome = homeSender(ctx, sessionDir, activePanel)
  const prompt = agentPrompt({
    ctx,
    panel,
    sessionDir,
    scope: "review",
    notice,
    check: () => targetReady(ctx, { session, directory: sessionDir, active: activePanel }),
  })
  function switchPane(to: Pane) {
    if (prompt.sending()) return
    cancelHover()
    seq("")
    say("")
    if (to === "reader" && page() && related()) return openPublished(row()?.path)
    if (to === "reader" && !page() && !change()) {
      // On a folder or empty comparison, skip the unavailable reader.
      to = asking() ? "tree" : "prompt"
    }
    if (to === "tree") pages.leaveCommit()
    setPane(to)
  }
  function promptKey(e: KeyEvent, key: string) {
    if (prompt.sending()) return
    if (key === "escape" || key === "ctrl+c") return switchPane("tree")
    if (key === "ctrl+g") return dialog("help")
    if (key === "ctrl+v") {
      void clipboard()
        .then((value) => {
          if (activePanel() && asking() && !menu() && !locked()) prompt.insert(value)
        })
        .catch(() => notice("Use your terminal paste shortcut"))
      return
    }
    if ((e.meta || e.option) && ["e", "r"].includes(e.name)) {
      if (!e.repeated) toggleMode(e.name)
      return
    }
    prompt.key(e, key)
  }
  async function askCommit() {
    const s = state()
    if (!s || !dirty() || prompting || locked() || visual() !== undefined) return
    dialog()
    prompting = true
    let sending = false
    try {
      const check = () => targetReady(ctx, { session, directory: sessionDir, active: activePanel })
      check()
      const text = await ctx.ui.dialog.prompt({
        title: "Ask agent to commit · " + label(s.branch),
        description: (session ? "Current session" : "New session") + " · Enter sends · Esc cancels",
        value: "Commit only this task's work. Do not push.",
      })
      if (!text?.trim() || stopped) return
      const signal = commitJob.signal
      const fresh = await repository(base, signal)
      if (s.root !== fresh.root || s.branch !== fresh.branch || s.head !== fresh.head)
        return notice("Branch changed · refresh before asking")
      const pending = await compare(fresh, "working", "", signal)
      if (pending.problem || !pending.local) return notice(pending.problem || "Nothing to commit")
      check()
      sending = true
      if (session) {
        await submit(ctx, session, sessionDir, text)
        if (activePanel()) panel.close()
      } else {
        const id = await sendHome(text)
        if (activePanel()) ctx.ui.router.navigate({ type: "session", sessionID: id })
      }
    } catch (e) {
      if (!stopped) notice(sending ? "Delivery uncertain · check chat before retrying" : problem(e))
    } finally {
      prompting = false
    }
  }
  function acceptFixes() {
    dialog()
    changeSource("since", undefined, linked())
  }
  const flow = workflows({
    ctx,
    ui,
    syntax,
    state: reviewState,
    book: feedback.book,
    notice,
    active: () => activePanel(),
    show: (page) => {
      filterPending(false)
      select("\0" + page)
      focus(true)
    },
    pick: (file) => {
      filterPending(false)
      if (file) pick(file)
      focus(true)
    },
    ask: (text) => askAgent(text),
    comment: (q) => conversationMenu(q),
    replace: feedback.replaceCommit,
    route: (id) => changeSource("github", id),
  })
  function conversationMenu(q?: Discussion, sha?: string, e?: MouseEvent) {
    const s = reviewState(),
      pr = s?.pull
    if (!s || !pr || refreshingPR()) return
    if (sha) {
      ui.menu(
        "Commit " + sha.slice(0, 9),
        [
          {
            name: "Inspect commit",
            run: () =>
              ui.load("Commit", async (signal) => {
                const files = await commitFiles(pr, sha, signal)
                return {
                  title: sha,
                  diff: true,
                  body: files.map((f) => f.file + "\n" + (f.patch ?? "Patch unavailable")).join("\n"),
                  items: [],
                }
              }),
          },
          { name: "Copy commit link", run: () => copy("https://github.com/" + pr.slug + "/commit/" + sha) },
        ],
        e,
      )
      return
    }
    if (!q) return reviewMenu(e)
    const pending = feedback
      .book()
      .notes.find((n) => n.quote?.id === q.id && !n.sent && n.status === "pending")
    const d = feedback.book().replies?.find((r) => r.id === q.id)
    const options: Choice[] = [
      {
        name: "Read conversation",
        run: () =>
          ui.open({
            title: "@" + q.author + " · " + q.state,
            body: q.body,
            items: [{ name: "Actions", run: () => conversationMenu(q) }],
          }),
      },
      { name: "Reply, react or resolve…", hint: "a", run: () => actions.open(q) },
      { name: "Private note…", hint: "C", run: () => feedback.quote(q) },
      {
        name: pending ? "Remove from request" : "Select for agent",
        hint: "Space",
        run: () => feedback.quick(q),
      },
      { name: "Copy PR link", run: () => copy(prLink(pr)) },
    ]
    if (q.path && q.line) options.unshift({ name: "Jump to code", run: () => jumpToComment(q) })
    if (
      pending?.quote &&
      (pending.quote.body !== q.body || pending.quote.line !== q.line || pending.source !== pullSource(pr))
    )
      options.unshift({
        name: "Review changed quote…",
        run: () =>
          ui.open({
            title: "Keep private instructions and update quote?",
            body:
              "Original\n" + pending.quote!.body + "\n\nCurrent\n" + q.body + "\n\nMy note\n" + pending.body,
            items: [{ name: "Use the current quote", run: () => feedback.updateQuote(q, pending) }],
          }),
      })
    if (d?.commits?.length) options.push({ name: "Replace cited commit…", run: () => flow.replace(q, d, pr) })
    ui.menu("@" + q.author + " · " + q.state, options, e)
  }
  function reviewMenu(e?: MouseEvent) {
    const s = reviewState(),
      pr = s?.pull
    if (!s) {
      ui.menu("GitHub", accountActions(), e)
      return
    }
    if (refreshingPR()) return
    const options: Choice[] = pr
      ? [
          { name: "Since last visit", run: () => flow.catchup(s, pr) },
          { name: "Checks and failures", run: () => flow.jobs(s, pr) },
          { name: "Merge readiness", run: () => flow.blockers(s, pr) },
          { name: "Matching worktrees", run: () => flow.sessions(s, pr) },
          { name: "GitHub review…", hint: "S", run: () => publishing.summary() },
          { name: "Copy PR link", run: () => copy(prLink(pr)) },
          { name: "Browse all files at PR head", run: () => flow.browse(s, pr) },
        ]
      : [
          { name: "Branch contents", run: () => flow.report(s) },
          { name: "Prepare or update PR…", run: () => flow.author(s) },
          { name: "Investigate issue…", run: () => flow.issuePicker(s) },
          ...(dirty() ? [{ name: "Ask agent to commit…", run: () => askCommit() }] : []),
        ]
    options.push(
      { name: "Agent test results", run: () => flow.testReport(s) },
      { name: "Private review…", hint: "R", run: () => feedback.summary() },
    )
    if (feedback.thread()) options.push({ name: "Collapse or expand note", run: feedback.toggleThread })
    const match = related()
    if (match?.pull) {
      const pr = match.pull
      options.push(
        { name: "Published PR #" + pr.number, hint: "d p", run: () => openPublished() },
        { name: "Checks and failures", run: () => flow.jobs(match, pr) },
        { name: "GitHub review…", hint: "S", run: () => openPublished(current(), true) },
      )
    }
    options.push(...accountActions())
    ui.menu(pr ? "PR #" + pr.number : s.branch, options, e)
  }
  function fileMenu(r: ReviewRow, e?: MouseEvent) {
    const s = reviewState(),
      file = r.change,
      pr = s?.pull
    if (!s || refreshingPR()) return
    if (!file) return ui.menu(r.name, [{ name: "Expand or collapse", run: () => toggle(r) }], e)
    function activate() {
      if (state()?.files !== s!.files || !files().includes(file!)) throw Error("Review changed")
      focus(false)
      pick(r.path)
    }
    const options: Choice[] = [
      {
        name: "Read patch",
        run: () => {
          activate()
          showFull(false)
          focus(true)
        },
      },
      { name: "Copy path", run: () => copy(file.file) },
      {
        name: "Private file note…",
        run: () => {
          activate()
          feedback.comment()
        },
      },
      {
        name: "Toggle viewed",
        hint: "m",
        run: () => {
          if (current() === r.path) return feedback.mark()
          activate()
          pendingMark = file
        },
      },
      { name: "Review actions…", run: () => reviewMenu() },
    ]
    if (pr) {
      if (file.status !== "D")
        options.unshift({ name: "Read file at PR head", run: () => flow.inspect(s, pr, file.file, 1) })
      options.push(
        {
          name: "Draft GitHub comment…",
          run: () => {
            activate()
            publishing.comment()
          },
        },
        {
          name: "Copy revision link",
          run: async () =>
            copy(
              linkFile(
                pr.slug,
                file.status === "D" ? await mergeBase(pr, AbortSignal.timeout(10000)) : pr.head,
                file.file,
              ),
            ),
        },
      )
    } else if (s.scope !== "turn")
      options.unshift({
        name: "Show file",
        run: () => {
          activate()
          showFull(true)
          focus(true)
        },
      })
    ui.menu(file.file, options, e)
  }
  let pendingMark: Comparison["files"][number] | undefined
  createEffect(() => {
    if (pendingMark && change() !== pendingMark) pendingMark = undefined
    if (pendingMark && preview() && change() === pendingMark) {
      pendingMark = undefined
      untrack(() => feedback.mark())
    }
  })
  function pickerActions(i: number, e?: MouseEvent) {
    const name = items()[i]
    if (menu() === "pull") {
      if (picker.authors()) return ui.menu("GitHub", accountActions(), e)
      const number = Number(/^#(\d+)/.exec(name)?.[1]),
        slug = picker.page()?.slug
      if (!number || !slug) return ui.menu("GitHub", accountActions(), e)
      ui.menu(
        "#" + number,
        [
          {
            name: "Read PR",
            run: () => {
              dialog()
              changeSource("github", number)
            },
          },
          { name: "Copy PR link", run: () => copy("https://github.com/" + slug + "/pull/" + number) },
          ...accountActions(),
        ],
        e,
      )
    } else if (menu() === "discussion") {
      const q = discussion()[i]
      if (q) {
        dialog()
        conversationMenu(q, undefined, e)
      }
    }
  }
  function patchContext(l: SourceLine, col?: number, e?: MouseEvent) {
    const s = state(),
      file = change(),
      shown = preview()
    if (!s || !file) return
    const source =
      l.side === "old" && shown?.delta ? { ...s, from: "", files: [{ ...file, patch: shown.text }] } : s
    const t = { ...symbolTarget(source, file.file, l), col }
    if (e?.modifiers.ctrl && e.button === 0) {
      if (identifierAt(l.text, col ?? -1)) peek.open(t, true, true)
      return
    }
    const pr = s.pull
    const options: Choice[] = [
      { name: "Follow definition", hint: "gd", run: () => peek.open(t, true, true) },
      { name: "Find references", hint: "gr", run: () => peek.open(t, false) },
      { name: "Type and documentation", run: () => peek.inspect(t, ui) },
      { name: "Copy location", run: () => copy(file.file + ":" + l.line) },
    ]
    if (!t.revision)
      options.push({
        name: "Line history",
        run: () =>
          ui.load("Line history", async (signal) => {
            const data = await lineHistory(t.root, t.path, t.row, signal)
            return {
              title: file.file,
              body: data.body,
              items: data.link
                ? [
                    { name: "Read linked PR", run: () => switchView("github", data.link) },
                    { name: "Copy PR link", run: () => copy(data.link!) },
                  ]
                : [],
            }
          }),
      })
    if (pr && !shown?.delta)
      options.push({
        name: "Read this revision",
        run: async () => {
          const old = l.side === "old"
          const sha = old ? await mergeBase(pr, AbortSignal.timeout(12000)) : pr.head
          return flow.inspect(s, pr, old ? (file.previous ?? file.file) : file.file, l.line, sha)
        },
      })
    ui.menu(file.file + ":" + l.line, options, e)
  }
  async function askAgent(text: string) {
    if (!activePanel() || prompting) return
    prompting = true
    try {
      const answer = await ctx.ui.dialog.prompt({
        title: "Private agent request · " + (session ? "current session" : "new session"),
        description: "Check the quoted text. Enter sends, Esc cancels.",
        value: text,
      })
      if (!answer?.trim() || !activePanel()) return
      targetReady(ctx, { session, directory: sessionDir, active: activePanel })
      if (session) {
        await submit(ctx, session, sessionDir, answer)
        if (activePanel()) panel.close()
      } else {
        const id = await sendHome(answer)
        if (activePanel()) ctx.ui.router.navigate({ type: "session", sessionID: id })
      }
    } catch {
      notice("Delivery unconfirmed · check the conversation")
    } finally {
      prompting = false
    }
  }
  function accept(i: number) {
    const active = menu(),
      value = items()[i]
    if (active === "command") {
      const cmd = query().trim()
      dialog()
      if (cmd === "q" || cmd === "sgr") panel.close()
      else if (cmd === "sgg") dialog("pull")
      else if (cmd === "review") {
        if (refreshingPR()) return notice("Refreshing GitHub · wait for updated files")
        feedback.summary()
      } else if (cmd === "actions") reviewMenu()
      else if (cmd === "pr" && !remoteView() && state()) flow.author(state()!)
      else if (cmd === "scope") dialog("source")
      else if (cmd === "layout auto") setLayout("auto")
      else notice(":q   :scope   :review   :layout auto")
      return
    }
    if (active === "files" && query() === "sgr") return panel.close()
    if (active === "files" && query() === "sgg") return dialog("pull")
    if (active === "pull") {
      if (picker.authors()) return picker.pickAuthor(value)
      const page = picker.page()
      if (!page && !/^#?\d+$/.test(picker.text())) return notice("Enter a PR number or wait for the list")
      let id
      try {
        id =
          pullNumber(value?.split(" ")[0] ?? "", page?.slug ?? "") ??
          pullNumber(picker.text(), page?.slug ?? "")
      } catch (e) {
        return notice(problem(e))
      }
      if (!id) return notice("Enter a PR number or choose from the list")
      dialog()
      return changeSource("github", id)
    }
    if (active === "discussion" && details()?.path) {
      const q = details()
      dialog()
      return jumpToComment(q)
    }
    if (!value) return
    if (active === "source" || active === "more") {
      const id = sources(active)[i]
      if (id === "more" || id === "base") return dialog(id)
      if (id === "github") return dialog("pull")
      if (id === "fixes") return acceptFixes()
      if (id === "commit") return void askCommit()
      changeSource(id)
    } else if (active === "base" && repo()) {
      const root = repo()!.root
      setOverride(value)
      void save((p) => {
        p.bases[root] = value
      }).catch(() => notice("Could not save base"))
      if (scope() !== "committed") setScope("branch")
      remember()
      setState(undefined)
      fold(new Set<string>())
      focus(false)
      void refresh("open")
    } else if (active === "files") pick(value)
    else return
    dialog()
  }
  function modalKey(e: KeyEvent, key: string) {
    const input = menu() === "pull" || menu() === "base" || menu() === "files" || menu() === "command"
    const helpKey = key === "ctrl+g" || (key === "?" && !input)
    if (menuHelp()) {
      if (helpKey || key === "escape" || key === "ctrl+c" || key === "?") setMenuHelp(false)
      return
    }
    if (helpKey) return menu() === "help" ? dialog() : setMenuHelp(true)
    if (menu() === "pull" && picker.keypress(key)) return
    if ((e.meta || e.option) && e.name === "r") {
      if (!e.repeated) panel.close()
      return
    }
    if (menu() === "pull" && initialPicker) {
      if (key === "escape") return panel.close()
      if (e.meta || e.option) {
        if (!e.repeated && e.name === "e") {
          dialog()
          toggleMode(e.name)
        }
        return
      }
    }
    if (sourceMenu()) {
      if (key === "a") return changeSource("branch")
      if (key === "p") return openPublished()
      if (key === "f" && linked()) return acceptFixes()
      if (key === "c" && dirty()) return void askCommit()
      if (key === "g") return dialog("pull")
      if (key === "B") return dialog("base")
      if (key === "escape" && menu() === "more") {
        dialog("source")
        return choose(items().length - 1)
      }
    }
    if (menu() === "discussion" && details()) {
      if (!e.repeated && (key === " " || key === "space")) return feedback.quick(details())
      if (!e.repeated && key === "R") {
        dialog()
        return feedback.summary()
      }
      if (!e.repeated && ["a", "c", "C"].includes(key)) {
        const q = details()
        dialog()
        if (key === "a") {
          lastAction = q.id
          return actions.open(q)
        }
        return feedback.quote(q)
      }
      if (key === "ctrl+d" || key === "ctrl+u")
        return discussionScroll?.scrollBy(
          (key === "ctrl+d" ? 1 : -1) * Math.max(1, Math.floor(discussionScroll.height / 2)),
        )
    }
    if (key === "escape" || key === "ctrl+c") return dialog()
    if (key === "return") {
      if (!e.repeated) accept(choice())
      return
    }
    const step =
      key === "down" || key === "ctrl+n" || (!input && key === "j")
        ? 1
        : key === "up" || key === "ctrl+p" || (!input && key === "k")
          ? -1
          : pageStep(key, maxItems())
    if (step) return choose(clamp(choice() + step, 0, items().length - 1))
    if (!input) return
    if (key === "backspace") type((q) => Array.from(q).slice(0, -1).join(""))
    else if (key === "ctrl+w") type("")
    else if (!e.ctrl && !e.meta && character(e)) type((q) => (q + character(e)).slice(0, 256))
    choose(0)
  }
  function toggleMode(name: string) {
    if (name === "e") return switchView()
    if (name === "r") return panel.close()
  }
  function onKey(e: KeyEvent) {
    if (prompting || !panel.focused || e.eventType === "release") return
    cancelHover()
    e.preventDefault()
    e.stopPropagation()
    const key = keyName(e)
    if (login.active()) {
      if (!e.repeated) login.key(key)
      return
    }
    if (ui.active()) return ui.key(e)
    if (peek.active() && !waiting()) return void peek.key(key)
    if (waiting()) {
      peek.close()
      if (e.repeated) return
      if (key === "escape") return panel.close()
      if (e.meta || e.option) return toggleMode(e.name)
      if (key === "r") void refresh()
      if (key === "ctrl+s" && waiting() === "missing") void refresh(undefined, undefined, true)
      return
    }
    if (locked()) return feedback.key(e)
    if (menu()) {
      if (key === "ctrl+k" || key === "menu") return pickerActions(choice())
      return modalKey(e, key)
    }
    if (prompt.sending()) return
    if ((key === "tab" || key === "backtab") && visual() === undefined) {
      if (pages.selecting()) return notice("y Copy  Esc Cancel selection")
      if (!e.repeated) switchPane(nextPane(pane(), key === "backtab"))
      return
    }
    if (asking()) return promptKey(e, key)
    if (visual() === undefined && !refreshingPR() && !e.repeated) {
      if (key === "M" && !page() && documentRuns().length) {
        if (documentMode()) showSource()
        else {
          setSourcePath("")
          ctx.renderer.once("frame", () => {
            if (!stopped && documentMode()) revealRun(cursor())
          })
        }
        return
      }
      if (
        documentMode() &&
        (key === "V" || key === "v" || (reading() && ["ctrl+o", "menu", "C", "c"].includes(key)))
      ) {
        showSource()
        if (key === "C" || key === "c") return notice("Choose a source line · " + key + " Comment  V Select")
        if (key === "v") return
      }
      if (page() && related() && (key === "ctrl+o" || key === "menu")) return reviewMenu()
      if (key === "ctrl+right") return peek.forward()
      if (key === "ctrl+k") return reviewMenu()
      if (key === "ctrl+o" || key === "menu") {
        if (page() === "Discussion") return conversationMenu(pages.item())
        if (page() === "Commits") return conversationMenu(undefined, pages.selectedCommit()?.sha)
        if (page()) return reviewMenu()
        if (reading() && line()) return patchContext(line()!)
        if (row()) return fileMenu(row()!)
      }
    }
    if (refreshingPR() && ["S", "R", "m", "s", "c", "C", "z", "V", "t", "a", " ", "space"].includes(key))
      return notice("Refreshing GitHub · wait for updated files")
    if (visual() !== undefined) {
      if (["ctrl+c", "escape", "V"].includes(key)) {
        selectFrom(undefined)
        feedback.thaw()
        return
      }
      if (
        ![
          "c",
          "C",
          "j",
          "k",
          "up",
          "down",
          "g",
          "G",
          "ctrl+u",
          "ctrl+d",
          "pageup",
          "pagedown",
          "?",
          "ctrl+g",
        ].includes(key)
      )
        return notice("c Comment  Esc Cancel selection")
    }
    if (e.meta || e.option) {
      if (!e.repeated) toggleMode(e.name)
      if (e.name === "up" || e.name === "down") next(e.name === "up" ? -1 : 1)
      return
    }
    if (
      e.repeated &&
      !["j", "k", "down", "up", "n", "p", "ctrl+d", "ctrl+u", "pageup", "pagedown"].includes(key)
    )
      return
    const prefix = sequence()
    seq("")
    if ((key === "g" || (page() === "Description.md" && key === "y" && !pages.selecting())) && !prefix) {
      seq(key)
      clearTimeout(keyTimer)
      keyTimer = setTimeout(() => seq(""), 1000)
      return
    }
    if (prefix === "g" && (key === "d" || key === "r") && visual() === undefined) {
      const s = state(),
        f = change(),
        l = line()
      if (!s || !f || !l) return notice("Choose a source line")
      const shown = preview()
      // A filtered comparison can have a different old side from the branch.
      const source =
        l.side === "old" && shown && "delta" in shown && shown.delta
          ? { ...s, from: "", files: [{ ...f, patch: shown.text }] }
          : s
      return peek.open(symbolTarget(source, f.file, l), key === "d")
    }
    if (key === "s" && prefix === "g") return dialog("summary")
    if (page() && related()) {
      if (["return", "right", "l"].includes(key)) return openPublished(row()?.path)
      if (["c", "C", "a", " ", "space", "m", "V"].includes(key))
        return notice("Enter to open the published PR")
    } else if (page() && pages.key(key, prefix)) return
    if (key === "escape") return reading() ? switchPane("tree") : panel.close()
    if (key === "ctrl+c") return
    if (key === "?" || key === "ctrl+g") return dialog("help")
    if (key === ":") return dialog("command")
    if (key === "u" && state()) {
      batch(() => {
        const path = current()
        showFull(false)
        filterPending(!unseen())
        const list = files()
        const first = list.find((f) => f.file === path) ?? list[0]
        if (first) pick(first.file)
        else focus(false)
      })
      return
    }
    if (unseen() && !full() && (!preview() || preview()?.delta) && ["c", "C", "V"].includes(key))
      return notice("u Full patch to comment on original lines")
    if (key === "S") return openGitHubReview()
    if (related() && key === "t") return openPublished("\0Discussion")
    if (pull() && key === "c") return publishing.comment()
    if (key === "R") return feedback.summary()
    if (key === "m") return feedback.mark()
    if (key === "s") return feedback.comment(true)
    if (key === "c" && feedback.thread() && visual() === undefined && (!narrow() || reading()))
      return feedback.reply()
    if (key === "c" || key === "C") return feedback.comment()
    if (key === "z" && feedback.thread() && (!narrow() || reading())) return feedback.resolve()
    if (key === "," || key === ".") {
      feedback.cycle(key === "," ? -1 : 1)
      revealThread()
      return
    }
    if (key === "V" && line()) {
      focus(true)
      selectFrom(cursor())
      return
    }
    if (key === "d") return dialog("source")
    if (key === "t" && pull()) {
      dialog("discussion")
      const previous = discussion().findIndex((q) => q.id === lastAction)
      if (previous >= 0) choose(previous)
      const l = line()
      if (l && reading() && !preview()?.delta) {
        const i = discussion().findIndex(
          (q) =>
            q.path === current() &&
            q.line &&
            ((q.line === l.line && q.side === l.side) || (q.side === "old" && q.line === l.contextOld)),
        )
        if (i >= 0) choose(i)
      }
      return
    }
    if (key === "B" && !remoteView()) return dialog("base")
    if (key === "/" || key === "ctrl+p") return dialog("files")
    if (key === "r") {
      if (remoteView() && (loading() || pull()?.loadingDiscussion || pull()?.ci === "loading…"))
        return notice("Already refreshing GitHub…")
      if (!remoteView()) retryLookup()
      return void refresh("force")
    }
    if (key === "f" && change() && !remoteView() && scope() !== "turn") {
      showFull(!full())
      return
    }
    if (key === "v") return toggleLayout()
    if (key === "n" || key === "p") return next(key === "n" ? 1 : -1)
    if (key === "[" || key === "]") return goHunk(key === "]" ? 1 : -1)
    if (key === "return") {
      if (reading()) focus(false)
      else if (change()) focus(true)
      else toggle(row())
      return
    }
    const home = prefix === "g" && key === "g",
      end = key === "G"
    const by = key === "down" || key === "j" ? 1 : key === "up" || key === "k" ? -1 : pageStep(key, rows())
    if (reading()) {
      if (!scroll || scroll.isDestroyed) return
      if (documentMode()) {
        if (home || end) scroll.scrollTo(end ? scroll.scrollHeight : 0)
        else if (by) scroll.scrollBy(by)
        return
      }
      if (home || end) goLine(end ? lines().length - 1 : 0)
      else if (by) {
        // Read an oversized comment before stepping beyond its final line.
        // Visual selections always move by source lines.
        const note = personal().covered.get(cursor())
        const box = note && note.line === line()?.line && visual() === undefined && noteBoxes.get(note)
        if (box && !box.isDestroyed && box.height >= scroll.height - 1) {
          scrolledNote = true
          const top = box.y - scroll.y - 1
          const below = top + 1 + box.height - scroll.height
          if (by > 0 && below > 0) return scroll.scrollBy(Math.min(by, below))
          if (by < 0 && top < 0) return scroll.scrollBy(Math.max(by, top))
        }
        goLine(cursor() + by)
      }
      return
    }
    const r = row()
    if (!r) return
    if (home || end) return move(end ? tree().length - 1 : 0)
    if (by) return move(index() + by)
    if (key === "h" || key === "left") {
      if (!r.change && !collapsed().has(r.path)) toggle(r)
      else if (dirname(r.path) !== ".") select(dirname(r.path) + "/")
    }
    if ((key === "l" || key === "right") && !r.change) {
      if (collapsed().has(r.path)) toggle(r)
      else move(index() + 1)
    }
  }
  function paste(e: PasteEvent) {
    if (prompting || !panel.focused) return
    e.preventDefault()
    e.stopPropagation()
    if (login.active()) return
    if (ui.active()) return ui.paste(new TextDecoder().decode(e.bytes))
    if (waiting() || menuHelp()) return
    if (locked()) return feedback.paste(new TextDecoder().decode(e.bytes))
    if (asking() && !menu()) return prompt.insert(new TextDecoder().decode(e.bytes))
    if (["files", "base", "command", "pull"].includes(menu() ?? "")) {
      type((q) => (q + label(new TextDecoder().decode(e.bytes))).slice(0, 256))
      choose(0)
    }
  }
  ctx.renderer.keyInput.prependListener("keypress", onKey)
  ctx.renderer.keyInput.prependListener("paste", paste)
  onCleanup(() => {
    ctx.renderer.keyInput.off("keypress", onKey)
    ctx.renderer.keyInput.off("paste", paste)
  })

  const message = () =>
    error() ||
    state()?.problem ||
    (unseen() && state() && !files().length
      ? "All caught up · u Show all files"
      : loading() && !state()
        ? "Comparing changes…"
        : !files().length
          ? state()?.fixes
            ? "No local changes since PR feedback · R to check replies"
            : "No " +
              (scope() === "working" ? "uncommitted " : scope() === "staged" ? "staged " : "") +
              "changes in " +
              title() +
              "." +
              (scope() === "since" && feedback.all() ? "  " + feedback.all() : "")
          : !change()
            ? "Choose a changed file."
            : preview()?.message || "Loading patch…")
  const path = () => (change()?.previous ? label(change()!.previous! + " → " + current()) : label(current()))
  const freshness = () => {
    const p = pull()
    if (!p) return ""
    const clock = (time: number) => new Date(time).toTimeString().slice(0, 8)
    if (p.retryAt) return (p.cachedAt ? "Cached" : "GitHub limit") + " · r after " + clock(p.retryAt)
    return p.cachedAt ? "Cached " + clock(p.cachedAt) + " · r Refresh" : ""
  }
  const statusColor = (status?: string) =>
    status === "D" ? red() : status === "A" ? green() : theme().syntax.number
  const footer = () => {
    if (menuHelp()) return "Esc Back"
    if (menu() === "pull" && picker.authors()) return "↑↓ Choose author  Enter Apply"
    if (menu() === "pull")
      return (
        "↑↓ Choose PR  Enter Read  Ctrl+F " + (picker.online() ? "Fuzzy" : "GitHub search") + "  Ctrl+W Reset"
      )
    if (sourceMenu()) return "a Local  p Published  g GitHub PR" + (linked() ? "  f Local fixes" : "")
    if (menu() === "discussion")
      return "j/k Move  a Actions  Space Agent  R Review  c Quote privately  Enter Jump"
    if (menu() === "help" || menu() === "summary") return "↑↓ Scroll"
    if (menu()) return menu() === "command" ? "Enter Run" : "↑↓ Move  Enter Choose"
    if (asking())
      return (
        (session ? "Enter Send & close" : "Enter Start new session") +
        "  Esc Tree  Shift+Tab Read  Ctrl+V Paste"
      )
    if (page()) return related() ? "Enter Open published PR  S Review  d g Other PRs" : pages.hints()
    if (visual() !== undefined)
      return pull() ? "j/k Select  c GitHub  C Private  Esc Cancel" : "j/k Select  c Comment  Esc Cancel"
    if (documentMode())
      return reading()
        ? "j/k Scroll  Esc Tree  Tab Ask  M Source diff  V Select  m Viewed"
        : "Enter Read  M Source diff  m Viewed  n/p File"
    if (feedback.thread() && (!narrow() || reading()))
      return pull()
        ? "c GitHub  S Review  C Private  R Agent  z Resolve"
        : "z Resolve  c Reply  C New  , . Thread  R Review"
    if (unseen()) return "u Show all  m Viewed  n/p File  R Review"
    if (state()?.fixes && !files().length) return "R Check threads  d Source  Esc Close"
    if (remoteView())
      return !pull()
        ? "d g Choose PR  r Retry  Esc Close"
        : narrow()
          ? "c GitHub  S Review  C Private  t Discuss"
          : linked()
            ? "d f Local fixes  t Discussion  c GitHub  S Review  C Private  R Agent"
            : "c GitHub  S Review  m Viewed  u Unseen  t Discussion  C Private  R Agent  d Source"
    if (related() && !reading()) return "Enter Read  c Private  S GitHub review  d p Published  d g PRs"
    if (narrow()) return reading() ? "n/p File  f Toggle" : "Enter Read  d Source  B Base"
    if (reading())
      return full()
        ? "V Select  c Comment  m Viewed  f Diff  R Review"
        : "V Select  c Comment  m Viewed  R Review  [ ] Hunk"
    return "Enter Read  m Viewed  u Unseen  c Comment  R Review  d Source  B Base"
  }
  function modeLabel() {
    if (asking()) return "PROMPT"
    if (actions.mode() || publishing.mode()) return "GITHUB"
    if (visual() !== undefined || pages.selecting()) return "VISUAL"
    if (page()) return "PR"
    if (!reading()) return "REVIEW"
    if (documentMode()) return "MARKDOWN"
    return full() ? "FILE" : "PATCH"
  }
  function helpLabel() {
    if (actions.mode() === "edit" || publishing.mode() === "edit") return "Ctrl+G Help"
    if (!menu()) return asking() ? "Ctrl+G Help" : "? Help"
    return menuHelp() || menu() === "help" ? "Esc Back" : "Ctrl+G Help  Esc Back"
  }
  function bottomHints() {
    if (actions.mode()) return feedback.busy() || "j/k Scroll  ·  Ctrl+G Help  ·  Esc Back"
    if (publishing.mode()) return publishing.hints()
    if (feedback.busy() || hint()) return feedback.busy() || hint()
    if (refreshingPR() && !menu() && !asking()) return "Refreshing GitHub…  Esc Back"
    const reserved = menu() && menu() !== "help" && !menuHelp() ? 35 : panel.width >= 88 ? 34 : 18
    const hintMD =
      !asking() && !menu() && !page() && visual() === undefined && !documentMode() && documentRuns().length
        ? "M Render  "
        : ""
    const movement =
      !menu() && reading() && !page() && !documentMode() && visual() === undefined
        ? "Esc Tree  Tab Ask  "
        : ""
    return fitHints(
      (movement + hintMD + footer()).split("  "),
      panel.width - reserved - sequence().length,
    ).join("  ")
  }
  function Content(props: { data: Preview }) {
    return (
      <scrollbox
        width="100%"
        height="100%"
        ref={(el) => {
          scroll = el
        }}
        scrollX={false}
      >
        <Show
          when={!documentMode()}
          fallback={
            <DocumentDiff
              ctx={ctx}
              syntax={syntax()}
              runs={documentRuns()}
              mount={(el, r) => {
                positionsMD.set(r, el)
                onCleanup(() => positionsMD.delete(r))
              }}
              select={selectBlock}
              comment={readComment}
              mountNote={mountNote}
            />
          }
        >
          <Show when={full() && props.data.message}>
            <text fg={muted()}>{props.data.message}</text>
          </Show>
          <For each={parts()}>
            {(part, i) => (
              <>
                <Show when={part.header}>
                  <box id={"review-hunk-" + part.hunk} height={1} flexShrink={0} backgroundColor={surface()}>
                    <text truncate fg={theme().diff.text.hunkHeader}>
                      {" " + part.header}
                    </text>
                  </box>
                </Show>
                <Show
                  when={full()}
                  fallback={
                    <diff
                      ref={(el: DiffRenderable) => {
                        blocks.set(i(), el)
                      }}
                      onMouseDown={(e: MouseEvent) => clickLine(i(), e.x, e.y, e)}
                      diff={part.patch}
                      view={view()}
                      filetype={language(current())}
                      width="100%"
                      flexShrink={0}
                      wrapMode="char"
                      syntaxStyle={syntax()}
                      showLineNumbers={true}
                      fg={theme().text.base}
                      addedBg={theme().diff.background.added}
                      removedBg={theme().diff.background.removed}
                      contextBg={theme().diff.background.context}
                      addedSignColor={theme().diff.highlight.added}
                      removedSignColor={theme().diff.highlight.removed}
                      lineNumberFg={
                        personal().comments.length ? theme().text.base : theme().diff.lineNumber.text
                      }
                      lineNumberBg={theme().diff.background.context}
                      addedLineNumberBg={theme().diff.lineNumber.background.added}
                      removedLineNumberBg={theme().diff.lineNumber.background.removed}
                    />
                  }
                >
                  <line_number
                    ref={(el: LineNumberRenderable) => {
                      blocks.set(i(), el)
                    }}
                    onMouseDown={(e: MouseEvent) => clickLine(i(), e.x, e.y, e)}
                    width="100%"
                    fg={personal().comments.length ? theme().text.base : muted()}
                    lineNumberOffset={part.start}
                    flexShrink={0}
                    paddingRight={2}
                  >
                    <code
                      content={part.patch}
                      fg={theme().text.base}
                      filetype={language(current())}
                      wrapMode="char"
                      syntaxStyle={syntax()}
                      conceal={false}
                    />
                  </line_number>
                </Show>
                <Annotations items={part.comments} ctx={ctx} comment={readComment} mountNote={mountNote} />
              </>
            )}
          </For>
        </Show>
      </scrollbox>
    )
  }
  const Workspace = () => (
    <box
      flexDirection="column"
      flexGrow={1}
      minHeight={0}
      backgroundColor={theme().background.base}
      onSizeChange={function () {
        resize(this.height)
      }}
    >
      <box
        height={1}
        flexDirection="row"
        gap={2}
        paddingX={1}
        backgroundColor={surface()}
        onMouseDown={() => {
          if (!menu() && !locked()) dialog("summary")
        }}
      >
        <Show when={!pull()}>
          <text flexShrink={0} fg={accent()}>
            <b>✧ STARGATE</b>
          </text>
        </Show>
        <text flexShrink={0} fg={theme().syntax.keyword}>
          <b>{pull() ? "PR #" + pull()!.number : remoteView() ? "GitHub PR" : "Review"}</b>
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={theme().text.base}>
            {pull()?.title ??
              (remoteView()
                ? label(repo()?.branch ?? "")
                : (repo() ? label(repo()!.branch) + "  ·  " : "") +
                  title() +
                  (panel.width >= 118 && repo()?.upstream?.ahead !== undefined
                    ? "  ·  ↑" + repo()!.upstream!.ahead + " ↓" + repo()!.upstream!.behind + " upstream"
                    : ""))}
          </text>
        </box>
        <Show when={canLogin()}>
          <text
            fg={accent()}
            flexShrink={0}
            onMouseDown={(e) => {
              e.stopPropagation()
              if (e.button === 0) void login.start()
            }}
          >
            <b>{(panel.width >= 74 ? "Signed out · " : "") + "Sign in"}</b>
          </text>
        </Show>
        <Show when={!canLogin() && pull() && panel.width >= 104 && !publishing.badge() && !loading()}>
          <text fg={muted()} maxWidth="28%" truncate>
            {pull()?.slug}
          </text>
        </Show>
        <Show when={panel.width > 65 && (loading() || !remoteView() || (pull() && publishing.badge()))}>
          <text
            fg={pull() ? accent() : muted()}
            onMouseDown={(e) => {
              if (pull() && !locked() && !menu() && !refreshingPR() && visual() === undefined) {
                e.stopPropagation()
                publishing.summary()
              }
            }}
          >
            {refreshingPR()
              ? "Refreshing…"
              : loading()
                ? "Comparing…"
                : remoteView()
                  ? publishing.badge()
                  : fetchNote()}
          </text>
        </Show>
      </box>
      <Show when={dirty()}>
        <text
          truncate
          fg={theme().text.feedback.warning.base}
          bg={surface()}
          onMouseDown={() => {
            if (!menu()) void askCommit()
          }}
        >
          {" ⚠ " + state()!.local + " uncommitted · d c  Ask agent to commit…"}
        </text>
      </Show>
      <Show when={context()}>
        {(p) => (
          <box
            height={1}
            backgroundColor={surface()}
            paddingX={1}
            flexDirection="row"
            gap={2}
            onMouseDown={() => {
              if (!locked() && !menu() && !refreshingPR())
                return related() ? openPublished() : dialog("summary")
            }}
          >
            <box flexGrow={1} minWidth={0}>
              <text truncate fg={muted()}>
                {"@" +
                  p().author +
                  (related()
                    ? "  " + p().title
                    : (panel.width >= 96 ? "   " + p().branch + " → " : "  into ") + state()?.base)}
              </text>
            </box>
            <Show when={related()}>
              <text fg={accent()}>
                {p().head === state()?.head ? "d p Published" : "Different HEAD · d p"}
              </text>
            </Show>
            <Show when={p().incomplete.length > 0}>
              <text fg={theme().text.feedback.warning.base}>Partial · gs</text>
            </Show>
            <text flexShrink={0} fg={p().ci === "failed" ? red() : p().ci === "passed" ? green() : muted()}>
              {p().ci === "none" ? "No checks" : "Checks " + p().ci}
            </text>
            <Show when={!!p().unresolved && !narrow()}>
              <text
                fg={theme().text.feedback.warning.base}
                onMouseDown={(e) => {
                  e.stopPropagation()
                  if (!locked() && !menu() && !refreshingPR())
                    return related() ? openPublished("\0Discussion") : dialog("discussion")
                }}
              >
                {p().unresolved + (p().unresolved === 1 ? " open thread" : " open threads")}
              </text>
            </Show>
            <Show when={!narrow() && !p().loadingDiscussion && p().approvals !== "0 approved"}>
              <text fg={p().approvals === "Changes requested" ? theme().text.feedback.warning.base : muted()}>
                {p().approvals.replace(
                  /^(\d+) approved$/,
                  (_, n) => n + (n === "1" ? " approval" : " approvals"),
                )}
              </text>
            </Show>
            <Show when={!narrow() || p().merge !== "No conflicts"}>
              <text fg={p().merge === "Conflicts" ? red() : muted()}>{p().merge}</text>
            </Show>
          </box>
        )}
      </Show>
      <Show when={feedback.warningText() && state()}>
        <box height={1} backgroundColor={surface()} paddingX={1}>
          <text truncate fg={theme().text.feedback.warning.base}>
            {feedback.warningText()}
          </text>
        </box>
      </Show>
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        <Show when={!narrow() || !showReader()}>
          <box
            width={left()}
            backgroundColor={surface()}
            overflow="hidden"
            onMouseScroll={(e) => {
              cancelHover()
              if (!menu() && !locked() && visual() === undefined) {
                focus(false)
                move(index() + (e.scroll?.direction === "up" ? -3 : 3))
              }
            }}
          >
            <Show when={sections().length > 0}>
              <text height={1} flexShrink={0} fg={page() && pane() === "tree" ? accent() : muted()}>
                <b>{" PULL REQUEST" + (related() ? " #" + context()?.number : "")}</b>
              </text>
              <For each={sections()}>
                {(r) => (
                  <box
                    height={1}
                    flexShrink={0}
                    flexDirection="row"
                    paddingRight={1}
                    backgroundColor={page() === r.page ? active() : surface()}
                    onMouseDown={(e) => {
                      if (menu() || locked() || visual() !== undefined) return
                      if (e.button === 2) return reviewMenu(e)
                      if (e.button !== 0) return
                      if (related()) return openPublished(r.path)
                      select(r.path)
                      focus(narrow())
                    }}
                  >
                    <text fg={accent()}>{page() === r.page ? "▎ " : "  "}</text>
                    <text fg={page() === r.page ? accent() : theme().text.base}>{r.name}</text>
                    <box flexGrow={1} />
                    <text fg={muted()}>
                      {r.page === "Discussion"
                        ? context()?.loadingDiscussion
                          ? "…"
                          : discussion().length
                        : r.page === "Commits"
                          ? (context()?.commitCount ?? pages.commits()?.length ?? "")
                          : ""}
                    </text>
                  </box>
                )}
              </For>
            </Show>
            <box height={1} flexShrink={0} paddingX={1} flexDirection="row" gap={1}>
              <text fg={pane() !== "tree" || page() ? muted() : accent()}>
                <b>{unseen() ? "UNSEEN" : pane() !== "tree" || page() ? "CHANGES" : "▸ CHANGES"}</b>
              </text>
              <box flexGrow={1} />
              <text fg={muted()}>{state() && !state()?.problem ? plural(files().length) : ""}</text>
            </box>
            <Index each={visible()}>
              {(r) => {
                const selected = () => r().path === current()
                return (
                  <box
                    height={1}
                    paddingRight={1}
                    flexDirection="row"
                    gap={1}
                    backgroundColor={selected() ? active() : surface()}
                    onMouseMove={() => hoverFile(r)}
                    onMouseOut={cancelHover}
                    onMouseDown={(e) => {
                      cancelHover()
                      if (menu() || locked() || visual() !== undefined) return
                      if (e.button === 2) return fileMenu(r(), e)
                      if (e.button !== 0) return
                      ctx.renderer.clearSelection()
                      focus(false)
                      select(r().path)
                      if (!r().change) toggle(r())
                    }}
                  >
                    <text fg={accent()}>
                      {(selected() ? "▎" : " ") + " ".repeat(Math.min(r().depth * 2, Math.floor(left() / 3)))}
                    </text>
                    <box flexGrow={1} minWidth={0}>
                      <text truncate fg={r().change ? theme().text.base : accent()}>
                        {(r().change ? "" : collapsed().has(r().path) ? "▶ " : "▼ ") + label(r().name)}
                      </text>
                    </box>
                    <Show when={localBadge(r())}>
                      {(badge) => <text fg={theme().text.feedback.warning.base}>{badge()}</text>}
                    </Show>
                    <Show when={counts().get(r().path)?.size}>
                      <text fg={theme().syntax.keyword}>{"●" + counts().get(r().path)!.size}</text>
                    </Show>
                    <Show when={publishing.visible().has(r().path)}>
                      <text fg={accent()}>◆</text>
                    </Show>
                    <Show when={feedback.notes().get(r().path)?.length}>
                      <text
                        fg={
                          feedback
                            .notes()
                            .get(r().path)
                            ?.some((n) => n.status === "addressed")
                            ? theme().text.feedback.warning.base
                            : theme().syntax.number
                        }
                        onMouseDown={(e) => {
                          e.stopPropagation()
                          if (!locked() && !refreshingPR()) feedback.summary()
                        }}
                      >
                        ●
                      </text>
                    </Show>
                    <Show
                      when={feedback.marks().viewed.has(r().path) || feedback.marks().skipped.has(r().path)}
                    >
                      <text fg={green()}>{feedback.marks().skipped.has(r().path) ? "–" : "✓"}</text>
                    </Show>
                    <text fg={statusColor(r().change?.status)}>{r().change?.status ?? ""}</text>
                  </box>
                )
              }}
            </Index>
            <Show when={narrow() && !files().length}>
              <box padding={1}>
                <text fg={muted()}>{message()}</text>
              </box>
            </Show>
          </box>
        </Show>
        <Show when={!narrow()}>
          <box width={1} backgroundColor={theme().border.base} />
        </Show>
        <Show when={!narrow() || showReader()}>
          <box
            flexGrow={1}
            minWidth={0}
            minHeight={0}
            overflow="hidden"
            onMouseDown={() => {
              if (!menu() && !locked() && (change() || page())) focus(true)
            }}
          >
            <box
              height={1}
              backgroundColor={reading() ? active() : surface()}
              flexDirection="row"
              paddingX={1}
              gap={1}
            >
              <text fg={accent()}>
                <b>
                  {(reading() ? "▸ " : "") +
                    (page() ??
                      (documentMode()
                        ? full()
                          ? "MARKDOWN"
                          : "MD DIFF"
                        : full()
                          ? "FILE"
                          : preview()?.delta
                            ? "SINCE VIEWED"
                            : unseen()
                              ? "FULL DIFF"
                              : "DIFF"))}
                </b>
              </text>
              <box flexGrow={1} minWidth={0}>
                <text truncate fg={theme().text.base}>
                  {page() ? pages.heading() : path() + lineTitle()}
                </text>
              </box>
              <Show when={change() && !preview()?.delta}>
                <text fg={green()}>{"+" + change()!.additions}</text>
                <text fg={red()}>{"−" + change()!.deletions}</text>
              </Show>
            </box>
            <feedback.Thread />
            <box flexGrow={1} minHeight={0} overflow="hidden">
              <Show when={page()}>
                <pages.Pane />
              </Show>
              <Show when={!page()}>
                <Show
                  when={preview()?.text ? preview() : undefined}
                  keyed
                  fallback={
                    <box padding={2} gap={1}>
                      <text fg={theme().text.base}>{message()}</text>
                      <Show when={!loading() && !change()}>
                        <text fg={muted()}>d Change source B Choose base r Refresh</text>
                      </Show>
                    </box>
                  }
                >
                  {(data) => <Content data={data} />}
                </Show>
              </Show>
            </box>
          </box>
        </Show>
      </box>
      <box
        height={1}
        paddingX={1}
        flexDirection="row"
        gap={1}
        backgroundColor={surface()}
        onMouseDown={() => {
          if (!menu() && !locked()) dialog("summary")
        }}
      >
        <Show when={state() && !state()?.problem}>
          <text
            flexShrink={0}
            fg={accent()}
            onMouseDown={(e) => {
              e.stopPropagation()
              if (!locked() && !menu() && !refreshingPR()) feedback.summary()
            }}
          >
            {feedback.counter()}
          </text>
          <text fg={green()}>{"+" + totals()[0]}</text>
          <text fg={red()}>{"−" + totals()[1]}</text>
          <box flexGrow={1} minWidth={0}>
            <text truncate fg={muted()}>
              {freshness() ||
                (state()?.fixes && branchNotes()
                  ? "d All · " + branchNotes() + (branchNotes() === 1 ? " branch note  " : " branch notes  ")
                  : "") +
                  (state()?.staged ? state()!.staged + " staged · " : "") +
                  (state()?.behind === undefined
                    ? ""
                    : state()!.ahead +
                      " ahead  " +
                      state()!.behind +
                      " behind" +
                      (panel.width > 106 ? " " + label(state()!.base) : ""))}
            </text>
          </box>
          <text fg={muted()}>
            {freshness() && panel.width < 81
              ? ""
              : documentMode()
                ? "Rendered Markdown"
                : !full() && change()
                  ? (hunks().length > 1 ? "Hunk " + (hunk() + 1) + "/" + hunks().length + "   " : "") +
                    (view() === "split" ? "Split" : "Unified") +
                    (layout() === "auto" ? " (auto)" : "")
                  : ""}
          </text>
        </Show>
        <Show when={!state() || state()?.problem}>
          <text truncate fg={muted()}>
            {error() || state()?.problem || (remoteView() ? "Reading GitHub PR…" : "Reading Git worktree…")}
          </text>
        </Show>
      </box>
      <prompt.Bar
        expanded={asking()}
        blocked={!!(locked() || menu() || waiting() || visual() !== undefined || pages.selecting())}
        hint="  ·  Private"
        onFocus={() => switchPane("prompt")}
      />
      <box height={1} paddingX={1} gap={2} flexDirection="row">
        <text fg={theme().syntax.keyword}>
          <b>{modeLabel()}</b>
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={muted()}>
            {bottomHints()}
          </text>
        </box>
        <Show
          when={
            !asking() && !locked() && !menu() && panel.width >= 88 && !waiting() && visual() === undefined
          }
        >
          <text fg={accent()} flexShrink={0} onMouseDown={(e) => reviewMenu(e)}>
            Ctrl+K Actions
          </text>
        </Show>
        <text fg={accent()}>{sequence()}</text>
        <text
          fg={accent()}
          onMouseDown={() => {
            if (actions.mode()) actions.toggleHelp()
            else if (publishing.mode()) publishing.toggleHelp()
            else if (menuHelp()) setMenuHelp(false)
            else if (!locked()) dialog(menu() ? undefined : "help")
          }}
        >
          {helpLabel()}
        </text>
      </box>
      <feedback.Overlay />
      <peek.Overlay />
      <ui.Overlay />
      <publishing.Overlay />
      <actions.Overlay />
      <Show when={menu() && menuHelp()}>
        <box
          position="absolute"
          left="5%"
          width="90%"
          top={2}
          paddingX={1}
          border
          borderColor={accent()}
          backgroundColor={surface()}
        >
          <text fg={accent()}>
            <b>Review shortcuts · {menu()}</b>
          </text>
          <For each={shortcuts[menu()!]}>{(line) => <text fg={theme().text.base}>{line}</text>}</For>
          <text fg={muted()}>Esc Back</text>
        </box>
      </Show>
      <Show when={menu() && !menuHelp()}>
        <box
          position="absolute"
          left={compactMenu() ? Math.floor((panel.width - 48) / 2) : "5%"}
          width={compactMenu() ? 48 : "90%"}
          top={2}
          paddingX={1}
          border
          borderColor={accent()}
          backgroundColor={surface()}
          onMouseScroll={(e) => {
            e.stopPropagation()
            choose(clamp(choice() + (e.scroll?.direction === "up" ? -2 : 2), 0, items().length - 1))
          }}
        >
          <text truncate fg={accent()}>
            <b>
              {
                {
                  pull:
                    (picker.requests()
                      ? "Requested from me · Recently updated first"
                      : "GitHub pull request · title, @author, #number or URL") +
                    (picker.online() ? " · GitHub search" : " · Fuzzy"),
                  discussion: "GitHub discussion · read only",
                  source: "Diff source",
                  more: "More diff options",
                  base: "Base branch",
                  help: "Review shortcuts",
                  files: "Changed files",
                  summary: "Git summary",
                  command: "Command",
                }[menu()!]
              }
            </b>
          </text>
          <Show when={menu() === "pull"}>
            <picker.Bar />
          </Show>
          <Show when={["base", "files", "command", "pull"].includes(menu()!)}>
            <text truncate fg={theme().text.base}>
              {(menu() === "command" ? ": " : "› ") + query() + "▏"}
            </text>
          </Show>
          <Show when={menu() === "pull"}>
            <picker.Status />
          </Show>
          <Show when={menu() === "base" && !refs().length}>
            <text fg={muted()}>{refStatus()}</text>
          </Show>
          <Show when={menu() === "files" && !items().length}>
            <text fg={muted()}>No matching changes</text>
          </Show>
          <Index each={items().slice(start(), start() + maxItems())}>
            {(entry, i) => (
              <box
                height={1}
                backgroundColor={choice() === start() + i ? active() : surface()}
                onMouseDown={(e) => {
                  if (e.button === 2) pickerActions(start() + i, e)
                  else if (e.button === 0) accept(start() + i)
                }}
              >
                <text truncate fg={choice() === start() + i ? accent() : theme().text.base}>
                  {(choice() === start() + i ? "▸ " : "  ") + label(entry())}
                </text>
              </box>
            )}
          </Index>
          <Show when={menu() === "discussion"}>
            <scrollbox ref={(el) => (discussionScroll = el)} height={Math.max(2, rows() - maxItems() - 5)}>
              <text fg={theme().text.base}>
                {details()?.body ??
                  (pull()?.loadingDiscussion ? "Loading discussion…" : "No discussion available")}
              </text>
            </scrollbox>
          </Show>
          <text fg={muted()}>
            {(items().length > maxItems() ? choice() + 1 + "/" + items().length + "   " : "") +
              (sourceMenu() ? "↑↓ Move   Enter Choose   Esc Back" : "↑↓ Scroll   Esc Back") +
              (menu() !== "help" ? "   Ctrl+G Help" : "")}
          </text>
        </box>
      </Show>
      <login.Overlay />
    </box>
  )
  return (
    <Show
      when={!waiting()}
      fallback={
        <box flexGrow={1} justifyContent="center" alignItems="center" gap={1} paddingX={2}>
          <text fg={accent()}>
            <b>✧ STARGATE Review</b>
          </text>
          <box backgroundColor={surface()} paddingX={2} paddingY={1} maxWidth="100%" gap={1}>
            <text fg={theme().text.feedback.warning.base}>
              <b>
                {waiting() === "missing"
                  ? "No completion record found"
                  : waiting() === "unavailable"
                    ? "Could not check the original session"
                    : waiting() === "checking"
                      ? "Checking the last review…"
                      : waiting() === "queued"
                        ? "Review queued"
                        : "Agent working"}
              </b>
            </text>
            <text fg={theme().text.base}>
              {waiting() === "missing"
                ? "Check the original chat. Ctrl+S confirms the prompt stopped. Comments stay unverified."
                : waiting() === "unavailable"
                  ? "Review is paused. Stargate will retry automatically."
                  : "Review will open here when the prompt finishes."}
            </text>
            <text fg={muted()}>Esc Back · Alt+E Explorer · r Recheck</text>
          </box>
        </box>
      }
    >
      <Workspace />
    </Show>
  )
}
