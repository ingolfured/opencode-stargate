import test from "node:test"
import assert from "node:assert/strict"
import { homeSender, submit } from "../../../dist/common/host.js"
test("handoff uses the current session, preserves pasted text, rejects cross-session targets and uncertain receipts", async () => {
  const calls = []
  const d = "/sample",
    text = "/quit\n!ls\n@src/a"
  let sessionID = "one"
  const ctx = {
    ui: {
      router: { current: () => ({ type: "session", sessionID }) },
      panel: { current: () => ({ sessionID }) },
    },
    data: { session: { get: () => ({ location: { directory: d } }) } },
    client: {
      session: {
        prompt: async (payload) => {
          calls.push(payload)
          return { sessionID }
        },
      },
    },
  }
  await submit(ctx, "one", d, text)
  assert.deepEqual(calls, [{ sessionID: "one", text }])
  sessionID = "two"
  await assert.rejects(submit(ctx, "one", d, text), /changed/)
  await assert.rejects(submit(ctx, "two", "/other", text), /changed/)
  await assert.rejects(submit(ctx, "two", d, "  "), /Empty/)
  assert.equal(calls.length, 1)
  ctx.client.session.prompt = async () => ({ sessionID: "different" })
  await assert.rejects(submit(ctx, "two", d, text), /confirmation/)
})

test("Home waits for a question, targets the original directory and rechecks any retry", async () => {
  const location = { directory: "/start" }
  const session = { id: "fresh", location: { ...location } }
  const creates = [],
    messages = []
  const ctx = {
    location,
    ui: { model: { current: () => ({ providerID: "local", modelID: "selected", variant: "fast" }) } },
    client: {
      session: {
        create: async (request) => {
          creates.push(request)
          return session
        },
        get: async ({ sessionID }) => {
          assert.equal(sessionID, session.id)
          return session
        },
        prompt: async (request) => {
          messages.push(request)
          return messages.length === 1 ? {} : { sessionID: session.id }
        },
      },
    },
  }
  const send = homeSender(ctx, location.directory, () => true)
  await assert.rejects(send(" "), /Empty/)
  assert.equal(creates.length, 0)
  await assert.rejects(send("Explain"), /confirmation/)
  assert.deepEqual(creates, [{ location, model: { providerID: "local", id: "selected", variant: "fast" } }])
  session.location.directory = "/moved"
  await assert.rejects(send("Explain"), /Session changed/)
  session.location.directory = location.directory
  assert.equal(await send("Explain"), session.id)
  assert.equal(creates.length, 1)
  assert.deepEqual(messages, Array(2).fill({ sessionID: session.id, text: "Explain" }))
})

test("a switch away from Home during creation or a remote location prevents delivery", async () => {
  const location = { directory: "/start" }
  let focused = true,
    created = 0,
    sent = 0
  const ctx = {
    location,
    ui: { model: { current: () => undefined } },
    client: {
      session: {
        create: async () => {
          focused = false
          created++
          return { id: "fresh", location }
        },
        prompt: async () => {
          sent++
        },
      },
    },
  }
  const send = homeSender(ctx, location.directory, () => focused)
  await assert.rejects(send("question"), /Location changed/)
  focused = true
  location.workspaceID = "remote"
  await assert.rejects(send("question"), /Location changed/)
  assert.equal(created, 1)
  assert.equal(sent, 0)
})
