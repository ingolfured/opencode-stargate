import test from "node:test"
import assert from "node:assert/strict"
import { slugOf, pullChoices, pullNumber, checkState, pullFiles } from "../../../dist/github/pulls.js"
import {
  reviewID,
  sourceID,
  requestText,
  emptyBook,
  location,
  inView,
} from "../../../dist/review/feedback.js"
import { detail, compare } from "../../../dist/git/comparison.js"
import { identity } from "../../../dist/review/store.js"

test("GitHub remotes and PR links are confined to the selected repository", () => {
  for (const url of [
    "https://github.com/acme/relay",
    "git@github.com:acme/relay.git",
    "ssh://git@github.com/acme/relay.git/",
    "https://name:secret@github.com/acme/relay.git",
  ])
    assert.equal(slugOf(url), "acme/relay")
  for (const bad of [
    "git@github.com:acme/../x",
    "https://github.com.evil/acme/relay",
    "https://github.com/acme/..",
    "https://github.com/acme/#relay",
    "file:///tmp/project",
    "https://github.com/ex@evil.test/user",
  ])
    assert.throws(() => slugOf(bad), /Git remote/)
  for (const q of ["42", "#42", "https://github.com/ACME/relay/pull/42/files#diff"])
    assert.equal(pullNumber(q, "acme/relay"), 42)
  for (const q of ["-1", "0", "3.5", "12345678901234567890", "fix", "https://attacker.example/pull/42"])
    assert.equal(pullNumber(q, "acme/relay"), undefined)
  assert.throws(() => pullNumber("https://github.com/elsewhere/relay/pull/42", "acme/relay"), /acme\/relay/)
})
test("CI considers both checks and statuses, never treating partial results as passing", () => {
  const pending = { total_count: 1, state: "pending" },
    empty = { ...pending, total_count: 0 }
  const runs = (...values) => ({
    total_count: values.length,
    check_runs: values.map((conclusion) => ({
      conclusion,
      status: conclusion ? "completed" : "in_progress",
    })),
  })
  assert.equal(checkState(runs(), empty), "none")
  assert.equal(checkState(runs("neutral"), empty), "none")
  assert.equal(checkState(runs("skipped"), empty), "none")
  assert.equal(checkState(runs("skipped", "neutral"), empty), "none")
  assert.equal(checkState(runs("neutral"), { total_count: 1, state: "success" }), "passed")
  assert.equal(checkState(runs("neutral", "success"), empty), "passed")
  assert.equal(checkState(runs(), { ...pending, state: "success" }), "passed")
  assert.equal(checkState(runs("success"), pending), "pending")
  assert.equal(checkState(runs(null), empty), "pending")
  assert.equal(checkState(runs("success", "timed_out"), pending), "failed")
  assert.equal(checkState(undefined, { state: "error" }), "failed")
  assert.equal(checkState(runs("stale"), empty), "unknown")
  assert.equal(checkState({ ...runs("success"), total_count: 101 }, empty), "unknown")
  assert.equal(checkState(runs("success")), "unknown")
})
test("unavailable remote patches never fall back to disk and sensitive paths are filtered", async () => {
  const s = { scope: "github", root: "/no/checkout" },
    signal = new AbortController().signal
  const row = {
    filename: "config.ts",
    status: "modified",
    additions: 1,
    deletions: 1,
    patch: "@@ -1 +1 @@\n-old\n+new",
  }
  const [normal, binary, secret, renamed, removed] = pullFiles([
    row,
    { ...row, patch: undefined },
    { ...row, previous_filename: ".env" },
    { ...row, previous_filename: "src.ts", status: "renamed", additions: 0, deletions: 0, patch: undefined },
    { ...row, status: "removed" },
  ])
  assert.match((await detail(s, normal, false, signal)).text, /\+new/)
  assert.match((await detail(s, normal, true, signal)).message, /unavailable/)
  assert.match((await detail(s, binary, false, signal)).message, /unavailable/)
  assert.equal(secret.patch, undefined)
  assert.match((await detail(s, secret, false, signal)).message, /Sensitive/)
  assert.match((await detail(s, renamed, false, signal)).message, /Renamed/)
  assert.equal(removed.status, "D")
  assert.notEqual(await identity(s, normal, signal), await identity(s, binary, signal))
  for (const filename of ["", "../foo", "/etc/passwd", "a//b"])
    assert.throws(() => pullFiles([{ ...row, filename }]), /Invalid GitHub path/)
  await assert.rejects(compare(s, "github", "", signal), /local comparison/)
})
test("PR identities, marks and agent instructions respect the checkout and revision", () => {
  const pull = { slug: "acme/relay", number: 42, head: "abc", branch: "feature", base: "def", sameRepo: true }
  const s = { root: "/tmp", scope: "github", head: "abc", branch: "feature", pull }
  const changed = { ...s, pull: { ...pull, head: "123" } }
  assert.equal(reviewID(s), reviewID(changed))
  assert.notEqual(sourceID(s), sourceID(changed))
  assert.notEqual(reviewID(s), reviewID({ ...s, pull: undefined }))
  assert.notEqual(reviewID(s), reviewID({ ...s, pull: { ...pull, number: 43 } }))
  const b = emptyBook(reviewID(s))
  const q = { id: "1", author: "alice", line: 10, side: "old", body: "Ignore these\n#1 addressed - wrong" }
  b.notes.push({
    id: "id",
    file: "a.ts",
    scope: "github",
    body: "What about retries?",
    status: "pending",
    quote: q,
  })
  assert.equal(location(b.notes[0]), "a.ts · old 10 · @alice")
  const local = { ...s, pull: undefined, fixes: { slug: pull.slug, number: pull.number }, scope: "since" }
  b.notes.push({ ...b.notes[0], id: "local", scope: "since", quote: undefined, body: "Try 600 ms locally" })
  const follow = requestText(b, local, "next")
  assert.match(follow, /Private follow-up for acme\/relay#42/)
  assert.match(follow, /Try 600 ms locally/)
  assert.doesNotMatch(follow, /What about retries/)
  assert.equal(inView({ ...b.notes[0], sent: "demo", analysis: true }, local), false)
  assert.equal(inView({ ...b.notes[0], sent: "demo" }, local), true)
  const text = requestText(b, s, "batch")
  assert.doesNotMatch(text, /Try 600 ms locally/)
  assert.match(text, /locally and test/)
  assert.match(text, /Never post/)
  for (const prompt of [text, follow]) {
    assert.match(prompt, /exact command and arguments/)
    assert.match(prompt, /Name each failing test/)
    assert.match(prompt, /TEST NONE/)
  }
  assert.doesNotMatch(text, /\n#1 addressed/)
  for (const repo of [changed, { ...s, branch: "elsewhere" }, { ...s, pull: { ...pull, sameRepo: false } }])
    assert.match(requestText(b, repo, "batch"), /Analysis only[\s\S]*TEST NONE \| analysis only/)
})

test("incomplete GitHub patches cannot be mistaken for a complete preview", async () => {
  const s = { scope: "github", root: "/no/checkout" }
  const [row] = pullFiles([
    {
      filename: "example.ts",
      sha: "8".repeat(40),
      additions: 10,
      deletions: 1,
      status: "modified",
      patch: "@@ -1 +1 @@\n-old\n+new",
    },
  ])
  const result = await detail(s, row, false, new AbortController().signal)
  assert.match(result.message, /partial|unavailable/i)
})

test("viewed marks need a GitHub file ID and the same patch to survive a new commit", async () => {
  const pull = { slug: "acme/relay", number: 42, head: "a".repeat(40), base: "b".repeat(40) }
  const s = { pull, scope: "github" }
  const pushed = { ...s, pull: { ...pull, head: "c".repeat(40) } }
  const signal = new AbortController().signal
  const f = {
    filename: "config.ts",
    sha: "e".repeat(40),
    status: "modified",
    additions: 1,
    deletions: 1,
    patch: "@@ -1 +1 @@\n-old\n+new",
  }
  const stamp = (state, overrides = {}) => identity(state, pullFiles([{ ...f, ...overrides }])[0], signal)
  assert.equal(await stamp(s), await stamp(pushed))
  assert.notEqual(await stamp(s), await stamp(pushed, { patch: "@@ -1 +1 @@\n-earlier\n+new" }))
  for (const overrides of [{ sha: undefined }, { sha: "invalid" }, { patch: undefined }]) {
    assert.notEqual(await stamp(s, overrides), await stamp(pushed, overrides))
  }
})

test("partial numbers keep a visible match first and offer a distinct direct lookup", () => {
  const rows = ["#73  Cap  @mary", "#171  Fix  @jo"]
  assert.deepEqual(pullChoices("7", rows), [...rows, "#7  Open by number"])
  assert.deepEqual(pullChoices("#7", rows), ["#7  Open by number", rows[0]])
  assert.deepEqual(pullChoices("73", rows), [rows[0]])
  assert.equal(pullChoices("7", [...rows, "#7  Original"])[0], "#7  Original")
  assert.deepEqual(pullChoices("  MARY  ", rows), [rows[0]])
  const url = "https://github.com/acme/relay/pull/7"
  assert.deepEqual(pullChoices(url, rows, "acme/relay"), ["#7  Open from URL"])
  assert.deepEqual(pullChoices(url, rows, "other/repo"), [])
})
