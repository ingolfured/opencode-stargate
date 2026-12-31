import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal } from "../../support/terminal.js"

const esc = "\x1b",
  enter = "\r",
  altE = esc + "e"
test("bookmark, collect across folders, inspect, export and preview a bulk rename", async (t) => {
  const box = await fixture(t, { startHome: true })
  const ui = await terminal(t, box, 120, 26)
  await ui.press(altE, /helper.py/)
  await ui.press("B", /Bookmarked src/)
  await ui.press("b", /★.*sample\/src/)
  await ui.press(enter, /greet.ts/)
  await ui.press(" ", /1 selected · greet.ts/)
  await ui.press("H", /helper.py/)
  await ui.press("L", /1 selected · greet.ts/)
  await ui.press("H", /helper.py/)
  await ui.press("j ", /2 selected/)
  await ui.press("M", /Selected\s+1\/2/)
  await ui.press(esc, (s) => !s.includes("1/2") && s.includes("2 selected"))
  await ui.press("Y", /Copied 2 to system clipboard/)
  assert.match(await box.read("clipboard"), /src\/greet.ts\r\nfile:.*helper.py/)
  await ui.press("cw", /Enter Preview/)
  await ui.press("\x15welcome.ts\x1b[B\x15tool.py" + enter, /Confirm rename/)
  assert.match(ui.screen(), /→ welcome\.ts/)
  assert.match(ui.screen(), /→ tool\.py/)
  assert.match(await box.read("sample/helper.py"), /helper/)
  await ui.press(enter, /Renaming complete/)
  assert.match(await box.read("sample/tool.py"), /helper/)
  assert.match(await box.read("sample/src/welcome.ts"), /greet/)
  await ui.press(esc, /Ask anything/)
  await ui.press(altE, /tool.py/)
  await ui.press("b", /★.*sample\/src/)
})
test("preview clipboard files before copying and navigate a ZIP without extraction", async (t) => {
  const box = await fixture(t, { startHome: true })
  execFileSync("python3", [
    "-c",
    'import zipfile,sys;zipfile.ZipFile(sys.argv[1],"w").writestr("inner/test.txt","hello from archive")',
    join(box.root, "data.zip"),
  ])
  const ui = await terminal(t, box, 112, 26)
  await ui.press(altE, /data.zip/)
  await ui.press("jz", /inner\//)
  await ui.press(enter, /test.txt/)
  await ui.press(enter, /hello from archive/)
  await assert.rejects(readFile(join(box.root, "inner/test.txt")))
  await ui.press("\x03", (s) => !s.includes("hello from archive"))
  await ui.press("jY", /Copied 1 to system clipboard/)
  await ui.press("P", /Enter Stage copies/)
  await ui.press(enter, /pp Paste here/)
  await ui.press("ggpp", /Copying complete/)
  assert.match(await box.read("sample/src/helper.py"), /helper/)
})
