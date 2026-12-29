import { readFileSync } from "node:fs"
import {
  N,
  action,
  alt,
  chat,
  ctrlC,
  ctrlP,
  esc,
  join,
  memory,
  paste,
  record,
  sandbox,
  sleep,
  tree,
} from "./probe.mjs"
import { shape, prepare } from "./project.mjs"

await sandbox(async (ui, box) => {
  const launches = () =>
    readFileSync(join(box.home, "rg.log"), "utf8").trim().split("\n").filter(Boolean).length
  const picker = () => action(ui, ctrlP, /Start typing to search/)
  const cancel = () => action(ui, ctrlC, (s) => tree(s) && !s.includes("Find files"))
  await action(ui, alt, (s) => tree(s) && (shape === "flat" ? /\/100000\b/ : /\/10\b/).test(s))
  await sleep(150)
  for (let i = 1; i <= N; i++) {
    await picker()
    const before = launches()
    const text = "item99999"
    let last = performance.now(),
      current = "",
      worstEcho = 0
    const started = last
    const observe = ui.onFrame(() => {
      if (current && ui.screen().includes("› " + current + "▏")) {
        worstEcho = Math.max(worstEcho, performance.now() - last)
        current = ""
      }
    })
    for (let j = 0; j < text.length - 1; j++) {
      current = text.slice(0, j + 1)
      last = performance.now()
      ui.key(text[j])
      await sleep(50)
    }
    const correct = (s) => s.includes("› " + text + "▏") && s.includes("1 result") && s.includes(text + ".ts")
    current = text
    last = performance.now()
    const result = await action(ui, text.at(-1), correct)
    observe()
    const total = performance.now() - started
    await sleep(90)
    const stale = !correct(ui.screen())
    await cancel()
    const scans = launches() - before
    await picker()
    ui.key(paste("item"))
    await sleep(70)
    const finished = ui.screen().includes("Top 500 of 100000")
    const lateCancel = await cancel()
    await sleep(60)
    record(shape + ".typing", i, {
      result,
      total,
      stale,
      scans,
      worstEcho,
      finished,
      lateCancel,
      ...memory(ui),
    })
  }
  await action(ui, esc, chat)
}, prepare)
