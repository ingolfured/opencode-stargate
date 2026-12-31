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
test("Description.md renders before comments, selects original Markdown and restores the last PR file", async (t) => {
  const { ui, box, release } = await start(t, "pulls/42/comments")
  await ui.until(/Retry budget/)
  assert.doesNotMatch(ui.screen(), /\*\*requests\*\*/)
  assert.match(ui.screen(), /Commits\s+2/)
  await ui.press("m", /\*\*requests\*\*/)
  await ui.press("Vjjy", /Copied to clipboard/)
  assert.equal(await box.read("clipboard"), "# Retry budget\n\nKeep **requests** bounded.\n")
  await ui.press("m", (s) => s.includes("Markdown") && !s.includes("**requests**"))
  await ui.press("\tn", /timeout = 750/)
  assert.doesNotMatch(await box.read("github-calls"), /GET pulls\/42\/commits/)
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
test("Commits is lazy, cancellable and individual commit diffs are read only", async (t) => {
  const { ui, box, release } = await start(t, "pulls/42/commits")
  await ui.press("jj", /Loading commits/)
  await ui.press("n", /timeout = 750/)
  await release()
  await ui.press("k", /Refine the retry budget/)
  await ui.press("\rj\r", /timeout = 600/)
  assert.match(ui.screen(), /eeeeeeee.*1\/2/)
  await ui.press("n", /return code >= 500/)
  await ui.press("p", /timeout = 600/)
  await ui.press("c", /Choose a changed file/)
  await ui.press(esc, /Introduce the budget/)
  await ui.press("\tn", /timeout = 750/)
  assert.equal((await box.read("github-calls")).match(/GET pulls\/42\/commits/g).length, 1)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("a narrow terminal can read a description, discuss and return to the tree", async (t) => {
  const { ui } = await start(t, undefined, 60)
  await ui.press("\r", /Retry budget/)
  await ui.press("\t", /PULL REQUEST/)
  await ui.press("j\r", /Can we keep/)
  await ui.press(esc, /PULL REQUEST/)
  await ui.press("n\r", /timeout = 750/)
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
  data["pulls/42/files"][1].filename = "Description.md"
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await ui.press("\tr", (s) => s.split("Description.md").length > 2)
  await ui.press("j", /return code >= 500/)
  await ui.press("gg", /Retry budget/)
})
