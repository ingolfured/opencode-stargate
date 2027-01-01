import { languageQuery } from "./lsp.js"
import type { Actions } from "./actions.js"
import { identifierAt, sourceColumn } from "./navigation.js"
import { batch } from "solid-js"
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
  const [filter, setFilter] = createSignal(0)
  const [caret, setCaret] = createSignal<{ row: number; col: number }>()
  const [following, followMode] = createSignal(false)
  const [level, depth] = createSignal(0)
  const filters = ["All", "Tests", "Calls"]
  const items = createMemo(() => {
    const list = page()?.items ?? []
    if (!filter()) return list
    return list.filter((p) =>
      filter() === 1
        ? p.kind === "Test" || /(^|[./_])(?:__)?(?:spec|tests?)(?:__)?[./_]/i.test(p.path)
        : p.kind === "Call",
    )
  })
  const hit = createMemo(() => items()[selected()])
  const rows = () => Math.max(1, Math.min(8, Math.floor((height() - 8) / 3)))
  const start = () => Math.max(0, selected() - rows() + 1)
  const size = () => Math.max(1, height() - 10 - (expanded() ? 0 : rows()))
  const line = () => caret()?.row ?? hit()?.row ?? 0
  const top = () => clamp(line() - Math.floor(size() / 2) + offset(), 0, lines().length - size())
  createEffect(() => {
    const t = target(),
      w = words()[word()],
      d = definition()
    select(0)
    setCaret(undefined)
    setFilter(0)
    update(undefined)
    expand(false)
    if (pending && pending.target !== t) pending = undefined
    if (!t || !w) return
    const job = new AbortController()
    void lookup(t, w, d, job.signal).then(
      (result) => {
        if (!job.signal.aborted) {
          const restoring = pending?.target === t
          if (restoring) setFilter(pending!.filter)
          update(result)
          if (
            !restoring &&
            following() &&
            d &&
            result.source === "Language server" &&
            result.items.length === 1
          )
            expand(true)
        }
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
    setCaret(undefined)
    scroll(0)
    if (!t || !p) return
    const job = new AbortController()
    const timer = setTimeout(
      () =>
        void excerpt(t, p, job.signal).then(
          (result) => {
            if (job.signal.aborted) return
            show(result)
            const back = restorePosition
            if (back?.target === t && back.hit === place(p)) {
              restorePosition = undefined
              if (back.caret && result[back.caret.row] === back.text) setCaret(back.caret)
              scroll(back.offset)
            }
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
  type Frame = {
    target: Target
    d: boolean
    word: number
    hit?: string
    text?: string
    expanded: boolean
    offset: number
    filter: number
    caret?: { row: number; col: number }
    following: boolean
  }
  const frames: Frame[] = []
  const [count, setCount] = createSignal(0)
  let pending: Frame | undefined, restorePosition: Frame | undefined
  const place = (p: ReturnType<typeof hit>) => p && JSON.stringify([p.path, p.line ?? p.row, p.col])
  function save() {
    if (!target()) return
    frames[level()] = {
      target: target()!,
      d: definition(),
      word: word(),
      hit: place(hit()),
      text: lines()[line()],
      expanded: expanded(),
      offset: offset(),
      filter: filter(),
      caret: caret(),
      following: following(),
    }
    setCount(frames.length)
  }
  function travel(by: number) {
    if (target()) save()
    const i = target() ? level() + by : 0
    if (i < 0) return set(undefined)
    const p = frames[i]
    if (!p) return
    pending = { ...p, target: { ...p.target } }
    const next = pending.target
    batch(() => {
      depth(i)
      define(p.d)
      choose(p.word)
      followMode(p.following)
      set(next)
    })
  }
  createEffect(() => {
    if (!page() || !pending) return
    const p = pending
    pending = undefined
    const i = items().findIndex((h) => place(h) === p.hit)
    if (i < 0) return
    restorePosition = p
    select(i)
    expand(p.expanded)
  })
  function follow(d: boolean, row = line(), col = caret()?.col ?? hit()?.col ?? 0, exact = false) {
    const t = target(),
      p = hit(),
      text = lines()[row]
    if (!t || !p || !text || text === "Preview unavailable" || (exact && !identifierAt(text, col))) return
    save()
    frames.length = level() + 1
    if (frames.length >= 24) frames.shift()
    const next = { ...t, typeDefinition: false, path: p.path, text, row, col }
    batch(() => {
      depth(frames.length)
      setCount(frames.length)
      choose(0)
      define(d)
      followMode(true)
      set(next)
    })
  }
  function close() {
    pending = undefined
    restorePosition = undefined
    set(undefined)
    frames.length = 0
    setCount(0)
  }
  function open(t: Target, d: boolean, auto = false) {
    close()
    depth(0)
    followMode(auto)
    choose(0)
    define(d)
    explain(false)
    set(t)
  }
  function key(k: string, _ch?: string) {
    if (k === "?" || k === "ctrl+g") return explain(!help())
    if (k === "escape" || k === "ctrl+c" || k === "q") return help() ? explain(false) : close()
    if (help()) return
    if (k === "ctrl+left" || k === "backspace") return travel(-1)
    if (k === "ctrl+right") return travel(1)
    if (k === "f" || k === "D") return follow(true)
    if (k === "R") return follow(false)
    if (k === "t" && !definition()) {
      select(0)
      setFilter((i) => (i + 1) % 3)
      return
    }
    if (k === "d" || k === "r") {
      const t = target()
      if (t?.typeDefinition) set({ ...t, typeDefinition: false })
      return define(k === "d")
    }
    if (expanded() && ["h", "l", "j", "k", "up", "down"].includes(k)) {
      const row = clamp(
        line() + (k === "j" || k === "down" ? 1 : k === "k" || k === "up" ? -1 : 0),
        0,
        lines().length - 1,
      )
      setCaret({
        row,
        col: clamp(
          (caret()?.col ?? hit()?.col ?? 0) + (k === "h" ? -1 : k === "l" ? 1 : 0),
          0,
          (lines()[row]?.length ?? 1) - 1,
        ),
      })
      scroll(0)
      return
    }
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
  function inspect(t: Target, ui: Actions) {
    return ui.load("Inspecting…", async (signal) => {
      const info = t.revision
        ? undefined
        : await languageQuery(t.root, t.path, { line: t.row, character: t.col ?? 0 }, "hover", signal).catch(
            () => undefined,
          )
      return {
        title: "Type · documentation · diagnostics",
        body: info?.summary || "No language information for this position. Try a definition lookup.",
        items: [
          { name: "Find definition", run: () => open(t, true, true) },
          ...(!t.revision && info?.summary
            ? [{ name: "Follow type", run: () => open({ ...t, typeDefinition: true }, true, true) }]
            : []),
        ],
      }
    })
  }
  function outline(t: Target, ui: Actions, jump: (n: number) => void) {
    void ui.load("File outline", async (signal) => {
      const info = await languageQuery(
        t.root,
        t.path,
        { line: t.row, character: 0 },
        "documentSymbol",
        signal,
      ).catch(() => undefined)
      const list = info?.outline ?? []
      const semantic = list.length > 0
      const lines = await excerpt(t, { ...t, col: 0 }, signal)
      if (!semantic)
        for (const [row, text] of lines.entries()) {
          const name =
            /^\s*(?:(?:public|private|export|default|async|pub|abstract|static)\s+)*(?:def|fn|func|function|class|const|interface|type|struct|enum|trait|record|var|let|#{1,6})\s+([^({:=;]+)/.exec(
              text,
            )?.[1]
          if (name) list.push({ row, name: name.trim() })
          if (list.length >= 500) break
          if (row % 1024 === 0) await new Promise((r) => setImmediate(r))
          signal.throwIfAborted()
        }
      return {
        title:
          "Outline · " +
          (semantic ? "Language server" : "Text candidates") +
          (list.length === 500 ? " · first 500" : ""),
        filter: true,
        body: list.length ? undefined : "No symbols found. Use Ctrl+F to search the file.",
        items: list.map((x) => ({
          name: x.row + 1 + "  " + x.name + "   " + (lines[x.row] ?? "").trim(),
          run: () => jump(x.row),
        })),
      }
    })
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
              {(t().typeDefinition ? "Type definition" : definition() ? "Definition" : "References") +
                " · " +
                (words()[word()]?.name ?? "Choose a line with a symbol") +
                "   " +
                (page()?.source ?? (words().length ? "Loading…" : "")) +
                (definition() ? "" : " · " + filters[filter()]) +
                ((page()?.items.length ?? 0) >= 500 ? " · first 500" : "")}
            </b>
          </text>
          <Show
            when={!help()}
            fallback={
              <text fg={theme().text.base}>
                {
                  "← →  Choose another identifier on the original line\nd / r  Definitions or references\nj k  Results or scroll in expanded view\nEnter  Expand or collapse source\nf / R  Follow definition or references from the preview\nh j k l  Move in expanded source · Ctrl+click a name to follow\nt  All / Tests / Calls in references\nCtrl+Left / Ctrl+Right  Back / Forward\nEsc  Return to the original position"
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
                <text
                  truncate
                  fg={top() + i === line() ? accent() : theme().text.base}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return
                    const x =
                      e.x -
                      (e.currentTarget?.x ?? 0) -
                      2 -
                      (hit()?.line ? 0 : Math.max(4, String(top() + i + 1).length) + 2)
                    const col = sourceColumn(label(l()), x)
                    if (e.modifiers.ctrl) follow(true, top() + i, col, true)
                    else if (col >= 0) {
                      setCaret({ row: top() + i, col })
                      scroll(0)
                    }
                  }}
                >
                  {(top() + i === line() ? "▶ " : "  ") +
                    (hit()?.line ? "" : String(top() + i + 1).padStart(4) + "  ") +
                    ""}
                  <span>
                    {label(l()).slice(0, top() + i === line() && caret() ? caret()!.col : undefined)}
                  </span>
                  <Show when={top() + i === line() && caret()}>
                    <span style={{ fg: theme().background.base, bg: accent() }}>
                      {label(l())[caret()!.col] ?? " "}
                    </span>
                    <span>{label(l()).slice(caret()!.col + 1)}</span>
                  </Show>
                </text>
              )}
            </Index>
            <Show when={page() && !items().length}>
              <text fg={theme().text.muted}>No matches · ← → Choose a symbol</text>
            </Show>
          </Show>
          <box flexGrow={1} />
          <box height={1} flexDirection="row" gap={2}>
            <text fg={accent()} onMouseDown={() => follow(true)}>
              f Follow
            </text>
            <text fg={accent()} onMouseDown={() => follow(false)}>
              R Refs
            </text>
            <text fg={accent()} onMouseDown={() => travel(-1)}>
              Ctrl+Left Back
            </text>
            <Show when={count() > level() + 1}>
              <text fg={accent()} onMouseDown={() => travel(1)}>
                Ctrl+Right Forward
              </text>
            </Show>
            <text truncate fg={theme().text.muted}>
              ← → Symbol d/r Lookup Enter Expand t Filter Esc Exit ? Help
            </text>
          </box>
        </box>
      )}
    </Show>
  )
  return { open, key, active: () => !!target(), Overlay, close, inspect, outline, forward: () => travel(1) }
}
