import { test } from "node:test"
import { writeFile, mkdir, symlink } from "node:fs/promises"
import { join, resolve } from "node:path"
import assert from "node:assert/strict"
import { tempDirectory } from "../../support/temp.js"
import { env } from "../../support/env.js"
import { languageQuery, closeServers } from "../../../dist/common/lsp.js"

import { lookup } from "../../../dist/common/symbols.js"
const bin = process.env.STARGATE_LANGUAGE_TEST_BIN
test(
  "real language tools follow imports, references, hover and outline across TS, TSX and Python",
  { skip: !bin },
  async (t) => {
    const root = await tempDirectory(t)
    await mkdir(join(root, "node_modules"))
    await symlink(resolve("node_modules/typescript"), join(root, "node_modules", "typescript"), "dir")
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { jsx: "preserve", moduleResolution: "bundler", module: "esnext" },
        include: ["*.ts", "*.tsx"],
      }),
    )
    await writeFile(join(root, "lib.ts"), "export function plus(x: number) {return x + 1}\n")
    await writeFile(join(root, "lib.py"), "def plus(x:int)->int:\n    return x+1\n")
    await writeFile(join(root, "type.ts"), "export class Box { value = 1 }\nconst item = new Box()\n")
    env(t, "STARGATE_LSP_TYPESCRIPT", join(bin, "typescript-language-server"))
    env(t, "STARGATE_LSP_PYTHON", join(bin, "pyright-langserver"))
    t.after(closeServers)
    for (const ext of ["ts", "tsx", "py"]) {
      const path = join(root, "use-" + ext + "." + ext)
      const text =
        ext === "py"
          ? "from lib import plus\ny = plus(5)\n"
          : "import { plus } from './lib'\nconst y = plus(5)\n"
      await writeFile(path, text)
      const lib = join(root, ext === "py" ? "lib.py" : "lib.ts")
      const query = (m) =>
        languageQuery(
          root,
          path,
          { line: 1, character: text.split("\n")[1].indexOf("plus") + 1 },
          m,
          new AbortController().signal,
        )
      for (const stage of ["first", "repeat"]) {
        const start = performance.now()
        assert.ok((await query("definition")).points.some((p) => p.path === lib))
        t.diagnostic(ext + " " + stage + " definition " + Math.round(performance.now() - start) + " ms")
      }
      assert.ok((await query("references")).points.some((p) => p.path === lib))
      const refs = await lookup(
        { root, path, text: text.split("\n")[1], row: 1 },
        { name: "plus", col: text.split("\n")[1].indexOf("plus") },
        false,
        new AbortController().signal,
      )
      assert.ok(refs.items.some((p) => p.path === path && p.kind === "Call"))
      assert.match((await query("hover")).summary, /plus/)
      assert.ok((await query("documentSymbol")).outline.some((s) => s.name === "y"))
      if (ext === "ts") {
        const type = await lookup(
          { root, path: join(root, "type.ts"), text: "const item = new Box()", row: 1, typeDefinition: true },
          { name: "item", col: 6 },
          true,
          new AbortController().signal,
        )
        assert.equal(type.source, "Language server")
        assert.equal(type.items[0].row, 0)
      }
    }
  },
)
