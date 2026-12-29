import { readdir } from "node:fs/promises"
import { spawn } from "node:child_process"
const mode = process.argv[2] ?? "all"
const suites = ["unit", "integration"]
const args = ["--conditions=browser", "--test", "--experimental-test-isolation=none", "--test-timeout=20000"]
// Cover the shared logic here. The Solid views and Vim adapter run in the
// real OpenCode process, which uses Bun and cannot emit Node V8 coverage.
if (mode === "coverage") {
  args.push(
    "--experimental-test-coverage",
    "--test-coverage-include=dist/*.js",
    ...["tui", "vim", "explorer", "review-panel", "review-notes"].map(
      (name) => "--test-coverage-exclude=dist/" + name + ".js",
    ),
    "--test-coverage-lines=95",
    "--test-coverage-functions=90",
    "--test-coverage-branches=85",
  )
}
if (!["all", "coverage", ...suites].includes(mode)) throw Error("Unknown suite: " + mode)
for (const suite of suites.includes(mode) ? [mode] : suites) {
  const dir = "test/" + suite
  const entries = (await readdir(dir)).filter((p) => p.endsWith(".test.js")).sort()
  if (!entries.length) throw Error("Empty test suite: " + dir)
  args.push(...entries.map((file) => dir + "/" + file))
}
const tests = spawn(process.execPath, args, { stdio: "inherit" })
tests.on("exit", (code) => {
  process.exitCode = code ?? 1
})
