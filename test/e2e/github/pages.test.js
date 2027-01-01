import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { setupPR } from "../../support/github.js"

const altG = "\x1bg",
  altR = "\x1br",
  esc = "\x1b"
async function start(t, hold, width = 105) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  const pr = data["pulls/42"]
  pr.body = "# Retry budget\n\nKeep **requests** bounded.\n\n- Add backoff\n- Check totals"
  pr.commits = 2
  data.hold = hold
  const first = "e".repeat(40)
  data["pulls/42/commits"] = [
    { sha: first, commit: { message: "Introduce the budget", author: { name: "A Developer" } } },
    { sha: pr.head.sha, author: { login: "sam" }, commit: { message: "Refine the retry budget" } },
  ]
  data["commits/" + first] = {
    sha: first,
    files: data["pulls/42/files"].map((f) => ({ ...f, patch: f.patch.replace("750", "600") })),
  }
  data["pulls/42/comments"][0].created_at = "2026-05-01T13:04:12Z"
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  const ui = await terminal(t, box, width, 27)
  await ui.press(altG, /PULL REQUEST/)
  return { ui, box, data, release: () => writeFile(join(box.home, "release"), "") }
}
test("anonymous Alt+G reopens without traffic, refreshes live and keeps a useful PR during throttling", async (t) => {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  delete box.env.GH_TOKEN
  await writeFile(join(box.home, "bin", "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  const pr = data["pulls/42"]
  Object.assign(pr, { commits: 1, comments: 0, review_comments: 0 })
  data["pulls/42/commits"] = [{ sha: pr.head.sha, commit: { message: "Adjust retries" } }]
  const save = () => writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await save()
  const ui = await terminal(t, box, 112, 27)
  await ui.press(altG, /Checks failed/)
  await ui.press("ggjj", /Adjust retries/)
  await ui.press(altG, /Ask anything/)
  const first = await box.read("github-calls")
  assert.equal(first.trim().split("\n").length, 8)
  await ui.press(altG, /Cached .*r Refresh/)
  await ui.until(/Adjust retries/)
  assert.equal(await box.read("github-calls"), first)
  data["pulls/42/reviews"][0].state = "CHANGES_REQUESTED"
  await save()
  await ui.press("r", /Changes requested/)
  await ui.until(/Adjust retries/)
  assert.equal((await box.read("github-calls")).trim().split("\n").length, 14)
  data.limit = "pulls"
  await save()
  await ui.press("r", /Cached · r after \d\d:\d\d:\d\d/)
  await ui.press("n", /timeout = 750/)
  await ui.press("r", /Cached · r after/)
  await ui.press(altG, /Ask anything/)
  await ui.press(altG, /Cached · r after/)
  assert.equal((await box.read("github-calls")).trim().split("\n").length, 15)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("signed-in Alt+G reuses a complete view and commit list, and checks mutable state on r", async (t) => {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  const pr = data["pulls/42"]
  Object.assign(pr, { commits: 1, comments: 0, review_comments: 0 })
  data["pulls/42/commits"] = [{ sha: pr.head.sha, commit: { message: "Adjust retries" } }]
  const save = () => writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await save()
  const ui = await terminal(t, box, 112, 27)
  await ui.press(altG, /Checks failed/)
  await ui.press("ggjj", /Adjust retries/)
  await ui.until(/1 approval/)
  await ui.press(altG, /Ask anything/)
  const first = await box.read("github-calls")
  await ui.press(altG, /Cached .*r Refresh/)
  await ui.until(/Adjust retries/)
  assert.equal(await box.read("github-calls"), first)
  data["pulls/42/reviews"][0].state = "CHANGES_REQUESTED"
  await save()
  await ui.press("r", /Changes requested/)
  await ui.until(/Adjust retries/)
  const more = (await box.read("github-calls")).slice(first.length)
  assert.match(more, /GET pulls\/42\/reviews/)
  assert.doesNotMatch(more, /GET pulls\/42\/(commits|files)/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("PR reader escapes to the same file and Tab reaches a private prompt without publishing", async (t) => {
  const { ui, box } = await start(t)
  await ui.until(/Retry budget/)
  await ui.press("\t", /Esc Tree\s+Tab Ask/)
  await ui.press("\t", /PROMPT\s+Enter Start new session/)
  await ui.press("\x1b[Z", /Esc Tree\s+Tab Ask/)
  await ui.press(esc, /Enter Read/)
  await ui.press("n", /timeout = 750/)
  await ui.press("\rj", /new 1/)
  await ui.press(esc, /▸ CHANGES/)
  assert.match(ui.screen(), /▎.*config\.ts/)
  await ui.press("\t", /new 1/)
  await ui.press("\t", /PROMPT/)
  const text = "Can you explain this? c C S R :q"
  await ui.press(text, (s) => s.includes(text))
  await ui.press("\x07", /Send only your message/)
  await ui.press(esc, (s) => s.includes("PROMPT") && !s.includes("Send only your message"))
  await ui.press(esc, (s) => s.includes("▸ CHANGES") && s.includes(text))
  await assert.rejects(box.read("created"), { code: "ENOENT" })
  await assert.rejects(box.read("outbox"), { code: "ENOENT" })
  await ui.press("\x1b[Z", /PROMPT/)
  await ui.press("\r", /Delivery unconfirmed/)
  await ui.press("\r", /Stargate sandbox from Home/)
  const sent = (await box.read("outbox"))
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s))
  const created = JSON.parse(await box.read("created"))
  assert.deepEqual(
    sent.map((s) => [s.text, s.sessionID]),
    [
      [text, created.id],
      [text, created.id],
    ],
  )
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("Description.md renders before comments, selects original Markdown and restores the last PR file", async (t) => {
  const { ui, box, release } = await start(t, "pulls/42/comments")
  await ui.until(/Retry budget/)
  assert.doesNotMatch(ui.screen(), /\*\*requests\*\*/)
  assert.match(ui.screen(), /Commits\s+2/)
  await ui.press("m", /\*\*requests\*\*/)
  await ui.press("Vjjy", /Copied to clipboard/)
  assert.equal(await box.read("clipboard"), "# Retry budget\n\nKeep **requests** bounded.\n")
  await ui.press("m", (s) => s.includes("Markdown") && !s.includes("**requests**"))
  await ui.press(esc, /Enter (?:Read|Browse)/)
  await ui.press("n", /timeout = 750/)
  assert.match(await box.read("github-calls"), /GET pulls\/42\/commits/)
  await release()
  await ui.until(/Can we keep the total/)
  assert.match(ui.screen(), /config.ts.*●1/)
  assert.ok(ui.screen().indexOf("timeout = 750") < ui.screen().indexOf("Can we keep"))
  assert.ok(ui.screen().indexOf("Can we keep") < ui.screen().indexOf("backoff = true"))
  await ui.press("j", /return code >= 500/)
  await ui.press(altG, /Ask anything/)
  await ui.press(altG, /return code >= 500/)
  await ui.press(altR, /timeout = 2000/)
  assert.doesNotMatch(ui.screen(), /PULL REQUEST|Description.md/)
})
test("Discussion opens the right line and keeps inline display rows out of anchors", async (t) => {
  const { ui } = await start(t)
  await ui.press("j", /2026-05-01 13:04 UTC/)
  assert.match(ui.screen(), /Discussion\s+3/)
  await ui.press("\r\r", /new 2/)
  await ui.until(/backoff = true/)
  await ui.press("j", /new 3/)
  await ui.press("c", /GitHub draft/)
  assert.match(ui.screen(), /new 3/)
})
test("Commit list preloads without blocking and individual commit diffs stay lazy and read only", async (t) => {
  const { ui, box, release } = await start(t, "pulls/42/commits")
  await ui.until(/Retry budget/)
  assert.match(await box.read("github-calls"), /GET pulls\/42\/commits/)
  assert.doesNotMatch(await box.read("github-calls"), /GET commits\/[a-f0-9]+(?:\n|$)/)
  await ui.press("jj", /Loading commits/)
  await ui.press("n", /timeout = 750/)
  await release()
  await ui.press("k", /Refine the retry budget/)
  await ui.press("\rj\r", /timeout = 600/)
  assert.match(ui.screen(), /eeeeeeee.*1\/2/)
  await ui.press("\t", /PROMPT/)
  await ui.press("\x1b[Z", /Esc Commits/)
  await ui.press("n", /return code >= 500/)
  await ui.press("p", /timeout = 600/)
  await ui.press("c", /Choose a changed file/)
  await ui.press(esc, /Introduce the budget/)
  await ui.press(esc, /Enter (?:Read|Browse)/)
  await ui.press("n", /timeout = 750/)
  assert.equal((await box.read("github-calls")).match(/GET pulls\/42\/commits/g).length, 1)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("a narrow terminal can read a description, discuss and return to the tree", async (t) => {
  const { ui } = await start(t, undefined, 60)
  await ui.press("\r", /Retry budget/)
  await ui.press("\t", /PROMPT/)
  await ui.press("\t", (s) => s.includes("PULL REQUEST") && !s.includes("PROMPT"))
  await ui.press("j\r", /Can we keep/)
  await ui.press("\t", (s) => s.includes("PROMPT") && s.includes("Can we keep"))
  await ui.press("\x1b[Z", (s) => s.includes("Can we keep") && !s.includes("PROMPT"))
  await ui.press(esc, /PULL REQUEST/)
  await ui.press("n\r", /timeout = 750/)
})

test("split review shows personal and published comments separately and keeps the selected side", async (t) => {
  const { ui, box } = await start(t, undefined, 158)
  await ui.press("n", /timeout = 750/)
  await ui.until(/Can we keep the total/)
  await ui.press("\r", /old 1\b/)
  await ui.press("C", /Save locally/)
  await ui.press("Keep the old default.\x13", /You · Private note · old 1/)
  await ui.press("jVjc", /GitHub draft/)
  await ui.press("Document the new defaults.\x13", /You · GitHub draft · new 1–2/)
  await ui.until((s) => s.includes("Split") && s.includes("Can we keep the total"))
  assert.match(
    ui.screen(),
    /retries = 1[^]*Keep the old default\.[^]*timeout = 750[^]*Document the new defaults\.[^]*Can we keep the total/,
  )
  await ui.press("j", /new 3\b/)
  await ui.press("v", /Unified/)
  assert.match(ui.screen(), /You · Private note · old 1[^]*You · GitHub draft · new 1–2/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})

test("PR source position and split patch selection survive reopening and a real Description.md is distinct", async (t) => {
  const { ui, box, data } = await start(t, undefined, 158)
  await ui.press("\rmjj", /Source · 3\/6/)
  await ui.press(altG, /Ask anything/)
  await ui.press(altG, /Source · 3\/6/)
  await ui.press("n", /timeout = 750/)
  await ui.until(/Split/)
  await ui.press("\rjj", /new 2/)
  await ui.press(altG, /Ask anything/)
  await ui.press(altG, /timeout = 750/)
  await ui.press("\r", /new 2/)
  // A Git rename changes the head. The previous patch is immutable.
  data["pulls/42"].head.sha = "d".repeat(40)
  data["pulls/42/files"][1].filename = "Description.md"
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await ui.press(esc, /▸ CHANGES/)
  await ui.press("r", (s) => s.split("Description.md").length > 2)
  await ui.press("j", /return code >= 500/)
  await ui.press("gg", /Retry budget/)
})

test("PR Markdown previews show additions and removals, then source for accurate comments", async (t) => {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  data["pulls/42/files"][0] = {
    filename: "github.md",
    status: "modified",
    additions: 3,
    deletions: 2,
    patch:
      "@@ -1,3 +1,4 @@\n # My heading\n-**Old option**\n+**New option**\n+- [x] Verified\n \n@@ -20 +21 @@\n-Old line\n+**Last change**",
  }
  data["pulls/42/comments"][0].path = "github.md"
  data["pulls/42/reviews"] = []
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  const ui = await terminal(t, box, 126, 34)
  await ui.press(
    altG,
    (s) =>
      s.includes("Rendered Markdown") &&
      s.includes("New option") &&
      s.includes("Old option") &&
      s.includes("☑"),
  )
  await ui.until(/Can we keep the total/)
  await ui.press("n", /return code >= 500/)
  const hover = () =>
    "\x1b[<35;7;" +
    (ui
      .screen()
      .split("\n")
      .findIndex((row) => row.includes("github.md")) +
      1) +
    "M"
  await ui.press(hover(), /Rendered Markdown/)
  assert.doesNotMatch(ui.screen(), /# My heading|\*\*Old option|0 approved|S GitHub review|\bF[124678]\b/)
  await ui.press("\r", /MARKDOWN\s+j\/k Scroll/)
  assert.doesNotMatch(ui.screen(), /\*\*New option\*\*/)
  await ui.press("M", /\*\*New option\*\*/)
  await ui.press("M", (s) => s.includes("Rendered Markdown") && !s.includes("**New option**"))
  await ui.press("V", (s) => s.includes("VISUAL") && s.includes("# My heading"))
  await ui.press(esc, (s) => !s.includes("VISUAL"))
  await ui.press("ggj", /old 2/)
  await ui.press("C", /Save locally/)
  await ui.press("Clarify the previous option.\x13", /1 pending/)
  await ui.until(/You · Private note · old 2/)
  await ui.press("M", /Rendered Markdown/)
  assert.match(
    ui.screen(),
    /Old option[^]*You · Private note · old 2[^]*Clarify the previous option\.[^]*New option/,
  )
  await ui.press("M", /\*\*New option\*\*/)
  await ui.press("R", /Review summary/)
  await ui.press("P", /Old option/)
  assert.match(ui.screen(), /old 2/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
