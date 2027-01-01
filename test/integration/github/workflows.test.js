import { createRoot } from "solid-js"
import test from "node:test"
import assert from "node:assert/strict"
import { setTimeout as sleep } from "node:timers/promises"
import { tempDirectory } from "../../support/temp.js"
import { feature, git } from "../../support/review.js"
import { env } from "../../support/env.js"
import { workflows } from "../../../dist/review/workflows.js"
import { replySource } from "../../../dist/review/feedback.js"
import { repository } from "../../../dist/git/comparison.js"

test("review actions preserve destinations through worktrees, jobs, issues, a rewritten commit and PR editing", async (t) => {
  const root = await tempDirectory(t)
  await feature(root)
  await git(root, "remote", "add", "origin", "https://github.com/acme/relay.git")
  const signal = new AbortController().signal
  const info = await repository(root, signal),
    head = info.head,
    base = await git(root, "rev-parse", "origin/master")
  const comment = {
    id: "c",
    state: "Unresolved",
    side: "new",
    body: "change value",
    author: "sam",
    path: "config.ts",
    line: 1,
  }
  const pull = {
    number: 4,
    slug: "acme/relay",
    sameRepo: true,
    base,
    head,
    branch: info.branch,
    discussion: [comment],
    incomplete: [],
    ci: "failure",
    approvals: "Changes requested",
    merge: "No conflicts",
  }
  const s = {
    ...info,
    base: "origin/master",
    scope: "branch",
    files: [{ file: "config.ts", status: "M" }],
    pull,
  }
  const run = {
    name: "unit",
    id: 45,
    head_sha: head,
    status: "completed",
    conclusion: "failure",
    output: { summary: "Check failed" },
  }
  const pr = {
    number: 4,
    title: "Testing",
    draft: true,
    head: { sha: head, ref: info.branch, repo: { full_name: pull.slug } },
    base: { sha: base, ref: "master" },
  }
  const data = {
    user: { login: "test" },
    pulls: [],
    "pulls/4": pr,
    "pulls/4/comments": [
      { node_id: "c", path: "config.ts", body: comment.body, user: { login: "sam" }, line: 1, side: "RIGHT" },
    ],
    "branches/feature/retry": { commit: { sha: head } },
    "branches/master": { commit: { sha: base } },
    ["git/trees/" + head]: {
      tree: [
        { path: "config.ts", type: "blob", mode: "100644" },
        { path: ".env", type: "blob", mode: "100644" },
      ],
    },
    ["commits/" + head + "/check-runs"]: { total_count: 1, check_runs: [run] },
    "check-runs/45/annotations": [
      { path: "config.ts", start_line: 2, message: "failure", annotation_level: "error" },
    ],
    "issues/5": { title: "Wrong value", user: { login: "someone" }, body: "item" },
    "issues/5/comments": [{ user: { login: "reviewer" }, body: "example" }],
    "pulls/4/commits": [{ sha: head, commit: { message: "fix" } }],
    ["commits/" + head]: {
      sha: head,
      files: [
        {
          filename: "config.ts",
          sha: head,
          status: "modified",
          patch: "@@ -1 +1 @@\n-a\n+b",
          additions: 1,
          deletions: 1,
        },
      ],
    },
  }
  const fetch = globalThis.fetch
  env(t, "GH_TOKEN", "fake")
  t.after(() => {
    globalThis.fetch = fetch
  })
  let writes = 0
  globalThis.fetch = async (url, init) => {
    const key = decodeURIComponent(new URL(url).pathname.replace(/^\/(?:repos\/acme\/relay\/)?/, ""))
    if (init.method === "POST") {
      writes++
      const body = JSON.parse(init.body)
      return Response.json({ ...pr, title: body.title, body: body.body })
    }
    return data[key] ? Response.json(data[key]) : new Response(null, { status: 404 })
  }
  let page, pending, opened, message, received, updated, session, stored
  const ui = {
    open: (p) => {
      page = p
    },
    edit: (title, initial, save) => {
      page = { title, initial, save }
    },
    menu: (title, items) => {
      page = { title, items }
    },
    load: (title, fn) => {
      pending = fn(signal).then(ui.open)
      return pending
    },
  }
  const chat = { id: "mySession", location: { directory: root }, title: "Focus" }
  const ctx = {
    storage: {
      store: () => [
        { visits: {} },
        async (fn) => {
          stored = { visits: {} }
          fn(stored)
        },
      ],
    },
    ui: {
      router: {
        navigate: (v) => {
          session = v.sessionID
        },
      },
    },
    client: {
      session: {
        list: async () => ({ data: [chat] }),
        get: async () => chat,
        create: async () => ({ ...chat, id: "new" }),
      },
    },
  }
  const book = {
    notes: [{ status: "pending" }],
    run: { outcome: "failed", tests: [{ status: "FAIL", detail: "config.ts:2:1" }] },
  }
  const flow = createRoot((dispose) => {
    t.after(dispose)
    return workflows({
      ctx,
      ui,
      state: () => s,
      book: () => book,
      active: () => true,
      notice: (v) => {
        message = v
      },
      ask: (v) => {
        message = v
      },
      comment: (v) => {
        received = v
      },
      show: (v) => {
        opened = v
      },
      pick: (v) => {
        opened = v
      },
      route: (v) => {
        opened = v
      },
      syntax: () => ({}),
      replace: (q, d, h) => {
        updated = { q, d, h }
      },
    })
  })
  async function choose(prefix) {
    const item = page.items.find((i) => i.name.includes(prefix))
    assert.ok(item, prefix + " in " + page.items.map((x) => x.name))
    assert.equal(item.disabled, undefined)
    await item.run()
    await pending
  }
  flow.catchup(s, pull)
  await choose("@sam")
  assert.equal(received, comment)
  await choose("config.ts")
  assert.equal(opened, "config.ts")
  flow.blockers(s, pull)
  await choose("conversations")
  assert.equal(opened, "Discussion")
  await choose("Changed files")
  await choose("Inspect checks")
  await choose("unit")
  await choose("Ask privately")
  assert.match(message, /Check failed/)
  await choose("error")
  assert.match(page.body, /timeout = 500/)
  await choose("Read entire")
  flow.browse(s, pull)
  await pending
  assert.equal(page.items.length, 1)
  await choose("config.ts")
  flow.sessions(s, pull)
  await pending
  await choose("Resume")
  assert.equal(session, "mySession")
  await choose("Start session")
  assert.equal(session, "new")
  flow.issuePicker(s)
  await page.save("5")
  await choose("@reviewer")
  await choose("Include")
  await choose("Ask privately")
  assert.match(message, /example/)
  flow.testReport(s)
  await choose("config.ts")
  assert.match(page.body, /timeout = 2000/)
  await choose("Back to report")
  const draft = { body: "Done", source: replySource(comment), commits: ["a".repeat(40)] }
  flow.replace(comment, draft, pull)
  await pending
  await choose("fix")
  assert.equal(updated, undefined)
  data["pulls/4/comments"][0].body = "edited"
  await assert.rejects(choose("Confirm"), /comment changed/)
  assert.equal(updated, undefined)
  data["pulls/4/comments"][0].body = comment.body
  await choose("Confirm")
  assert.equal(updated.h, head)
  assert.equal(updated.d.body, "Done")
  await flow.report(s)
  await choose("Prepare PR")
  await choose("Edit PR draft")
  await choose("Edit title")
  page.save("A better title")
  await choose("Inspect reported")
  await choose("Append")
  await choose("Render")
  assert.match(page.body, /FAIL/)
  await choose("Back to draft")
  await choose("Review branch")
  await choose("Prepare PR")
  await choose("Switch to ready")
  await choose("Switch to draft")
  await choose("Preview GitHub")
  assert.equal(writes, 0)
  assert.match(page.body, /A better title/)
  await page.publish()
  assert.equal(writes, 1)
  assert.equal(opened, 4)
  await sleep(320)
  assert.equal(Object.keys(stored.visits).length, 1)
})
