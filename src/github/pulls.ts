import { budget, RateLimit } from "./limits.js"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { clean, label } from "../common/files.js"
import { gitReader } from "../git/status.js"
import {
  sensitive,
  type Discussion,
  type Pull,
  type Change,
  type Comparison,
  type Repo,
} from "../git/comparison.js"

type User = { user?: { login: string } }
type Summary = User & {
  number: number
  title: string
  head: { sha: string; ref: string; repo?: { full_name: string } }
  base?: { sha: string }
}
export type Details = Summary & {
  body?: string
  commits?: number
  comments?: number
  review_comments?: number
  draft?: boolean
  state: string
  merged: boolean
  changed_files: number
  mergeable: boolean | null
  base: { sha: string; ref: string }
}
type File = {
  sha?: string
  filename: string
  previous_filename?: string
  additions: number
  deletions: number
  patch?: string
  status: string
}
export type Comment = User & {
  created_at?: string
  submitted_at?: string
  id: number
  node_id: string
  body?: string
  state?: string
  path?: string
  line?: number
  side?: string
  in_reply_to_id?: number
}
type Thread = {
  id: string
  isResolved: boolean
  viewerCanResolve: boolean
  viewerCanUnresolve: boolean
  comments: { nodes: { id: string }[] }
}
export type Graph = {
  data?: {
    repository?: { pullRequest?: { reviewThreads: { nodes: Thread[]; pageInfo: { hasNextPage: boolean } } } }
  }
}
type Result = { check_runs: { status: string; conclusion?: string }[]; total_count: number }
const author = (c: User) => label(c.user?.login || "unknown")

// Resolve a local GitHub.com remote only. Never use a remote or an API
// response as the HTTP origin, or pass its credentials to the network.
export function slugOf(url: string) {
  const match =
    /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)\/?$/i.exec(
      url.trim(),
    )
  const slug = match?.[1].replace(/\.git$/i, "")
  if (!slug || /\/\.*$/.test(slug)) throw Error("A github.com Git remote is required")
  return slug
}
export async function remote(repo: Repo, signal: AbortSignal) {
  const url = await gitReader(repo.root, signal)("remote", "get-url", "--", repo.remote).catch(() => "")
  signal.throwIfAborted()
  return slugOf(url)
}
export function pullNumber(query: string, slug: string) {
  const link = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(query)
  if (link && link[1].toLowerCase() !== slug.toLowerCase()) throw Error("Choose a PR in " + slug)
  const number = Number(link?.[2] ?? /^#?(\d+)$/.exec(query)?.[1])
  if (Number.isSafeInteger(number) && number > 0) return number
}

export function pullChoices(query: string, items: string[], slug?: string) {
  const q = query.trim().toLowerCase()
  const matches = items.filter((item) => item.toLowerCase().includes(q))
  if (slug && q.startsWith("https://")) {
    try {
      const id = pullNumber(q, slug)
      return id ? ["#" + id + "  Open from URL"] : []
    } catch {
      // Enter reports a different repository without opening it.
      return []
    }
  }
  const id = /^#?\d+$/.test(q) ? pullNumber(q, "") : undefined
  if (!id) return matches
  const exact = items.find((item) => item.startsWith("#" + id + " "))
  const direct = exact ?? "#" + id + "  Open by number"
  const other = matches.filter((item) => item !== exact)
  return exact || q.startsWith("#") ? [direct, ...other] : [...other, direct]
}

export async function credential(signal: AbortSignal) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (token) return token
  const login = await promisify(execFile)("gh", ["auth", "token", "--hostname", "github.com"], {
    signal,
    timeout: 2000,
    maxBuffer: 8192,
  }).catch(() => undefined)
  signal.throwIfAborted()
  return login?.stdout.trim()
}
const threadQuery =
  "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){pageInfo{hasNextPage} nodes{id isResolved viewerCanResolve viewerCanUnresolve comments(first:1){nodes{id}}}}}}}"
const unavailable = "GitHub unavailable · r to retry"
// Only browsing opts into conditional GETs. Verification and writes never use
// a cached response. Keep only small responses, partitioned by credential.
const validators = new Map<string, { tag: string; text: string; more: boolean }>()
// Display only. Writes and their previews still verify /user live. The key
// comes from budget(), so changing credentials cannot reuse another login.
const names = new Map<string, { login: string; time: number }>()
export type AuthStatus = (signedIn: boolean) => void
export async function api(
  slug: string,
  signal: AbortSignal,
  auth?: string,
  browsing = false,
  status?: AuthStatus,
) {
  signal.throwIfAborted()
  const token = auth ?? (await credential(signal))
  signal.throwIfAborted()
  status?.(!!token)
  const { id, until, observe } = budget(token)
  const deadline = AbortSignal.timeout(25000)
  let remaining = 12 * 1024 * 1024
  async function read<T>(path: string, number?: number): Promise<{ value: T; more: boolean }> {
    signal.throwIfAborted()
    // The account overview remains available when the primary quota is zero.
    const limits = path === "/rate_limit"
    const pool = number
      ? "graphql"
      : limits
        ? "limits"
        : path.startsWith("/search/issues?")
          ? "search"
          : "core"
    const retry = until(pool)
    if (retry) throw new RateLimit(retry, !token)
    const stop = AbortSignal.any([signal, deadline, AbortSignal.timeout(12000)])
    const [owner, name] = slug.split("/")
    const url =
      "https://api.github.com/" +
      (number
        ? "graphql"
        : limits || path === "/user" || path.startsWith("/search/issues?")
          ? path.slice(1)
          : "repos/" + slug + path)
    const headers: Record<string, string> = {
      "User-Agent": "opencode-stargate",
      Accept: "application/vnd.github+json",
    }
    if (token) headers.Authorization = "Bearer " + token
    if (number) headers["Content-Type"] = "application/json"
    const key = browsing && token && !number && !path.includes("/files?") ? id + url : undefined
    const cached = key ? validators.get(key) : undefined
    if (cached) headers["If-None-Match"] = cached.tag
    const response = await fetch(url, {
      signal: stop,
      redirect: "error",
      headers,
      ...(number
        ? { method: "POST", body: JSON.stringify({ query: threadQuery, variables: { owner, name, number } }) }
        : {}),
    }).catch(() => {
      signal.throwIfAborted()
      throw Error(unavailable)
    })
    if (!limits || !response.ok) await observe(pool, response)
    if (response.status === 304 && cached) {
      remaining -= Buffer.byteLength(cached.text)
      if (remaining < 0) throw Error("GitHub response too large")
      return { value: JSON.parse(cached.text) as T, more: cached.more }
    }
    if (key) validators.delete(key)
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      if (response.status === 422 && path.startsWith("/search/issues?"))
        throw Error("Check PR filters or repository access")
      if (response.status === 401 && !signal.aborted) {
        names.delete(id)
        if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN)
          throw Error(
            "GitHub rejected " +
              (process.env.GH_TOKEN ? "GH_TOKEN" : "GITHUB_TOKEN") +
              " · update or unset it and restart OpenCode",
          )
        status?.(false)
        throw Error("GitHub sign-in expired")
      }
      if ([403, 404].includes(response.status))
        throw Error("GitHub access denied or PR missing · check gh login or GH_TOKEN")
      throw Error(unavailable)
    }
    const reader = response.body.getReader()
    let text = ""
    const decoder = new TextDecoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      remaining -= value.length
      if (remaining < 0) {
        await reader.cancel()
        throw Error("GitHub response too large")
      }
      text += decoder.decode(value, { stream: true })
    }
    try {
      text += decoder.decode()
      const value = JSON.parse(text) as T
      if (path === "/user" && token) {
        const login = (value as { login?: unknown } | null)?.login
        names.delete(id)
        if (typeof login === "string" && /^[\w-]{1,64}(?:\[bot\])?$/.test(login)) {
          if (names.size >= 8) names.delete(names.keys().next().value!)
          names.set(id, { login, time: Date.now() })
        }
      }
      const more = /rel="next"/.test(response.headers.get("link") ?? "")
      const tag = response.headers.get("etag")
      if (
        key &&
        tag &&
        text.length <= 131072 &&
        !/no-store/i.test(response.headers.get("cache-control") ?? "")
      ) {
        if (validators.size >= 32) validators.delete(validators.keys().next().value!)
        validators.set(key, { tag, text, more })
      }
      return { value, more }
    } catch {
      throw Error("Invalid GitHub response")
    }
  }
  async function list<T>(path: string, limit = 5) {
    const items: T[] = []
    for (let page = 1; page <= limit; page++) {
      const { value, more } = await read<T[]>(
        path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page,
      )
      items.push(...value)
      if (!more) return items
    }
    throw Error("Too many GitHub results")
  }
  function displayLogin() {
    const cached = names.get(id)
    if (cached && Date.now() - cached.time < 15 * 60_000) return cached.login
  }
  return { read, list, authenticated: !!token, id, until, observe, displayLogin }
}

export function sameRevision(p: Pick<Pull, "number" | "base" | "head">, d: Details) {
  return p.number === d.number && p.head === d.head.sha && p.base === d.base.sha
}
const bodyText = (body?: string) => clean((body ?? "").replace(/\r\n/g, "\n"))
export function matchesComment(c: Comment | undefined, q: Discussion) {
  return !(
    !c ||
    c.state === "PENDING" ||
    bodyText(c.body) !== q.body ||
    author(c) !== q.author ||
    c.path !== q.path ||
    (c.line ?? undefined) !== q.line ||
    (c.path && (c.side === "LEFT" ? "old" : "new") !== q.side)
  )
}
// Re-read only the types of discussion explicitly included in this submission.
// A review comment can change without a new commit.
export async function verifyPull(p: Pull, signal: AbortSignal, quotes: Discussion[] = []) {
  const { read, list } = await api(p.slug, signal)
  const path = "/pulls/" + p.number
  const source = (q: Discussion) =>
    q.id === "description"
      ? ""
      : q.path
        ? path + "/comments"
        : q.state === "Comment"
          ? "/issues/" + p.number + "/comments"
          : path + "/reviews"
  const kinds = new Set(quotes.map(source).filter(Boolean))
  const fresh = new Map<string, Comment[]>()
  await Promise.all([...kinds].map(async (k) => fresh.set(k, await list<Comment>(k))))
  const { value } = await read<Details>(path)
  const sameRepo = value.head.repo?.full_name.toLowerCase() === p.slug.toLowerCase()
  if (!sameRevision(p, value) || p.branch !== label(value.head.ref) || p.sameRepo !== sameRepo)
    throw Error("GitHub PR changed · refresh and check your notes")
  return new Set(
    quotes
      .filter((q) => {
        if (q.id === "description") return bodyText(value.body) !== q.body || author(value) !== q.author
        const c = fresh.get(source(q))?.find((item) => item.node_id === q.id)
        return !matchesComment(c, q)
      })
      .map((q) => q.id),
  )
}

export function checkState(runs: Result | undefined, status?: { total_count: number; state: string }) {
  const set = runs?.check_runs ?? []
  if (
    ["error", "failure"].includes(status?.state ?? "") ||
    set.some((c) =>
      ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(
        c.conclusion ?? "",
      ),
    )
  )
    return "failed"
  if (!runs || !status || runs.total_count > set.length) return "unknown"
  if (set.some((c) => c.status !== "completed") || (status.total_count && status.state === "pending"))
    return "pending"
  if (set.some((c) => !["success", "skipped", "neutral"].includes(c.conclusion ?? ""))) return "unknown"
  return set.some((c) => c.conclusion === "success") || (status.total_count > 0 && status.state === "success")
    ? "passed"
    : "none"
}

export function pullFiles(list: File[]): Change[] {
  return list.map((f) => {
    for (const path of [f.filename, f.previous_filename ?? f.filename]) {
      if (!path || path.split("/").some((part) => !part || part === ".." || part === "."))
        throw Error("Invalid GitHub path")
    }
    const text =
      f.patch && !sensitive(f.filename) && !sensitive(f.previous_filename ?? "") ? f.patch : undefined
    return {
      file: f.filename,
      newID: f.sha && /^[a-f0-9]{40}$/.test(f.sha) ? f.sha : undefined,
      previous: f.previous_filename,
      status: ({ added: "A", removed: "D", renamed: "R" } as Record<string, string>)[f.status] ?? "M",
      additions: f.additions,
      deletions: f.deletions,
      patch: text ? "--- a/file\n+++ b/file\n" + text + "\n" : undefined,
    }
  })
}
// Only a successful lookup without a unique match should lead to the picker.
// Authentication, transport and malformed response errors keep their own UI.
export class PullChoiceRequired extends Error {}

// Display-only snapshots live in this process. Scope them to the credential,
// worktree and revision, and keep switching between a few PRs inexpensive.
type Snapshot = { time: number; view: Comparison & { pull: Pull } }
const recent = new Map<string, Snapshot>()
const unmatched = new Map<string, number>()
// Checks and discussion can finish after a write has invalidated the view.
let viewGeneration = 0
const lifetime = 3600000
export function invalidateViews() {
  viewGeneration++
  recent.clear()
  unmatched.clear()
}

// A single panel can take over its branch preview while metadata is still loading.
// Never share partially loaded views between panels or across credentials.
export type BranchLookup = {
  controller: AbortController
  ready?: { key: string; generation: number; until: number; view: Comparison }
}

export async function github(
  repo: Repo,
  chosen: number | undefined,
  signal: AbortSignal,
  onUpdate?: (original: Pull, updated: Pull) => void,
  reopen = false,
  status?: AuthStatus,
  lookup?: BranchLookup,
): Promise<Comparison> {
  const slug = await remote(repo, signal)
  const client = await api(slug, signal, undefined, true, status)
  const key = JSON.stringify([
    client.id,
    slug,
    repo.root,
    repo.branch,
    repo.upstream?.name,
    repo.head,
    chosen,
  ])
  const generation = viewGeneration
  const background = lookup?.controller.signal === signal
  if (lookup?.ready && !background) {
    const ready = lookup.ready
    if (
      reopen &&
      !lookup.controller.signal.aborted &&
      ready.generation === generation &&
      ready.key === key &&
      ready.until > Date.now()
    )
      return ready.view
    lookup.controller.abort()
  }
  for (const [id, entry] of recent) if (Date.now() - entry.time >= lifetime) recent.delete(id)
  if (background && reopen && (unmatched.get(key) ?? 0) > Date.now())
    throw new PullChoiceRequired("No single PR for this branch")
  const saved = recent.get(key)
  function cached(snapshot: Snapshot, retryAt?: number) {
    const { view, time } = snapshot
    return { ...view, ...repo, pull: { ...view.pull, cachedAt: time, retryAt } }
  }
  if (
    saved &&
    (client.until() || (reopen && Date.now() - saved.time < (client.authenticated ? 30000 : 120000)))
  )
    return cached(saved, client.until())
  try {
    const view = await loadPull(repo, chosen, signal, slug, client, key, saved, onUpdate)
    if (lookup && background) lookup.ready = { key, generation, until: Date.now() + 30000, view }
    unmatched.delete(key)
    return view
  } catch (e) {
    signal.throwIfAborted()
    if (background && e instanceof PullChoiceRequired) {
      if (unmatched.size >= 32) unmatched.delete(unmatched.keys().next().value!)
      unmatched.set(key, Date.now() + 30000)
    }
    if (saved && recent.get(key) === saved && e instanceof RateLimit) return cached(saved, e.until)
    if (recent.get(key) === saved) recent.delete(key)
    throw e
  }
}

async function loadPull(
  repo: Repo,
  chosen: number | undefined,
  signal: AbortSignal,
  slug: string,
  client: Awaited<ReturnType<typeof api>>,
  key: string,
  saved?: Snapshot,
  onUpdate?: (original: Pull, updated: Pull) => void,
): Promise<Comparison> {
  const generation = viewGeneration
  const { read, list, authenticated } = client
  let match: Summary | undefined
  let id = chosen
  if (!id) {
    if (repo.branch.startsWith("detached ")) throw new PullChoiceRequired("Detached HEAD")
    const branch = repo.upstream?.name.startsWith(repo.remote + "/")
      ? repo.upstream.name.slice(repo.remote.length + 1)
      : repo.branch
    const head = slug.split("/")[0] + ":" + branch
    const matches = (
      await read<Summary[]>("/pulls?state=open&head=" + encodeURIComponent(head))
    ).value.filter(
      (p) => p.head.ref === branch && p.head.repo?.full_name.toLowerCase() === slug.toLowerCase(),
    )
    if (matches.length !== 1)
      throw new PullChoiceRequired(
        matches.length ? "Multiple PRs for this branch" : "No open PR for this branch",
      )
    match = matches[0]
    id = match.number
  }
  if (!Number.isSafeInteger(id) || id < 1) throw Error("Invalid PR number")
  const path = "/pulls/" + id
  // The branch lookup already pins the head and base. Only a direct
  // lookup needs a separate details request before reading the file list.
  const initial = match?.base?.sha ? undefined : (await read<Details>(path)).value
  const before = initial ?? match!
  const head = before.head.sha
  const base = before.base?.sha
  if (!/^[0-9a-f]{40}$/.test(head) || !base || !/^[0-9a-f]{40}$/.test(base) || before.number !== id)
    throw Error("Invalid GitHub revision")
  const previous = saved?.view.pull
  const same = previous && previous.number === id && previous.head === head && previous.base === base
  if (!same && recent.get(key) === saved) recent.delete(key)
  const files = same ? saved!.view.files : pullFiles(await list<File>(path + "/files", 30))
  const d = same && initial ? initial : (await read<Details>(path)).value
  if (!sameRevision({ number: id, head, base }, d)) throw Error("PR changed while loading · r to refresh")
  if (files.length !== d.changed_files) throw Error("Incomplete GitHub file list · r to refresh")
  signal.throwIfAborted()
  const pull: Pull = {
    slug,
    description: bodyText(d.body),
    commitCount: d.commits,
    authenticated,
    draft: d.draft,
    sameRepo: d.head.repo?.full_name.toLowerCase() === slug.toLowerCase(),
    number: id,
    head: d.head.sha,
    base: d.base.sha,
    branch: label(d.head.ref),
    title: label(d.title),
    author: author(d),
    merge: d.merged
      ? "Merged"
      : d.state !== "open"
        ? "Closed"
        : d.mergeable === false
          ? "Conflicts"
          : d.draft
            ? "Draft"
            : d.mergeable == null
              ? "Merge unknown"
              : "No conflicts",
    ci: "loading…",
    approvals: "Loading discussion…",
    loadingDiscussion: true,
    discussion: [],
    incomplete: [],
  }
  let current = pull
  const update = (fields: Partial<Pull>, missing: string[]) => {
    if (signal.aborted) return
    current = {
      ...current,
      ...fields,
      retryAt: client.until(),
      incomplete: [...current.incomplete, ...missing],
    }
    onUpdate?.(pull, current)
  }
  const optional = async <T>(missing: string[], key: string, request: Promise<T>) =>
    request.catch(() => {
      missing.push(key)
      return undefined
    })
  async function checks() {
    const missing: string[] = []
    const commit = "/commits/" + pull.head
    const [runs, status] = await Promise.all([
      optional(missing, "checks", read<Result>(commit + "/check-runs?per_page=100")),
      optional(missing, "status", read<{ state: string; total_count: number }>(commit + "/status")),
    ])
    update({ ci: checkState(runs?.value, status?.value) }, missing)
  }
  async function conversation() {
    const missing: string[] = []
    const [inline, comments, reviews, graph] = await Promise.all([
      d.review_comments === 0 ? [] : optional(missing, "threads", list<Comment>(path + "/comments")),
      d.comments === 0
        ? []
        : optional(missing, "comments", list<Comment>("/issues/" + pull.number + "/comments")),
      optional(missing, "reviews", list<Comment>(path + "/reviews")),
      authenticated && d.review_comments !== 0
        ? optional(missing, "resolution", read<Graph>("", pull.number))
        : undefined,
    ])
    if (signal.aborted) return
    // Discard a discussion collected across revisions.
    const latest = (await read<Details>(path)).value
    if (
      !sameRevision(pull, latest) ||
      latest.comments !== d.comments ||
      latest.review_comments !== d.review_comments
    )
      throw Error("PR changed")
    const resolution = graph?.value.data?.repository?.pullRequest?.reviewThreads
    if (graph && (!resolution || resolution.pageInfo.hasNextPage)) missing.push("resolution")
    const resolved = new Map(resolution?.nodes.map((t) => [t.comments.nodes[0]?.id, t.isResolved]))
    const states = new Map<string, string>()
    const discussion: Discussion[] = []
    if (latest.body)
      discussion.push({
        id: "description",
        author: author(latest),
        state: "Description",
        body: bodyText(latest.body),
      })
    function add(c: Comment, state: string) {
      if (!c.body?.trim() || (c.path && sensitive(c.path))) return
      discussion.push({
        id: c.node_id,
        thread: c.path ? (roots.get(c.in_reply_to_id ?? c.id)?.node_id ?? c.node_id) : undefined,
        time: c.created_at ?? c.submitted_at,
        author: author(c),
        body: bodyText(c.body),
        path: c.path,
        line: c.line ?? undefined,
        side: c.path ? (c.side === "LEFT" ? "old" : "new") : undefined,
        state,
      })
    }
    const roots = new Map(inline?.map((c) => [c.id, c]))
    for (const c of inline ?? []) {
      const root = roots.get(c.in_reply_to_id ?? c.id) ?? c
      const done = resolved.get(root.node_id)
      add(c, done ? "Resolved" : done === false ? "Unresolved" : "Inline")
    }
    for (const c of reviews ?? []) {
      if (c.state && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(c.state))
        states.set(author(c), c.state)
      if (c.state !== "PENDING") add(c, c.state?.replaceAll("_", " ") ?? "Review")
    }
    for (const c of comments ?? []) add(c, "Comment")
    const decisions = [...states.values()]
    update(
      {
        loadingDiscussion: false,
        description: bodyText(latest.body),
        approvals: !reviews
          ? "Review unknown"
          : decisions.includes("CHANGES_REQUESTED")
            ? "Changes requested"
            : decisions.filter((v) => v === "APPROVED").length + " approved",
        unresolved:
          resolution && !resolution.pageInfo.hasNextPage
            ? resolution.nodes.filter((n) => !n.isResolved).length
            : undefined,
        discussion,
      },
      missing,
    )
  }
  const view = {
    ...repo,
    pull,
    scope: "github" as const,
    from: d.base.sha,
    base: label(d.base.ref),
    files,
    local: 0,
    staged: 0,
  }
  const extra = Promise.all([
    checks().catch(() => update({ ci: "unknown" }, ["checks"])),
    conversation().catch(() =>
      update({ loadingDiscussion: false, approvals: "Refresh discussion · r" }, ["discussion"]),
    ),
  ]).then(() => {
    if (generation === viewGeneration && !signal.aborted && !current.incomplete.length) {
      recent.delete(key)
      if (recent.size >= 3) recent.delete(recent.keys().next().value!)
      recent.set(key, { time: Date.now(), view: { ...view, pull: current } })
    }
  })
  if (!onUpdate) await extra
  signal.throwIfAborted()
  return onUpdate ? view : { ...view, pull: current }
}

// Compare only immutable revisions. A three-dot comparison after a rebase
// would show changes from a different ancestor, so fall back to the PR.
export async function revisionFiles(p: Pull, previous: string, signal: AbortSignal) {
  if (!/^[a-f0-9]{40}$/.test(previous) || previous === p.head) return []
  const { read } = await api(p.slug, signal)
  const { value } = await read<{ status: string; merge_base_commit: { sha: string }; files: File[] }>(
    "/compare/" + previous + "..." + p.head + "?per_page=1",
  )
  if (value.status !== "ahead" || value.merge_base_commit.sha !== previous) return []
  return pullFiles(value.files)
}

type Commit = {
  sha: string
  author?: { login: string }
  commit: { message: string; author?: { name: string; date: string } }
}
const history = new Map<string, { time: number; rows: ReturnType<typeof commitRows> }>()
export async function pullCommits(pull: Pull, signal: AbortSignal) {
  const { read, list, id } = await api(pull.slug, signal)
  const key = JSON.stringify([id, pull.slug, pull.number, pull.head, pull.base, pull.commitCount])
  const prior = history.get(key)
  if (prior && Date.now() - prior.time < lifetime) return prior.rows
  const path = "/pulls/" + pull.number
  const items = await list<Commit>(path + "/commits", 3)
  // A complete list ending at this head already identifies the immutable
  // history. Recheck the PR if GitHub returned a truncated or unexpected list.
  if (
    (items.length !== pull.commitCount || items.at(-1)?.sha !== pull.head) &&
    !sameRevision(pull, (await read<Details>(path)).value)
  )
    throw Error("PR changed · r to refresh")
  const rows = commitRows(items)
  if (!signal.aborted && items.length === pull.commitCount && items.at(-1)?.sha === pull.head) {
    if (history.size >= 3) history.delete(history.keys().next().value!)
    history.set(key, { rows, time: Date.now() })
  }
  return rows
}

function commitRows(items: Commit[]) {
  return items
    .map((c) => {
      if (!/^[a-f0-9]{40}$/.test(c.sha)) throw Error("Invalid commit")
      return {
        sha: c.sha,
        message: bodyText(c.commit.message),
        by: label(c.author?.login ?? c.commit.author?.name ?? "unknown"),
        time: c.commit.author?.date,
      }
    })
    .reverse()
}

// Only fetch immutable revisions selected from this PR. Keep the existing
// file limits and sensitivity rules for historical patches too.
export async function commitFiles(pull: Pull, sha: string, signal: AbortSignal) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Invalid commit")
  const { read } = await api(pull.slug, signal)
  const files: File[] = []
  for (let page = 1; page <= 30; page++) {
    const { value, more } = await read<{ sha: string; files: File[] }>(
      "/commits/" + sha + "?per_page=100&page=" + page,
    )
    if (value.sha !== sha || !Array.isArray(value.files)) throw Error("Invalid commit files")
    files.push(...value.files)
    if (!more) return pullFiles(files)
  }
  throw Error("Too many commit files")
}
