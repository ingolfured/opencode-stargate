import { twoPagePdf } from "../../support/pdf.js"
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal, sample } from "../../support/terminal.js"

const altE = "\x1be",
  esc = "\x1b",
  ctrlC = "\x03",
  enter = "\r",
  tab = "\t",
  ctrlP = "\x10"
const tree = /TREE\s+Enter (?:Open|Edit|Read)/,
  reader = /READER\s+V Select/
const chat = (s) => s.includes("Stargate sandbox") && !s.includes("STARGATE")
const home = (s) => s.includes("Ask anything") && !s.includes("STARGATE")

test("Home opens Explorer with no conversation, restores on exit and respects a native draft", async (t) => {
  const box = await fixture(t, { startHome: true })
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.until(/helper\.py/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("gts", /export function greet/)
  await ui.press(tab, reader)
  await ui.press("jj", /3:1\/124/)
  await ui.press(esc, tree)
  await ui.press(tab, (s) => reader.test(s) && s.includes("3:1/124"))
  await ui.press(tab, /PROMPT/)
  await ui.press("Check this?", /Check this\?/)
  await ui.press(esc, (s) => tree.test(s) && s.includes("Check this?"))
  await ui.press("\x1b[Z", /PROMPT/)
  await ui.press("\x1b[Z", reader)
  await ui.press(esc, tree)
  await ui.press(esc, home)
  await ui.press("/sge", /Toggle Stargate Explorer/)
  await ui.press(enter, tree)
  await ui.until(/export function greet/)
  await ui.press(altE, home)
  await ui.press("native draft", /native draft/)
  await ui.press(altE + "!", /native draft!/)
})

test("Home keeps its chosen directory when returning from Explorer", async (t) => {
  const box = await fixture(t, { startHome: true })
  const ui = await terminal(t, box)
  await ui.press("/cd src", /src\//)
  await ui.press(esc, (s) => s.includes("/cd src") && !s.includes("src/"))
  await ui.press(enter, /sample\/src/)
  await ui.press(altE, tree)
  await ui.until(/greet\.ts/)
  assert.doesNotMatch(ui.screen(), /helper\.py/)
  ui.resize(58, 25)
  await ui.until((s) => s.split("\n").length === 25 && s.includes("greet.ts"))
  await ui.press(esc, (s) => home(s) && s.includes("sample/src"))
  await ui.press(altE, tree)
  await ui.until(/greet\.ts/)
  await ui.press(":q" + enter, home)
})

test("Home creates a session only on send, keeps the failed draft and retries in that session", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  const ui = await terminal(t, box)
  await openSource(ui)
  await ui.press(tab, /PROMPT\s+Enter Start new session/)
  await ui.press("Explain this project", /Explain this project/)
  await ui.press(altE, home)
  await ui.press(altE, tree)
  await ui.until(/Explain this project/)
  await ui.press(tab + tab, /PROMPT\s+Enter Start new session/)
  await assert.rejects(box.read("created"), { code: "ENOENT" })
  await assert.rejects(box.read("outbox"), { code: "ENOENT" })
  await ui.press(enter, /Delivery unconfirmed/)
  assert.match(ui.screen(), /Explain this project/)
  await ui.press(enter, chat)
  const created = JSON.parse(await box.read("created"))
  assert.equal(created.location.directory, box.root)
  const messages = (await box.read("outbox"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    messages.map((m) => m.sessionID),
    [created.id, created.id],
  )
  assert.ok(messages.every((m) => m.text === "Explain this project"))
  await ui.press(altE, tree)
  assert.doesNotMatch(ui.screen(), /Explain this project/)
  await ui.press(esc, chat)
})
async function openSource(ui) {
  await ui.press(altE, tree)
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press("gts", /1 result/)
  await ui.press(tab, reader)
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
  await ui.press("j" + tab, reader)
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
  await ui.press(esc, tree)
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
  await ui.press(esc, tree)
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
    (external ? "same-terminal" : "embedded") + " Vim owns Ctrl+C, saves, and returns to the tree",
    async (t) => {
      const box = await fixture(t, { external })
      if (!external)
        await writeFile(
          join(box.home, "bin", "vim"),
          '#!/bin/sh\nPATH="$' + '{PATH#*:}"\nstty size > "$HOME/vim-size"\nexec vim "$@"\n',
          { mode: 0o755 },
        )
      const ui = await terminal(t, box)
      await openSource(ui)
      await ui.press("3j", /4:1\/124/)
      await ui.press(
        "e",
        (s) => s.includes("Stargate") && (external ? !s.includes("STARGATE") : s.includes("VIM")),
      )
      await ui.until((s) => s.includes("greet(name: string)") && !s.includes("typescript  4:1"))
      if (!external) {
        const [rows, cols] = (await box.read("vim-size")).trim().split(/\s+/).map(Number)
        assert.ok(rows > 3 && cols > 10, "Vim should start with the laid out pane size")
      }
      await ui.press("iSaved ", /Saved \/\/ Stargate/)
      await ui.until(/-- INSERT --/)
      await ui.press(ctrlC, (s) => !s.includes("-- INSERT --"))
      await ui.press(":wq" + enter, /TREE\s+Enter Edit/)
      assert.equal((await readFile(box.file, "utf8")).split("\n")[3], "Saved // Stargate")
      await ui.until((s) => s.includes("4:1/124") && s.includes("▸ FILES"))
      await ui.press(esc, chat)
    },
  )

test("tree and fuzzy Enter edit JSON and empty files with a visible cursor and themed background", async (t) => {
  const box = await fixture(t)
  const json = '{ "count": 42, "active": true }'
  await writeFile(join(box.root, "settings.json"), json + "\n")
  await writeFile(join(box.root, "blank"), "")
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("G", (s) => s.includes(json))
  const bg = ui.background(json)
  await ui.until(() => ui.colors(json) >= 3)
  await ui.press(enter, (s) => s.includes("VIM") && s.includes(json) && ui.cursor().visible)
  const first = ui.cursor()
  assert.ok(first.x > 25 && first.y >= 2)
  await ui.press("l", () => ui.cursor().visible && ui.cursor().x === first.x + 1)
  await ui.until(() => ui.colors(json) >= 3)
  await ui.press("oexample", /-- INSERT --/)
  assert.equal(ui.background(json), bg)
  await ui.press(ctrlC, (s) => !s.includes("-- INSERT --"))
  await ui.press(":q" + enter, /No write since last change/)
  await ui.press(":q!" + enter, (s) => s.includes("▸ FILES") && /▎\s+settings.json/.test(s))
  await ui.press(ctrlP + "blank", /1 result/)
  await ui.press(enter, (s) => s.includes("VIM") && ui.cursor().visible)
  await ui.press("iHello", /-- INSERT --/)
  await ui.press(ctrlC, (s) => !s.includes("-- INSERT --"))
  await ui.press(":wq" + enter, (s) => s.includes("▸ FILES") && /▎\s+blank/.test(s) && s.includes("Hello"))
  assert.equal(await box.read("sample/blank"), "Hello\n")
  await ui.press(esc, chat)
})

test("TSX and JSX previews use syntax colours without extension badges", async (t) => {
  const box = await fixture(t)
  const tsx = 'export const Card = (n: number) => <p id="card">{n}</p>'
  const jsx = 'export const View = () => <section title="One">42</section>'
  await writeFile(join(box.root, "widget.tsx"), tsx)
  await writeFile(join(box.root, "view.jsx"), jsx)
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("G", () => ui.colors(tsx) >= 4)
  assert.match(ui.screen(), /▎\s+widget\.tsx/)
  await ui.press("k", () => ui.colors(jsx) >= 3)
  assert.match(ui.screen(), /▎\s+view\.jsx/)
  await ui.press(ctrlP + "widget", () => ui.colors(tsx) >= 4)
  await ui.press(enter, (s) => s.includes("VIM") && ui.colors(tsx) >= 3)
  await ui.press(":q" + enter, (s) => /▎\s+widget\.tsx/.test(s) && s.includes("▸ FILES"))
  await ui.press(esc, chat)
})

test("formats without a host grammar have locally coloured previews in both lists", async (t) => {
  const box = await fixture(t)
  const sql = "SELECT 'north', 42 FROM cities"
  await writeFile(join(box.root, "query.sql"), sql)
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("G", () => ui.colors(sql) >= 3)
  await ui.press("k", /Agenda/)
  await ui.press(ctrlP + "query", () => ui.colors(sql) >= 3)
  await ui.press(esc, tree)
  await ui.press(esc, chat)
})

test("Markdown renders in place, scrolls, toggles source and re-renders on Vim save", async (t) => {
  const box = await fixture(t)
  await writeFile(
    join(box.root, "plan.md"),
    "# Agenda\n\n**Important**\n\n- [x] Ready\n\n" + "paragraph\n\n".repeat(50) + "The end\n",
  )
  const ui = await terminal(t, box)
  const rendered = (s) =>
    s.includes("Agenda") && s.includes("☑") && !s.includes("# Agenda") && !s.includes("**Important**")
  await ui.press(altE, tree)
  await ui.press("G", rendered)
  await ui.press("m", /# Agenda/)
  await ui.press("m", rendered)
  await ui.press(tab, /MARKDOWN\s+j\/k Scroll/)
  await ui.press("?", /MARKDOWN\s+\/\s+SHORTCUTS/)
  await ui.press(esc, /MARKDOWN\s+j\/k Scroll/)
  await ui.press("G", /The end/)
  await ui.press("m", /# Agenda/)
  await ui.press("m", /The end/)
  await ui.press("gg", rendered)
  await ui.press("\x1b[Z", tree)
  await ui.press(enter, (s) => rendered(s) && s.includes("MARKDOWN"))
  await ui.press("e", (s) => s.includes("VIM") && s.includes("# Agenda"))
  await ui.press("A updated", /# Agenda updated/)
  await ui.press(ctrlC, (s) => !s.includes("-- INSERT --"))
  await ui.press(
    ":wq" + enter,
    (s) => rendered(s) && s.includes("Agenda updated") && /▎\s+plan.md/.test(s) && s.includes("▸ FILES"),
  )
  await ui.press(ctrlP + "plan", (s) => s.includes("1 result") && rendered(s))
  await ui.press(tab, /MARKDOWN\s+j\/k Scroll/)
  await ui.press("/Ready" + enter, (s) => reader.test(s) && s.includes("- [x] Ready"))
  await ui.press("\x1b[Zgg", /▎ ▶ src/)
  await ui.press(tab, reader)
  await ui.press(enter, (s) => s.includes("VIM") && s.includes("Agenda updated"))
  await ui.press(":q" + enter, (s) => rendered(s) && /▎\s+plan.md/.test(s) && s.includes("▸ FILES"))
  await ui.press(esc, chat)
})

test("tree root and search scope change together while the agent stays in place", async (t) => {
  const ui = await terminal(t, await fixture(t))
  await ui.press(altE, tree)
  await ui.until(/src/)
  await ui.press("C", (s) => s.includes("~/sample/src") && s.includes("Agent ~/sample"))
  await ui.press(ctrlP + "helper", /No matches/)
  await ui.press(esc, tree)
  await ui.press("\x7f", (s) => s.includes("helper.py") && !s.includes("Agent ~/sample"))
  await ui.press("C", (s) => s.includes("~/sample/src") && s.includes("Agent ~/sample"))
  await ui.press("U", (s) => s.includes("helper.py") && s.includes("greet.ts"))
  await ui.press("jj" + tab, /def helper/)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press("\x1b[Z", reader)
  await ui.press(esc, tree)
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
  await ui.press(tab, /def helper/)
  const updated = "export const afterComment = 43"
  await writeFile(box.file, (await readFile(box.file, "utf8")).replace(final, updated))
  await ui.press(ctrlP, /Start typing to search/)
  await ui.press("gts", /1 result/)
  await ui.press(tab, /export function greet/)
  await ui.press("G", (s) => s.includes(updated))
  await ui.until(() => ui.colors(updated) >= 3)
  assert.equal(ui.colors(comment), 1)
  await ui.press(esc, tree)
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

test(
  "Enter opens unsupported fuzzy and tree results externally while navigation and code stay internal",
  { skip: process.platform !== "linux" },
  async (t) => {
    const box = await fixture(t)
    const file = join(box.root, "sample report & notes.pdf")
    const image = join(box.root, "sample image.svg")
    await writeFile(image, "<svg/>")
    await writeFile(file, "%PDF-1.7\n")
    await writeFile(join(box.home, "bin", "xdg-open"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/opened"\n', {
      mode: 0o755,
    })
    const ui = await terminal(t, box)
    await ui.press(altE, tree)
    await ui.press(ctrlP, /Start typing to search/)
    await ui.press("sample report", /1 result/)
    await ui.press("\x0f", (s) => !s.includes("Find files") && s.includes("Sent to the default app"))
    await ui.until(/▸ FILES/)
    assert.equal(await box.read("opened"), file + "\n")

    const opened = () => readFileSync(join(box.home, "opened"), "utf8")
    await ui.press(ctrlP, /Start typing to search/)
    await ui.press("sample report", /1 result/)
    await ui.press(enter, /PDF file/)
    await ui.until(() => opened() === (file + "\n").repeat(2))
    await ui.until(/▸ FILES/)
    await ui.press("o", () => opened() === (file + "\n").repeat(3))
    await ui.press("k", /Image file · no preview/)
    assert.equal(opened(), (file + "\n").repeat(3))
    await ui.press(enter, () => opened().endsWith(image + "\n"))
    await ui.until(/▸ FILES/)
    await ui.press("j", /PDF file/)
    await ui.press(ctrlP, /Start typing to search/)
    await ui.press("gts", /1 result/)
    await ui.press(tab, /export function greet/)
    await ui.until(reader)
    assert.equal(opened(), (file + "\n").repeat(3) + image + "\n")
    await ui.press("o", (s) => s.includes("▸ FILES") && opened().endsWith(box.file + "\n"))
    await ui.press(esc, chat)
  },
)

test("Space and fuzzy marks send paths only and survive a rejected prompt", async (t) => {
  const box = await fixture(t, { receiver: true })
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press(" ", /1 selected · src/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("plan", /1 result/)
  await ui.press("\x14", /2 selected · src\s+plan.md/)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press(esc, /TREE\s+Tab Ask/)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press("explain both", /explain both/)
  await ui.press(enter, /Delivery unconfirmed/)
  await ui.press(enter, chat)
  const requests = (await box.read("outbox"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  assert.equal(requests.length, 2)
  for (const req of requests) {
    assert.equal(req.sessionID, req.active)
    assert.equal(
      req.text,
      'explain both\n\nSelected paths (relative to the session directory unless absolute):\n["src","plan.md"]',
    )
  }
})

test("tree stages copy and cut, creates, renames and undoes instant deletion", async (t) => {
  const box = await fixture(t)
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("  ", /2 selected · src\s+helper.py/)
  assert.match(ui.screen(), /✓ ▶ src/)
  assert.match(ui.screen(), /✓   helper\.py/)
  await ui.press(tab, /PROMPT\s+Enter Send/)
  await ui.press("\x15", (s) => !s.includes("2 selected"))
  await ui.press(tab, tree)
  await ui.press("dd", /1 ready to move/)
  await ui.press(esc, tree)
  assert.match(await box.read("sample/plan.md"), /Agenda/)
  await ui.press("ggjyy", /1 ready to copy/)
  await ui.press("kpp", /Copying complete/)
  assert.match(await box.read("sample/src/helper.py"), /def helper/)
  await ui.press("jA", /New folder in/)
  await ui.press("tmp" + enter, /Done · tmp/)
  await ui.until(/○\s+tmp/)
  await ui.press("Gdd", /1 ready to move/)
  await ui.press("ggpp", /Moving complete/)
  assert.match(await box.read("sample/src/plan.md"), /Agenda/)
  await ui.press("a", /New file in src/)
  await ui.press("trial.txt" + enter, /Done · trial.txt/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("trial", /1 result/)
  await ui.press(tab, reader)
  await ui.press("\x1b[Z", tree)
  await ui.press("cw", /Rename src\/trial.txt/)
  await ui.press("\x15changed.txt" + enter, /Done · changed.txt/)
  await ui.until(/changed.txt/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("changed", /1 result/)
  await ui.press("\x14", /1 selected/)
  await ui.press(esc, /TREE\s+Tab Ask/)
  await ui.press("\x1b[3~", /1 item moved to Wastebasket · u Undo/)
  await assert.rejects(box.read("sample/src/changed.txt"), { code: "ENOENT" })
  assert.equal(await box.read("data/Trash/files/changed.txt"), "")
  await ui.press("u", /Restored 1 item/)
  assert.equal(await box.read("sample/src/changed.txt"), "")
  await ui.press("u", /Nothing to undo/)
  await ui.press(esc, chat)
})

test("tree distinguishes empty, filtered and expandable folders before clicking", async (t) => {
  const box = await fixture(t)
  const empty = join(box.root, "empty")
  await mkdir(empty)
  await mkdir(join(box.root, "hidden"))
  await writeFile(join(box.root, "hidden", ".env"), "")
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.until(/○\s+empty/)
  await ui.until(/◐\s+hidden/)
  await ui.until(/▶\s+src/)
  await ui.press("jj" + enter, /▼\s+src/)
  await ui.press(".", /▶\s+hidden/)
  await writeFile(join(empty, "added.md"), "")
  await ui.press("r", /▶\s+empty/)
  await ui.press("gg" + enter, /added.md/)
  await ui.press(esc, chat)
})

test("immediate u restores a marked batch, including nested contents", async (t) => {
  const box = await fixture(t)
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("  ", /2 selected · src\s+helper.py/)
  await ui.press("\x1b[3~u", /Restored 2 items/)
  assert.match(await box.read("sample/src/greet.ts"), /export function greet/)
  assert.match(await box.read("sample/helper.py"), /def helper/)
  await ui.press(esc, chat)
})

test("image preview paints pixels in the reader and opens the original on Enter", async (t) => {
  const box = await fixture(t)
  const image = join(box.root, "sample.png")
  // Opaque red 2 x 2 PNG.
  await writeFile(
    image,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAABmJLR0QA/wD/AP+gvaeTAAAAFklEQVQImWP8z8DAwMDAxMDAwMDAAAANHQEDDMfniQAAAABJRU5ErkJggg==",
      "base64",
    ),
  )
  await writeFile(join(box.home, "bin", "xdg-open"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/opened"\n', {
    mode: 0o755,
  })
  const ui = await terminal(t, box)
  await ui.press(altE, tree)
  await ui.press("G", /PNG\s+·\s+Enter Open/)
  await ui.until(() => ui.hasPixel(0xff0000))
  await assert.rejects(box.read("opened"), { code: "ENOENT" })
  await ui.press(enter, /Sent to the default app/)
  assert.equal(await box.read("opened"), image + "\n")
  await ui.press("k", /Agenda/)
  await ui.until(() => !ui.hasPixel(0xff0000))
  await ui.press(esc, chat)
})

test("PDF pages turn in the tree and fuzzy picker without opening a viewer or losing focus", async (t) => {
  const box = await fixture(t)
  const pdf = join(box.root, "report & notes.pdf")
  await writeFile(pdf, twoPagePdf())
  await writeFile(join(box.home, "bin", "xdg-open"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/opened"\n', {
    mode: 0o755,
  })
  const ui = await terminal(t, box)
  const first = (s) => s.includes("PDF · Page 1/2") && ui.hasPixel(0xff0000)
  const second = (s) => s.includes("PDF · Page 2/2") && ui.hasPixel(0x0000ff)
  const left = "\x1b[D",
    right = "\x1b[C"
  await ui.press(altE, tree)
  await ui.press("G", first)
  await ui.press(right, second)
  await ui.press(left, first)
  await ui.press("\x1b[<65;80;10M", second)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("report", first)
  await ui.press(right, second)
  await ui.press("\x1b[<64;80;10M", first)
  await ui.press(right + left + right, second)
  assert.match(ui.screen(), /› report/)
  await ui.press(left, first)
  await ui.press(esc, (s) => tree.test(s) && second(s))
  await assert.rejects(box.read("opened"), { code: "ENOENT" })
  await ui.press(enter, /Sent to the default app/)
  assert.equal(await box.read("opened"), pdf + "\n")
  await ui.press("k", /Agenda/)
  await ui.until(() => !ui.hasPixel(0xff0000))
  await ui.press("j", first)
  await ui.press(esc, chat)
})

test("Vim half pages navigate tree, help and fuzzy results without losing the query", async (t) => {
  const box = await fixture(t)
  for (let i = 0; i < 40; i++)
    await writeFile(join(box.root, "unit" + String(i).padStart(2, "0") + ".txt"), "unit " + i)
  const ui = await terminal(t, box)
  const down = "\x04",
    up = "\x15"
  await ui.press(altE, tree)
  await ui.until(/1\/43/)
  await ui.press(down, /13\/43/)
  await ui.press(up, /\b1\/43/)
  await ui.press("?", /SHORTCUTS/)
  await ui.press(down, /8–21 of/)
  await ui.press(up, /1–14 of/)
  await ui.press(esc, tree)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("unit", /40 results/)
  // The split picker has 22 rows available in this 28-row terminal.
  await ui.press(down, /▸ unit11.txt/)
  await ui.press(up, /▸ unit00.txt/)
  await ui.press("\x17", /Start typing/)
  await ui.press(esc, tree)
  await ui.press(esc, chat)
})

test("fuzzy results preview PDF, image and text without disturbing the reader or launching a viewer", async (t) => {
  const box = await fixture(t)
  const pdf = join(box.root, "scan-a.pdf")
  await writeFile(pdf, twoPagePdf())
  await writeFile(
    join(box.root, "scan-b.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#0000ff"/></svg>',
  )
  await writeFile(join(box.root, "scan-c.txt"), "Third scan content")
  await writeFile(join(box.home, "bin", "xdg-open"), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$HOME/opened"\n', {
    mode: 0o755,
  })
  const ui = await terminal(t, box)
  await openSource(ui)
  await ui.press("G", /124:1\/124/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("scan", /3 results/)
  await ui.until((s) => s.includes("PDF · Page 1") && ui.hasPixel(0xff0000))
  await ui.press("\x0e", (s) => s.includes("SVG") && ui.hasPixel(0x0000ff))
  await ui.press("\x1b[B", /Third scan content/)
  assert.ok(!ui.hasPixel(0x0000ff))
  await ui.press("\x1b[<64;10;6M", (s) => s.includes("SVG") && ui.hasPixel(0x0000ff))
  await ui.press(ctrlP, (s) => s.includes("PDF · Page 1") && ui.hasPixel(0xff0000))
  await ui.press("zzz", /No matches/)
  await ui.until(() => !ui.hasPixel(0xff0000))
  await ui.press(esc, (s) => reader.test(s) && s.includes("124:1/124") && s.includes("value119"))
  await assert.rejects(box.read("opened"), { code: "ENOENT" })
  await ui.press(ctrlP, /Start typing/)
  await ui.press("scan", /PDF · Page 1/)
  await ui.press(enter, /Sent to the default app/)
  await ui.until(/▸ FILES/)
  assert.equal(await box.read("opened"), pdf + "\n")
  await ui.press("j", (s) => s.includes("SVG") && ui.hasPixel(0x0000ff))
  await ui.press(esc, chat)
})

test("narrow fuzzy preview shows syntax, cancels stale results and leaves the tree unchanged", async (t) => {
  const box = await fixture(t)
  const ui = await terminal(t, box, 56, 26)
  await ui.press(altE, tree)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("gts", /export function greet/)
  await ui.until(() => ui.colors(sample[0]) >= 3)
  await ui.press("\x17helper", /def helper/)
  await ui.press(esc, tree)
  assert.doesNotMatch(ui.screen(), /greet.ts|def helper/)
  await ui.press(esc, chat)
})

test("a delayed page of better matches keeps the chosen file for Tab", async (t) => {
  const box = await fixture(t, { startHome: true })
  await writeFile(
    join(box.home, "bin", "rg"),
    [
      "#!/usr/bin/env node",
      "const fs = require('node:fs')",
      "for(let i=0;i<512;i++)process.stdout.write('./longlong-document'+String(i).padStart(4,'0')+'.ts\\0')",
      "const timer=setInterval(()=>{",
      "  if(!fs.existsSync(process.env.HOME+'/continue'))return",
      "  clearInterval(timer)",
      "  for(let i=0;i<510;i++)process.stdout.write('./doc'+i+'.ts\\0')",
      "},20)",
      "setTimeout(()=>process.exit(1),12000).unref()",
    ].join("\n"),
    { mode: 0o755 },
  )
  await writeFile(join(box.root, "longlong-document0001.ts"), "export const earlier = 1\n")
  const ui = await terminal(t, box, 78, 17)
  await ui.press(altE, /TREE/)
  await ui.press(ctrlP, /Start typing/)
  await ui.press("doc", /document0001/)
  await ui.press("\x1b[B", /earlier = 1/)
  await writeFile(join(box.home, "continue"), "")
  await ui.until(/Top 500/)
  assert.match(ui.screen(), /earlier = 1/)
  await ui.press(tab, reader)
  assert.match(ui.screen(), /longlong-document0001\.ts/)
  assert.match(ui.screen(), /earlier = 1/)
})

test("a narrow tree never drops the action after Del or shows half a shortcut", async (t) => {
  const box = await fixture(t, { startHome: true })
  const ui = await terminal(t, box, 56, 16)
  await ui.press(altE, /TREE/)
  await ui.press(" ", /Del Trash/)
  assert.match(ui.screen(), /TREE\s+Tab Ask\s+Del Trash\s+u Undo\s+\? Help/)
})
