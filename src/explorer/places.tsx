import { basename, dirname, join } from "node:path"
import { homedir } from "node:os"
import { createMemo, createSignal, Index, onCleanup, Show } from "solid-js"
import { clamp, label } from "../common/files.js"
import { pageStep } from "../common/controls.js"
import { copy, paste, type Props } from "../common/host.js"
import { archive, children, clipboardPaths, fileList } from "./organize.js"
import { type Batch, bulkRename, selected, type Transfer } from "./manage.js"

type Screen = "Places" | "Selected" | "Rename" | "Confirm rename" | "Clipboard" | "Archive"
export function places(
  ctx: Props["ctx"],
  p: {
    base: string
    root: () => string
    rows: () => number
    notice: (s: string) => void
    jump: (path: string) => void
    toggle: (file: string) => void
    marks: () => Set<string>
    stage: (group: Transfer) => void
    perform: (name: string, job: () => Promise<void>) => void
  },
) {
  const [saved, save] = ctx.storage.store("places-v1", { initial: { paths: [] as string[] } })
  const [mode, set] = createSignal<Screen>()
  const [help, explain] = createSignal(false)
  const [index, choose] = createSignal(0)
  const [list, fill] = createSignal<string[]>([])
  const [status, note] = createSignal("")
  const [dir, enter] = createSignal("")
  const [text, show] = createSignal<string[]>([])
  const [names, edit] = createSignal<string[]>([])
  let batch: Batch
  let file = ""
  let task: AbortController | undefined
  const lines = () => Math.max(1, Math.min(15, p.rows() - 6))
  const entries = createMemo(() => {
    switch (mode()) {
      case "Places":
        return [
          ...new Set([
            ...saved.paths,
            p.base,
            homedir(),
            join(homedir(), "Projects"),
            join(homedir(), "Downloads"),
          ]),
        ]
      case "Selected":
        return [...p.marks()]
      case "Archive":
        return text().length ? text() : children(list(), dir())
      default:
        return list()
    }
  })
  const start = () => clamp(index() - lines() + 1, 0, entries().length - lines())
  const current = () => entries()[index()]
  const title = () => (mode() === "Archive" ? basename(file) + " / " + dir() : mode())
  function open(screen?: Screen) {
    task?.abort()
    note("")
    choose(0)
    explain(false)
    enter("")
    show([])
    fill([])
    set(screen)
  }
  onCleanup(() => task?.abort())
  function bookmark(path: string) {
    const remove = saved.paths.includes(path)
    void save((d) => {
      d.paths = remove ? d.paths.filter((x) => x !== path) : [path, ...d.paths].slice(0, 50)
    }).then(
      () => p.notice(remove ? "Bookmark removed" : "Bookmarked " + basename(path)),
      () => p.notice("Could not save bookmark"),
    )
  }
  function rename(group: Batch) {
    batch = group
    open("Rename")
    fill(group.paths)
    edit(group.paths.map((path) => basename(path)))
  }
  function read(member = "") {
    const job = new AbortController()
    task = job
    note("Reading archive…")
    void archive(p.root(), file, job.signal, member).then(
      (result) => {
        if (job.signal.aborted) return
        note(result.length ? "" : "Empty")
        if (member) {
          show(result.length ? result : ["Empty file"])
          choose(0)
        } else fill(result)
      },
      (e) => {
        if (!job.signal.aborted) note(e.message)
      },
    )
  }
  function browse(path: string) {
    file = path
    open("Archive")
    read()
  }
  function exportFiles(group: Batch) {
    void selected(group)
      .then(() => copy(fileList(group.paths), "text/uri-list"))
      .then(
        () => p.notice("Copied " + group.paths.length + " to system clipboard"),
        () => p.notice("Cannot copy files to clipboard"),
      )
  }
  function importFiles() {
    open("Clipboard")
    note("Reading file list…")
    const job = new AbortController()
    task = job
    void paste("text/uri-list")
      .catch(() => paste("x-special/gnome-copied-files"))
      .then(async (text) => {
        if (job.signal.aborted) return
        const paths = clipboardPaths(text)
        const group = { root: p.root(), roots: new Map(paths.map((path) => [path, dirname(path)])), paths }
        await selected(group)
        if (job.signal.aborted) return
        batch = group
        fill(paths)
        note("")
      })
      .catch(() => {
        if (!job.signal.aborted) note("Clipboard needs local files · Esc Back")
      })
  }
  function change(value: string) {
    edit((old) => old.map((s, i) => (i === index() ? value.slice(0, 255) : s)))
  }
  function key(k: string, ch: string) {
    const screen = mode(),
      item = current()
    if (k === "ctrl+g" || (k === "?" && screen !== "Rename")) return explain(!help())
    if (help()) {
      if (k === "escape" || k === "ctrl+c") explain(false)
      return
    }
    if (k === "ctrl+c") return open()
    if (k === "escape" || (k === "backspace" && screen === "Archive")) {
      if (screen === "Confirm rename") {
        set("Rename")
        return
      }
      if (screen === "Archive" && (dir() || text().length)) {
        task?.abort()
        note("")
        if (text().length) show([])
        else enter(dir().replace(/[^/]+\/$/, ""))
        choose(0)
        return
      }
      return open()
    }
    const step =
      k === "up" || (k === "k" && screen !== "Rename")
        ? -1
        : k === "down" || (k === "j" && screen !== "Rename")
          ? 1
          : screen === "Rename" && k === "ctrl+u"
            ? 0
            : pageStep(k, lines())
    if (step) return choose(clamp(index() + step, 0, entries().length - 1))
    if (screen === "Rename") {
      const name = names()[index()]
      if (k === "return") {
        set("Confirm rename")
        choose(0)
      } else if (k === "ctrl+u") change("")
      else if (k === "backspace") change(Array.from(name).slice(0, -1).join(""))
      else if (ch) change(name + ch)
      return
    }
    if (!item) return
    if (screen === "Places" && k === "B") return bookmark(item)
    if (screen === "Selected" && (k === " " || k === "space")) {
      p.toggle(item)
      if (!p.marks().size) open()
      else choose(Math.min(index(), p.marks().size - 1))
      return
    }
    if (k !== "return") return
    if (screen === "Places") {
      open()
      p.jump(item)
    }
    if (screen === "Clipboard") {
      p.stage({ ...batch, action: "copy" })
      open()
    }
    if (screen === "Confirm rename") {
      const plan = batch,
        values = names()
      open()
      p.perform("Renaming", () => bulkRename(plan, values))
    }
    if (screen === "Archive" && !text().length) {
      task?.abort()
      note("")
      if (item.endsWith("/")) {
        enter(item)
        choose(0)
      } else read(item)
    }
  }
  const hints = () => {
    switch (mode()) {
      case "Rename":
        return "↑↓ Choose   Ctrl+U Clear   Enter Preview   Esc Cancel"
      case "Confirm rename":
        return "Enter Apply all   Esc Edit   Ctrl+C Cancel"
      case "Places":
        return "Enter Visit   B Toggle bookmark   Esc Back"
      case "Selected":
        return "Space Remove   Esc Back"
      case "Clipboard":
        return "Enter Stage copies   pp Paste in tree   Esc Cancel"
      default:
        return "Enter Browse or read   Esc Up   Ctrl+C Close"
    }
  }
  const theme = () => ctx.theme
  const accent = () => theme().syntax.function
  function line(s: string, i: number) {
    if (mode() === "Rename" || mode() === "Confirm rename")
      return s + " → " + names()[i] + (i === index() && mode() === "Rename" ? "▏" : "")
    if (mode() === "Places") return (saved.paths.includes(s) ? "★ " : "  ") + s
    return mode() === "Archive" && !text().length ? s.slice(dir().length) : s
  }
  const Overlay = () => (
    <Show when={mode()}>
      <box
        position="absolute"
        top={1}
        left="3%"
        width="94%"
        paddingX={1}
        backgroundColor={theme().background.base}
        border
        borderColor={accent()}
      >
        <text fg={accent()} truncate>
          <b>{title() + "   " + (entries().length ? index() + 1 + "/" + entries().length : "")}</b>
        </text>
        <Show
          when={!help()}
          fallback={<text fg={theme().text.base}>↑↓ Move · Ctrl+D/U Half page · Ctrl+G Close help</text>}
        >
          <Index each={entries().slice(start(), start() + lines())}>
            {(item, i) => (
              <text
                truncate
                fg={start() + i === index() ? accent() : theme().text.base}
                onMouseDown={() => choose(start() + i)}
              >
                {(start() + i === index() ? "▶ " : "  ") + label(line(item(), start() + i))}
              </text>
            )}
          </Index>
        </Show>
        <text fg={theme().text.muted} truncate>
          {status() || hints()}
        </text>
      </box>
    </Show>
  )
  return { open, active: () => !!mode(), key, rename, bookmark, browse, exportFiles, importFiles, Overlay }
}
