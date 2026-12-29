import { N, action, alt, ctrlC, enter, follow, paste, record, sandbox, tree } from "./probe.mjs"
import { prepare, shape } from "./project.mjs"

await sandbox(async (ui) => {
  await action(ui, alt, (s) => tree(s) && (shape === "flat" ? /\/100000\b/ : /\/10\b/).test(s))
  for (let i = 1; i <= N; i++) {
    const open = () => action(ui, ":grep" + enter, /Start typing to search/)
    const back = () => action(ui, ctrlC, (s) => tree(s) && !s.includes("Find text"))
    await open()
    const target = String((i * 3371) % 99999).padStart(5, "0")
    const started = performance.now()
    const first = await action(ui, paste("Strata" + target), new RegExp("item" + target + "\\.ts:1"))
    await follow(ui, (s) => /\b1 result\b/.test(s))
    const complete = performance.now() - started
    await back()
    await open()
    const broad = await action(ui, paste("Strata"), /Limit reached/)
    await back()
    record(shape + ".grepPreview", i, { first, complete, broad })
  }
}, prepare)
