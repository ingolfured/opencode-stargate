import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdir, readFile } from "node:fs/promises"
import {
  N,
  action,
  follow,
  alt,
  esc,
  ctrlC,
  chat,
  join,
  tab,
  memory,
  record,
  sandbox,
  sleep,
  tree,
  writeFile,
  source,
  painted,
  addFiles,
} from "./probe.mjs"

const exec = promisify(execFile)
async function setup(box) {
  await addFiles(box)
  await mkdir(join(box.root, "tools"))
  const git = (...args) => exec("git", args, { cwd: box.root, env: { ...box.env, PATH: process.env.PATH } })
  await git("init", "-q", "-b", "main")
  await git("add", ".")
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "sample")
  await git("init", "--bare", "-q", join(box.home, "origin"))
  await git("remote", "add", "origin", join(box.home, "origin"))
  await writeFile(
    join(box.home, "bin", "git"),
    '#!/bin/sh\nPATH="${PATH#*:}"\necho "$$ $*" >> "$HOME/git-calls"\ncase " $* " in *" fetch "*) if mkdir "$HOME/first-fetch" 2>/dev/null; then sleep 6; fi;; esac\nexec git "$@"\n',
    { mode: 0o755 },
  )
}
await sandbox(async (ui, box) => {
  if (N % 2 !== 0 || N > 32 || N < 2) throw Error("Use an even SAMPLES between 2 and 32")
  const base = memory(ui)
  // Native typing establishes the performance floor of the host and harness.
  for (let i = 1; i <= N; i++) {
    const typed = await action(ui, "z", (s) => /┃\s+z/.test(s))
    const erased = await action(ui, "\x7f", (s) => !/┃\s+z/.test(s))
    record("native", i, { typed, erased })
  }
  const t = performance.now()
  const opened = await action(ui, alt, (s) => tree(s) && s.includes("1/36"))
  const fetch = (s) => s.includes("Fetching")
  if (!fetch(ui.screen())) await action(ui, "", fetch)
  const started = performance.now() - t
  for (let i = 1; i <= N; i++) {
    const moved = await action(ui, i % 2 ? "j" : "k", (s) => s.includes(i % 2 ? "2/36" : "1/36"))
    record("slowgit", i, { moved, fetching: fetch(ui.screen()) })
  }
  const calls = async () => (await readFile(join(box.home, "git-calls"), "utf8")).trim().split("\n")
  const during = (await calls()).length
  await action(ui, "", /Fetched/, 12000)
  record("git", 1, {
    opened,
    started,
    done: performance.now() - t,
    processesBefore: during,
    processesAfter: (await calls()).length,
    gitCalls: (await calls()).filter((l) => l.includes("core.fsmonitor=false")).length,
    baseRSS: base.rss,
    ...memory(ui),
  })
  for (let i = 1; i <= N; i++) {
    const moved = await action(ui, i % 2 ? "j" : "k", (s) => s.includes(i % 2 ? "2/36" : "1/36"))
    record("idle", i, { moved })
  }
  await action(ui, "j", /2\/36/)
  // First move into doc000, then touch one uncached file per event.
  for (let i = 1; i <= N; i++) {
    const start = performance.now()
    const highlight = await action(ui, "j", (s) => s.includes(i + 2 + "/36"))
    const ready = painted(ui, i - 1)
    if (!ready(ui.screen())) await action(ui, "", ready)
    record("uncached", i, { highlight, preview: performance.now() - start })
  }
  await action(ui, "gg", /\b1\/36/)
  for (let i = 1; i <= N; i++) {
    await action(ui, "G", /36\/36/)
    const target = i - 1
    const n = target + 3
    const keys = String(36 - n) + "k"
    const start = performance.now()
    await action(ui, keys + tab, painted(ui, target))
    const landed = performance.now() - start
    await action(ui, "\x1b[Z", (s) => tree(s))
    record("focusReader", i, {
      landed,
      correct:
        ui.screen().includes("doc" + String(target).padStart(3, "0") + ".ts") &&
        ui.screen().includes(source(target, 100).first),
    })
  }
  const homeKey = await action(ui, "gg", /\b1\/36/)
  const inactive = await action(ui, esc, chat)
  record("navigation", 1, { homeKey, inactive, ...memory(ui) })
  for (let i = 1; i <= N; i++) {
    const open = await action(ui, alt, (s) => tree(s) && s.includes("1/36"))
    await follow(ui, (s) => s.includes("Fetched") && s.includes("sample" + (N - 1) + "("))
    const help = await action(ui, "?", /SHORTCUTS/)
    const back = await action(ui, ctrlC, (s) => !s.includes("SHORTCUTS") && tree(s))
    const close = await action(ui, esc, chat)
    await sleep(50)
    const all = await calls()
    record("cycles", i, {
      open,
      help,
      back,
      close,
      fetches: all.filter((line) => line.includes(" fetch ")).length,
      ...memory(ui),
    })
  }
  await sleep(1500)
  record("cycles.end", 1, memory(ui))
}, setup)
