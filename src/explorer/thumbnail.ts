import { setTimeout as delay } from "node:timers/promises"
import { spawn } from "node:child_process"
import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import { clamp, extension, inside, isImage, version } from "../common/files.js"

export function hasThumbnail(file: string) {
  return isImage(file) || extension(file) === "pdf"
}

const formats = new Map([
  ["jpg", "jpeg"],
  ["jfif", "jpeg"],
  ["tif", "tiff"],
  ["apng", "png"],
  ["heif", "heic"],
])
type Size = { width: number; height: number }
export type Thumbnail = Size & { version: string; bytes: Buffer; target: Size; page: number; pages?: number }
const standard = { width: 800, height: 600 }
const blocks = { width: 320, height: 240 }

// A second decode only helps if the first thumbnail is actually being enlarged.
// Leave small originals, colour-block terminals and already sharp thumbnails alone.
export function detailSize(image: Thumbnail, pane: Size) {
  const { width, height, target } = image
  if (width < target.width && height < target.height) return
  const scale = Math.min(pane.width / width, pane.height / height)
  const longest = Math.max(width, height)
  const edge = Math.min(1600, Math.ceil(longest * scale))
  if (edge <= longest * 1.1) return
  return { width: edge, height: edge }
}

// Read a verified local descriptor, never an ImageMagick filename expression.
// Pin the decoder, request the first frame only and keep large decodes off the TUI thread.
function render(fd: number, ext: string, signal: AbortSignal, command: string, target: Size, page: number) {
  signal.throwIfAborted()
  const { width, height } = target
  const limit = Math.max(2 * 1024 * 1024, width * height * 4 + 65536)
  const args =
    command === "pdftocairo"
      ? ["-png", "-singlefile", "-f", String(page), "-l", String(page), "-scale-to", String(width), "-", "-"]
      : command === "rsvg-convert"
        ? ["-a", "-w", String(width), "-h", String(height)]
        : [
            "-limit",
            "thread",
            "1",
            "-limit",
            "memory",
            "192MiB",
            "-limit",
            "map",
            "128MiB",
            "-limit",
            "disk",
            "0",
            "-define",
            "jpeg:size=" + width * 2 + "x" + height * 2,
            (formats.get(ext) ?? ext) + ":-[0]",
            "-auto-orient",
            "-thumbnail",
            width + "x" + height + ">",
            "-strip",
            "-define",
            "png:compression-level=1",
            "PNG32:-",
          ]
  return run(fd, signal, command, args, limit)
}

function run(fd: number, signal: AbortSignal, command: string, args: string[], limit: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [fd, "pipe", "ignore"],
      signal,
      timeout: 5000,
      killSignal: "SIGKILL",
    })
    let size = 0
    const parts: Buffer[] = []
    child.stdout!.on("data", (part: Buffer) => {
      size += part.length
      if (size > limit) child.kill("SIGKILL")
      else parts.push(part)
    })
    child.once("error", reject)
    child.once("close", (code) => {
      if (code !== 0 || size > limit || !size) reject(Error("No thumbnail"))
      else resolve(Buffer.concat(parts, size))
    })
  })
}

async function checkedVersion(file: string, root: string, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!hasThumbnail(file) || !inside(root, file) || !inside(root, await realpath(file)))
    throw Error("Outside the browsing root")
  const id = await version(file)
  signal.throwIfAborted()
  return id
}

async function readPreview(
  file: string,
  id: string,
  signal: AbortSignal,
  decode: (fd: number) => Promise<Buffer>,
) {
  const fh = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = await fh.stat()
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error("Preview limit")
    signal.throwIfAborted()
    const bytes = await decode(fh.fd)
    signal.throwIfAborted()
    if ((await version(file)) !== id) throw Error("File changed")
    return bytes
  } finally {
    await fh.close()
  }
}

export async function thumbnail(
  file: string,
  root: string,
  signal: AbortSignal,
  cached?: Thumbnail,
  target: Size = standard,
  page = 1,
): Promise<Thumbnail> {
  const ext = extension(file)
  if (!Number.isSafeInteger(page) || page < 1 || page > (ext === "pdf" ? 2147483647 : 1))
    throw Error("Invalid page")
  const id = await checkedVersion(file, root, signal)
  if (
    cached?.version === id &&
    cached.page === page &&
    cached.target.width === target.width &&
    cached.target.height === target.height
  )
    return cached
  const command = ext === "pdf" ? "pdftocairo" : ext === "svg" || ext === "svgz" ? "rsvg-convert" : "magick"
  const bytes = await readPreview(file, id, signal, (fd) =>
    render(fd, ext, signal, command, target, page).catch((e: NodeJS.ErrnoException) => {
      if (command === "magick" && e.code === "ENOENT") return render(fd, ext, signal, "convert", target, page)
      throw e
    }),
  )
  // All three decoders emit PNG. Read IHDR without decoding pixels on the UI thread.
  return { version: id, bytes, target, page, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

// Keep six quick frames across files and pages, plus at most one large, settled preview.
export function previewImages() {
  const recent = new Map<string, Thumbnail>()
  const counts = new Map<string, number>()
  const key = (file: string, page: number) => page + ":" + file
  const has = (file: string, page = 1) => recent.has(key(file, page))
  let detail: Thumbnail | undefined
  async function load(
    file: string,
    root: string,
    signal: AbortSignal,
    pane: Size | undefined,
    show: (image: Thumbnail) => void,
    page = 1,
  ) {
    const slot = key(file, page)
    const first = await thumbnail(file, root, signal, recent.get(slot), pane ? standard : blocks, page)
    signal.throwIfAborted()
    recent.delete(slot)
    if (recent.size >= 6) recent.delete(recent.keys().next().value!)
    recent.set(slot, first)
    show(first)
    const target = pane && detailSize(first, pane)
    if (!target) return
    try {
      await delay(180, undefined, { signal })
      const sharp = await thumbnail(file, root, signal, detail, target, page)
      if (
        signal.aborted ||
        sharp.version !== first.version ||
        (sharp.width <= first.width && sharp.height <= first.height)
      )
        return
      detail = sharp
      show(sharp)
    } catch {
      // A cancelled or failed refinement leaves the fast preview usable.
    }
  }

  // Each selection owns its cursor. The tree can stay on page 5 while the
  // picker browses a different page of the same file using the shared cache.
  function watch(
    file: string,
    root: string,
    signal: AbortSignal,
    pane: () => Size | undefined,
    show: (image: Thumbnail) => void,
    failed: () => void,
    wait: number,
  ) {
    const pdf = extension(file) === "pdf"
    let frame: Thumbnail | undefined
    let pages: number | undefined
    let wanted = 1
    let job: AbortController | undefined

    async function count(id: string) {
      try {
        // Let rapid file navigation settle. Page one never waits for metadata.
        await delay(80, undefined, { signal })
        if ((await checkedVersion(file, root, signal)) !== id) return
        const info = await readPreview(file, id, signal, (fd) => run(fd, signal, "pdfinfo", ["-"], 65536))
        const total = Number(/^Pages:[ \t]+(\d+)\s*$/m.exec(info.toString())?.[1])
        if (signal.aborted || frame?.version !== id || !Number.isSafeInteger(total) || total < 1) return
        if (counts.size >= 6) counts.delete(counts.keys().next().value!)
        counts.set(id, total)
        pages = total
        show({ ...frame, pages })
        if (wanted > pages) void request(pages, 0)
      } catch {
        // Without pdfinfo, pdftocairo can still turn pages one at a time.
      }
    }
    async function request(page: number, pause: number) {
      job?.abort()
      job = new AbortController()
      const stop = AbortSignal.any([signal, job.signal])
      wanted = page
      try {
        if (pause && !has(file, page)) await delay(pause, undefined, { signal: stop })
        await load(
          file,
          root,
          stop,
          pane(),
          (image) => {
            if (stop.aborted) return
            const first = !frame
            if (pdf && frame?.version !== image.version) {
              pages = counts.get(image.version)
              if (!pages) void count(image.version)
            }
            frame = image
            show(pages ? { ...image, pages } : image)
            if (first && wanted !== page) void request(Math.min(wanted, pages ?? wanted), 0)
          },
          page,
        )
      } catch {
        if (stop.aborted) return
        // A missing or unreadable page must never replace the last good frame.
        if (frame) wanted = frame.page
        else failed()
      }
    }
    void request(1, wait)
    if (!pdf) return
    return (direction: number) => {
      if (signal.aborted) return
      const next = clamp(wanted + direction, 1, pages ?? (frame?.page ?? 1) + 1)
      if (next === wanted) return
      if (frame) void request(next, 25)
      else wanted = next
    }
  }
  return { load, has, watch }
}
