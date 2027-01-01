import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { fixture, terminal } from "../../support/terminal.js"
import { setupPR } from "../../support/github.js"

const altG = "\x1bg"
async function accountMenu(ui, action = "GitHub account & limits") {
  await ui.press("\x0b", /GitHub account & limits/)
  assert.doesNotMatch(ui.screen(), /Alt\+[IL]\b/)
  // The chosen action may follow the PR, picker or sign-in actions.
  const lines = ui.screen().split("\n")
  const start = lines.findIndex((s) => s.includes("▶ "))
  const end = lines.findIndex((s, i) => i >= start && s.includes(action))
  assert.ok(start >= 0 && end >= start, ui.screen())
  ui.key("j".repeat(end - start) + "\r")
}
const cli = `#!/bin/sh
if [ "$2" = token ]; then
  [ -f "$HOME/approved" ] || exit 1
  echo test-login
  exit 0
fi
[ "$*" = 'auth login --hostname github.com --web' ] || exit 1
trap 'touch "$HOME/stopped"; exit 1' TERM
echo 'ignore unsafe-output https://invalid.example/' >&2
printf '! First copy your one-time code: TEST-' >&2
sleep .04
echo '1234' >&2
while [ ! -f "$HOME/approved" ]; do sleep .04; done
`

async function setup(t, missing = false) {
  const box = await fixture(t, { receiver: true, startHome: true })
  const data = await setupPR(box)
  delete box.env.GH_TOKEN
  const install = (script) => writeFile(join(box.home, "bin", "gh"), script, { mode: 0o755 })
  await install(missing ? "#!/nonexistent/stargate-gh\n" : cli)
  await writeFile(join(box.home, "bin", "xdg-open"), '#!/bin/sh\necho "$1" >> "$HOME/opened"\n', {
    mode: 0o755,
  })
  const save = () => writeFile(join(box.home, "github.json"), JSON.stringify(data))
  const approve = () => writeFile(join(box.home, "approved"), "")
  return { box, data, save, approve, install }
}
async function read(box, name) {
  for (let i = 0; i < 80; i++) {
    const value = await box.read(name).catch(() => undefined)
    if (value !== undefined) return value
    await sleep(25)
  }
  assert.fail("No " + name)
}
test("Alt+G sign-in from a rate limit opens only GitHub and automatically retries with the new credential", async (t) => {
  const { box, data, save, approve } = await setup(t)
  data.anonymousLimit = true
  await save()
  const ui = await terminal(t, box, 105, 26)
  await ui.press(altG, /GitHub rate limit/)
  assert.match(ui.screen(), /Signed out · Sign in/)
  await ui.press("\x1bi\x1bl\x0b", /GitHub account & limits/)
  assert.doesNotMatch(await box.read("github-calls"), /GET rate_limit/)
  await ui.press("\x1b", (s) => !s.includes("GitHub account & limits"))
  await accountMenu(ui, "Sign in to GitHub")
  await ui.until(/TEST-1234/)
  assert.doesNotMatch(ui.screen(), /unsafe-output|invalid.example/)
  await assert.rejects(box.read("opened"), { code: "ENOENT" })
  await assert.rejects(box.read("clipboard"), { code: "ENOENT" })
  await ui.press("y", /Code copied/)
  assert.equal(await box.read("clipboard"), "TEST-1234")
  ui.key("\r")
  assert.equal(await read(box, "opened"), "https://github.com/login/device\n")
  await approve()
  await ui.until(/Checks failed/)
  assert.doesNotMatch(ui.screen(), /TEST-1234|test-login|Alt\+L|rate limit/)
  await assert.rejects(box.read("published"), { code: "ENOENT" })
})
test("Alt+G picker sign-in preserves my requests, handles cancellation and accepts a click", async (t) => {
  const { box, data, save, approve } = await setup(t)
  data.pulls = [data["pulls/73"]]
  await save()
  const ui = await terminal(t, box, 106, 26)
  await ui.press(altG, /#73\s+Cap request/)
  await ui.press("\x12", /Sign in to GitHub or replace/)
  const point = "0;" + (ui.screen().split("\n")[0].indexOf("Sign in") + 2) + ";1"
  await ui.press("\x1b[<" + point + "M\x1b[<" + point + "m", /TEST-1234/)
  await ui.press(
    "\x1b[200~ignored\x1b[201~\x1b",
    (s) => !s.includes("TEST-1234") && s.includes("Requested from me"),
  )
  await read(box, "stopped")
  assert.doesNotMatch(ui.screen(), /ignored/)
  await accountMenu(ui, "Sign in to GitHub")
  await ui.until(/TEST-1234/)
  await approve()
  await ui.until(/#73\s+Cap request/)
  assert.match(ui.screen(), /Requested from me/)
  assert.match(await box.read("queries"), /user-review-requested:reviewer/)
  await ui.press("\r", /PR #73/)
  assert.doesNotMatch(ui.screen(), /Alt\+L/)
})
test("missing GitHub CLI offers installation and retry, failed login stays private and public reading still works", async (t) => {
  const { box, install } = await setup(t, true)
  const ui = await terminal(t, box, 79, 22)
  await ui.press(altG, /PULL REQUEST/)
  await accountMenu(ui, "Sign in to GitHub")
  await ui.until(/Enter Get CLI/)
  ui.key("\r")
  assert.equal(await read(box, "opened"), "https://cli.github.com/\n")
  await install("#!/bin/sh\necho unsafe-output >&2\nexit 1\n")
  await ui.press("r", /Sign-in incomplete/)
  assert.doesNotMatch(ui.screen(), /unsafe-output/)
  await ui.press("\x03", (s) => s.includes("PULL REQUEST") && !s.includes("Sign-in incomplete"))
  await ui.press("n", /timeout = 750/)
})

test("account panel is on demand, preserves a PR search and refreshes only limits", async (t) => {
  const { box, data, save, approve } = await setup(t)
  await approve()
  const core = { remaining: 4981, limit: 5000, reset: 1800000000 }
  data.rate_limit = {
    resources: { core, search: { ...core, limit: 30, remaining: 20 }, graphql: { ...core, remaining: 3901 } },
  }
  await save()
  const ui = await terminal(t, box, 100, 26)
  await ui.press(altG, /Checks failed/)
  assert.doesNotMatch(ui.screen(), /@reviewer|GraphQL points|Remaining|4,981/)
  await ui.press("\x0b", /GitHub account & limits/)
  await ui.press("\x1b", (s) => !s.includes("GitHub account & limits"))
  assert.doesNotMatch(await box.read("github-calls"), /GET (user|rate_limit)/)
  await accountMenu(ui)
  await ui.until(/@reviewer\s+·\s+GitHub CLI/)
  assert.match(ui.screen(), /Requests +4,981 \/ 5,000 +\d\d:\d\d:\d\d/)
  assert.match(ui.screen(), /PR searches +20 \/ 30/)
  assert.match(ui.screen(), /GraphQL points +3,901 \/ 5,000/)
  assert.doesNotMatch(ui.screen(), /test-login/)
  core.remaining = 4481
  await save()
  await ui.press("\r", /4,481/)
  await ui.press("\x1b", (s) => !s.includes("Refresh limits"))
  await ui.press("dgmaya", /#73\s+Cap request/)
  await ui.press("\x0b", /GitHub account & limits/)
  await ui.press("jj\r", /@reviewer/)
  await ui.press("\x1b", (s) => !s.includes("Refresh limits") && s.includes("› maya"))
  assert.match(ui.screen(), /▸ #73/)
  const calls = await box.read("github-calls")
  assert.equal(calls.match(/GET user\n/g)?.length, 1)
  assert.equal(calls.match(/GET rate_limit\n/g)?.length, 3)
  data.hold = "rate_limit"
  await save()
  await accountMenu(ui)
  await ui.until(/Loading…  Esc Cancel/)
  await ui.press("\x1b", (s) => !s.includes("GitHub account & limits"))
  await ui.press("\r", /PR #73/)
})

test("signed-out account panel stays accessible at zero quota and opens the existing sign-in flow", async (t) => {
  const { box, data, save } = await setup(t)
  data.limit = "pulls"
  data.rate_limit = { resources: { core: { remaining: 0, limit: 60, reset: 1800000000 } } }
  await save()
  const ui = await terminal(t, box, 78, 22)
  await ui.press(altG, /GitHub rate limit/)
  await accountMenu(ui)
  await ui.until(/Shared public limit/)
  assert.match(ui.screen(), /Requests +0 \/ 60/)
  assert.doesNotMatch(await box.read("github-calls"), /GET user/)
  await ui.press("j\r", /TEST-1234/)
  await ui.press("\x1b", (s) => !s.includes("TEST-1234") && s.includes("GitHub rate limit"))
  await read(box, "stopped")
})

test("account menu works during branch discovery and returns to the automatic PR picker", async (t) => {
  const { box, data, save, approve } = await setup(t)
  await approve()
  data.pulls = [data["pulls/73"]]
  data.hold = "pulls"
  await save()
  const ui = await terminal(t, box, 92, 24)
  await ui.press(altG, /GitHub PR/)
  await accountMenu(ui)
  await ui.until(/@reviewer/)
  await writeFile(join(box.home, "release"), "")
  await ui.until(/No open PR for this branch/)
  await ui.press("\x1b", (s) => !s.includes("Refresh limits") && s.includes("#73"))
  await ui.press("\x1b", /Ask anything/)
})
