import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { setupPR } from "../../support/github.js"
import { fixture, terminal } from "../../support/terminal.js"
import { git } from "../../support/review.js"
const altG = "\x1bg",
  altR = "\x1br",
  esc = "\x1b",
  f2 = "\x1bOQ",
  publish = ":publish\r"
async function start(t, width = 104) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  const save = (name, value) => writeFile(join(box.home, name + ".json"), JSON.stringify(value))
  const open = async () => {
    const ui = await terminal(t, box, width, 26)
    await ui.press(altG, /Can we keep/)
    return ui
  }
  return {
    box,
    data,
    open,
    ui: await open(),
    save,
    none: () => assert.rejects(box.read("actions"), { code: "ENOENT" }),
    writes: async () =>
      (await box.read("actions"))
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s)),
  }
}
test("reply draft persists, targets the thread root and only explicit confirmation can resolve and reopen", async (t) => {
  const { ui, open, none, writes } = await start(t)
  await ui.press("ta", /GitHub conversation/)
  await ui.press("?", /Only a confirmed preview/)
  await ui.press(esc, /r Reply/)
  await ui.press("r", /Reply draft/)
  await ui.press("I agree.\rLet's cap it." + esc, /Saved reply/)
  await none()
  await ui.stop()
  const next = await open()
  await next.press("ta", /Saved reply/)
  await next.press("p", /Reply as @reviewer/)
  await next.press("\r" + esc, /p Preview/)
  await none()
  await next.press("p", /Visible on GitHub/)
  await next.press(publish, /GitHub updated/)
  await next.until(/I agree/)
  assert.deepEqual(await writes(), [
    { path: "pulls/42/comments/1/replies", body: { body: "I agree.\nLet's cap it." } },
  ])
  await next.press("tjaz", /Resolve as @reviewer/)
  await next.press(publish, (s) => s.includes("· Resolved") && !s.includes("1 open thread"))
  await next.press("taz", /Reopen as @reviewer/)
  await next.press(publish, /1 open thread/)
  const list = await writes()
  assert.equal(list.length, 3)
  assert.match(list[1].body.query, /\{resolveReviewThread/)
  assert.match(list[2].body.query, /unresolveReviewThread/)
  assert.deepEqual(list[1].body.variables, { id: "thread1" })
})
test("reactions and PR-level mentions go to the selected comment only", async (t) => {
  const { ui, writes, none } = await start(t, 78)
  await ui.press("ta+", /heart/)
  await ui.press("2", /Add reaction  heart/)
  await none()
  await ui.press(publish, /GitHub updated/)
  await ui.press("tjj", /load test/)
  await ui.press("ar", /Reply draft/)
  await ui.press("Thanks!" + f2, /@jo Thanks!/)
  await ui.press(publish, /GitHub updated/)
  assert.deepEqual(await writes(), [
    { path: "pulls/comments/1/reactions", body: { content: "heart" } },
    { path: "issues/42/comments", body: { body: "@jo Thanks!" } },
  ])
})
test("Space selects feedback privately, waits for idle and checks the actual fix on the PR before replying", async (t) => {
  const { box, data, ui, save, none, writes } = await start(t)
  await ui.press("ggj\r", /a Actions/)
  await ui.press(" ", /✓ Agent/)
  await ui.press(" ", (s) => !s.includes("✓ Agent"))
  await ui.press(" ", /✓ Agent/)
  await ui.press("jj ", /2 pending/)
  await ui.press("R", /Review summary/)
  await save("reply", { running: true })
  await ui.press(":submit\r", /Stargate sandbox from Home/)
  const { text } = JSON.parse(await box.read("outbox"))
  assert.match(text, /total retry time/)
  assert.match(text, /load test is ready/)
  assert.match(text, /REPLY #N/)
  assert.doesNotMatch(text, /Looks good to me/)
  await ui.press(altR, /Agent working/)
  await writeFile(join(box.root, "config.ts"), "export const retries = 3\nexport const timeout = 620\n")
  await git(box.root, "commit", "-qam", "Cap timeout")
  const sha = await git(box.root, "rev-parse", "HEAD")
  await save("reply", {
    text:
      "#1 addressed - Private audit.\n#2 open - Pending.\nREPLY #1 | " +
      sha +
      " | Capped retries at 620 ms.\nTEST PASS | npm test | 6 passed",
  })
  await ui.press("r", /timeout = 620/)
  await ui.press(altG, /◆ Reply/)
  data["pulls/42/commits"] = [{ sha: data["pulls/42"].head.sha }]
  await save("github", data)
  await ui.press("\rgga", /Agent proposal/)
  await ui.press("p", /Commit not on this PR/)
  await none()
  await ui.press(esc, (s) => !s.includes("GitHub conversation"))
  await ui.press(esc, /Enter Browse/)
  await ui.press("n", /timeout = 750/)
  data["pulls/42/commits"].push({ sha })
  data["pulls/42"].head.sha = sha
  data["pulls/42/files"][0].patch = data["pulls/42/files"][0].patch.replace("750", "620")
  await save("github", data)
  await ui.press("r", /timeout = 620/)
  await ui.until(/Can we keep/)
  await ui.press("tap", /Reply as @reviewer/)
  assert.doesNotMatch(ui.screen(), /Private audit/)
  await none()
  await ui.press(publish, /GitHub updated/)
  assert.deepEqual(await writes(), [
    {
      path: "pulls/42/comments/1/replies",
      body: { body: "Capped retries at 620 ms.\n\nFixed in " + sha + "." },
    },
  ])
})

test("an uncertain reply stays locked across restart and recovery never resubmits", async (t) => {
  const { ui, open, data, save, writes } = await start(t, 80)
  await ui.press("tar", /Reply draft/)
  await ui.press("Please check." + f2, /Visible on GitHub/)
  data.lost = true
  await save("github", data)
  await ui.press(publish, /Delivery unknown/)
  await ui.stop()
  const second = await open()
  await second.press("ta", /Check delivery on GitHub/)
  await second.press("pr" + publish, /Unknown command/)
  assert.equal((await writes()).length, 1)
  await second.press(":unsent\r", (s) => !s.includes("GitHub conversation"))
  await second.press("ta", /Saved reply/)
  await second.press("x", /Discard this reply/)
  await second.press("y", /r Reply/)
  assert.equal((await writes()).length, 1)
})
