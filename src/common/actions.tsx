import { createSignal, createMemo, onCleanup, Show, Index } from "solid-js"
import { Markdown } from "./markdown.js"
import type {
  SyntaxStyle,
  ScrollBoxRenderable,
  KeyEvent,
  MouseEvent,
  TextareaRenderable,
} from "@opentui/core"
import { editText, keyName, pageStep } from "./controls.js"
import { clamp, clean, label, short } from "./files.js"
import type { Props } from "./host.js"

export type Choice = { name: string; hint?: string; disabled?: string; run: () => unknown }
type Page = {
  title: string
  width?: number
  items: Choice[]
  body?: string
  markdown?: SyntaxStyle
  point?: { x: number; y: number }
  edit?: { initial: string; save: (text: string) => unknown }
  publish?: () => Promise<void>
  loading?: boolean
  filter?: boolean
  diff?: boolean
}
export type Actions = ReturnType<typeof actions>

// One modal owns the whole gesture. Capture the target in the caller's closure,
// never look up the item under a potentially changed row on mouse release.
export function actions(
  ctx: Props["ctx"],
  width: () => number,
  height: () => number,
  notice: (s: string) => void,
) {
  const [page, set] = createSignal<Page>()
  const [index, select] = createSignal(0)
  const [top, scroll] = createSignal(0)
  const [filter, find] = createSignal("")
  const [sending, busy] = createSignal(false)
  let rendered: ScrollBoxRenderable | undefined
  let job: AbortController | undefined,
    input: TextareaRenderable | undefined,
    alive = true
  const theme = () => ctx.theme
  const current = createMemo(() => {
    const list = page()?.items ?? [],
      query = filter().toLowerCase()
    return query ? list.filter((i) => i.name.toLowerCase().includes(query)) : list
  })
  const wide = () => !!(page()?.body || page()?.edit || page()?.filter)
  const cols = () =>
    Math.max(
      12,
      Math.min(
        width() - 2,
        wide()
          ? (page()?.width ?? 108)
          : Math.max(38, ...(page()?.items ?? []).map((i) => i.name.length + (i.hint?.length ?? 0) + 8)),
      ),
    )
  const cap = () => Math.max(1, Math.min(height() - 6, wide() ? 10 : 16))
  const start = () => clamp(index() - cap() + 1, 0, current().length - cap())
  const rows = () => Math.min(cap(), current().length)
  const bodyRows = () => Math.max(1, height() - rows() - 7)
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
  const widthOf = (globalThis as { Bun?: { stringWidth: (s: string) => number } }).Bun?.stringWidth
  const lines = createMemo(() => {
    const n = Math.max(6, cols() - 6),
      data = page()?.body
    if (!data || page()?.markdown) return []
    const clipped = data.length > 128 * 1024 ? data.slice(0, 128 * 1024) + "\n… preview truncated" : data
    return clean(clipped)
      .split("\n")
      .flatMap((s) => {
        const line = s.replaceAll("\t", "  "),
          rows = []
        if (widthOf && /[^\x20-\x7e]/.test(line)) {
          let start = 0,
            used = 0
          for (const { segment, index } of segmenter.segment(line)) {
            const w = widthOf(segment)
            if (used + w > n) {
              rows.push(line.slice(start, index))
              start = index
              used = 0
            }
            used += w
          }
          rows.push(line.slice(start))
        } else for (let i = 0; i < line.length; i += n) rows.push(line.slice(i, i + n))
        return rows.length ? rows : [""]
      })
  })
  const high = () =>
    page()?.markdown
      ? height()
      : Math.min(
          height(),
          (page()?.edit ? Math.max(3, height() - 8) : Math.min(lines().length, bodyRows())) + rows() + 5,
        )
  function open(p: Page) {
    if (!alive || sending()) return
    job?.abort()
    input = undefined
    find("")
    scroll(0)
    select(0)
    set(p)
  }
  function close() {
    if (sending()) return
    job?.abort()
    set(undefined)
    input = undefined
  }
  function menu(title: string, items: Choice[], point?: { x: number; y: number }) {
    open({ title, items, point: point && { x: point.x, y: point.y } })
  }
  function edit(title: string, initial: string, save: (s: string) => unknown) {
    open({ title, items: [], edit: { initial, save } })
  }
  async function load(title: string, work: (signal: AbortSignal) => Promise<Page>) {
    if (!alive || sending()) return
    open({ title, items: [], loading: true })
    const controller = (job = new AbortController())
    try {
      const p = await work(controller.signal)
      if (!controller.signal.aborted) open(p)
    } catch (e) {
      if (!controller.signal.aborted)
        open({ title, body: e instanceof Error ? e.message : "Unavailable", items: [] })
    }
  }
  function invoke(fn: () => unknown) {
    close()
    try {
      void Promise.resolve(fn()).catch(() => {
        if (alive) notice("Action unavailable")
      })
    } catch {
      notice("Action unavailable")
    }
  }
  function choose(i: number) {
    const item = current()[i]
    if (!item || sending()) return
    if (item.disabled) return notice(item.disabled)
    invoke(item.run)
  }
  function move(n: number) {
    select((i) => clamp(i + n, 0, current().length - 1))
  }
  function pan(n: number) {
    if (page()?.markdown) return rendered?.scrollBy(n)
    scroll((i) => clamp(i + n, 0, lines().length - bodyRows()))
  }
  async function post(p: Page) {
    if (!p.publish || sending()) return
    busy(true)
    try {
      await p.publish()
      if (alive) set(undefined)
    } catch (e) {
      find("")
      scroll(0)
      if (alive)
        set({
          ...p,
          publish: undefined,
          title: "Check GitHub before retrying",
          body: (e instanceof Error ? e.message : "Delivery unknown") + "\n\n" + p.body,
        })
    } finally {
      busy(false)
    }
  }
  function key(e: KeyEvent) {
    const p = page(),
      k = keyName(e)
    if (!p || sending()) return
    if (k === "escape" || k === "ctrl+c") return close()
    if (p.edit) {
      const save = p.edit.save,
        value = input?.plainText ?? p.edit.initial
      if (k === "ctrl+s" || k === "ctrl+return") {
        if (!e.repeated) invoke(() => save(value))
        return
      }
      if (k === "return") input?.insertText("\n")
      else if (k === "ctrl+u") input?.setText("")
      else editText(input, e)
      return
    }
    if (p.publish && !e.repeated) {
      if (k === "ctrl+return" || k === "ctrl+enter") return void post(p)
      if (k === ":" || filter().startsWith(":")) {
        if (k === "return" && filter() === ":publish") return void post(p)
        find((s) => (k === "backspace" ? s.slice(0, -1) : k === "return" ? "" : (s + k).slice(0, 12)))
        return
      }
    }
    if (k === "return") {
      if (!e.repeated) choose(index())
      return
    }
    if (p.filter && (k === "backspace" || (!e.ctrl && !e.meta && Array.from(k).length === 1))) {
      find((q) => (k === "backspace" ? q.slice(0, -1) : (q + k).slice(0, 100)))
      select(0)
      return
    }
    const step = pageStep(k, bodyRows())
    if (step) return p.body ? pan(step) : move(step)
    const n = k === "down" || k === "j" ? 1 : k === "up" || k === "k" ? -1 : 0
    if (n) return current().length ? move(n) : pan(n)
  }
  onCleanup(() => {
    alive = false
    job?.abort()
  })
  const Overlay = () => (
    <Show when={page()} keyed>
      {(p) => (
        <box
          position="absolute"
          top={0}
          left={0}
          width="100%"
          height="100%"
          zIndex={100}
          onMouseDown={(e) => {
            e.stopPropagation()
            close()
          }}
        >
          <box
            position="absolute"
            overflow="hidden"
            width={cols()}
            height={high()}
            left={clamp(p.point?.x ?? Math.floor((width() - cols()) / 2), 0, width() - cols())}
            top={clamp(p.point?.y ?? Math.floor((height() - high()) / 2), 0, height() - high())}
            border
            borderColor={theme().syntax.function}
            backgroundColor={theme().background.raised.base}
            paddingX={1}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseScroll={(e) => {
              e.stopPropagation()
              const by = e.scroll?.direction === "up" ? -3 : 3
              return p.body ? pan(by) : move(by)
            }}
          >
            <text truncate fg={theme().syntax.function}>
              <b>{short(label(p.title), cols() - 5)}</b>
            </text>
            <Show when={p.edit}>
              {(spec) => (
                <textarea
                  ref={(el) => {
                    input = el
                  }}
                  focused
                  height={Math.max(3, height() - 8)}
                  initialValue={spec().initial}
                  focusedTextColor={theme().text.base}
                  textColor={theme().text.base}
                />
              )}
            </Show>
            <Show when={p.markdown}>
              {(syntax) => (
                <scrollbox
                  ref={(el) => {
                    rendered = el
                  }}
                  height={bodyRows()}
                  scrollX={false}
                >
                  <Markdown ctx={ctx} text={p.body ?? ""} syntax={syntax()} />
                </scrollbox>
              )}
            </Show>
            <Show when={p.body && !p.markdown}>
              <box height={Math.min(lines().length, bodyRows())} overflow="hidden">
                <Index each={lines().slice(top(), top() + bodyRows())}>
                  {(line) => (
                    <text
                      height={1}
                      truncate
                      fg={
                        p.diff && line().startsWith("+")
                          ? theme().diff.text.added
                          : p.diff && line().startsWith("-")
                            ? theme().diff.text.removed
                            : theme().text.base
                      }
                    >
                      {line() || " "}
                    </text>
                  )}
                </Index>
              </box>
            </Show>
            <Show when={p.filter}>
              <text truncate fg={theme().syntax.keyword}>
                {"Filter › " + filter() + " · " + current().length}
              </text>
            </Show>
            <Index each={current().slice(start(), start() + cap())}>
              {(item, i) => (
                <box
                  height={1}
                  flexDirection="row"
                  backgroundColor={
                    index() === start() + i ? theme().background.raised.max : theme().background.raised.base
                  }
                  onMouseDown={(e: MouseEvent) => {
                    e.stopPropagation()
                    if (e.button === 0) choose(start() + i)
                  }}
                >
                  <text
                    flexGrow={1}
                    truncate
                    fg={
                      item().disabled
                        ? theme().text.muted
                        : index() === start() + i
                          ? theme().syntax.function
                          : theme().text.base
                    }
                  >
                    {(index() === start() + i ? "▶ " : "  ") + label(item().name)}
                  </text>
                  <text fg={theme().text.muted}>{item().hint ?? ""}</text>
                </box>
              )}
            </Index>
            <box flexGrow={1} />
            <text truncate fg={theme().text.muted}>
              {sending()
                ? "Submitting…"
                : p.loading
                  ? "Loading…  Esc Cancel"
                  : p.edit
                    ? "Ctrl+S Save   Ctrl+U Clear   Esc Cancel"
                    : p.publish
                      ? filter() || "Ctrl+Enter or :publish to post   PgDn Scroll   Esc Cancel"
                      : (current()[index()]?.disabled ??
                        (lines().length > bodyRows() ? "PgDn Scroll   " : "") +
                          (current().length === 1
                            ? "Enter Pick  "
                            : current().length
                              ? "↑↓ Choose  Enter Pick  "
                              : "") +
                          "Esc Close")}
            </text>
          </box>
        </box>
      )}
    </Show>
  )
  return {
    Overlay,
    open,
    menu,
    load,
    edit,
    active: () => !!page(),
    title: () => page()?.title,
    key,
    close,
    paste: (s: string) => {
      if (page()?.edit) input?.insertText(clean(s).slice(0, 65536))
    },
  }
}
