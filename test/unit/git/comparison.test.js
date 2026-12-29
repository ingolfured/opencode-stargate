import test from "node:test"
import assert from "node:assert/strict"
import { changes, sensitive } from "../../../dist/git/comparison.js"
test("reject inconsistent NUL-delimited stats and sensitive path previews", () => {
  assert.throws(() => changes(":100644 100644 a b M\0file\0" + "1\t2\tother\0", new Set()), /inconsistent/)
  assert.throws(() => changes(":100644 100644 a b M\0\uFFFD\0", new Set()), /Unreadable/)
  for (const path of ["secret.pem", "src/.env.local", "keys/id_ed25519", "x/.npmrc"])
    assert.ok(sensitive(path))
  assert.equal(sensitive("src/Environment.tsx"), false)
})
