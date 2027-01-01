import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { setupPR } from "../../support/github.js"

const altG = "\x1bg",
  esc = "\x1b",
  f2 = "\x1bOQ"
async function open(t) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  const start = async () => {
    const ui = await terminal(t, box, 110, 26)
    await ui.press(altG, /timeout = 750/)
    return ui
  }
  return {
    box,
    data,
    start,
    ui: await start(),
    update: () => writeFile(join(box.home, "github.json"), JSON.stringify(data)),
  }
}
const none = (box) => assert.rejects(box.read("published"), { code: "ENOENT" })
const submissions = async (box) =>
  (await box.read("published"))
    .trim()
    .split("\n")
    .map((x) => JSON.parse(x))

test("a multiline GitHub review survives restart, stays separate from private feedback and posts once", async (t) => {
  const { box, data, start, ui } = await open(t)
  await ui.press("C", /Private note/)
  await ui.press("private remindeX\x7fr" + f2, /1 pending/)
  await ui.press("\rjVjc", /GitHub draft/)
  await ui.press("Keep the total below two seconds?" + f2, /1 draft/)
  await ui.until(/You · GitHub draft · new 1–2/)
  assert.match(
    ui.screen(),
    /timeout = 750[^]*Keep the total below two seconds\?[^]*Can we keep the total[^]*backoff = true/,
  )
  await ui.press("R", /Review summary/)
  assert.match(ui.screen(), /private reminder/)
  assert.doesNotMatch(ui.screen(), /Keep the total below/)
  await ui.press(esc, (s) => !s.includes("Review summary"))
  await ui.press("S", /1 GitHub draft/)
  await ui.press("b", /Review summary · Markdown/)
  await ui.press("Reduce the timeout." + f2, /b Summary\s+Reduce/)
  await none(box)
  await ui.stop()
  const second = await start()
  await second.until(/You · GitHub draft · new 1–2/)
  await second.press("S", /1 GitHub draft/)
  assert.doesNotMatch(second.screen(), /1 pending.*CI/)
  await second.press("?", /GitHub review shortcuts/)
  await second.press(esc, (s) => !s.includes("GitHub review shortcuts"))
  await second.press("r", /Request changes as @reviewer/)
  assert.match(second.screen(), /config.ts · new 1–2/)
  assert.doesNotMatch(second.screen(), /private reminder/)
  await second.press("\r" + f2 + esc, /1 GitHub draft/)
  await none(box)
  await second.press("P", /Publish preview/)
  await second.press(":publish\r", /Review published/)
  assert.deepEqual(await submissions(box), [
    {
      path: "pulls/42/reviews",
      body: {
        event: "REQUEST_CHANGES",
        commit_id: data.pulls[0].head.sha,
        body: "Reduce the timeout.",
        comments: [
          {
            path: "config.ts",
            body: "Keep the total below two seconds?",
            side: "RIGHT",
            line: 2,
            start_line: 1,
            start_side: "RIGHT",
          },
        ],
      },
    },
  ])
  await second.press("\r", (s) => !s.includes("Review published") && s.includes("PR #42"))
  await second.press("S", /Last posted/)
  await second.press(esc, (s) => !s.includes("Last posted") && s.includes("t Discussion"))
  await second.press("R", /private reminder/)
  await assert.rejects(box.read("outbox"), { code: "ENOENT" })
})
test("approval is deliberate and checks author and account again at submit", async (t) => {
  const { box, data, ui, update } = await open(t)
  data.user.login = "sam"
  await update()
  await ui.press("Sa", /own PR choose Comment/)
  data.user.login = "reviewer"
  await update()
  await ui.press("P", /Approve as @reviewer/)
  data.user.login = "elsewhere"
  await update()
  await ui.press(":publish\r", /account changed/)
  await none(box)
  await ui.press("P", /Approve as @elsewhere/)
  const ctrlEnter = "\x1b[13;5u"
  await ui.press(ctrlEnter + ctrlEnter, /Review published/)
  assert.deepEqual(
    (await submissions(box)).map((r) => r.body),
    [{ event: "APPROVE", commit_id: data.pulls[0].head.sha, comments: [] }],
  )
})
test("file drafts can be edited, removed and recovered safely when a response is lost", async (t) => {
  const { box, data, ui, update, start } = await open(t)
  await ui.press("c", /file summary/)
  await ui.press("First note" + f2, /1 draft/)
  await ui.press("S", /First note/)
  await ui.press("x", /Remove draft/)
  await ui.press("y", (s) => s.includes("b Add a summary") && !s.includes("First note"))
  await ui.press(esc, (s) => !s.includes("b Add a summary") && s.includes("t Discussion"))
  await ui.press("c", /file summary/)
  await ui.press("Retry budget" + f2, /1 draft/)
  await ui.press("S", /Retry budget/)
  await ui.press("e", /Ctrl\+S .*Save draft/)
  await ui.press("?" + f2, /Retry budget\?/)
  await ui.press("P", /Comment as @reviewer/)
  assert.match(ui.screen(), /config.ts/)
  data.reject = 422
  await update()
  await ui.press(":publish\r", /Review rejected/)
  await ui.press("P", /Comment as @reviewer/)
  data.lost = true
  await update()
  await ui.press(":publish\r", /Delivery unknown/)
  await ui.stop()
  const second = await start()
  await second.press("S", /Delivery unknown/)
  await second.press("P:unsent\r", /b Add a summary/)
  assert.equal((await submissions(box)).length, 2)
  await second.press("P", /Comment as @reviewer/)
  assert.match(second.screen(), /Retry budget\?/)
})

test("a new push blocks submission until the user rechecks unchanged lines and previews again", async (t) => {
  const { box, data, ui, update } = await open(t)
  await ui.press(altG, /Ask anything/)
  await ui.press(altG, /timeout = 750/)
  await ui.press("\rc", /old 1/)
  await ui.press("Can we keep this?" + f2, /1 draft/)
  await ui.press("S", /1 GitHub draft/)
  await ui.press("P", /Comment as @reviewer/)
  const head = "d".repeat(40)
  data["pulls/42"].head.sha = head
  await update()
  await ui.press(":publish\r", /PR changed/)
  await none(box)
  await ui.press(esc, (s) => !s.includes("b Add a summary") && s.includes("PR #42"))
  await ui.press("r", /Recheck draft/)
  await ui.press("S", /Revision changed/)
  await ui.press("u", /Rechecked/)
  await ui.press("P", /Comment as @reviewer/)
  assert.match(ui.screen(), /config.ts · old 1/)
  await ui.press(":publish\r", /Review published/)
  const [post] = await submissions(box)
  assert.equal(post.body.commit_id, head)
  assert.deepEqual(post.body.comments, [
    { path: "config.ts", body: "Can we keep this?", line: 1, side: "LEFT" },
  ])
})

test("finishing the last file opens the GitHub review and a slow account check is cancellable", async (t) => {
  const { box, data, ui, update } = await open(t)
  await ui.press("m", /1\/2 viewed/)
  await ui.until(/return code >= 500/)
  await ui.press("m", /b Add a summary/)
  assert.match(ui.screen(), /2\/2 viewed/)
  await ui.press("r", /What needs to change/)
  await ui.press("\x18", /b Add a summary/)
  data.hold = "user"
  await update()
  await ui.press("a", /Checking account/)
  await ui.press(esc, (s) => s.includes("b Add a summary") && !s.includes("Checking account"))
  await none(box)
  await ui.press(esc, (s) => !s.includes("b Add a summary"))
  await ui.press(altG, /Ask anything/)
})

test("choosing a verdict prompts only for missing text and never posts from the editor", async (t) => {
  const { box, ui } = await open(t)
  await ui.press("Sc", /Comment on this PR/)
  await ui.press("Thanks!" + f2, /Comment as @reviewer/)
  await none(box)
  await ui.press(esc, /b Summary/)
  await ui.press("b", /Review summary · Markdown/)
  await ui.press("\x7f".repeat(7) + f2, /b Add a summary/)
  await ui.press("r", /What needs to change/)
  await ui.press("Please add a regression test." + f2, /Request changes as @reviewer/)
  assert.match(ui.screen(), /Please add a regression test/)
  await none(box)
  await ui.press(esc, /b Summary/)
  await ui.press("r", /Request changes as @reviewer/)
  await ui.press(":publish\r", /Review published/)
  const [post] = await submissions(box)
  assert.equal(post.body.event, "REQUEST_CHANGES")
  assert.equal(post.body.body, "Please add a regression test.")
})
