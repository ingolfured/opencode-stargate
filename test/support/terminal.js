import { spawn } from "node:child_process"
import { mkdir, writeFile, copyFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { setTimeout as sleep } from "node:timers/promises"
import xterm from "@xterm/headless"
import { tempDirectory } from "./temp.js"
import { installArchive } from "../../scripts/pack.mjs"

export const sample = [
  "export function greet(name: string) {",
  '  return "Welcome " + name',
  "}",
  "// Stargate",
  ...Array.from({ length: 120 }, (_, i) => "const value" + i + " = " + i),
]
export async function fixture(t, { receiver = false, external = false, startHome = false } = {}) {
  const disposers = []
  const home = await tempDirectory(t, disposers)
  const { dir } = await installArchive(home, process.env.STARGATE_ARCHIVE)
  const root = join(home, "sample")
  const src = join(root, "src")
  const bin = join(home, "bin")
  const cfg = join(home, "config", "opencode")
  for (const path of [src, bin, cfg]) await mkdir(path, { recursive: true })
  const file = join(src, "greet.ts")
  await writeFile(file, sample.join("\n") + "\n")
  await writeFile(join(root, "plan.md"), "# Agenda\n")
  await writeFile(join(root, "helper.py"), "def helper():\n    return 42\n")
  await writeFile(join(bin, "wl-copy"), '#!/bin/sh\ncat > "$HOME/clipboard"\n', { mode: 0o755 })
  await writeFile(join(bin, "wl-paste"), '#!/bin/sh\ncat "$HOME/clipboard"\n', { mode: 0o755 })
  async function plugin(name) {
    const path = join(home, name)
    await mkdir(path)
    await writeFile(
      join(path, "package.json"),
      JSON.stringify({ name: "test-" + name, type: "module", exports: { "./tui": "./tui.js" } }),
    )
    await copyFile(new URL("./" + name + ".js", import.meta.url), join(path, "tui.js"))
    return path
  }
  const plugins = [
    { package: receiver ? await plugin("receiver") : dir, options: { embeddedVim: !external } },
  ]
  if (!startHome) plugins.push({ package: await plugin("seed") })
  await writeFile(join(cfg, "cli.json"), JSON.stringify({ theme: { name: "aura" }, plugins }))
  const env = terminalEnv(home, bin)
  return { home, root, file, env, startHome, disposers, read: (name) => readFile(join(home, name), "utf8") }
}

export function terminalEnv(home, bin) {
  return {
    HOME: home,
    USER: "tester",
    SHELL: "/bin/sh",
    LANG: "C.UTF-8",
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"),
    PATH: bin + ":" + process.env.PATH,
    WAYLAND_DISPLAY: "test-display",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "true",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: home,
  }
}

export async function terminal(t, project, cols = 108, rows = 28) {
  const term = new xterm.Terminal({ cols, rows, allowProposedApi: true })
  let visible = false
  for (const final of ["h", "l"]) {
    term.parser.registerCsiHandler({ prefix: "?", final }, (params) => {
      if (params.includes(25)) visible = final === "h"
      return false
    })
  }
  function cursor() {
    const { cursorX: x, cursorY: y } = term.buffer.active
    return { visible, x, y }
  }
  function background(text) {
    const line = screen()
      .split("\n")
      .findIndex((s) => s.includes(text))
    const b = term.buffer.active
    const row = b.getLine(b.viewportY + line)
    return line < 0 ? undefined : row.getCell(row.translateToString(true).indexOf(text)).getBgColor()
  }
  const driver = fileURLToPath(new URL("./terminal_driver.py", import.meta.url))
  const run = String(project.disposers.length + 1)
  const child = spawn("python3", ["-I", driver, String(cols), String(rows)], {
    cwd: project.root,
    env: { ...project.env, STARGATE_RUN: run },
  })
  const done = new Promise((resolve) => child.once("close", resolve))
  let stopped = false,
    diagnostics = ""
  const tell = (event) => {
    if (!stopped && child.stdin.writable) child.stdin.write(JSON.stringify(event) + "\n")
  }
  const key = (keys) => tell({ keys })
  child.stderr.on("data", (s) => {
    diagnostics += s.toString()
  })
  const frames = new Set()
  child.stdout.on("data", (bytes) =>
    term.write(bytes, () => {
      for (const observe of frames) observe()
    }),
  )
  child.stdin.on("error", (err) => {
    if (!stopped) diagnostics += err.message
  })
  term.onData(key)
  const stop = async () => {
    if (stopped) return
    stopped = true
    child.stdin.end()
    const timer = setTimeout(() => child.kill("SIGTERM"), 2500)
    await done
    clearTimeout(timer)
    term.dispose()
  }
  project.disposers.push(stop)
  function screen() {
    const b = term.buffer.active
    return Array.from(
      { length: term.rows },
      (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? "",
    ).join("\n")
  }
  async function until(pattern, timeout = 6500) {
    const match = typeof pattern === "function" ? pattern : (text) => pattern.test(text)
    const deadline = performance.now() + timeout
    while (performance.now() < deadline && child.exitCode == null) {
      if (match(screen())) return
      await sleep(25)
    }
    throw Error("Expected " + pattern + "\n" + screen() + "\n" + diagnostics.slice(-500))
  }
  async function press(keys, expect) {
    key(keys)
    await until(expect)
  }
  function resize(cols, rows) {
    term.resize(cols, rows)
    tell({ cols, rows })
  }
  function colors(text) {
    const line = screen()
      .split("\n")
      .findIndex((s) => s.includes(text))
    if (line < 0) return 0
    const b = term.buffer.active,
      l = b.getLine(b.viewportY + line)
    const start = l.translateToString(true).indexOf(text)
    const values = new Set()
    for (let i = start; i < start + text.length; i++) values.add(l.getCell(i).getFgColor())
    return values.size
  }
  await until((s) => s.includes(project.startHome ? "Ask anything" : "Stargate sandbox " + run), 20000)
  function onFrame(observer) {
    frames.add(observer)
    return () => frames.delete(observer)
  }
  function hasPixel(rgb) {
    const b = term.buffer.active
    const cell = b.getLine(b.viewportY + Math.floor(term.rows / 2))?.getCell(Math.floor(term.cols * 0.65))
    return cell?.getBgColor() === rgb || cell?.getFgColor() === rgb
  }
  return {
    cursor,
    background,
    hasPixel,
    press,
    until,
    screen,
    key,
    resize,
    colors,
    stop,
    onFrame,
    driverPID: child.pid,
  }
}
