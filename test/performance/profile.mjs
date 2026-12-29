// Node control runs isolate discovery, CPU work and event loop stalls from the TUI.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { relative } from "node:path"
import { monitorEventLoopDelay } from "node:perf_hooks"
import { tempDirectory } from "../support/temp.js"
import { directory, flatten } from "../../dist/common/files.js"
import { fuzzy, search } from "../../dist/common/search.js"
import { shape, prepare } from "./project.mjs"
import { N, record, sleep, join } from "./probe.mjs"

const cleanups = []
const home = await tempDirectory({ after: (f) => cleanups.push(f) })
const box = { home }
const loop = monitorEventLoopDelay({ resolution: 1 })
async function run() {
  await mkdir(join(home, "bin"))
  await prepare(box)
  const root = box.root
  loop.enable()
  for (let i = 1; i <= N; i++) {
    let begin = performance.now()
    const bytes = await new Promise((resolve, reject) => {
      const child = spawn("rg", ["--no-config", "--no-follow", "--glob", "!.git", "--files", "-0", "."], {
        cwd: root,
      })
      let total = 0
      child.stdout.on("data", (chunk) => {
        total += chunk.length
      })
      child.on("error", reject)
      child.on("close", (code) => (code === 0 ? resolve(total) : reject(Error("ripgrep exit " + code))))
    })
    const rg = performance.now() - begin
    await sleep(5)
    loop.reset()
    begin = performance.now()
    let first,
      updates = 0
    const ranked = await new Promise((resolve) => {
      search(root, "item", false, false, (page) => {
        if (page.items.length) {
          first ??= performance.now() - begin
          updates++
        }
        if (page.status !== "Searching…") resolve(page)
      })
    })
    const total = performance.now() - begin
    assert.match(ranked.status, /Top 500 of 100000/)
    await sleep(5)
    const stall = loop.max / 1e6
    record(shape + ".pipeline", i, { rg, bytes, first, total, updates, stall })
  }
  if (shape === "flat") {
    const entries = await directory(root, false, new AbortController().signal)
    assert.equal(entries.length, 100000)
    const folders = new Map([[root, entries]])
    for (let i = 1; i <= N; i++) {
      await sleep(10)
      let begin = performance.now()
      const rows = flatten(root, folders, new Set())
      const flattenMs = performance.now() - begin
      begin = performance.now()
      const hits = rows
        .filter((row) => Number.isFinite(fuzzy("item99999", relative(root, row.path))))
        .slice(0, 500)
      const filter = performance.now() - begin
      assert.equal(hits.length, 1)
      begin = performance.now()
      const names = rows.filter((row) => Number.isFinite(fuzzy("item99999", row.name))).slice(0, 500)
      assert.equal(names.length, 1)
      record("flat.rows", i, { flattenMs, filter, nameOnly: performance.now() - begin })
    }
  }
}
try {
  await run()
} finally {
  loop.disable()
  for (const cleanup of cleanups) await cleanup()
}
