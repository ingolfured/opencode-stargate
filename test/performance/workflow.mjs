import assert from "node:assert/strict"
import {
  N,
  action,
  alt,
  chat,
  ctrlP,
  enter,
  esc,
  memory,
  paste,
  record,
  sandbox,
  tab,
  tree,
} from "./probe.mjs"
import { sample } from "../support/terminal.js"
const highlighted = (ui) => (s) => s.includes(sample[0]) && ui.colors(sample[0]) >= 3 && /\bREADER\b/.test(s)

await sandbox(
  async (ui, box) => {
    await action(ui, alt, tree)
    await action(ui, ctrlP, /Start typing/)
    await action(ui, paste("gts"), /1 result/)
    await action(ui, tab, highlighted(ui))
    await action(ui, "\x1b[Z", tree)
    for (let i = 1; i <= N; i++) {
      const launch = await action(
        ui,
        enter,
        (s) => s.includes("VIM") && s.includes("greet(name: string)") && !s.includes("typescript  1:1"),
      )
      const back = await action(
        ui,
        ":q" + enter,
        (s) => s.includes("▸ FILES") && s.includes(sample[0]) && ui.colors(sample[0]) >= 3,
      )
      record("vim", i, { launch, back, ...memory(ui) })
    }
    await action(ui, esc, chat)
    for (let i = 1; i <= N; i++) {
      await action(ui, alt, (s) => tree(s) && s.includes(sample[0]))
      const read = await action(ui, tab, highlighted(ui))
      await action(ui, "ggVj", (s) => s.includes("VISUAL LINE") && s.includes(" 2:1/124"))
      await action(ui, "y", /Copied to clipboard/)
      const focus = await action(ui, tab, /PROMPT\s+Enter Send/)
      const pasted = await action(ui, "\x16", (s) => s.split("Welcome").length === 3)
      if (i === 1) await action(ui, enter, /Delivery unconfirmed/)
      const submit = await action(ui, enter, chat)
      const payload = JSON.parse((await box.read("outbox")).trim().split("\n").at(-1))
      assert.equal(payload.active, payload.sessionID)
      assert.equal(payload.text.trim(), sample.slice(0, 2).join("\n"))
      record("handOff", i, { read, focus, pasted, submit, ...memory(ui) })
    }
  },
  undefined,
  { receiver: true },
)
