import { fixture, terminal } from "../support/terminal.js"
import { readFileSync, appendFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { writeFile } from "node:fs/promises"

export { sleep, join, writeFile }
export const N = Number(process.env.SAMPLES || 30)
export const alt = "\x1be",
  esc = "\x1b",
  ctrlP = "\x10",
  ctrlC = "\x03",
  tab = "\t",
  enter = "\r"
export const chat = (s) => s.includes("Stargate sandbox") && !s.includes("STARGATE")
export const tree = (s) => /TREE\s+Enter (?:Open|Edit)/.test(s)
export const paste = (text) => "\x1b[200~" + text + "\x1b[201~"

export function record(suite, i, metrics) {
  const row = { suite, i, ...metrics }
  const json = JSON.stringify(row, (_, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v))
  if (process.env.RESULTS) appendFileSync(process.env.RESULTS, json + "\n")
  console.log(json)
}

// PTY delivery through decoded terminal output, with no polling interval.
// Set the listener before injecting the key, and evaluate only after a write.
export function action(ui, keys, predicate, timeout = 12000) {
  const start = performance.now()
  const match = typeof predicate === "function" ? predicate : (s) => predicate.test(s)
  return new Promise((resolve, reject) => {
    const off = ui.onFrame(() => {
      const end = performance.now()
      if (!match(ui.screen())) return
      off()
      clearTimeout(timer)
      resolve(end - start)
    })
    const timer = setTimeout(() => {
      off()
      reject(Error("Timed out waiting for " + predicate + "\n" + ui.screen()))
    }, timeout)
    if (keys) ui.key(keys)
  })
}
export async function follow(ui, match) {
  if (match(ui.screen())) return 0
  return action(ui, "", match)
}
export function source(i, bytes = 32768) {
  const first = "export function sample" + i + "(name: string) {"
  const body = [first, '  return "Hello " + name', "}"]
  for (let line = 0; line < bytes / 16; line++)
    body.push("export const value" + line + " = " + line + " // sample " + i)
  return { first, text: body.join("\n").slice(0, bytes) }
}
export function memory(ui) {
  const read = (file) => readFileSync(file, "utf8")
  const pid = read("/proc/" + ui.driverPID + "/task/" + ui.driverPID + "/children")
    .trim()
    .split(" ")[0]
  const status = read("/proc/" + pid + "/status")
  const value = (key) => Number(status.match(new RegExp(key + ":\\s+(\\d+)"))[1])
  return {
    rss: value("VmRSS") / 1024,
    peak: value("VmHWM") / 1024,
    threads: value("Threads"),
    fds: readdirSync("/proc/" + pid + "/fd").length,
  }
}

export async function sandbox(run, prepare = async () => {}, options = {}) {
  const tasks = []
  const context = {
    after(fn) {
      tasks.push(fn)
    },
  }
  try {
    const box = await fixture(context, options)
    await prepare(box)
    const ui = await terminal(context, box, 120, 32)
    await sleep(120)
    return await run(ui, box)
  } finally {
    for (const cleanup of tasks) await cleanup()
  }
}
export async function addFiles(box, count = 32) {
  for (let i = 0; i < count; i++)
    await writeFile(join(box.root, "doc" + String(i).padStart(3, "0") + ".ts"), source(i).text)
}
export function painted(ui, i) {
  const first = source(i, 100).first
  return (s) => s.includes(first) && ui.colors(first) >= 3
}
