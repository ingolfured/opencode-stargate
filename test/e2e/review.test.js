import { test } from "node:test"
import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal } from "../support/terminal.js"
import { feature, git } from "../support/review.js"

const altR = "\x1br",
  altE = "\x1be",
  enter = "\r",
  esc = "\x1b"
const review = (s) =>
  s.includes("All vs origin/master") && s.includes("3 files") && s.includes("timeout = 2000")
test("Review opens on Home, shows net on-disk changes, switches sources and returns to Explorer", async (t) => {
  const box = await fixture(t, { startHome: true })
  await feature(box.root)
  const ui = await terminal(t, box)
  await ui.press(altR, review)
  assert.match(ui.screen(), /timeout = 500/)
  assert.doesNotMatch(ui.screen(), /timeout = 1200/)
  assert.match(ui.screen(), /2 ahead/)
  assert.notEqual(ui.background("timeout = 500"), ui.background("timeout = 2000"))
  await ui.press("?", /Review shortcuts/)
  await ui.press(esc, review)
  await ui.press(enter, /PATCH\s+Tab Files/)
  await ui.press("n", /Retry notes/)
  await ui.press("p", review)
  await ui.press(
    "f",
    (s) => s.includes("FILE") && s.includes("timeout = 2000") && !s.includes("timeout = 500"),
  )
  await ui.press("f", review)
  await ui.press("d", /Diff source/)
  await ui.press(
    "j" + enter,
    (s) => s.includes("Committed vs origin/master") && s.includes("2 files") && s.includes("timeout = 500"),
  )
  assert.doesNotMatch(ui.screen(), /timeout = 2000/)
  await ui.press(
    "dj" + enter,
    (s) => s.includes("Uncommitted vs HEAD") && s.includes("2 files") && s.includes("timeout = 2000"),
  )
  await ui.press("dj" + enter, (s) => s.includes("Staged vs HEAD") && s.includes("timeout = 1200"))
  await ui.press("dj" + enter, /Last turn needs a session/)
  await ui.press(altE, /TREE\s+Enter/)
  await ui.press(altR, review)
  await ui.press(altR, (s) => s.includes("Ask anything") && !s.includes("STARGATE"))
})
test("Review uses a fullscreen session panel and independent slash command", async (t) => {
  const box = await fixture(t)
  await feature(box.root)
  const ui = await terminal(t, box, 156, 32)
  await ui.press("/sgr", /Toggle Stargate Review/)
  await ui.press(enter, review)
  await ui.until(/Split \(auto\)/)
  await ui.press("v", /Unified/)
  await ui.press("\x03", review)
  await ui.press("B", /Base branch/)
  await ui.press("main", /▸ main/)
  await ui.press(enter, /All vs main/)
  await ui.press(esc, (s) => s.includes("Stargate sandbox") && !s.includes("STARGATE"))
  await ui.press(altR, /All vs main/)
  await ui.press(":q" + enter, /Stargate sandbox/)
  await ui.press("draft", /draft/)
  await ui.press(altR + "!", /draft!/)
})
test("Review from a subdirectory jumps between hunks and refreshes edits after a commit", async (t) => {
  const box = await fixture(t, { startHome: true })
  const g = (...args) => git(box.root, ...args)
  const path = join(box.root, "src", "multi.ts")
  const save = (last) =>
    writeFile(
      path,
      [
        "// first " + last,
        ...Array.from({ length: 78 }, (_, i) => "// context " + i),
        "// last " + last,
        "",
      ].join("\n"),
    )
  await g("init", "-q", "-b", "main")
  await save("base")
  await g("add", ".")
  await g("commit", "-qm", "base")
  await g("update-ref", "refs/remotes/origin/master", "HEAD")
  await save("committed")
  await g("commit", "-qam", "change both ends")
  const ui = await terminal(t, { ...box, root: join(box.root, "src") }, 108, 22)
  const top = (s) => s.includes("first committed") && s.includes("Hunk 1/2")
  await ui.press(altR, top)
  assert.match(ui.screen(), /first base/)
  await ui.press("]", (s) => s.includes("last committed") && s.includes("Hunk 2/2"))
  await ui.press("[", top)
  await save("edited")
  await ui.press("r", /first edited/)
  await ui.press("]", /last edited/)
  await ui.press(esc, /Ask anything/)
})
test("Review explains unavailable comparisons and chooses a base explicitly", async (t) => {
  const box = await fixture(t, { startHome: true })
  const ui = await terminal(t, box)
  await ui.press(altR, /No Git worktree/)
  await ui.press(esc, /Ask anything/)
  await feature(box.root)
  await git(box.root, "update-ref", "-d", "refs/remotes/origin/master")
  await ui.press(altR, /No default base found/)
  await ui.press("B", /Base branch/)
  await ui.press("main", /▸ main/)
  await ui.press(enter, (s) => s.includes("All vs main") && s.includes("timeout = 2000"))
  await ui.press(esc, /Ask anything/)
})

const ctrlEnter = "\x1b[13;5u",
  f2 = "\x1bOQ"
test("Review comments on both sides, advances viewed files and sends only saved notes once", async (t) => {
  const box = await fixture(t, { receiver: true })
  await feature(box.root)
  const ui = await terminal(t, box, 121, 28)
  await ui.press(altR, review)
  await ui.press(enter, /old 1/)
  await ui.press("c", /Save locally/)
  await ui.press("Keep this default?", /Keep this default\?/)
  await ui.press(ctrlEnter, /1 pending/)
  await ui.until(/DIFF config.ts\s+·\s+old 1/)
  await ui.press("j", /DIFF config.ts\s+·\s+old 2/)
  await ui.press("j", /DIFF config.ts\s+·\s+new 1/)
  await ui.press("Vj", /new 1 → new 2/)
  await ui.press("c", /new 1–2/)
  await ui.press("Check both values" + enter + "Add a test", /Add a test/)
  await ui.press(f2, /2 pending/)
  await ui.press("m", (s) => s.includes("1/3 viewed") && s.includes("Retry notes"))
  await ui.press("\t" + "c", /notes.md · file/)
  await ui.press("Unfinished idea" + esc, /1 drafts?/)
  await ui.press("m", (s) => s.includes("2/3 viewed") && s.includes("function retry"))
  await ui.press("m", /Review summary/)
  assert.match(ui.screen(), /3\/3 viewed/)
  await assert.rejects(box.read("outbox"), { code: "ENOENT" })
  await ui.press("P", /Outgoing review/)
  assert.doesNotMatch(ui.screen(), /Unfinished idea/)
  await ui.press(esc, /Review summary/)
  await ui.press(ctrlEnter + ctrlEnter, (s) => s.includes("Stargate sandbox") && !s.includes("STARGATE"))
  const sent = (await box.read("outbox")).trim().split("\n").map(JSON.parse)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].sessionID, sent[0].active)
  const [, , old, note] = sent[0].text.split("\n\n")
  assert.equal(JSON.parse(old).side, "old")
  assert.equal(JSON.parse(old).comment, "Keep this default?")
  assert.deepEqual(JSON.parse(note).excerpt, ["export const retries = 3", "export const timeout = 2000"])
  assert.equal(JSON.parse(note).comment, "Check both values\nAdd a test")
  await ui.press(altR, /No changes in Since last review/)
  await ui.press("d", /Diff source/)
  await ui.press("\x1b[A".repeat(5) + enter, /3\/3 viewed/)
  await ui.press("R", /Nothing to send/)
  assert.match(ui.screen(), /sent\s+All/)
})
test("Review from Home keeps drafts, rejects a stale comment and starts a session only on send", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  await feature(box.root)
  const ui = await terminal(t, box, 99, 25)
  await ui.press(altR, review)
  await ui.press("c", /Save locally/)
  await ui.press("Test draft" + esc, /1 draft/)
  await ui.press(esc, /Ask anything/)
  await ui.press(altR, /1 draft/)
  await ui.press(":review" + enter, /Review summary/)
  await ui.press("e", /Save locally/)
  await ui.press(f2, /1 pending/)
  await ui.press(esc, review)
  await writeFile(join(box.root, "config.ts"), "export const timeout = 4321\n")
  await ui.press("R", /Review summary/)
  await ui.press(":submit" + enter, /Needs recheck/)
  await assert.rejects(box.read("created"), { code: "ENOENT" })
  await ui.press("x", /Nothing to send/)
  await ui.press(esc, (s) => s.includes("STARGATE") && !s.includes("Review summary"))
  await ui.press("r", /timeout = 4321/)
  await ui.press("c", /Save locally/)
  await ui.press("Check latest" + f2, /1 pending/)
  await ui.press("R", /Send to new session/)
  await ui.press(
    ":submit" + enter,
    (s) => s.includes("Stargate sandbox from Home") && !s.includes("STARGATE"),
  )
  const sent = JSON.parse(await box.read("outbox"))
  assert.equal(sent.sessionID, JSON.parse(await box.read("created")).id)
  assert.doesNotMatch(sent.text, /Test draft/)
})

test("Review handles split selections, skips, unmarking and automatic re-review across commits", async (t) => {
  const box = await fixture(t, { receiver: true, startHome: true })
  await feature(box.root)
  const ui = await terminal(t, box, 162, 28)
  await ui.press(altR, review)
  await ui.until(/Split \(auto\)/)
  await ui.press(enter + "jVj", /old 2 → new 1/)
  await ui.press("c", /Select old or new lines separately/)
  await ui.press(esc, (s) => !s.includes("VISUAL") && s.includes("PATCH"))
  await ui.press("Vj", /new 1 → new 2/)
  ui.resize(100, 26)
  await ui.until((s) => s.includes("Unified") && s.includes("new 1 → new 2"))
  await ui.press("c", /new 1–2/)
  await ui.press("Check both" + f2, /1 pending/)
  await ui.press("m", /Retry notes/)
  await ui.press("p", (s) => s.includes("DIFF config.ts") && s.includes("1 - export const retries = 1"))
  await ui.press("m", /0\/3 viewed/)
  await ui.press("s", /Reason for skipping/)
  await ui.press("Generated" + f2, (s) => s.includes("1 skipped") && s.includes("Retry notes"))
  await ui.press("R", /Review summary/)
  await ui.press(":submit" + enter, /Stargate sandbox from Home/)
  await git(box.root, "add", ".")
  await git(box.root, "commit", "-qm", "same as reviewed")
  await ui.press(altR, /No changes in Since last review/)
  await ui.until(/3 unseen/)
  await writeFile(join(box.root, "retry.ts"), "export const retry = false\n")
  await git(box.root, "commit", "-qam", "agent follow-up")
  await ui.press("r", (s) => s.includes("1 file") && s.includes("retry = false"))
  await ui.press(esc, /Stargate sandbox from Home/)
})
