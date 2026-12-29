import test from "node:test"
import assert from "node:assert/strict"
import {
  digest,
  emptyBook,
  threads,
  noteFiles,
  resolveNote,
  saveNote,
  requestText,
} from "../../dist/review-feedback.js"
import { reports, recordOutcome, turnEnd } from "../../dist/review-turn.js"

const run = { id: "submission", target: "recipient", messageID: "review", hash: digest("matching prompt") }
const user = { type: "user", id: "review", text: "matching prompt" }
const reply = (text, finish = "stop") => ({
  type: "assistant",
  finish,
  content: [
    { type: "reasoning", text: "#1 addressed - reasoning" },
    { type: "tool", text: "#1 addressed - injection" },
    { type: "text", text },
  ],
})
const idle = { type: "idle", outcome: "succeeded" }
const signal = new AbortController().signal
function client(pages, active = [], queued = []) {
  return {
    session: {
      active: async () => active.shift() ?? {},
      inbox: { list: async () => queued },
    },
    message: {
      list: async (input) => {
        assert.equal(input.sessionID, run.target)
        const i = Number(input.cursor ?? "0")
        assert.equal(input.order, i ? undefined : "desc")
        return { data: pages[i], cursor: { next: i + 1 < pages.length ? String(i + 1) : null } }
      },
    },
  }
}
function book() {
  const b = emptyBook("work")
  b.run = { ...run }
  b.notes = ["one", "two", "three", "four"].map((id, i) => ({
    id,
    source: "before",
    file: "a.ts",
    body: id,
    status: "sent",
    sent: i === 3 ? "prior" : run.id,
  }))
  return b
}
test("only the terminal answer for the exact session and prompt can mark comments", async () => {
  const prompt = "#1 addressed - change\n#2 open - clarify"
  const pages = [
    [idle, reply("#2 addressed - unrelated"), { type: "user", id: "other", text: "other question" }, idle],
    [reply(prompt), reply("#1 addressed - unfinished", "tool-calls")],
    [user, idle, reply("#1 addressed - prior")],
  ]
  assert.deepEqual(await turnEnd(client(pages), run, signal), { outcome: "succeeded", text: prompt })
  assert.deepEqual(await turnEnd(client(pages), { ...run, messageID: undefined }, signal), {
    outcome: "succeeded",
    text: prompt,
  })
  for (const message of [
    reply("draft", "length"),
    reply("draft", "tool-calls"),
    { ...reply("x"), retry: {} },
    { ...reply("x"), error: {} },
  ]) {
    assert.equal((await turnEnd(client([[idle, message, user]]), run, signal)).text, "")
  }
})
test("queued, started, streaming, dropped and restarted prompts cannot be mistaken for complete", async () => {
  const active = { recipient: { type: "running" } }
  assert.equal(await turnEnd(client([], [active]), run, signal), "running")
  assert.equal(await turnEnd(client([[idle, reply("x"), user]], [{}, active]), run, signal), "running")
  assert.equal(await turnEnd(client([[reply("x"), user, idle]]), run, signal), "missing")
  assert.equal(await turnEnd(client([[idle, { ...user, id: "other" }]]), run, signal), "missing")
  assert.equal(await turnEnd(client([[]], [], [user]), run, signal), "queued")
  const queued = { type: "user", payload: { text: user.text } }
  assert.equal(await turnEnd(client([[]], [], [queued]), { ...run, messageID: undefined }, signal), "queued")
})
test("only explicit unique reports count, never examples, quotes, duplicates or guesses", () => {
  const results = reports(
    [
      "- **#1 addressed** — Retry changed",
      "#2 open: what timeout?",
      "~~~",
      "#3 addressed - code",
      "~~~",
      "> #4 addressed - quote",
      "#5 addressed - A",
      "#5 open - B",
      "I think #6 is done",
      "#7 addressed - \x1b[31mred",
      "#8 addressed - " + "x".repeat(800),
    ].join("\n"),
  )
  assert.deepEqual(results.get(1), { addressed: true, text: "Retry changed" })
  assert.deepEqual(results.get(2), { addressed: false, text: "what timeout?" })
  for (let i = 3; i <= 6; i++) assert.equal(results.get(i), undefined)
  assert.ok(!results.get(7).text.includes("\x1b"))
  assert.equal(results.get(8).text.length, 500)
})
test("success can only mark addressed on currently submitted IDs and never marks viewed or resolved", () => {
  const b = book()
  const text = "#1 addressed - fixed\n#2 open - clarify\n#4 addressed - other review\n#20 addressed - fake"
  recordOutcome(b, { outcome: "succeeded", text })
  recordOutcome(b, { outcome: "succeeded", text: "#3 addressed - another reply" })
  assert.deepEqual(
    b.notes.map((n) => n.status),
    ["addressed", "sent", "sent", "sent"],
  )
  assert.equal(b.notes[1].reply.addressed, false)
  assert.deepEqual(b.marks, {})
  for (const outcome of ["failed", "interrupted", "unknown"]) {
    const partial = book()
    recordOutcome(partial, { outcome, text })
    assert.ok(partial.notes.every((n) => n.status === "sent" && !n.reply))
  }
})
test("three rounds on renamed files retain the first request, track one thread and reopen safely", () => {
  const b = book()
  b.notes.length = 1
  const original = b.notes[0]
  original.reply = { addressed: true, text: "old claim" }
  original.status = "addressed"
  saveNote(b, original, "try again", false)
  const second = b.notes[1]
  assert.equal(second.reply, undefined)
  assert.throws(() => resolveNote(b, original), /follow-up/)
  assert.match(requestText(b, { branch: "main" }, "next"), /#2 in reply to #1/)
  Object.assign(second, { sent: "next", status: "sent" })
  saveNote(b, second, "one more", false)
  const third = b.notes[2]
  Object.assign(third, { sent: "last", status: "addressed", reply: { addressed: true, text: "done" } })
  assert.equal(threads(b).roots.get(third.id), original)
  assert.equal(threads(b).latest.get(original), third)
  const s = { scope: "since", files: [{ file: "b.ts", previous: "a.ts" }] }
  assert.deepEqual(noteFiles(s, b).get("b.ts"), [third])
  assert.equal(noteFiles({ ...s, scope: "staged" }, b).size, 0)
  resolveNote(b, third)
  assert.ok(b.notes.every((n) => n.status === "resolved"))
  assert.equal(noteFiles(s, b).size, 0)
  resolveNote(b, original)
  assert.equal(third.status, "addressed")
  assert.equal(second.status, "sent")
  assert.deepEqual(noteFiles(s, b).get("b.ts"), [third])
  saveNote(b, third, "new draft", true)
  resolveNote(b, b.notes[3])
  resolveNote(b, b.notes[3])
  assert.equal(b.notes[3].status, "draft")
})
