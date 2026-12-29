import assert from "node:assert/strict"
import {
  N,
  alt,
  esc,
  chat,
  tree,
  action,
  ctrlC,
  enter,
  follow,
  painted,
  paste,
  sandbox,
  record,
  memory,
  sleep,
  source,
  join,
  writeFile,
} from "./probe.mjs"

const sizes = [32, 128, 256, 512, 1024]
const examples = sizes.map((k) => source(k, k * 1024))
await sandbox(
  async (ui, box) => {
    await action(ui, alt, (s) => tree(s) && s.includes("1/10"))
    for (const [j, k] of sizes.entries()) {
      await sleep(150)
      const begin = performance.now()
      const raw = await action(ui, "j" + enter, (s) => s.includes(examples[j].first))
      await follow(ui, painted(ui, k))
      const color = performance.now() - begin
      const lines = examples[j].text.split("\n")
      const end = (s) => s.includes(lines.length + ":1/" + lines.length) && s.includes(lines.at(-2))
      const start = (s) => s.includes(" 1:1/" + lines.length) && s.includes(examples[j].first)
      // Distinguish a coloured first viewport from a fully highlighted file.
      await action(ui, "G", end)
      const endText = performance.now() - begin
      await follow(ui, (s) => end(s) && ui.colors(lines.at(-2)) >= 3)
      const endColor = performance.now() - begin
      await action(ui, "gg", (s) => start(s) && painted(ui, k)(s))
      record("size", k, { raw, color, endText, endColor, lines: lines.length, ...memory(ui) })
      if (memory(ui).rss > 1400) throw Error("Stopped at the 1.4 GiB per-client safety limit")
      const trials = k === 32 || k === 1024 ? N : 1
      for (let i = 1; i <= trials; i++) {
        const bottom = await action(ui, "G", end)
        const top = await action(ui, "gg", start)
        await action(ui, "/", /Start typing to search/)
        const find = await action(ui, paste("sample" + k + "("), /1 matches/)
        await action(ui, ctrlC, (s) => !s.includes("Find in file"))
        const select = await action(ui, "Vj", (s) => s.includes("VISUAL LINE") && s.includes(" 2:1/"))
        const copy = await action(
          ui,
          "y",
          (s) => !s.includes("VISUAL LINE") && s.includes("Copied to clipboard"),
        )
        assert.equal(await box.read("clipboard"), lines.slice(0, 2).join("\n") + "\n")
        await action(ui, "gg", start)
        record("reader." + k, i, { bottom, top, find, select, copy, ...memory(ui) })
      }
      await action(ui, "\x1b[Z", /\bTREE\b/)
    }
    const long = await action(ui, "j" + enter, /Line too long for preview/)
    await action(ui, "\x1b[Z", /\bTREE\b/)
    const binary = await action(ui, "j" + enter, /Binary file/)
    const exit = await action(ui, esc, chat)
    record("guards", 1, { long, binary, exit, ...memory(ui) })
  },
  async (box) => {
    for (const [i, s] of examples.entries()) await writeFile(join(box.root, "doc" + i + ".ts"), s.text)
    await writeFile(join(box.root, "doc5.ts"), "x".repeat(900000))
    await writeFile(join(box.root, "doc6.bin"), Buffer.alloc(2 * 1024 * 1024))
  },
)
