import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { writeFile } from "node:fs/promises"
import { tempDirectory } from "../../support/temp.js"
import { names, lookup } from "../../../dist/common/symbols.js"

test("symbol lookup prefers definitions and filters same-prefix matches", async (t) => {
  const root = await tempDirectory(t)
  const path = join(root, "call.ts")
  await writeFile(path, "greet(name)\ngreetAll()\nGREET()\n")
  await writeFile(join(root, "lib.ts"), "export function greet(name:string) {}")
  await writeFile(join(root, "lib.test.ts"), "describe(greet)")
  assert.deepEqual(
    names("const x = lib.greet(x)", 15).map((n) => n.name),
    ["greet", "x", "lib"],
  )
  assert.equal(names("   //").length, 0)
  for (const definition of [true, false]) {
    const results = await lookup(
      { root, path, text: "greet(name)", row: 0 },
      { name: "greet", col: 0 },
      definition,
      new AbortController().signal,
    )
    assert.match(results.source, /Text/)
    assert.equal(results.items[0].kind, "Definition")
    assert.equal(results.items.length, definition ? 1 : 3)
    if (!definition) assert.ok(results.items.some((i) => i.kind === "Test"))
  }
})

test("language-server locations are scoped, previewed, and cancellable", async (t) => {
  const { excerpt, displayPath } = await import("../../../dist/common/symbols.js")
  const root = await tempDirectory(t)
  const path = join(root, "index.ts")
  const server = join(root, "test-server")
  await writeFile(path, "call()\n")
  await writeFile(
    server,
    `#!/usr/bin/env node
 const frame=o=>{const s=JSON.stringify(o);return "Content-Length: "+Buffer.byteLength(s)+"\\r\\n\\r\\n"+s}
 process.stdin.on("data",data=>{
 if(data.includes('"initialize"'))process.stdout.write(frame({id:1,result:{}}))
 if(data.includes('"id":2')){
 const uri=require("url").pathToFileURL(process.cwd()+"/index.ts").href
 const range={start:{line:0,character:0}}
 process.stdout.write(frame({id:2,result:[{uri,range},{uri:"file:///etc/passwd",range}]}))
 }
 })`,
    { mode: 0o755 },
  )
  const key = "STARGATE_LSP_TYPESCRIPT"
  const old = process.env[key]
  t.after(() => {
    if (old === undefined) delete process.env[key]
    else process.env[key] = old
  })
  process.env[key] = server
  const target = { root, path, text: "call()", row: 0 }
  const signal = new AbortController().signal
  for (const d of [true, false]) {
    const result = await lookup(target, { name: "call", col: 0 }, d, signal)
    assert.equal(result.source, "Language server")
    assert.equal(result.items.length, 1)
    assert.equal(displayPath(target, result.items[0]), "index.ts:1")
    assert.equal((await excerpt(target, result.items[0], signal))[0], "call()")
  }
  const stop = new AbortController()
  const pending = lookup(target, { name: "call", col: 0 }, true, stop.signal)
  stop.abort()
  await assert.rejects(pending)
})
