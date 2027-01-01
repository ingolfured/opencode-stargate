import { clean, label } from "../common/files.js"
import { repository, type Repo } from "../git/comparison.js"
import { gitReader } from "../git/status.js"
import { api, credential, invalidateViews, remote, type Details } from "./pulls.js"

export type Plan = {
  title: string
  body: string
  base: string
  draft: boolean
  reviewers: string
  original?: Details
}
export type Evidence = { status: string; detail: string }
export function baseName(repo: Repo, ref: string) {
  const remote = repo.remote + "/"
  return ref.startsWith(remote) ? ref.slice(remote.length) : ref
}

export function safeSummary(value: string) {
  return clean(value)
    .replace(/(?:^|\s)(?:\/(?:home|Users|tmp|private|var|root)\/|[A-Z]:[\\/])\S+/gi, " [local path]")
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{10,}/g, "[redacted]")
}
export function testSummary(tests: Evidence[]) {
  return tests.length
    ? tests.map((t) => "- " + t.status + " · " + safeSummary(label(t.detail))).join("\n")
    : "- No reported test results. Verify before publishing."
}
export async function branchReport(repo: Repo, base: string, signal: AbortSignal) {
  const fresh = await repository(repo.root, signal)
  if (
    fresh.head !== repo.head ||
    fresh.branch !== repo.branch ||
    fresh.remote !== repo.remote ||
    !repo.head ||
    repo.branch.startsWith("detached ")
  )
    throw Error("Check out the intended branch and refresh")
  const git = gitReader(repo.root, signal)
  const ref = "refs/remotes/" + repo.remote + "/" + base
  const sha = (
    await git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").catch(() => "")
  ).trim()
  if (!sha) throw Error("Unknown base · choose a tracked remote branch")
  const ancestor = (await git("merge-base", sha, repo.head)).trim()
  const published = (
    await git(
      "rev-parse",
      "--verify",
      "--end-of-options",
      "refs/remotes/" + repo.remote + "/" + repo.branch + "^{commit}",
    ).catch(() => "")
  ).trim()
  const list = async (range: string) =>
    (await git("log", "-100", "--format=%h %s", range, "--")).trim().split("\n").filter(Boolean)
  const [commits, local, dirty] = await Promise.all([
    list(ancestor + ".." + repo.head),
    list((published || ancestor) + ".." + repo.head),
    git("status", "--porcelain", "--untracked-files=normal"),
  ])
  const shared = published ? (await git("merge-base", repo.head, published).catch(() => "")).trim() : ""
  const pushed = shared ? await list(ancestor + ".." + shared) : []
  const format = (s: string[]) =>
    s.length ? s.join("\n") + (s.length === 100 ? "\nShowing the newest 100" : "") : "None"
  const body =
    repo.branch +
    " @ " +
    repo.head.slice(0, 9) +
    " → " +
    repo.remote +
    "/" +
    base +
    "\nLast fetched remote · " +
    (published ? published.slice(0, 9) : "branch missing") +
    "\n\nOn both branches above the merge base\n" +
    format(pushed) +
    "\n\nLocal commits to publish\n" +
    format(local) +
    "\n\nOn disk only\n" +
    (dirty.trimEnd() || "Clean")
  return { body, sha, published, commits, dirty, local }
}
export async function existing(repo: Repo, signal: AbortSignal, slug?: string) {
  slug ??= await remote(repo, signal)
  return findExisting(repo, slug, await api(slug, signal))
}
async function findExisting(repo: Repo, slug: string, client: Awaited<ReturnType<typeof api>>) {
  const data = await client.read<Details[]>(
    "/pulls?state=open&head=" + encodeURIComponent(slug.split("/")[0] + ":" + repo.branch),
  )
  if (data.more || data.value.length > 1)
    throw Error("Multiple matching pull requests · choose one on GitHub")
  const pr = data.value[0]
  if (pr && (pr.head.ref !== repo.branch || pr.head.repo?.full_name.toLowerCase() !== slug.toLowerCase()))
    throw Error("Branch owner changed")
  return pr
}
export function draftPlan(base: string, commits: string[], tests: Evidence[], original?: Details): Plan {
  const items = commits.map((c) => safeSummary(c.replace(/^[a-f0-9]+ /, "")))
  const links = [...new Set(items.flatMap((line) => line.match(/#\d+\b/g) ?? []))]
  return {
    title: original?.title ?? items[0] ?? "",
    base: original?.base.ref ?? base,
    reviewers: "",
    draft: original?.draft ?? true,
    original,
    body: original
      ? (original.body ?? "")
      : "## Summary\n\n" +
        items.map((c) => "- " + c).join("\n") +
        (links.length ? "\n\n## Related issues\n\n" + links.join(", ") : "") +
        "\n\n## Testing\n\n" +
        testSummary(tests),
  }
}
type RemoteDetails = Details & { node_id?: string }
function originalKey(p?: Details) {
  return (
    p &&
    JSON.stringify([p.number, p.title, p.body ?? "", p.base.sha, p.head.sha, p.draft, p.base.ref, p.head.ref])
  )
}
export function reviewers(plan: Plan) {
  const names = [
    ...new Set(
      plan.reviewers
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((n) => n.replace(/^@/, "")),
    ),
  ]
  if (names.length > 15 || names.some((n) => !/^[\w-]{1,39}$/.test(n)))
    throw Error("Enter up to 15 GitHub usernames")
  if (names.length && plan.draft) throw Error("Mark ready before requesting reviewers")
  if (
    !plan.title.trim() ||
    label(plan.title) !== plan.title ||
    plan.title.length > 256 ||
    clean(plan.body) !== plan.body ||
    plan.body.length > 60000
  )
    throw Error("Check the title and Markdown length or control characters")
  if (!plan.base || /[\s?#%\\]/.test(plan.base)) throw Error("Choose a valid base branch")
  return names
}
// Build the identity twice, before showing a preview and on explicit confirmation.
// Never keep a token or executable promise in a saved draft.
export async function prepare(repo: Repo, plan: Plan, signal: AbortSignal, expectedSlug?: string) {
  plan = { ...plan }
  const names = reviewers(plan)
  const slug = await remote(repo, signal)
  if (expectedSlug && slug !== expectedSlug) throw Error("GitHub repository changed · reopen the draft")
  const token = await credential(signal)
  if (!token) throw Error("Sign in to GitHub to publish")
  const client = await api(slug, signal, token)
  const branch = async (ref: string) =>
    (await client.read<{ commit: { sha: string } }>("/branches/" + encodeURIComponent(ref))).value.commit.sha
  const [account, prior, head, base, report] = await Promise.all([
    client.read<{ login: string }>("/user"),
    findExisting(repo, slug, client),
    branch(repo.branch),
    branch(plan.base),
    branchReport(repo, plan.base, signal),
  ])
  const login = account.value.login
  if (!login || (prior?.user?.login && prior.user.login !== login))
    throw Error("Only update your own pull request")
  if (prior && !prior.user?.login) throw Error("Cannot verify PR owner")
  if (head !== repo.head || base !== report.sha || plan.base === repo.branch || !report.commits.length)
    throw Error("Check the base and published commits · push or refresh before publishing")
  if (originalKey(plan.original) !== originalKey(prior))
    throw Error("The PR changed · reload it before publishing")
  if (prior && prior.head.sha !== head) throw Error("PR head changed")
  if (prior && !prior.draft && plan.draft) throw Error("Cannot convert this review to draft here")
  const details = prior ? "Update #" + prior.number : "Create " + (plan.draft ? "draft" : "ready") + " PR"
  const summary =
    details +
    " · " +
    slug +
    " · @" +
    login +
    "\n" +
    repo.branch +
    " @ " +
    head +
    " → " +
    plan.base +
    " @ " +
    base +
    "\n" +
    (plan.draft ? "Draft" : "Ready for review") +
    "\nRequest reviewers · " +
    (names.join(", ") || "None") +
    (report.dirty ? "\nLocal edits excluded" : "") +
    "\n\n" +
    plan.title +
    "\n\n" +
    plan.body
  const key = JSON.stringify([
    slug,
    login,
    repo.branch,
    plan.base,
    head,
    base,
    !!report.dirty,
    plan.title,
    plan.body,
    plan.draft,
    names,
    originalKey(prior),
  ])
  let attempted = false
  async function publish(expected: string) {
    if (attempted || expected !== key) throw Error("Preview expired. No changes sent.")
    attempted = true
    const write = async <T>(path: string, payload: unknown, method = "POST") => {
      invalidateViews()
      const response = await fetch("https://api.github.com/" + (path ? "repos/" + slug + path : "graphql"), {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "opencode-stargate",
        },
        body: JSON.stringify(payload),
      }).finally(invalidateViews)
      await client.observe(path ? "core" : "graphql", response)
      if (!response.ok) throw Error("GitHub rejected the request (" + response.status + ")")
      return (await response.json()) as T
    }
    let progress = "Delivery uncertain"
    try {
      const fields = { title: plan.title, body: plan.body, base: plan.base }
      const pr = prior
        ? await write<RemoteDetails>("/pulls/" + prior.number, fields, "PATCH")
        : await write<RemoteDetails>("/pulls", { ...fields, head: repo.branch, draft: plan.draft })
      if (
        !Number.isSafeInteger(pr.number) ||
        pr.number < 1 ||
        (prior && pr.number !== prior.number) ||
        pr.head.sha !== head ||
        pr.base.sha !== base ||
        pr.head.ref !== repo.branch ||
        pr.head.repo?.full_name?.toLowerCase() !== slug.toLowerCase() ||
        (pr.body ?? "") !== plan.body ||
        pr.draft !== (prior?.draft ?? plan.draft) ||
        pr.title !== plan.title ||
        pr.base.ref !== plan.base
      )
        throw Error()
      progress = "PR #" + pr.number + " saved"
      if (prior?.draft && !plan.draft) {
        if (!pr.node_id) throw Error()
        const result = await write<{
          data?: { markPullRequestReadyForReview?: { pullRequest?: { isDraft: boolean } } }
        }>("", {
          query:
            "mutation($id: ID!) { markPullRequestReadyForReview(input:{pullRequestId:$id}) { pullRequest { isDraft } } }",
          variables: { id: pr.node_id },
        })
        if (result.data?.markPullRequestReadyForReview?.pullRequest?.isDraft !== false) throw Error()
        progress += " and marked ready"
      }
      if (names.length) {
        const result = await write<{ requested_reviewers?: { login: string }[] }>(
          "/pulls/" + pr.number + "/requested_reviewers",
          { reviewers: names },
        )
        if (
          !names.every((n) =>
            result.requested_reviewers?.some((r) => r.login.toLowerCase() === n.toLowerCase()),
          )
        )
          throw Error()
      }
      return pr.number
    } catch {
      throw Error(progress + " · check the PR and reviewer requests before continuing")
    }
  }
  return { summary, key, publish }
}
