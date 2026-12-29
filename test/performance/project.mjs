import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
export const shape = process.env.SHAPE || "flat"
if (!["flat", "deep"].includes(shape)) throw Error("SHAPE must be flat or deep")
const count = 100_000
const number = (i) => String(i).padStart(5, "0")
export async function prepare(box, identical = false) {
  box.root = join(box.home, shape)
  mkdirSync(box.root)
  let dir = box.root
  for (let i = 0; i < count; i++) {
    if (shape === "deep" && i % 100 === 0) {
      const [a, b, c] = number(i)
      dir = join(box.root, "pkg" + a, "src", "area" + b, "sub", "feature" + c, "lib", "files")
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(
      join(dir, "item" + number(i) + ".ts"),
      identical
        ? "export const entry = 1\n"
        : "export const item" + number(i) + ' = "Strata' + number(i) + '"\n',
    )
  }
  // Count only the ripgrep launches made by this profile, never user processes.
  writeFileSync(
    join(box.home, "bin", "rg"),
    '#!/bin/sh\necho "$$" >> "$HOME/rg.log"\nPATH="${PATH#*:}"\nexec rg "$@"\n',
    { mode: 0o755 },
  )
  writeFileSync(join(box.home, "rg.log"), "")
}
