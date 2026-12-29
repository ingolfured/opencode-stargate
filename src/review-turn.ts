import type { Context } from "@opencode/plugin/tui/context"
import type { SessionMessageInfo } from "@opencode/client"
import { label } from "./files.js"
import { digest, type Book, type Note, type ReviewRun } from "./review-feedback.js"
import { loadBook, writeBook } from "./review-store.js"

type End = { outcome: NonNullable<ReviewRun["outcome"]>; text: string }
export type Wait = "running" | "queued" | "missing"

// A TUI may have just restarted or be showing another session. Read the
// original session's durable history rather than assuming its cache is warm.
// Scan newest-first and keep only the last answer before the nearest idle
// boundary. A tool step, retry, commit or streamed answer never ends a turn.
export async function turnEnd(
  client: Context["client"],
  run: ReviewRun,
  signal: AbortSignal,
): Promise<End | Wait> {
  const sessionID = run.target
  const active = async () => !!(await client.session.active({ signal }))[sessionID]
  if (await active()) return "running"
  let cursor: string | undefined
  let end: End | undefined
  let last = false
  let matched = false
  for (let page = 0; page < 64; page++) {
    const result = await client.message.list(
      { sessionID, limit: 48, ...(cursor ? { cursor } : { order: "desc" }) },
      { signal },
    )
    for (const m of result.data) {
      if (m.type === "idle") {
        end = { outcome: m.outcome, text: "" }
        last = false
      } else if (
        m.type === "user" &&
        (run.messageID ? m.id === run.messageID : digest(m.text) === run.hash)
      ) {
        matched = true
        break
      } else if (end && !last && m.type === "assistant") {
        last = true
        if (m.finish === "stop" && !m.error && !m.retry) end.text = finalText(m)
      }
    }
    if (matched || !result.cursor.next) break
    cursor = result.cursor.next
  }
  if (await active()) return "running"
  if (matched && end) return end
  const inbox = await client.session.inbox.list({ sessionID }, { signal })
  if (
    inbox.some(
      (item) =>
        item.type === "user" &&
        (run.messageID ? item.id === run.messageID : digest(item.payload.text) === run.hash),
    )
  )
    return "queued"
  return "missing"
}
function finalText(m: Extract<SessionMessageInfo, { type: "assistant" }>) {
  return m.content
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("")
    .slice(-128 * 1024)
}

// Only accept unambiguous, explicit outcomes on numbered lines. Never
// interpret an arbitrary mention of a number, a code sample or a tool result.
export function reports(text: string) {
  const lines = new Map<number, Note["reply"]>()
  let fenced = false
  for (const raw of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const line = raw
      .trim()
      .replace(/^[-*•]\s+/, "")
      .replaceAll("**", "")
    const m = /^#([1-9]\d{0,6})\s+(addressed|open)\s*[-–—:]\s*(.+)$/i.exec(line)
    if (!m) continue
    const number = Number(m[1])
    const detail = label(m[3]).trim().slice(0, 500)
    lines.set(
      number,
      lines.has(number) || !detail
        ? undefined
        : { addressed: m[2].toLowerCase() === "addressed", text: detail },
    )
  }
  return lines
}

export function recordOutcome(b: Book, end: End) {
  const run = b.run!
  if (run.outcome) return
  run.outcome = end.outcome
  if (end.outcome !== "succeeded") return
  const results = reports(end.text)
  b.notes.forEach((n, i) => {
    if (n.sent !== run.id || n.status !== "sent") return
    const report = results.get(i + 1)
    if (!report) return
    n.reply = report
    if (report.addressed) n.status = "addressed"
  })
}
export async function finishRun(
  ctx: Context,
  dir: string,
  b: Book,
  signal: AbortSignal,
  acknowledge = false,
): Promise<Book | Wait> {
  if (!b.run || b.run.outcome) return b
  const stop = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  const result = await turnEnd(ctx.client, b.run, stop).catch((error) => {
    // If the session was removed, offer explicit recovery. Transport
    // failures never imply that the agent stopped.
    if (error?.status === 404) return "missing" as const
    throw error
  })
  stop.throwIfAborted()
  if (ctx.data.session.status(b.run.target) === "running") return "running"
  if (typeof result === "string" && !(result === "missing" && acknowledge)) return result
  const end: End = typeof result === "string" ? { outcome: "unknown", text: "" } : result
  try {
    return await writeBook(dir, b, (next) => recordOutcome(next, end))
  } catch (e) {
    // A second terminal may have picked up the very same idle event.
    const latest = await loadBook(dir, b.review)
    if (latest.run?.id === b.run.id && latest.run.outcome) return latest
    throw e
  }
}
