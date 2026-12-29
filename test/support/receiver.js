import { appendFileSync } from "node:fs"
import { join } from "node:path"
import plugin from "../consumer/node_modules/opencode-stargate/dist/tui.js"

// Only the message delivery boundary is replaced. The router, composer,
// keyboard and session data are the real OpenCode host.
export default {
  ...plugin,
  setup(ctx) {
    let count = 0
    const session = {
      ...ctx.client.session,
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
        appendFileSync(
          join(process.env.HOME, "outbox"),
          JSON.stringify({ ...request, active: ctx.ui.router.current().sessionID }) + "\n",
        )
        if (++count === 1 && !request.delivery) throw Error("Simulated rejection")
        return { sessionID: request.sessionID }
      },
    }
    return plugin.setup({
      ...ctx,
      get location() {
        return ctx.location
      },
      client: { ...ctx.client, session },
    })
  },
}
