import { createHash } from "node:crypto"

// Shared by the picker, PR and commit readers within this OpenCode process.
// A search quota must not prevent a direct PR lookup, or vice versa.
const pauses = new Map<string, number>()
export class RateLimit extends Error {
  constructor(
    readonly until: number,
    anonymous = false,
  ) {
    super(
      "GitHub rate limit · retry after " +
        new Date(until).toTimeString().slice(0, 8) +
        " · Alt+R local review" +
        (anonymous ? " · Anonymous" : ""),
    )
  }
}

export function budget(token?: string) {
  const id = token ? createHash("sha256").update(token).digest("hex") : "public"
  const until = (pool = "core") => {
    const end = pauses.get(id + pool)
    if (end && end > Date.now()) return end
    pauses.delete(id + pool)
  }
  async function observe(pool: string, response: Response) {
    const { headers, status } = response
    const empty = headers.get("x-ratelimit-remaining") === "0"
    const delay = Number(headers.get("retry-after"))
    if (!empty && status !== 429 && !(status === 403 && delay > 0)) {
      if (status !== 403 || !response.body) return
      // Some secondary limits only mention throttling in the JSON message.
      const stream = response.body.getReader()
      const chunk = await stream.read().catch(() => undefined)
      await stream.cancel().catch(() => {})
      stream.releaseLock()
      if (!chunk?.value || !/rate limit/i.test(new TextDecoder().decode(chunk.value.subarray(0, 2048))))
        return
    }
    const now = Date.now()
    const reset = empty ? Number(headers.get("x-ratelimit-reset")) * 1000 : 0
    const valid = (ms: number) => (Number.isSafeInteger(ms) && ms > now && ms <= now + 86400000 ? ms : 0)
    const end = Math.max(valid(now + delay * 1000), valid(reset), until(pool) ?? 0) || now + 60000
    if (pauses.size >= 24) pauses.delete(pauses.keys().next().value!)
    pauses.set(id + pool, end)
    if (!response.ok && status !== 304) {
      await response.body?.cancel()
      throw new RateLimit(end, !token)
    }
  }
  return { id, until, observe }
}
