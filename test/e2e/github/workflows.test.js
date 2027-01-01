import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { setupPR, openPR } from "../../support/github.js"
import { git } from "../../support/review.js"

const actionsKey = "\x0b",
  esc = "\x1b",
  enter = "\r"
async function project(t, local = false) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  const pr = data["pulls/42"]
  data["commits/" + pr.head.sha + "/check-runs"].check_runs = [
    {
      name: "Unit tests",
      head_sha: pr.head.sha,
      id: 114,
      conclusion: "failure",
      status: "completed",
      output: { summary: "Expected fewer retries" },
    },
  ]
  data["check-runs/114/annotations"] = [
    { path: "config.ts", start_line: 2, message: "too high", annotation_level: "failure" },
  ]
  data["issues/9"] = { title: "Retry timeout", body: "Problem details", user: { login: "jorge" } }
  data["issues/9/comments"] = [{ body: "I agree", user: { login: "reviewer" } }]
  if (local) {
    data.pulls = []
    data["branches/feature%2Fretry"] = { commit: { sha: pr.head.sha } }
    data["branches/master"] = { commit: { sha: await git(box.root, "rev-parse", "origin/master") } }
  }
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  const ui = await terminal(t, box, 122, 32)
  return { ui, box, data }
}
test("review actions inspect the pinned check, worktree, status and conversations without publishing", async (t) => {
  const { ui, box } = await project(t)
  await openPR(ui, /PULL REQUEST/)
  await ui.until(/timeout = 750/)
  await ui.until(/keep the total retry/)
  const rows = ui.screen().split("\n")
  const y = rows.findIndex((l) => l.includes("timeout = 750"))
  const point = "16;" + (rows[y].indexOf("timeout = 750") + 3) + ";" + (y + 1)
  await ui.press("\x1b[<" + point + "M\x1b[<" + point + "m", /Definition · timeout/)
  await ui.press(esc, (s) => !s.includes("Definition · timeout"))
  await ui.press("v", /Split/)
  await ui.until(/retries = 1/)
  const split = ui.screen().split("\n")
  const oldY = split.findIndex((l) => l.includes("retries = 1"))
  const oldPoint = "16;" + (split[oldY].indexOf("retries = 1") + 3) + ";" + (oldY + 1)
  await ui.press("\x1b[<" + oldPoint + "M\x1b[<" + oldPoint + "m", /Definition · retries/)
  await ui.press(esc, (s) => !s.includes("Definition · retries"))
  await ui.press(actionsKey, /Since last visit/)
  await ui.press(enter, /First visit/)
  await ui.press(esc, (s) => !s.includes("First visit"))
  await ui.press(actionsKey + "j\r", /Unit tests/)
  await ui.press(enter, /Expected fewer retries/)
  await ui.press(enter, /Copy permanent link/)
  assert.match(ui.screen(), /timeout = 500/)
  assert.doesNotMatch(ui.screen(), /timeout = 2000/)
  await ui.press(esc, (s) => !s.includes("Copy permanent link"))
  await ui.press(actionsKey + "jj\r", /GitHub threads open/)
  await ui.press(esc, (s) => !s.includes("GitHub threads open"))
  await ui.press(actionsKey + "jjj\r", /Start session here/)
  await ui.press(esc, (s) => !s.includes("Start session here"))
  await ui.press("\x0f", /Read file at PR head/)
  await ui.press(esc, (s) => !s.includes("Read file at PR head"))
  await ui.press("gg", /Discussion/)
  await assert.rejects(box.read("actions"), { code: "ENOENT" })
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("a PR can be composed, rendered and checked with an explicit preview and no automatic publication", async (t) => {
  const { ui, box } = await project(t, true)
  await ui.press("\x1br", /timeout = 2000/)
  await ui.press(":pr\r", /Edit PR draft/)
  await ui.press(enter, /Edit Markdown/)
  await ui.press(enter, /Ctrl\+S Save/)
  await ui.press("\x15New test draft\x1bOQ", /New test draft/)
  await ui.until(/Edit Markdown/)
  await ui.press("jjjjj\r", /Back to draft/)
  await ui.press(enter, /Preview GitHub submission/)
  await ui.press("jjjjjjjj\r", /Public GitHub preview/)
  assert.match(ui.screen(), /New test draft/)
  await ui.press(esc, (s) => !s.includes("Public GitHub preview"))
  await ui.press(actionsKey + "jj\r", /Issue number/)
  await ui.press("9\x1bOQ", /Problem details/)
  await ui.press("j\r", /Include in question/)
  await ui.press(enter, /issue \+ 1 comments/)
  await assert.rejects(box.read("actions"), { code: "ENOENT" })
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})

test("a failed existing PR lookup cannot offer a new PR draft", async (t) => {
  const { ui, box, data } = await project(t, true)
  data.limit = "pulls"
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await ui.press("\x1br", /timeout = 2000/)
  await ui.press(":pr\r", (s) => s.includes("GitHub rate limit") || s.includes("Edit PR draft"))
  assert.match(ui.screen(), /GitHub rate limit/)
  assert.doesNotMatch(ui.screen(), /Edit PR draft/)
  await assert.rejects(box.read("actions"), { code: "ENOENT" })
})
