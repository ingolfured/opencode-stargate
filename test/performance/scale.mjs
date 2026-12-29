import { readFileSync } from "node:fs"
import { shape, prepare } from "./project.mjs"
import {
  N,
  alt,
  esc,
  chat,
  tree,
  action,
  sandbox,
  record,
  memory,
  sleep,
  join,
  ctrlP,
  ctrlC,
  enter,
  paste,
  follow,
} from "./probe.mjs"

await sandbox(async (ui, box) => {
  const launches = () =>
    readFileSync(join(box.home, "rg.log"), "utf8").trim().split("\n").filter(Boolean).length
  const startRows = shape === "flat" ? /item\d{5}\.ts/ : /pkg0/
  const fullRows = shape === "flat" ? /\/100000\b/ : /\/10\b/
  const open = async () => {
    const t = performance.now()
    const first = await action(ui, alt, (s) => tree(s) && startRows.test(s))
    await follow(ui, (s) => fullRows.test(s))
    return { first, complete: performance.now() - t }
  }
  const initial = memory(ui)
  const firstOpen = await open()
  await sleep(150)
  record(shape + ".initial", 1, { ...firstOpen, baseRSS: initial.rss, ...memory(ui), launches: launches() })
  const filePicker = () => action(ui, ctrlP, /Start typing to search/)
  const grepPicker = () => action(ui, ":grep" + enter, /Start typing to search/)
  const back = () =>
    action(ui, ctrlC, (s) => tree(s) && !s.includes("Find files") && !s.includes("Find text"))
  // Check the inside of the 90%-width picker, excluding the tree behind its border.
  const page = (s) => {
    const lines = s.split("\n")
    const row = lines.findIndex((line) => line.includes("Find files"))
    if (row < 0) return false
    const hits = lines.slice(row + 3, row + 12).map((line) => line.slice(8, 110))
    return hits.length === 9 && hits[0].includes("▸ ") && hits.every((line) => /item\d{5}\.ts/.test(line))
  }
  const ranked = (s) => s.includes("Top 500 of 100000")
  await filePicker()
  const coldStart = performance.now()
  const cold = await action(ui, paste("item"), page, 25000)
  const early = !ranked(ui.screen())
  await follow(ui, ranked)
  record(shape + ".coldSearch", 1, { first: cold, complete: performance.now() - coldStart, early })
  await back()
  for (let i = 1; i <= N; i++) {
    const before = launches()
    const picker = await filePicker()
    const start = performance.now()
    const first = await action(ui, paste("item"), page, 25000)
    const partial = !ranked(ui.screen())
    await follow(ui, ranked)
    const complete = performance.now() - start
    const dismiss = await back()
    await filePicker()
    const exact = await action(
      ui,
      paste("item99999"),
      (s) => s.includes("item99999.ts") && s.includes("1 result"),
    )
    await back()
    await filePicker()
    ui.key(paste("item"))
    await sleep(25)
    const cancel = await back()
    await sleep(60)
    const stale = !tree(ui.screen()) || ui.screen().includes("Find files")
    let filter
    if (shape === "flat") {
      await action(ui, "/", /Start typing to search/)
      filter = await action(ui, paste("item99999"), /1 matches/)
      await back()
    }
    record(shape + ".fuzzy", i, {
      picker,
      partial,
      first,
      complete,
      dismiss,
      exact,
      cancel,
      stale,
      filter,
      launches: launches() - before,
      ...memory(ui),
    })
  }
  for (let i = 1; i <= N; i++) {
    const before = launches()
    await grepPicker()
    const broad = await action(ui, paste("Strata"), /Limit reached/, 30000)
    await back()
    await grepPicker()
    const single = await action(
      ui,
      paste("Strata99999"),
      (s) => s.includes("1 result") && s.includes("item99999.ts"),
      30000,
    )
    await back()
    await grepPicker()
    ui.key(paste("AbsentFromProject"))
    await sleep(25)
    const cancel = await back()
    await sleep(60)
    record(shape + ".grep", i, {
      broad,
      single,
      cancel,
      stale: !tree(ui.screen()),
      launches: launches() - before,
      ...memory(ui),
    })
  }
  for (let i = 1; i <= N; i++) {
    const close = await action(ui, esc, chat)
    await sleep(75)
    const base = memory(ui)
    const next = await open()
    await sleep(40)
    record(shape + ".reopen", i, { close, ...next, closedRSS: base.rss, ...memory(ui) })
    if (memory(ui).rss > 1400) throw Error("Stopped at the 1.4 GiB per-client safety limit")
  }
  await action(ui, esc, chat)
  await sleep(500)
  record(shape + ".end", 1, { ...memory(ui), launches: launches() })
}, prepare)
