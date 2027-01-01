import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { setupPR } from "../../support/github.js"

const review = "\x1br"
async function start(t, edit) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  data["pulls/42"].body = "A published retry budget"
  edit(data)
  const save = () => writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await save()
  const ui = await terminal(t, box, 134, 32)
  return { box, ui, data, save }
}

test("Alt+R stays on the local line while PR pages arrive, S reviews only published changes", async (t) => {
  const { box, ui } = await start(t, (d) => {
    d.hold = "pulls"
    d["pulls/42"].head.sha = "a".repeat(40)
    d["pulls/42/files"][1].sha = "f".repeat(40)
    d["commits/" + d["pulls/42"].head.sha + "/check-runs"] = {
      check_runs: [{ status: "completed", conclusion: "failure" }],
      total_count: 1,
    }
    d["commits/" + d["pulls/42"].head.sha + "/status"] = { total_count: 0, state: "pending" }
  })
  await ui.press(review, /timeout = 2000/)
  await ui.press("\rG", /new 2/)
  await ui.press("\x1bgV", /VISUAL/)
  for (let n = 0; n < 60; n++) {
    if ((await box.read("github-calls").catch(() => "")).includes("GET pulls\n")) break
    await delay(20)
  }
  assert.equal(await box.read("github-calls"), "GET pulls\n")
  await writeFile(join(box.home, "release"), "")
  await ui.until(/Checks failed/)
  assert.match(ui.screen(), /PULL REQUEST #42/)
  assert.match(ui.screen(), /config.ts.*\+local/)
  assert.match(ui.screen(), /notes.md.*local/)
  assert.match(ui.screen(), /retry.ts.*differs/)
  assert.match(ui.screen(), /VISUAL/)
  assert.match(ui.screen(), /timeout = 2000/)
  assert.match(ui.screen(), /new 2/)
  await ui.press("c", /Save locally/)
  await ui.press("Local thoughts only\x13", /1 pending/)
  await ui.press("S", /GitHub review/)
  assert.doesNotMatch(ui.screen(), /Local thoughts only|timeout = 2000/)
  await ui.press("\x1b", /timeout = 750/)
  await ui.press("da", /timeout = 2000/)
  await ui.until(/1 pending/)
  await ui.until(/PULL REQUEST #42/)
  await ui.press("gg", /A published retry budget/)
  await ui.press("\r", /PR #42\s+Retry transient/)
  await ui.press(review, /Ask anything/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("a finished local summary offers Shift+S as soon as its PR arrives without posting", async (t) => {
  const { box, ui } = await start(t, (d) => (d.hold = "pulls"))
  await ui.press(review, /timeout = 2000/)
  await ui.press("m", (s) => s.includes("1/3 viewed") && s.includes("Retry notes"))
  await ui.press("m", (s) => s.includes("2/3 viewed") && s.includes("function retry"))
  await ui.press("m", /Review summary/)
  assert.match(ui.screen(), /3\/3 viewed/)
  assert.doesNotMatch(ui.screen(), /Shift\+S/)
  await writeFile(join(box.home, "release"), "")
  await ui.until(/Shift\+S.*Submit review to GitHub.*#42/)
  assert.doesNotMatch(ui.screen(), /Nothing to send|Enter Visit|Target    New session/)
  await ui.press("S", /b Add a summary/)
  await ui.press("c", /Comment on this PR/)
  await ui.press("Looks good\x13", /Comment as @reviewer/)
  await ui.press("\x1b", /b Summary/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
  await assert.rejects(box.read("outbox"), { code: "ENOENT" })
})
test("opening the PR reuses the loaded patch and keeps pending discussion alive", async (t) => {
  const { box, ui } = await start(t, (d) => (d.hold = "pulls/42/comments"))
  await ui.press(review, /timeout = 2000/)
  await ui.until(/PULL REQUEST #42/)
  await ui.press("dp", /PR #42\s+Retry transient/)
  await ui.until(/A published retry budget/)
  await writeFile(join(box.home, "release"), "")
  await ui.until(/1 open thread/)
  assert.equal((await box.read("github-calls")).split("GET pulls/42/files\n").length - 1, 1)
  await ui.press("t", /Can we keep/)
})
test("an unmatched branch stays local, reuses the miss and manual refresh finds a new PR", async (t) => {
  const { box, ui, data, save } = await start(t, (d) => (d.pulls = []))
  await ui.press(review, /timeout = 2000/)
  await delay(450)
  assert.equal(await box.read("github-calls"), "GET pulls\n")
  assert.doesNotMatch(ui.screen(), /PULL REQUEST|PR picker · title|No open PR/)
  await ui.press(review, /Ask anything/)
  await ui.press(review, /timeout = 2000/)
  await delay(400)
  assert.equal(await box.read("github-calls"), "GET pulls\n")
  data.pulls = [data["pulls/42"]]
  await save()
  // Manual refresh reloads the local patch and PR context independently.
  await ui.press("r", (s) => s.includes("PULL REQUEST #42") && s.includes("timeout = 2000"))
})
test("slash sgg opens the picker directly and Alt+R closes a picked PR", async (t) => {
  const { box, ui } = await start(t, () => {})
  await ui.press("/sgg", /Browse pull requests in Stargate Review/)
  await ui.press("\r", /▸ #42/)
  assert.equal(await box.read("github-calls"), "GET search/issues\n")
  await ui.press("maya\r", /timeout = 1500/)
  await ui.press(review, /Ask anything/)
})
