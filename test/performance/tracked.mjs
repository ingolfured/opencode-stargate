import { execFile } from "node:child_process"
import { promisify } from "node:util"
import {
  N,
  action,
  alt,
  chat,
  esc,
  follow,
  join,
  memory,
  record,
  sandbox,
  sleep,
  tree,
  writeFile,
} from "./probe.mjs"
import { shape, prepare } from "./project.mjs"

const exec = promisify(execFile)
async function setup(box) {
  if (shape !== "deep") throw Error("Set SHAPE=deep")
  await prepare(box, true)
  const git = (...args) => exec("git", args, { cwd: box.root, env: box.env })
  await git("init", "-q", "-b", "main")
  await git("add", ".")
  await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture")
  await git("init", "--bare", "-q", join(box.home, "origin"))
  await git("remote", "add", "origin", join(box.home, "origin"))
  for (let i = 0; i < 7; i++)
    await writeFile(
      join(box.root, "pkg0/src/area0/sub/feature0/lib/files/item0000" + i + ".ts"),
      "export const changed = 1\n",
    )
  // Only count the plugin's command signature. Exclude native OpenCode git activity.
  await writeFile(
    join(box.home, "bin", "git"),
    '#!/bin/sh\nPATH="${PATH#*:}"\ncase "$*" in "--literal-pathspecs -c core.fsmonitor=false -c core.hooksPath=/dev/null "*) echo "$*" >> "$HOME/stargate-git";; esac\nexec git "$@"\n',
    { mode: 0o755 },
  )
  await writeFile(join(box.home, "stargate-git"), "")
}

await sandbox(async (ui, box) => {
  const calls = async () => (await box.read("stargate-git")).trim().split("\n").filter(Boolean)
  for (let i = 1; i <= N; i++) {
    const before = (await calls()).length
    const t = performance.now()
    const first = await action(ui, alt, (s) => tree(s) && s.includes("1/10"))
    const move = await action(ui, "j", /2\/10/)
    await action(ui, "k", /\b1\/10/)
    await follow(ui, (s) => s.includes("Fetched"))
    const done = performance.now() - t
    const commands = (await calls()).slice(before)
    if (!commands.some((line) => line.includes(" status "))) throw Error("Missed Git status · check observer")
    const close = await action(ui, esc, chat)
    record("tracked", i, {
      first,
      move,
      done,
      close,
      processes: commands.length,
      statuses: commands.filter((l) => l.includes(" status ")).length,
      fetches: commands.filter((l) => l.includes(" fetch ")).length,
      ...memory(ui),
    })
    await sleep(80)
  }
}, setup)
