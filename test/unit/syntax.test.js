import assert from "node:assert/strict"
import test from "node:test"
import { syntaxRules } from "../../dist/syntax.js"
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
