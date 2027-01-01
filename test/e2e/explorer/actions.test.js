import { test } from "node:test"
import { writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal } from "../../support/terminal.js"
import assert from "node:assert/strict"
test("mouse and keyboard actions keep the original target and restore the source behind a jump", async (t) => {
  const box = await fixture(t, { startHome: true })
  await writeFile(join(box.root, "main.ts"), "const result = greet('world')\n")
  const ui = await terminal(t, box, 118, 32)
  await ui.press("\x1be", /plan.md/)
  function click(name, button) {
    const lines = ui.screen().split("\n"),
      i = lines.findIndex((l) => l.includes(name))
    assert.ok(i >= 0, name + "\n" + ui.screen())
    const token = button + ";" + (lines[i].indexOf(name) + 2) + ";" + (i + 1)
    ui.key("\x1b[<" + token + "M\x1b[<" + token + "m")
  }
  click("src", 2)
  await ui.until(/Find in folder/)
  assert.doesNotMatch(ui.screen(), /greet.ts/)
  await ui.press("\x1b", (s) => !s.includes("Find in folder"))
  await ui.press(":actions\r", /Find in folder/)
  await ui.press("\x1b", (s) => !s.includes("Find in folder"))
  click("helper.py", 0)
  await ui.until(/return 42/)
  await ui.press(" ", /1 selected/)
  click("plan.md", 2)
  await ui.until(/Copy relative path/)
  await ui.press("\r", (s) => s.includes("PROMPT") && s.includes("1 selected · plan.md"))
  await ui.press("Explain this", /Explain this/)
  await ui.press("\x1b", /1 selected · helper.py/)
  await ui.press("\t", /1 selected · plan.md/)
  await ui.press("\x10", /Remove plan.md/)
  assert.doesNotMatch(ui.screen(), /Remove helper.py/)
  await ui.press("\x1b", (s) => !s.includes("Remove plan.md"))
  await ui.press("\x1b", /1 selected · helper.py/)
  await ui.press("\x1b", (s) => !s.includes("1 selected"))
  await ui.until(/greet\('world'\)/)
  click("greet('world')", 16)
  await ui.until(/Definition.*greet/)
  await ui.until(/Welcome/)
  await ui.press("R", /References/)
  await ui.press("\x7f", /Definition · greet/)
  await ui.until(/Welcome/)
  await ui.press("\x1b", (s) => !s.includes("Definition ·") && s.includes("greet('world')"))
  await ui.press(":outline\r", /Text candidates/)
  await ui.press("\r", /READER/)
  await ui.press("\x10src/greet.ts:3\r", /3:1\//)
})

test("two marked files can be reversed and asked about without selecting the current third file", async (t) => {
  const b = await fixture(t, { startHome: true })
  const a = join(b.root, "a.ts"),
    second = join(b.root, "b.ts")
  await writeFile(a, "export const amount = 10\n")
  await writeFile(second, "export const amount = 20\n")
  const ui = await terminal(t, b, 128, 29)
  await ui.press("\x1be", /plan.md/)
  await ui.press("j", /amount = 10/)
  await ui.press("  ", (s) => s.includes("2 selected") && s.includes("return 42"))
  await ui.press("k", /amount = 20/)
  await ui.press("\x1bOS", /Compare files/)
  await ui.press(
    "j\r",
    (s) => s.includes("-export const amount = 10") && s.includes("+export const amount = 20"),
  )
  await ui.press(
    "\r",
    (s) => s.includes("+export const amount = 10") && s.includes("-export const amount = 20"),
  )
  await ui.press("\x1b", (s) => s.includes("2 selected") && !s.includes("Reverse order"))
  await ui.press("\t", /PROMPT/)
  await ui.press("Compare these\x10", (s) => s.includes("Remove a.ts") && s.includes("Remove b.ts"))
  await ui.press("\r", (s) => !s.includes("Remove b.ts") && s.includes("1 selected"))
  await ui.press("\x10", /Remove b.ts/)
  assert.doesNotMatch(ui.screen(), /Remove a.ts|Remove helper.py/)
  assert.equal(await readFile(a, "utf8"), "export const amount = 10\n")
  assert.equal(await readFile(second, "utf8"), "export const amount = 20\n")
})
