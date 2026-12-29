import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { fixture, terminal, sample } from "../support/terminal.js"

const altE = "\x1be",
  esc = "\x1b",
  ctrlC = "\x03",
  enter = "\r",
  tab = "\t",
  ctrlP = "\x10"
const tree = /TREE\s+Enter Open/,
  reader = /READER\s+V Select/
const chat = (s) => s.includes("Stargate sandbox") && !s.includes("STARGATE")
async function openSource(ui) {
  await ui.press(altE, tree)
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press("gts", /1 result/)
  await ui.press(enter, /READER\s+V Select/)
  await ui.until(/export function greet/)
}
test("packaged plugin loads, owns keys, highlights code, and restores a resized session", async (t) => {
  const box = await fixture(t)
  const ui = await terminal(t, box)
  await ui.press("/sge", /Toggle Stargate Explorer/)
  await ui.press(enter, tree)
  await ui.press("?", /TREE\s+\/\s+SHORTCUTS/)
  await ui.press(ctrlC, (s) => tree.test(s) && !s.includes("SHORTCUTS"))
  await ui.press(ctrlC + ctrlC + enter, /greet\.ts/)
  await ui.press("j" + enter, reader)
  await ui.until(() => ui.colors(sample[0]) >= 3)
  await ui.press("Vj", /VISUAL LINE/)
  await ui.press("y", /Copied to clipboard/)
  assert.equal(await box.read("clipboard"), sample.slice(0, 2).join("\n") + "\n")
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press("\x16", (s) => s.split("Welcome").length === 3)
  await ui.press(ctrlC, reader)
  await ui.press("G", /124:1\/124/)
  ui.resize(86, 21)
  await ui.until((s) => s.split("\n").length === 21 && s.includes("value119") && s.includes("124:1/124"))
  await ui.press(esc, chat)
  await ui.stop()
  const restarted = await terminal(t, box, 85, 22)
  await restarted.press(altE, tree)
  await restarted.until((s) => s.includes("124:1/124") && s.includes("value119"))
  await restarted.press(":q" + enter, chat)
  await restarted.press("native draft", /native draft/)
  await restarted.press(altE + "!", /native draft!/)
})
test("search cancellation, content search and scrolling never leak keys into chat", async (t) => {
  const ui = await terminal(t, await fixture(t))
  await openSource(ui)
  await ui.press("/value11", /11 matches/)
  await ui.press(ctrlC, reader)
  await ui.press(":grep" + enter, /Find text/)
  await ui.press("helper", /helper\.py:1/)
  await ui.press(enter, /def helper\(\)/)
  await ui.press(ctrlP, /Find files/)
  await ui.press("zzzz", /No matches/)
  await ui.press(esc, reader)
  await ui.press(ctrlC + "\x04" + "?", /READER\s+\/\s+SHORTCUTS/)
  await ui.press("\x1b[6~", /Toggle soft wrapping/)
  await ui.press(esc, reader)
  await ui.press(esc, chat)
})
test("multiline paste stays literal, rejection retains the draft and retry targets this session", async (t) => {
  const box = await fixture(t, { receiver: true })
  const ui = await terminal(t, box)
  await openSource(ui)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  const text = "Question?\n!ls\n/quit"
  await ui.press("\x1b[200~" + text + "\x1b[201~", /\/quit/)
  await ui.press(enter, /Delivery unconfirmed/)
  assert.match(ui.screen(), /Question\?/)
  await ui.press(enter, chat)
  const payloads = (await box.read("outbox"))
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s))
  assert.equal(payloads.length, 2)
  for (const item of payloads) {
    assert.equal(item.text, text)
    assert.ok(item.active)
    assert.equal(item.active, item.sessionID)
  }
})
for (const external of [false, true])
  test(
    (external ? "same-terminal" : "embedded") + " Vim owns Ctrl+C, saves, and returns to the reader",
    async (t) => {
      const box = await fixture(t, { external })
      const ui = await terminal(t, box)
      await openSource(ui)
      await ui.press("3j", /4:1\/124/)
      await ui.press(
        "e",
        (s) => s.includes("Stargate") && (external ? !s.includes("STARGATE") : s.includes("VIM")),
      )
      await ui.until((s) => s.includes("greet(name: string)") && !s.includes("typescript  4:1"))
      await ui.press("iSaved ", /Saved \/\/ Stargate/)
      await ui.until(/-- INSERT --/)
      await ui.press(ctrlC, (s) => !s.includes("-- INSERT --"))
      await ui.press(":wq" + enter, /Back from Vim/)
      assert.equal((await readFile(box.file, "utf8")).split("\n")[3], "Saved // Stargate")
      await ui.until(/4:1\/124/)
      await ui.press(esc, chat)
    },
  )

test("tree root and search scope change together while the agent stays in place", async (t) => {
  const ui = await terminal(t, await fixture(t))
  await ui.press(altE, tree)
  await ui.until(/src/)
  await ui.press("C", (s) => s.includes("~/sample/src") && s.includes("Agent ~/sample"))
  await ui.press(ctrlP + "helper", /No matches/)
  await ui.press(esc, tree)
  await ui.press("U", (s) => s.includes("helper.py") && s.includes("greet.ts"))
  await ui.press("jj" + enter, /def helper/)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press("\x1b[Z", reader)
  await ui.press(esc, chat)
})

test("mouse preview and narrow layout retain a keyboard exit", async (t) => {
  const ui = await terminal(t, await fixture(t))
  await ui.press(altE, tree)
  await ui.until(/helper\.py/)
  const lines = ui.screen().split("\n")
  const row = lines.findIndex((line) => line.includes("helper.py"))
  const col = lines[row].indexOf("helper.py")
  const coords = col + 2 + ";" + (row + 1)
  await ui.press("\x1b[<0;" + coords + "M\x1b[<0;" + coords + "m", /def helper/)
  ui.resize(55, 23)
  await ui.until((s) => s.includes("FILES") && s.includes("def helper") && s.split("\n").length === 23)
  await ui.press("?", /SHORTCUTS/)
  await ui.press(ctrlC, (s) => !s.includes("SHORTCUTS") && s.includes("STARGATE"))
  await ui.press(esc, chat)
})

test("large reader keeps syntax context, wrapping and exact yanks across distant views", async (t) => {
  const box = await fixture(t)
  const first = "export function greet(name: string) {"
  const comment = "export const insideComment = 42"
  const final = "export const afterComment = 42"
  const filler = ("ordinary comment " + "x".repeat(120) + "\n").repeat(2200)
  await writeFile(
    box.file,
    first + '\n  return "Welcome " + name\n}\n/*\n' + filler + comment + "\n*/\n" + final + "\n",
  )
  const ui = await terminal(t, box)
  await openSource(ui)
  await ui.until(() => ui.colors(first) >= 3)
  await ui.press(":wrap" + enter, reader)
  await ui.press("G", (s) => s.includes(final))
  await ui.until(() => ui.colors(final) >= 3)
  assert.equal(ui.colors(comment), 1)
  await ui.press("yy", /Copied to clipboard/)
  assert.equal(await box.read("clipboard"), final + "\n")
  await ui.press("gg", (s) => s.includes(first))
  await ui.until(() => ui.colors(first) >= 3)
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press("helper", /1 result/)
  await ui.press(enter, /def helper/)
  const updated = "export const afterComment = 43"
  await writeFile(box.file, (await readFile(box.file, "utf8")).replace(final, updated))
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press("gts", /1 result/)
  await ui.press(enter, /export function greet/)
  await ui.press("G", (s) => s.includes(updated))
  await ui.until(() => ui.colors(updated) >= 3)
  assert.equal(ui.colors(comment), 1)
  await ui.press(esc, chat)
})

test("Alt+E and /sge toggle Explorer and keep a Stargate draft", async (t) => {
  const box = await fixture(t)
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press(altE, chat)
  await ui.press("/sge", /Toggle Stargate Explorer/)
  await ui.press(enter, tree)
  await ui.press("/sge", /Enter Close Explorer/)
  await ui.press(enter, chat)

  await ui.press(altE, tree)
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press(altE, chat)
  await ui.press(altE, tree)
  await ui.press(tab + tab, /PROMPT/)
  await ui.press("/sge", /\/sge/)
  await ui.press(enter, chat)

  await ui.press(altE, tree)
  await ui.press(tab + tab, /PROMPT/)
  await ui.press("Draft to keep", /Draft to keep/)
  await ui.press(altE, chat)
  await ui.press(altE, (s) => tree.test(s) && s.includes("Draft to keep"))
  await ui.press("\x06sge", /No matches/)
  assert.doesNotMatch(ui.screen(), /Enter Close Explorer/)
  await ui.press(ctrlC, tree)
  await ui.press(esc, chat)
})
