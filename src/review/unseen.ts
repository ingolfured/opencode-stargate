import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { blobID, detail, readDisk, type Change, type Comparison, type Preview } from "../git/comparison.js"
import { gitReader } from "../git/status.js"
import { revisionFiles } from "../github/pulls.js"
import { protectedFile, type Baseline } from "./feedback.js"
import { identity } from "./store.js"

export type ViewedPreview = Preview & { delta?: boolean; stamp?: string }
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const max = 256 * 1024
export async function baseline(
  s: Comparison,
  f: Change,
  stamp: string,
  signal: AbortSignal,
): Promise<Baseline | undefined> {
  if (protectedFile(f) || f.binary || f.status === "D") return
  if (s.pull) return { head: s.pull.head, base: s.pull.base }
  if (s.scope === "turn" || !f.after?.startsWith("100")) return
  const ref = { head: s.head, base: s.from }
  if (s.scope === "committed" || s.scope === "staged") return { ...ref, blob: f.newID }
  const data = await readDisk(s.root, f.file, max, signal).catch(() => undefined)
  signal.throwIfAborted()
  if (!data || data.includes(0)) return
  const blob = blobID(data, f.oldID)
  if (stamp !== (await identity(s, f, signal))) throw Error("File changed · r to refresh")
  const exists = await gitReader(s.root, signal, { GIT_NO_LAZY_FETCH: "1" })("cat-file", "-e", blob).then(
    () => true,
    () => false,
  )
  signal.throwIfAborted()
  return { ...ref, blob, local: exists ? undefined : data.toString("base64") }
}

// Keep temporary blobs out of the user's index and object database.
async function localPatch(s: Comparison, f: Change, old: Baseline, now: Baseline, signal: AbortSignal) {
  if (!old.blob || !now.blob || !oid.test(old.blob) || !oid.test(now.blob) || old.blob === now.blob) return
  const main = await gitReader(s.root, signal)("rev-parse", "--path-format=absolute", "--git-path", "objects")
  const dir = await mkdtemp(join(tmpdir(), "stargate-view-"))
  try {
    const env = {
      GIT_OBJECT_DIRECTORY: dir,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(main.trimEnd()),
      GIT_NO_LAZY_FETCH: "1",
    }
    for (const ref of [old, now]) {
      if (ref.local === undefined) continue
      const data = Buffer.from(ref.local, "base64")
      if (data.length > max || blobID(data, ref.blob) !== ref.blob) return
      await gitReader(s.root, signal, env, data)("hash-object", "-w", "--stdin")
    }
    const patch = await gitReader(s.root, signal, env)(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      old.blob,
      now.blob,
    )
    return {
      ...f,
      patch,
      additions: (patch.match(/^\+/gm)?.length ?? 1) - 1,
      deletions: (patch.match(/^-/gm)?.length ?? 1) - 1,
    }
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

export function comparisons() {
  // Reuse only the last pair of revisions for this panel.
  let cache: { key: string; files: Change[] } | undefined
  return async function sinceViewed(
    s: Comparison,
    f: Change,
    old: Baseline | undefined,
    signal: AbortSignal,
  ): Promise<ViewedPreview> {
    if (old && !protectedFile(f) && !f.previous && !f.binary && f.status !== "D") {
      try {
        const stamp = await identity(s, f, signal)
        let row: Change | undefined
        if (s.pull && old.base === s.pull.base) {
          const key = JSON.stringify([s.pull.slug, old.head, s.pull.head])
          if (cache?.key !== key) {
            const files = await revisionFiles(s.pull, old.head, signal)
            signal.throwIfAborted()
            cache = { key, files }
          }
          row = cache.files.find(
            (r) => r.file === f.file && r.newID && r.newID === f.newID && r.status === "M",
          )
        } else if (!s.pull) {
          const now = await baseline(s, f, stamp, signal)
          if (now && old.base === now.base) row = await localPatch(s, f, old, now, signal)
        }
        if (row) {
          const result = await detail(s, row, false, signal)
          if (result.text) return { ...result, delta: true, stamp }
        }
      } catch {
        signal.throwIfAborted()
      }
    }
    return detail(s, f, false, signal)
  }
}
