import test from "node:test"
import assert from "node:assert/strict"
import { closeSync, openSync } from "node:fs"
import { join } from "node:path"
import { monitorEventLoopDelay } from "node:perf_hooks"
import { setTimeout as sleep } from "node:timers/promises"
import { directory, flatten } from "../../dist/common/files.js"
import { search } from "../../dist/common/search.js"
import { tempDirectory } from "../support/temp.js"

test("100,000 files in one folder with no background index", { timeout: 180000 }, async (t) => {
  const root = await tempDirectory(t)
  const count = 100_000
  for (let i = 0; i < count; i++) closeSync(openSync(join(root, "item" + i + ".ts"), "wx"))
  const delay = monitorEventLoopDelay({ resolution: 5 })
  delay.enable()
  t.after(() => delay.disable())
  await sleep(10)
  const start = performance.now()
  let firstRows
  const entries = await directory(root, false, new AbortController().signal, (chunk) => {
    if (chunk.length) firstRows ??= performance.now() - start
  })
  const rows = flatten(root, new Map([[root, entries]]), new Set())
  const complete = performance.now() - start
  assert.ok(firstRows >= 0 && firstRows < complete)
  assert.equal(rows.length, count)
  assert.equal(rows.at(-1).name, "item99999.ts")
  const searchStart = performance.now()
  let firstResult
  const found = await new Promise((resolve) => {
    const cancel = search(root, "item99999", false, false, (page) => {
      if (page.items.length) firstResult ??= performance.now() - searchStart
      if (page.status !== "Searching…") resolve(page)
    })
    t.after(cancel)
  })
  const searchTime = performance.now() - searchStart
  assert.equal(found.items.length, 1)
  assert.equal(found.items[0].path, rows.at(-1).path)
  await sleep(10)
  t.diagnostic(
    JSON.stringify({
      firstBatchMs: Math.round(firstRows),
      allRowsMs: Math.round(complete),
      firstHitMs: Math.round(firstResult),
      searchMs: Math.round(searchTime),
      longestEventLoopDelayMs: Math.round(delay.max / 1e6),
      peakRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }),
  )
})
