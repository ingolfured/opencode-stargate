import { Plugin } from "@opencode/plugin/tui"
import { createSignal, Show } from "solid-js"
import { LocalPanel } from "./explorer.js"

const pluginID = "opencode-stargate"
const explorer = "stargate.explorer"
const review = "stargate.review"

export default Plugin.define({
  id: pluginID,
  setup(ctx) {
    const router = ctx.ui.router
    const onPage = (name: string) => {
      const route = router.current()
      return route.type === "plugin" && route.id === pluginID && route.name === name
    }
    function open(name: string) {
      if (router.current().type === "home" || onPage(explorer) || onPage(review)) {
        router.navigate({ type: "plugin", name })
        return
      }
      if (!ctx.ui.panel.open(name, { presentation: "fullscreen" })) return false
    }
    // Home has no session.panel. Use fullscreen plugin routes like /diff.
    function closePage() {
      const location = ctx.location
      const home = {
        type: "home" as const,
        location: location && { directory: location.directory, workspaceID: location.workspaceID },
      }
      router.navigate(home)
    }
    const remove = [explorer, review].flatMap((name) => {
      const isReview = name === review
      const switchView = () => open(isReview ? explorer : review)
      const removePage = router.register({
        name,
        render: () => {
          const [width, resize] = createSignal(ctx.renderer.width)
          const page = {
            get width() {
              return width()
            },
            get focused() {
              return onPage(name) && ctx.keymap.mode.current() === "base"
            },
            close: () => {
              if (onPage(name)) closePage()
            },
          }
          return (
            <box
              flexGrow={1}
              minHeight={0}
              onSizeChange={function () {
                resize(this.width)
              }}
            >
              <LocalPanel ctx={ctx} panel={page} review={isReview} switchView={switchView} />
            </box>
          )
        },
      })
      const removePanel = ctx.ui.slot({
        append: "session.panel",
        render: (panel) => (
          <Show when={panel.name === name}>
            <LocalPanel ctx={ctx} panel={panel} review={isReview} switchView={switchView} />
          </Show>
        ),
      })
      ctx.keymap.layer(() => ({
        mode: "global",
        priority: 25,
        commands: [
          {
            id: isReview ? "stargate.review" : "stargate.explore",
            title: isReview ? "Toggle Stargate Review" : "Toggle Stargate Explorer",
            group: "Stargate",
            palette: true,
            slash: { name: isReview ? "sgr" : "sge" },
            bind: isReview ? "alt+r" : "alt+e",
            run: (_, event) => {
              if (event?.repeated) return
              if (onPage(name)) return closePage()
              if (ctx.ui.panel.current()?.name === name) return ctx.ui.panel.close()
              const input = ctx.renderer.currentFocusedRenderable
              if (event && ctx.keymap.mode.current() !== "base") return false
              if (event && input && "plainText" in input && input.plainText) return false
              return open(name)
            },
          },
        ],
      }))
      return [removePage, removePanel]
    })
    return () => {
      for (const dispose of remove) dispose()
    }
  },
})
