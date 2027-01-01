import { test } from "node:test"
import { writeFile, mkdir, symlink } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fixture, terminal } from "../../support/terminal.js"
import assert from "node:assert/strict"

const bin = process.env.STARGATE_LANGUAGE_TEST_BIN
test(
  "real servers in OpenCode follow the clicked call and retain origin and forward history",
  { skip: !bin },
  async (t) => {
    const box = await fixture(t, { startHome: true })
    await mkdir(join(box.root, "node_modules"))
    await symlink(resolve("node_modules/typescript"), join(box.root, "node_modules/typescript"), "dir")
    await writeFile(
      join(box.root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { jsx: "preserve", moduleResolution: "bundler", module: "esnext" },
        include: ["*.tsx", "src/*.ts"],
      }),
    )
    await writeFile(
      join(box.root, "main.tsx"),
      "import { greet } from './src/greet'\nconst title = greet('world')\n",
    )
    await writeFile(join(box.root, "main.py"), "from helper import helper\nresult = helper()\n")
    await writeFile(join(box.root, "types.tsx"), "export class Box { value = 1 }\nconst item = new Box()\n")
    box.env.STARGATE_LSP_TYPESCRIPT = join(bin, "typescript-language-server")
    box.env.STARGATE_LSP_PYTHON = join(bin, "pyright-langserver")
    const ui = await terminal(t, box, 118, 32)
    await ui.press("\x1be", /plan.md/)
    for (const [file, token, name, body] of [
      ["main.tsx", "greet('world')", "greet", "Welcome"],
      ["main.py", "helper()", "helper", "return 42"],
    ]) {
      await ui.press("\x10" + file + ":2:1\r", (s) => s.includes("READER") && s.includes(token))
      const lines = ui.screen().split("\n"),
        y = lines.findIndex((l) => l.includes(token))
      assert.ok(y >= 0)
      const point = "16;" + (lines[y].indexOf(token) + 2) + ";" + (y + 1)
      await ui.press(
        "\x1b[<" + point + "M\x1b[<" + point + "m",
        (s) => s.includes("Definition · " + name) && s.includes("Language server") && s.includes(body),
      )
      await ui.press("\x7f", (s) => !s.includes("Definition ·") && s.includes(token))
      await ui.press(
        "\x1b[19~",
        (s) => s.includes("Definition · " + name) && s.includes("Language server") && s.includes(body),
      )
      await ui.press("\x1b", (s) => !s.includes("Definition ·") && s.includes(token))
    }
    await ui.press("\x10types.tsx:2:8\r", (s) => s.includes("const item") && s.includes("2:8"))
    await ui.press("K", /Follow type/)
    await ui.press(
      "j\r",
      (s) => s.includes("Type definition · item") && s.includes("types.tsx:1") && s.includes("class Box"),
    )
  },
)
