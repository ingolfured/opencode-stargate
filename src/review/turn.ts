import type { Context } from "@opencode/plugin/tui/context"
import type { SessionMessageInfo } from "@opencode/client"
import { stripVTControlCharacters } from "node:util"
import { label } from "../common/files.js"
import { gitReader } from "../git/status.js"
import {
  digest,
  replySource,
  threads,
  type Book,
  type Note,
  type ReviewRun,
  type TestResult,
} from "./feedback.js"
import { loadBook, writeBook } from "./store.js"

type End = { outcome: NonNullable<ReviewRun["outcome"]>; text: string; failures?: string[] }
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
      } else if (m.type === "user") {
        if (run.messageID ? m.id === run.messageID : digest(m.text) === run.hash) {
          matched = true
          break
        }
        // A crash may have lost the idle marker between prompts. Never
        // attribute a later answer or its test results to this review.
        end = undefined
      } else if (end && m.type === "assistant") {
        if (!last && m.finish === "stop" && !m.error && !m.retry) end.text = finalText(m)
        last = true
        observeFailures(end, m)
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

// A shell pipeline can exit zero after a failing test. Keep only recognizable
// runner summaries, never shell inputs or logs. A failure may precede a fix.
function observeFailures(end: End, message: Extract<SessionMessageInfo, { type: "assistant" }>) {
  for (const part of message.content) {
    if (part.type !== "tool" || !["shell", "bash"].includes(part.name)) continue
    const s = part.state
    if (s.status !== "completed" && s.status !== "error") continue
    for (const item of s.content ?? []) {
      if (item.type !== "text") continue
      const tail = stripVTControlCharacters(item.text.slice(-8192))
      const found = tail.match(
        /^(?:FAILED \((?:failures|errors)=[1-9]\d*(?:, \w+=\d+)*\)|(?:ℹ|#) fail [1-9]\d*|[= ]*(?:\d+ [a-z]+, )*[1-9]\d* (?:failed|errors?)(?:, \d+ [a-z]+)* in [\d.]+s[= ]*)\r?$/gm,
      )
      if (found)
        end.failures = [...found.map((line) => line.trim().slice(0, 120)), ...(end.failures ?? [])].slice(-12)
    }
  }
}

function* plainLines(text: string) {
  let fenced = false
  for (const raw of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      fenced = !fenced
      continue
    }
    if (!fenced) yield raw.trim().replace(/^[-*•]\s+/, "")
  }
}

// Store a single bounded report per handoff, independent of comment statuses.
// Preserve shell quoting and globs. Missing or incomplete reports never imply success.
export function testResults(text: string) {
  const results: TestResult[] = []
  for (const line of plainLines(text)) {
    const match = /^TEST (PASS|FAIL|BLOCKED|SKIP|NONE)\s*\|\s*(.+)$/i.exec(line)
    if (!match) continue
    const status = match[1].toUpperCase() as TestResult["status"]
    const detail = label(match[2]).trim()
    if (!detail || (status === "PASS" && !/\S\s+\|\s+\S/.test(detail))) continue
    results.push({ status, detail })
  }
  return results
}

// Only accept unambiguous, explicit outcomes on numbered lines. Never
// interpret an arbitrary mention of a number, a code sample or a tool result.
export function reports(text: string) {
  const lines = new Map<number, Note["reply"]>()
  for (const raw of plainLines(text)) {
    const line = raw.replaceAll("**", "")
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

// Public proposals have their own explicit format. Never promote a private
// status line, tool output or incomplete turn to a reply.
function proposals(text: string, commits: Set<string>) {
  const drafts = new Map<number, { body: string; commits: string[] } | undefined>()
  for (const line of plainLines(text)) {
    const m = /^REPLY #([1-9]\d{0,6})\s*\|\s*([^|]*)\|\s*(.*)$/.exec(line)
    if (!m) continue
    const key = Number(m[1]),
      ids = [...new Set(m[2].trim().split(/\s*,\s*/))],
      body = label(m[3]).trim()
    drafts.set(
      key,
      !drafts.has(key) &&
        body &&
        body.length <= 2000 &&
        ids.length <= 8 &&
        ids.every((id) => commits.has(id) && /^[a-f0-9]{40}$/.test(id))
        ? { body, commits: ids }
        : undefined,
    )
  }
  return drafts
}
export function recordOutcome(b: Book, end: End, commits = new Set<string>()) {
  const run = b.run!
  if (run.outcome) return
  run.outcome = end.outcome
  if (end.failures?.length) run.failures = end.failures
  const text = end.outcome === "succeeded" ? end.text : ""
  if (end.outcome === "succeeded") run.tests = testResults(text)
  const results = reports(text)
  const drafts = proposals(text, commits)
  const { roots } = threads(b)
  b.notes.forEach((n, i) => {
    if (n.sent !== run.id || n.status !== "sent") return
    const q = n.quote ?? roots.get(n.id)?.quote
    const draft = drafts.get(i + 1)
    const report = results.get(i + 1)
    if (q && q.id !== "description" && !n.analysis) {
      const previous = b.replies?.find((d) => d.id === q.id)
      if (!previous?.edited && b.delivery?.id !== q.id) {
        if (previous) b.replies = b.replies!.filter((d) => d !== previous)
        if (report?.addressed && draft)
          (b.replies ??= []).push({ id: q.id, source: replySource(q), ...draft })
      }
    }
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
  root?: string,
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
  const start = b.snapshot?.head
  let ids = ""
  if (
    root &&
    end.outcome === "succeeded" &&
    end.text.includes("REPLY #") &&
    start &&
    /^[a-f0-9]{40}$/.test(start)
  ) {
    ids = await gitReader(root, signal)(
      "log",
      "--format=%H",
      "--ancestry-path",
      "-256",
      start + "..HEAD",
      "--",
    ).catch(() => "")
    signal.throwIfAborted()
  }
  try {
    return await writeBook(dir, b, (next) => recordOutcome(next, end, new Set(ids.trim().split("\n"))))
  } catch (e) {
    // A second terminal may have picked up the very same idle event.
    const latest = await loadBook(dir, b.review)
    if (latest.run?.id === b.run.id && latest.run.outcome) return latest
    throw e
  }
}
