# Stargate · Agreed decisions

[Design and screens](README.md) · [Interaction](interaction.md) · [Review](review.md) · [Verification](engineering.md#release-checks)

This is the record of product decisions before implementation. The check IDs refer to future acceptance tests. They do not indicate that the plugin has passed those tests.

## Identity and entry

| ID | Decision | Where to check |
| --- | --- | --- |
| Q1 | **OpenCode Stargate**. Use `opencode-stargate` for the intended project name. | Project README |
| Q2 | **Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.** | Opening sentence |
| Q3 | **MIT** licence. Include the licence text when preparing the project for distribution. | Distribution checklist |
| Q4 | **Two equal, separately configurable commands.** `Alt+E` or `/sge` opens Explorer. `Alt+R` or `/sgr` opens Review. Preserve native `Alt+E` while editing a non-empty OpenCode prompt. | E01, E10 |

## Daily use

| ID | Decision | Where to check |
| --- | --- | --- |
| Q5 | **Restore across restarts.** Remember expanded folders, file, cursor and scroll independently for each view and project. Start each visit with tree focus. | E11 |
| Q6 | **Preview immediately.** Use a 50 ms pause only while moving rapidly through uncached files. Valid cache hits and `Enter` bypass the wait. | E06, E12 |
| Q7 | **Slim prompt.** `Tab` cycles tree, reader, prompt. Expand on focus. `Enter` sends once, then returns to the normal conversation on acceptance. | E09 |
| Q8 | **Rich colour within the OpenCode theme.** Language-aware syntax highlighting, file-type icons, active-pane cues, Git status and inline changes must remain legible with or without colour. | E04, R10 |
| Q9 | **Search on demand.** Start on the first non-empty query, even at home. Stream results, bound resource use and cancel stale work. Defer background indexing unless benchmarks justify it. | E05, E06 |
| Q10 | **Real Vim.** Try option E, a terminal in the reader pane. Fall back to option A, a same-terminal external Vim handoff, if embedding is unreliable or too complex. Keep the native reader independent. | E08 |

## Git and review

| ID | Decision | Where to check |
| --- | --- | --- |
| Q11 | **Fresh data on every entry.** Fetch asynchronously on opening either view in a repository. Lowercase `r` refreshes everything, including remote Git information. Show cached data first. | R11 |
| Q12 | **Automatic diff layout.** Split when enough width remains beside the tree, unified otherwise. Remember manual overrides and allow returning to Auto. | R10 |
| Q13 | **Partial feedback is allowed.** Submit saved comments at any point. Keep the remaining count and paths visible. Never mark unseen files viewed. | R12 |
| Q14 | **Since last review** opens after accepted feedback. Keep native `/diff` source choices and familiar controls, including `d` for the source picker. Show the full feature on first review. | R01, R03–R05, R12–R13 |
| Q15 | **Automatic local review restoration** by repository, worktree and branch. Carry comments, viewed marks and checkpoints across conversations. Never automatically send them. | R07, R14 |

## Milestone 3 · GitHub access

| ID | Decision | Where to check |
| --- | --- | --- |
| Q16 | **Two ways to reach a pull request.** Keep `Alt+R` and `/sgr` local by default. Offer GitHub through the Review source picker and a separate, optional `Alt+G` or `/sgg` dashboard. The dashboard can be removed without losing PR access in Review. | [GitHub access](interaction.md#github-access) |
| Q17 | **Current branch only on entry.** Open the branch’s PR directly. Show CI status, available thread counts, approvals and merge conflicts in one view. Leave logs out. Omit repository and personal dashboard tabs. | [GitHub access](interaction.md#github-access) |
| Q18 | **Read-only first.** Browse PRs, patches and comments. Keep notes and viewed marks private. Send only on an explicit request to the OpenCode agent. Q20 extends this initial milestone with explicit human review submission. | [GitHub access](interaction.md#github-access) |
| Q19 | **Verify PR feedback before pushing.** Capture local files for a matching PR, await the final OpenCode result, then open the net diff in `Alt+R`. Bind local verification to the worktree, branch, remote and PR. Preserve the independent local review. | [Verify PR fixes](review.md#verify-pr-fixes) |
| Q20 | **Separate GitHub and agent feedback.** In PR diffs, `c` drafts GitHub feedback and `C` creates private agent notes. `S` opens GitHub review, `R` opens private feedback. Only publish from a checked preview. Request changes keeps the PR open. | [Submit a review](../github.md#submit-a-github-review) |

## What still needs evidence

The choices above are settled. The first prototype must verify key routing, safe targeting of the bottom prompt, editor integration and accessible syntax highlighting. The exact split width, resource budgets and storage limits are engineering starting points. They may change with measured results. The [engineering plan](engineering.md) identifies the fallback for each important failure.
