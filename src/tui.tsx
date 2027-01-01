import { closeServers } from "./common/lsp.js"
import { Plugin } from "@opencode/plugin/tui"
import { createSignal, Show, createMemo, onCleanup, createEffect, untrack } from "solid-js"
import { realpath } from "node:fs/promises"
import type { KeyEvent } from "@opentui/core"
import { type Props, locationFor, isToggleKey, local } from "./common/host.js"
import { Workspace } from "./explorer/workspace.js"
import { Review } from "./review/panel.js"

function LocalPanel({ ctx, panel, switchView, review, github, linkedPR }: Props & { review: boolean }) {
  const [base, ready] = createSignal("")
  const [status, report] = createSignal("Checking local directory…")
  let disposed = false
  const directory = createMemo(() => locationFor(ctx, panel.sessionID)?.directory)
  function close(e: KeyEvent) {
    if (!panel.focused || base() || e.eventType === "release") return
    e.preventDefault()
    e.stopPropagation()
    if (e.name === "escape" || e.name === "q" || (isToggleKey(e, review ? "r" : "e") && !e.repeated))
      panel.close()
  }
  ctx.renderer.keyInput.prependListener("keypress", close)
  onCleanup(() => {
    disposed = true
    ctx.renderer.keyInput.off("keypress", close)
  })
  createEffect(() => {
    const dir = directory()
    // Home can finish resolving /cd after the page mounts. Rebind to the
    // resolved location and cancel the old workspace's reads on unmount.
    if (panel.sessionID && base()) return
    if (!panel.sessionID) ready("")
    if (!dir) return
    untrack(() => local(ctx))
      .then(async (ok) => {
        if (!ok) {
          report("Only local OpenCode sessions are supported.")
          return
        }
        const root = await realpath(dir)
        if (!disposed && directory() === dir) ready(root)
      })
      .catch(() => report("Could not verify the local directory."))
  })
  return (
    <Show when={base()} keyed fallback={<text>{" Stargate   " + status() + "   Esc Close"}</text>}>
      {(path) =>
        review ? (
          <Review
            github={github}
            linkedPR={linkedPR}
            ctx={ctx}
            panel={panel}
            switchView={switchView}
            base={path}
            sessionDir={directory()!}
          />
        ) : (
          <Workspace ctx={ctx} panel={panel} base={path} sessionDir={directory()!} switchView={switchView} />
        )
      }
    </Show>
  )
}

const pluginID = "opencode-stargate"
const explorer = "stargate.explorer"
const review = "stargate.review"
const github = "stargate.github"

export default Plugin.define({
  id: pluginID,
  setup(ctx) {
    const router = ctx.ui.router
    const onPage = (name: string) => {
      const route = router.current()
      return route.type === "plugin" && route.id === pluginID && route.name === name
    }
    function open(name: string) {
      if (router.current().type === "home" || onPage(explorer) || onPage(review) || onPage(github)) {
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
    let pending: string | undefined
    const takeLink = () => {
      const value = pending
      pending = undefined
      return value
    }
    const remove = [explorer, review, github].flatMap((name) => {
      const isReview = name !== explorer
      const isGitHub = name === github
      const switchView = (to?: "github" | "review", link?: string) => {
        pending = link
        if (
          open(to === "github" ? github : to === "review" ? review : isReview ? explorer : review) === false
        )
          pending = undefined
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
              <LocalPanel
                ctx={ctx}
                panel={page}
                github={isGitHub}
                linkedPR={isGitHub ? takeLink() : undefined}
                review={isReview}
                switchView={switchView}
              />
            </box>
          )
        },
      })
      const removePanel = ctx.ui.slot({
        append: "session.panel",
        render: (panel) => (
          <Show when={panel.name === name}>
            <LocalPanel
              linkedPR={isGitHub ? takeLink() : undefined}
              ctx={ctx}
              panel={panel}
              github={isGitHub}
              review={isReview}
              switchView={switchView}
            />
          </Show>
        ),
      })
      ctx.keymap.layer(() => ({
        mode: "global",
        priority: 25,
        commands: [
          {
            id: isReview ? name : "stargate.explore",
            title: isGitHub
              ? "Browse pull requests in Stargate Review"
              : isReview
                ? "Toggle Stargate Review"
                : "Toggle Stargate Explorer",
            group: "Stargate",
            palette: true,
            slash: { name: isGitHub ? "sgg" : isReview ? "sgr" : "sge" },
            ...(isGitHub ? {} : { bind: isReview ? "alt+r" : "alt+e" }),
            run: (_, event) => {
              if (event?.repeated) return
              if (onPage(name) || (name === review && onPage(github))) return closePage()
              const active = ctx.ui.panel.current()?.name
              if (active === name || (name === review && active === github)) return ctx.ui.panel.close()
              const input = ctx.renderer.currentFocusedRenderable
              if (event && ctx.keymap.mode.current() !== "base") return false
              if (event && input && "plainText" in input && input.plainText) return false
              pending = undefined
              return open(name)
            },
          },
        ],
      }))
      return [removePage, removePanel]
    })
    return () => {
      closeServers()
      for (const dispose of remove) dispose()
    }
  },
})
