import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { installArchive } from "../../../scripts/pack.mjs"
import { tempDirectory } from "../../support/temp.js"
import { terminal, terminalEnv } from "../../support/terminal.js"

const exec = promisify(execFile)

// Serve the real package to OpenCode. No npm account, registry writes or
// absolute plugin paths are involved in this first-install test.
async function registry(t) {
  const { dir, tarball } = await installArchive(await tempDirectory(t), process.env.STARGATE_ARCHIVE)
  const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"))
  const bytes = await readFile(tarball)
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64")
  const tarPath = "/" + pkg.name + "/-/" + pkg.name + "-" + pkg.version + ".tgz"
  const requests = []
  const server = createServer((req, res) => {
    requests.push([req.method, req.url])
    if (req.method !== "GET") return res.writeHead(405).end()
    if (req.url === tarPath)
      return res.writeHead(200, { "content-type": "application/octet-stream" }).end(bytes)
    if (req.url !== "/" + pkg.name) return res.writeHead(404).end()
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        name: pkg.name,
        "dist-tags": { latest: pkg.version },
        versions: { [pkg.version]: { ...pkg, dist: { integrity, tarball: url + tarPath } } },
      }),
    )
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())
  const url = "http://127.0.0.1:" + server.address().port
  return { url, tarPath, requests, version: pkg.version }
}

test("one-command install and removal work without development tools or optional programs", async (t) => {
  const { url, tarPath, requests, version } = await registry(t)
  const disposers = []
  const home = await tempDirectory(t, disposers)
  const root = join(home, "sample")
  const bin = join(home, "bin")
  await mkdir(root)
  await mkdir(bin)
  await writeFile(join(root, "welcome.ts"), "export const welcome = true\n")
  // Only the PTY driver and OpenCode are available in the child profile.
  for (const command of ["python3", "opencode"]) {
    const { stdout } = await exec("/bin/sh", ["-c", 'command -v "$1"', "sh", command])
    await symlink(stdout.trim(), join(bin, command))
  }
  const env = {
    ...terminalEnv(home, bin),
    PATH: bin,
    npm_config_registry: url + "/",
    npm_config_fetch_retries: "0",
  }
  await writeFile(join(home, ".npmrc"), "registry=" + env.npm_config_registry + "\n")
  const plugin = (action) =>
    exec("opencode", ["plugin", action, "opencode-stargate"], { env, cwd: root, timeout: 10000 })
  const config = join(home, "config", "opencode", "cli.json")
  await plugin("add")
  assert.ok(requests.some(([method, path]) => method === "GET" && path === tarPath))
  assert.deepEqual(JSON.parse(await readFile(config, "utf8")).plugins, ["opencode-stargate"])
  // Keep update checks isolated from any running OpenCode service.
  const { stdout } = await exec("opencode", ["plugin", "check", "opencode-stargate", "--standalone"], {
    env,
    cwd: root,
    timeout: 10000,
  })
  assert.ok(stdout.includes(version + " (current)"), stdout)
  const ui = await terminal(t, { root, env, disposers, startHome: true })
  await ui.press("\x1be", /welcome\.ts/)
  await ui.press("\x10", /Find files/)
  await ui.press("welcome", /Install ripgrep \(rg\)/)
  await ui.press("\x1b", /TREE\s+Enter/)
  await ui.press(":grep\r", /Find text/)
  await ui.press("welcome", /Install ripgrep \(rg\)/)
  await ui.press("\x1b", /TREE\s+Enter/)
  await ui.press("\r", /Install Vim to edit/)
  await ui.press("\x1br", /Install Git to review/)
  await ui.stop()
  await plugin("remove")
  const remaining = await readFile(config, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error
    return ""
  })
  assert.doesNotMatch(remaining, /opencode-stargate/)
})
