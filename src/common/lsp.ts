import { spawn } from "node:child_process"
import { isAbsolute } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { inside, language, readSource } from "./files.js"

type Position = { line: number; character: number }
type Location = {
  uri?: string
  targetUri?: string
  range?: { start: Position }
  targetSelectionRange?: { start: Position }
}
type Message = { id?: number; method?: string; result?: Location | Location[] }

// Only the user's explicit absolute executable is eligible. Do not discover
// binaries, read server commands from a checkout or download missing tools.
export async function locations(
  root: string,
  path: string,
  position: Position,
  definition: boolean,
  signal: AbortSignal,
) {
  const lang = language(path)
  const command = lang && process.env["STARGATE_LSP_" + lang.toUpperCase()]
  if (!lang || !command || !isAbsolute(command)) return []
  const file = await readSource(path, root, signal)
  if (file.partial) return []
  signal.throwIfAborted()
  const uri = pathToFileURL(path).href
  const stop = AbortSignal.any([signal, AbortSignal.timeout(4500)])
  const child = spawn(command, command.endsWith("/typescript-language-server") ? ["--stdio"] : [], {
    cwd: root,
    stdio: ["pipe", "pipe", "ignore"],
  })
  child.stdin.on("error", () => {})
  try {
    return await new Promise<{ path: string; row: number; col: number }[]>((resolve, reject) => {
      const abort = () => reject(Error("Cancelled"))
      stop.addEventListener("abort", abort, { once: true })
      child.once("error", reject)
      child.once("close", () => {
        stop.removeEventListener("abort", abort)
        resolve([])
      })
      const send = (message: object) => {
        const json = JSON.stringify({ jsonrpc: "2.0", ...message })
        child.stdin.write("Content-Length: " + Buffer.byteLength(json) + "\r\n\r\n" + json)
      }
      function receive(m: Message) {
        if (m.method) {
          if (m.id !== undefined)
            send({ id: m.id, error: { code: -32601, message: "Unsupported client request" } })
        } else if (m.id === 1 && m.result) {
          send({ method: "initialized", params: {} })
          send({
            method: "textDocument/didOpen",
            params: { textDocument: { uri, languageId: lang, version: 1, text: file.display } },
          })
          send({
            id: 2,
            method: definition ? "textDocument/definition" : "textDocument/references",
            params: {
              textDocument: { uri },
              position,
              ...(!definition ? { context: { includeDeclaration: true } } : {}),
            },
          })
        } else if (m.id === 2) {
          const results = Array.isArray(m.result) ? m.result : m.result ? [m.result] : []
          resolve(
            results.slice(0, 500).flatMap((r) => {
              const u = r.uri ?? r.targetUri
              const p = (r.range ?? r.targetSelectionRange)?.start
              if (
                !u?.startsWith("file:") ||
                !p ||
                !Number.isSafeInteger(p.line) ||
                p.line < 0 ||
                !Number.isSafeInteger(p.character) ||
                p.character < 0
              )
                return []
              const path = fileURLToPath(u)
              return inside(root, path) ? [{ path, row: p.line, col: p.character }] : []
            }),
          )
        }
      }
      let buf = Buffer.alloc(0),
        bytes = 0
      child.stdout.on("data", (chunk: Buffer) => {
        try {
          if ((bytes += chunk.length) > 4 * 1024 * 1024) throw Error("Large reply")
          buf = Buffer.concat([buf, chunk])
          while (buf.length) {
            const split = buf.indexOf("\r\n\r\n")
            if (split < 0) return
            const length = Number(/Content-Length:\s*(\d+)/i.exec(buf.toString("ascii", 0, split))?.[1])
            if (!length || length > 4 * 1024 * 1024) throw Error("Bad frame")
            const end = split + 4 + length
            if (end > buf.length) return
            receive(JSON.parse(buf.toString("utf8", split + 4, end)))
            buf = buf.subarray(end)
          }
        } catch (e) {
          reject(e)
        }
      })
      send({
        id: 1,
        method: "initialize",
        params: { processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {} },
      })
    })
  } finally {
    child.stdin.end()
    child.kill()
    const timer = setTimeout(() => child.kill("SIGKILL"), 500)
    child.once("close", () => clearTimeout(timer))
    timer.unref()
  }
}
