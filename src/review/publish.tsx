import { createMemo, createSignal, For, Index, Show } from "solid-js"
import type { KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core"
import { keyName, pageStep, character, editText } from "../common/controls.js"
import { clean, label, clamp } from "../common/files.js"
import { copy, type Props } from "../common/host.js"
import type { Comparison, Change } from "../git/comparison.js"
import { decisions, type Decision } from "../github/reviews.js"
import {
  anchor,
  protectedFile,
  type Book,
  type GitHubDraft,
  type PublicComment,
  type SourceLine,
} from "./feedback.js"
import {
  blankDraft,
  missingSummary,
  staleDraft,
  prepareReview,
  publishReview,
  draftLocation,
  validateAnchors,
  type PreviewReview,
} from "./publication.js"

export type Input = Props & {
  height: () => number
  state: () => Comparison | undefined
  change: () => Change | undefined
  reading: () => boolean
  visual: () => number | undefined
  cursor: () => number
  lines: () => SourceLine[]
  notice: (s: string) => void
  jumpToComment: (item: { path: string; line?: number; side?: "new" | "old" }) => void
  reload: () => void
}
export type Controls = {
  book: () => Book
  save: (change: (b: Book) => void) => Promise<void>
  task: (title: string, action: () => Promise<void>) => Promise<void>
  busy: () => string
  report: (error: string) => void
  error: () => string
  viewed: () => string
  close: () => void
  signal: AbortSignal
}
type Mode = "list" | "edit" | "preview" | "remove" | "success"
const actions: { key: string; decision: Decision }[] = [
  { key: "c", decision: "COMMENT" },
  { key: "a", decision: "APPROVE" },
  { key: "r", decision: "REQUEST_CHANGES" },
]

export function githubComposer(p: Input, ctrl: Controls) {
  const { book, save, task, busy, report, error, signal } = ctrl
  const theme = () => p.ctx.theme,
    accent = () => theme().syntax.function,
    muted = () => theme().text.muted,
    green = () => theme().diff.text.added,
    red = () => theme().diff.text.removed,
    warning = () => theme().text.feedback.warning.base
  const [mode, setMode] = createSignal<Mode>()
  const [choice, choose] = createSignal(0)
  let lastDecision: Decision = "COMMENT"
  const [help, showHelp] = createSignal(false)
  const [command, type] = createSignal("")
  const [preview, setPreview] = createSignal<PreviewReview>()
  // An editor launched by a verdict continues to preview only with Ctrl+S.
  const [editing, setEditing] = createSignal<{ item?: PublicComment; next?: Decision; fromList: boolean }>()
  const entry = () => editing()?.item
  const initial = () => entry()?.body ?? draft()?.body ?? ""
  const pull = () => p.state()?.pull
  const draft = () => (pull() ? book().github : undefined)
  const comments = createMemo(() => draft()?.comments ?? [])
  const selected = () => comments()[choice()]
  const stale = () => !!draft() && staleDraft(draft()!, pull()!)
  const count = () => comments().length
  const sending = () => draft()?.sending
  const rows = () => clamp(p.height() - 16, 1, 10)
  const first = () => clamp(choice() - rows() + 1, 0, count() - rows())
  const receipt = () => book().published
  const visible = createMemo(() => {
    const map = new Map<string, PublicComment[]>()
    if (!stale())
      for (const item of comments()) {
        const list = map.get(item.file) ?? []
        list.push(item)
        map.set(item.file, list)
      }
    return map
  })
  function badge() {
    if (sending()) return "Check delivery"
    if (stale()) return "Recheck draft"
    if (count()) return count() + (count() === 1 ? " draft" : " drafts")
    return draft()?.body ? "Summary draft" : ""
  }
  let editor: TextareaRenderable | undefined, scroller: ScrollBoxRenderable | undefined
  let preparing: AbortController | undefined
  const reset = () => {
    report("")
    type("")
    showHelp(false)
  }
  function close() {
    reset()
    setPreview(undefined)
    setMode(undefined)
    ctrl.close()
  }
  function summary() {
    if (!pull() || mode()) return
    if (book().attempt) return p.notice("R · Check private delivery in the original chat first")
    reset()
    lastDecision = "COMMENT"
    choose(0)
    setMode("list")
  }
  function edit(item?: PublicComment, next?: Decision) {
    if (busy() || sending() || help()) return
    reset()
    setEditing({ item, next, fromList: mode() === "list" })
    setMode("edit")
  }
  function comment() {
    const f = p.change()
    if (book().attempt) return p.notice("R · Check private delivery in the original chat first")
    if (!pull() || !f) return p.notice("Choose a changed file")
    if (p.reading() && !p.lines().length) return p.notice("Tab to the tree for a file comment")
    if (sending() || stale()) return summary()
    if (protectedFile(f) || label(f.file) !== f.file) return p.notice("Sensitive or unsupported path")
    try {
      const a = p.reading() ? anchor(p.lines(), p.visual() ?? p.cursor(), p.cursor()) : undefined
      edit({ file: f.file, anchor: a, body: "" })
    } catch (e) {
      p.notice(e instanceof Error ? e.message : "Choose a visible line")
    }
  }
  function leaveEditor() {
    if (editing()?.fromList) {
      setMode("list")
      reset()
    } else close()
    setEditing(undefined)
  }
  async function update(change: (draft: GitHubDraft) => void) {
    await save((b) => {
      const d = (b.github ??= blankDraft(pull()!))
      change(d)
      if (!d.comments.length && !d.body) delete b.github
    })
  }
  async function finish(continueToPreview: boolean) {
    const { item, next, fromList } = editing()!
    const body = clean(editor?.plainText ?? initial()).trim()
    if (!body && (item || next)) return report("Write a comment or Ctrl+X to cancel")
    if (body.length > 6000) return report("Maximum 6,000 characters")
    const index = item ? comments().indexOf(item) : -1
    await task("Saving draft…", async () => {
      await update((d) => {
        if (!item) d.body = body
        else if (index >= 0) d.comments[index].body = body
        else d.comments.push({ ...item, body })
      })
      leaveEditor()
      if (!fromList) p.notice("Draft saved · S Review")
    })
    if (next && continueToPreview && mode() === "list") inspect(next)
  }
  function remove() {
    void task("Removing…", async () => {
      const index = choice()
      await update((d) => d.comments.splice(index, 1))
      choose(clamp(index, 0, count() - 1))
      setMode("list")
    })
  }
  function recheck() {
    if (!stale()) return
    void task("Checking anchors…", async () => {
      await validateAnchors(p.state()!, draft()!, signal)
      await update((d) => {
        d.head = pull()!.head
        d.base = pull()!.base
      })
      lastDecision = "COMMENT"
      report("Rechecked · verify the preview before publishing")
    })
  }
  function inspect(action: Decision) {
    if (busy() || sending() || mode() !== "list" || help()) return
    const d = draft() ?? blankDraft(pull()!)
    if (stale()) return report("Revision changed · u to recheck saved lines")
    if (pull()!.draft && action !== "COMMENT") return report("Draft PR · choose Comment")
    lastDecision = action
    if (missingSummary(d, action)) return edit(undefined, action)
    const job = (preparing = new AbortController())
    void task("Checking account and PR…  Esc Cancel", async () => {
      try {
        const result = await prepareReview(p.state()!, d, action, AbortSignal.any([signal, job.signal]))
        if (job.signal.aborted || signal.aborted) return
        setPreview(result)
        setMode("preview")
      } catch (e) {
        if (!job.signal.aborted) throw e
      } finally {
        preparing = undefined
      }
    })
  }
  function publish() {
    const data = preview()
    if (!data || busy() || mode() !== "preview" || sending() || !p.panel.focused) return
    void task("Submitting to GitHub…", async () => {
      try {
        await publishReview(p.state()!, draft() ?? blankDraft(pull()!), data, save, signal)
        setMode("success")
      } catch (e) {
        setMode("list")
        throw e
      } finally {
        setPreview(undefined)
      }
    })
  }
  function recover(posted: boolean) {
    void task("Updating draft…", async () => {
      await save((b) => {
        if (posted) delete b.github
        else delete b.github!.sending
      })
      lastDecision = "COMMENT"
      reset()
      if (posted) {
        close()
        p.reload()
      }
    })
  }
  function paste(s: string) {
    if (mode() === "edit" && !help() && !busy()) editor?.insertText(clean(s.replace(/\r\n?/g, "\n")))
  }
  function key(e: KeyEvent) {
    const k = keyName(e),
      esc = k === "escape" || k === "ctrl+c"
    if (busy()) {
      if (esc) preparing?.abort()
      return
    }
    if (k === "ctrl+g" || (mode() !== "edit" && k === "?")) return toggleHelp()
    if (help()) {
      if (esc || k === "?") showHelp(false)
      return
    }
    if (mode() === "edit") {
      if (k === "ctrl+x") return leaveEditor()
      if (esc && !(editor?.plainText ?? initial()).trim()) return leaveEditor()
      if (esc || k === "ctrl+s" || k === "ctrl+return" || k === "ctrl+enter") {
        if (!e.repeated) void finish(k === "ctrl+s")
      } else if (k === "return") editor?.insertText("\n")
      else if (k === "ctrl+y") void copy(editor?.plainText ?? "").catch(() => report("Clipboard unavailable"))
      else editText(editor, e)
      return
    }
    if (command()) {
      if (esc) return type("")
      if (k === "backspace") return type((q) => q.slice(0, -1))
      if (k === "return" && !e.repeated) {
        const cmd = command()
        type("")
        if (sending() && (cmd === ":posted" || cmd === ":unsent")) return recover(cmd === ":posted")
        if (mode() === "preview" && cmd === ":publish") return publish()
        return report("Unknown review command")
      }
      if (character(e)) type((v) => (v + character(e)).slice(0, 12))
      return
    }
    if (mode() === "success") {
      if (k === "y")
        return void copy(
          `https://github.com/${pull()!.slug}/pull/${pull()!.number}#pullrequestreview-${receipt()!.id}`,
        ).then(
          () => report("Copied review URL"),
          () => report("Clipboard unavailable"),
        )
      if (esc || k === "return") {
        close()
        p.reload()
      }
      return
    }
    if (mode() === "remove") {
      if (esc || k === "n") setMode("list")
      if (k === "y" && !e.repeated) remove()
      return
    }
    const by = k === "j" || k === "down" ? 1 : k === "k" || k === "up" ? -1 : pageStep(k, rows())
    if (mode() === "preview") {
      if (esc) {
        setMode("list")
        setPreview(undefined)
        return
      }
      if (by) return scroller?.scrollBy(by)
      if (!e.repeated && k === ":") type(":")
      if (!e.repeated && (k === "ctrl+return" || k === "ctrl+enter")) publish()
      return
    }
    if (esc) return close()
    if (by) return choose((i) => clamp(i + by, 0, count() - 1))
    if (e.repeated) return
    if (sending()) {
      if (k === ":") type(":")
      return
    }
    const action = actions.find((a) => a.key === k)
    if (action) return inspect(action.decision)
    if (k === "b") return edit()
    if (k === "u") return recheck()
    if (k === "P" || k === "p") return inspect(lastDecision)
    const n = selected()
    if (!n) return
    if (k === "x") return setMode("remove")
    if (k === "e") return edit(n)
    if (k === "return") {
      if (stale()) return report("Revision changed · u to recheck before visiting")
      close()
      p.jumpToComment({ path: n.file, side: n.anchor?.side, line: n.anchor?.first })
    }
  }
  const tone = (action: Decision) =>
    action === "COMMENT" ? accent() : action === "APPROVE" ? green() : red()
  const target = () => {
    const pr = pull()!
    return pr.slug + " #" + pr.number + " · " + pr.head.slice(0, 9) + " · @" + pr.author
  }
  const scroll = (by: number) => {
    if (!busy() && !help() && mode() === "list") choose((i) => clamp(i + by, 0, count() - 1))
  }
  function toggleHelp() {
    if (!busy()) showHelp((v) => !v)
  }
  function shortcuts() {
    if (mode() === "edit")
      return "Enter New line   Ctrl+S Save   Esc Save for later\nCtrl+X Cancel   Ctrl+Y Copy   Ctrl+G Back"
    if (mode() === "preview")
      return "j/k Scroll   Esc Back\nCtrl+Enter or :publish posts this review to GitHub."
    if (sending()) return "Check the PR first. :posted clears the draft. :unsent keeps it for another try."
    return "c Comment   a Approve   r Request changes\nb Summary   P Repeat preview   Esc Back\nj/k Move   Enter Visit   e Edit   x Remove\nOnly the final preview can post to GitHub."
  }
  const hints = () => {
    if (help()) return "Esc Back"
    if (mode() === "edit") return "Draft · Only you can see this"
    if (mode() === "preview") return "j/k Scroll   Esc Back"
    if (mode() === "list" && !sending() && count())
      return "j/k Move   Enter Visit   e Edit   x Remove   Esc Back"
    return "Esc Back"
  }
  function editorTitle() {
    const { item, next } = editing() ?? {}
    if (item) return draftLocation(item)
    if (next === "REQUEST_CHANGES") return "Request changes · What needs to change?"
    return next ? "Comment on this PR" : "Review summary · Markdown"
  }
  function Overlay() {
    return (
      <Show when={mode() && pull()}>
        <box
          position="absolute"
          left="2%"
          width="96%"
          top={1}
          border
          borderColor={accent()}
          paddingX={1}
          maxHeight={Math.max(6, p.height() - 2)}
          backgroundColor={theme().background.raised.base}
          zIndex={22}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseScroll={(e) => scroll(e.scroll?.direction === "up" ? -1 : 1)}
        >
          <text fg={accent()} wrapMode="word">
            <b>
              {mode() === "preview"
                ? "Publish preview"
                : mode() === "edit"
                  ? "GitHub draft"
                  : "GitHub review"}
            </b>
            {"   " + target()}
          </text>
          <Show when={mode() === "edit"}>
            <text fg={warning()} truncate>
              {editorTitle()}
            </text>
            <Show when={entry()?.anchor}>
              {(a) => (
                <box maxHeight={clamp(p.height() - 13, 1, 6)} overflow="hidden">
                  <Index each={a().excerpt.slice(0, 6)}>
                    {(line, i) => (
                      <text fg={a().side === "new" ? green() : red()} truncate>
                        {a().first + i + "  " + line()}
                      </text>
                    )}
                  </Index>
                </box>
              )}
            </Show>
            <box backgroundColor={theme().background.base} paddingX={1} marginY={1}>
              <textarea
                ref={(el) => {
                  editor = el
                  queueMicrotask(() => {
                    if (mode() === "edit" && editor === el) el.gotoBufferEnd()
                  })
                }}
                initialValue={initial()}
                height={clamp(p.height() - 12, 1, 5)}
                focused={!busy() && !help()}
                textColor={theme().text.base}
                focusedTextColor={theme().text.base}
                placeholder="Write for the PR author…"
              />
            </box>
            <text fg={accent()} wrapMode="word">
              {editing()?.next
                ? "Ctrl+S Save & preview   Esc Save for later   Ctrl+X Cancel"
                : "Ctrl+S / Esc Save draft   Ctrl+X Cancel"}
            </text>
          </Show>
          <Show when={mode() === "list"}>
            <Show when={!pull()!.authenticated}>
              <text fg={warning()} wrapMode="word">
                Drafts are local. Esc then Ctrl+K to sign in.
              </text>
            </Show>
            <Show when={pull()!.draft}>
              <text fg={warning()}>Draft PR · Comment only</text>
            </Show>
            <text fg={muted()} truncate>
              {ctrl.viewed() + "   ·   CI " + pull()!.ci + "   ·   " + pull()!.merge}
            </text>
            <Show when={!draft() && receipt()}>
              {(r) => (
                <text fg={green()} truncate>
                  {`Last posted · ${decisions[r().event]} by @${r().login} · ${r().head.slice(0, 9)}`}
                </text>
              )}
            </Show>
            <Show when={sending()}>
              {(sent) => (
                <text fg={warning()} wrapMode="word">
                  {`Delivery unknown. Check GitHub for ${decisions[sent().event]} by @${sent().login}. Use :posted to clear or :unsent to keep the draft.`}
                </text>
              )}
            </Show>
            <Show when={!sending() && stale()}>
              <text fg={warning()} wrapMode="word">
                Revision changed · review the diff, then u to recheck saved lines
              </text>
            </Show>
            <Show when={!sending() && !stale()}>
              <box flexDirection="row" gap={3} flexWrap="wrap">
                <text fg={muted()}>Preview</text>
                <For each={pull()!.draft ? actions.slice(0, 1) : actions}>
                  {({ key, decision }) => (
                    <text fg={tone(decision)} onMouseDown={() => inspect(decision)}>
                      <b>{key + " " + decisions[decision]}</b>
                    </text>
                  )}
                </For>
              </box>
            </Show>
            <Show when={!sending()}>
              <text fg={draft()?.body ? theme().text.base : muted()} truncate onMouseDown={() => edit()}>
                {draft()?.body ? "b Summary   " + label(draft()!.body) : "b Add a summary"}
              </text>
            </Show>
            <Show when={count()}>
              <text fg={accent()}>
                <b>{count() + " GitHub draft" + (count() === 1 ? "" : "s")}</b>
              </text>
              <Index each={comments().slice(first(), first() + rows())}>
                {(item, i) => {
                  const row = () => first() + i
                  const active = () => choice() === row()
                  return (
                    <box
                      height={1}
                      backgroundColor={
                        active() ? theme().background.raised.max : theme().background.raised.base
                      }
                      onMouseDown={() => {
                        if (!busy() && !help()) choose(row())
                      }}
                    >
                      <text truncate fg={active() ? accent() : theme().text.base}>
                        {(active() ? "▸ " : "  ") + draftLocation(item()) + "   " + label(item().body)}
                      </text>
                    </box>
                  )
                }}
              </Index>
            </Show>
          </Show>
          <Show when={mode() === "remove" && selected()}>
            {(item) => (
              <>
                <text fg={warning()} truncate>
                  {"Remove " + draftLocation(item()) + "?"}
                </text>
                <text fg={muted()}>y Remove draft Esc Keep</text>
              </>
            )}
          </Show>
          <Show when={mode() === "preview" && preview()}>
            {(data) => (
              <>
                <text fg={tone(data().payload.event)} wrapMode="word">
                  <b>{decisions[data().payload.event] + " as @" + data().login}</b>
                  {" · Visible on GitHub · CI " + pull()!.ci}
                </text>
                <text fg={muted()} truncate>
                  {ctrl.viewed() + " · Private notes excluded"}
                </text>
                <scrollbox
                  ref={(el) => {
                    scroller = el
                  }}
                  height={Math.max(1, p.height() - 11)}
                  scrollX={false}
                >
                  <text fg={theme().text.base} wrapMode="char">
                    {data().payload.body || "(No summary)"}
                  </text>
                  <For each={data().payload.comments}>
                    {(line) => (
                      <box marginTop={1}>
                        <text fg={accent()} wrapMode="char">
                          {line.path +
                            " · " +
                            (line.side === "LEFT" ? "old " : "new ") +
                            (line.start_line ? line.start_line + "–" : "") +
                            line.line}
                        </text>
                        <text fg={theme().text.base} wrapMode="char">
                          {line.body}
                        </text>
                      </box>
                    )}
                  </For>
                </scrollbox>
                <text fg={warning()} wrapMode="word">
                  <b>Ctrl+Enter or :publish</b>
                  {" Post to GitHub   Esc Back"}
                </text>
              </>
            )}
          </Show>
          <Show when={mode() === "success"}>
            <text fg={green()}>
              <b>Review published</b>
              {" · " + decisions[receipt()!.event] + " by @" + receipt()!.login}
            </text>
            <text fg={muted()}>{"y Copy link   Enter Return to PR"}</text>
          </Show>
          <Show when={command()}>
            <text fg={accent()}>{command() + "▏"}</text>
          </Show>
          <Show when={busy() || error()}>
            <text fg={warning()} wrapMode="word">
              {busy() || error()}
            </text>
          </Show>
          <Show when={help()}>
            <box
              position="absolute"
              left={0}
              top={0}
              width="100%"
              paddingX={1}
              backgroundColor={theme().background.base}
              zIndex={30}
            >
              <text fg={accent()}>
                <b>GitHub review shortcuts</b>
              </text>
              <text fg={theme().text.base} wrapMode="word">
                {shortcuts()}
              </text>
            </box>
          </Show>
        </box>
      </Show>
    )
  }
  return { summary, comment, key, paste, mode, Overlay, visible, badge, draft, hints, toggleHelp }
}
