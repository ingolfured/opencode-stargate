import type { SyntaxStyle } from "@opentui/core"
import type { Props } from "./host.js"

// OpenTUI constructs a view for each block. Keep generated documents bounded.
export function renderable(text: string, lines: number) {
  return text.length <= 128 * 1024 && lines <= 2000
}

export function Markdown(p: { ctx: Props["ctx"]; text: string; syntax: SyntaxStyle }) {
  return (
    <markdown
      content={p.text}
      syntaxStyle={p.syntax}
      fg={p.ctx.theme.text.base}
      conceal={true}
      concealCode={false}
      streaming={false}
      tableOptions={{ borderColor: p.ctx.theme.border.base, wrapMode: "word" }}
    />
  )
}
