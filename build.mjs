import { transformFileAsync } from "@babel/core"
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises"

// Finish compiling before touching the active preview. Leave unchanged files alone
// so running verification doesn't trigger a reload in a developer's OpenCode.
const output = new Map()
for (const name of (await readdir("src")).sort()) {
  if (!/\.tsx?$/.test(name)) continue
  const { code } = await transformFileAsync("src/" + name, {
    babelrc: false,
    comments: false,
    configFile: false,
    presets: [["solid", { moduleName: "@opentui/solid", generate: "universal" }], "@babel/preset-typescript"],
  })
  output.set(name.replace(/\.tsx?$/, ".js"), code + "\n")
}
await mkdir("dist", { recursive: true })
for (const [name, code] of output) {
  const target = "dist/" + name
  const current = await readFile(target, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
  if (current === code) continue
  const temp = target + "." + process.pid + ".tmp"
  await writeFile(temp, code)
  await rename(temp, target)
}
for (const file of await readdir("dist")) {
  if (file.endsWith(".js") && !output.has(file)) await unlink("dist/" + file)
}
