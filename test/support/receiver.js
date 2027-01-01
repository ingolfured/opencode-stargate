import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import plugin from "../consumer/node_modules/opencode-stargate/dist/tui.js"

// Simulate prompt delivery, its recorded turn and optional GitHub data. The router, composer,
// keyboard and session data are the real OpenCode host.
export default {
  ...plugin,
  setup(ctx) {
    const github = join(process.env.HOME, "github.json")
    if (existsSync(github)) {
      const original = globalThis.fetch
      globalThis.fetch = async (url, init) => {
        if (!String(url).startsWith("https://api.github.com/")) return original(url, init)
        const path = new URL(url).pathname.replace(/^\/(?:repos\/acme\/relay\/)?/, "")
        const data = JSON.parse(readFileSync(github, "utf8"))
        appendFileSync(join(process.env.HOME, "github-calls"), (init.method ?? "GET") + " " + path + "\n")
        if (data.anonymousLimit && init.headers?.Authorization !== "Bearer test-login")
          return new Response(null, { status: 429, headers: { "retry-after": "120" } })
        if (data.limit === path) return new Response(null, { status: 429, headers: { "retry-after": "120" } })
        while (data.hold === path && !existsSync(join(process.env.HOME, "release"))) {
          init.signal.throwIfAborted()
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        if (path === "search/issues" && data.pulls) {
          const u = new URL(url)
          appendFileSync(join(process.env.HOME, "queries"), u.searchParams.get("q") + "\n")
          const start = (Number(u.searchParams.get("page")) - 1) * 100
          const items = data.pulls.slice(start, start + 100).map((p) => ({
            ...p,
            repository_url: "https://api.github.com/repos/acme/relay",
            pull_request: {},
          }))
          return Response.json({
            items,
            total_count: data.total ?? data.pulls.length,
            incomplete_results: false,
          })
        }
        if (init.method === "POST" && /^pulls\/\d+\/reviews$/.test(path)) {
          const body = JSON.parse(init.body)
          appendFileSync(join(process.env.HOME, "published"), JSON.stringify({ path, body }) + "\n")
          if (data.lost) throw Error("connection lost")
          if (data.reject) return new Response(null, { status: data.reject })
          return Response.json({
            id: 177,
            user: data.user,
            commit_id: body.commit_id,
            state: { COMMENT: "COMMENTED", APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED" }[
              body.event
            ],
          })
        }
        if (
          init.method === "POST" &&
          (path !== "graphql" || JSON.parse(init.body).query.startsWith("mutation"))
        ) {
          const body = JSON.parse(init.body)
          appendFileSync(join(process.env.HOME, "actions"), JSON.stringify({ path, body }) + "\n")
          if (data.lost) throw Error("connection lost")
          if (data.reject) return new Response(null, { status: data.reject })
          const pr = path.split("/")[1]
          const result = { id: 99, node_id: "posted", user: data.user, ...body }
          if (path === "graphql") {
            const op = body.query.includes("unresolveReviewThread")
              ? "unresolveReviewThread"
              : "resolveReviewThread"
            const thread = data.graphql.data.repository.pullRequest.reviewThreads.nodes.find(
              (t) => t.id === body.variables.id,
            )
            thread.isResolved = op === "resolveReviewThread"
            writeFileSync(github, JSON.stringify(data))
            return Response.json({ data: { [op]: { thread } } })
          }
          if (path.endsWith("/replies")) {
            const comments = data["pulls/" + pr + "/comments"]
            result.in_reply_to_id = Number(path.split("/")[3])
            comments.push({ ...comments.find((c) => c.id === result.in_reply_to_id), ...result })
          } else if (path.endsWith("/comments")) data[path].push(result)
          writeFileSync(github, JSON.stringify(data))
          return Response.json(result)
        }
        return path in data ? Response.json(data[path]) : new Response(null, { status: 404 })
      }
    }
    if (process.env.STARGATE_TEST_AGENT === "live") {
      const original = ctx.client.session
      const session = {
        ...original,
        async prompt(request, options) {
          const { model } = await original.get({ sessionID: request.sessionID })
          if (model?.providerID !== "lab" || model.id !== "local") {
            throw Object.assign(new Error("Expected the loopback model"), { status: 403 })
          }
          return original.prompt(request, options)
        },
      }
      return plugin.setup({
        ...ctx,
        get location() {
          return ctx.location
        },
        client: { ...ctx.client, session },
      })
    }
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
        if (++count === 1 && !request.delivery && !turn().accept) throw Error("Simulated rejection")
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
