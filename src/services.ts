import { execFile, spawn } from "node:child_process"
import { realpath } from "node:fs/promises"
import { hostname } from "node:os"
import { join, isAbsolute } from "node:path"
import { promisify } from "node:util"
import type { Context } from "@opencode/plugin/tui/context"
import { inside, version } from "./files.js"
const run = promisify(execFile)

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

export type GitState = { branch: string; status: Map<string, string>; note: string }
const fetching = new Map<string, Promise<string>>()
const fetched = new Map<string, number>()
export function gitReader(
  directory: string,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = {},
  input?: Buffer,
) {
  return async (...args: string[]) => {
    const processResult = run(
      "git",
      ["--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args],
      {
        cwd: directory,
        timeout: 10000,
        signal,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "false",
          SSH_ASKPASS: "false",
          GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
          ...env,
        },
      },
    )
    if (input) {
      processResult.child.stdin?.on("error", () => {}).end(input)
    }
    return (await processResult).stdout
  }
}

export async function fetchRemote(top: string, remote: string, signal: AbortSignal, force: boolean) {
  const git = gitReader(top, signal)
  const url = await git("remote", "get-url", "--", remote).catch(() => "")
  if (!url) return { note: "" }
  const key = JSON.stringify([top, remote, url])
  let active = fetching.get(key)
  if (!active && !force && (fetched.get(key) ?? 0) > performance.now()) {
    return { note: "Fetched · cached" }
  }
  if (!active) {
    fetched.delete(key)
    active = git("fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--", remote)
      .then(
        () => {
          if (fetched.size >= 32) fetched.delete(fetched.keys().next().value!)
          fetched.set(key, performance.now() + 30000)
          return "Fetched"
        },
        () => "Fetch failed · cached",
      )
      .finally(() => fetching.delete(key))
    fetching.set(key, active)
  }
  return { note: "Fetching…", active }
}

export async function refreshGit(
  directory: string,
  signal: AbortSignal,
  update: (g: GitState) => void,
  fetch: boolean | "force" = true,
) {
  const git = gitReader(directory, signal)
  try {
    const top = (await git("rev-parse", "--show-toplevel")).trimEnd()
    if (!isAbsolute(top)) return
    const read = async (note: string) => {
      let branch = ""
      const status = new Map<string, string>()
      try {
        const data = await git(
          "status",
          "-b",
          "-z",
          "--porcelain",
          "--no-renames",
          "--untracked-files=normal",
        )
        const records = data.split("\0")
        branch = records[0].slice(3)
        for (let i = 1; i < records.length; i++) {
          const row = records[i]
          if (row) status.set(join(top, row.slice(3)), row.slice(0, 2).trim().slice(-1))
          if (i % 1024 === 0) {
            await new Promise<void>((resolve) => setImmediate(resolve))
            if (signal.aborted) return
          }
        }
      } catch {
        note = "Status incomplete"
      }
      if (!signal.aborted) update({ branch: branch.replace(/\.\.\.[^\s]+/, ""), status, note })
    }
    if (!fetch) {
      await read("")
      return
    }
    const branch = (await git("branch", "--show-current")).trim()
    const remote =
      (await git("config", "--get", "branch." + branch + ".remote").catch(() => "")).trim() || "origin"
    const request = await fetchRemote(top, remote, signal, fetch === "force")
    await read(request.note)
    if (request.active) {
      const note = await request.active
      if (!signal.aborted) await read(note)
    }
  } catch {
    if (!signal.aborted) update({ branch: "", status: new Map(), note: "" })
  }
}

export async function openInDefaultApp(file: string, root: string, signal?: AbortSignal) {
  if (!isAbsolute(file) || !inside(root, file)) throw Error("Outside the browsing root")
  await version(file)
  const target = await realpath(file)
  if (!inside(root, target)) throw Error("Outside the browsing root")

  signal?.throwIfAborted()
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

function clipboard(write: boolean) {
  switch (process.platform) {
    case "darwin":
      return [write ? "pbcopy" : "pbpaste"]
    case "win32":
      return write ? ["clip.exe"] : ["powershell.exe", "-NoProfile", "-Command", "Get-Clipboard -Raw"]
    default:
      return process.env.WAYLAND_DISPLAY
        ? write
          ? ["wl-copy"]
          : ["wl-paste", "--no-newline"]
        : ["xclip", "-selection", "clipboard", write ? "-in" : "-out"]
  }
}
export async function copy(text: string) {
  const [cmd, ...args] = clipboard(true)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"], timeout: 3000 })
    child.on("error", reject)
    child.stdin.on("error", reject)
    child.on("exit", (code) => (code === 0 ? resolve() : reject(Error("Clipboard unavailable"))))
    child.stdin.end(text)
  })
}
export async function paste() {
  const [cmd, ...args] = clipboard(false)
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
