import {
  N,
  action,
  alt,
  enter,
  follow,
  join,
  memory,
  painted,
  record,
  sandbox,
  source,
  tree,
  writeFile,
} from "./probe.mjs"

const batch = 5
for (let first = 1; first <= N; first += batch) {
  const count = Math.min(batch, N - first + 1)
  const files = Array.from({ length: count }, (_, i) => source(first + i, 1024 * 1024))
  await sandbox(
    async (ui) => {
      await action(ui, alt, (s) => tree(s) && s.includes("1/" + (count + 3)))
      for (const [index, file] of files.entries()) {
        const id = first + index
        const lines = file.text.split("\n")
        const lastToken = lines.at(-2)
        const start = performance.now()
        const text = await action(ui, "j" + enter, (s) => s.includes(file.first))
        await follow(ui, painted(ui, id))
        const firstColour = performance.now() - start
        const jump = performance.now()
        const bottom = (s) => s.includes(lines.length + ":1/" + lines.length) && s.includes(lastToken)
        const jumpText = await action(ui, "G", bottom)
        await follow(ui, (s) => bottom(s) && ui.colors(lastToken) >= 3)
        const jumpColour = performance.now() - jump
        const lastColour = performance.now() - start
        const usage = memory(ui)
        record("largePreview", id, { text, firstColour, jumpText, jumpColour, lastColour, ...usage })
        if (usage.rss > 1400) throw Error("Large preview reached the 1.4 GiB client safety limit")
        await action(ui, "\x1b[Z", /\bTREE\b/)
      }
    },
    async (box) => {
      for (const [index, file] of files.entries()) {
        await writeFile(join(box.root, "doc" + index + ".ts"), file.text)
      }
    },
  )
}
