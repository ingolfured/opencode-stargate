import { readFile } from "node:fs/promises"
import { posix } from "node:path"
import { pathToFileURL } from "node:url"
import ts from "typescript"
import { files } from "./files.mjs"

// Only the OpenCode entry point assembles the two feature views.
const allowed = new Map([
  ["tui.js", ["common", "explorer", "review"]],
  ["explorer", ["common", "git"]],
  ["review", ["common", "git", "github"]],
  ["github", ["common", "git"]],
  ["git", ["common"]],
  ["common", []],
])

export function checkModules(sources) {
  const visiting = new Set()
  const done = new Set()
  function visit(file) {
    if (done.has(file)) return
    if (visiting.has(file)) throw Error("Circular import: " + [...visiting, file].join(" -> "))
    const owner = file.split("/")[0]
    if (!allowed.has(owner)) throw Error("Unknown source module: " + file)
    visiting.add(file)
    // Include type imports, re-exports and literal dynamic imports.
    for (const { fileName } of ts.preProcessFile(sources.get(file), true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue
      const target = posix.join(posix.dirname(file), fileName)
      const dependency = target.split("/")[0]
      if (owner !== dependency && !allowed.get(owner).includes(dependency))
        throw Error("Forbidden dependency: " + file + " -> " + target)
      if (!sources.has(target)) throw Error("Unknown import: " + file + " -> " + target)
      visit(target)
    }
    visiting.delete(file)
    done.add(file)
  }
  for (const file of sources.keys()) visit(file)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sources = new Map()
  for (const path of await files("src", /\.tsx?$/)) {
    const output = path.replace(/\.tsx?$/, ".js")
    if (sources.has(output)) throw Error("Duplicate output: " + output)
    sources.set(output, await readFile("src/" + path, "utf8"))
  }
  checkModules(sources)
  console.log("Checked module boundaries and cycles in", sources.size, "source files")
}
