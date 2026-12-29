import { readdir } from "node:fs/promises"
import { relative, join, sep } from "node:path"

// Use the same paths for the compiler, archive, module checks and test discovery.
export async function files(dir, pattern) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort()
}
