import test from "node:test"
import { fixture, terminal } from "../support/terminal.js"
import { setupPR } from "../support/github.js"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { action } from "./probe.mjs"

test("Review opens on disk even while GitHub cannot reply", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  const data = await setupPR(box)
  data.hold = "pulls"
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  const ui = await terminal(t, box, 120, 32)
  const samples = []
  for (let i = 0; i < 21; i++) {
    const ms = await action(ui, "\x1br", /timeout = 2000/)
    if (i) samples.push(ms)
    else t.diagnostic("Cold local patch (ms) " + ms.toFixed(1))
    await action(ui, "\x1br", /Ask anything/)
  }
  samples.sort((a, b) => a - b)
  t.diagnostic(
    "Local patch over 20 opens (ms) median " + samples[9].toFixed(1) + " p95 " + samples[18].toFixed(1),
  )
})
