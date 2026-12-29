import type { Context } from "@opencode/plugin/tui/context"
import { remote, verifyPull } from "../github/pulls.js"
import { compare, lastTurn, repository, type Repo, type Comparison } from "../git/comparison.js"
import {
  digest,
  reviewID,
  matchingCheckout,
  localID,
  sourceID,
  sinceSource,
  pullSource,
  pending,
  requestText,
  threads,
  type Book,
  type Attempt,
  type Note,
} from "./feedback.js"
import { checkpoint, discard, identity, snapshot, writeBook, linkFixes, verifyFixes } from "./store.js"

export type Destination = { session?: string; directory: string; active: () => boolean }
export function targetReady(ctx: Context, d: Destination) {
  if (!d.active()) throw Error("Review is no longer active")
  if (!d.session) {
    if (ctx.location?.workspaceID || ctx.location?.directory !== d.directory)
      throw Error("Home directory changed")
    return
  }
  const route = ctx.ui.router.current()
  const loc = ctx.data.session.get(d.session)?.location
  if (
    route.type !== "session" ||
    route.sessionID !== d.session ||
    ctx.ui.panel.current()?.sessionID !== d.session ||
    ctx.location?.workspaceID ||
    loc?.directory !== d.directory
  )
    throw Error("Session changed")
  if (ctx.data.session.status(d.session) !== "idle") throw Error("Agent busy · wait until idle")
}
export async function validateNotes(
  repo: Repo,
  dir: string,
  b: Book,
  notes: Note[],
  ctx: Context,
  d: Destination,
  signal: AbortSignal,
) {
  const fresh = await repository(d.directory, signal)
  if (repo.pull) {
    const p = repo.pull
    if (
      reviewID(repo) !== b.review ||
      fresh.head !== repo.head ||
      fresh.branch !== repo.branch ||
      fresh.root !== repo.root ||
      (await remote(fresh, signal)) !== p.slug
    )
      throw Error("Checkout changed · refresh the review")
    return new Set(
      notes
        .filter(
          (n) =>
            n.scope !== "github" ||
            n.source !== pullSource(p) ||
            (n.quote &&
              !p.discussion.some(
                (q) => q.id === n.quote!.id && q.body === n.quote!.body && q.author === n.quote!.author,
              )),
        )
        .map((n) => n.id),
    )
  }
  if (repo.fixes) {
    fresh.fixes = repo.fixes
    await verifyFixes(fresh, b, signal)
  }
  if (reviewID(fresh) !== b.review || fresh.head !== repo.head)
    throw Error("Branch changed · refresh the review")
  const scopes = new Map<string, Comparison>()
  const stale = new Set<string>()
  const history = repo.fixes ? threads(b) : undefined
  for (const n of notes) {
    if (history && n.quote && !n.anchor) {
      const parent = n.followup && b.notes.find((item) => item.id === n.followup)
      const q = parent && history.roots.get(parent.id)?.quote
      if (
        !parent ||
        !parent.sent ||
        parent.file !== n.file ||
        n.scope !== "since" ||
        !q ||
        q.id !== n.quote.id ||
        q.body !== n.quote.body ||
        n.source !== sinceSource(b.snapshot)
      )
        stale.add(n.id)
      continue
    }
    let s = scopes.get(n.source)
    if (!s) {
      s =
        n.scope === "turn"
          ? await lastTurn(fresh, ctx.client, d.session, signal)
          : await compare(
              fresh,
              n.scope,
              n.base === repo.defaultBase ? "" : n.base,
              signal,
              checkpoint(dir, b.snapshot),
            )
      scopes.set(n.source, s)
    }
    const f = s.files.find((x) => x.file === n.file)
    if (!f || sourceID(s) !== n.source || (await identity(s, f, signal)) !== n.stamp) stale.add(n.id)
  }
  return stale
}
export async function settle(dir: string, b: Book, accepted: boolean, messageID?: string) {
  const attempt = b.attempt!
  const next = await writeBook(dir, b, (book) => {
    if (accepted) {
      for (const n of book.notes)
        if (attempt.ids.includes(n.id)) {
          n.status = "sent"
          n.sent = attempt.id
          if (attempt.analysis) n.analysis = true
        }
      book.run = { id: attempt.id, target: attempt.target, messageID, hash: digest(attempt.text) }
      if (!attempt.analysis) {
        book.snapshot = attempt.snapshot
        book.gap = attempt.reason
        delete book.link
      }
    }
    delete book.attempt
  })
  if (accepted && attempt.fixes && attempt.snapshot) {
    // A failure updating the shortcut must never replay a delivered message.
    // The PR still has the original receipt and can be opened via d f.
    await linkFixes(dir, next, attempt.fixes).catch(() => {})
  }
  if (!attempt.analysis) await discard(dir, accepted ? b.snapshot : attempt.snapshot).catch(() => {})
  return next
}
export function foundReceipt(ctx: Context, a: Attempt) {
  return (
    !!a.target && ctx.data.session.message.list(a.target).some((m) => m.type === "user" && m.text === a.text)
  )
}
type Options = {
  ctx: Context
  dest: Destination
  repo: Repo
  dir: string
  book: Book
  id: string
  signal: AbortSignal
  allowGap?: string
  progress?: (done: number, total: number) => void
  dispatch?: () => void
  update: (book: Book) => void
  recheck: (ids: Set<string>) => void
  warn: (reason: string) => void
}
export async function sendReview(o: Options) {
  const { ctx, dest, repo, dir, book, id, signal, update } = o
  if (book.attempt) throw Error("Delivery unknown · check the original chat")
  if (book.run && !book.run.outcome) throw Error("Wait for the previous review to finish")
  const text = requestText(book, repo, id)
  if (!text) throw Error("Nothing to send")
  if (Buffer.byteLength(text) > 128 * 1024) throw Error("Review exceeds 128 KiB · send fewer notes")
  const check = () => {
    signal.throwIfAborted()
    targetReady(ctx, dest)
  }
  check()
  const notes = pending(book, repo)
  const attempt: Attempt = { id, text, target: dest.session ?? "", ids: notes.map((n) => n.id) }
  const local: Repo = {
    root: repo.root,
    head: repo.head,
    branch: repo.branch,
    remote: repo.remote,
    defaultBase: repo.defaultBase,
  }
  if (repo.pull && !matchingCheckout(repo)) attempt.analysis = true
  else {
    const pr = repo.pull ?? repo.fixes
    if (pr) attempt.fixes = { slug: pr.slug, number: pr.number }
    const working = await compare(local, "working", "", signal)
    try {
      attempt.snapshot = await snapshot(dir, working, signal, o.progress)
      if (pr) attempt.snapshot.local = localID(local)
    } catch (e) {
      signal.throwIfAborted()
      const reason = e instanceof Error ? e.message : ""
      if (!/^(No complete|More than 512|Sensitive,|Binary file|Snapshot exceeds)/.test(reason)) throw e
      if (o.allowGap !== reason) {
        o.warn(reason)
        return
      }
      attempt.reason = reason
    }
  }
  async function checkPull() {
    if (!repo.pull) return
    const changed = await verifyPull(
      repo.pull,
      signal,
      notes.flatMap((n) => (n.quote ? [n.quote] : [])),
    )
    if (changed.size) {
      o.recheck(new Set(notes.filter((n) => n.quote && changed.has(n.quote.id)).map((n) => n.id)))
      throw Error("GitHub discussion changed · refresh and recheck the flagged notes")
    }
  }
  let locked: Book
  try {
    const invalid = await validateNotes(repo, dir, book, notes, ctx, dest, signal)
    if (invalid.size) {
      o.recheck(invalid)
      throw Error("Needs recheck · update or resolve flagged comments")
    }
    // Reject withdrawn feedback before creating a conversation on Home.
    if (!dest.session && notes.some((n) => n.quote)) await checkPull()
    check()
    locked = await writeBook(dir, book, (b) => {
      b.attempt = attempt
    })
  } catch (e) {
    await discard(dir, attempt.snapshot)
    throw e
  }
  update(locked)
  let started = false
  try {
    check()
    if (!dest.session) {
      const model = ctx.ui.model.current()
      const created = await ctx.client.session.create({
        location: { directory: dest.directory },
        model: model && { providerID: model.providerID, id: model.modelID, variant: model.variant },
      })
      if (!created.id || created.location.directory !== dest.directory)
        throw Error("New session location changed")
      locked = await writeBook(dir, locked, (b) => {
        b.attempt!.target = created.id
      })
      update(locked)
    }
    const target = locked.attempt!.target
    const session = await ctx.client.session.get({ sessionID: target })
    if (session.id !== target || session.location.directory !== dest.directory)
      throw Error("Target session changed")
    await checkPull()
    // Creating or resolving a session may take long enough for an agent or
    // a different terminal to update the checkout. Check again before dispatch.
    const invalid = await validateNotes(repo, dir, book, notes, ctx, dest, signal)
    if (invalid.size) {
      o.recheck(invalid)
      throw Error("Needs recheck")
    }
    if (attempt.snapshot) {
      const delta = await compare(local, "since", "", signal, checkpoint(dir, attempt.snapshot))
      if (delta.problem || delta.files.length) throw Error("Files changed")
    }
    check()
    o.dispatch?.()
    started = true
    const received = await ctx.client.session.prompt(
      { sessionID: target, text, delivery: "queue" },
      { signal: AbortSignal.timeout(12000) },
    )
    if (received?.sessionID !== target) throw Error("No confirmation")
    update(await settle(dir, locked, true, received.id))
    return target
  } catch (e) {
    const status = (e as { status?: number })?.status
    if (!started || (status && [400, 401, 403, 404, 409, 422].includes(status))) {
      update(await settle(dir, locked, false))
      signal.throwIfAborted()
      if (
        !started &&
        e instanceof Error &&
        /changed|recheck|busy/.test(e.message) &&
        !e.message.startsWith("Target session")
      )
        throw e
      throw Error(started ? "Rejected · comments kept for retry" : "Target unavailable · comments kept")
    }
    throw Error("Delivery unknown · check the original chat before retrying")
  }
}
