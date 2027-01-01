import { spawn } from "node:child_process"
import { homedir } from "node:os"
import { api, credential } from "./pulls.js"

// gh owns device authorization and credential storage. Pipes keep it out of
// the TUI's stdin and prevent prompts about changing Git or uploading keys.
export async function login(signal: AbortSignal, display: (code: string) => void) {
  signal.throwIfAborted()
  const result = await new Promise<"missing" | "failed" | "done">((resolve) => {
    const child = spawn("gh", ["auth", "login", "--hostname", "github.com", "--web"], {
      cwd: homedir(),
      env: {
        ...process.env,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
        NO_COLOR: "1",
        GH_DEBUG: "",
      },
      signal,
      stdio: ["ignore", "ignore", "pipe"],
    })
    // If an incompatible CLI does not supply a usable code, offer manual
    // login promptly instead of leaving the user waiting for device expiry.
    const startup = setTimeout(() => child.kill(), 25000)
    // Node 26.4 can keep spawn's built-in timeout alive after ENOENT.
    // Own both timers so a missing CLI or cancellation releases them too.
    const expiry = setTimeout(() => child.kill(), 900000)
    function clearTimers() {
      clearTimeout(startup)
      clearTimeout(expiry)
    }
    child.once("error", clearTimers)
    child.once("close", clearTimers)
    // Never forward CLI output, errors or arbitrary URLs to the renderer.
    let tail = ""
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      tail = (tail + chunk).slice(-1024)
      const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\s/i.exec(tail)
      if (code && !signal.aborted) {
        clearTimeout(startup)
        display(code[1])
        tail = ""
      }
    })
    child.once("error", (e: NodeJS.ErrnoException) => resolve(e.code === "ENOENT" ? "missing" : "failed"))
    child.once("close", (code) => resolve(code === 0 ? "done" : "failed"))
  })
  signal.throwIfAborted()
  if (result === "done" && !(await credential(signal))) return "failed"
  return result
}

type Quota = { limit: number; remaining: number; reset: number }
type Usage = { resources?: { core?: Quota; search?: Quota; graphql?: Quota } }

function row(label: string, quota?: Quota) {
  if (
    !quota ||
    ![quota.limit, quota.remaining, quota.reset].every(Number.isSafeInteger) ||
    quota.limit <= 0 ||
    quota.remaining < 0 ||
    quota.remaining > quota.limit ||
    quota.reset <= 0 ||
    quota.reset > 8640000000000
  )
    return label.padEnd(17) + "Unavailable"
  const reset = new Date(quota.reset * 1000).toTimeString().slice(0, 8)
  return (
    label.padEnd(15) +
    quota.remaining.toLocaleString("en-US").padStart(6) +
    " / " +
    quota.limit.toLocaleString("en-US").padEnd(7) +
    "     " +
    reset
  )
}

// A snapshot on explicit request only. Read the balance last so it includes
// any identity lookup. Only display data can reuse a previous /user result.
export async function accountInfo(signal: AbortSignal) {
  const client = await api("", signal)
  const { authenticated } = client
  if (authenticated && !client.displayLogin()) await client.read("/user").catch(() => undefined)
  signal.throwIfAborted()
  const usage = await client.read<Usage>("/rate_limit").then(
    (result) => result.value?.resources,
    () => undefined,
  )
  signal.throwIfAborted()
  const login = client.displayLogin()
  const source = process.env.GH_TOKEN ? "GH_TOKEN" : process.env.GITHUB_TOKEN ? "GITHUB_TOKEN" : "GitHub CLI"
  return {
    authenticated,
    body: [
      authenticated
        ? (login ? "@" + login : "Username unavailable") + "  ·  " + source
        : "Signed out  ·  Shared public limit",
      "",
      "                  Remaining       Resets (local)",
      row("Requests", usage?.core),
      row("PR searches", usage?.search),
      ...(authenticated && usage?.graphql?.limit ? [row("GraphQL points", usage.graphql)] : []),
    ].join("\n"),
  }
}
