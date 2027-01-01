import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { tempDirectory } from "../../support/temp.js"
import { setupPR } from "../../support/github.js"
import { git } from "../../support/review.js"
import { github } from "../../../dist/github/pulls.js"
import { conversationClient, reviewClient, ReviewRejected } from "../../../dist/github/reviews.js"
import { repository, detail } from "../../../dist/git/comparison.js"
import { anchor, sourceLines, emptyBook, reviewID } from "../../../dist/review/feedback.js"
import {
  publishAction,
  settleAction,
  blankDraft,
  prepareReview,
  publishReview,
  validateAnchors,
} from "../../../dist/review/publication.js"
import { writeBook, loadBook } from "../../../dist/review/store.js"
const signal = new AbortController().signal

async function setup(t) {
  const root = await tempDirectory(t),
    dir = await tempDirectory(t)
  const data = await setupPR({ home: dir, root, env: {} })
  const previous = process.env.GH_TOKEN
  process.env.GH_TOKEN = "fixture"
  t.after(() => {
    if (previous === undefined) delete process.env.GH_TOKEN
    else process.env.GH_TOKEN = previous
  })
  const posts = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const u = new URL(url)
    assert.equal(u.origin, "https://api.github.com")
    assert.equal(init.headers.Authorization, "Bearer fixture")
    assert.equal(init.redirect, "error")
    const path = u.pathname.replace(/^\/(?:repos\/acme\/relay\/)?/, "")
    if (
      init.method === "POST" &&
      data.action &&
      (path !== "graphql" || JSON.parse(init.body).query.startsWith("mutation"))
    ) {
      const payload = JSON.parse(init.body)
      posts.push({ path, payload })
      return data.action(payload)
    }
    if (init.method === "POST" && path !== "graphql") {
      assert.equal(path, "pulls/42/reviews")
      const payload = JSON.parse(init.body)
      posts.push(payload)
      if (data.reply) return data.reply()
      return Response.json({ id: 88, state: "COMMENTED", user: data.user, commit_id: payload.commit_id })
    }
    if (path === "user") assert.equal(u.pathname, "/user")
    return Response.json(data[path])
  })
  const s = await github(await repository(root, signal), 42, signal)
  const b = emptyBook(reviewID(s))
  const d = blankDraft(s.pull)
  const lines = sourceLines((await detail(s, s.files[0], false, signal)).text)
  d.comments.push(
    { body: "Old", file: "config.ts", anchor: anchor(lines, 0) },
    { body: "Added", file: "config.ts", anchor: anchor(lines, 1, 2) },
    { body: "File", file: "retry.ts" },
  )
  b.github = d
  const store = join(dir, "book")
  let current = b
  const save = async (fn) => {
    current = await writeBook(store, current, fn)
  }
  return { s, data, d, posts, save, read: () => loadBook(store, b.review), store, b }
}
test("only explicitly previewed text may post and the remote and viewer must still match", async (t) => {
  const { s, d, data, save, posts, read } = await setup(t)
  const p = await prepareReview(s, d, "COMMENT", signal)
  assert.equal(posts.length, 0)
  const send = () => publishReview(s, d, p, save, signal)
  const other = { ...s, pull: { ...s.pull, number: 73 } }
  await assert.rejects(publishReview(other, d, p, save, signal), /preview again/)
  d.body = "unexpected"
  await assert.rejects(send(), /preview again/)
  d.body = ""
  data.user.login = "someone-else"
  await assert.rejects(send(), /account changed/)
  data.user.login = p.login
  const pr = data["pulls/42"]
  for (const [key, value, pattern] of [
    ["state", "closed", /closed/],
    ["merged", true, /merged/],
    ["base", { sha: "e".repeat(40) }, /PR changed/],
    ["base", { ...pr.base, ref: "other" }, /PR changed/],
    ["head", { ...pr.head, repo: { full_name: "fork/repo" } }, /PR changed/],
    ["head", { ...pr.head, ref: "moved" }, /PR changed/],
    ["user", { login: "other" }, /PR changed/],
  ]) {
    const before = pr[key]
    pr[key] = value
    await assert.rejects(send(), pattern)
    pr[key] = before
  }
  pr.draft = true
  await assert.rejects(prepareReview(s, d, "APPROVE", signal), /Draft PR/)
  data.user.login = "sam"
  await assert.rejects(prepareReview(s, d, "APPROVE", signal), /own PR/)
  data.user.login = p.login
  await git(s.root, "remote", "set-url", "origin", "git@github.com:acme/different.git")
  await assert.rejects(send(), /PR changed/)
  assert.equal(posts.length, 0)
  await git(s.root, "remote", "set-url", "origin", "git@github.com:acme/relay.git")
  assert.equal(await send(), 88)
  assert.deepEqual(posts, [p.payload])
  assert.equal((await read()).github, undefined)
  assert.deepEqual((await read()).published, { id: 88, login: p.login, head: s.pull.head, event: "COMMENT" })
})
test("moved, missing or inaccessible lines cannot silently transfer to a later revision", async (t) => {
  const { s, d, posts } = await setup(t)
  const newer = { ...s, pull: { ...s.pull, head: "f".repeat(40) } }
  await assert.rejects(prepareReview(newer, d, "COMMENT", signal), /PR changed/)
  await validateAnchors(newer, d, signal)
  const moved = structuredClone(newer)
  moved.files[0].patch = moved.files[0].patch.replace("retries = 1", "retries = 0")
  await assert.rejects(validateAnchors(moved, d, signal), /Moved lines/)
  await assert.rejects(validateAnchors({ ...s, files: [] }, d, signal), /Recheck file/)
  assert.equal(posts.length, 0)
})
test("an ambiguous write is durable and cannot be automatically retried by another window", async (t) => {
  const { s, d, data, posts, save, read, b, store } = await setup(t)
  const p = await prepareReview(s, d, "COMMENT", signal)
  data.reply = () => {
    throw Error("response lost")
  }
  await assert.rejects(publishReview(s, d, p, save, signal), /Delivery unknown/)
  const reloaded = await read()
  assert.deepEqual(reloaded.github.sending, { event: "COMMENT", login: "reviewer" })
  await assert.rejects(prepareReview(s, reloaded.github, "COMMENT", signal), /Delivery unknown/)
  await assert.rejects(
    publishReview(s, d, p, (fn) => writeBook(store, b, fn), signal),
    /another window/,
  )
  assert.equal(posts.length, 1)
})
test("definitive rejections keep the draft editable, ambiguous responses never trigger a second POST", async (t) => {
  const { s, d, data, save, read, posts } = await setup(t)
  const p = await prepareReview(s, d, "COMMENT", signal)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  for (const status of [401, 403, 404, 409, 422, 429]) {
    data.reply = () => new Response(null, { status })
    await assert.rejects(publishReview(s, d, p, save, signal), ReviewRejected)
    assert.deepEqual((await read()).github, d)
  }
  await assert.rejects(reviewClient(s, s.pull, "COMMENT", signal), /rate limit · retry after/)
  now += 61000
  const client = await reviewClient(s, s.pull, "COMMENT", signal)
  await assert.rejects(client.post({ ...p.payload, event: "APPROVE" }), ReviewRejected)
  for (const response of [
    new Response(null, { status: 503 }),
    new Response("malformed"),
    Response.json({ id: 1, user: data.user, commit_id: s.pull.head, state: "APPROVED" }),
  ]) {
    data.reply = () => response
    await assert.rejects(client.post(p.payload), /Delivery unknown/)
  }
  assert.equal(posts.length, 9)
})

test("conversation preview rejects edits, new replies, changed accounts, stale revisions and unpublished commits", async (t) => {
  const { s, data, posts, save } = await setup(t)
  const [q, review, issue] = s.pull.discussion
  const sha = "e".repeat(40)
  const action = { kind: "Reply", body: "Budget fixed.", commits: [sha] }
  data["pulls/42/commits"] = []
  const inspect = (item = q, a = action) => conversationClient(s, item, a, signal)
  await assert.rejects(inspect(), /Commit not on this PR/)
  data["pulls/42/commits"].push({ sha })
  const { login, target } = await inspect()
  const send = (a = action) => publishAction(s, q, { action: a, login, target }, save, signal)
  await assert.rejects(send({ ...action, body: "edited" }), /preview again/)
  data.user.login = "other"
  await assert.rejects(send(), /account/)
  data.user.login = login
  const items = data["pulls/42/comments"]
  items.push({ ...items[0], in_reply_to_id: 1, id: 55, node_id: "next" })
  await assert.rejects(send(), /Discussion changed/)
  items.pop()
  items[0].body = "new"
  await assert.rejects(send(), /Discussion changed/)
  items[0].body = q.body
  await assert.rejects(inspect(review, { kind: "React", content: "+1" }), /Cannot react/)
  await assert.rejects(inspect(issue, { kind: "React", content: "unknown" }), /Cannot react/)
  await assert.rejects(inspect(issue, { kind: "Resolve" }), /Discussion changed/)
  await assert.rejects(inspect(q, { kind: "Reply", body: " " }), /Write a reply/)
  await assert.rejects(inspect(q, { kind: "Reopen" }), /Discussion changed/)
  const thread = data.graphql.data.repository.pullRequest.reviewThreads.nodes[0]
  const resolution = { kind: "Resolve" }
  thread.viewerCanResolve = false
  await assert.rejects(inspect(q, resolution), /allow this account/)
  thread.viewerCanResolve = true
  const r = await inspect(q, resolution)
  thread.isResolved = true
  await assert.rejects(publishAction(s, q, { ...r, action: resolution }, save, signal), /Discussion changed/)
  data["pulls/42"].head.sha = sha
  await assert.rejects(send(), /PR changed/)
  assert.equal(posts.length, 0)
})
test("failed replies retain drafts, uncertain delivery stays locked until explicitly reconciled", async (t) => {
  const { s, data, posts, save, read } = await setup(t)
  const q = s.pull.discussion[0]
  const action = { kind: "Reply", body: "Scoped reply" }
  const preview = { ...(await conversationClient(s, q, action, signal)), action }
  const send = () => publishAction(s, q, preview, save, signal)
  await save(
    (b) =>
      (b.replies = [
        { id: q.id, body: action.body },
        { id: "other", body: "separate draft" },
      ]),
  )
  data.action = () => new Response(null, { status: 403 })
  await assert.rejects(send(), ReviewRejected)
  assert.equal((await read()).delivery, undefined)
  data.action = () => Response.json({ id: 99, user: data.user, body: action.body, in_reply_to_id: 7 })
  await assert.rejects(send(), /Delivery unknown/)
  assert.equal((await read()).delivery.id, q.id)
  await assert.rejects(send(), /previous delivery/)
  assert.equal(posts.length, 2)
  await save((b) => settleAction(b, false))
  assert.equal((await read()).replies.length, 2)
  data.action = () => Response.json({ id: 99, user: data.user, body: action.body, in_reply_to_id: 1 })
  await send()
  assert.deepEqual((await read()).replies, [{ id: "other", body: "separate draft" }])
  assert.equal((await read()).delivery, undefined)
  assert.equal(posts.at(-1).path, "pulls/42/comments/1/replies")
})
test("nested replies go to the root, reactions go to the individual comment and only confirmed thread changes count", async (t) => {
  const { s, data, posts, save } = await setup(t)
  const [q, , issue] = s.pull.discussion
  const child = { ...q, id: "child", body: "Nested" }
  s.pull.discussion.push(child)
  data["pulls/42/comments"].push({
    ...data["pulls/42/comments"][0],
    body: child.body,
    node_id: child.id,
    id: 5,
    in_reply_to_id: 1,
  })
  async function send(entry, action) {
    const { login, target } = await conversationClient(s, entry, action, signal)
    await publishAction(s, entry, { login, target, action }, save, signal)
  }
  data.action = (payload) => Response.json({ id: 9, user: data.user, in_reply_to_id: 1, ...payload })
  await send(child, { kind: "Reply", body: "Thanks" })
  await send(child, { kind: "React", content: "eyes" })
  await send(issue, { kind: "React", content: "+1" })
  assert.deepEqual(
    posts.map((p) => p.path),
    ["pulls/42/comments/1/replies", "pulls/comments/5/reactions", "issues/comments/2/reactions"],
  )
  const thread = data.graphql.data.repository.pullRequest.reviewThreads.nodes[0]
  data.action = () =>
    Response.json({ data: { resolveReviewThread: { thread: { ...thread, isResolved: true } } } })
  await send(child, { kind: "Resolve" })
  assert.equal(posts.at(-1).payload.variables.id, thread.id)
  thread.isResolved = true
  child.state = "Resolved"
  data.action = () => Response.json({ data: { unresolveReviewThread: { thread } } })
  await assert.rejects(send(child, { kind: "Reopen" }), /Delivery unknown/)
})
