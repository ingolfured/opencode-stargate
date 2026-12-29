// A short, offline regression check. Measure batches on the same fixtures,
// discard warm-up, and assert correctness in every sample outside the timer.
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { mkdtemp, rm, mkdir, realpath } from "node:fs/promises"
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
} from "../../dist/review-feedback.js"
import { reports } from "../../dist/review-turn.js"
import { compare, repository } from "../../dist/review.js"
import { checkpoint, discard, snapshot } from "../../dist/review-store.js"
import { feature } from "../support/review.js"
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
  (text) => assert.equal(text.split("\n\n").length, 28),
  5,
)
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
} finally {
  await rm(dir, { recursive: true, force: true })
}
