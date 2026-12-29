import {
  N,
  action,
  alt,
  enter,
  follow,
  join,
  memory,
  record,
  sandbox,
  source,
  tree,
  writeFile,
} from "./probe.mjs"

const batch = 5
for (let first = 1; first <= N; first += batch) {
  const files = Array.from({ length: Math.min(batch, N - first + 1) }, (_, i) =>
    source(first + i, 1024 * 1024),
  )
  await sandbox(
    async (ui) => {
      await action(ui, alt, (s) => tree(s) && s.includes("1/" + (2 * files.length + 3)))
      for (const [index, file] of files.entries()) {
        const lines = file.text.split("\n")
        const lastToken = lines.at(-2)
        const last = (s) => s.includes(lastToken) && ui.colors(lastToken) >= 3
        await action(ui, "j" + enter, (s) => s.includes(file.first))
        await action(ui, "G", (s) => s.includes(lastToken))
        await follow(ui, last)
        await action(ui, "\x1b[Z", tree)
        await action(ui, "j" + enter, (s) => s.includes("small marker"))
        await action(ui, "\x1b[Z", tree)
        const start = performance.now()
        await action(ui, "k" + enter, (s) => s.includes(file.first))
        await action(ui, "G", (s) => s.includes(lastToken))
        await follow(ui, last)
        const revisit = performance.now() - start
        record("largeRevisit", first + index, { revisit, ...memory(ui) })
        await action(ui, "\x1b[Z", tree)
        await action(ui, "j", (s) => s.includes((index + 1) * 2 + 1 + "/"))
      }
    },
    async (box) => {
      for (const [index, file] of files.entries()) {
        await writeFile(join(box.root, "doc" + index + "a.ts"), file.text)
        await writeFile(join(box.root, "doc" + index + "b.txt"), "small marker\n")
      }
    },
  )
}
