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
  const cmd = ["vim", "+" + line, "--", file]
  const runtime = (globalThis as { Bun?: Runtime }).Bun
  const cwd = dirname(file)
  async function external() {
    await props.ctx.renderer.suspend()
    try {
      return await new Promise<number>((resolve, reject) => {
        const p = spawn(cmd[0], cmd.slice(1), { cwd, stdio: "inherit" })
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
        child = runtime.spawn(cmd, {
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
      } catch {
        /* Launch failed before a PTY was obtained. */
      }
    }
    if (closed) return
    const status = await (child ? child.exited : external())
    if (!closed) props.done(status ? "Vim exited with code " + status : "Back from Vim")
  }
  onMount(() => {
    props.attach(term)
    const timer = setTimeout(
      () =>
        start().catch(() => {
          if (!closed) props.done("Cannot start Vim · check PATH")
        }),
      30,
    )
    onCleanup(() => clearTimeout(timer))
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
      onData={(bytes) => child?.terminal.write(bytes)}
      onTerminalResize={(cols, rows) => {
        if (cols && rows) child?.terminal.resize(cols, rows)
      }}
    />
  )
}
