import { RateLimit } from "./limits.js"
import { label } from "../common/files.js"
import type { Pull, Comparison, Discussion } from "../git/comparison.js"
import {
  api,
  invalidateViews,
  credential,
  remote,
  sameRevision,
  type Details,
  type Comment,
  type Graph,
  matchesComment,
} from "./pulls.js"

export const decisions = {
  COMMENT: "Comment",
  APPROVE: "Approve",
  REQUEST_CHANGES: "Request changes",
} as const
export type Decision = keyof typeof decisions
type Side = "LEFT" | "RIGHT"
export type ReviewPayload = {
  event: Decision
  commit_id: string
  body?: string
  comments: { path: string; body: string; line: number; side: Side; start_line?: number; start_side?: Side }[]
}

const access = "Sign in with gh or set GH_TOKEN with Pull requests write access"
const changed = "PR changed · close this review and refresh with r"
const unknown = "Delivery unknown · check the PR before retrying"
export class ReviewRejected extends Error {}

// Only a confirmed preview may invoke this closure. Keep the credential out
// of the draft and use the same principal for the final checks and POST.
async function checked(repo: Comparison, pull: Pull, event: Decision, signal: AbortSignal) {
  const slug = await remote(repo, signal)
  if (slug.toLowerCase() !== pull.slug.toLowerCase() || !Number.isSafeInteger(pull.number) || pull.number < 1)
    throw Error(changed)
  const token = await credential(signal)
  if (!token) throw Error(access)
  const client = await api(slug, signal, token)
  const path = "/pulls/" + pull.number
  const [{ value: user }, { value: latest }] = await Promise.all([
    client.read<{ login: string }>("/user"),
    client.read<Details>(path),
  ])
  if (!user.login || !latest.user?.login) throw Error(access)
  if (
    !sameRevision(pull, latest) ||
    repo.base !== label(latest.base.ref) ||
    pull.sameRepo !== (latest.head.repo?.full_name.toLowerCase() === slug.toLowerCase()) ||
    pull.branch !== label(latest.head.ref) ||
    pull.author !== latest.user.login
  )
    throw Error(changed)
  if (latest.state !== "open" || latest.merged) throw Error("This PR is closed or merged")
  if (event !== "COMMENT") {
    if (user.login.toLowerCase() === latest.user.login.toLowerCase())
      throw Error("On your own PR choose Comment")
    if (latest.draft) throw Error("Draft PR · choose Comment until it is ready for review")
  }
  async function post<T>(route: string, payload: unknown) {
    if (signal.aborted) throw new ReviewRejected("Cancelled before posting")
    invalidateViews()
    const response = await fetch("https://api.github.com/" + (route ? "repos/" + slug + route : "graphql"), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token,
        "User-Agent": "opencode-stargate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
      .finally(invalidateViews)
      .catch(() => {
        throw Error(unknown)
      })
    try {
      await client.observe(route ? "core" : "graphql", response)
    } catch (e) {
      if (e instanceof RateLimit) throw new ReviewRejected(e.message)
      throw Error(unknown)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if ([401, 403, 404].includes(response.status))
        throw new ReviewRejected("GitHub denied access · check Pull requests write permission")
      if (response.status === 400 || response.status === 422)
        throw new ReviewRejected(
          route.endsWith("/reviews")
            ? "Review rejected · check lines, verdict and pending reviews on GitHub"
            : "GitHub rejected this action · refresh and check permissions",
        )
      if (response.status === 409) throw new ReviewRejected(changed)
      throw Error(unknown)
    }

    return (await response.json().catch(() => null)) as T | null
  }
  return { login: user.login, client, path, post }
}
export async function reviewClient(repo: Comparison, pull: Pull, event: Decision, signal: AbortSignal) {
  const { login, path, post } = await checked(repo, pull, event, signal)
  return {
    login,
    async post(payload: ReviewPayload) {
      if (payload.commit_id !== pull.head || payload.event !== event) throw new ReviewRejected(changed)
      const result = await post<{
        id?: number
        user?: { login: string }
        commit_id?: string
        state?: string
      }>(path + "/reviews", payload)
      const expected = { COMMENT: "COMMENTED", REQUEST_CHANGES: "CHANGES_REQUESTED", APPROVE: "APPROVED" }[
        event
      ]
      if (
        !result?.id ||
        !Number.isSafeInteger(result.id) ||
        result.id < 1 ||
        result.user?.login !== login ||
        result.commit_id !== pull.head ||
        result.state !== expected
      )
        throw Error(unknown)
      return result.id
    },
  }
}

export const reactions = ["+1", "heart", "rocket", "eyes", "laugh", "hooray", "confused", "-1"]
export type Action =
  | { kind: "Reply"; body: string; commits?: string[] }
  | { kind: "React"; content: string }
  | { kind: "Resolve" | "Reopen" }
const stale = "Discussion changed · refresh with r"

// Read the exact target again, including sibling replies. A PR can have
// new feedback or a resolved thread without moving either Git revision.
export async function conversationClient(s: Comparison, q: Discussion, action: Action, signal: AbortSignal) {
  const p = s.pull!
  if (!p.discussion.includes(q) || q.id === "description") throw Error(stale)
  const { login, client, path, post } = await checked(s, p, "COMMENT", signal)
  const issue = "/issues/" + p.number + "/comments"
  const inline = !!q.path
  const list = inline ? path + "/comments" : q.state === "Comment" ? issue : path + "/reviews"
  const changing = action.kind === "Resolve" || action.kind === "Reopen"
  const [items, graph, commits] = await Promise.all([
    client.list<Comment>(list),
    changing ? client.read<Graph>("", p.number) : undefined,
    action.kind === "Reply" && action.commits?.length
      ? client.list<{ sha: string }>(path + "/commits", 3)
      : undefined,
  ])
  const item = items.find((c) => c.node_id === q.id)
  const valid = (id: number) => Number.isSafeInteger(id) && id > 0
  if (!item || !matchesComment(item, q) || !valid(item.id)) throw Error(stale)
  const root = item.in_reply_to_id ?? item.id
  if (inline) {
    const previous = p.discussion.filter((c) => c.thread === q.thread)
    const replies = items.filter((c) => (c.in_reply_to_id ?? c.id) === root)
    if (
      !valid(root) ||
      !replies.some((c) => c.id === root && c.node_id === q.thread) ||
      previous.length !== replies.length ||
      previous.some(
        (c) =>
          !matchesComment(
            replies.find((r) => r.node_id === c.id),
            c,
          ),
      )
    )
      throw Error(stale)
  }
  let route = "",
    payload: unknown
  let verify: (result: Receipt) => boolean
  if (action.kind === "Reply") {
    if (!action.body.trim() || action.body.length > 6000) throw Error("Write a reply of 1–6,000 characters")
    if (action.commits?.some((id) => !commits?.some((c) => c.sha === id)))
      throw Error("Commit not on this PR · keep the draft and refresh after pushing")
    route = inline ? path + "/comments/" + root + "/replies" : issue
    payload = { body: action.body }
    verify = (r) => r.body === action.body && (!inline || r.in_reply_to_id === root)
  } else if (action.kind === "React") {
    if (!reactions.includes(action.content) || (!inline && list !== issue))
      throw Error("Cannot react to this entry")
    route = (inline ? "/pulls" : "/issues") + "/comments/" + item.id + "/reactions"
    payload = { content: action.content }
    verify = (r) => r.content === action.content
  } else {
    const thread = graph?.value.data?.repository?.pullRequest?.reviewThreads.nodes.find(
      (t) => t.comments.nodes[0]?.id === q.thread,
    )
    const resolve = action.kind === "Resolve"
    if (
      !inline ||
      !thread?.id ||
      thread.isResolved === resolve ||
      q.state !== (resolve ? "Unresolved" : "Resolved")
    )
      throw Error(stale)
    if (!(resolve ? thread.viewerCanResolve : thread.viewerCanUnresolve))
      throw Error("GitHub does not allow this account to change this thread")
    const name = resolve ? "resolveReviewThread" : "unresolveReviewThread"
    payload = {
      query: "mutation($id:ID!){" + name + "(input:{threadId:$id}){thread{id isResolved}}}",
      variables: { id: thread.id },
    }
    verify = (r) => {
      const value = r.data?.[name]?.thread
      return value?.id === thread.id && value.isResolved === resolve
    }
  }
  return {
    login,
    target: JSON.stringify([p.slug, p.number, p.head, p.base, q.id, route, payload]),
    async send() {
      const result = await post<Receipt>(route, payload)
      if (
        !result ||
        result.errors?.length ||
        !verify(result) ||
        (route && (!valid(result.id) || result.user?.login !== login))
      )
        throw Error(unknown)
    },
  }
}
type Receipt = {
  id: number
  user?: { login: string }
  body?: string
  in_reply_to_id?: number
  content?: string
  errors?: unknown[]
  data?: Record<string, { thread?: { id: string; isResolved: boolean } }>
}
