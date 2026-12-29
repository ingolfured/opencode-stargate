import type { Context } from "@opencode/plugin/tui/context"
import type { ThemeTokenStyle } from "@opentui/core"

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
