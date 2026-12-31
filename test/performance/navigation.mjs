// Exercise the actual key-to-frame path with an unresponsive language process.
// A synchronously blocked lookup would hide the overlay and delay cancellation.
import assert from "node:assert/strict"
import { action, alt, join, record, sandbox, sleep, writeFile } from "./probe.mjs"
import { readFile } from "node:fs/promises"
const samples = [],
  moves = []
await sandbox(
  async (ui, box) => {
    await action(ui, alt, /helper\.py/)
    await action(ui, "\x10main.ts:1:15\r", (s) => s.includes("READER") && s.includes("calculate(5)"))
    const marker = join(box.home, "started")
    async function started(count) {
      const start = performance.now()
      while ((await readFile(marker, "utf8").catch(() => "")).length < count) {
        if (performance.now() - start > 2000) throw Error("Language process did not start")
        await sleep(5)
      }
    }
    for (let i = 0; i <= 30; i++) {
      const opened = await action(
        ui,
        "gd",
        (s) => s.includes("Definition · calculate") && s.includes("Loading"),
      )
      // Confirm that this measurement interrupted an actual child process.
      await started(i * 2 + 1)
      const moved = await action(
        ui,
        "\x1b[C",
        (s) => s.includes("Definition · total") && s.includes("Loading"),
      )
      await started(i * 2 + 2)
      const cancel = await action(
        ui,
        "\x1b",
        (s) => !s.includes("Definition ·") && s.includes("calculate(5)"),
      )
      if (i) {
        samples.push(cancel)
        moves.push(moved)
        record("navigation", i, { opened, moved, cancel })
      }
    }
    await sleep(200)
    assert.doesNotMatch(ui.screen(), /Definition ·/)
    const sorted = samples.sort((a, b) => a - b)
    console.log("Symbol change p95 (ms)", moves.sort((a, b) => a - b)[28].toFixed(2))
    console.log("Cancel p95 (ms)", sorted[28].toFixed(2))
  },
  async (box) => {
    await writeFile(join(box.root, "main.ts"), "const total = calculate(5)\n")
    const file = join(box.home, "stall")
    await writeFile(file, '#!/bin/sh\nprintf x >> "$HOME/started"\nexec sleep 10\n', { mode: 0o700 })
    box.env.STARGATE_LSP_TYPESCRIPT = file
  },
  { startHome: true },
)
