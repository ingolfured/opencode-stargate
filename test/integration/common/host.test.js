import test from "node:test"
import assert from "node:assert/strict"
import { hostname } from "node:os"
import { join } from "node:path"
import { readFile, writeFile, symlink } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { local, copy, paste, openInDefaultApp } from "../../../dist/common/host.js"
import { env } from "../../support/env.js"
test("verify host identity before local access", async () => {
  const host = { hostname: hostname(), pid: process.pid }
  const ctx = { client: { server: { info: async () => host } } }
  assert.equal(await local(ctx), true)
  assert.equal(await local({ ...ctx, location: { workspaceID: "external" } }), false)
  host.hostname = "other-" + hostname()
  assert.equal(await local(ctx), false)
  host.hostname = hostname()
  host.pid = Number.MAX_SAFE_INTEGER
  assert.equal(await local(ctx), false)
})
test(
  "clipboard backend round-trips raw text and reports write failure",
  { skip: process.platform !== "linux" },
  async (t) => {
    const bin = await tempDirectory(t)
    env(t, "WAYLAND_DISPLAY", "fake")
    env(t, "PATH", bin)
    env(t, "TEST_CLIP", join(bin, "clipboard"))
    const executable = async (name, cmd) =>
      writeFile(join(bin, name), "#!/bin/sh\n" + cmd + "\n", { mode: 0o755 })
    await executable("wl-copy", '/bin/cat > "$TEST_CLIP"')
    await executable("wl-paste", '/bin/cat "$TEST_CLIP"')
    const text = "\t🌱 hello\r\n$() -n\n"
    await copy(text)
    assert.equal(await paste(), text)
    await executable("wl-copy", "exit 1")
    await assert.rejects(copy("failure"))
  },
)
test(
  "default app receives one literal file argument and refuses invalid targets",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await tempDirectory(t)
    const bin = await tempDirectory(t)
    const target = join(root, "-holiday photos & notes.pdf")
    const received = join(bin, "received")
    const handler = join(bin, "xdg-open")
    env(t, "PATH", bin)
    env(t, "STARGATE_TEST_OUTPUT", received)
    await writeFile(target, Buffer.from([0, 1, 2]))
    await writeFile(
      handler,
      '#!/bin/sh\n[ "$#" -eq 1 ] || exit 1\nprintf "%s" "$1" > "$STARGATE_TEST_OUTPUT"\n',
      { mode: 0o755 },
    )
    await assert.rejects(openInDefaultApp(target, root, AbortSignal.abort()), { name: "AbortError" })
    await openInDefaultApp(target, root)
    assert.equal(await readFile(received, "utf8"), target)
    await assert.rejects(openInDefaultApp(root, root), /regular file/)
    await assert.rejects(openInDefaultApp(received, root), /Outside/)
    const link = join(root, "linked.pdf")
    await symlink(received, link)
    await assert.rejects(openInDefaultApp(link, root), /Link skipped/)
    await writeFile(handler, "#!/bin/sh\nexit 3\n", { mode: 0o755 })
    await assert.rejects(openInDefaultApp(target, root), /default app/)
    process.env.PATH = root // The first env() call restores the original PATH.
    await assert.rejects(openInDefaultApp(target, root), /xdg-open is unavailable/)
  },
)
