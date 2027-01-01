import type { KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core"
import { createMemo, createSignal, Show } from "solid-js"
import { character, editText, keyName, pageStep } from "../common/controls.js"
import { clamp, clean, label } from "../common/files.js"
import type { Discussion } from "../git/comparison.js"
import { conversationClient, reactions, type Action } from "../github/reviews.js"
import { replySource, type ReplyDraft } from "./feedback.js"
import { publishAction, settleAction, type ActionPreview } from "./publication.js"
import type { Controls, Input } from "./publish.js"

type Mode = "actions" | "edit" | "react" | "preview" | "remove"
export function conversations(p: Input, c: Controls & { warningText: () => string }) {
  const { book, busy, save, task, error, report, signal } = c
  const [mode, setMode] = createSignal<Mode>()
  const [target, select] = createSignal<Discussion>()
  const [help, toggle] = createSignal(false)
  const [command, type] = createSignal("")
  const [preview, show] = createSignal<ActionPreview>()
  const pull = () => p.state()!.pull!
  const theme = () => p.ctx.theme
  const accent = () => theme().syntax.function
  const muted = () => theme().text.muted
  const warning = () => theme().text.feedback.warning.base
  let input: TextareaRenderable | undefined,
    scroll: ScrollBoxRenderable | undefined,
    preparing: AbortController | undefined
  const drafts = createMemo(() => new Map(book().replies?.map((r) => [r.id, r])))
  const selected = createMemo(
    () =>
      new Set(
        book()
          .notes.filter((n) => n.quote && n.status === "pending")
          .map((n) => n.quote?.id),
      ),
  )
  const badge = (q: Discussion) =>
    (selected().has(q.id) ? "✓ Agent  " : "") + (drafts().has(q.id) ? "◆ Reply  " : "")
  const draft = () => drafts().get(target()!.id)
  const delivery = () => book().delivery
  const state = () => target()?.state
  const resolution = () =>
    state() === "Resolved" ? "Reopen" : state() === "Unresolved" ? "Resolve" : undefined
  const react = () => target()?.path || state() === "Comment"
  const toggleHelp = () => toggle((v) => !v)
  function go(next?: Mode) {
    report("")
    type("")
    toggle(false)
    show(undefined)
    setMode(next)
    if (scroll && !scroll.isDestroyed) scroll.scrollTo(0)
    if (!next) c.close()
  }
  function open(q: Discussion) {
    if (book().attempt) return p.notice("R · Check private delivery first")
    select(q)
    go("actions")
  }
  function reply(d: ReplyDraft): Action {
    const q = target()!
    if (d.source !== replySource(q))
      throw Error("Comment edited · discard this draft with x and write a new reply")
    const body =
      (q.path ? "" : "@" + q.author + " ") +
      d.body +
      (d.commits?.length ? "\n\nFixed in " + d.commits.join(", ") + "." : "")
    return { kind: "Reply", body, commits: d.commits }
  }
  async function inspect(action?: Action) {
    const job = (preparing = new AbortController())
    try {
      const a = action ?? reply(draft()!)
      const { login, target: key } = await conversationClient(
        p.state()!,
        target()!,
        a,
        AbortSignal.any([signal, job.signal]),
      )
      if (!job.signal.aborted && !signal.aborted) {
        go("preview")
        show({ login, target: key, action: a })
      }
    } catch (e) {
      if (!job.signal.aborted) throw e
    } finally {
      preparing = undefined
    }
  }
  function check(a?: Action) {
    void task("Checking GitHub…  Esc Cancel", () => inspect(a))
  }
  function store(remove: boolean, continueToPreview = false) {
    const q = target()!
    const body = remove ? "" : clean(input?.plainText ?? "").trim()
    if (!remove && (!body || body.length > 6000))
      return report("Write 1–6,000 characters or Ctrl+X to cancel")
    void task("Saving…", async () => {
      const old = draft()
      await save((b) => {
        b.replies = (b.replies ?? []).filter((r) => r.id !== q.id)
        if (!remove)
          b.replies.push({
            id: q.id,
            source: old?.source ?? replySource(q),
            body,
            commits: old?.commits,
            edited: true,
          })
      })
      go("actions")
      if (continueToPreview) await inspect()
    })
  }
  function confirm() {
    const data = preview()
    if (!data || !p.panel.focused || busy() || delivery()) return
    void task("Sending to GitHub…", async () => {
      try {
        await publishAction(p.state()!, target()!, data, save, signal)
      } catch (e) {
        go("actions")
        throw e
      }
      go()
      p.notice("GitHub updated · " + data.action.kind)
      p.reload()
    })
  }
  function paste(text: string) {
    if (!busy() && !help() && mode() === "edit") input?.insertText(clean(text.replace(/\r\n?/g, "\n")))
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
      if (esc) toggle(false)
      return
    }
    if (mode() === "edit") {
      if (k === "ctrl+x" || (esc && !input?.plainText.trim())) return go("actions")
      if (esc || k === "ctrl+s") {
        if (!e.repeated) store(false, k === "ctrl+s")
        return
      }
      if (k === "return") return input?.insertText("\n")
      return editText(input, e)
    }
    if (command()) {
      if (esc) return type("")
      if (k === "backspace") return type((v) => v.slice(0, -1))
      if (k === "return" && !e.repeated) {
        const cmd = command()
        type("")
        if (delivery() && (cmd === ":posted" || cmd === ":unsent"))
          return void task("Updating…", async () => {
            await save((b) => settleAction(b, cmd === ":posted"))
            go()
            p.reload()
          })
        if (cmd === ":publish" && mode() === "preview") return confirm()
        return report("Unknown command")
      }
      if (character(e)) type((v) => (v + character(e)).slice(0, 12))
      return
    }
    if (esc) return go(mode() === "actions" ? undefined : "actions")
    const by = k === "j" || k === "down" ? 1 : k === "k" || k === "up" ? -1 : pageStep(k, p.height() - 10)
    if (by) return scroll?.scrollBy(by)
    if (e.repeated) return
    if ((delivery() || preview()) && k === ":") return type(":")
    if (delivery()) return
    if (mode() === "preview") {
      if (k === "ctrl+return" || k === "ctrl+enter") confirm()
      return
    }
    if (mode() === "remove") return k === "y" ? store(true) : go("actions")
    if (mode() === "react") {
      const content = reactions[Number(k) - 1]
      if (content) check({ kind: "React", content })
      return
    }
    if (k === "r" || k === "return") return go("edit")
    if (k === "x" && draft()) return go("remove")
    if (k === "p" && draft()) return check()
    if (k === "z" && resolution()) return check({ kind: resolution()! })
    if (k === "+" && react()) return go("react")
  }
  function hints() {
    if (busy()) return busy()
    if (help()) return "Esc Back"
    if (delivery()) return ":posted Clear  :unsent Keep draft  Esc Back"
    if (mode() === "edit") return "Ctrl+S Preview  Esc Save draft  Ctrl+X Cancel"
    if (mode() === "preview") return "Ctrl+Enter or :publish to confirm  Esc Back"
    if (mode() === "react") return reactions.map((v, i) => i + 1 + " " + v).join("  ")
    if (mode() === "remove") return "Discard this reply draft?  y Discard  Esc Keep"
    return [
      draft() ? "p Preview  r Edit  x Discard" : "r Reply",
      resolution() ? "z " + resolution() : "",
      react() ? "+ React" : "",
      "Esc Back",
    ]
      .filter(Boolean)
      .join("  ")
  }
  function content() {
    const action = preview()?.action
    if (action)
      return action.kind === "Reply"
        ? action.body
        : action.kind === "React"
          ? "Add reaction  " + action.content
          : action.kind + " this GitHub thread"
    const d = mode() === "edit" ? undefined : draft()
    return (
      target()!.body +
      (d
        ? "\n\n" +
          (d.commits ? "Agent proposal" : "Saved reply") +
          " · private draft\n" +
          d.body +
          (d.commits ? "\nFixed in " + d.commits.join(", ") : "")
        : "")
    )
  }
  const rows = createMemo(() => {
    if (!mode()) return 1
    const width = Math.max(1, Math.floor(p.panel.width * 0.96) - 6)
    const lines = content()
      .split("\n")
      .reduce((count, line) => count + Math.max(1, Math.ceil(line.length / width)), 0)
    return clamp(lines, 1, Math.max(1, p.height() - (mode() === "edit" ? 17 : 13) - (help() ? 4 : 0)))
  })
  const Overlay = () => (
    <Show when={mode() && target()}>
      {(q) => (
        <box
          position="absolute"
          top={1}
          left="2%"
          width="96%"
          paddingX={1}
          border
          borderColor={accent()}
          backgroundColor={theme().background.raised.base}
          zIndex={23}
          maxHeight={p.height() - 2}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <text fg={accent()} wrapMode="word">
            <b>{preview() ? "GitHub preview" : mode() === "edit" ? "Reply draft" : "GitHub conversation"}</b>
            {"   " + pull().slug + " #" + pull().number + " · " + pull().head.slice(0, 8)}
          </text>
          <text fg={muted()} wrapMode="word">
            {(q().path ? "Thread · " + label(q().path!) + (q().line ? ":" + q().line : "") : "PR comment") +
              " · @" +
              q().author +
              " · " +
              q().state}
          </text>
          <Show when={preview()}>
            {(data) => (
              <text fg={warning()} wrapMode="word">
                <b>{data().action.kind + " as @" + data().login + " · Visible on GitHub"}</b>
              </text>
            )}
          </Show>
          <Show when={preview()}>
            <text fg={muted()} truncate>
              {label(q().body)}
            </text>
          </Show>
          <scrollbox
            ref={(el) => {
              scroll = el
            }}
            scrollX={false}
            height={rows()}
            minHeight={1}
            marginY={1}
          >
            <text fg={theme().text.base} wrapMode="char">
              <Show when={!preview() && mode() !== "edit" && draft()} fallback={content()}>
                {(d) => (
                  <>
                    {q().body + "\n\n"}
                    <span style={{ fg: accent() }}>
                      {(d().commits ? "Agent proposal" : "Saved reply") + " · private draft"}
                    </span>
                    {"\n" + d().body}
                    <span style={{ fg: muted() }}>
                      {d().commits ? "\nFixed in " + d().commits!.join(", ") : ""}
                    </span>
                  </>
                )}
              </Show>
            </text>
          </scrollbox>
          <Show when={draft()?.commits && (!preview() || preview()?.action.kind === "Reply")}>
            <Show when={c.warningText()}>
              <text fg={warning()} wrapMode="word">
                {c.warningText()}
              </text>
            </Show>
          </Show>
          <Show when={mode() === "edit"}>
            <textarea
              ref={(el) => {
                input = el
                queueMicrotask(() => {
                  if (!el.isDestroyed) el.gotoBufferEnd()
                })
              }}
              initialValue={draft()?.body ?? ""}
              height={clamp(p.height() - 14, 1, 5)}
              focused={!busy() && !help()}
              textColor={theme().text.base}
              focusedTextColor={theme().text.base}
              backgroundColor={theme().background.base}
              focusedBackgroundColor={theme().background.base}
              placeholder="Write a reply…"
            />
          </Show>
          <Show when={delivery()}>
            {(d) => (
              <text fg={warning()} wrapMode="word">
                {"Check delivery on GitHub before retrying · " +
                  d().kind +
                  " to @" +
                  d().author +
                  " as @" +
                  d().login}
              </text>
            )}
          </Show>
          <Show when={help()}>
            <text fg={muted()} wrapMode="word">
              {
                "Only a confirmed preview writes to GitHub. PR-level replies mention the author. Resolving here changes GitHub. Private notes stay in R.\nScroll with j/k or Ctrl+D/U. Ctrl+S previews a draft. Esc saves while editing. Ctrl+X cancels."
              }
            </text>
          </Show>
          <Show when={error()}>
            <text fg={warning()} wrapMode="word">
              {error()}
            </text>
          </Show>
          <text fg={accent()} wrapMode="word">
            {command() || hints()}
          </text>
        </box>
      )}
    </Show>
  )
  return { mode, open, key, paste, badge, Overlay, toggleHelp }
}
