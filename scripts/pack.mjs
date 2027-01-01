import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, copyFile, mkdir, writeFile, cp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { files as listFiles } from "./files.mjs"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

const exec = promisify(execFile)
const runtime = new Set(["@opencode/plugin/tui", "@opentui/core", "@opentui/solid", "solid-js"])

async function npm(temp, ...args) {
  args.push("--cache", join(temp, "cache"), "--offline", "--ignore-scripts")
  const npmCli = process.env.npm_execpath
  const cwd = join(temp, "package")
  // A prebuilt CI archive skips the local packaging step.
  await mkdir(cwd, { recursive: true })
  if (npmCli) await exec(process.execPath, [npmCli, ...args], { cwd })
  else await exec("npm", args, { cwd })
}

async function archive(temp) {
  const manifest = JSON.parse(await readFile("package.json", "utf8"))
  assert.equal(manifest.name, "opencode-stargate")
  assert.equal(manifest.private, true, "only the staged archive may be published")
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"))
  assert.equal(manifest.version, lock.version)
  assert.equal(manifest.version, lock.packages[""].version)
  if (process.env.RELEASE_VERSION) assert.equal(manifest.version, process.env.RELEASE_VERSION)
  assert.equal(manifest.exports["./tui"], "./dist/tui.js")
  assert.equal(manifest.license, "MIT")
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), [], "the host supplies the runtime")
  // The checkout remains private. Only allow release metadata into the archive.
  const keys = [
    "name",
    "version",
    "description",
    "keywords",
    "repository",
    "homepage",
    "bugs",
    "type",
    "license",
    "exports",
    "files",
  ]
  const metadata = Object.fromEntries(keys.map((k) => [k, manifest[k]]))
  const stage = join(temp, "package")
  await mkdir(stage)
  await cp("dist", join(stage, "dist"), { recursive: true })
  await copyFile("LICENSE", join(stage, "LICENSE"))
  // Keep media out of the tarball. GitHub resolves relative links on the PR,
  // while npm needs URLs pointing to the merged documentation.
  const repo = "https://github.com/ingolfured/opencode-stargate"
  // Keep setup, sign-in and the quick tour in the package.
  // Link to the longer task walkthroughs and full keyboard reference.
  const readme = (await readFile("README.md", "utf8"))
    .replace(
      /### Review a branch\n[\s\S]*/,
      "[Branch review](" +
        repo +
        "#review-a-branch) · [GitHub review](documentation/github.md) · [Keyboard and file management guide](" +
        repo +
        "#keyboard-guide) · [Preview limits](" +
        repo +
        "#preview-boundaries) · [Development](" +
        repo +
        "#development)\n",
    )
    .replaceAll(
      "](documentation/media/",
      "](https://raw.githubusercontent.com/ingolfured/opencode-stargate/master/documentation/media/",
    )
    .replaceAll("](documentation/", "](" + repo + "/blob/master/documentation/")
    .replaceAll("](LICENSE)", "](" + repo + "/blob/master/LICENSE)")
  await writeFile(join(stage, "README.md"), readme)
  await writeFile(join(stage, "package.json"), JSON.stringify(metadata, null, 2) + "\n")
  await npm(temp, "pack", "--pack-destination", temp)
  return join(temp, manifest.name + "-" + manifest.version + ".tgz")
}

// The end-to-end suite runs the offline installation, outside the checkout.
// An unexpected import should fail here even if the developer has it installed.
export async function installArchive(temp, candidate) {
  const tarball = candidate ? resolve(candidate) : await archive(temp)
  const bytes = await readFile(tarball)
  const files = (await exec("tar", ["-tzf", tarball])).stdout
    .trimEnd()
    .split("\n")
    .map((file) => file.replace(/^package\//, ""))
  const inputs = await listFiles("src", /\.tsx?$/)
  const expected = [
    "README.md",
    "LICENSE",
    "package.json",
    ...inputs.map((f) => "dist/" + f.replace(/\.tsx?$/, ".js")),
  ]
  assert.deepEqual(files.sort(), expected.sort(), "unexpected archive contents")
  assert.ok(bytes.length < 140 * 1024, "compressed plugin exceeds 140 KiB (" + bytes.length + " bytes)")
  const consumer = join(temp, "consumer")
  await npm(
    temp,
    "install",
    "--prefix",
    consumer,
    "--no-audit",
    "--no-fund",
    "--omit=dev",
    "--no-package-lock",
    tarball,
  )
  const dir = join(consumer, "node_modules", "opencode-stargate")
  for (const name of expected) {
    const content = await readFile(join(dir, name), "utf8")
    if (name === "package.json") {
      const pkg = JSON.parse(content)
      assert.equal(pkg.name, "opencode-stargate")
      assert.equal(pkg.version, JSON.parse(await readFile("package.json", "utf8")).version)
      assert.equal(pkg.exports["./tui"], "./dist/tui.js")
      for (const field of [
        "private",
        "scripts",
        "devDependencies",
        "dependencies",
        "overrides",
        "publishConfig",
      ])
        assert.equal(pkg[field], undefined)
    } else if (name.startsWith("dist/")) {
      assert.equal(content, await readFile(name, "utf8"))
      for (const m of content.matchAll(/(?:from\s+|import\s*(?:\(\s*)?)["']([^"']+)["']/g)) {
        const spec = m[1]
        if (spec.startsWith("node:") || runtime.has(spec)) continue
        assert.ok(spec.startsWith("."), "unavailable runtime dependency " + spec)
        const dependency = resolve(dir, dirname(name), spec)
        assert.ok(
          expected.some((file) => file.startsWith("dist/") && join(dir, file) === dependency),
          "missing packaged import " + spec,
        )
      }
    }
  }
  console.log("Installed offline:", basename(tarball), "·", bytes.length, "bytes ·", files.length, "files")
  return { dir, tarball, sha256: createHash("sha256").update(bytes).digest("hex") }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const temp = await mkdtemp(join(tmpdir(), "stargate-pack-"))
  try {
    const { tarball, sha256 } = await installArchive(temp)
    if (process.argv.includes("--save")) {
      await mkdir("artifacts", { recursive: true })
      const target = join("artifacts", basename(tarball))
      await copyFile(tarball, target)
      await writeFile(target + ".sha256", sha256 + "  " + basename(target) + "\n")
      console.log("Local package:", target, sha256)
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
