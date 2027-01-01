import assert from "node:assert/strict"
import { test } from "node:test"
import { createServer } from "node:http"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal } from "../../support/terminal.js"
import { feature, git } from "../../support/review.js"
import { setupPR } from "../../support/github.js"

// Keep the real OpenCode inbox, tool loop, streaming, idle marker and history.
// Only the model is scripted, on loopback. The test controls the last token.
async function localAgent(t, box, tools, answer, id = "local") {
  const finish = Promise.withResolvers()
  let steps = 0
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const data of req) body += data
    const input = JSON.parse(body)
    const step = input.tools?.length ? ++steps : 0 // Title generation has no tools.
    const chunk = (delta, reason = null) =>
      res.write(
        "data: " +
          JSON.stringify({
            id: "chatcmpl-" + step,
            model: input.model,
            created: 1,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason: reason }],
          }) +
          "\n\n",
      )
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    if (step && step <= tools.length) {
      const tool = tools[step - 1]
      chunk({ role: "assistant", content: "#1 addressed - premature" })
      chunk({
        tool_calls: [
          {
            index: 0,
            id: "call_" + step,
            type: "function",
            function: { name: tool.name, arguments: JSON.stringify(tool.args) },
          },
        ],
      })
    } else if (step === tools.length + 1) {
      chunk({ role: "assistant", content: typeof answer === "function" ? await answer() : answer })
      await finish.promise
    } else chunk({ role: "assistant", content: "Review retries" })
    chunk({}, step && step <= tools.length ? "tool_calls" : "stop")
    res.end("data: [DONE]\n\n")
  })
  t.after(() => {
    finish.resolve()
    server.closeAllConnections()
    server.close()
  })
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve))
  // Home can render before its configured model is ready. Limit the test
  // process to loopback and wait for the named model before opening Review.
  Object.assign(box.env, {
    STARGATE_TEST_AGENT: "live",
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "127.0.0.1,localhost,::1",
  })
  const config = {
    model: "lab/" + id,
    agents: { build: { model: "lab/" + id } },
    policies: [{ action: "provider.use", resource: "opencode", effect: "deny" }],
    share: "disabled",
    update: "disable",
    providers: {
      lab: {
        name: "Test",
        package: "@ai-sdk/openai-compatible",
        settings: { apiKey: "test", baseURL: "http://127.0.0.1:" + server.address().port + "/v1" },
        models: {
          [id]: {
            name: "Stargate Loopback",
            capabilities: { tools: true },
            limit: { context: 64000, output: 4096 },
          },
        },
      },
    },
  }
  await writeFile(join(box.home, "config", "opencode", "opencode.json"), JSON.stringify(config))
  return { finish: finish.resolve, steps: () => steps }
}
test("OpenCode keeps Review closed during a tool step and an unfinished final answer", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  await feature(box.root)
  const path = join(box.root, "config.ts")
  const agent = await localAgent(
    t,
    box,
    [{ name: "read", args: { path } }],
    "#1 addressed - Final limit is five.\nTEST FAIL | npm test | retries.limit expected 3 got 5\nTEST PASS | npm test -- retries | 1 passed, suite not rerun",
  )
  const ui = await terminal(t, box, 88, 22)
  await ui.until(/Stargate Loopback/)
  await ui.press("\x1br", /timeout = 2000/)
  await ui.press("c", /Save locally/)
  await ui.press("Set retries to five.\x1bOQ", /1 pending/)
  await ui.press("R", /Review summary/)
  await ui.press(":submit\r", (s) => !s.includes("STARGATE"))
  await ui.until(/Final limit is five/, 10000)
  await ui.press("\x1br", /Review will open here/)
  let leaked = false
  const unsubscribe = ui.onFrame(() => {
    if (/CHANGES|Review summary|Save locally/.test(ui.screen())) leaked = true
  })
  for (const n of [4, 5]) {
    await writeFile(path, "export const retries = " + n + "\nexport const timeout = 2000\n")
    await git(box.root, "commit", "-qam", "Attempt " + n)
    ui.key("rRcz")
    await ui.press("\x1be", /TREE\s+Enter/)
    await ui.press("\x1br", /Review will open here/)
  }
  unsubscribe()
  assert.equal(leaked, false)
  agent.finish()
  await ui.until(/Addressed · verify/)
  await ui.until(/retries = 5/)
  assert.match(ui.screen(), /Final limit is five/)
  assert.doesNotMatch(ui.screen(), /premature|retries = 4/)
  assert.equal(agent.steps(), 2)
  await ui.until(/Agent reported test failures/)
  await ui.press("R", /T Tests/)
  await ui.press("T", /Tests · latest handoff/)
  assert.match(ui.screen(), /FAIL +npm test/)
  assert.match(ui.screen(), /retries.limit expected 3 got 5/)
  assert.match(ui.screen(), /PASS +npm test -- retries/)
  assert.match(ui.screen(), /1 passed, suite not rerun/)
  await ui.press("\x1b", /Review summary/)
})

test("PR feedback opens a local diff only after the OpenCode agent commits twice and finishes", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  const data = await setupPR(box)
  const root = box.root
  const baseline = await git(root, "rev-parse", "HEAD")
  const tools = [800, 600].map((ms) => ({
    name: "bash",
    args: {
      description: "Set timeout to " + ms + " ms and commit",
      command:
        "printf 'export const retries = 3\\nexport const timeout = " +
        ms +
        "\\n' > config.ts && git -c user.name=Test -c user.email=test@example.invalid -c commit.gpgsign=false commit -qm 'Timeout " +
        ms +
        "' -- config.ts",
    },
  }))
  tools.push({
    name: "bash",
    args: { description: "Simulate a piped test runner", command: "printf 'FAILED (errors=8)\\n' | tail -1" },
  })
  const agent = await localAgent(
    t,
    box,
    tools,
    async () =>
      "#1 addressed - Three attempts now take 1800 ms.\nREPLY #1 | " +
      (await git(root, "rev-parse", "HEAD")) +
      " | Bounded the total timeout to 1.8 seconds.",
  )
  const ui = await terminal(t, box, 96, 24)
  await ui.until(/Stargate Loopback/)
  await ui.press("\x1bg", /timeout = 750/)
  await ui.press("tc", /Save locally/)
  await ui.press("Keep the total within budget.\x1bOQ", /1 pending/)
  await ui.press("R", /Review summary/)
  await ui.press(":submit\r", (s) => !s.includes("STARGATE"))
  await ui.until(/Three attempts now/, 15000)
  assert.equal(await git(root, "rev-list", "--count", baseline + "..HEAD"), "2")
  const calls = await box.read("github-calls")
  await ui.press("\x1br", /Review will open here/)
  ui.key("rRcz")
  let leaked = false
  const off = ui.onFrame(() => {
    if (/CHANGES|Review summary|Save locally/.test(ui.screen())) leaked = true
  })
  await ui.press("\x1be", /TREE\s+Enter/)
  await ui.press("\x1br", /Review will open here/)
  off()
  assert.equal(leaked, false)
  agent.finish()
  await ui.until(/Addressed · verify/)
  await ui.until(/timeout = 600/)
  assert.match(ui.screen(), /PR #42 · Local fixes/)
  assert.match(ui.screen(), /timeout = 2000/)
  assert.match(ui.screen(), /@alex.+two seconds/)
  assert.match(ui.screen(), /Three attempts now take 1800/)
  assert.doesNotMatch(ui.screen(), /premature|timeout = 800|notes.md|retry.ts/)
  assert.equal(await box.read("github-calls"), calls)
  assert.equal(agent.steps(), 4)
  assert.match(ui.screen(), /Test failures in tool output/)
  await ui.press("z", /1\/1 resolved/)
  await ui.press("R", /#1 resolved/)
  await ui.press("T", /No test report · check the original chat/)
  assert.match(ui.screen(), /FAILED \(errors=8\)/)
  await ui.press("T", /Review summary/)
  await ui.press("t", /Review thread #1/)
  assert.match(ui.screen(), /Keep the total within budget/)
  const sha = await git(root, "rev-parse", "HEAD")
  assert.equal(sha, await git(root, "rev-parse", "feature/retry"))
  await ui.press("\x1b", /Review summary/)
  await ui.press("\x1b", (s) => !s.includes("Review summary"))
  data["pulls/42"].head.sha = sha
  data["pulls/42/commits"] = [{ sha }]
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  await ui.press("\x1bg", /Can we keep/)
  await ui.press("tap", /Reply as @reviewer/)
  assert.match(ui.screen(), /Test failures in tool output/)
  assert.match(ui.screen(), /Bounded the total timeout/)
  assert.match(ui.screen(), new RegExp(sha))
  await assert.rejects(box.read("actions"), { code: "ENOENT" })
  await ui.press(":publish\r", /GitHub updated/)
  assert.deepEqual(JSON.parse(await box.read("actions")), {
    path: "pulls/42/comments/1/replies",
    body: { body: "Bounded the total timeout to 1.8 seconds.\n\nFixed in " + sha + "." },
  })
})

test("review harness rejects a different session model before forwarding a prompt", async (t) => {
  const box = await fixture(t, { startHome: true, receiver: true })
  await feature(box.root)
  const agent = await localAgent(t, box, [], "Unexpected prompt", "wrong")
  const ui = await terminal(t, box, 92, 24)
  await ui.until(/Stargate Loopback/)
  await ui.press("\x1br", /timeout = 2000/)
  await ui.press("c", /Save locally/)
  await ui.press("Test fixture only.\x1bOQ", /1 pending/)
  await ui.press("R", /Review summary/)
  await ui.press(":submit\r", /Rejected · comments kept/)
  assert.match(ui.screen(), /1 pending/)
  assert.equal(agent.steps(), 0)
})
