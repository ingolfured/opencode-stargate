import { label } from "../common/files.js"
import { detail, type Comparison, type Discussion, type Pull } from "../git/comparison.js"
import {
  conversationClient,
  type Action,
  reviewClient,
  ReviewRejected,
  type Decision,
  type ReviewPayload,
} from "../github/reviews.js"
import {
  anchor,
  pullSource,
  protectedFile,
  sourceLines,
  type GitHubDraft,
  type PublicComment,
  type Book,
} from "./feedback.js"

export type PreviewReview = { login: string; target: string; payload: ReviewPayload }
type Save = (change: (book: Book) => void) => Promise<void>

export const blankDraft = (p: Pull): GitHubDraft => ({ head: p.head, base: p.base, body: "", comments: [] })
export const staleDraft = (d: GitHubDraft, p: Pull) => d.head !== p.head || d.base !== p.base
export function draftLocation(c: PublicComment) {
  const a = c.anchor
  return (
    label(c.file) +
    (a ? " · " + a.side + " " + a.first + (a.first === a.last ? "" : "–" + a.last) : " · file summary")
  )
}

// A refreshed head can retain a draft only after the reviewer explicitly
// rechecks it. Never guess a new line number or silently move a comment.
export async function validateAnchors(s: Comparison, d: GitHubDraft, signal: AbortSignal) {
  const files = new Map(s.files.map((f) => [f.file, f]))
  const cache = new Map<string, ReturnType<typeof sourceLines>>()
  for (const c of d.comments) {
    signal.throwIfAborted()
    const f = files.get(c.file)
    if (!f || protectedFile(f) || label(c.file) !== c.file) throw Error("Recheck file · " + label(c.file))
    const a = c.anchor
    if (!a) continue
    let lines = cache.get(f.file)
    if (!lines) {
      const patch = await detail(s, f, false, signal)
      lines = sourceLines(patch.text)
      cache.set(f.file, lines)
    }
    const start = lines.findIndex((l) => l.side === a.side && l.line === a.first)
    if (
      start < 0 ||
      a.first < 1 ||
      a.last < a.first ||
      JSON.stringify(anchor(lines, start, start + a.last - a.first)) !== JSON.stringify(a)
    )
      throw Error("Moved lines · replace comment on " + draftLocation(c))
  }
}

export function missingSummary(d: GitHubDraft, event: Decision) {
  if (d.body.trim()) return
  if (event === "REQUEST_CHANGES") return "Add a summary explaining the changes requested"
  if (event === "COMMENT" && !d.comments.length) return "Add a summary or a comment first"
}

// An allowlist is intentional. Agent notes, excerpts, git metadata and
// OpenCode messages must never be serialized into the public review.
export function reviewPayload(p: Pull, d: GitHubDraft, event: Decision): ReviewPayload {
  if (d.sending) throw Error("Delivery unknown · check GitHub first")
  if (staleDraft(d, p)) throw Error("PR changed · recheck your draft with u")
  const missing = missingSummary(d, event)
  if (missing) throw Error(missing)
  const summary = [d.body.trim()]
  const comments: ReviewPayload["comments"] = []
  for (const c of d.comments) {
    const a = c.anchor,
      body = c.body.trim()
    if (!body) throw Error("Remove empty comments")
    if (!a) {
      // The reviews endpoint has no file target. Include file notes in the
      // visible Markdown body, never attach them to a fabricated first line.
      const fence = "`".repeat(Math.max(0, ...Array.from(c.file.matchAll(/`+/g), (m) => m[0].length)) + 1)
      summary.push(fence + " " + c.file + " " + fence + "\n\n" + body)
      continue
    }
    const side = a.side === "old" ? "LEFT" : "RIGHT"
    comments.push({
      path: c.file,
      body,
      side,
      line: a.last,
      ...(a.first !== a.last ? { start_line: a.first, start_side: side } : {}),
    })
  }
  let body = summary.filter(Boolean).join("\n\n")
  if (!body && event === "COMMENT") {
    body = comments.length === 1 ? "Please see my inline comment." : "Please see my inline comments."
  }
  if (body.length > 60000 || comments.length > 100)
    throw Error("Split this review · 100 inline comments or 60,000 summary characters maximum")
  return { event, commit_id: p.head, ...(body ? { body } : {}), comments }
}

export async function prepareReview(
  s: Comparison,
  d: GitHubDraft,
  event: Decision,
  signal: AbortSignal,
): Promise<PreviewReview> {
  const p = s.pull!
  const payload = reviewPayload(p, d, event)
  await validateAnchors(s, d, signal)
  const { login } = await reviewClient(s, p, event, signal)
  return { login, target: pullSource(p), payload }
}

export async function publishReview(
  s: Comparison,
  d: GitHubDraft,
  preview: PreviewReview,
  save: Save,
  signal: AbortSignal,
) {
  const p = s.pull!,
    { login, payload } = preview
  if (
    pullSource(p) !== preview.target ||
    JSON.stringify(reviewPayload(p, d, payload.event)) !== JSON.stringify(payload)
  )
    throw Error("Preview changed · preview again")
  const client = await reviewClient(s, p, payload.event, signal)
  if (client.login !== login) throw Error("GitHub account changed · preview again")
  signal.throwIfAborted()
  // Reserve the local revision before the one external write. On an
  // interruption the next window sees an unresolved delivery, never a retry.
  await save((b) => {
    b.github = { ...d, sending: { login, event: payload.event } }
  })
  let id: number
  try {
    id = await client.post(payload)
  } catch (e) {
    if (e instanceof ReviewRejected)
      await save((b) => {
        b.github = d
      })
    throw e
  }
  await save((b) => {
    delete b.github
    b.published = { id, head: p.head, login, event: payload.event }
  })
  return id
}

// Recovery only updates the local receipt. Retrying always requires a new
// preview and a separate confirmation, even after a connection failure.
export function settleAction(b: Book, posted: boolean) {
  const d = b.delivery!
  if (posted && d.kind === "Reply") b.replies = b.replies?.filter((r) => r.id !== d.id)
  delete b.delivery
}
export type ActionPreview = { login: string; target: string; action: Action }
export async function publishAction(
  s: Comparison,
  q: Discussion,
  preview: ActionPreview,
  save: Save,
  signal: AbortSignal,
) {
  const { login, target, action } = preview
  const client = await conversationClient(s, q, action, signal)
  if (client.login !== login || client.target !== target)
    throw Error("GitHub account or target changed · preview again")
  signal.throwIfAborted()
  await save((b) => {
    if (b.delivery) throw Error("Check the previous delivery first")
    b.delivery = { id: q.id, kind: action.kind, login, author: q.author }
  })
  try {
    await client.send()
  } catch (error) {
    if (error instanceof ReviewRejected) await save((b) => settleAction(b, false))
    throw error
  }
  await save((b) => settleAction(b, true))
}
