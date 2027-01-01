import type { MouseEvent, LineNumberRenderable, ScrollBoxRenderable, SyntaxStyle } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, Index, onCleanup, Show, untrack } from "solid-js"
import { pageStep } from "../common/controls.js"
import { clamp, label, language } from "../common/files.js"
import { copy, type Props } from "../common/host.js"
import { sourceLines } from "./feedback.js"
import { DocumentDiff } from "./document.js"
import { markdownRuns } from "./markdown.js"
import { Markdown, renderable } from "../common/markdown.js"
import {
  detail,
  type Change,
  type Comparison,
  type Discussion,
  type Preview,
  type Pull,
} from "../git/comparison.js"
import { commitFiles, pullCommits } from "../github/pulls.js"
import { patchHunks, timestamp, type Page } from "./tree.js"

type Commit = Awaited<ReturnType<typeof pullCommits>>[number]

export function pullPages(p: {
  ctx: Props["ctx"]
  syntax: () => SyntaxStyle
  pull: () => Pull | undefined
  state: () => Comparison | undefined
  page: () => Page | undefined
  reading: () => boolean
  focus: (value: boolean) => void
  blocked: () => boolean
  context: (q: Discussion | undefined, sha: string | undefined, at?: MouseEvent) => void
  quote: (entry: Discussion) => void
  actions: (q: Discussion) => void
  quick: (q: Discussion) => void
  badge: (q: Discussion) => string
  jump: (entry: Discussion) => void
  notice: (text: string) => void
  rows: () => number
  savedPlace: (s: Comparison) => { offset: number; raw?: boolean } | undefined
}) {
  const theme = () => p.ctx.theme
  const accent = () => theme().syntax.function
  const muted = () => theme().text.muted
  const active = () => theme().background.raised.max
  const description = () => p.page() === "Description.md"
  const discussion = () => p.page() === "Discussion"
  const history = () => p.page() === "Commits"
  const body = createMemo(() => p.pull()?.description ?? "")
  const lines = createMemo(() => body().split("\n"))
  const conversation = createMemo(() => p.pull()?.discussion)
  const comments = createMemo(() => {
    const groups = new Map<string, Discussion[]>()
    for (const q of conversation() ?? []) {
      if (q.id === "description") continue
      const id = q.thread ?? q.id
      const messages = groups.get(id) ?? []
      if (id === q.id) messages.unshift(q)
      else messages.push(q)
      groups.set(id, messages)
    }
    return [...groups.values()].flat()
  })
  const [commits, setCommits] = createSignal<Commit[]>()
  const [historyError, failHistory] = createSignal("")
  const [error, report] = createSignal("")
  const [selected, choose] = createSignal(0)
  const [commit, open] = createSignal<Commit>()
  const [files, setFiles] = createSignal<Change[]>()
  const [index, pick] = createSignal(0)
  const file = () => files()?.[index()]
  const [preview, show] = createSignal<Preview>()
  const [rawCommit, setRawCommit] = createSignal(false)
  const commitMarkdown = createMemo(() => {
    const text = preview()?.text
    if (!text || language(file()?.file ?? "") !== "markdown" || text.length > 128 * 1024) return []
    const lines = sourceLines(text)
    return renderable(text, lines.length) ? markdownRuns(lines, []) : []
  })
  const [raw, source] = createSignal(false)
  const rendered = () => !raw() && renderable(body(), lines().length)
  const [anchor, mark] = createSignal<number>()
  const [line, move] = createSignal(0)
  let scroll: ScrollBoxRenderable | undefined
  let code: LineNumberRenderable | undefined
  let top = 0
  const box = () => (scroll && !scroll.isDestroyed ? scroll : undefined)
  function location() {
    if (!description()) return { offset: position() }
    return rendered() ? { offset: box()?.scrollTop ?? top } : { offset: line(), raw: true }
  }
  const count = () => (discussion() ? comments().length : (commits()?.length ?? 0))
  const position = () => clamp(selected(), 0, count() - 1)
  const item = () => comments()[position()]
  const limit = () => Math.max(1, Math.min(7, Math.floor(p.rows() / 3)))
  const start = () => clamp(position() - limit() + 2, 0, count() - limit())
  const visible = createMemo(() =>
    (discussion() ? comments() : (commits() ?? [])).slice(start(), start() + limit()),
  )
  const selectedCommit = () => commits()?.[position()]
  function back() {
    open(undefined)
    setFiles(undefined)
    pick(0)
    show(undefined)
    report("")
  }
  createEffect(() => {
    const s = p.state()
    setCommits(undefined)
    back()
    const place = s?.pull && untrack(() => (description() ? p.savedPlace(s) : undefined))
    source(!!place?.raw)
    move(place?.raw ? clamp(place.offset, 0, untrack(lines).length - 1) : 0)
    top = place?.raw ? 0 : (place?.offset ?? 0)
    failHistory("")
    const pr = s?.pull
    if (!pr) return
    if (pr.commitCount === 0) return void setCommits([])
    // The PR is already visible. Fetch only the list, never individual patches.
    // Keep failures off the discussion and description pages.
    const job = new AbortController()
    onCleanup(() => job.abort())
    void pullCommits(pr, job.signal).then(
      (rows) => {
        if (!job.signal.aborted) setCommits(rows)
      },
      (error) => {
        if (!job.signal.aborted) failHistory(error.message || "Commits unavailable · r Retry")
      },
    )
  })
  createEffect(() => {
    const page = p.page(),
      s = p.state()
    choose(page && page !== "Description.md" && s ? untrack(() => p.savedPlace(s)?.offset ?? 0) : 0)
    mark(undefined)
    back()
  })
  createEffect(() => {
    const c = commit(),
      pr = p.state()?.pull
    if (!c || !pr) return
    const job = new AbortController()
    onCleanup(() => job.abort())
    void commitFiles(pr, c.sha, job.signal).then(
      (rows) => {
        if (!job.signal.aborted) setFiles(rows)
      },
      (e) => {
        if (!job.signal.aborted) report(e.message)
      },
    )
  })
  createEffect(() => {
    const s = p.state(),
      f = file()
    show(undefined)
    setRawCommit(false)
    if (!s?.pull || !f) return
    const job = new AbortController()
    onCleanup(() => job.abort())
    void detail(s, f, false, job.signal).then(
      (view) => {
        if (!job.signal.aborted) show(view)
      },
      (e) => {
        if (!job.signal.aborted) report(e.message)
      },
    )
  })
  createEffect(() => {
    position()
    preview()
    if (!description()) box()?.scrollTo(0)
  })
  function watch(el: ScrollBoxRenderable) {
    scroll = el
    if (description() && rendered() && top)
      p.ctx.renderer.once("frame", () => {
        if (el === box()) el.scrollTo(top)
      })
  }
  function toggle() {
    if (rendered()) top = box()?.scrollTop ?? 0
    if (!renderable(body(), lines().length)) return p.notice("Large description · source only")
    mark(undefined)
    source(!raw())
  }
  // Source lines stay separate from rendered rows and never become PR anchors.
  createEffect(() => {
    if (!description() || rendered()) return
    const pos = line(),
      a = anchor() ?? pos
    const bg = active()
    let cancel = false
    const painted: number[] = []
    let target: LineNumberRenderable | undefined
    p.ctx.renderer.once("frame", () => {
      if (cancel || !code || code.isDestroyed) return
      target = code
      for (let i = Math.min(pos, a); i <= Math.max(pos, a); i++) {
        target.setLineColor(i, { content: bg, gutter: i === pos ? accent() : bg })
        painted.push(i)
      }
      const el = box()
      if (el) {
        const y = target.y - el.y + pos
        if (y < 0 || y >= el.height) el.scrollBy(y < 0 ? y : y - el.height + 1)
      }
    })
    onCleanup(() => {
      cancel = true
      if (target && !target.isDestroyed) for (const i of painted) target.clearLineColor(i)
    })
  })
  async function yank() {
    const a = anchor() ?? line(),
      b = line()
    const text = rendered()
      ? body()
      : lines()
          .slice(Math.min(a, b), Math.max(a, b) + 1)
          .join("\n") + (Math.max(a, b) < lines().length - 1 ? "\n" : "")
    mark(undefined)
    try {
      await copy(text)
      p.notice("Copied to clipboard")
    } catch {
      p.notice(
        p.ctx.renderer.copyToClipboardOSC52(text) ? "Sent to terminal clipboard" : "Clipboard unavailable",
      )
    }
  }
  function enter() {
    if (!p.reading()) return p.focus(true)
    if (discussion() && item()?.path) return p.jump(item())
    if (history() && selectedCommit() && !commit()) return open(selectedCommit())
    if (commit()) return back()
    p.focus(false)
  }
  function key(k: string, prefix: string) {
    if (!p.page()) return false
    const cancel = k === "escape" || k === "ctrl+c"
    if (cancel && anchor() !== undefined) {
      mark(undefined)
      return true
    }
    if (commit() && (cancel || k === "backspace")) {
      back()
      return true
    }
    if (cancel && p.reading()) {
      p.focus(false)
      return true
    }
    if (k === "return" || k === "right" || k === "l") {
      enter()
      return true
    }
    if (k === "left" || k === "h") {
      if (commit()) back()
      else p.focus(false)
      return true
    }
    if (description() && k === "m") {
      toggle()
      return true
    }
    if (commit() && k === "M" && commitMarkdown().length) {
      setRawCommit(!rawCommit())
      return true
    }
    if (commit() && k === "S") {
      p.notice("Read-only commit · Esc to return to the PR")
      return true
    }
    if (discussion() && item() && (k === "a" || k === " " || k === "space")) {
      if (k === "a") p.actions(item())
      else p.quick(item())
      return true
    }
    if (k === "c" || k === "C") {
      const q = description()
        ? p.pull()?.discussion.find((q) => q.id === "description")
        : discussion()
          ? item()
          : undefined
      if (q) p.quote(q)
      else
        p.notice(
          p.pull()?.loadingDiscussion && !commit()
            ? "Loading discussion…"
            : "Choose a changed file to comment",
        )
      return true
    }
    if (description() && k === "V") {
      p.focus(true)
      if (rendered()) toggle()
      mark(anchor() === undefined ? line() : undefined)
      return true
    }
    if (description() && k === "y" && (prefix === "y" || anchor() !== undefined)) {
      void yank()
      return true
    }
    if (commit() && p.reading() && (k === "n" || k === "p")) {
      pick(clamp(index() + (k === "n" ? 1 : -1), 0, (files()?.length ?? 0) - 1))
      return true
    }
    if (!p.reading()) return false
    const by = k === "down" || k === "j" ? 1 : k === "up" || k === "k" ? -1 : pageStep(k, p.rows())
    const end = k === "G",
      home = prefix === "g" && k === "g"
    if (!by && !home && !end) return false
    if (description() && !rendered())
      move(clamp(home ? 0 : end ? lines().length - 1 : line() + by, 0, lines().length - 1))
    else if (description() || commit() || Math.abs(by) > 1) {
      const el = box()
      if (el) {
        if (by) el.scrollBy(by)
        else el.scrollTo(end ? el.scrollHeight : 0)
      }
    } else choose(clamp(home ? 0 : end ? count() - 1 : position() + by, 0, count() - 1))
    return true
  }

  function heading() {
    if (description()) return rendered() ? "Markdown" : "Source · " + (line() + 1) + "/" + lines().length
    if (commit())
      return (
        commit()!.sha.slice(0, 8) +
        "  " +
        (file() ? index() + 1 + "/" + files()!.length + "  " + label(file()!.file) : "")
      )
    return count() ? position() + 1 + "/" + count() : ""
  }
  function hints() {
    if (commit())
      return (
        (commitMarkdown().length ? (rawCommit() ? "M Render  " : "M Source diff  ") : "") +
        "n/p File  j/k Scroll  Esc Commits  Tab Ask"
      )
    if (description())
      return (
        (p.reading() ? "Esc Tree  Tab Ask  " : "Enter Read  ") +
        (rendered() ? "m Source  yy Copy all" : "m Render  V Select  y Copy") +
        "  C Quote  n First diff"
      )
    if (!p.reading()) return "Enter Browse  n First diff  t Discussion"
    return (
      "j/k Choose  Esc Tree  Tab Ask  " +
      (discussion() ? "a Actions  Space Agent  R Review  C Quote  Enter Jump" : "Enter Diff") +
      "  Ctrl+D/U Scroll"
    )
  }
  const Description = () => (
    <Show when={body()} fallback={<text fg={muted()}>No description provided.</text>}>
      <Show
        when={rendered()}
        fallback={
          <scrollbox ref={watch} width="100%" height="100%" scrollX={true}>
            <line_number
              ref={(el: LineNumberRenderable) => {
                code = el
              }}
              fg={muted()}
              paddingRight={2}
              onMouseDown={(e: MouseEvent) => {
                if (!p.blocked() && code) move(clamp(e.y - code.y, 0, lines().length - 1))
              }}
            >
              <code
                content={body()}
                filetype="markdown"
                fg={theme().text.base}
                syntaxStyle={p.syntax()}
                conceal={false}
                wrapMode="none"
              />
            </line_number>
          </scrollbox>
        }
      >
        <scrollbox
          ref={watch}
          width="100%"
          height="100%"
          scrollX={false}
          contentOptions={{ paddingX: 2, paddingY: 1 }}
        >
          <Markdown ctx={p.ctx} text={body()} syntax={p.syntax()} />
        </scrollbox>
      </Show>
    </Show>
  )
  const History = () => (
    <scrollbox ref={watch} width="100%" height="100%" scrollX={false}>
      <Show when={!preview()?.text}>
        <text fg={muted()}>
          {error() ||
            preview()?.message ||
            (files()?.length === 0 ? "No files changed" : "Loading commit diff…")}
        </text>
      </Show>
      <Show
        when={rawCommit() || !commitMarkdown().length}
        fallback={<DocumentDiff ctx={p.ctx} syntax={p.syntax()} runs={commitMarkdown()} />}
      >
        <For each={patchHunks(preview()?.text ?? "")}>
          {(h) => (
            <>
              <text fg={muted()}>{h.header}</text>
              <diff
                diff={h.patch}
                width="100%"
                flexShrink={0}
                view="unified"
                filetype={language(file()?.file ?? "")}
                syntaxStyle={p.syntax()}
                wrapMode="char"
                showLineNumbers={true}
                fg={theme().text.base}
                addedBg={theme().diff.background.added}
                removedBg={theme().diff.background.removed}
                contextBg={theme().diff.background.context}
              />
            </>
          )}
        </For>
      </Show>
    </scrollbox>
  )
  const List = () => (
    <Show
      when={count()}
      fallback={
        <text fg={muted()}>
          {error() ||
            (discussion()
              ? p.pull()?.loadingDiscussion
                ? "Loading discussion…"
                : p.pull()?.incomplete.length
                  ? "Discussion unavailable · r Retry"
                  : "No discussion yet"
              : historyError() || (commits() ? "No commits" : "Loading commits…"))}
        </text>
      }
    >
      <Show when={history() && count() < (p.pull()?.commitCount ?? 0)}>
        <text fg={muted()}>
          Partial history · {count()} of {p.pull()?.commitCount}
        </text>
      </Show>
      <Index each={visible()}>
        {(entry, i) => (
          <text
            truncate
            height={1}
            flexShrink={0}
            fg={i + start() === position() ? accent() : theme().text.base}
            bg={i + start() === position() ? active() : theme().background.base}
            onMouseDown={(e) => {
              if (!p.blocked()) {
                if (e.button === 2)
                  return p.context(
                    discussion() ? comments()[start() + i] : undefined,
                    history() ? commits()?.[start() + i]?.sha : undefined,
                    e,
                  )
                if (e.button !== 0) return
                choose(start() + i)
                p.focus(true)
              }
            }}
          >
            {(i + start() === position() ? "▸ " : "  ") + summary(entry())}
          </text>
        )}
      </Index>
      <box height={1} />
      <scrollbox ref={watch} flexGrow={1} minHeight={0} scrollX={false} contentOptions={{ paddingX: 1 }}>
        <text fg={accent()}>
          {discussion()
            ? detailTitle(item())
            : "@" + selectedCommit()?.by + "  " + timestamp(selectedCommit()?.time)}
        </text>
        <text fg={theme().text.base}>{discussion() ? item()?.body : selectedCommit()?.message}</text>
      </scrollbox>
    </Show>
  )
  function detailTitle(q?: Discussion) {
    return q
      ? "@" +
          q.author +
          "  " +
          timestamp(q.time) +
          "  " +
          q.state +
          (q.path ? "  " + label(q.path) + (q.line ? ":" + q.line : "") : "")
      : ""
  }
  function summary(entry: Discussion | Commit) {
    return "sha" in entry
      ? entry.sha.slice(0, 8) + "  " + label(entry.message.split("\n")[0])
      : (entry.thread && entry.thread !== entry.id ? "↳ " : "") +
          p.badge(entry) +
          entry.state +
          "  @" +
          entry.author +
          "  " +
          label(entry.body.slice(0, 140))
  }
  const Pane = () => (
    <Show
      when={description()}
      fallback={
        <Show when={commit()} fallback={<List />}>
          <History />
        </Show>
      }
    >
      <Description />
    </Show>
  )
  return {
    Pane,
    hints,
    heading,
    key,
    comments,
    commits,
    location,
    item,
    selectedCommit,
    selecting: () => anchor() !== undefined,
    leaveCommit: () => {
      if (commit()) back()
    },
  }
}
