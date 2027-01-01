import test from "node:test"
import assert from "node:assert/strict"
import {
  authorChoices,
  choices,
  cycle,
  filters,
  searchKey,
  toggleRequests,
} from "../../../dist/github/search.js"

test("filter hotkeys preserve fuzzy text, handle typed authors and keep scopes explicit", () => {
  let q = "fbc"
  for (const state of ["merged", "closed", "all", "open"]) {
    q = cycle(q, false)
    assert.equal(filters(q).state, state)
    assert.equal(filters(q).text, "fbc")
  }
  assert.equal(filters(cycle("", false, -1)).state, "all")
  for (const author of ["author:@me", "-author:@me", ""]) {
    q = cycle(q, true)
    assert.equal(filters(q).author, author)
    assert.equal(filters(q).text, "fbc")
  }
  assert.equal(searchKey("is:closed @sam", false), "is:closed is:unmerged author:sam")
  assert.equal(searchKey(cycle("@SamDev ", false), false), "is:merged author:SamDev")
  assert.equal(filters("AUTHOR:Me").author, "author:@me")
  assert.equal(searchKey("is:merged author:me base:main", false), "is:merged author:@me base:main")
  assert.equal(
    searchKey("is:all review-requested:@me draft:false", false),
    "review-requested:@me draft:false",
  )
  assert.equal(searchKey("@someone hello world", false), "is:open author:someone")
  assert.equal(searchKey("label:bug hello world", true), 'is:open label:bug "hello" "world"')
  assert.doesNotMatch(searchKey("repo:x/y OR org:z is:issue", true), /repo:|org:|is:issue| OR /)
})
test("review requests start open, retain colleagues and text, and avoid conflicting filters", () => {
  const q = toggleRequests("is:merged @SamDev base:master fix bug")
  assert.equal(searchKey(q, false), "is:open author:SamDev user-review-requested:@me base:master")
  assert.equal(filters(q).text, "fix bug")
  assert.equal(searchKey(toggleRequests(q), false), "is:open author:SamDev base:master")
  assert.equal(
    searchKey(toggleRequests("author:me review-requested:@me"), false),
    "is:open user-review-requested:@me",
  )
  assert.equal(searchKey(cycle(toggleRequests(""), false), false), "is:merged")
  assert.equal(searchKey(cycle(toggleRequests(""), true), false), "is:open author:@me")
  assert.equal(searchKey("user-review-requested:SamDev", false), "is:open user-review-requested:SamDev")
})
test("fuzzy matches work across titles and authors without breaking exact number or URL selection", () => {
  const page = { items: ["#120  Fix broken config  @maya", "#12  Auth cleanup  @sam"], slug: "acme/relay" }
  assert.deepEqual(choices("fxbc", page), [page.items[0]])
  assert.deepEqual(choices("my", page), [page.items[0]])
  assert.deepEqual(choices("zzz", page), [])
  assert.equal(choices("#12", page)[0], page.items[1])
  assert.equal(choices("https://github.com/acme/relay/pull/19", page)[0], "#19  Open from URL")
  assert.deepEqual(choices("https://github.com/acme/other/pull/19", page), [])
})

test("contributors and active authors merge without duplicate logins and keep bots last", () => {
  const recent = new Map([
    ["maya", 3],
    ["sam", 8],
    ["updates[bot]", 99],
  ])
  const top = ["chandra", "sam", "eva", "bad name"]
  assert.deepEqual(authorChoices("", recent, top), ["@sam", "@maya", "@chandra", "@eva", "@updates[bot]"])
  assert.equal(authorChoices("chr", recent, top)[0], "@chandra")
  assert.equal(authorChoices("me", recent, top)[0], "@me")
  assert.deepEqual(authorChoices("zoe", undefined, []), ["@zoe"])
})
