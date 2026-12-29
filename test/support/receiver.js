import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import plugin from "../consumer/node_modules/opencode-stargate/dist/tui.js"

// Only prompt delivery and its recorded turn are replaced. The router, composer,
// keyboard and session data are the real OpenCode host.
export default {
  ...plugin,
  setup(ctx) {
    let count = 0
    const control = join(process.env.HOME, "reply.json")
    const turn = () => (existsSync(control) ? JSON.parse(readFileSync(control, "utf8")) : {})
    const requests = () =>
      readFileSync(join(process.env.HOME, "outbox"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    const message = {
      async list({ sessionID }) {
        const item = requests().findLast((r) => r.sessionID === sessionID)
        const { text = "", outcome = "succeeded", waiting = false } = turn()
        return {
          data: [
            ...(!waiting ? [{ type: "idle", outcome }] : []),
            { type: "assistant", finish: "stop", content: [{ type: "text", text }] },
            {
              type: "assistant",
              finish: "tool-calls",
              content: [{ type: "text", text: "#1 addressed - premature" }],
            },
            { type: "user", id: item.id, text: item.text },
          ],
          cursor: {},
        }
      },
    }
    const session = {
      ...ctx.client.session,
      async active() {
        const r = requests().at(-1)
        return turn().running ? { [r.sessionID]: { type: "running" } } : {}
      },
      inbox: { list: async () => (turn().waiting ? [{ ...requests().at(-1), type: "user" }] : []) },
      async create(request) {
        const created = await ctx.client.session.create({ ...request, title: "Stargate sandbox from Home" })
        appendFileSync(
          join(process.env.HOME, "created"),
          JSON.stringify({ ...request, id: created.id }) + "\n",
        )
        return created
      },
      get: (request) => ctx.client.session.get(request),
      async prompt(request) {
        const id = "test-" + count
        appendFileSync(
          join(process.env.HOME, "outbox"),
          JSON.stringify({ ...request, id, active: ctx.ui.router.current().sessionID }) + "\n",
        )
        if (++count === 1 && !request.delivery) throw Error("Simulated rejection")
        return { sessionID: request.sessionID, id }
      },
    }
    return plugin.setup({
      ...ctx,
      get location() {
        return ctx.location
      },
      client: { ...ctx.client, session, message },
    })
  },
}
