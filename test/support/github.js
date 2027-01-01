import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { feature, git } from "./review.js"

// Exercise the same published diff path from Home and from an active session.
export async function openPR(ui, expected) {
  await ui.press("\x1br", /Reading Git worktree|All vs |Since last review|Local fixes since feedback/)
  await ui.press("dp", expected)
}

export function responses(head = "a".repeat(40)) {
  const base = { sha: "b".repeat(40), ref: "main" }
  const repo = { full_name: "acme/relay" }
  const current = {
    number: 42,
    title: "Retry transient failures",
    state: "open",
    user: { login: "sam" },
    head: { sha: head, ref: "feature/retry", repo },
    base,
    changed_files: 2,
    mergeable: true,
  }
  const other = {
    ...current,
    number: 73,
    title: "Cap request timeouts",
    user: { login: "maya" },
    head: { sha: "c".repeat(40), ref: "timeout", repo },
  }
  const data = {
    user: { login: "reviewer" },
    pulls: [current, other],
    graphql: {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false },
              nodes: [
                {
                  id: "thread1",
                  viewerCanResolve: true,
                  viewerCanUnresolve: true,
                  isResolved: false,
                  comments: { nodes: [{ id: "comment1" }] },
                },
              ],
            },
          },
        },
      },
    },
  }
  for (const p of data.pulls) {
    const path = "pulls/" + p.number
    data[path] = p
    data[path + "/files"] = [
      {
        filename: "config.ts",
        status: "modified",
        additions: 2,
        deletions: 1,
        patch:
          "@@ -1,2 +1,3 @@\n-export const retries = 1\n+export const retries = " +
          (p === current ? 3 : 2) +
          "\n+export const timeout = " +
          (p === current ? 750 : 1500) +
          "\n export const backoff = true",
      },
      {
        filename: "retry.ts",
        status: "added",
        additions: 3,
        deletions: 0,
        patch: "@@ -0,0 +1,3 @@\n+export function retry(code: number) {\n+  return code >= 500\n+}",
      },
    ]
    data[path + "/comments"] = [
      {
        id: 1,
        node_id: "comment1",
        user: { login: "alex" },
        body: "Can we keep the total retry time below two seconds?",
        path: "config.ts",
        side: "RIGHT",
        line: 2,
      },
    ]
    data["issues/" + p.number + "/comments"] = [
      { id: 2, node_id: "other", user: { login: "jo" }, body: "The load test is ready." },
    ]
    data[path + "/reviews"] = [
      { id: 3, node_id: "review", user: { login: "kim" }, body: "Looks good to me.", state: "APPROVED" },
    ]
    data["commits/" + p.head.sha + "/check-runs"] = {
      check_runs: [{ status: "completed", conclusion: p === current ? "failure" : "success" }],
      total_count: 1,
    }
    data["commits/" + p.head.sha + "/status"] = { total_count: 0, state: "pending" }
  }
  return data
}

export async function setupPR(box) {
  await feature(box.root)
  await git(box.root, "remote", "add", "origin", "https://github.com/acme/relay.git")
  box.env.GIT_ALLOW_PROTOCOL = "file"
  box.env.GH_TOKEN = "fixture"
  const data = responses(await git(box.root, "rev-parse", "HEAD"))
  await writeFile(join(box.home, "github.json"), JSON.stringify(data))
  return data
}
