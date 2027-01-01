import { label } from "../common/files.js"
import { fuzzy } from "../common/search.js"
import type { Repo } from "../git/comparison.js"
import { api, credential, pullChoices, remote, type AuthStatus } from "./pulls.js"

const states = ["open", "merged", "closed", "all"]
const authors = ["", "author:@me", "-author:@me"]
export const myRequests = "user-review-requested:@me"

// Keep the state and author in the visible, editable filter. Free text stays
// local until the user explicitly requests a GitHub text search.
export function filters(raw: string) {
  let state = "open",
    author = ""
  const text: string[] = [],
    extra: string[] = []
  for (const token of raw.trim().split(/\s+/)) {
    const t = token.toLowerCase()
    if (/^(is|state):(open|merged|closed|all)$/.test(t)) state = t.split(":")[1]
    else if (/^-?(author:@?|@)[\w-]+(\[bot\])?$/.test(t)) {
      const name = token.replace(/^-?(author:)?@?/i, "")
      author = (t.startsWith("-") ? "-" : "") + "author:" + (name.toLowerCase() === "me" ? "@me" : name)
    } else if (
      /^-?((user-)?review-requested|reviewed-by|assignee|involves|head|base|label|draft|updated|review):[\w.@/<>+=-]+$/i.test(
        t,
      )
    )
      extra.push(t === myRequests ? myRequests : token)
    else if (t && t !== "is:pr") text.push(token)
  }
  return { state, author, extra, text: text.join(" ") }
}

function format(f: ReturnType<typeof filters>) {
  return (
    [f.state === "open" ? "" : "is:" + f.state, f.author, ...f.extra, f.text].filter(Boolean).join(" ") +
    (f.text ? "" : " ")
  )
}

export function toggleRequests(raw: string) {
  const f = filters(raw)
  const active = f.extra.includes(myRequests)
  f.extra = f.extra.filter((t) => !/^-?(user-)?review-requested:/i.test(t))
  if (!active) {
    f.state = "open"
    if (f.author === "author:@me") f.author = ""
    f.extra.unshift(myRequests)
  }
  return format(f)
}

export function cycle(raw: string, byAuthor: boolean, step = 1) {
  const f = filters(raw)
  const list = byAuthor ? authors : states
  const next = list[(list.indexOf(byAuthor ? f.author : f.state) + step + list.length) % list.length]
  if (byAuthor) f.author = next
  else f.state = next
  if (f.state !== "open" || f.author === "author:@me") f.extra = f.extra.filter((t) => t !== myRequests)
  return format(f)
}

export const direct = (text: string) => /^#?\d+$|^https?:/i.test(text)

export function searchKey(raw: string, online: boolean) {
  const { state, author, extra, text } = filters(raw)
  const mode = state === "all" ? "" : state === "closed" ? "is:closed is:unmerged" : "is:" + state
  // Never pass free-form qualifiers or boolean operators on to GitHub.
  const words =
    online && !direct(text)
      ? text
          .match(/[\p{L}\p{N}_-]+/gu)
          ?.map((w) => '"' + w + '"')
          .join(" ")
      : ""
  return [mode, author, ...extra, words].filter(Boolean).join(" ")
}

type Hit = {
  number: number
  title: string
  repository_url: string
  created_at: string
  updated_at: string
  state: string
  user?: { login: string }
  pull_request: { merged_at?: string | null }
}
type Results = { total_count: number; incomplete_results: boolean; items: Hit[] }

export function catalog(status?: AuthStatus) {
  let page = 1,
    until = "",
    total = 0,
    slug = "",
    done = false,
    partial = false
  const rows = new Map<number, string>()
  const people = new Map<string, number>()
  function view() {
    const remaining = Math.max(0, total - rows.size)
    return {
      slug,
      items: Array.from(rows.values()),
      people,
      total,
      remaining,
      partial,
      next: done ? 0 : Math.min(remaining, (11 - page) * 100),
    }
  }

  // Keep the continuation boundary on the same clock as the sort order.
  // Include ties across GitHub's 1,000-result windows and deduplicate by PR.
  async function load(
    repo: Repo,
    key: string,
    signal: AbortSignal,
    update: (data: ReturnType<typeof view>) => void,
    more = false,
  ) {
    const name = await remote(repo, signal)
    if (slug && name !== slug) throw Error("Remote changed · reopen picker")
    slug = name
    let search = key
    const sort = /(?:^|\s)(?:user-)?review-requested:/i.test(key) ? "updated" : "created"
    const token = (await credential(signal)) ?? ""
    const first = await api(slug, signal, token, false, status)
    if (search.includes(":@me")) {
      if (!first.authenticated) throw Error("Sign in to GitHub or replace @me with your username")
      const { value } = await first.read<{ login: string }>("/user")
      if (!/^[\w-]+$/.test(value.login)) throw Error("Unknown GitHub account")
      search = search.replaceAll(":@me", ":" + value.login)
    }
    const count = more ? 11 - page : 1
    for (let i = 0; i < count && !done; i++) {
      const q = ["repo:" + slug, "is:pr", search, until && sort + ":<=" + until].filter(Boolean).join(" ")
      const client = i ? await api(slug, signal, token, false, status) : first
      const { value } = await client.read<Results>(
        "/search/issues?q=" +
          encodeURIComponent(q) +
          "&sort=" +
          sort +
          "&order=desc&per_page=100&page=" +
          page,
      )
      signal.throwIfAborted()
      if (
        !Number.isSafeInteger(value.total_count) ||
        value.total_count < 0 ||
        !Array.isArray(value.items) ||
        value.items.length > 100
      )
        throw Error("Invalid GitHub results")
      const hits = value.items.map((p) => {
        if (
          !p.pull_request ||
          p.repository_url?.toLowerCase() !== "https://api.github.com/repos/" + slug.toLowerCase() ||
          !Number.isSafeInteger(p.number)
        )
          throw Error("Unexpected GitHub result")
        const state = p.pull_request.merged_at ? "Merged" : p.state === "closed" ? "Closed" : "Open"
        return [
          p.number,
          "#" + p.number + "  " + label(p.title) + "  @" + label(p.user?.login || "unknown") + "  · " + state,
        ] as const
      })
      if (!until) total = value.total_count
      for (const [i, [id, row]] of hits.entries()) {
        const login = value.items[i].user?.login
        if (login && !rows.has(id)) people.set(login, (people.get(login) ?? 0) + 1)
        rows.set(id, row)
      }
      partial ||= !!value.incomplete_results
      done = page * 100 >= value.total_count || !hits.length
      if (!done && page === 10) {
        const edge = value.items.at(-1)?.[sort === "updated" ? "updated_at" : "created_at"]
        if (!edge || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(edge) || (until && edge >= until)) {
          done = partial = true
        } else {
          until = edge
          page = 1
        }
      } else page++
      if (done && total !== rows.size) partial = true
      update(view())
    }
  }
  return { load, view }
}

export type CatalogPage = ReturnType<ReturnType<typeof catalog>["view"]>
export function choices(text: string, page?: CatalogPage) {
  const rows = page?.items ?? []
  if (!text) return rows
  if (direct(text)) return pullChoices(text, rows, page?.slug)
  return rows
    .map((row) => ({ row, score: fuzzy(text, row) }))
    .filter((m) => Number.isFinite(m.score))
    .sort((a, b) => b.score - a.score)
    .map((m) => m.row)
}

export async function contributors(repo: Repo, signal: AbortSignal) {
  const slug = await remote(repo, signal)
  const { value } = await (await api(slug, signal)).read<{ login: string }[]>("/contributors?per_page=100")
  return value.map((row) => row.login).filter(Boolean)
}

export function authorChoices(part: string, recent: Map<string, number> | undefined, top: string[]) {
  const names = new Map<string, string>()
  for (const login of [...(recent?.keys() ?? []), ...top])
    if (/^[\w-]+(\[bot\])?$/i.test(login)) names.set(login.toLowerCase(), login)
  const matches = [...names.values()]
    .map((name) => ({
      name,
      score: part ? fuzzy(part, name) : 0,
      bot: Number(name.endsWith("[bot]")),
      count: recent?.get(name) ?? 0,
    }))
    .filter((p) => Number.isFinite(p.score))
    .sort((a, b) => a.bot - b.bot || b.score - a.score || b.count - a.count)
    .map((p) => "@" + p.name)
  if (part && !names.has(part.toLowerCase())) {
    if (part === "me") matches.unshift("@me")
    else matches.push("@" + part)
  }
  return matches
}
