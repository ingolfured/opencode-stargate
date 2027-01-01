import { createSignal, onCleanup, Show } from "solid-js"
import { copy, openGitHubPage, type Props } from "../common/host.js"
import { login } from "../github/login.js"

export function githubLogin(ctx: Props["ctx"], resume: () => void) {
  const [stage, set] = createSignal<"starting" | "code" | "missing" | "failed">()
  const [code, show] = createSignal("")
  const [notice, say] = createSignal("")
  let job: AbortController | undefined
  function cancel() {
    job?.abort()
    job = undefined
    show("")
    say("")
    set(undefined)
  }
  onCleanup(cancel)
  async function start() {
    cancel()
    const { signal } = (job = new AbortController())
    set("starting")
    const result = await login(signal, (value) => {
      show(value)
      set("code")
    }).catch(() => "failed" as const)
    if (signal.aborted) return
    cancel()
    if (result === "done") resume()
    else set(result)
  }
  function key(k: string) {
    if (k === "escape" || k === "ctrl+c") return cancel()
    if (k === "r" && (stage() === "failed" || stage() === "missing")) return void start()
    const current = job
    const report = (text: string) => {
      if (job === current && stage()) say(text)
    }
    if (k === "y" && code())
      void copy(code()).then(
        () => report("Code copied"),
        () => report("Copy the code manually"),
      )
    if (k === "return" && (code() || stage() === "missing"))
      void openGitHubPage(!code()).catch(() => report("Open the address above manually"))
  }
  const Overlay = () => (
    <Show when={stage()}>
      <box
        position="absolute"
        zIndex={101}
        top={0}
        left={0}
        width="100%"
        height="100%"
        justifyContent="center"
        alignItems="center"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <box
          width="90%"
          maxWidth={66}
          border
          borderColor={ctx.theme.syntax.function}
          paddingX={2}
          paddingY={1}
          backgroundColor={ctx.theme.background.raised.base}
        >
          <text fg={ctx.theme.syntax.function}>
            <b>Sign in to GitHub</b>
          </text>
          <text fg={ctx.theme.text.base} wrapMode="word">
            {stage() === "starting"
              ? "Getting a one-time code from GitHub CLI…"
              : stage() === "missing"
                ? "Install GitHub CLI (gh) from https://cli.github.com/ then retry."
                : stage() === "failed"
                  ? "Sign-in incomplete. Retry or run gh auth login in a terminal."
                  : "Enter this code at github.com/login/device. Check your account and approve GitHub CLI to return to your review."}
          </text>
          <Show when={code()}>
            <text fg={ctx.theme.syntax.keyword} onMouseDown={() => key("y")}>
              <b>{code() + "    y Copy code"}</b>
            </text>
          </Show>
          <Show when={notice()}>
            <text fg={ctx.theme.text.muted}>{notice()}</text>
          </Show>
          <box flexDirection="row" gap={2} marginTop={1}>
            <Show when={code() || stage() === "missing"}>
              <text fg={ctx.theme.syntax.function} onMouseDown={() => key("return")}>
                {code() ? "Enter Open GitHub" : "Enter Get CLI"}
              </text>
            </Show>
            <Show when={stage() === "missing" || stage() === "failed"}>
              <text fg={ctx.theme.syntax.function} onMouseDown={() => key("r")}>
                r Retry
              </text>
            </Show>
            <text fg={ctx.theme.text.muted} onMouseDown={cancel}>
              Esc Cancel
            </text>
          </box>
        </box>
      </box>
    </Show>
  )
  return { start, key, active: stage, cancel, Overlay }
}
