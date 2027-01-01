import type { BoxRenderable, MouseEvent, SyntaxStyle } from "@opentui/core"
import { For, Show } from "solid-js"
import type { Props } from "../common/host.js"
import { Markdown } from "../common/markdown.js"
import type { Discussion } from "../git/comparison.js"
import { clean, label } from "../common/files.js"
import { timestamp, type Annotation, type Personal } from "./tree.js"
import type { Run } from "./markdown.js"

type Handlers = {
  ctx: Props["ctx"]
  comment?: (q: Discussion) => void
  mountNote?: (q: Personal, box: BoxRenderable) => void
}

export function Annotations(p: Handlers & { items: Annotation[] }) {
  const theme = () => p.ctx.theme
  return (
    <For each={p.items}>
      {(q) => {
        if ("kind" in q) {
          const color = () => (q.kind === "GitHub draft" ? theme().syntax.function : theme().syntax.keyword)
          const range = q.first === q.line ? q.line : q.first + "–" + q.line
          return (
            <box
              flexShrink={0}
              marginLeft={1}
              paddingX={1}
              border={["left"]}
              borderColor={color()}
              backgroundColor={theme().background.raised.base}
              ref={(el: BoxRenderable) => p.mountNote?.(q, el)}
            >
              <text fg={color()} wrapMode="word">
                <b>{"You · " + q.kind + " · " + q.side + " " + range}</b>
              </text>
              <text fg={theme().text.base} wrapMode="word">
                {clean(q.body)}
              </text>
            </box>
          )
        }
        return (
          <box
            flexShrink={0}
            paddingX={1}
            backgroundColor={theme().background.raised.base}
            onMouseDown={(e) => {
              e.stopPropagation()
              p.comment?.(q)
            }}
          >
            <text truncate fg={q.state === "Resolved" ? theme().text.muted : theme().syntax.keyword}>
              {(q.thread !== q.id ? "  ↳ " : "● ") +
                "@" +
                q.author +
                " · " +
                q.state +
                "  " +
                timestamp(q.time)}
            </text>
            <text truncate fg={theme().text.base}>
              {"  " + label(q.body.slice(0, 250))}
            </text>
          </box>
        )
      }}
    </For>
  )
}

export function DocumentDiff(
  p: Handlers & {
    syntax: SyntaxStyle
    runs: Run[]
    mount?: (box: BoxRenderable, run: Run) => void
    select?: (run: Run, e: MouseEvent) => void
  },
) {
  const theme = () => p.ctx.theme
  return (
    <For each={p.runs}>
      {(run, i) => {
        const addition = run.sign === "+"
        const changed = addition || run.sign === "-"
        const color = () => (addition ? theme().diff.highlight.added : theme().diff.highlight.removed)
        const bg = () =>
          !changed ? undefined : addition ? theme().diff.background.added : theme().diff.background.removed
        return (
          <>
            <Show when={i() > 0 && p.runs[i() - 1].hunk !== run.hunk}>
              <text fg={theme().text.muted} bg={theme().background.raised.base}>
                {" "}
                ⋯
              </text>
            </Show>
            <box
              id={"md-run-" + run.first}
              flexShrink={0}
              minHeight={1}
              flexDirection="row"
              paddingRight={1}
              backgroundColor={bg()}
              ref={(el: BoxRenderable) => p.mount?.(el, run)}
              onMouseDown={(e) => p.select?.(run, e)}
            >
              <box width={3} flexShrink={0}>
                <Show when={changed}>
                  <text fg={color()}>
                    <b>{addition ? " + " : " − "}</b>
                  </text>
                </Show>
              </box>
              <box flexGrow={1} minWidth={0}>
                <Show when={run.text.trim()}>
                  <Markdown ctx={p.ctx} text={run.text} syntax={p.syntax} />
                </Show>
              </box>
            </box>
            <Annotations items={run.comments} ctx={p.ctx} comment={p.comment} mountNote={p.mountNote} />
          </>
        )
      }}
    </For>
  )
}
