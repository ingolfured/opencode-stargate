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
} from "../../../dist/review/feedback.js"
import { reports, recordOutcome, testResults, turnEnd } from "../../../dist/review/turn.js"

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

test("test reports keep attempts and exact filters separate from numbered replies", () => {
  const text = [
    "#1 addressed - Limit retries",
    "Tests are green",
    "TEST PASS | missing scope",
    "> TEST PASS | fake | quote",
    "~~~",
    "TEST FAIL | fake | example",
    "~~~",
    "TEST FAIL | npm test | 1 failed, retry.limit expected 3 got 4",
    "TEST BLOCKED | pytest | missing module",
    "- TEST PASS | node --test 'src/**/*.js' | 1 passed, 2 skipped",
    "TEST SKIP | npm run e2e | no display",
  ].join("\n")
  const b = book()
  recordOutcome(b, { outcome: "succeeded", text })
  assert.equal(b.notes[0].status, "addressed")
  assert.deepEqual(b.run.tests, [
    { status: "FAIL", detail: "npm test | 1 failed, retry.limit expected 3 got 4" },
    { status: "BLOCKED", detail: "pytest | missing module" },
    { status: "PASS", detail: "node --test 'src/**/*.js' | 1 passed, 2 skipped" },
    { status: "SKIP", detail: "npm run e2e | no display" },
  ])
  assert.deepEqual(testResults("Tests are green\nTEST NONE |  "), [])
  assert.deepEqual(testResults("TEST NONE | analysis only"), [{ status: "NONE", detail: "analysis only" }])
  assert.equal(testResults("TEST FAIL | test | bad\x1b[2J")[0].detail.includes("\x1b"), false)
})
test("runner failures survive a masked exit, retry and pagination but stay in the original turn", async () => {
  const shell = (text, name = "shell") => ({
    type: "assistant",
    finish: "tool-calls",
    content: [
      {
        type: "tool",
        name,
        state: {
          status: "completed",
          input: { command: "private command" },
          metadata: { exit: 0 },
          content: [{ type: "text", text }],
        },
      },
    ],
  })
  const pages = [
    [idle, reply("unrelated"), shell("# fail 42"), idle, reply("Tests are green"), shell("# fail 0")],
    [
      shell("ℹ fail 1", "bash"),
      shell("=== 2 failed, 8 passed in 1.42s ==="),
      shell("FAILED (errors=8)", "read"),
      shell("private log\n\x1b[31mFAILED (errors=8)\x1b[0m\n"),
      user,
    ],
  ]
  const end = await turnEnd(client(pages), run, signal)
  const b = book()
  recordOutcome(b, end)
  assert.deepEqual(b.run.tests, [])
  assert.deepEqual(b.run.failures, ["FAILED (errors=8)", "=== 2 failed, 8 passed in 1.42s ===", "ℹ fail 1"])
  assert.doesNotMatch(JSON.stringify(b.run), /private/)
  assert.equal(b.notes[0].status, "sent")
})

test("a malformed failure cannot disappear behind a passing retry", () => {
  const output = [
    "TEST FAIL | npm test",
    "TEST SKIP | slow suite",
    "TEST BLOCKED | tool unavailable",
    "TEST PASS | incomplete",
    "TEST PASS | npm test | 12 passed",
  ]
  assert.deepEqual(testResults(output.join("\n")), [
    { status: "FAIL", detail: "npm test" },
    { status: "SKIP", detail: "slow suite" },
    { status: "BLOCKED", detail: "tool unavailable" },
    { status: "PASS", detail: "npm test | 12 passed" },
  ])
})

test("pytest collection and fixture errors survive even with a successful shell exit", async () => {
  const text = [
    "=== 4 passed, 1 error in 1.50s ===",
    "2 errors in 0.45s",
    "3 passed, 2 errors, 1 warning in 23.01s",
    "=== 4 passed, 1 warning in 1.50s ===",
    "0 errors in 1.50s",
    "1 passed, 0 errors in 1.50s",
    "build log: 1 error in 2.0s",
  ].join("\n")
  const tool = {
    type: "tool",
    name: "shell",
    state: { status: "completed", content: [{ type: "text", text }] },
  }
  const result = await turnEnd(client([[idle, { type: "assistant", content: [tool] }, user]]), run, signal)
  assert.deepEqual(result.failures, text.split("\n").slice(0, 3))
})

test("a later prompt cannot complete a review that lost its idle event", async () => {
  const other = { type: "user", id: "later", text: "Another prompt" }
  const pages = [
    [idle, reply("#1 addressed - Unrelated fix\nTEST PASS | npm test | passed"), other],
    [reply("Partial", "tool-calls"), user],
  ]
  assert.equal(await turnEnd(client(pages), run, signal), "missing")
  assert.equal(await turnEnd(client(pages), { ...run, messageID: undefined }, signal), "missing")
})

test("agent proposals require an unambiguous addressed quote, a complete turn and new commit IDs", () => {
  const quote = { id: "comment", author: "alex", body: "Can we cap retries?", thread: "comment" }
  const sha = "a".repeat(40),
    second = "b".repeat(40)
  const commits = new Set([sha, second])
  const status = "#1 addressed - private explanation"
  const line = "REPLY #1 | " + sha + ", " + second + " | Capped retries."
  function collect(text, note = {}, outcome = "succeeded", draft) {
    const b = {
      ...emptyBook("pr"),
      run: { ...run },
      notes: [{ id: "a", sent: run.id, status: "sent", quote, ...note }],
      replies: draft ? [draft] : [],
    }
    recordOutcome(b, { text, outcome }, commits)
    return b.replies
  }
  const text = status + "\n" + line
  const [d] = collect(text)
  assert.equal(d.id, quote.id)
  assert.equal(d.body, "Capped retries.")
  assert.deepEqual(d.commits, [sha, second])
  for (const bad of [
    status,
    line,
    text + "\n" + line,
    text + "\n" + status,
    text.replace("addressed", "open"),
    text.replace(sha, "f".repeat(40)),
    text.replace(sha, "123"),
    status + "\n~~~\n" + line + "\n~~~",
    text.replace("#1 |", "#2 |"),
  ]) {
    assert.deepEqual(collect(bad), [])
  }
  for (const n of [
    { analysis: true },
    { quote: undefined },
    { quote: { ...quote, id: "description" } },
    { sent: "previous" },
  ])
    assert.deepEqual(collect(text, n), [])
  for (const failed of ["failed", "interrupted", "unknown"]) assert.deepEqual(collect(text, {}, failed), [])
  assert.deepEqual(collect(text, {}, "interrupted", d), [])
  const manual = { ...d, body: "My own words", edited: true }
  assert.deepEqual(collect(text, {}, "succeeded", manual), [manual])
  assert.deepEqual(collect("#1 open - still broken", {}, "succeeded", d), [])
})
