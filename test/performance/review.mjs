import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"

const jobs = {
  opens: ["opens"],
  interaction: ["interaction"],
  reader: ["reader"],
  "large.preview": ["large-preview"],
  "large.input": ["large-input"],
  "large.revisit": ["large-revisit"],
  skip: ["skip"],
  workflow: ["workflow"],
  flat: ["scale", "flat"],
  deep: ["scale", "deep"],
  "flat.typing": ["typing", "flat"],
  "deep.typing": ["typing", "deep"],
  tracked: ["tracked", "deep"],
  "flat.grep.preview": ["grep-preview", "flat"],
  "deep.grep.preview": ["grep-preview", "deep"],
  "flat.pipeline": ["profile", "flat"],
  "deep.pipeline": ["profile", "deep"],
}

function run(names) {
  if (process.platform !== "linux") throw Error("The terminal and /proc measurements require Linux")
  for (const name of names) if (!Object.hasOwn(jobs, name)) throw Error("Unknown scenario " + name)
  const artifacts = resolve("artifacts")
  mkdirSync(artifacts, { recursive: true })
  const out = mkdtempSync(join(artifacts, "performance-"))
  const file = join(out, "samples.jsonl")
  console.log("Writing", file, "· temporary fixtures under", tmpdir())
  for (const name of new Set(names)) {
    console.log("Running", name)
    const [script, shape] = jobs[name]
    const child = spawnSync(
      process.execPath,
      ["--conditions=browser", "test/performance/" + script + ".mjs"],
      {
        env: { ...process.env, RESULTS: file, SAMPLES: "30", SHAPE: shape ?? "flat" },
        stdio: ["ignore", "ignore", "inherit"],
      },
    )
    if (child.error) throw child.error
    if (child.status !== 0) throw Error(name + " did not complete")
  }
  return file
}

function summarize(file) {
  const series = new Map()
  let wrong = 0
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const { suite, i, ...fields } = JSON.parse(line)
    if (fields.stale || fields.correct === false) wrong++
    for (const [metric, value] of Object.entries(fields)) {
      if (typeof value !== "number") continue
      const key = [suite, suite === "size" ? i : null, metric].filter(Boolean).join(".")
      if (!series.has(key)) series.set(key, [])
      series.get(key).push(value)
    }
  }
  const rows = ["metric,n,min,p50,p95,max"]
  for (const [key, samples] of series) {
    samples.sort((a, b) => a - b)
    const n = samples.length
    const percentile = (q) => (n >= 30 ? samples[Math.ceil(n * q) - 1] : "")
    rows.push([key, n, samples[0], percentile(0.5), percentile(0.95), samples.at(-1)].join(","))
  }
  const output = file + ".csv"
  writeFileSync(output, rows.join("\n") + "\n")
  console.log("Summary", output)
  if (wrong) throw Error(wrong + " incorrect or stale results. Inspect the raw samples.")
}

const args = process.argv.slice(2)
if (args[0] === "--summarize") summarize(args[1])
else summarize(run(args.length ? args : Object.keys(jobs)))
