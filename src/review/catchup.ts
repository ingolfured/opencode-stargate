import type { Comparison, Pull } from "../git/comparison.js"
import { digest } from "./feedback.js"

export type Seen = { head: string; messages: string[]; files: Record<string, string>; status: string }
export function fingerprint(s: Comparison, p: Pull): Seen {
  return {
    head: p.head,
    messages: p.discussion
      .slice(0, 500)
      .map((q) => digest(JSON.stringify([q.id, q.state, q.body, q.line, q.path]))),
    files: Object.fromEntries(
      s.files
        .slice(0, 500)
        .map((f) => [
          digest(f.file),
          digest(
            JSON.stringify([
              f.status,
              f.newID,
              f.patch && f.patch.length > 64000 ? digest(f.patch) : f.patch,
              f.additions,
              f.deletions,
              ...(f.previous ? [f.previous] : []),
            ]),
          ),
        ]),
    ),
    status: [p.ci, p.approvals, p.merge].join(" · "),
  }
}
export function changes(s: Comparison, p: Pull, now: Seen, last?: Seen) {
  const prior = new Set(last?.messages)
  const files = s.files.slice(0, 500).filter((f) => now.files[digest(f.file)] !== last?.files[digest(f.file)])
  const messages = p.discussion.slice(0, 500).filter((_, i) => !prior.has(now.messages[i]))
  const incomplete = [...p.incomplete]
  if (p.discussion.length > 500 || s.files.length > 500) incomplete.push("first 500 tracked")
  return {
    files,
    messages,
    summary: [
      last ? last.head.slice(0, 8) + " → " + p.head.slice(0, 8) : "First visit · current PR",
      last && last.status !== now.status ? "Previously " + last.status : "",
      now.status,
      files.length + " changed or new · " + messages.length + " new or updated messages",
      last && s.files.length <= 500
        ? Object.keys(last.files).filter((k) => !(k in now.files)).length + " files no longer listed"
        : "",
      incomplete.length ? "Partial · " + incomplete.join(", ") : "",
    ]
      .filter(Boolean)
      .join("\n"),
  }
}
