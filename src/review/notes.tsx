import { createMemo, createSignal, Show, Index, onCleanup } from "solid-js"
import { conversations } from "./conversations.js"
import { githubComposer } from "./publish.js"
import { randomUUID } from "node:crypto"
import type { KeyEvent, TextareaRenderable, ScrollBoxRenderable } from "@opentui/core"
import { copy, type Props } from "../common/host.js"
import { clean, label, clamp } from "../common/files.js"
import { keyName, pageStep, character, editText } from "../common/controls.js"
import {
  compare,
  detail,
  scopes,
  type Discussion,
  type Change,
  type Comparison,
  type Repo,
} from "../git/comparison.js"
import {
  digest,
  anchor,
  emptyBook,
  location,
  matchingCheckout,
  inView,
  newNote,
  nextPending,
  numbers,
  originalRow,
  noteFiles,
  threads,
  resolveNote,
  pending,
  progress,
  protectedFile,
  requestText,
  reviewID,
  saveNote,
  sourceID,
  markSource,
  markID,
  sourceLines,
  toggleMark,
  type Book,
  type Note,
  type SourceLine,
} from "./feedback.js"
import { baseline, type ViewedPreview } from "./unseen.js"
import { directory, identity, loadBook, stampsFor, writeBook } from "./store.js"
import { foundReceipt, sendReview, settle, validateNotes } from "./send.js"

type Input = Props & {
  sessionDir: string
  height: () => number
  state: () => Comparison | undefined
  prNumber: () => number | undefined
  openGitHubReview: () => void
  change: () => Change | undefined
  preview: () => ViewedPreview | undefined
  lines: () => SourceLine[]
  cursor: () => number
  visual: () => number | undefined
  reading: () => boolean
  full: () => boolean
  cancel: () => void
  pick: (path: string) => void
  visit: (note: Note) => void
  jumpToComment: (item: { path: string; line?: number; side?: "new" | "old" }) => void
  notice: (s: string) => void
  reload: () => void
}
type Overlay = "tests" | "thread" | "note" | "review" | "request" | "help" | "skip"
const msg = (error: unknown) =>
  error instanceof Error && !error.message.startsWith("Command failed")
    ? label(error.message)
    : "Review unavailable · refresh and retry"
const content = (s: string) => s.slice(Math.max(0, s.indexOf("@@ "))).trimEnd()

export function reviewNotes(p: Input) {
  const { ctx, panel } = p
  const theme = () => ctx.theme,
    accent = () => theme().syntax.function,
    muted = () => theme().text.muted
  const [book, setBook] = createSignal(emptyBook(""))
  const [stamps, setStamps] = createSignal(new Map<string, string>())
  const [invalid, flag] = createSignal(new Set<string>())
  const [open, setOpen] = createSignal<Overlay>()
  const [choice, choose] = createSignal(0)
  const [editing, edit] = createSignal<Note>()
  const [busy, work] = createSignal("")
  const [error, report] = createSignal("")
  const [command, type] = createSignal("")
  const [warning, warn] = createSignal("")
  const [all, setAll] = createSignal("")
  const [token, setToken] = createSignal("")
  const [stale, changed] = createSignal(false)
  const session = panel.sessionID
  const alive = new AbortController()
  const dest = { session, directory: p.sessionDir, active: () => !alive.signal.aborted && panel.focused }
  const signal = alive.signal
  let input: TextareaRenderable | undefined, scroller: ScrollBoxRenderable | undefined
  let sendAfter = 0
  let back: Overlay | undefined,
    fromSummary = false
  let restoreDraft = "",
    pendingRefresh = false
  const rows = () => Math.max(1, Math.min(10, p.height() - 15))
  const history = createMemo(() => threads(book()))
  const visibleNote = (n: Note) => inView(n, p.state(), history())
  const list = createMemo(() => book().notes.filter(visibleNote))
  const selected = () => list()[choice()]
  const first = () => clamp(choice() - rows() + 1, 0, list().length - rows())
  const saved = createMemo(() => pending(book(), p.state()))
  const dirty = createMemo(() => list().filter((n) => n.status === "draft").length)
  const source = () => (p.state() ? sourceID(p.state()!) : "")
  const marks = createMemo(() =>
    p.state()
      ? progress(p.state()!, book(), stamps())
      : { viewed: new Set<string>(), skipped: new Set<string>(), todo: [] as string[] },
  )
  const refs = createMemo(() => numbers(book()))
  const origin = (n: Note) => history().roots.get(n.id) ?? n
  const latest = (n: Note) => history().latest.get(origin(n)) ?? n
  const earlier = (n: Note) => n.sent && latest(n) !== n
  const sent = createMemo(() => [...history().latest.values()].filter(visibleNote))
  const addressed = createMemo(() => sent().filter((n) => n.status === "addressed").length)
  const resolved = createMemo(() => sent().filter((n) => n.status === "resolved").length)
  const notes = createMemo(() => (p.state() ? noteFiles(p.state()!, book()) : new Map<string, Note[]>()))
  const [threadID, selectThread] = createSignal("")
  const visible = createMemo(() => (notes().get(p.change()?.file ?? "") ?? []).filter((n) => n.sent))
  const thread = () => visible().find((n) => n.id === threadID()) ?? visible()[0]
  const ref = (n: Note) => refs().get(n.id)
  const refStatus = (n: Note) =>
    earlier(n) && n.status !== "resolved" ? "earlier" : n.status === "sent" && n.reply ? "open" : n.status
  const tone = (n: Note) =>
    n.status === "resolved"
      ? theme().diff.text.added
      : refStatus(n) === "addressed"
        ? theme().text.feedback.warning.base
        : accent()
  const outcome = () => book().run?.outcome
  const testIssue = createMemo(() => {
    const run = book().run
    if (!run?.outcome) return ""
    if (run.failures?.length) return "Test failures in tool output"
    if (!run.tests?.length) return "No test report"
    if (run.tests.some((t) => t.status === "FAIL")) return "Agent reported test failures"
    if (run.tests.some((t) => t.status === "BLOCKED")) return "Tests blocked"
    if (run.tests.some((t) => t.status === "SKIP")) return "Tests skipped"
    if (run.tests.some((t) => t.status === "NONE")) return "Tests not run"
    return ""
  })
  const warningText = () =>
    outcome() && outcome() !== "succeeded"
      ? (outcome() === "unknown" ? "Completion unconfirmed" : "Prompt " + outcome()) +
        " · Edits may be partial. Check the chat. Comments stay unverified."
      : testIssue()
        ? testIssue() + " · R then T for latest test details"
        : ""
  function cycle(by: number) {
    const list = visible()
    if (!list.length) return p.notice("No open threads here · R review")
    const i = list.indexOf(thread()!)
    selectThread(list[(i + by + list.length) % list.length].id)
  }
  const outdated = (n: Note) =>
    invalid().has(n.id) ||
    (n.scope === "github" && n.source !== source()) ||
    (!n.quote && n.source === source() && stamps().get(n.file) !== n.stamp)
  const text = createMemo(
    () => book().attempt?.text || (p.state() && token() ? requestText(book(), p.state()!, token()) : ""),
  )
  const viewed = () => marks().viewed.size + "/" + (p.state()?.files.length ?? 0) + " viewed"
  const counter = () =>
    viewed() +
    (sent().length ? " · " + resolved() + "/" + sent().length + " resolved locally" : "") +
    (addressed() ? " · " + addressed() + " to verify" : "") +
    (marks().skipped.size ? " · " + marks().skipped.size + " skipped" : "") +
    (saved().length ? " · " + saved().length + " pending" : "") +
    (dirty() ? " · " + dirty() + (dirty() === 1 ? " draft" : " drafts") : "")
  const target = () =>
    book().attempt?.target ||
    (session
      ? label(ctx.data.session.get(session)?.title || "Current session") + " · " + session.slice(-8)
      : "New session · " + label(p.sessionDir))
  const controls = { book, save, task, busy, report, error, viewed, close, signal }
  const publishing = githubComposer(p, controls)
  const actions = conversations(p, { ...controls, warningText })
  const frozen = () => !!(open() || actions.mode() || publishing.mode() || busy() || p.visual() !== undefined)
  function defer() {
    if (!frozen()) return false
    pendingRefresh = true
    changed(true)
    return true
  }
  function thaw() {
    if (pendingRefresh && !frozen()) {
      pendingRefresh = false
      changed(false)
      p.reload()
    }
  }
  async function restore(repo: Repo) {
    const b = await loadBook(directory(repo), reviewID(repo))
    return b
  }
  async function prepare(s: Comparison, b: Book, abort: AbortSignal) {
    const ids = await stampsFor(s, b, abort)
    if (abort.aborted || defer()) return false
    if (b.review === book().review && b.revision < book().revision) {
      p.reload()
      return false
    }
    setBook(b)
    setAll("")
    if (s.scope === "since" && !s.fixes)
      void totals(s, abort).catch(() => {
        if (!abort.aborted) setAll("All unavailable")
      })
    setStamps(ids)
    flag(new Set<string>())
    return true
  }
  function close() {
    setOpen(undefined)
    report("")
    type("")
    p.cancel()
    thaw()
  }
  async function task(title: string, fn: () => Promise<void>) {
    if (busy()) return
    work(title)
    report("")
    try {
      await fn()
    } catch (e) {
      if (open() || actions.mode() || publishing.mode()) report(msg(e))
      else p.notice(msg(e))
    } finally {
      work("")
      thaw()
    }
  }
  function path() {
    const s = p.state()
    if (!s || reviewID(s) !== book().review) throw Error("Review changed · r to refresh")
    return directory(s)
  }
  async function save(fn: (b: Book) => void) {
    if (book().attempt) throw Error("Check delivery in the original chat first")
    setBook(await writeBook(path(), book(), fn))
  }
  function record(file: string, stamp: string) {
    setStamps((old) => new Map(old).set(file, stamp))
  }
  async function checkVisible(s: Comparison, f: Change) {
    const before = await identity(s, f, signal)
    const shown = p.preview()
    if (shown?.delta) {
      if (before !== shown.stamp) throw Error("File changed · r to refresh")
      return before
    }
    if (shown?.text && s.scope !== "turn" && !s.pull) {
      const now = await detail(s, { ...f, patch: undefined }, p.full(), signal)
      if (
        (p.full() ? now.text !== shown.text : content(now.text) !== content(shown.text)) ||
        before !== (await identity(s, f, signal))
      )
        throw Error("File changed · r to refresh")
    }
    return before
  }
  function next(s: Comparison, file: string) {
    const nextFile = nextPending(s.files, file, marks().todo)
    if (nextFile) p.pick(nextFile)
    else if (s.pull && (publishing.draft() || (!saved().length && !dirty()))) publishing.summary()
    else summary()
  }
  function mark() {
    const s = p.state(),
      f = p.change(),
      preview = p.preview()
    if (!s || !f) return p.notice("Choose a changed file")
    if (!preview) return p.notice("Preview loading")
    if (
      protectedFile(f) ||
      /unavailable|large patch|partial|missing|too long|error|failed|retry/i.test(preview.message || "")
    )
      return p.notice("Incomplete preview · r retry or s skip")
    void task("Checking file…", async () => {
      const stamp = await checkVisible(s, f)
      record(f.file, stamp)
      const ref = await baseline(s, f, stamp, signal)
      let added = false
      await save((b) => {
        added = toggleMark(b, markSource(s), f.file, stamp)
        if (added && ref) {
          const size = Object.values(b.marks).reduce((n, m) => n + (m.baseline?.local?.length ?? 0), 0)
          if (size + (ref.local?.length ?? 0) <= 1024 * 1024)
            b.marks[markID(markSource(s), f.file)].baseline = ref
        }
      })
      if (added) next(s, f.file)
    })
  }
  function start(note: Note, skip = false) {
    fromSummary = open() === "review"
    edit(note)
    restoreDraft = note.body
    type("")
    report("")
    setOpen(skip ? "skip" : "note")
  }
  function comment(skip = false, reply?: Note) {
    const s = p.state(),
      f = p.change()
    if (!s || !f) return p.notice("Choose a file")
    if (book().attempt) return summary()
    if (!skip && protectedFile(f)) return p.notice("Sensitive path · preview hidden")
    const range = !skip && p.reading()
    if (range && !p.lines().length) return p.notice("Tab to the tree for a file comment")
    void task("Checking…", async () => {
      const a = range ? anchor(p.lines(), p.visual() ?? p.cursor(), p.cursor()) : undefined
      const stamp = skip ? await identity(s, f, signal) : await checkVisible(s, f)
      const n = skip
        ? { ...newNote(s, { ...f, file: "skip", previous: undefined }, stamp), file: f.file }
        : newNote(s, f, stamp, a)
      if (reply) n.followup = reply.id
      n.full = p.full()
      record(f.file, stamp)
      start(n, skip)
    })
  }
  function quote(q: Discussion, followup?: string, quick = false, replace?: Note) {
    const s = p.state()
    if (!s?.pull) return
    if (book().attempt) return summary()
    const picked = book().notes.find((n) => n.status === "pending" && n.quote?.id === q.id)
    if (quick && picked && !picked.quick) return p.notice("Already included · R to edit your note")
    if (quick && picked)
      return void task("Updating…", async () => {
        await save((b) => {
          b.notes.find((n) => n.id === picked.id)!.status = "resolved"
        })
        p.notice("Removed from agent request")
      })
    const file = s.files.find((row) => row.file === q.path)
    const f = file ?? { file: q.path ?? "PR discussion", status: "M", additions: 0, deletions: 0 }
    if (protectedFile(f)) return p.notice("Sensitive path · preview hidden")
    if (q.body.length > 12000) return p.notice("Too long to quote · add a file note instead")
    void task("Checking…", async () => {
      const lines = file && q.line ? sourceLines((await detail(s, file, false, signal)).text) : []
      const i = lines.findIndex((l) => l.line === q.line && l.side === q.side)
      const n = newNote(s, f, digest(q.body), i < 0 ? undefined : anchor(lines, i))
      if (replace) {
        await save((b) => {
          const old = b.notes.find((item) => item.id === replace.id)
          if (!old || old.sent || old.quote?.id !== q.id || old.updated !== replace.updated || b.attempt)
            throw Error("Note changed")
          Object.assign(old, {
            ...n,
            id: old.id,
            body: old.body,
            quick: old.quick,
            quote: q,
            status: "pending",
            updated: Date.now(),
          })
        })
        p.notice("Updated quote · R to review")
        return
      }
      if (quick) {
        await save((b) => {
          const prior = b.notes.find(
            (item) => item.quick && !item.sent && item.status === "resolved" && item.quote?.id === q.id,
          )
          saveNote(
            b,
            { ...n, id: prior?.id ?? n.id, quote: q, quick: true },
            "Address this feedback if appropriate. Explain any concerns.",
            false,
          )
        })
        return p.notice("Selected for agent · R Review")
      }
      start({ ...n, quote: q, followup })
    })
  }
  function replyTo(note: Note, fromList = false) {
    const parent = latest(note)
    if (!parent.sent || parent.status === "resolved") return report("Reopen this thread with z first")
    const unsent = list().find((n) => n.followup === parent.id && !n.sent && n.status !== "resolved")
    if (unsent) return start(unsent)
    if (parent.quote && p.state()?.pull) {
      const q = p.state()?.pull?.discussion.find((q) => q.id === parent.quote!.id)
      if (!q)
        return report(
          p.state()?.pull?.loadingDiscussion
            ? "Loading discussion… · try again shortly"
            : "GitHub comment unavailable",
        )
      return quote(q, parent.id)
    }
    if (!fromList) return comment(false, parent)
    // A file may not have changed since the last review. In that case
    // follow up on the current branch file, never on an obsolete excerpt.
    void task("Checking…", async () => {
      const state = p.state()!
      const find = (s: Comparison) =>
        s.files.find((f) => f.file === parent.file || f.previous === parent.file)
      // A PR discussion or an unanswered file can have no local diff. A
      // thread-only reply quotes the saved discussion, never a guessed line.
      const q = origin(parent).quote
      if (state.fixes && q && !find(state)) {
        const note = newNote(
          state,
          { file: parent.file, status: "M", additions: 0, deletions: 0 },
          digest(q.body),
        )
        return start({ ...note, followup: parent.id, quote: q })
      }
      const s =
        state.pull || find(state)
          ? state
          : await compare(state, "branch", state.base === state.defaultBase ? "" : state.base, signal)
      const f = find(s)
      if (!f) throw Error("File no longer in this comparison · choose a new location")
      const note = newNote(s, f, await identity(s, f, signal))
      note.followup = parent.id
      start(note)
    })
  }
  function finish(draft: boolean) {
    const n = editing(),
      s = p.state()
    if (!n || !s) return
    const body = input?.plainText ?? restoreDraft
    const skip = open() === "skip"
    if (draft && (skip || !body.trim() || n.body === body.trim())) {
      if (fromSummary) setOpen("review")
      else close()
      return
    }
    void task("Saving…", async () => {
      if (skip) {
        if (!body.trim()) throw Error("Give a reason for skipping")
        await save((b) => {
          toggleMark(b, markSource(s), n.file, n.stamp, body.trim().slice(0, 200))
        })
        close()
        next(s, n.file)
        return
      }
      if (!draft) {
        const invalid = await validateNotes(s, path(), book(), [n], ctx, dest, signal)
        if (invalid.size) throw Error("Needs recheck · Esc keeps this draft")
      }
      await save((b) => saveNote(b, n, body, draft))
      p.cancel()
      if (fromSummary) {
        if (n.followup)
          choose(
            Math.max(
              0,
              list().findIndex((item) => item.id === n.id),
            ),
          )
        // Some terminals send separate presses instead of a repeat flag.
        sendAfter = performance.now() + 600
        setOpen("review")
      } else close()
      p.notice(draft ? "Draft kept · R to resume" : "Comment saved · R review")
    })
  }
  async function totals(s: Comparison, stop = signal) {
    if (s.scope === "branch" || s.pull || s.fixes) return setAll("")
    const result = await compare(s, "branch", s.base === s.defaultBase ? "" : s.base, stop)
    const status = progress(result, book(), await stampsFor(result, book(), stop))
    if (stop.aborted || p.state() !== s) return
    setAll(
      result.problem
        ? "All unavailable"
        : "All · " +
            status.viewed.size +
            "/" +
            result.files.length +
            " viewed · " +
            (result.files.length - status.viewed.size) +
            " unseen",
    )
  }
  const reviewPR = () => !book().attempt && p.prNumber()
  function githubReview() {
    if (busy() || !reviewPR()) return
    close()
    p.openGitHubReview()
  }
  function summary() {
    const s = p.state()
    if (!s || open()) return
    setToken(randomUUID())
    const ready = list().findIndex((n) => n.status === "pending" || n.status === "draft")
    const active = thread()
      ? list().indexOf(thread()!)
      : list().findIndex((n) => n.sent && !earlier(n) && n.status !== "resolved")
    choose(Math.max(0, ready < 0 ? active : ready))
    setOpen("review")
    type("")
    warn("")
    report("")
    void totals(s).catch(() => setAll("All unavailable"))
    if (book().attempt && foundReceipt(ctx, book().attempt!))
      report("Matching message found · :accepted to confirm")
  }
  let preparing: AbortController | undefined
  function submit() {
    const s = p.state()
    if (!s || open() !== "review" || busy()) return
    void task("Checking review… · Esc Cancel", async () => {
      const job = (preparing = new AbortController())
      try {
        const target = await sendReview({
          ctx,
          dest,
          repo: s,
          dir: path(),
          book: book(),
          id: token(),
          signal: AbortSignal.any([signal, job.signal]),
          progress: (n, total) =>
            work(
              n === total
                ? "Checking review… · Esc Cancel"
                : "Saving checkpoint " + n + "/" + total + " · Esc Cancel",
            ),
          dispatch: () => {
            preparing = undefined
            work("Sending… · waiting for confirmation")
          },
          update: setBook,
          recheck: flag,
          warn,
          allowGap: warning(),
        })
        if (!target || !dest.active()) return
        if (session) panel.close()
        else ctx.ui.router.navigate({ type: "session", sessionID: target })
      } catch (e) {
        if (!job.signal.aborted) throw e
        report("Send cancelled · comments kept")
      } finally {
        preparing = undefined
      }
    })
  }
  function recover(accepted: boolean) {
    if (!book().attempt) return
    void task("Updating delivery…", async () => {
      setBook(await settle(path(), book(), accepted))
      close()
      p.reload()
    })
  }
  function alter(n: Note, action: string) {
    if (action === "z" && earlier(n) && n.status !== "resolved") {
      choose(list().indexOf(latest(n)))
      return report("Check the latest reply · z to resolve")
    }
    void task("Updating…", async () => {
      await save((b) => {
        const item = b.notes.find((note) => note.id === n.id)!
        if (action === "z") resolveNote(b, item)
        if (action === "x" && item.status === "pending") item.status = "draft"
      })
    })
  }
  function help() {
    back = open()
    if (back === "note" || back === "skip") restoreDraft = input?.plainText ?? restoreDraft
    setOpen("help")
  }
  function key(e: KeyEvent) {
    if (actions.mode()) return actions.key(e)
    if (publishing.mode()) return publishing.key(e)
    const k = keyName(e)
    const escape = k === "escape" || k === "ctrl+c"
    if (busy()) {
      if (escape && preparing) {
        preparing.abort()
        work("Cancelling…")
      }
      if (k === "?" || k === "ctrl+g")
        report(
          preparing
            ? "Esc cancels preparation and keeps your comments"
            : "Wait for confirmation before retrying",
        )
      return
    }
    if (open() === "help") {
      if (escape || k === "ctrl+g" || k === "?") setOpen(back)
      return
    }
    if (k === "ctrl+g") return help()
    if (open() === "note" || open() === "skip") {
      if (escape) return finish(true)
      if (k === "ctrl+x") return close()
      if (k === "ctrl+return" || k === "ctrl+enter" || k === "ctrl+s") {
        if (!e.repeated) finish(false)
      } else if (k === "return") input?.insertText("\n")
      else if (k === "ctrl+y")
        void copy(input?.plainText || "").then(
          () => report("Copied"),
          () => report("Clipboard unavailable"),
        )
      else editText(input, e)
      return
    }
    if (k === "?") return help()
    const by = k === "j" || k === "down" ? 1 : k === "k" || k === "up" ? -1 : pageStep(k, rows())
    if (open() === "request" || open() === "thread" || open() === "tests") {
      if (escape || k === (open() === "thread" ? "t" : open() === "tests" ? "T" : "P")) setOpen("review")
      else if (by) scroller?.scrollBy(by)
      return
    }
    if (command()) {
      if (escape) return type("")
      if (k === "backspace") return type((v) => v.slice(0, -1))
      if (k === "return" && !e.repeated) {
        const cmd = command()
        type("")
        if (cmd === ":submit") submit()
        else if (cmd === ":accepted" || cmd === ":unsent") recover(cmd === ":accepted")
        else report("Unknown review command")
      } else if (character(e)) type((q) => (q + character(e)).slice(0, 18))
      return
    }
    if (escape) return close()
    if (by) return choose((i) => clamp(i + by, 0, list().length - 1))
    if (e.repeated) return
    if (k === ":") return type(":")
    if (k === "S") return githubReview()
    if (k === "T" && outcome()) return setOpen("tests")
    if (k === "P" && text()) return setOpen("request")
    if (k === "ctrl+return" || k === "ctrl+enter") {
      if (performance.now() < sendAfter) return report("Saved locally · press again to send")
      return submit()
    }
    const n = selected()
    if (k === "t" && n) return setOpen("thread")
    if (!n || book().attempt) return
    if (k === "return") {
      close()
      const target = n.sent ? latest(n) : n
      selectThread(target.id)
      p.visit(target)
    }
    if ((k === "e" || k === "c") && n.sent) return replyTo(n, true)
    if (k === "e") start(n)
    if (k === "x" || k === "z") alter(n, k)
  }
  function paste(value: string) {
    if (actions.mode()) return actions.paste(value)
    if (publishing.mode()) return publishing.paste(value)
    if (!busy() && (open() === "note" || open() === "skip"))
      input?.insertText(clean(value.replace(/\r\n?/g, "\n")))
  }
  onCleanup(() => alive.abort())

  function transcript(n: Note) {
    const root = origin(n)
    return list()
      .filter((item) => origin(item) === root)
      .map((item) =>
        [
          ref(item) + "  " + location(item) + "  ·  " + refStatus(item),
          ...(item.anchor ? item.anchor.excerpt.map((line) => "> " + clean(line)) : []),
          ...(item.quote ? ["@" + item.quote.author + "  " + item.quote.body] : []),
          "You    " + clean(item.body),
          ...(item.reply ? ["Agent  " + label(item.reply.text)] : []),
          ...(item.quote && book().replies?.some((r) => r.id === item.quote!.id)
            ? ["Reply draft · d p → Discussion → a"]
            : []),
        ].join("\n"),
      )
      .join("\n\n")
  }
  const [folded, collapse] = createSignal(false)
  function Thread() {
    return (
      <Show when={thread()}>
        {(n) => (
          <box backgroundColor={theme().background.raised.base} paddingX={1} flexShrink={0}>
            <text
              fg={tone(n())}
              truncate
              onMouseDown={(e) => {
                if (e.button === 0) collapse((v) => !v)
              }}
            >
              <b>
                {(folded() ? "▶ " : "▼ ") +
                  ref(n()) +
                  "  " +
                  (n().status === "addressed" ? "Addressed · verify" : n().reply ? "Open" : "Sent · verify") +
                  (n().analysis ? " · Analysis only" : "")}
              </b>
              <span style={{ fg: muted() }}>
                {visible().length > 1
                  ? "   " + (visible().indexOf(n()) + 1) + "/" + visible().length + "  , . Switch"
                  : ""}
              </span>
            </text>
            <Show when={!folded()}>
              <Show when={origin(n()) !== n()}>
                <text fg={muted()} truncate>
                  {ref(origin(n())) + "  " + label(origin(n()).body)}
                </text>
              </Show>
              <Show when={p.state()?.fixes && origin(n()).quote}>
                {(q) => (
                  <text fg={accent()} truncate>
                    {"@" + q().author + "  " + label(q().body)}
                  </text>
                )}
              </Show>
              <text fg={theme().text.base} truncate>
                {"You    " + label(n().body)}
              </text>
              <Show when={p.height() >= 17 && n().anchor}>
                {(a) => (
                  <text fg={muted()} truncate>
                    {(n().scope === "github" ? "PR     " : "Was    ") +
                      a().side +
                      " " +
                      a().first +
                      "  " +
                      label(a().excerpt.join("  "))}
                  </text>
                )}
              </Show>
              <Show when={n().reply}>
                {(reply) => (
                  <text fg={tone(n())} truncate>
                    {"Agent  " + label(reply().text)}
                  </text>
                )}
              </Show>
            </Show>
          </box>
        )}
      </Show>
    )
  }
  function Overlay() {
    const fg = () => theme().text.base,
      green = () => theme().diff.text.added,
      accent2 = () => theme().syntax.keyword
    return (
      <Show when={open()}>
        <box
          position="absolute"
          left="3%"
          top={1}
          width="94%"
          maxHeight={Math.max(5, p.height() - 2)}
          border
          borderColor={accent()}
          paddingX={1}
          backgroundColor={theme().background.raised.base}
          zIndex={20}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseScroll={(e) => {
            e.stopPropagation()
            if (open() === "review")
              choose((i) => clamp(i + (e.scroll?.direction === "up" ? -1 : 1), 0, list().length - 1))
          }}
        >
          <Show when={open() === "help"}>
            <text fg={accent()}>
              <b>Review shortcuts</b>
            </text>
            <text fg={fg()}>
              {
                "Comment   Ctrl+Enter or Ctrl+S saves locally. Enter adds a line.\nEsc keeps an unfinished draft. Ctrl+Y copies. Ctrl+X discards edits.\nSummary   Enter visits a note. t shows the full thread. T shows the latest test report.\ne edits. c replies to sent notes. x excludes a pending note.\nYellow means the agent reported a fix. Only you resolve with z.\nP previews the agent request. Shift+S opens the GitHub review form.\nCtrl+Enter or :submit sends pending comments to the named agent.\nDelivery unknown? Check the chat first, then :accepted or :unsent."
              }
            </text>
            <text fg={accent2()}>Esc Back</text>
          </Show>
          <Show when={open() === "note" || open() === "skip"}>
            <text fg={accent()} truncate>
              <b>
                {open() === "skip"
                  ? "Skip file   "
                  : editing()?.followup
                    ? "Reply to " + refs().get(editing()!.followup!) + "   "
                    : p.state()?.pull
                      ? "Private note   "
                      : "Comment   "}
              </b>
              {editing() ? location(editing()!) : ""}
            </text>
            <Show when={list().find((n) => n.id === editing()?.followup)}>
              {(parent) => (
                <text fg={muted()} truncate>
                  {label(parent().body)}
                </text>
              )}
            </Show>
            <Show when={editing()?.quote}>
              {(q) => (
                <text fg={muted()} truncate>
                  {"@" + q().author + "  " + label(q().body)}
                </text>
              )}
            </Show>
            <Show when={editing()?.anchor}>
              {(a) => (
                <box maxHeight={Math.max(1, p.height() - 11)} overflow="hidden">
                  <Index each={a().excerpt.slice(0, Math.max(1, p.height() - 12))}>
                    {(line, i) => (
                      <text truncate fg={a().side === "new" ? green() : theme().diff.text.removed}>
                        {String(a().first + i).padStart(4) + "  " + line()}
                      </text>
                    )}
                  </Index>
                  <Show when={a().excerpt.length > p.height() - 12}>
                    <text fg={muted()}>… more selected lines</text>
                  </Show>
                </box>
              )}
            </Show>
            <box marginY={1} backgroundColor={theme().background.base} paddingX={1}>
              <textarea
                ref={(el) => {
                  input = el
                }}
                initialValue={restoreDraft}
                height={Math.max(1, Math.min(4, p.height() - 9))}
                focused={!busy()}
                textColor={fg()}
                focusedTextColor={fg()}
                placeholder={open() === "skip" ? "Reason for skipping…" : "Leave a comment for the agent…"}
              />
            </box>
            <text fg={accent2()} onMouseDown={() => finish(false)}>
              <b>Ctrl+Enter / Ctrl+S Save locally</b>
              <span style={{ fg: muted() }}>
                {open() === "skip" ? "   Esc Cancel" : "   Esc Keep draft   Ctrl+G Help"}
              </span>
            </text>
          </Show>
          <Show when={open() === "review"}>
            <text fg={accent()} truncate>
              <b>Review summary </b>
              {p.state()?.fixes
                ? "PR #" + p.state()!.fixes!.number + " · Local fixes"
                : p.state()?.pull
                  ? p.state()!.pull!.slug +
                    " #" +
                    p.state()!.pull!.number +
                    " · " +
                    (matchingCheckout(p.state()!) ? "Private feedback · Alt+R after send" : "Analysis only")
                  : label(p.state()?.branch || "") +
                    " · " +
                    scopes[p.state()!.scope] +
                    " · " +
                    label(p.state()?.base || "")}
            </text>
            <Show when={!reviewPR() || saved().length}>
              <text fg={fg()} truncate>
                {"Target    " + target()}
              </text>
            </Show>
            <text fg={green()} truncate>
              {counter() + (all() ? "   " + all() : "")}
            </text>
            <Show when={reviewPR()}>
              {(number) => (
                <text fg={accent2()} truncate onMouseDown={githubReview}>
                  <b>{"Shift+S  Submit review to GitHub…  #" + number()}</b>
                  <span style={{ fg: muted() }}> Preview before posting</span>
                </text>
              )}
            </Show>
            <Show when={outcome() && outcome() !== "succeeded"}>
              <text fg={theme().text.feedback.warning.base} truncate>
                {warningText()}
              </text>
            </Show>
            <Show when={book().attempt}>
              <text fg={theme().diff.text.removed}>
                Delivery unknown · Check chat first, then :accepted or :unsent
              </text>
            </Show>
            <Show when={outcome() || (!saved().length && !reviewPR())}>
              <text fg={muted()} truncate>
                <Show when={outcome()}>
                  <span style={{ fg: testIssue() ? theme().text.feedback.warning.base : accent() }}>
                    {"T Tests · " + (testIssue() || "Agent reported passes")}
                  </span>
                </Show>
                {!saved().length && !reviewPR() ? (outcome() ? "   " : "") + "Nothing to send" : ""}
              </text>
            </Show>
            <Index each={list().slice(first(), first() + rows())}>
              {(n, i) => (
                <box
                  height={1}
                  backgroundColor={
                    choice() === first() + i ? theme().background.raised.max : theme().background.raised.base
                  }
                  onMouseDown={() => choose(first() + i)}
                >
                  <text truncate fg={choice() === first() + i ? accent() : fg()}>
                    <span style={{ fg: tone(n()) }}>
                      {(choice() === first() + i ? "▸ " : "  ") +
                        ref(n()) +
                        (n().followup && refs().has(n().followup!) ? " ↳ " + refs().get(n().followup!) : "") +
                        " " +
                        (outdated(n()) && n().status === "pending" ? "Needs recheck" : refStatus(n()))}
                    </span>
                    {"  " + scopes[n().scope] + "  " + location(n()) + "   " + label(n().body)}
                  </text>
                </box>
              )}
            </Index>
            <Show when={selected()}>
              {(n) => (
                <box minHeight={1} maxHeight={4} marginTop={1} overflow="hidden">
                  <text fg={muted()} truncate>
                    {n().quote
                      ? label(n().quote!.body)
                      : n().anchor
                        ? label(n().anchor!.excerpt.join("  "))
                        : "File comment"}
                  </text>
                  <text fg={fg()} truncate>
                    {label(n().body)}
                  </text>
                  <Show when={n().reply}>
                    {(reply) => (
                      <text fg={tone(n())} truncate>
                        {"Agent  " + label(reply().text)}
                      </text>
                    )}
                  </Show>
                </box>
              )}
            </Show>
            <Show when={warning()}>
              <text fg={theme().diff.text.removed}>
                {warning() + " · Send again to continue without a snapshot"}
              </text>
            </Show>
            <text fg={muted()} truncate>
              {list().length
                ? "Enter Visit · t Thread · c Reply · z Resolve · P Preview · ? Help"
                : "Esc Back · ? Help"}
            </text>
            <Show when={saved().length && !book().attempt && !busy()}>
              <text fg={accent2()} onMouseDown={() => submit()}>
                <b>{session ? "Ctrl+Enter Send to agent" : "Ctrl+Enter Send to new session"}</b>
                {"   or :submit"}
              </text>
            </Show>
            <Show when={command()}>
              <text fg={accent()}>{command() + "▏"}</text>
            </Show>
          </Show>
          <Show when={open() === "request" || open() === "thread" || open() === "tests"}>
            <text fg={accent()}>
              <b>
                {open() === "tests"
                  ? "Tests · latest handoff"
                  : open() === "thread"
                    ? "Review thread " + ref(origin(selected()))
                    : "Outgoing review · " + target()}
              </b>
            </text>
            <scrollbox
              ref={(el) => {
                scroller = el
              }}
              height={Math.max(1, p.height() - 8)}
              scrollX={false}
            >
              <Show
                when={open() === "tests"}
                fallback={
                  <text fg={fg()} wrapMode="char">
                    {open() === "thread" ? transcript(selected()) : clean(text())}
                  </text>
                }
              >
                <Show when={book().run?.failures?.length}>
                  <text fg={theme().text.feedback.warning.base} wrapMode="char">
                    {"Test failures in tool output · includes earlier attempts\n" +
                      book().run!.failures!.join("\n") +
                      "\n"}
                  </text>
                </Show>
                <text fg={fg()}>
                  <b>Agent report</b>
                </text>
                <Index
                  each={book().run?.tests ?? []}
                  fallback={<text fg={muted()}>No test report · check the original chat</text>}
                >
                  {(t) => (
                    <text fg={fg()} wrapMode="word">
                      <span
                        style={{
                          fg:
                            t().status === "FAIL"
                              ? theme().diff.text.removed
                              : t().status === "PASS"
                                ? accent()
                                : theme().text.feedback.warning.base,
                        }}
                      >
                        {t().status + "  "}
                      </span>
                      {t().detail.replace(/ \| (?=[^|]*$)/, "\n  ")}
                    </text>
                  )}
                </Index>
              </Show>
            </scrollbox>
            <text fg={muted()}>j/k Scroll Esc Back</text>
          </Show>
          <Show when={busy() || error() || stale()}>
            <text fg={error() ? theme().diff.text.removed : accent2()}>
              {error() || busy() || "Workspace updated · will recheck"}
            </text>
          </Show>
        </box>
      </Show>
    )
  }
  return {
    open: () => open() || actions.mode() || publishing.mode(),
    book,
    toggleThread: () => collapse((v) => !v),
    updateQuote: (q: Discussion, n: Note) => quote(q, undefined, false, n),
    replaceCommit: (q: Discussion, d: import("./feedback.js").ReplyDraft, sha: string) =>
      void task("Updating draft…", async () => {
        await save((b) => {
          const old = b.replies?.find((item) => item.id === q.id)
          if (
            !old ||
            old.body !== d.body ||
            old.source !== d.source ||
            b.delivery ||
            old.commits?.join() !== d.commits?.join()
          )
            throw Error("Draft changed")
          old.commits = [sha]
          old.edited = true
        })
        actions.open(q)
      }),
    actions,
    publishing,
    busy,
    restore,
    prepare,
    defer,
    thaw,
    comment,
    quote,
    quick: (q: Discussion) => quote(q, undefined, true),
    thread,
    inline: createMemo(() => {
      const items = notes().get(p.change()?.file ?? "") ?? []
      return items.flatMap((n): Note[] => {
        if (!n.sent) return outdated(n) ? [] : [n]
        if (p.state()?.scope !== "since") return [n]
        // Only the submitted version can be shown on the old side of a checkpoint.
        if (p.full() || !n.anchor || originalRow(n, book().run, p.lines()) < 0) return []
        return [{ ...n, anchor: { ...n.anchor, side: "old" } }]
      })
    }),
    originalRow: createMemo(() => originalRow(thread(), book().run, p.lines())),
    cycle,
    Thread,
    warningText,
    reply: () => thread() && replyTo(thread()!),
    resolve: () => thread() && alter(thread()!, "z"),
    mark,
    notes,
    marks,
    prior: (s: Comparison, file: string) => book().marks[markID(markSource(s), file)]?.baseline,
    all,
    counter,
    summary,
    key,
    paste,
    Overlay,
  }
}
