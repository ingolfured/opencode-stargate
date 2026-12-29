import { action, alt, enter, join, painted, record, sandbox, source, tree, writeFile } from "./probe.mjs"

await sandbox(
  async (ui) => {
    await action(ui, alt, (s) => tree(s) && s.includes("1/8"))
    for (let i = 1; i <= 5; i++) {
      const lines = source(i, 1024 * 1024).text.split("\n")
      const lastToken = lines.at(-2)
      const lastRow = lines.length
      const row = (n) => (s) => s.includes(n + ":1/" + lastRow) && s.includes(lastToken)
      await action(ui, "j" + enter, painted(ui, i))
      await action(ui, "G", row(lastRow))
      for (let n = 1; n <= 40; n++) {
        const beforeColour = ui.colors(lastToken) < 3
        const move = await action(ui, n % 2 ? "k" : "j", row(lastRow - (n % 2)))
        const afterColour = ui.colors(lastToken) >= 3
        const phase = beforeColour ? (afterColour ? "colourFrame" : "parsing") : "afterColour"
        record("largeInput." + phase, (i - 1) * 40 + n, { move })
      }
      await action(ui, "\x1b[Z", /\bTREE\b/)
    }
  },
  async (box) => {
    for (let i = 1; i <= 5; i++) {
      await writeFile(join(box.root, "doc" + i + ".ts"), source(i, 1024 * 1024).text)
    }
  },
)
