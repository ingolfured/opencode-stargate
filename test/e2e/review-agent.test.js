import assert from "node:assert/strict"
import { test } from "node:test"
import { createServer } from "node:http"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fixture, terminal } from "../support/terminal.js"
import { feature, git } from "../support/review.js"

// Keep the real OpenCode inbox, tool loop, streaming, idle marker and history.
// Only the model is scripted, on loopback. The test controls the last token.
test("OpenCode keeps Review closed during a tool step and an unfinished final answer", async (t) => {
  const box = await fixture(t, { startHome: true })
  await feature(box.root)
  const path = join(box.root, "config.ts")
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
    if (step === 1) {
      chunk({ role: "assistant", content: "#1 addressed - premature" })
      chunk({
        tool_calls: [
          {
            index: 0,
            id: "read_config",
            type: "function",
            function: { name: "read", arguments: JSON.stringify({ path }) },
          },
        ],
      })
    } else if (step === 2) {
      chunk({ role: "assistant", content: "#1 addressed - Final limit is five." })
      await finish.promise
    } else chunk({ role: "assistant", content: "Review retries" })
    chunk({}, step === 1 ? "tool_calls" : "stop")
    res.end("data: [DONE]\n\n")
  })
  t.after(() => {
    finish.resolve()
    server.closeAllConnections()
    server.close()
  })
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve))
  const config = {
    model: "lab/local",
    share: "disabled",
    update: "disable",
    providers: {
      lab: {
        name: "Test",
        package: "@ai-sdk/openai-compatible",
        settings: { apiKey: "test", baseURL: "http://127.0.0.1:" + server.address().port + "/v1" },
        models: {
          local: { name: "Local", capabilities: { tools: true }, limit: { context: 64000, output: 4096 } },
        },
      },
    },
  }
  await writeFile(join(box.home, "config", "opencode", "opencode.json"), JSON.stringify(config))
  const ui = await terminal(t, box, 88, 22)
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
  finish.resolve()
  await ui.until(/Addressed · verify/)
  await ui.until(/retries = 5/)
  assert.match(ui.screen(), /Final limit is five/)
  assert.doesNotMatch(ui.screen(), /premature|retries = 4/)
  assert.equal(steps, 2)
})
