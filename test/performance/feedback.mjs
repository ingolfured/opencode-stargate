// A short, offline regression check. Measure batches on the same fixtures,
// discard warm-up, and assert correctness in every sample outside the timer.
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { mkdtemp, rm, mkdir, realpath, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  anchor,
  emptyBook,
  newNote,
  noteFiles,
  requestText,
  reviewID,
  sourceID,
  sourceLines,
  saveNote,
  progress,
  toggleMark,
} from "../../dist/review/feedback.js"
import { pullFiles } from "../../dist/github/pulls.js"
import { blankDraft, reviewPayload, validateAnchors } from "../../dist/review/publication.js"
import { reports, testResults } from "../../dist/review/turn.js"
import { compare, repository } from "../../dist/git/comparison.js"
import { checkpoint, discard, snapshot, verifyFixes } from "../../dist/review/store.js"
import { feature, git } from "../support/review.js"
const files = Array.from({ length: 1000 }, (_, i) => ({
  file: "src/lib" + (i % 10) + "/module-" + i + ".ts",
}))
const state = { root: "/fixture", branch: "topic", base: "origin/master", scope: "branch", files }
const b = emptyBook(reviewID(state))
const ids = new Map()
const patch =
  "@@ -1,500 +1,500 @@\n" + Array.from({ length: 500 }, (_, i) => "-old" + i + "\n+new" + i + "\n").join("")
const lines = sourceLines(patch)
for (let i = 0; i < files.length; i++) {
  const name = files[i].file
  ids.set(name, "v" + i)
  if (i < 750) toggleMark(b, sourceID(state), name, "v" + i)
  if (i < 25)
    saveNote(b, newNote(state, files[i], "v" + i, anchor(lines, i * 2 + 1)), "Check this line", false)
}
function report(label, times, budget) {
  times.sort((a, b) => a - b)
  const median = times[Math.floor(times.length / 2)],
    p95 = times[Math.ceil(times.length * 0.95) - 1]
  console.log(
    label.padEnd(32),
    "median",
    median.toFixed(3),
    "ms   ",
    times.length >= 20 ? "p95" : "max",
    p95.toFixed(3),
    "ms",
  )
  // Keep generous thresholds for shared runners. One scheduling spike must
  // never decide the outcome of a performance check.
  assert.ok(median < budget, label + " exceeded the median budget of " + budget + " ms")
}
function bench(label, fn, verify, budget) {
  const samples = []
  let result
  for (let i = 0; i < 35; i++) {
    const start = performance.now()
    for (let k = 0; k < 10; k++) result = fn()
    const elapsed = (performance.now() - start) / 10
    verify(result)
    if (i >= 5) samples.push(elapsed)
  }
  report(label, samples, budget)
}
bench(
  "Map 1,000 patch lines",
  () => sourceLines(patch),
  (result) => {
    assert.equal(result.length, 1000)
    assert.equal(result[999].line, 500)
  },
  5,
)
bench(
  "Check 1,000 file marks",
  () => progress(state, b, ids),
  (result) => {
    assert.equal(result.viewed.size, 750)
    assert.equal(result.todo[0], files[750].file)
  },
  10,
)
bench(
  "Prepare 25 comments",
  () => requestText(b, state, "test"),
  (text) => {
    const headers = [...text.matchAll(/^#(\d+) · "([^"]+)"/gm)]
    assert.deepEqual(
      headers.map(([, number, file]) => [Number(number), file]),
      b.notes.map((note, i) => [i + 1, note.file]),
    )
    assert.equal(text.match(/^Reviewer "Check this line"$/gm)?.length, 25)
    assert.match(text, /TEST PASS \| exact command/)
  },
  5,
)
const githubFiles = files.map((f) => ({
  filename: f.file,
  additions: 1,
  deletions: 1,
  status: "modified",
  patch: "@@ -1 +1 @@\n-old\n+new",
}))
bench(
  "Prepare 1,000 GitHub patches",
  () => pullFiles(githubFiles),
  (items) => {
    assert.equal(items.length, 1000)
    assert.equal(items.at(-1).file, files.at(-1).file)
    assert.match(items[0].patch, /\+new/)
  },
  10,
)
// Time only local work. Do not include GitHub availability in this budget.
{
  const pull = { head: "a".repeat(40), base: "b".repeat(40) }
  const s = { ...state, scope: "github", pull, files: pullFiles(githubFiles) }
  const draft = blankDraft(pull)
  const selection = anchor(sourceLines(githubFiles[0].patch), 1)
  draft.comments = s.files
    .slice(0, 100)
    .map((f) => ({ file: f.file, body: "Check the timeout", anchor: selection }))
  const signal = new AbortController().signal
  const samples = []
  for (let i = 0; i < 35; i++) {
    const start = performance.now()
    await validateAnchors(s, draft, signal)
    const payload = reviewPayload(pull, draft, "COMMENT")
    if (i >= 5) samples.push(performance.now() - start)
    assert.equal(payload.comments.length, 100)
    assert.equal(payload.comments[99].path, s.files[99].file)
    assert.equal(payload.comments[0].side, "RIGHT")
  }
  report("Validate 100 GitHub comments", samples, 20)
}
const message = b.notes.map((_, i) => "#" + (i + 1) + " addressed - Fix verified by tests").join("\n")
bench(
  "Parse 25 agent reports",
  () => reports(message),
  (result) => {
    assert.equal(result.size, 25)
    assert.equal(result.get(25).addressed, true)
  },
  5,
)
const attempts = b.notes.map((_, i) => "TEST PASS | node --test " + i + ".test.js | 1 passed")
const tested = [message, "TEST FAIL | node --test 0.test.js | retry budget exceeded", ...attempts].join("\n")
bench(
  "Parse tests including a retry",
  () => testResults(tested),
  (result) => {
    assert.equal(result.length, 26)
    assert.deepEqual(result[0], { status: "FAIL", detail: "node --test 0.test.js | retry budget exceeded" })
    assert.equal(result[1].status, "PASS")
    assert.equal(result.at(-1).detail, "node --test 24.test.js | 1 passed")
  },
  5,
)
const sent = { ...b, notes: b.notes.map((n) => ({ ...n, sent: "round1", status: "addressed" })) }
const followup = { ...state, scope: "since" }
bench(
  "Match threads to 1,000 files",
  () => noteFiles(followup, sent),
  (result) => {
    assert.equal(result.size, 25)
    assert.equal(result.get(files[0].file)[0].id, b.notes[0].id)
  },
  5,
)
const dir = await realpath(await mkdtemp(join(tmpdir(), "stargate-bench-")))
try {
  const signal = new AbortController().signal,
    root = join(dir, "repo"),
    storage = join(dir, "state")
  await mkdir(root)
  await feature(root)
  const repo = await repository(root, signal),
    working = await compare(repo, "working", "", signal)
  const times = []
  for (let i = 0; i < 6; i++) {
    const start = performance.now()
    const snap = await snapshot(storage, working, signal)
    const delta = await compare(repo, "since", "", signal, checkpoint(storage, snap))
    if (i) times.push(performance.now() - start)
    assert.equal(delta.problem, undefined)
    assert.equal(delta.files.length, 0)
    await discard(storage, snap)
  }
  report("Snapshot + diff (2 dirty files)", times, 750)
  const snap = await snapshot(storage, working, signal)
  snap.local = reviewID(repo)
  await git(root, "remote", "add", "origin", "https://github.com/acme/relay.git")
  await git(root, "commit", "-qam", "Commit staged work")
  await git(root, "add", ".")
  await git(root, "commit", "-qm", "Include notes")
  const fixes = { ...(await repository(root, signal)), fixes: { slug: "acme/relay", number: 42 } }
  const saved = { ...emptyBook(reviewID(fixes)), snapshot: snap }
  const verify = []
  for (let i = 0; i < 6; i++) {
    const start = performance.now()
    await verifyFixes(fixes, saved, signal)
    const delta = await compare(fixes, "since", "", signal, checkpoint(storage, snap))
    if (i) verify.push(performance.now() - start)
    assert.equal(delta.problem, undefined)
    assert.equal(delta.files.length, 0)
  }
  report("Verify PR after two commits", verify, 400)

  // Cross two batch boundaries and include a final single-file group.
  for (let i = 0; i < 65; i++)
    await writeFile(join(root, "file " + i + ".ts"), "export const value = " + i + "\n")
  const dirty = await compare(fixes, "working", "", signal)
  assert.equal(dirty.files.length, 65)
  const elapsed = []
  for (let i = 0; i < 6; i++) {
    const batches = []
    const start = performance.now()
    const group = await snapshot(storage, dirty, signal, (n) => batches.push(n))
    if (i) elapsed.push(performance.now() - start)
    assert.deepEqual(batches, [32, 64, 65])
    const delta = await compare(fixes, "since", "", signal, checkpoint(storage, group))
    assert.equal(delta.problem, undefined)
    assert.equal(delta.files.length, 0)
    await discard(storage, group)
  }
  report("Checkpoint (65 dirty files)", elapsed, 750)
} finally {
  await rm(dir, { recursive: true, force: true })
}
