import { symbolPeek } from "../common/peek.js"
import { target as symbolTarget } from "./symbols.js"
import { github, openPulls, pullChoices, pullNumber } from "../github/pulls.js"
import { fitHints } from "../common/help.js"
import { comparisons, type ViewedPreview } from "./unseen.js"
import { finishRun, type Wait } from "./turn.js"
import { reviewNotes } from "./notes.js"
import { activeFixes, localID, sourceLines, type Note, type SourceLine } from "./feedback.js"
import { checkpoint, directory, verifyFixes } from "./store.js"
import {
  type CodeRenderable,
  type MouseEvent,
  type DiffRenderable,
  type LineNumberRenderable,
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
import type { Props } from "../common/host.js"
import { dirname } from "node:path"
import { clamp, label, language } from "../common/files.js"
import { character, keyName, pageStep } from "../common/controls.js"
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
import { patchHunks, patchLayout, reviewRows, type ReviewRow } from "./tree.js"

type Menu = "pull" | "discussion" | "source" | "base" | "help" | "files" | "command" | "summary"
const sources = Object.keys(scopes) as Scope[]
const help = [
  "Enter / Tab     Focus the patch or return to files",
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
  "F2 / :submit    Save locally / send from summary",
  "gd / gr         Peek definition / references · arrows pick symbol",
  "n p / Alt+↓ ↑   Next or previous changed file",
  "[ ]             Previous or next hunk",
  "f               Toggle patch and full file",
  "v               Toggle split and unified where wide enough",
  "d               Diff source · g GitHub PR · f local PR fixes",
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
  "Alt+R / /sgr    Toggle local Review",
  "Alt+G / /sgg    Current GitHub PR · d for other PRs",
  "Esc / :q        Close menu or Review",
  "Ctrl+C          Dismiss a menu or stay in Review",
]
const sourceItems = [
  "All · branch + local changes",
  "Committed · branch commits only",
  "Uncommitted · local changes vs HEAD",
  "Staged · index vs HEAD",
  "Last turn · latest session turn",
  "Since last review · changes after feedback",
  "GitHub pull request · g · read only",
  "Base · choose a branch",
]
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
  base,
  sessionDir,
}: Props & { base: string; sessionDir: string }) {
  const theme = () => ctx.theme
  const accent = () => theme().syntax.function
  const green = () => theme().diff.text.added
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
      layout: "auto" as Layout,
    },
  })
  const [layout, setLayout] = createSignal<Layout>(untrack(() => prefs.layout))
  const [repo, setRepo] = createSignal<Repo>()
  const [state, setState] = createSignal<Comparison>()
  const [scope, setScope] = createSignal<Scope>(startGithub ? "github" : "branch")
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
  const [branchNotes, setBranchNotes] = createSignal(0)
  let pullID: number | undefined
  let requestedFixes: PullRef | undefined
  const [linked, setLinked] = createSignal<PullRef>()
  const [autoLinked, setAutoLinked] = createSignal(false)
  let pendingLine: Pick<Discussion, "side" | "line" | "path"> | undefined
  let discussionScroll: ScrollBoxRenderable | undefined
  const [picker, setPicker] = createSignal<Awaited<ReturnType<typeof openPulls>>>()
  const [override, setOverride] = createSignal("")
  const [fetchNote, setFetchNote] = createSignal("")
  const [error, setError] = createSignal("")
  const [loading, setLoading] = createSignal(true)
  const [waiting, wait] = createSignal<Wait | "checking" | "unavailable">()
  const session = panel.sessionID
  let watching: string | undefined
  let awaitingPR: Repo | undefined
  let retryTimer: ReturnType<typeof setTimeout>
  const [reading, focus] = createSignal(false)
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
      "c  Quote privately for the agent",
    ],
    pull: [
      "Type a title, author, #number or URL",
      "↑↓  Select a PR · Enter opens the row",
      "Ctrl+W  Clear filter",
    ],
    files: ["Type a path to filter changes", "↑↓  Choose a file · Enter opens it", "Ctrl+W  Clear filter"],
    source: ["↑↓  Choose source · Enter applies it", "g  GitHub PR · f  Local PR fixes"],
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
  const [sequence, seq] = createSignal("")
  const [hint, say] = createSignal("")
  const narrow = () => panel.width < 68
  const left = () => (narrow() ? panel.width : clamp(Math.floor(panel.width * 0.29), 23, 44))
  const paneWidth = () => (narrow() ? panel.width : panel.width - left() - 1)
  const rows = () =>
    Math.max(1, height() - 4 - (pull() ? 1 : 0) - (state() && feedback.warningText() ? 1 : 0))
  const files = createMemo(() => {
    const all = state()?.files ?? []
    if (!unseen()) return all
    const paths = new Set(feedback.marks().todo)
    return all.filter((f) => paths.has(f.file))
  })
  const totals = createMemo(() => files().reduce((n, f) => [n[0] + f.additions, n[1] + f.deletions], [0, 0]))
  const tree = createMemo(() => reviewRows(files(), collapsed()))
  const index = createMemo(() =>
    Math.max(
      0,
      tree().findIndex((r) => r.path === current()),
    ),
  )
  const row = () => tree()[index()]
  const change = () => row()?.change
  const first = createMemo(
    (old: number) => clamp(clamp(old, index() - rows() + 1, index()), 0, tree().length - rows()),
    0,
  )
  const visible = createMemo(() => tree().slice(first(), first() + rows()))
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
    if (!l || !reading()) return ""
    const a = visual() === undefined ? undefined : lines()[visual()!]
    return "  ·  " + (a ? a.side + " " + a.line + " → " : "") + l.side + " " + l.line
  }
  let visiting: Note | undefined
  function jumpToComment(item: NonNullable<typeof pendingLine>) {
    filterPending(false)
    if (!item.path || !files().some((f) => f.file === item.path))
      return notice("No matching file in this patch")
    pick(item.path)
    focus(true)
    pendingLine = item
    if (preview() && item.path === lastFile) revealComment()
  }
  function revealComment() {
    const item = pendingLine
    pendingLine = undefined
    if (!item?.line || current() !== item.path) return
    const i = lines().findIndex((l) => l.line === item.line && l.side === item.side)
    if (i >= 0) goLine(i)
    else notice("Line outside this patch")
  }
  function visit(n: Note) {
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
  const locked = () => !!(peek.active() || feedback.open() || feedback.busy())
  const blocks = new Map<number, DiffRenderable | LineNumberRenderable>()
  function sides(hunk: number) {
    const block = blocks.get(hunk)
    if (!block || block.isDestroyed) return []
    return "getLineNumbers" in block
      ? [block]
      : block.getChildren().filter((c): c is LineNumberRenderable => "getLineNumbers" in c)
  }
  function rendered(l: SourceLine) {
    const parts = sides(l.hunk)
    const side = parts.length === 1 ? parts[0] : parts[l.side === "old" ? 0 : 1]
    if (!side) return
    if (parts.length === 1) return { side, ix: l.row }
    for (const [ix, num] of side.getLineNumbers()) if (num === l.line) return { side, ix }
  }
  function sourceRows(side: LineNumberRenderable) {
    const code = side.getChildren().find((c): c is CodeRenderable => "lineInfo" in c)
    return code?.lineInfo.lineSources
  }
  function clickLine(hunk: number, x: number, y: number) {
    if (locked() || menu()) return
    const parts = sides(hunk)
    const side = parts.find((s) => x >= s.x && x < s.x + s.width)
    if (!side) return
    const ix = sourceRows(side)?.[y - side.y] ?? y - side.y
    const number = side.getLineNumbers().get(ix)
    const i = lines().findIndex(
      (l) =>
        l.hunk === hunk &&
        (parts.length === 1
          ? l.row === ix
          : l.line === number && (parts[0] === side ? l.side === "old" : l.side === "new")),
    )
    if (i < 0) return
    focus(true)
    moveLine(i)
  }
  let restoreColors: (() => void)[] = []
  function paint(reveal: boolean) {
    for (const undo of restoreColors) undo()
    restoreColors = []
    const selected = line()
    if (!selected) return
    const a = visual() ?? cursor(),
      b = cursor()
    const icons = feedback.notes().get(current()) ?? []
    const targets = new Map<number, "note" | "current" | "selection">()
    for (const note of icons) {
      const loc = note.anchor
      if (!loc || (note.sent && state()?.scope === "since")) continue
      const i = lines().findIndex(
        (l) => l.side === loc.side && l.line === loc.first && l.text === loc.excerpt[0],
      )
      if (i >= 0) targets.set(i, "note")
    }
    const original = state()?.scope === "since" && !full() ? feedback.originalRow() : -1
    if (original >= 0) targets.set(original, "note")
    if (reading()) {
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
          kind === "note" ? theme().syntax.number : kind === "current" ? accent() : theme().syntax.keyword,
        content: kind === "selection" || visual() !== undefined ? active() : prev.content,
      })
      restoreColors.push(() => {
        if (!side.isDestroyed) side.setLineColor(ix, prev)
      })
      if ((reveal ? kind === "current" : i === original) && scroll && !scroll.isDestroyed) {
        const visualRow = sourceRows(side)?.indexOf(ix) ?? ix
        const pos = side.y - scroll.y + (visualRow < 0 ? ix : visualRow)
        if (pos < 0) scroll.scrollBy(pos)
        else if (pos >= scroll.height) scroll.scrollBy(pos - scroll.height + 1)
      }
    }
  }
  createEffect(() => {
    const selected = line()
    const showCursor = reading()
    visual()
    view()
    paneWidth()
    feedback.notes()
    feedback.thread()
    if (selected) jump(selected.hunk)
    let ended = false
    const draw = () => {
      if (!ended && !stopped) untrack(() => paint(showCursor))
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
    if (s && change()) positions.set(key(s), current())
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
  async function refresh(fetch?: "open" | "force", preferred?: string, acknowledge = false) {
    if (feedback.defer()) return
    clearTimeout(retryTimer)
    remember()
    loadJob?.abort()
    const { signal } = (loadJob = new AbortController())
    setLoading(true)
    setError("")
    let mode = scope()
    try {
      if (session && ctx.data.session.status(session) === "running") return pause("running")
      let info = await repository(base, signal)
      if (signal.aborted) return
      let remoteState: Comparison | undefined
      if (mode === "github") {
        // A waiting prompt can take minutes. Poll OpenCode, never GitHub,
        // until the original turn is complete.
        if (awaitingPR) {
          const b = await feedback.restore(awaitingPR)
          if (signal.aborted) return
          if (b.run && !b.run.outcome) {
            const done = await finishRun(ctx, directory(awaitingPR), b, signal, acknowledge)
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
        remoteState = await github(info, pullID, signal, (original, updated) => {
          if (!signal.aborted) setExtra({ original, updated })
        })
        if (signal.aborted) return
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
        setLinked(here ? { slug, number } : undefined)
        setAutoLinked(!branch?.attempt && branch?.link?.slug === slug && branch.link.number === number)
      } else {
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
        const result = await finishRun(ctx, directory(info), saved, signal, acknowledge)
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
      batch(() => {
        setState(result)
        const list = tree()
        const picked = list.find((r) => r.path === target) ?? list.find((r) => r.change) ?? list[0]
        select(picked?.path ?? "")
        if (!picked?.change) focus(false)
      })
    } catch (e) {
      if (!signal.aborted) {
        if (watching && waiting()) pause("unavailable")
        else wait(undefined)
        setState(undefined)
        setError(problem(e))
        focus(false)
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
        } else if (keep) goLine(at)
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
    if (r.change) {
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
    if (scroll && !scroll.isDestroyed) scroll.scrollChildIntoView("review-hunk-" + n, { align: "start" })
  }
  function toggleLayout() {
    if (full() || !change()) return
    if (["A", "D"].includes(change()!.status)) return notice("Added and deleted files use unified view")
    if (paneWidth() < 72) return notice("Widen the terminal for split view")
    setLayout(view() === "split" ? "unified" : "split")
  }
  function dialog(kind?: Menu) {
    setMenuHelp(false)
    seq("")
    type("")
    say("")
    choose(
      kind === "source" ? (state()?.fixes && linked() ? sourceItems.length : sources.indexOf(scope())) : 0,
    )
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
        ...(p.incomplete.length ? ["Unavailable  " + p.incomplete.join(", ")] : []),
        "Read only · R previews private notes for OpenCode",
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
      ...(s.scope === "turn" ? [] : ["Index    " + s.staged + " staged · d to inspect"]),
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
  const discussion = createMemo(() => pull()?.discussion ?? [])
  const details = () => discussion()[choice()]
  const entries = createMemo(() =>
    discussion().map(
      (c) =>
        c.state +
        "  @" +
        c.author +
        "  " +
        (c.path ? label(c.path) + (c.line ? ":" + c.line : "") + "  " : "") +
        label(c.body.slice(0, 100)),
    ),
  )
  const prItems = createMemo(() => pullChoices(query(), picker()?.items ?? [], picker()?.slug))
  const remoteHelp = [
    "d then g        Choose another PR · #number or URL",
    "t               Read GitHub discussion · c quote privately",
    "Alt+R           Local review · follows unfinished PR fixes",
    "d then f        Revisit saved fixes, even after resolving",
    "c / R           Add a private note / review for agent",
    "r               Reload the PR from GitHub",
    ...help.filter((x) => !["r ", "B ", "f ", "Alt+R "].some((k) => x.startsWith(k))),
  ]
  function items() {
    switch (menu()) {
      case "pull":
        return prItems()
      case "discussion":
        return entries()
      case "source":
        return linked()
          ? [...sourceItems, "PR #" + linked()!.number + " · local fixes since feedback · f"]
          : sourceItems
      case "base":
        return refs()
      case "files":
        return matches()
      case "summary":
        return summary()
      case "help":
        return remoteView() ? remoteHelp : help
      default:
        return []
    }
  }
  const maxItems = () =>
    Math.max(1, Math.min(menu() === "discussion" ? Math.min(5, Math.floor(rows() / 3)) : 14, rows() - 5))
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
    if (menu() !== "pull") return
    const info = repo()
    setPicker(undefined)
    if (!info) return setRefStatus(error() || "Reading repository…")
    const c = new AbortController()
    setRefStatus("Reading open pull requests…")
    void openPulls(info, c.signal)
      .then((page) => {
        if (!c.signal.aborted) {
          setPicker(page)
          setRefStatus(page.items.length ? "No match · enter #number" : "No open PRs · enter #number")
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setRefStatus(problem(e))
      })
    onCleanup(() => c.abort())
  })
  createEffect(() => {
    choice()
    if (discussionScroll && !discussionScroll.isDestroyed) discussionScroll.scrollTo(0)
  })
  function changeSource(next: Scope, id?: number, fixes?: PullRef) {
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
    void refresh()
  }
  function accept(i: number) {
    const active = menu(),
      value = items()[i]
    if (active === "command") {
      const cmd = query().trim()
      dialog()
      if (cmd === "q" || cmd === (remoteView() ? "sgg" : "sgr")) panel.close()
      else if (cmd === "review") {
        if (refreshingPR()) return notice("Refreshing GitHub · wait for updated files")
        feedback.summary()
      } else if (cmd === "scope") dialog("source")
      else if (cmd === "layout auto") setLayout("auto")
      else notice(":q   :scope   :review   :layout auto")
      return
    }
    if (active === "files" && query() === (remoteView() ? "sgg" : "sgr")) return panel.close()
    if (active === "pull") {
      const page = picker()
      if (!page && !/^#?\d+$/.test(query().trim())) return notice("Enter a PR number or wait for the list")
      let id
      try {
        id =
          pullNumber(value?.split(" ")[0] ?? "", page?.slug ?? "") ??
          pullNumber(query().trim(), page?.slug ?? "")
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
    if (active === "source") {
      if (i === sourceItems.length && linked()) {
        dialog()
        return changeSource("since", undefined, linked())
      }
      if (i === sources.length) return dialog("base")
      if (sources[i] === "github") return dialog("pull")
      changeSource(sources[i])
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
    const helpKey = key === "f1" || (key === "?" && !input)
    if (menuHelp()) {
      if (helpKey || key === "escape" || key === "ctrl+c" || key === "?") setMenuHelp(false)
      return
    }
    if (helpKey) return menu() === "help" ? dialog() : setMenuHelp(true)
    if (menu() === "source" && key === "f" && linked()) return accept(sourceItems.length)
    if (menu() === "source" && key === "g") return dialog("pull")
    if (menu() === "discussion" && details()) {
      if (key === "c" && !e.repeated) {
        const q = details()
        dialog()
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
    if (name === "g")
      return remoteView() ? panel.close() : startGithub ? changeSource("github") : switchView("github")
    if (name === "r") {
      if (!remoteView()) return panel.close()
      if (startGithub) return switchView("review")
      setRepo(undefined)
      return changeSource("branch")
    }
  }
  function onKey(e: KeyEvent) {
    if (!panel.focused || e.eventType === "release") return
    e.preventDefault()
    e.stopPropagation()
    const key = keyName(e)
    if (peek.active() && !waiting()) return void peek.key(key)
    if (waiting()) {
      peek.close()
      if (e.repeated) return
      if (key === "escape") return panel.close()
      if (e.meta || e.option) return toggleMode(e.name)
      if (key === "r") void refresh()
      if (key === "f2" && waiting() === "missing") void refresh(undefined, undefined, true)
      return
    }
    if (locked()) return feedback.key(e)
    if (menu()) return modalKey(e, key)
    if (refreshingPR() && ["R", "m", "s", "c", "C", "z", "V", "t"].includes(key))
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
          "f1",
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
    if (key === "g" && !prefix) {
      seq("g")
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
    if (key === "s" && prefix) return dialog("summary")
    if (key === "escape") return panel.close()
    if (key === "ctrl+c") return
    if (key === "?" || key === "f1") return dialog("help")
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
    if (key === "t" && pull()) return dialog("discussion")
    if (key === "B" && !remoteView()) return dialog("base")
    if (key === "/" || key === "ctrl+p") return dialog("files")
    if (key === "r") return void refresh("force")
    if (key === "f" && change() && !remoteView() && scope() !== "turn") {
      showFull(!full())
      return
    }
    if (key === "v") return toggleLayout()
    if (key === "n" || key === "p") return next(key === "n" ? 1 : -1)
    if (key === "[" || key === "]") return goHunk(key === "]" ? 1 : -1)
    if (key === "tab" || key === "backtab" || key === "return") {
      if (reading()) focus(false)
      else if (change()) focus(true)
      else if (key === "return") toggle(row())
      return
    }
    const home = prefix === "g" && key === "g",
      end = key === "G"
    const by = key === "down" || key === "j" ? 1 : key === "up" || key === "k" ? -1 : pageStep(key, rows())
    if (reading()) {
      if (!scroll || scroll.isDestroyed) return
      if (home || end) goLine(end ? lines().length - 1 : 0)
      else if (by) goLine(cursor() + by)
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
    if (!panel.focused) return
    e.preventDefault()
    e.stopPropagation()
    if (waiting() || menuHelp()) return
    if (locked()) return feedback.paste(new TextDecoder().decode(e.bytes))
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
  const statusColor = (status?: string) =>
    status === "D" ? red() : status === "A" ? green() : theme().syntax.number
  const footer = () => {
    if (menuHelp()) return "Esc Back"
    if (menu() === "pull") return "↑↓ Choose PR  Enter Read"
    if (menu() === "source") return "↑↓ Move  Enter Choose  g GitHub PR" + (linked() ? "  f Local fixes" : "")
    if (menu() === "discussion") return "j/k Move  Ctrl+D/U Scroll  c Quote privately  Enter Jump"
    if (menu() === "help" || menu() === "summary") return "↑↓ Scroll"
    if (menu()) return menu() === "command" ? "Enter Run" : "↑↓ Move  Enter Choose"
    if (visual() !== undefined) return "j/k Select  c Comment  Esc Cancel"
    if (feedback.thread() && (!narrow() || reading()))
      return "z Resolve  c Reply  C New  , . Thread  R Review"
    if (unseen()) return "u Show all  m Viewed  n/p File  R Review"
    if (state()?.fixes && !files().length) return "R Check threads  d Source  Esc Close"
    if (remoteView())
      return !pull()
        ? "d g Choose PR  r Retry  Esc Close"
        : narrow()
          ? "t Discuss  c Note  R Review  d PR"
          : linked()
            ? (autoLinked() && feedback.activeFixes() ? "Alt+R" : "d f") +
              " Local fixes  t Discussion  c Note  R Review  d Source"
            : "t Discussion  c Private note  m Viewed  u Unseen  R Review  d Source"
    if (narrow()) return reading() ? "Tab Files  n/p File  f Toggle" : "Enter Read  d Source  B Base"
    if (reading())
      return full()
        ? "Tab Files  V Select  c Comment  m Viewed  f Diff  R Review"
        : "Tab Files  V Select  c Comment  m Viewed  R Review  [ ] Hunk"
    return "Enter Read  m Viewed  u Unseen  c Comment  R Review  d Source  B Base"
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
          when={full()}
          fallback={
            <For each={hunks()}>
              {(part, i) => (
                <>
                  <box id={"review-hunk-" + i()} height={1} flexShrink={0} backgroundColor={surface()}>
                    <text truncate fg={theme().diff.text.hunkHeader}>
                      {" " + part.header}
                    </text>
                  </box>
                  <diff
                    ref={(el: DiffRenderable) => {
                      blocks.set(i(), el)
                    }}
                    onMouseDown={(e: MouseEvent) => clickLine(i(), e.x, e.y)}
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
                    lineNumberFg={theme().diff.lineNumber.text}
                    lineNumberBg={theme().diff.background.context}
                    addedLineNumberBg={theme().diff.lineNumber.background.added}
                    removedLineNumberBg={theme().diff.lineNumber.background.removed}
                  />
                </>
              )}
            </For>
          }
        >
          <Show when={props.data.message}>
            <text fg={muted()}>{props.data.message}</text>
          </Show>
          <line_number
            ref={(el: LineNumberRenderable) => {
              blocks.set(0, el)
            }}
            onMouseDown={(e: MouseEvent) => clickLine(0, e.x, e.y)}
            width="100%"
            fg={muted()}
            paddingRight={2}
          >
            <code
              content={props.data.text}
              fg={theme().text.base}
              filetype={language(current())}
              wrapMode="char"
              syntaxStyle={syntax()}
              conceal={false}
            />
          </line_number>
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
        <text flexShrink={0} fg={accent()}>
          <b>✧ STARGATE</b>
        </text>
        <text flexShrink={0} fg={theme().syntax.keyword}>
          {remoteView() ? "GitHub" : "Review"}
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={theme().text.base}>
            {(repo() && !remoteView() ? label(repo()!.branch) + "  ·  " : "") +
              title() +
              (!remoteView() && panel.width >= 118 && repo()?.upstream?.ahead !== undefined
                ? "  ·  ↑" + repo()!.upstream!.ahead + " ↓" + repo()!.upstream!.behind + " upstream"
                : "")}
          </text>
        </box>
        <Show when={panel.width > 78}>
          <text fg={muted()}>
            {refreshingPR()
              ? "Refreshing…"
              : loading()
                ? "Comparing…"
                : remoteView()
                  ? "Read only"
                  : fetchNote()}
          </text>
        </Show>
      </box>
      <Show when={pull()}>
        {(p) => (
          <box
            height={1}
            backgroundColor={surface()}
            paddingX={1}
            flexDirection="row"
            gap={2}
            onMouseDown={() => {
              if (!locked() && !menu() && !refreshingPR()) dialog("discussion")
            }}
          >
            <text flexShrink={0} fg={p().ci === "failed" ? red() : p().ci === "passed" ? green() : muted()}>
              <b>{"CI " + p().ci}</b>
            </text>
            <text flexShrink={0} fg={accent()}>
              {(narrow() ? "t " : "t Discussion ") +
                (p().loadingDiscussion ? "…" : discussion().length) +
                (p().unresolved !== undefined ? " · " + p().unresolved + " open" : "")}
            </text>
            <box flexGrow={1} minWidth={0}>
              <text
                truncate
                fg={p().incomplete.length ? theme().text.feedback.warning.base : theme().text.base}
              >
                {(p().incomplete.length ? "Partial · gs   " : "") +
                  p().approvals +
                  "   " +
                  p().merge +
                  "   @" +
                  p().author +
                  (panel.width >= 96 ? "  " + p().branch + " → " + state()?.base : "")}
              </text>
            </box>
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
        <Show when={!narrow() || !reading()}>
          <box
            width={left()}
            backgroundColor={surface()}
            overflow="hidden"
            onMouseScroll={(e) => {
              if (!menu() && !locked() && visual() === undefined) {
                focus(false)
                move(index() + (e.scroll?.direction === "up" ? -3 : 3))
              }
            }}
          >
            <box height={1} paddingX={1} flexDirection="row" gap={1}>
              <text fg={reading() ? muted() : accent()}>
                <b>{unseen() ? "UNSEEN" : reading() ? "CHANGES" : "▸ CHANGES"}</b>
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
                    onMouseDown={() => {
                      if (menu() || locked() || visual() !== undefined) return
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
        <Show when={!narrow() || reading()}>
          <box
            flexGrow={1}
            minWidth={0}
            minHeight={0}
            overflow="hidden"
            onMouseDown={() => {
              if (!menu() && !locked() && change()) focus(true)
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
                    (full() ? "FILE" : preview()?.delta ? "SINCE VIEWED" : unseen() ? "FULL DIFF" : "DIFF")}
                </b>
              </text>
              <box flexGrow={1} minWidth={0}>
                <text truncate fg={theme().text.base}>
                  {path() + lineTitle()}
                </text>
              </box>
              <Show when={change() && !preview()?.delta}>
                <text fg={green()}>{"+" + change()!.additions}</text>
                <text fg={red()}>{"−" + change()!.deletions}</text>
              </Show>
            </box>
            <feedback.Thread />
            <box flexGrow={1} minHeight={0} overflow="hidden">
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
              {(state()?.fixes && branchNotes()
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
            {!full() && change()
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
      <box height={1} paddingX={1} gap={2} flexDirection="row">
        <text fg={theme().syntax.keyword}>
          <b>{visual() !== undefined ? "VISUAL" : reading() ? (full() ? "FILE" : "PATCH") : "REVIEW"}</b>
        </text>
        <box flexGrow={1} minWidth={0}>
          <text truncate fg={muted()}>
            {feedback.busy() ||
              hint() ||
              (refreshingPR() && !menu()
                ? "Refreshing GitHub…  Esc Close"
                : fitHints(
                    footer().split("  "),
                    panel.width - (menu() && menu() !== "help" && !menuHelp() ? 32 : 23) - sequence().length,
                  ).join("  "))}
          </text>
        </box>
        <text fg={accent()}>{sequence()}</text>
        <text
          fg={accent()}
          onMouseDown={() => {
            if (menuHelp()) setMenuHelp(false)
            else if (!locked()) dialog(menu() ? undefined : "help")
          }}
        >
          {menu() ? (menuHelp() || menu() === "help" ? "Esc Back" : "F1 Help  Esc Back") : "? Help"}
        </text>
      </box>
      <feedback.Overlay />
      <peek.Overlay />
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
          left="5%"
          width="90%"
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
                    "GitHub pull request · title, #number or URL" + (picker()?.more ? " · first 100" : ""),
                  discussion: "GitHub discussion · read only",
                  source: "Diff source",
                  base: "Base branch",
                  help: "Review shortcuts",
                  files: "Changed files",
                  summary: "Git summary",
                  command: "Command",
                }[menu()!]
              }
            </b>
          </text>
          <Show when={["base", "files", "command", "pull"].includes(menu()!)}>
            <text truncate fg={theme().text.base}>
              {(menu() === "command" ? ": " : "› ") + query() + "▏"}
            </text>
          </Show>
          <Show when={(menu() === "base" && !refs().length) || (menu() === "pull" && !items().length)}>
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
                onMouseDown={() => accept(start() + i)}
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
              "↑↓ Scroll   Esc Back" +
              (menu() !== "help" ? "   F1 Help" : "")}
          </text>
        </box>
      </Show>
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
                ? "Check the original chat. F2 confirms the prompt stopped. Comments stay unverified."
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
