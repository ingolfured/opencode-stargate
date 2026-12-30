import { spawn } from "node:child_process"
import { join, sep } from "node:path"
import { StringDecoder } from "node:string_decoder"
import { inside, label, toolMissing, type Point } from "./files.js"

const missingSearch = "Install ripgrep (rg) to search files"

export type Hit = Point & { path: string; detail: string; score: number }
export type Results = { items: Hit[]; status: string }
// Once the user navigates, preserve their path across incremental rankings.
// Keep one slot for it if a later batch pushes it beyond the top 500.
export function retainHit(page: Results, pinned: Hit) {
  const index = page.items.findIndex((hit) => hit.path === pinned.path)
  if (index >= 0) return { page, index }
  const items = [...page.items.slice(0, 499), pinned]
  return { page: { ...page, items }, index: items.length - 1 }
}
export function fuzzy(query: string, name: string) {
  const text = name.toLowerCase()
  let prev = -1,
    score = 0
  for (const c of query.toLowerCase()) {
    const idx = text.indexOf(c, prev + 1)
    if (idx < 0) return -Infinity
    score +=
      (idx === 0 || "/_- .".includes(text[idx - 1]) ? 15 : 0) +
      (idx === prev + 1 ? 6 : 0) -
      Math.min(12, idx - prev - 1)
    prev = idx
  }
  return score - name.length * 0.08
}
export function matches(lines: string[], query: string, max = 500) {
  const result: Point[] = []
  if (!query) return result
  const smart = query !== query.toLowerCase()
  const needle = smart ? query : query.toLowerCase()
  for (let row = 0; row < lines.length; row++) {
    const text = smart ? lines[row] : lines[row].toLowerCase()
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
      result.push({ row, col: i })
      if (result.length >= max) return result
    }
  }
  return result
}
// Scope discovery to the mounted panel. Never store a partial or failed scan.
export type PathCache = {
  current?: { root: string; hidden: boolean; names: string[]; expires: number }
  generation?: number
}

function filenames(
  root: string,
  query: string,
  hidden: boolean,
  flags: string[],
  send: (r: Results) => void,
  cache?: PathCache,
) {
  const saved = cache?.current
  const generation = cache?.generation
  const reuse = saved && saved.root === root && saved.hidden === hidden && saved.expires > performance.now()
  const names: string[] = reuse ? saved.names : []
  const child = reuse
    ? undefined
    : spawn("rg", [...flags, "--files", "-0", "."], { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
  let stopped = false,
    limited = false,
    seen = 0,
    found = 0,
    bytes = 0,
    next = 0
  const items: Hit[] = []
  const rank = (a: Hit, b: Hit) => b.score - a.score || a.path.localeCompare(b.path)
  let cutoff: Hit | undefined
  const prefix = root + (root.endsWith(sep) ? "" : sep)
  const trim = () => {
    items.sort(rank)
    if (items.length > 500) items.length = 500
    cutoff = items[499]
  }
  function emit(status: string) {
    trim()
    send({ items: items.slice(), status })
  }
  const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
  const needle = query.toLowerCase()
  function score(name: string) {
    const value = fuzzy(needle, name)
    if (!Number.isFinite(value)) return
    found++
    if (
      cutoff &&
      (value < cutoff.score ||
        (value === cutoff.score && name.localeCompare(cutoff.path.slice(prefix.length)) >= 0))
    )
      return
    items.push({
      path: prefix + name,
      score: value,
      row: 0,
      col: 0,
      detail: "",
    })
    if (items.length === 1500 || items.length === 500) trim()
  }
  async function run() {
    let deadline = performance.now() + 3
    function publish() {
      const now = performance.now()
      if (found && now >= next) {
        emit("Searching…")
        next = now + 40
      }
      deadline = now + 3
    }
    let failure: string | undefined
    if (child) {
      const exit = new Promise<number | null>((resolve) => {
        child.once("error", (error: NodeJS.ErrnoException) => {
          failure = error.code === "ENOENT" ? missingSearch : "Cannot start ripgrep (rg)"
        })
        child.once("close", resolve)
      })
      const decoder = new StringDecoder()
      let carry = ""
      scan: for await (const chunk of child.stdout) {
        if (stopped) return
        const batch = (carry + decoder.write(chunk)).split("\0")
        carry = batch.pop()!
        if (carry.length > 512 * 1024) {
          limited = true
          child.kill()
          break
        }
        for (const line of batch) {
          // rg emits ./relative paths. Reject absolute and traversal segments before scoring.
          const name = line.startsWith("." + sep) ? line.slice(2) : line
          if (
            !name ||
            name.startsWith(sep) ||
            /(?:^|\/)\.\.?(?:\/|$)/.test(name) ||
            (sep === "\\" && !inside(root, join(root, name)))
          )
            continue
          bytes += name.length
          if (cache && bytes <= 12 * 1024 * 1024) names.push(name)
          score(name)
          if (++seen >= 200000) {
            limited = true
            child.kill()
            break scan
          }
          if ((seen & 255) === 0 && ((next === 0 && found >= 9) || performance.now() >= deadline)) {
            publish()
            await pause()
            if (stopped) return
          }
        }
      }
      const code = await exit
      if (stopped) return
      if (failure) return emit(failure)
      if (!limited && code !== 0 && code !== 1) return emit("Incomplete · check access")
      if (!limited && cache && cache.generation === generation && names.length === seen)
        cache.current = { root, hidden, names, expires: performance.now() + 30000 }
    } else {
      for (const name of names) {
        score(name)
        if ((++seen & 255) === 0 && ((next === 0 && found >= 9) || performance.now() >= deadline)) {
          publish()
          await pause()
          if (stopped) return
        }
      }
    }
    if (!stopped)
      emit(
        limited
          ? seen >= 200000
            ? "200k cap · Esc, C on dir"
            : "Incomplete · check paths"
          : found
            ? (found > 500 ? "Top 500 of " : "") + found + (found === 1 ? " result" : " results")
            : "No matches",
      )
  }
  send({ items: [], status: "Searching…" })
  void run().catch(() => {
    child?.kill()
    if (!stopped) emit("Incomplete · check access")
  })
  return () => {
    stopped = true
    child?.kill()
  }
}

export function search(
  root: string,
  query: string,
  content: boolean,
  hidden: boolean,
  send: (result: Results) => void,
  cache?: PathCache,
  symbol = false,
) {
  if (!query) {
    send({ items: [], status: "Type to search" })
    return () => {}
  }
  if (toolMissing("rg")) {
    send({ items: [], status: missingSearch })
    return () => {}
  }
  const flags = ["--no-config", "--no-follow", "--glob", "!.git", ...(hidden ? ["--hidden"] : [])]
  if (!content) return filenames(root, query, hidden, flags, send, cache)
  const args = [
    ...flags,
    ...(symbol ? ["--case-sensitive", "--word-regexp"] : ["--smart-case"]),
    "--fixed-strings",
    "--json",
    "--max-filesize",
    "4M",
    "--",
    query,
    ".",
  ]
  const child = spawn("rg", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
  let items: Hit[] = [],
    found = 0,
    published = 0,
    scheduledFast = false,
    stopped = false,
    limited = false,
    carry = "",
    timer: ReturnType<typeof setTimeout> | undefined
  const decoder = new StringDecoder()
  const emit = (status: string) => {
    if (stopped) return
    items = items.slice(0, 500)
    send({ items: items.slice(), status })
  }
  emit("Searching…")
  function push(path: string, score: number, row = 0, col = 0, detail = "") {
    if (!inside(root, path)) return
    items.push({ path, row, col, score, detail })
    found++
    if (found >= 500) {
      limited = true
      child.kill()
    }
  }
  function stop() {
    stopped = true
    clearTimeout(timer)
    child.kill()
  }
  child.stdout.on("data", (chunk: Buffer) => {
    if (stopped || limited) return
    const batch = (carry + decoder.write(chunk)).split("\n")
    carry = batch.pop()!
    if (carry.length > 512 * 1024) {
      limited = true
      child.kill()
      return
    }
    for (const line of batch) {
      if (limited) break
      try {
        const { type, data } = JSON.parse(line)
        if (type !== "match" || !data.path.text || !data.lines.text) continue
        const col = Buffer.from(data.lines.text).subarray(0, data.submatches[0].start).toString().length
        push(
          join(root, data.path.text),
          0,
          data.line_number - 1,
          col,
          symbol
            ? data.lines.text.slice(0, 16000)
            : label(data.lines.text.slice(Math.max(0, col - 32), col + 100)).trim(),
        )
      } catch {
        limited = true
        child.kill()
      }
    }
    if (found === published || limited) return
    // A sparse first batch can paint within a frame. Coalesce dense
    // batches so we avoid redrawing the picker just before it fills.
    const fast = !published && found <= 8
    if (scheduledFast && !fast) {
      clearTimeout(timer)
      timer = undefined
    }
    scheduledFast = fast
    timer ??= setTimeout(
      () => {
        timer = undefined
        published = found
        emit("Searching…")
      },
      fast ? 8 : 45,
    )
  })
  child.on("error", (error: NodeJS.ErrnoException) => {
    emit(error.code === "ENOENT" ? missingSearch : "Cannot start ripgrep (rg)")
    stop()
  })
  child.on("close", (code) => {
    clearTimeout(timer)
    emit(
      limited
        ? "Limit reached · refine query"
        : code !== 0 && code !== 1
          ? "Incomplete · check access"
          : found
            ? (found > 500 ? "Top 500 of " : "") + found + (found === 1 ? " result" : " results")
            : "No matches",
    )
    stopped = true
  })
  return stop
}
