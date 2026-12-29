import { execFile } from "node:child_process"
import { join, isAbsolute } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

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
