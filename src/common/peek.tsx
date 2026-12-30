import { createSignal, createMemo, createEffect, Index, onCleanup, Show } from "solid-js"
import { clamp, label } from "./files.js"
import { pageStep } from "./controls.js"
import type { Props } from "./host.js"
import { displayPath, excerpt, lookup, names, type Target } from "./symbols.js"

export function symbolPeek(ctx: Props["ctx"], height: () => number) {
  const [target, set] = createSignal<Target>()
  const [word, choose] = createSignal(0)
  const [definition, define] = createSignal(true)
  const [page, update] = createSignal<Awaited<ReturnType<typeof lookup>>>()
  const [selected, select] = createSignal(0)
  const [lines, show] = createSignal<string[]>([])
  const [expanded, expand] = createSignal(false)
  const [help, explain] = createSignal(false)
  const [offset, scroll] = createSignal(0)
  const words = createMemo(() => names(target()?.text ?? "", target()?.col))
  const items = () => page()?.items ?? []
  const hit = createMemo(() => items()[selected()])
  const rows = () => Math.max(1, Math.min(8, Math.floor((height() - 8) / 3)))
  const start = () => Math.max(0, selected() - rows() + 1)
  const size = () => Math.max(1, height() - 10 - (expanded() ? 0 : rows()))
  const top = () => clamp((hit()?.row ?? 0) - Math.floor(size() / 2) + offset(), 0, lines().length - size())
  createEffect(() => {
    const t = target(),
      w = words()[word()],
      d = definition()
    select(0)
    update(undefined)
    expand(false)
    if (!t || !w) return
    const job = new AbortController()
    void lookup(t, w, d, job.signal).then(
      (result) => {
        if (!job.signal.aborted) update(result)
      },
      () => {
        if (!job.signal.aborted) update({ items: [], source: "Lookup unavailable" })
      },
    )
    onCleanup(() => job.abort())
  })
  createEffect(() => {
    const t = target(),
      p = hit()
    show([])
    scroll(0)
    if (!t || !p) return
    const job = new AbortController()
    const timer = setTimeout(
      () =>
        void excerpt(t, p, job.signal).then(
          (result) => {
            if (!job.signal.aborted) show(result)
          },
          () => {
            if (!job.signal.aborted) show(["Preview unavailable"])
          },
        ),
      25,
    )
    onCleanup(() => {
      clearTimeout(timer)
      job.abort()
    })
  })
  function open(t: Target, d: boolean) {
    choose(0)
    define(d)
    explain(false)
    set(t)
  }
  function key(k: string) {
    if (k === "?" || k === "f1") return explain(!help())
    if (k === "escape" || k === "ctrl+c" || k === "q") return help() ? explain(false) : set(undefined)
    if (help()) return
    if (k === "d" || k === "r") return define(k === "d")
    if (k === "left" || k === "right") {
      const n = words().length
      if (n) choose((word() + (k === "right" ? 1 : -1) + n) % n)
      return
    }
    if (k === "return" && hit()) {
      expand(!expanded())
      scroll(0)
      return
    }
    const by =
      k === "down" || k === "j" ? 1 : k === "up" || k === "k" ? -1 : pageStep(k, expanded() ? size() : rows())
    if (expanded())
      scroll(clamp(top() + by, 0, lines().length - size()) - (hit()?.row ?? 0) + Math.floor(size() / 2))
    else select(clamp(selected() + by, 0, items().length - 1))
  }
  const theme = () => ctx.theme
  const accent = () => theme().syntax.function
  const Overlay = () => (
    <Show when={target()}>
      {(t) => (
        <box
          position="absolute"
          top={1}
          left="2%"
          width="96%"
          height={Math.max(5, height() - 2)}
          overflow="hidden"
          border
          borderColor={accent()}
          backgroundColor={theme().background.base}
          paddingX={1}
        >
          <text truncate fg={accent()}>
            <b>
              {(definition() ? "Definition" : "References") +
                " · " +
                (words()[word()]?.name ?? "Choose a line with a symbol") +
                "   " +
                (page()?.source ?? (words().length ? "Loading…" : ""))}
            </b>
          </text>
          <Show
            when={!help()}
            fallback={
              <text fg={theme().text.base}>
                {
                  "← →  Choose another identifier on the original line\nd / r  Definitions or references\nj k  Results or scroll in expanded view\nEnter  Expand or collapse source\nEsc  Return to the original position"
                }
              </text>
            }
          >
            <Show when={!expanded()}>
              <Index each={items().slice(start(), start() + rows())}>
                {(p, i) => (
                  <text
                    truncate
                    fg={selected() === start() + i ? accent() : theme().text.base}
                    onMouseDown={() => select(start() + i)}
                  >
                    {(selected() === start() + i ? "▶ " : "  ") +
                      p().kind +
                      "  " +
                      label(displayPath(t(), p())) +
                      "  " +
                      label(p().detail ?? "").trim()}
                  </text>
                )}
              </Index>
            </Show>
            <Show when={hit()}>
              {(p) => (
                <text truncate fg={theme().syntax.keyword}>
                  {label(displayPath(t(), p())) + "   " + (selected() + 1) + "/" + items().length}
                </text>
              )}
            </Show>
            <Index each={lines().slice(top(), top() + size())}>
              {(l, i) => (
                <text truncate fg={top() + i === hit()?.row ? accent() : theme().text.base}>
                  {(top() + i === hit()?.row ? "▶ " : "  ") +
                    (hit()?.line ? "" : String(top() + i + 1).padStart(4) + "  ") +
                    label(l())}
                </text>
              )}
            </Index>
            <Show when={page() && !items().length}>
              <text fg={theme().text.muted}>No matches · ← → Choose a symbol</text>
            </Show>
          </Show>
          <box flexGrow={1} />
          <text truncate fg={theme().text.muted}>
            ← → Symbol d/r Definition/Refs Enter Expand Esc Back ? Help
          </text>
        </box>
      )}
    </Show>
  )
  return { open, key, active: () => !!target(), Overlay, close: () => set(undefined) }
}
