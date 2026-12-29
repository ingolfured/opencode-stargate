# GitHub review in Stargate

## Read a GitHub pull request

Press **Alt+G** or **/sgg** for the current branch’s PR on GitHub.com. From either Review screen, press **d** then **g** to browse the first 100 open PRs in the tracked remote repository. Filter by title or author. Press Enter to open the highlighted row. For example, typing `7` can list #73 above a separate #7 lookup. Type `#7` to put the exact number first, or paste a PR URL from the same repository. Press `F1` for menu shortcuts and `Esc` to return. **Alt+R** returns to local Review.

- **t** opens the description, inline comments, reviews and conversation. Use `j/k` to choose an item, `Ctrl+D/U` to scroll and `Enter` to jump to an inline comment’s location.
- **c** in the discussion quotes just that item and its matching source line when available. Add your own private note. In the diff, comment on lines or files as usual. **R** then **P** previews the handoff to OpenCode. GitHub remains read-only, including when you mark a file viewed or resolve a local note.
- **r** keeps the last patch visible while reloading GitHub. Checks and discussion load separately from the diff. **gs** shows the base and head, CI and review summary and any unavailable data. The viewer uses GitHub patches, never checks out a PR and leaves local edits out of the diff. Missing or incomplete patches stay unavailable. Skipped or neutral checks alone do not count as a CI pass. PRs above 3,000 files or the 12 MiB response budget can’t be loaded.

Stargate queries the GitHub API only after you choose GitHub. It uses `GH_TOKEN`, `GITHUB_TOKEN` or your existing GitHub CLI login, in that order. Public repos work without signing in. Thread resolution requires an authenticated query and may be unavailable. The plugin stores private notes per worktree, repository and PR. Before sending from the PR, Stargate checks the revision and reloads quoted discussion. Changed or removed quotes block delivery. Use `x` to keep an outdated note as a draft, then refresh and select the updated discussion. If the branch or commit differs from your checkout, or the PR comes from a fork, it asks the agent for analysis only. This is a prompt instruction. Your agent retains its configured permissions.

## Verify GitHub feedback locally

1. Use **Alt+G**, then **t**. Choose a comment, press **c**, add your instruction and save with **F2**. Repeat for other comments. Use **R** then **P** to check the message. In the summary press **Ctrl+Enter** to send.
2. On a matching branch and commit, Stargate takes a private checkpoint of the current files, including uncommitted edits. **Alt+R** waits for the entire prompt to finish and opens **Local fixes**. The diff includes every net change since sending, including commits and any edits made by other tools. It works before you push and without contacting GitHub. **Alt+G** still shows the published version.
3. Check the original comment, agent response and patch together. Use **z** to resolve the private thread or **c** to follow up. Local fixes includes analysis replies in the same thread. If you press **z** on an earlier comment, check the newest reply before pressing **z** again. Each follow-up starts a fresh checkpoint. Use **R** to inspect all threads, including ones with no changed file. Resolving a thread here leaves GitHub unchanged.
4. **d** then **f** returns to the PR fixes when a checkpoint is available. **d** then **All** shows your whole branch with its independent notes. Once all local threads are resolved, **Alt+R** returns to your last local source or All. The ordinary **Since last review** source keeps its own checkpoint.

Analysis-only requests leave the local checkpoint alone. The same snapshot limits apply as for local reviews. If you explicitly send without a checkpoint, there is no exact local diff for that round. A changed remote or rewritten history can prevent automatic verification.

See [leaving feedback](../README.md#leave-feedback) for range selection, draft notes and sending to an agent.
