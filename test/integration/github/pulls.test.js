import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile, readdir } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { feature, git } from "../../support/review.js"
import { responses } from "../../support/github.js"
import { catalog } from "../../../dist/github/search.js"
import {
  api,
  github,
  invalidateViews,
  verifyPull,
  pullCommits,
  commitFiles,
} from "../../../dist/github/pulls.js"
import { repository, detail, nativePatches, compare } from "../../../dist/git/comparison.js"
import { emptyBook, reviewID, newNote, saveNote, noteFiles } from "../../../dist/review/feedback.js"
import { identity, writeBook, loadBook, checkpoint, verifyFixes } from "../../../dist/review/store.js"
import { blankDraft, prepareReview } from "../../../dist/review/publication.js"
import { sendReview, validateNotes, settle } from "../../../dist/review/send.js"

const signal = new AbortController().signal
async function openPulls(repo, signal) {
  const list = catalog()
  await list.load(repo, "is:open", signal, () => {})
  return list.view()
}
async function setup(t, auth = true) {
  const root = await tempDirectory(t)
  await feature(root)
  await git(root, "remote", "add", "origin", "git@github.com:acme/relay.git")
  const repo = await repository(root, signal)
  const data = responses(repo.head)
  const calls = []
  const vars = ["GH_TOKEN", "GITHUB_TOKEN", "PATH"]
  const old = vars.map((k) => process.env[k])
  t.after(() =>
    vars.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k]
      else process.env[k] = old[i]
    }),
  )
  if (auth) process.env.GH_TOKEN = "stub"
  else {
    delete process.env.GH_TOKEN
    delete process.env.GITHUB_TOKEN
    // Simulate a machine with Git and no GitHub CLI or credentials.
    const { symlink } = await import("node:fs/promises")
    const { existsSync } = await import("node:fs")
    const bin = await tempDirectory(t)
    await symlink(
      process.env.PATH.split(":")
        .map((dir) => join(dir, "git"))
        .find(existsSync),
      join(bin, "git"),
    )
    process.env.PATH = bin
  }
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const u = new URL(url)
    assert.equal(u.origin, "https://api.github.com")
    assert.equal(opts.headers.Authorization, auth ? "Bearer stub" : undefined)
    assert.equal(opts.redirect, "error")
    const path = u.pathname.replace(/^\/(?:repos\/acme\/relay\/)?/, "")
    if (path === "graphql") {
      assert.equal(opts.method, "POST")
      const { query, variables } = JSON.parse(opts.body)
      assert.match(query, /^query\(/)
      assert.doesNotMatch(query, /mutation/)
      assert.equal(variables.name, "relay")
    } else {
      assert.match(u.pathname, /^\/(?:repos\/acme\/relay\/|search\/issues$|user$)/)
      assert.equal(opts.method, undefined)
    }
    calls.push(path + u.search)
    const result = data[path] ?? (path === "search/issues" && data.pulls)
    if (typeof result === "function") return result(u, opts.signal)
    if (path === "search/issues" && Array.isArray(result))
      return Response.json({
        items: result.map((p) => ({
          ...p,
          repository_url: "https://api.github.com/repos/acme/relay",
          pull_request: {},
        })),
        total_count: result.length,
        incomplete_results: false,
      })
    return result ? Response.json(result) : new Response(null, { status: 403 })
  })
  return { root, repo, data, calls }
}
test("successful last request, secondary limits and retry times are scoped to the right GitHub budget", async (t) => {
  const { budget, RateLimit } = await import("../../../dist/github/limits.js")
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const account = budget("first-test-account")
  await account.observe(
    "core",
    new Response(null, {
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(now / 1000) + 27) },
    }),
  )
  assert.ok(account.until() > now)
  assert.equal(budget("first-test-account").until(), account.until())
  assert.equal(budget("second-test-account").until(), undefined)
  assert.equal(account.until("search"), undefined)
  now += 29000
  assert.equal(account.until(), undefined)
  await account.observe("core", Response.json({ message: "Permission denied" }, { status: 403 }))
  assert.equal(account.until(), undefined)
  await assert.rejects(
    account.observe("core", Response.json({ message: "Secondary rate limit" }, { status: 403 })),
    RateLimit,
  )
  assert.equal(account.until(), now + 60000)
  await assert.rejects(
    account.observe("core", new Response(null, { status: 403, headers: { "retry-after": "120" } })),
    RateLimit,
  )
  assert.equal(account.until(), now + 120000)
})
test("a branch preview is reusable only until GitHub views are invalidated", async (t) => {
  const { repo, calls } = await setup(t)
  const lookup = { controller: new AbortController() }
  const open = (s) => github(repo, undefined, s, undefined, true, undefined, lookup)
  const patch = await open(lookup.controller.signal)
  const count = calls.length
  assert.equal(await open(signal), patch)
  assert.equal(calls.length, count)
  invalidateViews()
  assert.notEqual(await open(signal), patch)
  assert.ok(calls.length > count)
  assert.ok(lookup.controller.signal.aborted)
})
test("quick public reopens use no requests and refresh verifies mutable data without refetching unchanged files", async (t) => {
  const { repo, data, calls } = await setup(t, false)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const details = data["pulls/42"]
  Object.assign(details, { comments: 0, review_comments: 0, commits: 1 })
  data["pulls/42/commits"] = [{ sha: repo.head, commit: { message: "New setting" } }]
  async function load(reopen) {
    const s = await github(repo, undefined, signal, undefined, reopen)
    await pullCommits(s.pull, signal)
    return s
  }
  const first = await load(true)
  assert.equal(first.pull.cachedAt, undefined)
  assert.equal(calls.length, 8)
  assert.equal(
    calls.some((p) => p.includes("/comments")),
    false,
  )
  const count = calls.length
  now += 20000
  assert.equal((await load(true)).pull.cachedAt, now - 20000)
  assert.equal(calls.length, count)
  data["pulls/42/reviews"][0].state = "CHANGES_REQUESTED"
  const updated = await load(false)
  assert.equal(updated.pull.approvals, "Changes requested")
  assert.equal(updated.pull.cachedAt, undefined)
  assert.equal(calls.length - count, 6)
  assert.equal(calls.filter((p) => p.includes("pulls/42/files")).length, 1)
  assert.equal(calls.filter((p) => p.includes("pulls/42/commits")).length, 1)
  t.diagnostic(
    "Anonymous requests including commits: first " + count + ", reopen 0, manual " + (calls.length - count),
  )
  now += 90000
  const afterRefresh = calls.length
  assert.ok((await load(true)).pull.cachedAt)
  assert.equal(calls.length, afterRefresh)
  now += 30001
  details.review_comments = 1
  const comments = await load(true)
  assert.equal(comments.pull.cachedAt, undefined)
  assert.equal(comments.pull.discussion[0].body, "Can we keep the total retry time below two seconds?")
  details.base = { ...details.base, sha: "e".repeat(40) }
  await load(false)
  assert.equal(calls.filter((p) => p.includes("pulls/42/files")).length, 2)
  assert.equal(calls.filter((p) => p.includes("pulls/42/commits")).length, 2)
  const other = { ...repo, head: "d".repeat(40) }
  assert.equal((await github(other, undefined, signal, undefined, true)).pull.cachedAt, undefined)
})
test("signed-in refresh revalidates unchanged pages and never uses validators to send feedback", async (t) => {
  const calls = []
  const path = "/pulls/87"
  const client = await api("example/one", signal, "a", true)
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push(opts.headers["If-None-Match"])
    if (opts.headers["If-None-Match"]) return new Response(null, { status: 304 })
    return Response.json({ n: 42 }, { headers: { etag: '"abc"', link: '<p>; rel="next"' } })
  })
  const first = await client.read(path)
  first.value.n = 1
  assert.deepEqual(await client.read(path), { value: { n: 42 }, more: true })
  await (await api("example/one", signal, "a")).read(path)
  await (await api("example/one", signal, "b", true)).read(path)
  await (await api("example/two", signal, "a", true)).read(path)
  assert.deepEqual(calls, [undefined, '"abc"', undefined, undefined, undefined])
})
test("signed-in reopens, PR switching, live refresh and a cooldown keep separate budgets", async (t) => {
  const { repo, data, calls } = await setup(t)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const pr = data["pulls/42"]
  Object.assign(pr, { commits: 1, comments: 0, review_comments: 0 })
  data["pulls/42/commits"] = [{ sha: repo.head, commit: { message: "hello" } }]
  async function load(id = 42, reopen = true) {
    const s = await github(repo, id, signal, undefined, reopen)
    if (id === 42) await pullCommits(s.pull, signal)
    return s
  }
  const first = await load()
  assert.ok(first.pull.authenticated)
  await load(73)
  const before = calls.length
  assert.ok((await load()).pull.cachedAt)
  assert.equal(calls.length, before)
  data["pulls/42/reviews"][0].state = "CHANGES_REQUESTED"
  const fresh = await load(42, false)
  assert.equal(fresh.pull.approvals, "Changes requested")
  assert.equal(calls.filter((p) => p.startsWith("pulls/42/files")).length, 1)
  assert.equal(calls.filter((p) => p.startsWith("pulls/42/commits")).length, 1)
  invalidateViews()
  assert.equal((await load()).pull.cachedAt, undefined)
  now += 31000
  data["pulls/42"] = () => new Response(null, { status: 429, headers: { "retry-after": "80" } })
  assert.equal((await load()).pull.retryAt, now + 80000)
  const total = calls.length
  assert.equal((await load(42, false)).pull.retryAt, now + 80000)
  await assert.rejects(verifyPull(fresh.pull, signal), /rate limit/)
  assert.equal(calls.length, total)
  now += 81000
  data["pulls/42"] = pr
  assert.equal((await load()).pull.cachedAt, undefined)
})
test("public fallback keeps the last complete PR during a cooldown, never validates from it and expires", async (t) => {
  const { repo, data, calls } = await setup(t, false)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const s = await github(repo, 42, signal)
  const d = data["pulls/42"]
  data["pulls/42"] = () => new Response(null, { status: 429, headers: { "retry-after": "45" } })
  const cached = await github(repo, 42, signal)
  assert.equal(cached.pull.retryAt, now + 45000)
  assert.equal(cached.pull.cachedAt, now)
  assert.equal(cached.files[0].patch, s.files[0].patch)
  const total = calls.length
  now += 20000
  assert.ok((await github(repo, 42, signal)).pull.cachedAt)
  await assert.rejects(verifyPull(cached.pull, signal), /rate limit/)
  await assert.rejects(github(repo, 73, signal), /rate limit/)
  assert.equal(calls.length, total)
  await openPulls(repo, signal)
  assert.equal(calls.length, total + 1)
  data["pulls/42"] = d
  now += 25001
  assert.equal((await github(repo, 42, signal)).pull.cachedAt, undefined)
  now += 3600001
  data["pulls/42"] = () => new Response(null, { status: 429, headers: { "retry-after": "45" } })
  await assert.rejects(github(repo, 42, signal), /rate limit/)
  now += 46000
  data["pulls/42"] = d
  await github(repo, 42, signal)
})
test("read current PR by tracking branch, follow pages, include discussions and never invoke local diff", async (t) => {
  const { repo, data, calls } = await setup(t)
  const fileList = data["pulls/42/files"]
  data["pulls/42/files"] = (u) =>
    u.searchParams.get("page") === "1"
      ? Response.json([fileList[0]], { headers: { link: '<https://other.invalid/>; rel="next"' } })
      : Response.json([fileList[1]])
  data["pulls/42"].body = "Read\r\nme"
  data["pulls/42/comments"].push({
    node_id: "reply",
    id: 2,
    in_reply_to_id: 1,
    path: "config.ts",
    side: "LEFT",
    line: 1,
    body: "Please keep this.",
    user: { login: "sam" },
  })
  data["pulls/42/comments"].push({ id: 3, path: ".env", body: "private" })
  const picker = await openPulls(repo, signal)
  assert.match(picker.items[1], /^#73/)
  const s = await github(
    { ...repo, branch: "local", upstream: { name: "origin/feature/retry" } },
    undefined,
    signal,
  )
  assert.match(calls[1], /head=acme%3Afeature%2Fretry/)
  assert.equal(s.files.length, 2)
  assert.equal(s.pull.ci, "failed")
  assert.equal(s.pull.unresolved, 1)
  assert.equal(s.pull.approvals, "1 approved")
  assert.deepEqual(s.pull.incomplete, [])
  assert.deepEqual(
    s.pull.discussion.map((q) => q.state),
    ["Description", "Unresolved", "Unresolved", "APPROVED", "Comment"],
  )
  assert.equal(s.pull.discussion[0].body, "Read\nme")
  assert.equal(s.pull.discussion[2].side, "old")
  assert.equal(s.pull.discussion[1].line, 2)
  let diff = false
  await nativePatches(
    s,
    {
      vcs: {
        diff() {
          diff = true
        },
      },
    },
    signal,
  )
  assert.equal(diff, false)
  const patch = await detail(s, s.files[0], false, signal)
  assert.match(patch.text, /timeout = 750/)
  assert.doesNotMatch(patch.text, /timeout = 2000/)
})
test("public PR, partial status, missing resolution and no hidden authentication traffic", async (t) => {
  const { repo, data, calls } = await setup(t, false)
  delete data["pulls/73/reviews"]
  delete data["commits/" + "c".repeat(40) + "/check-runs"]
  data["pulls/73"].mergeable = null
  const s = await github(repo, 73, signal)
  assert.equal(s.pull.unresolved, undefined)
  assert.equal(s.pull.discussion[0].state, "Inline")
  assert.equal(s.pull.merge, "Merge unknown")
  assert.deepEqual(s.pull.incomplete.sort(), ["checks", "reviews"])
  assert.equal(s.pull.approvals, "Review unknown")
  assert.equal(s.pull.ci, "unknown")
  assert.ok(!calls.includes("graphql"))
  const reads = calls.length
  await assert.rejects(prepareReview(s, blankDraft(s.pull), "APPROVE", signal), /Sign in with gh/)
  assert.equal(calls.length, reads)
})
test("PR lookup fails closed for ambiguity, missing access, rate limit, bad response and cancellation", async (t) => {
  const { repo, data, calls } = await setup(t)
  await assert.rejects(openPulls({ ...repo, remote: "none" }, signal), /Git remote/)
  await assert.rejects(github({ ...repo, branch: "detached abc" }, undefined, signal), /Detached/)
  assert.equal(calls.length, 0)
  data.pulls = [data.pulls[0], data.pulls[0]]
  await assert.rejects(github(repo, undefined, signal), /Multiple PRs/)
  data.pulls = []
  await assert.rejects(github(repo, undefined, signal), /No open PR/)
  delete data.pulls
  await assert.rejects(openPulls(repo, signal), /access denied/)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  data.pulls = () => new Response(null, { status: 429 })
  await assert.rejects(openPulls(repo, signal), /rate limit/)
  const attempts = calls.length
  now += 20000
  await assert.rejects(openPulls(repo, signal), /rate limit/)
  assert.equal(calls.length, attempts)
  now += 41000
  data.pulls = () => new Response(null, { status: 502 })
  await assert.rejects(openPulls(repo, signal), /unavailable/)
  const reset = Math.floor(Date.now() / 1000) + 900
  data.pulls = () =>
    new Response(null, {
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
    })
  await assert.rejects(
    openPulls(repo, signal),
    (error) =>
      error.message.includes("retry after " + new Date(reset * 1000).toTimeString().slice(0, 8)) &&
      error.message.includes("d a local changes"),
  )
  now = reset * 1000 + 1
  data.pulls = () => new Response("no json")
  await assert.rejects(openPulls(repo, signal), /Invalid GitHub response/)
  data.pulls = () => new Response(new Uint8Array(12 * 1024 * 1024 + 1))
  await assert.rejects(openPulls(repo, signal), /too large/)
  data.pulls = () => {
    throw Error("network details")
  }
  await assert.rejects(openPulls(repo, signal), /unavailable/)
  const c = new AbortController()
  data.pulls = (_, stop) =>
    new Promise((_, reject) => {
      stop.addEventListener("abort", () => reject(stop.reason))
      c.abort()
    })
  await assert.rejects(openPulls(repo, c.signal), { name: "AbortError" })
})
test("incomplete files and changing revisions prevent a mixed comparison", async (t) => {
  const { repo, data } = await setup(t)
  const p = data["pulls/42"]
  await assert.rejects(github(repo, -1, signal), /Invalid PR number/)
  data["pulls/42"] = { ...p, number: 13 }
  await assert.rejects(github(repo, 42, signal), /Invalid GitHub revision/)
  data["pulls/42"] = { ...p, changed_files: 4 }
  await assert.rejects(github(repo, 42, signal), /Incomplete GitHub/)
  let hits = 0
  data["pulls/42"] = () => Response.json(hits++ ? { ...p, base: { ...p.base, sha: "d".repeat(40) } } : p)
  await assert.rejects(github(repo, 42, signal), /changed while loading/)
  data["pulls/42"] = p
  data.graphql = { errors: [{}] }
  data["pulls/42/reviews"] = [{ user: { login: "a" }, state: "CHANGES_REQUESTED" }]
  data["pulls/42"].mergeable = false
  data["issues/42/comments"] = () => Response.json([], { headers: { Link: '<...>; rel="next"' } })
  const result = await github(repo, 42, signal)
  assert.equal(result.pull.merge, "Conflicts")
  assert.equal(result.pull.approvals, "Changes requested")
  assert.deepEqual(result.pull.incomplete, ["comments", "resolution"])
})
test("a private handoff refuses stale notes and a changed checkout or PR, keeping the notes for retry", async (t) => {
  const { repo, root, data } = await setup(t)
  const s = await github(repo, 42, signal)
  const b = emptyBook(reviewID(s))
  const n = newNote(s, s.files[0], await identity(s, s.files[0], signal))
  n.quote = s.pull.discussion[0]
  saveNote(b, n, "Please consider this", false)
  const store = await tempDirectory(t)
  const dir = join(store, reviewID(s)),
    local = join(store, reviewID(repo))
  const previous = await writeBook(local, emptyBook(reviewID(repo)), (b) => {
    b.marks.example = { stamp: "keep" }
  })
  let book = await writeBook(dir, b, () => {})
  const dest = { directory: root, session: "one", active: () => true }
  const requests = []
  const ctx = {
    ui: {
      router: { current: () => ({ type: "session", sessionID: "one" }) },
      panel: { current: () => ({ sessionID: "one" }) },
    },
    data: { session: { get: () => ({ location: { directory: root } }), status: () => "idle" } },
    client: {
      session: {
        get: async () => ({ id: "one", location: { directory: root } }),
        prompt: async (r) => {
          requests.push(r)
          return { sessionID: "one", id: "answer" }
        },
      },
    },
  }
  const opts = () => ({
    repo: s,
    book,
    signal,
    dir,
    dest,
    id: "test",
    ctx,
    update: (value) => (book = value),
  })
  const invalid = await validateNotes(
    s,
    dir,
    book,
    [{ ...n, quote: { ...n.quote, body: "different" } }],
    ctx,
    dest,
    signal,
  )
  assert.deepEqual([...invalid], [n.id])
  await assert.rejects(
    validateNotes({ ...s, branch: "elsewhere" }, dir, book, [n], ctx, dest, signal),
    /Checkout changed/,
  )
  const original = data["pulls/42"].head.sha
  data["pulls/42"].head.sha = "b".repeat(40)
  await assert.rejects(verifyPull(s.pull, signal), /PR changed/)
  await assert.rejects(sendReview(opts()), /PR changed/)
  assert.equal(requests.length, 0)
  assert.equal(book.attempt, undefined)
  assert.equal(book.notes[0].status, "pending")
  data["pulls/42"].head.sha = original
  const quoted = data["pulls/42/comments"]
  data["pulls/42/comments"] = []
  let stale
  await assert.rejects(sendReview({ ...opts(), recheck: (ids) => (stale = ids) }), /discussion changed/)
  assert.deepEqual([...stale], [n.id])
  assert.equal(requests.length, 0)
  assert.equal(book.attempt, undefined)
  data["pulls/42/comments"] = quoted
  assert.deepEqual(await loadBook(local, previous.review), previous)
  const cfg = join(root, "config.ts")
  const getter = ctx.client.session.get
  ctx.client.session.get = async () => {
    await writeFile(cfg, "export const timeout = 5001\n")
    return getter()
  }
  await assert.rejects(sendReview(opts()), /Files changed/)
  assert.equal(requests.length, 0)
  assert.equal((await readdir(dir)).length, 1)
  ctx.client.session.get = getter
  assert.equal(await sendReview(opts()), "one")
  assert.match(requests[0].text, /retry time/)
  assert.doesNotMatch(requests[0].text, /load test/)
  const saved = await loadBook(dir, book.review)
  assert.equal(saved.snapshot.local, reviewID(repo))
  assert.equal(saved.notes[0].status, "sent")
  const branch = await loadBook(local, previous.review)
  assert.deepEqual(branch.link, { number: 42, slug: "acme/relay" })
  assert.deepEqual(branch.marks, previous.marks)
  const snapshot = checkpoint(dir, saved.snapshot)
  const fixes = { ...repo, fixes: branch.link }
  await verifyFixes(fixes, saved, signal)
  assert.deepEqual((await compare(fixes, "since", "", signal, snapshot)).files, [])
  await git(root, "add", ".")
  await git(root, "commit", "-qm", "Commit existing edits")
  await writeFile(cfg, "export const timeout = 700\n")
  await git(root, "commit", "-qam", "Update timeout")
  await writeFile(join(root, "new.ts"), "// additional change\n")
  const now = { ...(await repository(root, signal)), fixes: branch.link }
  await verifyFixes(now, saved, signal)
  const delta = await compare(now, "since", "", signal, snapshot)
  assert.deepEqual(
    delta.files.map((f) => f.file),
    ["config.ts", "new.ts"],
  )
  const patch = await detail(delta, delta.files[0], false, signal)
  assert.match(patch.text, /-export const timeout = 5001/)
  assert.match(patch.text, /\+export const timeout = 700/)
  assert.equal(noteFiles(delta, saved).get("config.ts")[0].id, n.id)
  // Local commits have moved beyond the published head. An analysis request
  // on that PR must not consume or replace the working-tree checkpoint.
  const published = await github(await repository(root, signal), 42, signal)
  const question = newNote(
    published,
    published.files[0],
    await identity(published, published.files[0], signal),
  )
  book = await writeBook(dir, saved, (b) => {
    b.run.outcome = "succeeded"
    saveNote(b, question, "Explain the original diff", false)
  })
  assert.equal(await sendReview({ ...opts(), repo: published, id: "analysis" }), "one")
  assert.match(requests[1].text, /Analysis only/)
  assert.equal(book.notes[1].analysis, true)
  assert.deepEqual(book.snapshot, saved.snapshot)
  assert.deepEqual(await loadBook(local, previous.review), branch)
  assert.deepEqual((await compare(now, "since", "", signal, snapshot)).files, delta.files)
  await assert.rejects(verifyFixes({ ...now, branch: "other" }, saved, signal), /No matching/)
  await assert.rejects(verifyFixes({ ...now, head: "f".repeat(40) }, saved, signal), /history changed/)
  await git(root, "remote", "set-url", "origin", "https://github.com/acme/different.git")
  await assert.rejects(verifyFixes(now, saved, signal), /No matching/)
  await assert.rejects(validateNotes(now, dir, saved, [], ctx, dest, signal), /No matching/)
})

test("analysis on another PR never adopts or erases a verification checkpoint", async (t) => {
  const { repo } = await setup(t)
  const s = await github(repo, 73, signal)
  const base = await tempDirectory(t)
  const dir = join(base, reviewID(s))
  const b = emptyBook(reviewID(s))
  const n = newNote(s, s.files[0], await identity(s, s.files[0], signal))
  saveNote(b, n, "Explain this", false)
  const snapshot = { id: "a".repeat(36), head: repo.head, tree: repo.head, local: reviewID(repo) }
  b.snapshot = snapshot
  b.attempt = { id: "a", ids: [n.id], text: "Explain", target: "demo", analysis: true }
  const saved = await settle(dir, b, true)
  assert.deepEqual(saved.snapshot, snapshot)
  assert.equal(saved.notes[0].analysis, true)
  assert.deepEqual(await readdir(base), [reviewID(s)])
})

test("files and discussion are available before CI finishes, and cancellation prevents late updates", async (t) => {
  const { repo, data } = await setup(t)
  const checks = "commits/" + repo.head + "/check-runs"
  const original = data[checks]
  const gate = Promise.withResolvers()
  data[checks] = async () => {
    await gate.promise
    return Response.json(original)
  }
  const seen = Promise.withResolvers()
  const done = Promise.withResolvers()
  const abort = new AbortController()
  const s = await github(repo, 42, abort.signal, (initial, p) => {
    if (p.discussion.length) seen.resolve(p)
    if (p.ci === "failed") done.resolve({ initial, p })
  })
  assert.equal(s.files.length, 2)
  assert.equal((await seen.promise).ci, "loading…")
  gate.resolve()
  assert.equal((await done.promise).initial, s.pull)
  assert.equal((await done.promise).p.discussion.length, 3)
  const slow = Promise.withResolvers()
  const called = Promise.withResolvers()
  data["pulls/42/comments"] = async () => {
    await slow.promise
    called.resolve()
    return Response.json([])
  }
  const states = []
  await github(repo, 42, abort.signal, (_, p) => states.push(p))
  abort.abort()
  const before = states.length
  slow.resolve()
  await called.promise
  await new Promise((r) => setImmediate(r))
  assert.equal(states.length, before)
})

test("revalidate only quoted sources and detect edits, deletion or moved lines at the same revision", async (t) => {
  const { repo, data, calls } = await setup(t)
  data["pulls/42"].body = "Original"
  const { pull } = await github(repo, 42, signal)
  const [description, inline, review, comment] = pull.discussion
  const offset = calls.length
  assert.deepEqual([...(await verifyPull(pull, signal, [inline, inline]))], [])
  assert.deepEqual(
    calls.slice(offset).map((s) => s.split("?")[0]),
    ["pulls/42/comments", "pulls/42"],
  )
  data["pulls/42/comments"][0].line++
  data["pulls/42"].body = "Edited"
  data["pulls/42/reviews"][0].body = "Different"
  data["issues/42/comments"] = []
  assert.deepEqual(
    [...(await verifyPull(pull, signal, [description, inline, review, comment]))],
    ["description", "comment1", "review", "other"],
  )
})

test("a PR head branch or repository change invalidates the handoff even at the same SHA", async (t) => {
  const { repo, data } = await setup(t)
  const { pull } = await github(repo, 42, signal)
  const head = data["pulls/42"].head
  head.ref = "replacement"
  await assert.rejects(verifyPull(pull, signal), /PR changed/)
  head.ref = pull.branch
  head.repo = null
  await assert.rejects(verifyPull(pull, signal), /PR changed/)
})

test("a verified comparison is reused across files but never across revisions", async (t) => {
  const { repo, data, calls } = await setup(t)
  const { comparisons } = await import("../../../dist/review/unseen.js")
  const s = await github(repo, 42, signal)
  const f = s.files[0]
  f.newID = "e".repeat(40)
  const old = { head: "c".repeat(40), base: s.pull.base }
  const key = "compare/" + old.head + "..." + s.pull.head
  data[key] = {
    status: "ahead",
    merge_base_commit: { sha: old.head },
    files: [
      {
        ...data["pulls/42/files"][0],
        sha: f.newID,
        patch: "@@ -2 +2 @@\n-old\n+new",
        additions: 1,
        deletions: 1,
      },
    ],
  }
  const load = comparisons()
  assert.equal((await load(s, f, old, signal)).delta, true)
  assert.equal((await load(s, { ...f, newID: "0".repeat(40) }, old, signal)).delta, undefined)
  assert.equal(calls.filter((p) => p.startsWith("compare/")).length, 1)
  data[key].status = "diverged"
  assert.equal((await comparisons()(s, f, old, signal)).delta, undefined)
  assert.equal((await load(s, f, { ...old, head: "bad" }, signal)).delta, undefined)
  assert.equal((await load(s, f, { ...old, head: "a".repeat(40) }, signal)).delta, undefined)
})

test("bounded PR loads cross GitHub search windows without losing equal timestamps", async (t) => {
  const { repo, data, calls } = await setup(t)
  const rows = Array.from({ length: 12037 }, (_, i) => ({
    title: "Fix " + i,
    user: { login: "sam" },
    number: 12037 - i,
    created_at: new Date(Date.UTC(2026, 0, 1) - Math.floor(i / 3) * 1000).toISOString().replace(".000Z", "Z"),
    repository_url: "https://api.github.com/repos/acme/relay",
    pull_request: { merged_at: "2026-02-01" },
    state: "closed",
  }))
  data["search/issues"] = (u) => {
    const q = u.searchParams.get("q"),
      p = Number(u.searchParams.get("page"))
    assert.match(q, /^repo:acme\/relay is:pr is:merged author:sam/)
    assert.equal(u.searchParams.get("sort"), "created")
    assert.ok(p > 0 && p <= 10)
    const end = q.split("created:<=")[1]
    const offset = end ? rows.findIndex((row) => row.created_at <= end) : 0
    return Response.json({
      items: rows.slice(offset + (p - 1) * 100, offset + p * 100),
      total_count: rows.length - offset,
      incomplete_results: false,
    })
  }
  const list = catalog()
  const load = (more) => list.load(repo, "is:merged author:sam", signal, () => {}, more)
  await load(false)
  assert.equal(calls.length, 1)
  assert.equal(list.view().remaining, 11937)
  assert.equal(list.view().next, 900)
  await load(true)
  assert.equal(list.view().items.length, 1000)
  assert.equal(list.view().next, 1000)
  for (let i = 0; i < 14 && list.view().next; i++) {
    const old = calls.length
    await load(true)
    assert.ok(calls.length - old <= 10)
  }
  const view = list.view()
  assert.equal(view.remaining, 0)
  assert.equal(view.next, 0)
  assert.equal(view.partial, false)
  assert.deepEqual(
    view.items.map((s) => Number(s.slice(1).split(" ")[0])),
    rows.map((p) => p.number),
  )
})
test("review requests use the signed-in reviewer and page by update time, even past 1,000 PRs", async (t) => {
  const { repo, data } = await setup(t)
  const rows = Array.from({ length: 1003 }, (_, i) => ({
    number: i + 1,
    title: "Update " + i,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: new Date(Date.UTC(2026, 0, 1) - i * 1000).toISOString().replace(".000Z", "Z"),
    repository_url: "https://api.github.com/repos/acme/relay",
    pull_request: {},
    state: "open",
  }))
  data["search/issues"] = (u) => {
    const query = u.searchParams.get("q")
    assert.equal(u.searchParams.get("sort"), "updated")
    assert.equal(u.searchParams.get("order"), "desc")
    const older = query.includes("updated:<=")
    assert.equal(
      query,
      "repo:acme/relay is:pr is:open user-review-requested:reviewer" +
        (older ? " updated:<=" + rows[999].updated_at : ""),
    )
    const offset = older ? 999 : 0
    const start = offset + (Number(u.searchParams.get("page")) - 1) * 100
    return Response.json({ items: rows.slice(start, start + 100), total_count: rows.length - offset })
  }
  const list = catalog()
  for (const more of [false, true, true])
    await list.load(repo, "is:open user-review-requested:@me", signal, () => {}, more)
  assert.equal(list.view().remaining, 0)
  assert.deepEqual(
    list.view().items.map((row) => Number(row.split(" ")[0].slice(1))),
    rows.map((row) => row.number),
  )
})
test("partial results, wrong repositories, failed filters and anonymous account filters are explicit", async (t) => {
  const { repo, data } = await setup(t, false)
  const request = (query = "is:open") => catalog().load(repo, query, signal, () => {})
  await assert.rejects(request("author:@me"), /Sign in/)
  await assert.rejects(request("user-review-requested:@me"), /Sign in/)
  data["search/issues"] = () => new Response(null, { status: 422 })
  await assert.rejects(request(), /filters/)
  data["search/issues"] = {
    total_count: 13,
    items: [{ number: 2, pull_request: {}, repository_url: "https://api.github.com/repos/other/project" }],
  }
  await assert.rejects(request(), /Unexpected GitHub/)
  data["search/issues"] = { total_count: 1, incomplete_results: true, items: [] }
  const list = catalog()
  await list.load(repo, "", signal, () => {})
  assert.equal(list.view().partial, true)
  assert.equal(list.view().remaining, 1)
})

test("PR history verifies immutable revisions, keeps sensitive patches hidden and rejects a changed PR", async (t) => {
  const { repo, data, calls } = await setup(t)
  const { pull } = await github(repo, 42, signal)
  const sha = "2".repeat(40)
  assert.ok(!calls.some((c) => c.startsWith("pulls/42/commits")))
  data["pulls/42/commits"] = [
    { sha, commit: { message: "First\r\n\nBody", author: { name: "A Developer" } } },
    { sha: pull.head, author: { login: "sam" }, commit: { message: "Last" } },
  ]
  const list = await pullCommits(pull, signal)
  assert.deepEqual(
    list.map((c) => [c.by, c.message]),
    [
      ["sam", "Last"],
      ["A Developer", "First\n\nBody"],
    ],
  )
  data["commits/" + sha] = (u) =>
    u.searchParams.get("page") === "1"
      ? Response.json(
          { sha, files: [data["pulls/42/files"][0]] },
          { headers: { link: '<https://other.invalid/>; rel="next"' } },
        )
      : Response.json({ sha, files: [{ filename: ".env", patch: "SECRET" }] })
  const files = await commitFiles(pull, sha, signal)
  assert.equal(files.length, 2)
  assert.equal(files[1].patch, undefined)
  await assert.rejects(commitFiles(pull, "../bad", signal), /Invalid commit/)
  data["commits/" + sha] = { sha: pull.head, files: [] }
  await assert.rejects(commitFiles(pull, sha, signal), /Invalid commit/)
  data["pulls/42/commits"][0].sha = "bad"
  await assert.rejects(pullCommits(pull, signal), /Invalid commit/)
  data["pulls/42"].head.sha = sha
  await assert.rejects(pullCommits(pull, signal), /PR changed/)
})

test("a delayed pre-write response cannot repopulate a cleared PR cache", async (t) => {
  const { repo, data } = await setup(t)
  const path = "commits/" + repo.head + "/check-runs",
    original = data[path]
  const started = Promise.withResolvers(),
    gate = Promise.withResolvers()
  data[path] = async () => {
    started.resolve()
    await gate.promise
    return Response.json(original)
  }
  const old = github(repo, 42, signal)
  await Promise.race([started.promise, old.then(() => assert.fail("expected a pending check"))])
  invalidateViews()
  gate.resolve()
  await old
  data[path] = original
  data["pulls/42"].title = "Updated after write"
  const now = await github(repo, 42, signal, undefined, true)
  assert.equal(now.pull.title, "Updated after write")
  assert.equal(now.pull.cachedAt, undefined)
})
