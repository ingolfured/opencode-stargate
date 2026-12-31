import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { promisify } from "node:util"
import { readSource } from "../common/files.js"
import { gitReader } from "./status.js"

export async function compareFiles(paths: string[], roots: string[], signal: AbortSignal) {
  if (paths.length !== 2 || roots.length !== 2) throw Error("Choose two files")
  const files = await Promise.all(paths.map((p, i) => readSource(p, roots[i], signal, 512 * 1024)))
  if (files.some((f) => f.partial)) throw Error("Compare supports text files up to 512 KiB")
  // Compare the bytes already checked. Never allow git to follow a replaced path.
  const tmp = await mkdtemp(join(tmpdir(), "sg-compare-"))
  try {
    const names = ["first", "second"]
    await Promise.all(
      files.map((file, i) =>
        writeFile(join(tmp, names[i]), file.lines.map((l, n) => l + (file.endings[n] ?? "")).join("")),
      ),
    )
    const diff = await promisify(execFile)(
      "git",
      ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", ...names],
      { signal, cwd: tmp, maxBuffer: 1024 * 1024, timeout: 5000 },
    ).then(
      () => "Identical text",
      (err) => {
        if (err.code !== 1) throw Error("Could not compare within preview limits")
        return String(err.stdout).split("\n").slice(4).join("\n")
      },
    )
    return "- " + paths[0] + "\n+ " + paths[1] + "\n\n" + diff
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

export async function lineHistory(
  root: string,
  path: string,
  row: number,
  signal: AbortSignal,
  revision?: string,
) {
  const git = gitReader(root, signal, { GIT_NO_LAZY_FETCH: "1" })
  const line = String(row + 1)
  if (revision && !/^[a-f0-9]{40,64}$/.test(revision)) throw Error("No exact revision")
  const output = await git(
    "blame",
    "--porcelain",
    "-L",
    line + "," + line,
    ...(revision ? [revision] : []),
    "--",
    relative(root, path),
  )
  const sha = output.split(" ")[0]
  if (!/^[a-f0-9]{40,64}$/.test(sha)) throw Error("History unavailable")
  if (/^0+$/.test(sha)) return { body: "This line has uncommitted changes." }
  const body = await git("show", "-s", "--format=%h · %an · %as%n%n%B", sha)
  const url = await git("remote", "get-url", "origin").catch(() => "")
  const slug = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+?)(?:\.git)?$/.exec(
    url.trim(),
  )?.[1]
  const pr = /(?:Merge pull request #|\(#)(\d+)\b/.exec(body)?.[1]
  const link = slug && pr ? "https://github.com/" + slug + "/pull/" + pr : undefined
  return { body: body.trim() + (link ? "\n\n" + link : ""), link, sha }
}
