import {
  N,
  action,
  alt,
  chat,
  enter,
  esc,
  follow,
  join,
  memory,
  painted,
  record,
  sandbox,
  sleep,
  source,
  tree,
  writeFile,
} from "./probe.mjs"
await sandbox(
  async (ui) => {
    await action(ui, alt, (s) => tree(s) && s.includes("1/" + (2 * N + 3)))
    for (let i = 1; i <= N; i++) {
      const big = source(1000 + i, 100).first
      const large = await action(ui, "j" + enter, (s) => s.includes(big))
      await action(ui, "\x1b[Z", tree)
      const pending = ui.colors(big) < 3
      const begin = performance.now()
      const text = await action(ui, "j" + enter, (s) => s.includes("function sample" + i + "("))
      const correct = painted(ui, i)
      await follow(ui, correct)
      const color = performance.now() - begin
      await sleep(100)
      const stale = !correct(ui.screen()) || ui.screen().includes(big)
      await action(ui, "\x1b[Z", tree)
      const mem = memory(ui)
      record("skip", i, { large, pending, text, color, stale, ...mem })
      if (mem.rss > 1400) throw Error("Stopped at the 1.4 GiB per-client safety limit")
    }
    const close = await action(ui, esc, chat)
    await sleep(1500)
    record("skip.end", 1, { close, ...memory(ui) })
  },
  async (box) => {
    for (let i = 1; i <= N; i++) {
      const prefix = "doc" + String(i).padStart(3, "0")
      await writeFile(join(box.root, prefix + "a.ts"), source(1000 + i, 512 * 1024).text)
      await writeFile(join(box.root, prefix + "b.ts"), source(i).text)
    }
  },
)
