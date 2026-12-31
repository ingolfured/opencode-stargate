import { isAbsolute, join, relative } from "node:path"
import { clean, inside, label, sensitive } from "../common/files.js"
import { gitReader } from "../git/status.js"
import type { Pull, Repo } from "../git/comparison.js"
import { api, credential, remote } from "./pulls.js"
import { safeSummary } from "./author.js"

export const prLink = (p: Pull) => "https://github.com/" + p.slug + "/pull/" + p.number
export function linkFile(slug: string, sha: string, file: string, line?: number) {
  if (!/^[\da-f]{40,64}$/.test(sha) || !validPath(file)) throw Error("No verified file link")
  return (
    "https://github.com/" +
    slug +
    "/blob/" +
    sha +
    "/" +
    file.split("/").map(encodeURIComponent).join("/") +
    (line ? "#L" + line : "")
  )
}
function validPath(file: string) {
  return (
    !!file &&
    label(file) === file &&
    !isAbsolute(file) &&
    !file.includes("\\") &&
    !file.split("/").some((p) => !p || p === "." || p === ".." || p === ".git") &&
    !sensitive(file)
  )
}
export async function readRevision(root: string, p: Pull, sha: string, file: string, signal: AbortSignal) {
  if (!validPath(file) || !inside(root, join(root, file)) || !/^[a-f0-9]{40}$/.test(sha))
    throw Error("Unavailable path or commit")
  const git = gitReader(root, signal, { GIT_NO_LAZY_FETCH: "1" })
  let body = await git("show", "--no-textconv", "--no-ext-diff", sha + ":" + file).catch(() => undefined)
  if (body === undefined) {
    const client = await api(p.slug, signal)
    const { value } = await client.read<{ type: string; encoding: string; size: number; content: string }>(
      "/contents/" + file.split("/").map(encodeURIComponent).join("/") + "?ref=" + sha,
    )
    if (value.type !== "file" || value.encoding !== "base64" || value.size > 1048576)
      throw Error("Full file unavailable at this revision")
    body = Buffer.from(value.content, "base64").toString("utf8")
  }
  if (body.includes("\0") || body.length > 1048576) throw Error("Binary or too large")
  return clean(body).split("\n")
}
export async function revisionPaths(p: Pull, signal: AbortSignal) {
  const { read } = await api(p.slug, signal)
  const { value } = await read<{ truncated: boolean; tree: { path: string; type: string; mode: string }[] }>(
    "/git/trees/" + p.head + "?recursive=1",
  )
  const files: string[] = []
  for (let i = 0; i < value.tree.length; i++) {
    const item = value.tree[i]
    if (item.type === "blob" && item.mode?.startsWith("100") && validPath(item.path)) files.push(item.path)
    if (files.length >= 20000) return { files, partial: true }
    if (i % 1024 === 1023) {
      await new Promise((r) => setImmediate(r))
      signal.throwIfAborted()
    }
  }
  return { files, partial: value.truncated }
}
export async function mergeBase(p: Pull, signal: AbortSignal) {
  const { read } = await api(p.slug, signal)
  const { value } = await read<{ merge_base_commit: { sha: string } }>(
    "/compare/" + p.base + "..." + p.head + "?per_page=1",
  )
  const sha = value.merge_base_commit.sha
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Base unavailable")
  return sha
}
export async function issue(repo: Repo, input: string, signal: AbortSignal) {
  const slug = await remote(repo, signal)
  const match = /^(?:#|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/)?([1-9]\d{0,9})$/.exec(
    input.trim(),
  )
  if (!match || (match[1] && match[1].toLowerCase() !== slug.toLowerCase()))
    throw Error("Enter an issue number or link for " + slug)
  const { read } = await api(slug, signal)
  const path = "/issues/" + match[2]
  type Item = { body?: string; user?: { login: string } }
  const { value } = await read<Item & { title: string; pull_request?: object }>(path)
  if (value.pull_request) throw Error("This is a PR · use the PR picker")
  const { value: comments, more } = await read<Item[]>(path + "/comments?per_page=100")
  const text = (c: Item) =>
    "@" + label(c.user?.login ?? "unknown") + "\n" + clean(c.body ?? "").slice(0, 6000)
  return {
    url: "https://github.com/" + slug + path,
    body: label(value.title) + "\n" + text(value),
    comments: comments.map(text),
    more,
  }
}
export type Run = {
  id: number
  head_sha: string
  name: string
  status: string
  conclusion?: string
  details_url?: string
  output?: { title?: string; summary?: string; text?: string }
  app?: { slug: string }
}
type Annotation = { path: string; start_line: number; message: string; annotation_level: string }
export async function checks(p: Pull, signal: AbortSignal) {
  const { read } = await api(p.slug, signal)
  const data = await read<{ check_runs: Run[]; total_count: number }>(
    "/commits/" + p.head + "/check-runs?per_page=100",
  )
  const runs = data.value.check_runs.filter(
    (r) => r.head_sha === p.head && Number.isSafeInteger(r.id) && r.id > 0,
  )
  const rank = (r: Run) => (r.conclusion === "success" ? 2 : r.status !== "completed" ? 1 : 0)
  return {
    runs: runs.sort((a, b) => rank(a) - rank(b)),
    partial: data.more || data.value.total_count > runs.length,
  }
}
export async function annotations(p: Pull, run: Run, signal: AbortSignal) {
  if (run.head_sha !== p.head || !Number.isSafeInteger(run.id) || run.id <= 0)
    throw Error("Check is out of date")
  const { read } = await api(p.slug, signal)
  const { value, more } = await read<Annotation[]>("/check-runs/" + run.id + "/annotations?per_page=100")
  return {
    items: value.filter((a) => validPath(a.path) && Number.isSafeInteger(a.start_line) && a.start_line > 0),
    more,
  }
}
export async function jobLog(p: Pull, run: Run, signal: AbortSignal) {
  if (
    run.head_sha !== p.head ||
    run.app?.slug !== "github-actions" ||
    !Number.isSafeInteger(run.id) ||
    run.id <= 0
  )
    throw Error("No matching GitHub Actions job")
  const auth = await credential(signal)
  if (!auth) throw Error("Sign in to GitHub for job logs")
  const client = await api(p.slug, signal, auth)
  // Check runs and Actions jobs can have different numeric IDs.
  const job = /\/actions\/runs\/\d+\/job\/(\d+)(?:[?#]|$)/.exec(run.details_url ?? "")?.[1]
  const path = "/actions/jobs/" + (job ?? run.id)
  const { value } = await client.read<{ head_sha: string; check_run_url: string }>(path)
  if (
    value.head_sha !== p.head ||
    value.check_run_url !== "https://api.github.com/repos/" + p.slug + "/check-runs/" + run.id
  )
    throw Error("Job revision mismatch")
  const stop = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  const start = await fetch("https://api.github.com/repos/" + p.slug + path + "/logs", {
    headers: { Authorization: "Bearer " + auth, "User-Agent": "opencode-stargate" },
    signal: stop,
    redirect: "manual",
  })
  const dest = new URL(start.headers.get("location") ?? "about:blank")
  await start.body?.cancel()
  if (
    start.status !== 302 ||
    dest.protocol !== "https:" ||
    dest.username ||
    dest.password ||
    dest.port ||
    !/\.(?:blob\.core\.windows\.net|actions\.githubusercontent\.com)$/.test(dest.hostname)
  )
    throw Error("Job log unavailable · open the job on GitHub")
  // Follow only GitHub's short-lived download URL, never forwarding credentials.
  const res = await fetch(dest, { redirect: "error", signal: stop }).catch(() => {
    throw Error("Log unavailable")
  })
  if (!res.ok || !res.body) throw Error("Log unavailable")
  const reader = res.body.getReader(),
    decoder = new TextDecoder()
  let bytes = 0,
    tail = "",
    errors = ""
  try {
    while (bytes < 2097152) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      const chunk = decoder.decode(value, { stream: true })
      tail = (tail + chunk).slice(-5000)
      errors = (
        errors +
        "\n" +
        chunk
          .split("\n")
          .filter((s) => /##\[error\]|error:|failed/i.test(s))
          .join("\n")
      ).slice(-3200)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return (
    (bytes >= 2097152 ? "Partial · first 2 MiB\n" : "") +
    "Error lines and log tail\n" +
    safeSummary(errors + "\n" + tail)
  )
}
export async function worktrees(repo: Repo, p: Pull, signal: AbortSignal) {
  const git = gitReader(repo.root, signal)
  const data = await git("worktree", "list", "--porcelain", "-z")
  const matches = data.split("\0\0").flatMap((record) => {
    const fields = record.split("\0"),
      dir = fields[0]?.slice(9)
    if (
      !dir ||
      !isAbsolute(dir) ||
      !fields.includes("HEAD " + p.head) ||
      !fields.includes("branch refs/heads/" + p.branch) ||
      !p.sameRepo
    )
      return []
    return [dir]
  })
  const result = []
  for (const dir of matches.slice(0, 12)) {
    const status = await gitReader(dir, signal)("status", "--short").catch(() => undefined)
    if (status !== undefined)
      result.push({ dir, status: status.trimEnd() || "Clean", name: relative(repo.root, dir) || "." })
  }
  return result
}
