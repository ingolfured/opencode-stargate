import { execFile } from "node:child_process"
import { realpath } from "node:fs/promises"
import { dirname, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { inside, version } from "../common/files.js"

type Visit = { root: string; selected: string; expanded: string[] }
export function history() {
  const back: Visit[] = [],
    forward: Visit[] = []
  return {
    visit(current: Visit) {
      back.push(current)
      if (back.length > 50) back.shift()
      forward.length = 0
    },
    go(current: Visit, by: number) {
      const next = (by < 0 ? back : forward).pop()
      if (next) (by < 0 ? forward : back).push(current)
      return next
    },
  }
}
export const fileList = (paths: string[]) => paths.map((p) => pathToFileURL(p).href).join("\r\n")
export function clipboardPaths(text: string) {
  const rows = text.split(/\r?\n/).filter((v) => v && !v.startsWith("#"))
  if (rows[0] === "copy" || rows[0] === "cut") rows.shift()
  if (!rows.length || rows.length > 500) throw Error("Choose 1–500 local files")
  return rows.map((row) => {
    if (!row.startsWith("file:///")) throw Error("Expected local file URLs")
    const path = fileURLToPath(row)
    if (path === dirname(path) || path.includes("\0") || path.split(sep).includes(".git"))
      throw Error("Invalid clipboard path")
    return path
  })
}

// Standard-library readers only. The helper never extracts a file, opens
// a destination path or follows a symlink member. Cap both CPU and memory.
const reader = String.raw`
import json, os, sys, tarfile, zipfile, stat
if sys.platform.startswith("linux"):
 import resource
 resource.setrlimit(resource.RLIMIT_AS,(192<<20,192<<20))
 resource.setrlimit(resource.RLIMIT_CPU,(4,4))
source,member=sys.argv[1:]
names={}
def safe(name):
 name=name.removeprefix("./").rstrip("/")
 return name if not set(name.split("/")) & {"",".",".."} and not any(ord(c)<32 or c=="\\" for c in name) else ""
def emit(a,items,z):
 for i,item in enumerate(items):
  if i>=20000: raise ValueError()
  if z:
   if item.is_dir() or stat.S_ISLNK(item.external_attr>>16):continue
   name=safe(item.filename)
  else:
   if not item.isfile():continue
   name=safe(item.name)
  if not name:continue
  if name in names: raise ValueError()
  names[name]=item
  if member==name:
   with (a.open(item) if z else a.extractfile(item)) as f: data=f.read(65537)
   if b"\0" in data:print('["Binary member"]')
   else:print(json.dumps(data[:65536].decode(errors="replace").splitlines()+(["… 64 KiB preview"] if len(data)>65536 else [])))
   return
 if member:raise ValueError()
 print(json.dumps(sorted(names)))
with open(os.open(source,os.O_RDONLY|getattr(os,"O_NOFOLLOW",0)|os.O_NONBLOCK),"rb") as f:
 if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):raise ValueError()
 if zipfile.is_zipfile(f):
  with zipfile.ZipFile(f) as a:emit(a,a.infolist(),True)
 else:
  f.seek(0)
  with tarfile.open(fileobj=f,mode="r|*") as a:emit(a,a,False)
`
export async function archive(
  root: string,
  path: string,
  signal: AbortSignal,
  member = "",
): Promise<string[]> {
  if (!inside(root, path) || (await realpath(path)) !== path) throw Error("Choose an archive inside the root")
  const id = await version(path)
  const { stdout } = await promisify(execFile)("python3", ["-I", "-c", reader, path, member], {
    signal,
    timeout: 6000,
    maxBuffer: 2 * 1024 * 1024,
  }).catch((e: NodeJS.ErrnoException) => {
    signal.throwIfAborted()
    throw Error(
      e.code === "ENOENT"
        ? "Archive preview needs Python 3"
        : "Cannot read archive · invalid, encrypted or over limit",
    )
  })
  if ((await version(path)) !== id) throw Error("Archive changed · reopen")
  return JSON.parse(stdout)
}
export function children(names: string[], dir: string) {
  const result = new Set<string>()
  for (const path of names) {
    if (!path.startsWith(dir)) continue
    const slash = path.indexOf("/", dir.length)
    result.add(slash < 0 ? path : path.slice(0, slash + 1))
  }
  return [...result]
}
