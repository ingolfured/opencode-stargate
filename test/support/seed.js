import { Plugin } from "@opencode/plugin/tui"
export default Plugin.define({
  id: "stargate-test-session",
  setup(ctx) {
    const timer = setTimeout(async () => {
      const session = await ctx.client.session.create({
        title: "Stargate sandbox " + process.env.STARGATE_RUN,
        location: { directory: process.cwd() },
      })
      ctx.ui.router.navigate({ type: "session", sessionID: session.id })
    }, 500)
    return () => clearTimeout(timer)
  },
})
