import test from "node:test"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { accountInfo, login } from "../../../dist/github/login.js"
import { api } from "../../../dist/github/pulls.js"

async function isolate(t) {
  const dir = await tempDirectory(t)
  const original = { ...process.env }
  t.after(() => {
    for (const name of ["GH_TOKEN", "GITHUB_TOKEN", "HOME", "PATH"]) {
      if (original[name] === undefined) delete process.env[name]
      else process.env[name] = original[name]
    }
  })
  delete process.env.GITHUB_TOKEN
  delete process.env.GH_TOKEN
  process.env.PATH = process.env.HOME = dir
  return (body) => writeFile(join(dir, "gh"), "#!/bin/sh\n" + body + "\n", { mode: 0o755 })
}
test("a missing GitHub CLI leaves no device-login timer holding the process open", async (t) => {
  const home = await tempDirectory(t)
  const script =
    'import {login} from "./dist/github/login.js"; if (await login(new AbortController().signal,()=>{}) !== "missing") throw Error("Expected missing CLI")'
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
    env: { PATH: home, HOME: home },
    timeout: 5000,
  })
})
test("GitHub CLI sign-in only exposes the device code and checks the resulting credential", async (t) => {
  const install = await isolate(t)
  const signal = new AbortController().signal
  const codes = []
  const attempt = () => login(signal, (code) => codes.push(code))
  assert.equal(await attempt(), "missing")
  await install("echo invalid >&2; exit 1")
  assert.equal(await attempt(), "failed")
  await install("exit 0")
  assert.equal(await attempt(), "failed")
  await install(`if [ "$2" = token ]; then echo example-credential; exit; fi
  echo 'do not display ABCD-0000 https://invalid.example/' >&2
  echo '! First copy your one-time code: ABCD-1234' >&2`)
  assert.equal(await attempt(), "done")
  assert.deepEqual(codes, ["ABCD-1234"])
})
test("a rejected CLI credential offers sign-in, while environment overrides need correcting first", async (t) => {
  const install = await isolate(t)
  await install("echo old-credential")
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }))
  const status = []
  const read = async () =>
    (await api("demo/project", new AbortController().signal, undefined, true, (v) => status.push(v))).read(
      "/pulls",
    )
  await assert.rejects(read(), /sign-in expired/)
  assert.deepEqual(status, [true, false])
  process.env.GITHUB_TOKEN = "configured"
  await assert.rejects(read(), /rejected GITHUB_TOKEN/)
  process.env.GH_TOKEN = "overrides"
  await assert.rejects(read(), /rejected GH_TOKEN/)
  assert.deepEqual(status, [true, false, true, true])
})

test("GitHub identity is credential-specific, expires, and is separate from uncached write verification", async (t) => {
  await isolate(t)
  const signal = new AbortController().signal
  const calls = []
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const core = { limit: 5000, remaining: 1234, reset: Math.round(now / 1000) + 1000 }
  let login = "alex"
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.redirect, "error")
    assert.ok(url === "https://api.github.com/rate_limit" || url === "https://api.github.com/user")
    calls.push(new URL(url).pathname)
    if (url.endsWith("/user")) return Response.json({ login })
    return Response.json({ resources: { core, search: { ...core, limit: 30, remaining: 42 } } })
  })
  process.env.GH_TOKEN = "example-A"
  const client = await api("org/repo", signal)
  await client.read("/user")
  const info = await accountInfo(signal)
  assert.match(info.body, /@alex +· +GH_TOKEN/)
  assert.match(info.body, /Requests +1,234 \/ 5,000/)
  assert.ok(info.body.includes(new Date(core.reset * 1000).toTimeString().slice(0, 8)))
  assert.match(info.body, /PR searches +Unavailable/)
  assert.doesNotMatch(info.body, /example-A/)
  assert.deepEqual(calls, ["/user", "/rate_limit"])
  login = "sam"
  await client.read("/user")
  assert.match((await accountInfo(signal)).body, /@sam/)
  now += 16 * 60000
  login = "changed"
  assert.match((await accountInfo(signal)).body, /@changed/)
  process.env.GH_TOKEN = "example-B"
  login = "injected\x1b[31m"
  const next = await accountInfo(signal)
  assert.match(next.body, /Username unavailable/)
  assert.doesNotMatch(next.body, /injected|@changed/)
  assert.deepEqual(calls.slice(2), ["/user", "/rate_limit", "/user", "/rate_limit", "/user", "/rate_limit"])
})

test("limits still read zero during a primary pause, and secondary throttling stops status retries", async (t) => {
  await isolate(t)
  const signal = new AbortController().signal
  process.env.GITHUB_TOKEN = "throttled-test"
  const calls = []
  let response
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(new URL(url).pathname)
    return response
  })
  const headers = {
    "x-ratelimit-remaining": "0",
    "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 300),
  }
  response = new Response(null, { headers, status: 403 })
  await assert.rejects((await api("org/repo", signal)).read("/pulls"), /rate limit/)
  response = Response.json(
    { resources: { core: { limit: 5000, remaining: 0, reset: Number(headers["x-ratelimit-reset"]) } } },
    { headers },
  )
  assert.match((await accountInfo(signal)).body, /Requests +0 \/ 5,000/)
  response = new Response(null, { status: 429, headers: { "retry-after": "12" } })
  assert.match((await accountInfo(signal)).body, /Requests +Unavailable/)
  assert.match((await accountInfo(signal)).body, /Username unavailable +· +GITHUB_TOKEN/)
  assert.deepEqual(calls, ["/repos/org/repo/pulls", "/rate_limit", "/rate_limit"])
})
