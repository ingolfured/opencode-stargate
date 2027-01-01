import { readFile } from "node:fs/promises"
import { posix } from "node:path"
import { pathToFileURL } from "node:url"
import { parseSync, types as t } from "@babel/core"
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

// Scan the source before Babel erases type-only imports. TypeScript 7 no
// longer exposes preProcessFile, so use the parser already in the build.
function imports(source, jsx) {
  const ast = parseSync(source, {
    configFile: false,
    babelrc: false,
    parserOpts: { plugins: jsx ? ["typescript", "jsx"] : ["typescript"], createImportExpressions: true },
  })
  const paths = new Set()
  t.traverseFast(ast, (node) => {
    // Static imports, re-exports and dynamic imports all have a source.
    let ref = node.source
    if (t.isTSImportType(node)) ref = node.argument
    if (t.isTSExternalModuleReference(node)) ref = node.expression
    if (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: "require" })) ref = node.arguments[0]
    if (t.isStringLiteral(ref)) paths.add(ref.value)
    if (t.isTemplateLiteral(ref) && !ref.expressions.length) paths.add(ref.quasis[0].value.cooked)
  })
  return paths
}

export function checkModules(sources, jsx = new Set()) {
  const visiting = new Set()
  const done = new Set()
  function visit(file) {
    if (done.has(file)) return
    if (visiting.has(file)) throw Error("Circular import: " + [...visiting, file].join(" -> "))
    const owner = file.split("/")[0]
    if (!allowed.has(owner)) throw Error("Unknown source module: " + file)
    visiting.add(file)
    for (const fileName of imports(sources.get(file), jsx.has(file))) {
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
  const jsx = new Set()
  for (const path of await files("src", /\.tsx?$/)) {
    const output = path.replace(/\.tsx?$/, ".js")
    if (sources.has(output)) throw Error("Duplicate output: " + output)
    if (path.endsWith(".tsx")) jsx.add(output)
    sources.set(output, await readFile("src/" + path, "utf8"))
  }
  checkModules(sources, jsx)
  console.log("Checked module boundaries and cycles in", sources.size, "source files")
}
