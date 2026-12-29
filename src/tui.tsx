import { Plugin } from "@opencode/plugin/tui"
import { Show } from "solid-js"
import { Explorer } from "./explorer.js"
const name = "stargate.explorer"

export default Plugin.define({
  id: "opencode-stargate",
  setup(ctx) {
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
            if (ctx.ui.panel.current()?.name === name) {
              ctx.ui.panel.close()
              return
            }
            const input = ctx.renderer.currentFocusedRenderable
            if (event && ctx.keymap.mode.current() !== "base") return false
            if (event && input && "plainText" in input && input.plainText) return false
            if (!ctx.ui.panel.open(name, { presentation: "fullscreen" }))
              ctx.ui.toast.show({ message: "Open a session first to use Stargate.", variant: "info" })
          },
        },
      ],
    }))
    return remove
  },
})
