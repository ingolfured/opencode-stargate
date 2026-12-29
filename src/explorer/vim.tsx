import { spawn } from "node:child_process"
import { dirname } from "node:path"
import type { Context } from "@opencode/plugin/tui/context"
import { EmbeddedTerminalRenderable } from "@opentui/core"
import { extend } from "@opentui/solid"
import { onCleanup, onMount } from "solid-js"

declare module "@opentui/solid" {
  interface OpenTUIComponents {
    stargateTerminal: typeof EmbeddedTerminalRenderable
  }
}
extend({ stargateTerminal: EmbeddedTerminalRenderable })

interface Terminal {
  write(data: Uint8Array): void
  close(): void
  resize(cols: number, rows: number): void
}
interface Child {
  terminal: Terminal
  exited: Promise<number>
  kill(): void
}
type Runtime = {
  Terminal?: unknown
  spawn: (
    command: string[],
    options: {
      terminal: { cols: number; rows: number; data: (term: Terminal, data: Uint8Array) => void }
      cwd: string
      env: NodeJS.ProcessEnv
    },
  ) => Child
}
export type Edit = { file: string; line: number }

// Only the embedded editor inherits OpenCode's palette. Keep the user's
// bindings, filetype plugins and editor settings, and never write a vimrc.
function vimTheme({ syntax, text, background, diff }: Context["theme"]) {
  type Color = typeof text.base
  const hex = (color: Color) =>
    "#" +
    color
      .toInts()
      .slice(0, 3)
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  const hi = (group: string, fg: Color, bg?: Color) =>
    "highlight " + group + " gui=NONE guifg=" + hex(fg) + " guibg=" + (bg ? hex(bg) : "NONE")
  return [
    "set termguicolors number cursorline showmode",
    "syntax enable",
    hi("Normal", text.base, background.base),
    hi("EndOfBuffer", text.muted, background.base),
    hi("LineNr", text.muted, background.base),
    hi("CursorLineNr", syntax.function, background.raised.base),
    "highlight CursorLine gui=NONE guifg=NONE guibg=" + hex(background.raised.base),
    hi("Visual", text.base, background.selection),
    hi("Search", background.base, syntax.number),
    hi("StatusLine", text.base, background.raised.max),
    hi("ModeMsg", syntax.keyword),
    hi("Comment", syntax.comment),
    hi("Constant", syntax.number),
    hi("String", syntax.string),
    hi("Identifier", syntax.variable),
    hi("Function", syntax.function),
    hi("Statement", syntax.keyword),
    hi("Operator", syntax.operator),
    hi("Delimiter", syntax.punctuation),
    hi("Type", syntax.type),
    hi("PreProc", syntax.keyword),
    hi("Special", syntax.function),
    hi("DiffAdd", diff.text.added, diff.background.added),
    hi("DiffDelete", diff.text.removed, diff.background.removed),
  ].join(" | ")
}

export function Vim(props: {
  ctx: Context
  edit: Edit
  attach: (term?: EmbeddedTerminalRenderable) => void
  done: (msg: string) => void
}) {
  let term: EmbeddedTerminalRenderable,
    child: Child | undefined,
    closed = false
  const { file, line } = props.edit
  const command = (...args: string[]) => ["vim", "--cmd", "set nomodeline", ...args, "+" + line, "--", file]
  const pending: Uint8Array[] = []
  const runtime = (globalThis as { Bun?: Runtime }).Bun
  const cwd = dirname(file)
  async function external() {
    await props.ctx.renderer.suspend()
    try {
      return await new Promise<number>((resolve, reject) => {
        const [name, ...args] = command()
        const p = spawn(name, args, { cwd, stdio: "inherit" })
        p.on("error", reject)
        p.on("exit", (code) => resolve(code ?? 1))
      })
    } finally {
      await props.ctx.renderer.resume()
    }
  }
  async function start() {
    if (closed) return
    if (runtime?.Terminal && process.platform !== "win32" && props.ctx.options.embeddedVim !== false) {
      try {
        child = runtime.spawn(command("-c", vimTheme(props.ctx.theme)), {
          cwd,
          env: { ...process.env, TERM: "xterm-256color" },
          terminal: {
            cols: Math.max(10, term.width),
            rows: Math.max(3, term.height),
            data(_, bytes) {
              if (!closed) term.write(bytes)
            },
          },
        })
        for (const bytes of pending) child.terminal.write(bytes)
        pending.length = 0
      } catch {
        /* Launch failed before a PTY was obtained. */
      }
    }
    if (closed) return
    const status = await (child ? child.exited : external())
    if (!closed) props.done(status ? "Vim exited with code " + status : "")
  }
  onMount(() => {
    props.attach(term)
    // OpenTUI only paints a terminal's hardware cursor while it has focus.
    term.focus()
    // A frame already in progress can fire before this pane is laid out.
    // Starting Vim at the placeholder size can strand it at "-- More --".
    const renderer = props.ctx.renderer
    let retried = false
    const launch = () => {
      if (closed) return
      if (!retried && (term.width < 2 || term.height < 2)) {
        retried = true
        renderer.once("frame", launch)
        renderer.requestRender()
        return
      }
      void start().catch(() => {
        if (!closed) props.done("Cannot start Vim · check PATH")
      })
    }
    renderer.once("frame", launch)
    onCleanup(() => renderer.off("frame", launch))
  })
  onCleanup(() => {
    closed = true
    props.attach(undefined)
    if (child) {
      child.terminal.close()
      child.kill()
    }
  })
  return (
    <stargateTerminal
      ref={(el) => (term = el)}
      width="100%"
      height="100%"
      transparentBackground={true}
      onData={(bytes) => {
        if (child) child.terminal.write(bytes)
        else if (!closed) pending.push(bytes.slice())
      }}
      onTerminalResize={(cols, rows) => {
        if (cols && rows) child?.terminal.resize(cols, rows)
      }}
    />
  )
}
