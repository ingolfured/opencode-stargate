import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js"
import type { Repo } from "../git/comparison.js"
import {
  authorChoices,
  contributors,
  catalog,
  choices,
  cycle,
  direct,
  filters,
  myRequests,
  searchKey,
  toggleRequests,
  type CatalogPage,
} from "../github/search.js"
import type { Props } from "../common/host.js"

export function pullPicker(
  ctx: Props["ctx"],
  repo: () => Repo | undefined,
  query: () => string,
  type: (text: string) => void,
  choice: () => number,
  choose: (i: number) => void,
  problem: (e: unknown) => string,
  auth: (signedIn: boolean) => void,
) {
  const [revision, reload] = createSignal(0)
  const [online, setOnline] = createSignal(false)
  const [page, show] = createSignal<CatalogPage>()
  const [status, note] = createSignal("")
  const [busy, wait] = createSignal(false)
  // Keep the space that terminates an already applied @author on cancel.
  const suffix = /(?<!\S)@([\w-]*(?:\[bot\])?)$/i
  const part = createMemo(() => suffix.exec(query())?.[1])
  const authors = createMemo(() => part() !== undefined)
  const raw = () => query().replace(suffix, "")
  const parsed = createMemo(() => filters(raw()))
  const requests = () => parsed().extra.includes(myRequests)
  let previous = ""
  const key = createMemo(() => searchKey(raw(), online()))
  const text = () => parsed().text
  const [names, setNames] = createSignal<string[]>()
  const items = createMemo(() =>
    authors()
      ? authorChoices(part()!, page()?.people, names() ?? [])
      : choices(online() && !direct(text()) ? "" : text(), page()),
  )
  createEffect(() => {
    const info = repo()
    if (!info) {
      setNames(undefined)
      return
    }
    if (!authors() || untrack(names)) return
    const job = new AbortController()
    void contributors(info, job.signal)
      .catch(() => [])
      .then((list) => {
        if (job.signal.aborted) return
        const selected = items()[choice()]
        setNames(list)
        if (selected) choose(Math.max(0, items().indexOf(selected)))
      })
    onCleanup(() => job.abort())
  })
  function pickAuthor(value?: string) {
    const rest = raw()
      .replace(/(^|\s)-?(?:author:@?|@)[\w-]+(?:\[bot\])?(?=\s|$)/gi, " ")
      .trim()
    type(value ? [rest, value, ""].join(" ").trimStart() : raw())
    choose(0)
  }
  let next = () => {}
  createEffect(() => {
    const info = repo()
    show(undefined)
    if (!info) return
    const q = key()
    revision()
    const list = catalog(auth)
    const job = new AbortController()
    const run = async (more = false) => {
      wait(true)
      note("")
      try {
        await list.load(
          info,
          q,
          job.signal,
          (data) => {
            // Newly loaded pages can contain stronger fuzzy matches. Keep
            // Enter tied to the PR the reviewer was already looking at.
            const selected = (more || authors()) && items()[choice()]
            show(data)
            if (selected) choose(Math.max(0, items().indexOf(selected)))
          },
          more,
        )
      } catch (e) {
        if (!job.signal.aborted) note(problem(e).replace("r to retry", "Ctrl+L to retry"))
      } finally {
        if (!job.signal.aborted) wait(false)
      }
    }
    wait(true)
    note("")
    const timer = setTimeout(() => void run(), untrack(query).trim() ? 320 : 0)
    next = () => {
      if (!busy() && (page()?.next || status())) void run(!!page())
    }
    onCleanup(() => {
      clearTimeout(timer)
      job.abort()
      next = () => {}
    })
  })
  function keypress(k: string) {
    if (authors() && (k === "escape" || k === "ctrl+c")) {
      pickAuthor()
      return true
    }
    if (k === "ctrl+l") {
      next()
      return true
    }
    if (k === "ctrl+r") {
      if (!requests()) previous = raw()
      type(requests() && raw() === toggleRequests(previous) ? previous : toggleRequests(raw()))
    } else if (k === "tab" || k === "backtab" || k === "ctrl+a")
      type(cycle(raw(), k === "ctrl+a", k === "backtab" ? -1 : 1))
    else if (k === "ctrl+f") setOnline(!online())
    else if (k === "ctrl+w") {
      previous = ""
      setOnline(false)
      type("")
    } else return false
    choose(0)
    return true
  }
  const count = () => {
    const p = page()
    if (!p) return ""
    return (
      p.items.length +
      " / " +
      p.total +
      " loaded" +
      (p.remaining ? " · " + p.remaining + " not loaded" : "") +
      (p.partial ? " · Partial results" : "")
    )
  }
  const Bar = () => (
    <box height={1} flexDirection="row" gap={1}>
      <text fg={ctx.theme.syntax.function} onMouseDown={() => keypress("tab")}>
        {"Tab " + parsed().state}
      </text>
      <text fg={ctx.theme.syntax.keyword} onMouseDown={() => keypress("ctrl+a")}>
        {"Ctrl+A " +
          (parsed().author === "author:@me"
            ? "Me"
            : parsed().author === "-author:@me"
              ? "Others"
              : parsed().author.replace("author:", "") || "Anyone")}
      </text>
      <text
        fg={ctx.theme.syntax.function}
        onMouseDown={() => {
          type((raw() + " @").trimStart())
          choose(0)
        }}
      >
        @ Authors
      </text>
      <text
        fg={requests() ? ctx.theme.syntax.keyword : ctx.theme.syntax.function}
        onMouseDown={() => keypress("ctrl+r")}
      >
        {requests() ? "Ctrl+R ✓ Requests" : "Ctrl+R Requests"}
      </text>
      <Show when={page() && !page()?.remaining && !page()?.partial}>
        <text fg={ctx.theme.text.muted} truncate>
          {count()}
        </text>
      </Show>
    </box>
  )
  const Status = () => (
    <Show
      when={!authors()}
      fallback={
        <text fg={ctx.theme.text.muted} truncate>
          {items().length
            ? "Choose an author · Enter Apply · Esc Back"
            : names()
              ? "Type a GitHub username"
              : "Reading contributors…"}
        </text>
      }
    >
      <Show when={!!page()?.remaining || page()?.partial}>
        <text fg={ctx.theme.text.muted} truncate>
          {count()}
        </text>
      </Show>
      <Show when={busy() || status() || !items().length}>
        <text truncate fg={ctx.theme.text.muted}>
          {status() ||
            (busy()
              ? page()
                ? "Loading more…"
                : "Searching GitHub…"
              : requests() && !text() && !parsed().author && parsed().extra.length === 1
                ? "No PRs waiting for your review"
                : online()
                  ? "No matching PRs"
                  : page()?.total === 0 && !query().trim()
                    ? "No open PRs · enter #number"
                    : "No matches · Ctrl+F Search GitHub")}
        </text>
      </Show>
      <Show when={!busy() && !!page()?.next}>
        <text fg={ctx.theme.syntax.function} onMouseDown={() => next()}>
          {"Ctrl+L  Load up to " + page()!.next + " more"}
        </text>
      </Show>
    </Show>
  )
  return {
    page,
    items,
    text,
    requests,
    authors,
    pickAuthor,
    keypress,
    Bar,
    Status,
    online,
    reload: () => {
      setNames(undefined)
      choose(0)
      reload((n) => n + 1)
    },
    reset: () => {
      previous = ""
      setOnline(false)
    },
  }
}
