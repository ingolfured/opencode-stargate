import {
  N,
  alt,
  esc,
  chat,
  tree,
  action,
  sandbox,
  addFiles,
  painted,
  record,
  memory,
  sleep,
} from "./probe.mjs"

for (let i = 1; i <= N; i++)
  await sandbox(async (ui) => {
    const base = memory(ui)
    const ready = (s) => tree(s) && s.includes("doc000.ts") && s.includes("1/35")
    const cold = await action(ui, alt, ready)
    const firstPreview = await action(ui, "j", painted(ui, 0))
    await sleep(120)
    const nextPreview = await action(ui, "j", painted(ui, 1))
    await sleep(115)
    const cached = await action(ui, "k", painted(ui, 0))
    const close = await action(ui, esc, chat)
    await sleep(120)
    const start = performance.now()
    const reopen = await action(ui, alt, (s) => tree(s) && s.includes("2/35") && s.includes("doc000.ts"))
    const preview = painted(ui, 0)
    if (!preview(ui.screen())) await action(ui, "", preview)
    const restored = performance.now() - start
    const live = memory(ui)
    await action(ui, esc, chat)
    record("opens", i, {
      cold,
      firstPreview,
      nextPreview,
      cached,
      close,
      reopen,
      restored,
      baseRSS: base.rss,
      liveRSS: live.rss,
      peak: live.peak,
    })
  }, addFiles)
