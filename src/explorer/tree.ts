import { createMemo, createSignal, onCleanup } from "solid-js"
import { dirname, join, relative, sep } from "node:path"
import { clamp, directory, flatten, inside, type Row } from "../common/files.js"

export type Nav = {
  root: string
  expanded: string[]
  hidden: boolean
  selected: string
  file: string
  row: number
  col: number
  top: number
  offset: number
  width: number
}

export function treeState(base: string, saved: Nav | undefined, notice: (msg: string) => void) {
  const [root, setRoot] = createSignal(saved?.root || base)
  const [hidden, setHidden] = createSignal(saved?.hidden ?? false)
  const [expanded, expand] = createSignal(new Set<string>())
  const [folders, mutate] = createSignal(new Map<string, Row[]>(), { equals: false })
  const [selection, select] = createSignal(saved?.selected ?? "")
  const [offset, scroll] = createSignal(saved?.offset ?? 0)
  const [loading, busy] = createSignal(false)
  const rows = createMemo(() =>
    expanded().size ? flatten(root(), folders(), expanded()) : (folders().get(root()) ?? []),
  )
  let hint = 0
  const index = createMemo(() => {
    const list = rows(),
      file = selection()
    if (!file) return 0
    if (list[hint]?.path === file) return hint
    hint = Math.max(
      0,
      list.findIndex((r) => r.path === file),
    )
    return hint
  })
  const current = createMemo(() => rows()[index()])
  const requests = new Map<string, AbortController>()
  let generation = 0
  let navigation = 0
  function cancel() {
    generation++
    for (const c of requests.values()) c.abort()
    requests.clear()
  }
  onCleanup(cancel)
  async function load(path: string, mode?: "restore" | "refresh") {
    if (!inside(root(), path)) return false
    requests.get(path)?.abort()
    const c = new AbortController()
    requests.set(path, c)
    busy(true)
    const put = (entries: Row[]) => {
      if (!c.signal.aborted) mutate((m) => m.set(path, entries))
    }
    try {
      put(
        await directory(
          path,
          hidden(),
          c.signal,
          (entries) => {
            if (!folders().has(path)) put(entries)
          },
          mode,
        ),
      )
      return !c.signal.aborted
    } catch {
      if (!c.signal.aborted) notice("Cannot read " + path)
      return false
    } finally {
      if (requests.get(path) === c) requests.delete(path)
      busy(requests.size > 0)
    }
  }
  async function change(path: string, open: string[] = [], target = "", keep = false) {
    cancel()
    const id = generation
    if (!keep) {
      mutate(new Map())
      expand(new Set<string>())
      scroll(0)
    }
    const initial = expanded()
    setRoot(path)
    select(target)
    if (!(await load(path, keep ? "refresh" : "restore"))) {
      if (id === generation && path !== base) {
        await change(base)
        notice("Folder unavailable · back at session root")
      }
      return
    }
    const active = new Set<string>()
    for (const folder of [...open].sort((a, b) => a.length - b.length)) {
      if (id !== generation) return
      const parent = dirname(folder)
      if (parent !== path && !active.has(parent)) continue
      if (
        !folders()
          .get(parent)
          ?.some((n) => n.path === folder && n.folder)
      )
        continue
      if (await load(folder)) active.add(folder)
    }
    if (id !== generation) return
    // A refresh can finish after the user has already toggled another row.
    // Retain those newer decisions while dropping vanished folders.
    const latest = expanded()
    if (initial !== latest) {
      for (const folder of initial) if (!latest.has(folder)) active.delete(folder)
      for (const folder of latest) if (!initial.has(folder)) active.add(folder)
    }
    expand(active)
    select(current()?.path ?? "")
  }
  async function toggle(path: string) {
    navigation++
    if (expanded().has(path)) {
      expand((set) => {
        const copy = new Set(set)
        copy.delete(path)
        return copy
      })
    } else if (await load(path)) expand((set) => new Set(set).add(path))
  }
  async function reveal(file: string) {
    if (!inside(root(), file)) return false
    const snapshot = generation
    const action = ++navigation
    const open = new Set(expanded())
    const parts = relative(root(), file).split(sep)
    let cursor = root()
    for (const part of parts) {
      const next = join(cursor, part)
      const lookup = () =>
        folders()
          .get(cursor)
          ?.find((entry) => entry.path === next)
      let item = lookup()
      // Search can discover entries added inside a cached, collapsed folder.
      // Re-read only a missing path segment, never a whole subtree.
      if (!item) {
        if (!(await load(cursor)) || generation !== snapshot || navigation !== action) return false
        item = lookup()
      }
      if (!item || item.link) return false
      if (next === file) {
        if (item.folder) return false
        expand(open)
        select(file)
        return true
      }
      if (!item.folder) return false
      open.add(next)
      cursor = next
    }
    return false
  }
  function refresh() {
    return change(root(), [...expanded()], selection(), true)
  }
  function dotfiles() {
    setHidden(!hidden())
    return change(root(), [...expanded()], selection())
  }
  function move(to: number) {
    navigation++
    hint = clamp(to, 0, rows().length - 1)
    const row = rows()[hint]
    if (row) select(row.path)
    return row
  }
  return {
    root,
    hidden,
    expanded,
    rows,
    current,
    index,
    offset,
    scroll,
    selection,
    select: (path: string) => {
      navigation++
      select(path)
    },
    loading,
    move,
    change,
    toggle,
    refresh,
    reveal,
    dotfiles,
  }
}
