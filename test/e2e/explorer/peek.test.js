import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { feature } from "../../support/review.js"

test("symbol peek preserves reader and review positions through definition and reference searches", async (t) => {
  const box = await fixture(t, { startHome: true })
  await feature(box.root)
  await writeFile(join(box.root, "helper.py"), "greet('world')\n")
  const ui = await terminal(t, box, 104, 26)
  await ui.press("\x1be", /helper.py/)
  await ui.press("\x10helper.py", /greet\('world'\)/)
  await ui.press("\t", /READER/)
  await ui.press("gd", /Definition.*greet.ts/)
  await ui.press("\r", /Welcome/)
  await ui.press("\x1b", (s) => s.includes("READER") && !s.includes("Definition ·"))
  assert.match(ui.screen(), /greet\('world'\)/)
  await ui.press("\x1br", /timeout = 2000/)
  await ui.press("\rgr", /References/)
  await ui.press("\x1b", (s) => s.includes("PATCH") && !s.includes("References ·"))
  assert.match(ui.screen(), /timeout = 2000/)
})
