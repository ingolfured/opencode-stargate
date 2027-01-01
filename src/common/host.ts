import { execFile, spawn } from "node:child_process"
import { realpath } from "node:fs/promises"
import { hostname } from "node:os"
import { isAbsolute } from "node:path"
import { promisify } from "node:util"
import type { KeyEvent } from "@opentui/core"
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { inside, version } from "./files.js"
const run = promisify(execFile)

export type Props = {
  ctx: Context
  panel: Pick<PanelInput, "width" | "focused" | "close"> & { readonly sessionID?: string }
  github?: boolean
  linkedPR?: string
  switchView: (to?: "github" | "review", link?: string) => void
}
export function locationFor(ctx: Context, sessionID?: string) {
  // Wait for OpenCode to resolve Home. Its launch default can differ after /cd.
  return sessionID ? ctx.data.session.get(sessionID)?.location : ctx.location
}

export const isToggleKey = (e: KeyEvent, key = "e") =>
  e.name === key && (e.meta || e.option) && !e.ctrl && !e.shift && !e.super && !e.hyper

export async function local(ctx: Context) {
  if (ctx.location?.workspaceID || process.argv.some((v) => v === "--server" || v.startsWith("--server=")))
    return false
  const server = await ctx.client.server.info()
  if (server.hostname !== hostname()) return false
  try {
    process.kill(server.pid, 0)
    return true
  } catch {
    return false
  }
}

export async function openInDefaultApp(file: string, root: string, signal?: AbortSignal) {
  if (!isAbsolute(file) || !inside(root, file)) throw Error("Outside the browsing root")
  await version(file)
  const target = await realpath(file)
  if (!inside(root, target)) throw Error("Outside the browsing root")

  signal?.throwIfAborted()
  return launch(target)
}

export function openGitHubPage(install: boolean) {
  // Never open a URL printed by a subprocess or supplied by a repository.
  return launch(install ? "https://cli.github.com/" : "https://github.com/login/device")
}

async function launch(target: string) {
  const windows = process.platform === "win32"
  const command = windows ? "powershell.exe" : process.platform === "darwin" ? "open" : "xdg-open"
  // Pass the Windows path as data. Shell metacharacters in filenames are literal.
  const args = windows
    ? [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Start-Process -FilePath $env:STARGATE_OPEN_PATH -ErrorAction Stop",
      ]
    : [target]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      env: windows ? { ...process.env, STARGATE_OPEN_PATH: target } : process.env,
    })
    child.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT" ? Error(command + " is unavailable") : Error("Could not launch " + command),
      )
    })
    child.once("exit", (code) => {
      if (code === 0) resolve()
      else reject(Error("The system could not open this file. Check its default app."))
    })
    child.unref()
  })
}

function clipboard(write: boolean, mime?: string) {
  switch (process.platform) {
    case "darwin":
      return [write ? "pbcopy" : "pbpaste"]
    case "win32":
      return write ? ["clip.exe"] : ["powershell.exe", "-NoProfile", "-Command", "Get-Clipboard -Raw"]
    default:
      return process.env.WAYLAND_DISPLAY
        ? write
          ? ["wl-copy", ...(mime ? ["--type", mime] : [])]
          : ["wl-paste", "--no-newline", ...(mime ? ["--type", mime] : [])]
        : ["xclip", "-selection", "clipboard", write ? "-in" : "-out", ...(mime ? ["-target", mime] : [])]
  }
}
export async function copy(text: string, mime?: string) {
  const [cmd, ...args] = clipboard(true, mime)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"], timeout: 3000 })
    child.on("error", reject)
    child.stdin.on("error", reject)
    child.on("exit", (code) => (code === 0 ? resolve() : reject(Error("Clipboard unavailable"))))
    child.stdin.end(text)
  })
}
export async function paste(mime?: string) {
  const [cmd, ...args] = clipboard(false, mime)
  return (await run(cmd, args, { timeout: 3000, maxBuffer: 1024 * 1024 })).stdout
}

export async function submit(ctx: Context, id: string, dir: string, text: string) {
  const active = ctx.ui.router.current()
  if (
    active.type !== "session" ||
    active.sessionID !== id ||
    ctx.ui.panel.current()?.sessionID !== id ||
    ctx.data.session.get(id)?.location.directory !== dir
  )
    throw Error("Session changed")
  if (!text.trim()) throw Error("Empty message")
  await deliver(ctx, id, text)
}

// Create only on an explicit send. If delivery fails, a manual retry from
// the same view should address the same session, after rechecking its location.
export function homeSender(ctx: Context, dir: string, active: () => boolean) {
  let target: string | undefined
  function check() {
    const location = ctx.location
    if (!active() || !location || location.workspaceID || location.directory !== dir)
      throw Error("Location changed")
  }
  return async (text: string) => {
    if (!text.trim()) throw Error("Empty message")
    check()
    const model = ctx.ui.model.current()
    const session = target
      ? await ctx.client.session.get({ sessionID: target })
      : await ctx.client.session.create({
          location: { directory: dir },
          model: model && { providerID: model.providerID, id: model.modelID, variant: model.variant },
        })
    check()
    if (!session.id || (target && target !== session.id) || session.location.directory !== dir)
      throw Error("Session changed")
    target = session.id
    await deliver(ctx, target, text)
    return target
  }
}

async function deliver(ctx: Context, id: string, text: string) {
  const received = await ctx.client.session.prompt({ sessionID: id, text })
  if (received?.sessionID !== id) throw Error("No confirmation")
}
