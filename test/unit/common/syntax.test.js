import assert from "node:assert/strict"
import test from "node:test"
import { syntaxRules, withFallback } from "../../../dist/common/syntax.js"

test("a missing parser still colours structured text without changing its content or offsets", () => {
  const content = 'SELECT "🪐", 42, true FROM users -- note\nkey="value"\ncall()'
  const tokens = withFallback([], { content, filetype: "sql" })
  assert.deepEqual(
    tokens.map(([start, end, scope]) => [content.slice(start, end), scope]),
    [
      ["SELECT", "keyword"],
      ['"🪐"', "string"],
      [",", "punctuation"],
      ["42", "number"],
      [",", "punctuation"],
      ["true", "boolean"],
      ["FROM", "keyword"],
      ["-- note", "comment"],
      ["key", "property"],
      ["=", "punctuation"],
      ['"value"', "string"],
      ["call", "function"],
      ["(", "punctuation"],
      [")", "punctuation"],
    ],
  )
  assert.equal(withFallback(tokens, { content, filetype: "sql" }), tokens)
  assert.deepEqual(withFallback([], { content, filetype: "markdown" }), [])
  assert.deepEqual(withFallback([], { content, filetype: "" }), [])
  assert.deepEqual(withFallback([], { content: content.repeat(2000), filetype: "sql" }), [])
  assert.equal(withFallback([], { content: "=".repeat(5000), filetype: "ini" }).length, 4096)
})
function theme(mode) {
  const group = new Proxy({}, { get: (_, key) => mode + "-" + key })
  return {
    syntax: group,
    markdown: group,
    text: { base: mode + "-base", feedback: { error: { base: "err" }, warning: { base: "warn" } } },
    diff: { text: group, background: group },
  }
}
for (const mode of ["dark", "light"])
  test(mode + " syntax rules use the host palette without duplicate scopes", () => {
    const rules = syntaxRules(theme(mode))
    const palette = new Map()
    for (const { scope, style } of rules) {
      assert.ok(style.foreground)
      for (const token of scope) {
        assert.ok(!palette.has(token), token)
        palette.set(token, style)
      }
    }
    for (const token of ["string", "keyword", "number", "function", "type", "variable", "comment"])
      assert.equal(palette.get(token).foreground, mode + "-" + token)
    assert.equal(palette.get("markup.heading").bold, true)
    assert.equal(palette.get("diff.plus").foreground, mode + "-added")
    assert.equal(palette.get("diff.minus").foreground, mode + "-removed")
  })
