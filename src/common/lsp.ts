import { spawn } from "node:child_process"
import { isAbsolute } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { inside, language, readSource, clean, sensitive } from "./files.js"

type Position = { line: number; character: number }
type Range = { start: Position; end?: Position }
type Location = { uri?: string; targetUri?: string; range?: Range; targetSelectionRange?: Range }
type SymbolEntry = {
  name: string
  location?: Location
  selectionRange?: Range
  range?: Range
  children?: SymbolEntry[]
}
type Diagnostic = { message: string; range: Range }
type Content = string | { value: string }
type Reply = { contents?: Content | Content[]; capabilities?: object }
type Message = {
  id?: number
  method?: string
  result?: Reply | SymbolEntry[]
  params?: { uri: string; diagnostics?: Diagnostic[] }
}
export type SymbolRow = { row: number; name: string }
type Point = { path: string; row: number; col: number }
type Answer = { points: Point[]; summary: string; outline: SymbolRow[] }
const empty = (): Answer => ({ points: [], summary: "", outline: [] })

function response(
  result: Message["result"],
  root: string,
  uri: string,
  position: Position,
  method: string,
  diagnostics: Diagnostic[],
) {
  const out = empty()
  if (Array.isArray(result)) {
    if (method === "documentSymbol") {
      const queue = result.slice(0, 500)
      while (queue.length && out.outline.length < 500) {
        const item = queue.shift()!,
          row = (item.selectionRange ?? item.range ?? item.location?.range)?.start.line
        if (
          item.name &&
          row !== undefined &&
          Number.isSafeInteger(row) &&
          row >= 0 &&
          (!item.location || item.location.uri === uri)
        )
          out.outline.push({ name: item.name, row })
        if (item.children) queue.unshift(...item.children.slice(0, 500 - queue.length))
      }
    }
  }
  if (method === "hover") {
    const msg = (!Array.isArray(result) && result?.contents) || []
    const notes = diagnostics
      .filter(
        (d) => d.range.start.line <= position.line && (d.range.end ?? d.range.start).line >= position.line,
      )
      .slice(0, 10)
    out.summary = clean(
      [
        ...(Array.isArray(msg) ? msg : [msg]).map((m) => (typeof m === "string" ? m : m.value)),
        ...notes.map((d) => "Diagnostic · " + d.message),
      ].join("\n\n"),
    ).slice(0, 16000)
  }
  if (method === "definition" || method === "typeDefinition" || method === "references") {
    for (const item of (Array.isArray(result) ? result : result ? [result] : []).slice(
      0,
      500,
    ) as Location[]) {
      const u = item.uri ?? item.targetUri,
        p = (item.range ?? item.targetSelectionRange)?.start
      if (
        !u?.startsWith("file:") ||
        !p ||
        !Number.isSafeInteger(p.line) ||
        p.line < 0 ||
        !Number.isSafeInteger(p.character) ||
        p.character < 0
      )
        continue
      const path = fileURLToPath(u)
      if (inside(root, path) && !sensitive(path)) out.points.push({ path, row: p.line, col: p.character })
    }
  }
  return out
}

// A child is only reused for sequential requests in the same trusted folder.
// Synchronise the full document on each request and close it before reuse.
type Server = ReturnType<typeof server>
const idle = new Map<string, Server>()
export function closeServers() {
  for (const s of idle.values()) s.close()
  idle.clear()
}
function server(command: string, root: string, key: string) {
  const child = spawn(
    command,
    /(?:typescript-language-server|pyright-langserver)$/.test(command) ? ["--stdio"] : [],
    { cwd: root, stdio: ["pipe", "pipe", "ignore"] },
  )
  let buf = Buffer.alloc(0),
    bytes = 0,
    id = 1,
    ready = false,
    dead = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let handler: ((m: Message) => void) | undefined, fail: ((err: Error) => void) | undefined
  function close() {
    if (dead) return
    dead = true
    clearTimeout(timer)
    if (idle.get(key) === api) idle.delete(key)
    fail?.(Error("Language tool unavailable"))
    child.stdin.end()
    child.kill()
    const force = setTimeout(() => child.kill("SIGKILL"), 500)
    child.once("close", () => clearTimeout(force))
    force.unref()
  }
  const send = (message: object) => {
    const data = JSON.stringify({ jsonrpc: "2.0", ...message })
    child.stdin.write("Content-Length: " + Buffer.byteLength(data) + "\r\n\r\n" + data)
  }
  child.once("error", close)
  child.once("exit", close)
  child.stdin.on("error", close)
  child.stdout.on("data", (chunk: Buffer) => {
    try {
      if ((bytes += chunk.length) > 4 * 1024 * 1024) throw Error()
      buf = Buffer.concat([buf, chunk])
      while (buf.length) {
        const split = buf.indexOf("\r\n\r\n")
        if (split < 0) return
        const length = Number(/Content-Length:\s*(\d+)/i.exec(buf.toString("ascii", 0, split))?.[1])
        if (!length || length > 4 * 1024 * 1024) throw Error()
        const end = split + 4 + length
        if (end > buf.length) return
        const m: Message = JSON.parse(buf.toString("utf8", split + 4, end))
        buf = buf.subarray(end)
        if (m.method && m.id !== undefined)
          send({ id: m.id, error: { code: -32601, message: "Unsupported client request" } })
        else handler?.(m)
      }
    } catch {
      close()
    }
  })
  const api = {
    close,
    async query(
      uri: string,
      lang: string,
      text: string,
      position: Position,
      method: string,
      signal: AbortSignal,
    ) {
      idle.delete(key)
      clearTimeout(timer)
      bytes = 0
      const stop = AbortSignal.any([signal, AbortSignal.timeout(4500)])
      stop.throwIfAborted()
      stop.addEventListener("abort", close, { once: true })
      let reusable = ready
      try {
        const value = await new Promise<Answer>((resolve, reject) => {
          fail = reject
          let diagnostics: Diagnostic[] = []
          const request = () => {
            send({
              method: "textDocument/didOpen",
              params: { textDocument: { uri, languageId: lang, version: id, text } },
            })
            send({
              id: ++id,
              method: "textDocument/" + method,
              params: {
                textDocument: { uri },
                ...(method === "documentSymbol" ? {} : { position }),
                ...(method === "references" ? { context: { includeDeclaration: true } } : {}),
              },
            })
          }
          handler = (m) => {
            if (m.method === "textDocument/publishDiagnostics" && m.params?.uri === uri)
              diagnostics = m.params.diagnostics ?? []
            if (m.id !== id) return
            if (!ready) {
              reusable = !!(m.result && !Array.isArray(m.result) && m.result.capabilities)
              ready = true
              send({ method: "initialized", params: {} })
              request()
            } else resolve(response(m.result, root, uri, position, method, diagnostics))
          }
          if (ready) request()
          else
            send({
              id,
              method: "initialize",
              params: {
                processId: process.pid,
                rootUri: pathToFileURL(root).href,
                ...(command.endsWith("typescript-language-server")
                  ? {
                      initializationOptions: {
                        disableAutomaticTypingAcquisition: true,
                        tsserver: { useSyntaxServer: "never" },
                      },
                    }
                  : {}),
                capabilities: {
                  textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } },
                },
              },
            })
        })
        if (!dead && reusable) {
          send({ method: "textDocument/didClose", params: { textDocument: { uri } } })
          idle.get(key)?.close()
          if (idle.size >= 3) idle.values().next().value?.close()
          idle.set(key, api)
          timer = setTimeout(close, 30000)
          timer.unref()
        } else close()
        return value
      } catch (e) {
        close()
        throw e
      } finally {
        fail = undefined
        handler = undefined
        stop.removeEventListener("abort", close)
      }
    },
  }
  return api
}

export async function languageQuery(
  root: string,
  path: string,
  position: Position,
  method: "definition" | "typeDefinition" | "references" | "hover" | "documentSymbol",
  signal: AbortSignal,
) {
  const lang = language(path)
  const command =
    lang &&
    (process.env["STARGATE_LSP_" + lang.toUpperCase()] ??
      (lang === "typescriptreact" ? process.env.STARGATE_LSP_TYPESCRIPT : undefined))
  if (!lang || !command || !isAbsolute(command) || sensitive(path)) return empty()
  const file = await readSource(path, root, signal)
  if (file.partial) return empty()
  signal.throwIfAborted()
  const key = JSON.stringify([root, lang, command])
  return (idle.get(key) ?? server(command, root, key)).query(
    pathToFileURL(path).href,
    lang,
    file.display,
    position,
    method,
    signal,
  )
}
export async function locations(
  root: string,
  path: string,
  position: Position,
  definition: boolean | "type",
  signal: AbortSignal,
) {
  return (
    await languageQuery(
      root,
      path,
      position,
      definition === "type" ? "typeDefinition" : definition ? "definition" : "references",
      signal,
    )
  ).points
}
