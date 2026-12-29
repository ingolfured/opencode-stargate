import type { Context } from "@opencode/plugin/tui/context"
import type { SimpleHighlight, ThemeTokenStyle } from "@opentui/core"

// A small lexical fallback for named formats without a working parser. Only
// colour recognisable tokens. Keep native results intact, including offsets.
const tokens =
  /"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\/\/[^\n]*|#[^\n]*|--[^\n]*|\b(?:true|false|null|none|nil)\b|\b\d+(?:\.\d+)?\b|[a-z_][\w.-]*|[{}()[\],:;=*]/gi
const words =
  /^(?:from|run|cmd|entrypoint|env|workdir|expose|copy|add|arg|user|label|select|as|join|on|where|order|by|insert|into|values|update|delete|create|table|and|or|not|class|def|function|fn|func|return|if|then|else|for|while|in|import|export|const|let|var|type|public|private)$/i
export function withFallback(
  native: SimpleHighlight[],
  { content, filetype }: { content: string; filetype: string },
) {
  if (native.length || !filetype || filetype === "markdown" || content.length > 64 * 1024) return native
  const result: SimpleHighlight[] = []
  for (const match of content.matchAll(tokens)) {
    const value = match[0]
    const end = match.index + value.length
    let scope: string
    if (/^(?:\/\/|#|--)/.test(value)) scope = "comment"
    else if (/^["']/.test(value)) scope = content[end] === ":" ? "property" : "string"
    else if (/^\d/.test(value)) scope = "number"
    else if (/^(true|false|null|none|nil)$/i.test(value)) scope = "boolean"
    else if (words.test(value)) scope = "keyword"
    else if (/^[a-z_]/i.test(value)) {
      if (content[end] === "(") scope = "function"
      else if (content[end] === ":" || content[end] === "=") scope = "property"
      else continue
    } else scope = "punctuation"
    result.push([match.index, end, scope])
    if (result.length >= 4096) break
  }
  return result
}

// OpenCode supplies resolved colours through the plugin context. Keep this
// mapping independent of the Node-only theme development package.
export function syntaxRules(theme: Context["theme"]): ThemeTokenStyle[] {
  const { syntax, markdown, text, diff } = theme
  type Color = typeof text.base
  type Options = Omit<ThemeTokenStyle["style"], "foreground">
  const token = (scopes: string, foreground: Color, style: Options = {}): ThemeTokenStyle => ({
    scope: scopes.split(" "),
    style: { foreground, ...style },
  })
  return [
    token("default spell nospell", text.base),
    token("comment comment.documentation", syntax.comment, { italic: true }),
    token(
      "keyword keyword.import keyword.export keyword.modifier keyword.conditional keyword.repeat keyword.directive keyword.return keyword.exception",
      syntax.keyword,
    ),
    token("string string.special string.regexp character symbol", syntax.string),
    token("number float constant boolean constant.builtin", syntax.number),
    token(
      "function function.call function.method function.method.call function.builtin constructor keyword.function variable.member",
      syntax.function,
    ),
    token(
      "identifier variable variable.parameter variable.builtin field parameter property",
      syntax.variable,
    ),
    token("type class namespace module type.builtin type.definition keyword.type", syntax.type),
    token("operator punctuation.delimiter keyword.operator string.escape", syntax.operator),
    token("punctuation punctuation.bracket tag.delimiter", syntax.punctuation),
    token("tag label", syntax.keyword),
    token("tag.attribute attribute annotation", syntax.variable),
    token(
      "markup.heading markup.heading.1 markup.heading.2 markup.heading.3 markup.heading.4 markup.heading.5 markup.heading.6",
      markdown.heading,
      { bold: true },
    ),
    token("markup.link markup.link.url markup.link.label", markdown.link, { underline: true }),
    token("markup.raw markup.raw.block markup.raw.inline", markdown.code),
    token("markup.list", markdown.listItem),
    token("markup.strong markup.bold", markdown.strong, { bold: true }),
    token("markup.italic markup.quote", markdown.emphasis, { italic: true }),
    token("error comment.error", text.feedback.error.base, { bold: true }),
    token("warning comment.warning comment.todo", text.feedback.warning.base, { bold: true }),
    token("diff.plus", diff.text.added, { background: diff.background.added }),
    token("diff.minus", diff.text.removed, { background: diff.background.removed }),
  ]
}
