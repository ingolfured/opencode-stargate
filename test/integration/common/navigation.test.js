import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { feature, git } from "../../support/review.js"
import { env } from "../../support/env.js"
import { compareFiles, lineHistory } from "../../../dist/git/inspect.js"
import { filePosition, identifierAt, sourceColumn, wrapOffset } from "../../../dist/common/navigation.js"
import { languageQuery, closeServers } from "../../../dist/common/lsp.js"
import { treeActions, scope } from "../../../dist/explorer/context.js"

const signal = new AbortController().signal
test("click columns and pasted locations use source coordinates inside the root", () => {
  assert.deepEqual(filePosition("/src", "a b.ts:87:2"), { path: "/src/a b.ts", row: 86, col: 1 })
  assert.equal(filePosition("/src", "file.ts:1").col, 0)
  for (const s of ["../file:4", "a:0", ".git/config:1", "/private/file:2"])
    assert.equal(filePosition("/src", s), undefined)
  assert.equal(sourceColumn("abc", 1), 1)
  assert.equal(sourceColumn("abc", -1), -1)
  assert.equal(sourceColumn("a\u0301界\tok", 7), 4)
  assert.equal(sourceColumn("界", 8), 1)
  assert.equal(identifierAt("foo a", 3), false)
  assert.equal(identifierAt("foo a", 4), true)
  assert.equal(identifierAt("hello 10", 6), false)
  assert.equal(identifierAt("foo2", 3), true)
  const layout = { lineSources: [0, 1, 1, 2], lineStartCols: [0, 21, 101, 153] }
  assert.equal(wrapOffset(layout, 2), 80)
  assert.equal(wrapOffset(layout, 3), 0)
})
test("context actions use explicit targets, keep staged operations and reject replaced rows", async (t) => {
  const root = await tempDirectory(t)
  const a = join(root, "first"),
    b = join(root, "second")
  await writeFile(a, "alpha\n")
  await writeFile(b, "beta\n")
  let rows, page
  const events = []
  const ui = {
    menu: (_, list) => {
      rows = list
    },
    load: async (_, fn) => {
      page = await fn(signal)
    },
  }
  const marks = new Set([a, b])
  assert.deepEqual(scope("c", marks), ["c"])
  const run = (key, paths) => events.push({ key, paths })
  const show = (path, fields = {}, staged = false) =>
    treeActions(ui, { path, ...fields }, root, marks, new Map(), false, staged, run)
  const find = (name) => rows.find((x) => x.name.startsWith(name))
  show(a)
  await find("Ask").run()
  assert.deepEqual(events, [{ key: "ask", paths: [a, b] }])
  await find("Compare").run()
  assert.match(page.body, /\+beta/)
  await page.items[0].run()
  assert.match(page.body, /\+alpha/)
  find("More").run()
  await find("Move to Wastebasket").run()
  assert.equal(events.at(-1).key, "delete")
  show(a, {}, true)
  assert.ok(find("Paste"))
  marks.clear()
  show(a)
  await find("Edit").run()
  await writeFile(a, "replaced data")
  await assert.rejects(find("Rename").run(), /changed/)
  show(root, { folder: true })
  await find("Bookmark").run()
  show(b, { link: true })
  assert.ok(rows[0].disabled)
  assert.match(await compareFiles([a, a], [root, root], signal), /Identical/)
  await assert.rejects(compareFiles([a], [root], signal))
  await writeFile(b, "\0")
  await assert.rejects(compareFiles([a, b], [root, root], signal), /Binary/)
})
test("line history separates local edits from commits with PR references", async (t) => {
  const root = await tempDirectory(t)
  await feature(root)
  await git(root, "remote", "add", "origin", "git@github.com:org/project.git")
  const path = join(root, "config.ts")
  assert.match((await lineHistory(root, path, 1, signal)).body, /uncommitted/)
  await git(root, "commit", "-am", "Test (#68)")
  const info = await lineHistory(root, path, 1, signal)
  assert.equal(info.link, "https://github.com/org/project/pull/68")
  assert.match((await lineHistory(root, path, 1, signal, info.sha)).body, /Test/)
  await assert.rejects(lineHistory(root, path, 1, signal, "wrong"))
})
test("capable servers are reused across requests and return diagnostics and nested outlines", async (t) => {
  const root = await tempDirectory(t),
    path = join(root, "Screen.tsx"),
    server = join(root, "server.mjs")
  await writeFile(path, "const Row = () => <p/>")
  await writeFile(
    server,
    `#!/usr/bin/env node
 import {appendFileSync} from "node:fs"
 appendFileSync("starts","1")
 let buf=""
 function send(o){const s=JSON.stringify(o);process.stdout.write("Content-Length: "+Buffer.byteLength(s)+"\\r\\n\\r\\n"+s)}
 const range={start:{line:0,character:6}}
 process.stdin.on("data",chunk=>{
   buf+=chunk.toString()
   while(buf.includes("\\r\\n\\r\\n")){
     const i=buf.indexOf("\\r\\n\\r\\n"), end=i+4+Number(buf.slice(0,i).split(": ")[1])
     if(end>buf.length)return
     const m=JSON.parse(buf.slice(i+4,end));buf=buf.slice(end)
     const id=m.id,uri=m.params.textDocument?.uri
     if(id===1)send({id,result:{capabilities:{}}})
     else if(m.method.endsWith("hover")){
       send({method:"textDocument/publishDiagnostics",params:{uri,diagnostics:[{message:"expected text",range}]}})
       send({id,result:{contents:[{value:"type Row"},"Docs"]}})
     }else if(m.method.endsWith("documentSymbol"))send({id,result:[{name:"Class",range,children:[{name:"method",selectionRange:range}]}]})
     else if(id)send({id,result:{targetUri:uri,targetSelectionRange:range}})
   }
 })
 `,
    { mode: 0o755 },
  )
  env(t, "STARGATE_LSP_TYPESCRIPT", server)
  t.after(closeServers)
  const query = (m) => languageQuery(root, path, { line: 0, character: 6 }, m, signal)
  const { readFile } = await import("node:fs/promises")
  assert.match((await query("hover")).summary, /type Row\n\nDocs\n\nDiagnostic · expected text/)
  assert.deepEqual(
    (await query("documentSymbol")).outline.map((r) => r.name),
    ["Class", "method"],
  )
  assert.equal((await query("definition")).points[0].col, 6)
  assert.equal(await readFile(join(root, "starts"), "utf8"), "1")
})
