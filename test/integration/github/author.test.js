import test from "node:test"
import assert from "node:assert/strict"
import { tempDirectory } from "../../support/temp.js"
import { git, feature } from "../../support/review.js"
import { env } from "../../support/env.js"
import { repository } from "../../../dist/git/comparison.js"
import {
  baseName,
  branchReport,
  draftPlan,
  prepare,
  existing,
  reviewers,
  safeSummary,
} from "../../../dist/github/author.js"
import {
  annotations,
  checks,
  jobLog,
  readRevision,
  mergeBase,
  worktrees,
  issue,
  linkFile,
  prLink,
} from "../../../dist/github/investigate.js"
import { fingerprint, changes } from "../../../dist/review/catchup.js"
const signal = new AbortController().signal

async function setup(t) {
  const root = await tempDirectory(t)
  await feature(root)
  const g = (...a) => git(root, ...a)
  await g("remote", "add", "origin", "https://github.com/acme/relay.git")
  const repo = await repository(root, signal)
  const base = await g("rev-parse", "origin/master")
  const p = { slug: "acme/relay", number: 8, head: repo.head, branch: repo.branch, base, sameRepo: true }
  const prior = {
    number: 8,
    state: "open",
    title: "Existing",
    body: "Do keep me",
    draft: true,
    node_id: "PR8",
    head: { sha: p.head, ref: p.branch, repo: { full_name: p.slug } },
    base: { sha: base, ref: "master" },
    user: { login: "test" },
  }
  env(t, "GH_TOKEN", "fixture")
  const actions = []
  const data = {
    user: { login: "test" },
    pulls: [],
    "branches/feature/retry": { commit: { sha: p.head } },
    "branches/master": { commit: { sha: base } },
    post: prior,
  }
  const old = globalThis.fetch
  t.after(() => {
    globalThis.fetch = old
  })
  globalThis.fetch = async (url, init) => {
    const u = new URL(url)
    if (u.origin === "https://sg.blob.core.windows.net") {
      assert.equal(init.headers, undefined)
      return new Response("##[error] Failure in spec.ts:2\n")
    }
    assert.equal(u.origin, "https://api.github.com")
    assert.equal(init.headers.Authorization, "Bearer fixture")
    const path = decodeURIComponent(u.pathname.replace(/^\/(?:repos\/acme\/relay\/)?/, ""))
    if (init.method) {
      const body = JSON.parse(init.body)
      actions.push([init.method, path, body])
      if (data.fail === path) throw Error("lost")
      if (path === "graphql")
        return Response.json({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } })
      if (path.endsWith("requested_reviewers"))
        return Response.json({ requested_reviewers: [{ login: "sam" }] })
      return Response.json({ ...data.post, title: body.title, body: body.body })
    }
    if (path.endsWith("/logs")) return new Response(null, { status: 302, headers: { location: data.logs } })
    if (!Object.hasOwn(data, path)) return new Response(null, { status: 404 })
    return Response.json(data[path])
  }
  return { root, g, repo, p, prior, data, actions }
}

test("authoring distinguishes committed, published and dirty files and excludes private paths", async (t) => {
  const { repo, g, prior } = await setup(t)
  const base = baseName(repo, repo.defaultBase)
  assert.equal(base, "master")
  const first = await branchReport(repo, base, signal)
  assert.equal(first.local.length, 2)
  assert.match(first.body, /notes.md/)
  await g("update-ref", "refs/remotes/origin/feature/retry", "HEAD~")
  const next = await branchReport(repo, base, signal)
  assert.equal(next.local.length, 1)
  assert.match(next.body, /allow retries/)
  await assert.rejects(branchReport(repo, "unknown", signal), /Unknown base/)
  await assert.rejects(branchReport({ ...repo, head: "bad" }, base, signal), /refresh/)
  const plan = draftPlan(
    "master",
    ["abc123 Title #12 from /home/user/data.md"],
    [{ status: "FAIL", detail: "npm test" }],
  )
  assert.match(plan.body, /Related issues/)
  assert.match(plan.body, /FAIL/)
  assert.doesNotMatch(plan.body, /home\/user/)
  assert.equal(safeSummary("ghp_abcdefghijklmnop"), "[redacted]")
  assert.equal(draftPlan("main", [], [], prior).body, prior.body)
  assert.throws(() => reviewers({ ...plan, title: "" }))
  assert.throws(() => reviewers({ ...plan, base: "a b" }))
  assert.throws(() => reviewers({ ...plan, reviewers: "me" }), /ready/)
  assert.throws(() => reviewers({ ...plan, reviewers: "bad!" }))
})
test("author preview is read-only, bound to the account and revision, and only sends once on explicit confirmation", async (t) => {
  const { repo, data, prior, actions } = await setup(t)
  const plan = draftPlan("master", ["abc123 A new PR"], [])
  const first = await prepare(repo, plan, signal)
  assert.match(first.summary, /Local edits excluded/)
  assert.match(first.summary, /No reported test/)
  assert.equal(actions.length, 0)
  await assert.rejects(first.publish("other"), /expired/)
  data.user.login = "changed"
  const second = await prepare(repo, plan, signal)
  await assert.rejects(second.publish(first.key), /expired/)
  data.user.login = "test"
  assert.equal(actions.length, 0)
  assert.equal(await first.publish(first.key), 8)
  await assert.rejects(first.publish(first.key), /expired/)
  assert.equal(actions.length, 1)
  assert.equal(actions[0][2].draft, true)
  data.pulls = [prior]
  await assert.rejects(prepare(repo, plan, signal), /changed/)
  const updated = { ...draftPlan("master", [], [], prior), draft: false, reviewers: "sam, @sam" }
  const preview = await prepare(repo, updated, signal)
  await preview.publish(preview.key)
  assert.deepEqual(
    actions.slice(1).map(([m, p]) => m + " " + p),
    ["PATCH pulls/8", "POST graphql", "POST pulls/8/requested_reviewers"],
  )
  assert.deepEqual(actions.at(-1)[2].reviewers, ["sam"])
  data.fail = "pulls/8/requested_reviewers"
  const partial = await prepare(repo, updated, signal)
  await assert.rejects(partial.publish(partial.key), /saved and marked ready/)
  await assert.rejects(partial.publish(partial.key), /expired/)
  data.user.login = "unknown"
  await assert.rejects(prepare(repo, updated, signal), /own/)
  data.pulls = [prior, prior]
  await assert.rejects(existing(repo, signal), /Multiple/)
  data.pulls = []
  data["branches/feature/retry"].commit.sha = "other"
  await assert.rejects(prepare(repo, plan, signal), /push or refresh/)
})
test("job results, issue links, worktrees and exact file content stay scoped to the correct PR", async (t) => {
  const { root, p, data, repo } = await setup(t)
  assert.equal(prLink(p), "https://github.com/acme/relay/pull/8")
  assert.match(linkFile(p.slug, p.head, "space here.ts", 5), /space%20here\.ts#L5/)
  assert.throws(() => linkFile(p.slug, "bad", "src.ts"))
  assert.throws(() => linkFile(p.slug, p.head, "../escape.ts"))
  assert.equal((await readRevision(root, p, p.head, "config.ts", signal))[1], "export const timeout = 500")
  data["contents/new.ts"] = {
    type: "file",
    size: 5,
    encoding: "base64",
    content: Buffer.from("hello").toString("base64"),
  }
  assert.deepEqual(await readRevision(root, p, p.base, "new.ts", signal), ["hello"])
  await assert.rejects(readRevision(root, p, p.head, "../x", signal))
  await assert.rejects(readRevision(root, p, p.head, ".git/HEAD", signal))
  data["compare/" + p.base + "..." + p.head] = { merge_base_commit: { sha: p.base } }
  assert.equal(await mergeBase(p, signal), p.base)
  assert.equal((await worktrees(repo, p, signal))[0].dir, root)
  assert.deepEqual(await worktrees(repo, { ...p, sameRepo: false }, signal), [])
  data["issues/9"] = { title: "Unexpected timeout", body: "Example", user: { login: "sam" } }
  data["issues/9/comments"] = [{ body: "Further details" }]
  const info = await issue(repo, "https://github.com/acme/relay/issues/9", signal)
  assert.match(info.body, /Unexpected timeout/)
  assert.match(info.comments[0], /Further/)
  await assert.rejects(issue(repo, "https://github.com/other/relay/issues/9", signal))
  data["issues/9"].pull_request = {}
  await assert.rejects(issue(repo, "#9", signal), /PR/)
  const run = {
    id: 1,
    head_sha: p.head,
    app: { slug: "github-actions" },
    status: "completed",
    conclusion: "failure",
  }
  data["commits/" + p.head + "/check-runs"] = {
    total_count: 3,
    check_runs: [{ ...run, id: 2, conclusion: "success" }, { ...run, head_sha: "outdated" }, run],
  }
  const result = await checks(p, signal)
  assert.equal(result.partial, true)
  assert.equal(result.runs[0].id, 1)
  data["check-runs/1/annotations"] = [
    { path: "config.ts", start_line: 2 },
    { path: "../no", start_line: 1 },
  ]
  assert.equal((await annotations(p, run, signal)).items.length, 1)
  await assert.rejects(annotations(p, { ...run, head_sha: p.base }, signal))
  data["actions/jobs/1"] = {
    head_sha: p.head,
    check_run_url: "https://api.github.com/repos/acme/relay/check-runs/1",
  }
  data.logs = "https://unrelated.example.com/job"
  await assert.rejects(jobLog(p, run, signal), /unavailable/)
  data.logs = "https://sg.blob.core.windows.net/job"
  assert.match(await jobLog(p, run, signal), /Failure in spec/)
  await assert.rejects(jobLog(p, { ...run, head_sha: p.base }, signal))
})
test("PR catch up stores fingerprints only and separates new messages from updated files", () => {
  const s = {
      files: [
        { file: "config.ts", patch: "beta" },
        { file: "retry.ts", patch: "const" },
      ],
    },
    p = {
      head: "12345",
      ci: "pending",
      merge: "Unknown",
      discussion: [{ id: "a", body: "private content" }],
      incomplete: [],
    }
  const last = fingerprint(s, p)
  assert.doesNotMatch(JSON.stringify(last), /private content|config.ts|beta/)
  assert.equal(changes(s, p, last).files.length, 2)
  p.discussion[0].body = "revised"
  p.ci = "success"
  p.incomplete.push("checks")
  s.files[0].patch = "gamma"
  const now = fingerprint(s, p)
  const report = changes(s, p, now, last)
  assert.match(report.summary, /Partial/)
  assert.equal(report.messages.length, 1)
  assert.equal(report.files.length, 1)
  assert.equal(changes(s, p, now, now).messages.length, 0)
})

test("authoring rejects a draft if origin was redirected to a fork", async (t) => {
  const { repo, g, actions } = await setup(t)
  const plan = draftPlan("master", ["abc123 A new PR"], [])
  await g("remote", "set-url", "origin", "https://github.com/acme/fork.git")
  await assert.rejects(prepare(repo, plan, signal, "acme/relay"), /repository changed/)
  assert.deepEqual(actions, [])
})
test("large PR catch up respects tracking bounds, rename origins and the end of long patches", () => {
  const s = { files: Array.from({ length: 501 }, (_, i) => ({ file: i + ".ts" })) }
  s.files[0].patch = "a".repeat(64000) + "b"
  s.files[1].previous = "before.ts"
  const p = {
    head: "123",
    incomplete: [],
    discussion: Array.from({ length: 501 }, (_, id) => ({ id, body: "message" })),
  }
  const last = fingerprint(s, p)
  const same = changes(s, p, last, last)
  assert.equal(same.messages.length, 0)
  assert.match(same.summary, /first 500 tracked/)
  s.files[0].patch = "a".repeat(64000) + "c"
  s.files[1].previous = "renamed.ts"
  p.discussion[3].body = "updated"
  const updated = changes(s, p, fingerprint(s, p), last)
  assert.deepEqual(updated.files, s.files.slice(0, 2))
  assert.deepEqual(updated.messages, [p.discussion[3]])
  s.files.unshift({ file: "addition.ts" })
  assert.doesNotMatch(changes(s, p, fingerprint(s, p), last).summary, /files no longer listed/)
})
