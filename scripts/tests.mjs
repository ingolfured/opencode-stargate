import { files } from "./files.mjs"
import { spawn } from "node:child_process"
const mode = process.argv[2] ?? "all"
const suites = ["unit", "integration"]
const args = ["--test", "--experimental-test-isolation=none"]
if (mode === "e2e") args.push("--test-timeout=45000")
else args.push("--conditions=browser", "--test-timeout=20000")
// Cover the shared logic here. The Solid views and Vim adapter run in the
// real OpenCode process, which uses Bun and cannot emit Node V8 coverage.
if (mode === "coverage") {
  args.push(
    "--experimental-test-coverage",
    "--test-coverage-exclude=dist/common/peek.js",
    "--test-coverage-include=dist/**/*.js",
    ...[
      "tui",
      "explorer/vim",
      "explorer/workspace",
      "review/panel",
      "review/document",
      "review/picker",
      "review/login",
      "review/pages",
      "common/markdown",
      "common/prompt",
      "common/actions",
      "review/notes",
      "review/publish",
      "review/conversations",
    ].map((name) => "--test-coverage-exclude=dist/" + name + ".js"),
    "--test-coverage-exclude=dist/explorer/places.js",
    "--test-coverage-lines=95",
    "--test-coverage-functions=90",
    "--test-coverage-branches=85",
  )
}
if (!["all", "coverage", "e2e", ...suites].includes(mode)) throw Error("Unknown suite: " + mode)
for (const suite of mode === "all" || mode === "coverage" ? suites : [mode]) {
  const dir = "test/" + suite
  const entries = await files(dir, /\.test\.js$/)
  if (!entries.length) throw Error("Empty test suite: " + dir)
  args.push(...entries.map((file) => dir + "/" + file))
}
const tests = spawn(process.execPath, args, { stdio: "inherit" })
tests.on("exit", (code) => {
  process.exitCode = code ?? 1
})
