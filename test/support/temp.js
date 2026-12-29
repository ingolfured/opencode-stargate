import { mkdtemp, rm, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
export async function tempDirectory(t, disposers = []) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "stargate-")))
  t.after(async () => {
    for (const dispose of disposers) await dispose()
    await rm(root, { recursive: true, force: true })
  })
  return root
}
