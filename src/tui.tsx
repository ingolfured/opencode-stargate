import { Plugin } from "@opencode/plugin/tui"
import { createSignal, Show } from "solid-js"
import { Explorer } from "./explorer.js"
const name = "stargate.explorer"
const pluginID = "opencode-stargate"

export default Plugin.define({
  id: pluginID,
  setup(ctx) {
    const router = ctx.ui.router
    const onPage = () => {
      const route = router.current()
      return route.type === "plugin" && route.id === pluginID && route.name === name
    }
    // Home has no session.panel. Use a fullscreen route, as OpenCode's /diff does.
    const closePage = () => {
      if (!onPage()) return
      // Home otherwise resets a /cd selection to the original launch directory.
      const location = ctx.location
      const home = {
        type: "home" as const,
        location: location && { directory: location.directory, workspaceID: location.workspaceID },
      }
      router.navigate(home)
    }
    const removePage = router.register({
      name,
      render: () => {
        const [width, resize] = createSignal(ctx.renderer.width)
        const page = {
          get width() {
            return width()
          },
          get focused() {
            return onPage() && ctx.keymap.mode.current() === "base"
          },
          close: closePage,
        }
        return (
          <box
            flexGrow={1}
            minHeight={0}
            onSizeChange={function () {
              resize(this.width)
            }}
          >
            <Explorer ctx={ctx} panel={page} />
          </box>
        )
      },
    })
    const remove = ctx.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === name}>
          <Explorer ctx={ctx} panel={panel} />
        </Show>
      ),
    })
    ctx.keymap.layer(() => ({
      mode: "global",
      priority: 25,
      commands: [
        {
          id: "stargate.explore",
          title: "Toggle Stargate Explorer",
          group: "Stargate",
          palette: true,
          slash: { name: "sge" },
          bind: "alt+e",
          run: (_, event) => {
            if (event?.repeated) return
            if (onPage()) return closePage()
            if (ctx.ui.panel.current()?.name === name) {
              ctx.ui.panel.close()
              return
            }
            const input = ctx.renderer.currentFocusedRenderable
            if (event && ctx.keymap.mode.current() !== "base") return false
            if (event && input && "plainText" in input && input.plainText) return false
            if (router.current().type === "home") return router.navigate({ type: "plugin", name })
            if (!ctx.ui.panel.open(name, { presentation: "fullscreen" })) return false
          },
        },
      ],
    }))
    return () => {
      removePage()
      remove()
    }
  },
})
