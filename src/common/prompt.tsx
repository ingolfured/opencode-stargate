import type { KeyEvent, TextareaRenderable } from "@opentui/core"
import { createSignal, onCleanup, Show } from "solid-js"
import { editText } from "./controls.js"
import { label } from "./files.js"
import { homeSender, submit, type Props } from "./host.js"

// Explorer path selections and private chat drafts never become review submissions.
const drafts = new Map<string, { text: string; paths?: string[] }>()
const pending = new Set<string>()

export function agentPrompt(
  p: Pick<Props, "ctx" | "panel"> & {
    scope: "explorer" | "review"
    sessionDir: string
    notice: (text: string) => void
    prepare?: (text: string) => string
    check?: () => void
  },
) {
  const { ctx, panel, sessionDir, notice } = p
  const sessionID = panel.sessionID
  const id = p.scope + ":" + (sessionID ?? "home:" + sessionDir)
  const [draft, changeDraft] = createSignal(drafts.get(id)?.text ?? "")
  const [sending, sendingNow] = createSignal(pending.has(id))
  const [attached, setAttached] = createSignal<string[] | undefined>(drafts.get(id)?.paths)
  let input: TextareaRenderable | undefined
  let stopped = false
  onCleanup(() => {
    stopped = true
  })
  const active = () => !stopped && panel.focused
  const sendFromHome = homeSender(ctx, sessionDir, active)

  function attach(paths?: string[]) {
    setAttached(paths)
    const saved = drafts.get(id)
    if (saved) saved.paths = paths
  }
  function saveDraft(value: string) {
    changeDraft(value)
    if (value) drafts.set(id, { text: value, paths: attached() })
    else drafts.delete(id)
  }
  async function send() {
    if (!draft().trim() || pending.has(id) || !active()) return
    try {
      p.check?.()
    } catch (e) {
      notice(e instanceof Error ? e.message : "Check the current session")
      return
    }
    pending.add(id)
    sendingNow(true)
    try {
      const text = p.prepare ? p.prepare(draft()) : draft()
      if (!sessionID) {
        const created = await sendFromHome(text)
        saveDraft("")
        if (active()) ctx.ui.router.navigate({ type: "session", sessionID: created })
        return
      }
      await submit(ctx, sessionID, sessionDir, text)
      saveDraft("")
      if (active() && ctx.ui.panel.current()?.sessionID === sessionID) panel.close()
    } catch {
      if (!stopped) notice("Delivery unconfirmed · draft kept. Check chat before retrying.")
    } finally {
      pending.delete(id)
      sendingNow(false)
    }
  }
  function insert(text: string) {
    if (!sending() && input && !input.isDestroyed) input.insertText(text)
  }
  function key(e: KeyEvent, name: string) {
    if (sending()) return
    if (name === "return") {
      if (e.shift) insert("\n")
      else if (!e.repeated) void send()
      return
    }
    editText(input, e)
  }
  const theme = () => ctx.theme
  const Bar = (props: {
    expanded: boolean
    blocked: boolean
    onFocus: () => void
    hidden?: boolean
    hint?: string
  }) => (
    <box
      visible={!props.hidden}
      height={props.expanded ? 3 : 1}
      flexShrink={0}
      flexDirection="row"
      paddingX={1}
      backgroundColor={props.expanded ? theme().background.raised.max : theme().background.raised.base}
      onMouseDown={() => {
        if (!props.blocked && !props.expanded) props.onFocus()
      }}
    >
      <text fg={props.expanded ? theme().diff.text.added : theme().syntax.function}>
        {sending() ? " Sending… " : " › "}
      </text>
      <Show
        when={props.expanded}
        fallback={
          <text truncate fg={theme().text.muted}>
            {draft() ? label(draft()) : "Ask OpenCode…  ·  Tab to focus" + (props.hint ?? "")}
          </text>
        }
      >
        <textarea
          ref={(el) => {
            input = el
            queueMicrotask(() => {
              if (!el.isDestroyed && input === el) el.gotoBufferEnd()
            })
          }}
          initialValue={draft()}
          flexGrow={1}
          minWidth={0}
          height={3}
          focused={!props.blocked && !sending()}
          textColor={theme().text.base}
          focusedTextColor={theme().text.base}
          placeholder={sessionID ? "Message this session…" : "Start a new session…"}
          onContentChange={() => {
            if (input && !input.isDestroyed && !sending()) saveDraft(input.plainText)
          }}
        />
      </Show>
    </box>
  )
  return { Bar, draft, sending, saveDraft, attached, attach, key, insert }
}
