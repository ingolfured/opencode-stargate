import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile, readdir } from "node:fs/promises"
import { feature, git } from "../../support/review.js"
import { tempDirectory } from "../../support/temp.js"
import { compare, repository } from "../../../dist/git/comparison.js"
import { newNote, reviewID, saveNote, emptyBook, pending } from "../../../dist/review/feedback.js"
import { loadBook, identity, checkpoint, writeBook } from "../../../dist/review/store.js"
import { targetReady, sendReview, settle, foundReceipt } from "../../../dist/review/send.js"
const signal = new AbortController().signal
async function setup(t) {
  const root = await tempDirectory(t),
    dir = join(await tempDirectory(t), "review")
  await feature(root)
  const repo = await repository(root, signal)
  const all = await compare(repo, "branch", "", signal)
  const b = emptyBook(reviewID(repo))
  for (const f of all.files)
    saveNote(b, newNote(all, f, await identity(all, f, signal)), "Fix " + f.file, false)
  saveNote(b, newNote(all, all.files[0], "draft"), "not yet", true)
  const book = await writeBook(dir, b, () => {})
  const location = { directory: root },
    sessionID = "active"
  const requests = []
  const ctx = {
    location,
    ui: {
      router: { current: () => ({ type: "session", sessionID }) },
      panel: { current: () => ({ sessionID }) },
      model: { current: () => undefined },
    },
    data: { session: { status: () => "idle", get: () => ({ location }), message: { list: () => [] } } },
    client: {
      session: {
        create: async () => ({ location, id: "new-session" }),
        get: async ({ sessionID }) => ({ id: sessionID, location }),
        prompt: async (request) => {
          requests.push(request)
          return { sessionID: request.sessionID }
        },
      },
    },
  }
  const dest = { directory: root, session: sessionID, active: () => true }
  const options = {
    dir,
    ctx,
    dest,
    id: "review-test",
    repo,
    book,
    signal,
    update: () => {},
    warn: () => {},
    recheck: () => {},
  }
  return { root, repo, options, dir, ctx, dest, book, requests, read: () => loadBook(dir, b.review) }
}
test("only one sender can publish the same review across windows, even from a clean branch", async (t) => {
  const { options, requests, dir, read, root } = await setup(t)
  const results = await Promise.allSettled([sendReview(options), sendReview({ ...options, id: "duplicate" })])
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].sessionID, "active")
  assert.doesNotMatch(requests[0].text, /not yet/)
  const result = await read()
  assert.equal(result.notes.filter((n) => n.status === "sent").length, 3)
  assert.equal(result.notes.at(-1).status, "draft")
  assert.equal(result.attempt, undefined)
  assert.ok(result.snapshot)
  await git(root, "add", ".")
  await git(root, "commit", "-qm", "one")
  await writeFile(join(root, "retry.ts"), "// update\n")
  await git(root, "commit", "-qam", "two")
  const repo = await repository(root, signal)
  const since = await compare(repo, "since", "", signal, checkpoint(dir, result.snapshot))
  assert.deepEqual(
    since.files.map((f) => f.file),
    ["retry.ts"],
  )
})
test("a missing receipt survives restart and cannot trigger a blind duplicate", async (t) => {
  const { options, ctx, read, dir } = await setup(t)
  ctx.client.session.prompt = async () => ({ sessionID: "elsewhere" })
  await assert.rejects(sendReview(options), /unknown/)
  const b = await read()
  assert.equal(pending(b).length, 3)
  await assert.rejects(sendReview({ ...options, book: b }), /unknown/)
  assert.equal(foundReceipt(ctx, b.attempt), false)
  ctx.data.session.message.list = () => [{ type: "user", text: b.attempt.text }]
  assert.ok(foundReceipt(ctx, b.attempt))
  assert.equal((await settle(dir, b, true)).notes[0].status, "sent")
})
test("explicit rejection, stale excerpt, edited branch and a busy agent retain comments", async (t) => {
  const { options, ctx, read, root, requests } = await setup(t)
  ctx.data.session.status = () => "running"
  await assert.rejects(sendReview(options), /busy/)
  ctx.data.session.status = () => "idle"
  ctx.client.session.prompt = async () => {
    throw Object.assign(Error("Rejected"), { status: 409 })
  }
  await assert.rejects(sendReview(options), /Rejected/)
  const b = await read()
  assert.equal(b.attempt, undefined)
  assert.equal(b.snapshot, undefined)
  assert.equal(pending(b).length, 3)
  await writeFile(join(root, "retry.ts"), "replaced\n")
  let stale
  await assert.rejects(
    sendReview({
      ...options,
      book: b,
      recheck: (ids) => {
        stale = ids
      },
    }),
    /recheck/,
  )
  assert.equal(stale.size, 1)
  await git(root, "switch", "-qc", "other")
  await assert.rejects(sendReview({ ...options, book: b }), /changed/)
  assert.equal(requests.length, 0)
})
test("Home creates a session only after send, labels an unavailable snapshot, and never sends hidden files", async (t) => {
  const { root, options, requests, dest, read, ctx } = await setup(t)
  dest.session = undefined
  await writeFile(join(root, ".env"), "private")
  let reason
  await sendReview({
    ...options,
    warn: (s) => {
      reason = s
    },
  })
  assert.match(reason, /Sensitive/)
  assert.equal(requests.length, 0)
  const target = await sendReview({ ...options, allowGap: reason })
  assert.equal(target, "new-session")
  assert.equal(requests[0].sessionID, target)
  assert.doesNotMatch(requests[0].text, /private/)
  const b = await read()
  assert.equal(b.gap, reason)
  assert.equal(b.snapshot, undefined)
  ctx.location.directory = "/elsewhere"
  assert.throws(() => targetReady(ctx, dest), /Home/)
})
test("session drift before transport, no notes or inactive panels cannot dispatch", async (t) => {
  const { options, ctx, dest, book, requests, read } = await setup(t)
  assert.throws(() => targetReady(ctx, { ...dest, active: () => false }), /active/)
  assert.throws(() => targetReady(ctx, { ...dest, session: "other" }), /changed/)
  await assert.rejects(sendReview({ ...options, book: { ...book, notes: [] } }), /Nothing/)
  ctx.client.session.get = async () => ({ id: "moved", location: { directory: "other" } })
  await assert.rejects(sendReview(options), /unavailable/)
  assert.equal((await read()).attempt, undefined)
  assert.equal(requests.length, 0)
})

test("changes during the final session lookup cancel delivery and keep the notes", async (t) => {
  const { options, root, ctx, requests, read } = await setup(t)
  ctx.client.session.get = async ({ sessionID }) => {
    await writeFile(join(root, "notes.md"), "new bytes")
    return { id: sessionID, location: { directory: root } }
  }
  await assert.rejects(sendReview(options), /recheck/)
  assert.equal(requests.length, 0)
  assert.equal((await read()).attempt, undefined)
})

test("acceptance survives restart, waits through retries and consumes one final result across two windows", async (t) => {
  const { options, ctx, read, dir, requests } = await setup(t)
  const { finishRun } = await import("../../../dist/review/turn.js")
  assert.equal(await finishRun(ctx, dir, options.book, signal), options.book)
  await sendReview(options)
  const b = await read()
  assert.equal(b.run.target, "active")
  await assert.rejects(sendReview({ ...options, book: b }), /finish/)
  assert.equal(requests.length, 1)
  let running = true
  ctx.client.session.active = async () => (running ? { active: { type: "running" } } : {})
  assert.equal(await finishRun(ctx, dir, b, signal, true), "running")
  assert.equal((await read()).revision, b.revision)
  running = false
  ctx.client.message = {
    list: async () => ({
      cursor: {},
      data: [
        { type: "idle", outcome: "succeeded" },
        {
          type: "assistant",
          finish: "stop",
          content: [
            {
              type: "text",
              text: "#1 addressed - Done\n#2 open - clarify\nTEST BLOCKED | npm test | missing dependency",
            },
          ],
        },
        { type: "user", text: requests[0].text },
      ],
    }),
  }
  ctx.data.session.status = () => "running"
  assert.equal(await finishRun(ctx, dir, b, signal), "running")
  ctx.data.session.status = () => "idle"
  const done = await Promise.all([finishRun(ctx, dir, b, signal), finishRun(ctx, dir, b, signal)])
  assert.deepEqual(done[0], done[1])
  const saved = await read()
  assert.equal(saved.revision, b.revision + 1)
  assert.equal(saved.run.outcome, "succeeded")
  assert.deepEqual(saved.run.tests, [{ status: "BLOCKED", detail: "npm test | missing dependency" }])
  assert.deepEqual(
    saved.notes.map((n) => n.status),
    ["addressed", "sent", "sent", "draft"],
  )
  assert.equal(saved.notes[1].reply.text, "clarify")
  assert.equal(saved.snapshot.tree, b.snapshot.tree)
})
test("missing history stays locked until explicit acknowledgement and never marks a fix", async (t) => {
  const { options, ctx, read, dir } = await setup(t)
  const { finishRun } = await import("../../../dist/review/turn.js")
  await sendReview(options)
  const b = await read()
  ctx.client.session.active = async () => ({})
  ctx.client.session.inbox = { list: async () => [] }
  ctx.client.message = { list: async () => ({ data: [], cursor: {} }) }
  assert.equal(await finishRun(ctx, dir, b, signal), "missing")
  assert.equal((await read()).run.outcome, undefined)
  assert.equal((await finishRun(ctx, dir, b, signal, true)).run.outcome, "unknown")
  assert.equal((await read()).notes[0].status, "sent")
})

test("cancel during checkpoint preparation keeps the review, cleans up the batch and permits one retry", async (t) => {
  const { root, options, requests, read, dir } = await setup(t)
  for (let i = 0; i < 67; i++) await writeFile(join(root, "file " + i + ".txt"), "test" + i)
  const ctl = new AbortController()
  await assert.rejects(
    sendReview({
      ...options,
      signal: ctl.signal,
      progress: (n, total) => {
        if (n < total) ctl.abort()
      },
    }),
    { name: "AbortError" },
  )
  assert.equal(requests.length, 0)
  assert.equal((await read()).attempt, undefined)
  assert.equal(pending(await read()).length, 3)
  assert.equal((await readdir(dir)).length, 1)
  const progress = []
  await sendReview({ ...options, progress: (n) => progress.push(n) })
  assert.deepEqual(progress.slice(0, 2), [32, 64])
  assert.equal(requests.length, 1)
  assert.equal((await readdir(join(dir, (await read()).snapshot.id))).includes("batch"), false)
})
