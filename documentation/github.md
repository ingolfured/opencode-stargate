# GitHub review in Stargate

## Read a GitHub pull request

**Alt+R** opens Review. The local patch stays usable while Stargate looks up the branch on GitHub.com. A single match adds a Pull Request section above Changes. If there is no match, more than one match, or GitHub is unavailable, the local view stays in place. Reopening can reuse a recent lookup. Press **r** to refresh.

Select a PR page and press **Enter**, or use **d p** for the published diff. **S** opens a GitHub review against the published revision. A local **c** note stays private. To comment publicly on a line, choose the line on the published patch. **d a** returns to local changes. **Alt+R** closes Review from either source.

Press **d g** to browse PRs, or **/sgg** straight from chat. The picker also opens if an explicit **d p** finds no single PR. Use **?** for shortcuts and **Esc** to go back.

| Key                  | In the PR picker                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Type                 | Fuzzy find in loaded titles and usernames. Use `#7` for an exact number or paste a PR URL from the same repo.                                |
| `@`                  | Pick an author with ↑↓ and Enter. Type part of a username to narrow the list. Esc cancels the suggestion.                                    |
| `Ctrl+R`             | Toggle open PRs where someone requested your review directly. Most recently updated first.                                                   |
| `Tab` or `Shift+Tab` | Cycle Open, Merged, Closed without merging and All, in either direction.                                                                     |
| `Ctrl+A`             | Cycle Anyone, Me and Others. Personal filters need GitHub authentication. An explicit login works on public repositories without signing in. |
| `Ctrl+F`             | Toggle GitHub text search across the repository. In this mode typed words go to GitHub after a short pause.                                  |
| `Ctrl+L`             | Load more matching PRs. You can also click the load action.                                                                                  |
| `Ctrl+W`             | Clear the query and reset the filters.                                                                                                       |

**Review requests.** Press `Ctrl+R` or click **Requests**. Stargate keeps your text and colleague filters, switches to Open and clears an incompatible Me author filter. Press it again to restore your prior search. If you edited the query, the second press keeps your edits and removes the request filter. A new update can bring an older PR back to the top. The order uses the last PR update, which can include comments. Fuzzy matches still rank by relevance.

Stargate uses [GitHub’s review filters](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests#search-by-pull-request-review-status-and-reviewer). For direct and team requests together, enter `review-requested:@me` in a cleared search. Without a GitHub login, use `user-review-requested:USERNAME` for a public repository.

Combine filters such as `is:merged author:alice` or `is:all base:master`. Author suggestions combine the authors of loaded PRs with up to 100 [repository contributors](https://docs.github.com/en/rest/repos/repos#list-repository-contributors), requested only when you open suggestions. Bots appear last.

Stargate requests the newest 100 matches first and shows how many remain outside the local fuzzy search. Load more fills the first 1,000, then requests up to 1,000 more at a time in pages of 100. Stargate continues past [GitHub’s search limit](https://docs.github.com/en/rest/search/search#about-search) using the last update time for review requests and creation time for other searches. It deduplicates overlapping IDs. Counts are estimates when results change during paging. Partial results and rate limits are flagged. Refine the query or try again after the limit resets.

## Browse the PR tree

The first visit opens **Description.md** when the author supplied a description. Otherwise the first changed file opens. The tree remembers your last selection per worktree and PR. Source positions are tied to the PR head. The three PR entries live only in the viewer. A file named `Description.md` in the repository still appears under Changes.

Move with `j/k` or the arrows. Press `Enter` or `Tab` to read a page or patch. Press `Esc` to return to its row in the tree, then `Esc` again to leave Review.

From the reader, press `Tab` to ask OpenCode a private question. Only the text you type or paste goes to the agent. `Enter` opens the conversation after the message is accepted. From Home this starts a new session. `Esc` or `Esc` returns to the tree with your draft intact. Use `Shift+Tab` to move backwards. Use `R` for private review notes and `S` for GitHub review drafts.

- **Description.md** uses Explorer’s Markdown renderer. Press `m` for source, `V` to select lines and `y` to copy. `yy` copies the entire description in rendered mode or the current line in source. `C` quotes the description privately.
- **Discussion** groups replies with their threads and shows author and time in UTC when available. Use `j/k` to choose an item, `Ctrl+D/U` to scroll and `Enter` to jump from an inline comment to the patch. `t` opens the discussion overlay from the diff. Click an inline preview to read the full message. The file badge counts distinct unresolved threads when GitHub supplies resolution data.
- **Commits** loads in the background when the PR opens and shows the newest available commit first. Individual patches load only when selected. Select one and press `Enter` to inspect its read-only diff. Use `n/p` for files and `Esc` for the list. Stargate flags partial history when the PR exceeds [GitHub’s 250-commit limit](https://docs.github.com/en/rest/pulls/pulls#list-commits-on-a-pull-request).
- **Changes** shows the complete PR diff. Press `n` from the top section to jump to the first changed file. `u` focuses the tree on unseen files. Inline comments appear only on matching lines in the full PR patch.

### Markdown changes

Move to a Markdown file in the tree or pause the pointer over its row. Green and red sections show additions and removals. `Enter` focuses the rendered changes and `Tab` returns to the tree. `Shift+M` toggles the source diff. Lowercase `m` still marks a changed file viewed.

A rendered table or heading can span several lines. Press `V` to select from the exact source. When reading rendered changes, `c` or `C` first reveals source so you can check the line before commenting. PR and commit snapshots are read-only. Use Explorer to edit a local file. Very large or heavily interleaved patches open in source view.

## Review and refresh

- **c** in the discussion quotes just that item and its matching source line when available. Add your own private note. Use **Shift+C** in the PR diff for a private note. **R** then **P** previews the handoff to OpenCode. Marking a file viewed or resolving a local note stays private.
- **r** keeps the last patch visible while reloading GitHub. Checks and discussion load separately from the diff. **gs** shows the base and head, CI and review summary and any unavailable data. The viewer uses GitHub patches, never checks out a PR and leaves local edits out of the diff. Missing or incomplete patches stay unavailable. Skipped or neutral checks alone do not count as a CI pass. PRs above 3,000 files or the 12 MiB response budget can’t be loaded.

### Check your account and request limits

In a PR, the PR picker or on a GitHub error screen, choose **Ctrl+K → GitHub account & limits**. Press **Enter** to refresh the numbers. **Esc** returns you to your previous view.

The panel shows your GitHub username and sign-in method or the shared public limit when signed out. **Requests** covers general GitHub API calls. PR searches and GraphQL points for review threads have [separate limits](https://docs.github.com/en/rest/rate-limit/rate-limit). Reset times use your local clock. Counts are a snapshot and can change as other tools use GitHub.

Stargate checks the balances only when you ask. It can reuse a verified username for 15 minutes in memory for the same credential. If GitHub can't confirm the username, the panel can still show the remaining requests.

### Sign in from OpenCode

In the development build, Review shows **Signed out · Sign in** on the PR, the picker and the rate-limit screen. You can keep browsing public PRs without signing in.

1. Click **Sign in** or choose **Ctrl+K → Sign in to GitHub**. If GitHub CLI is missing, **Enter** opens [its installation page](https://cli.github.com/). Install `gh` on the machine running OpenCode and press **r** to retry. Restart OpenCode if you changed its PATH.
2. Press **y** to copy the one-time code or type it yourself. Press **Enter** to open [GitHub device activation](https://github.com/login/device). If the browser cannot open, use that link on another device.
3. Only enter a code you requested yourself. Confirm your account and review the permissions for GitHub CLI. Once you approve, Stargate reloads your PR or search, keeping the filters. **Esc** cancels a pending attempt. Signing in never submits a review.

[GitHub CLI](https://cli.github.com/manual/gh_auth_login) handles the login and stores credentials in your system credential store when available. It can fall back to a plain-text configuration file if secure storage is unavailable. Stargate does not save the code or token in its own settings. Never paste either into the OpenCode prompt.

### If GitHub asks you to wait

If you browse without signing in, GitHub shares [60 requests per hour](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) across your public IP. For frequent use, sign in once with the GitHub CLI using `gh auth login`. A browser sign-in alone does not authenticate the terminal.

- **Signed out** means Stargate couldn’t find a login. Choose **Ctrl+K → Sign in to GitHub** or run `gh auth login` in the same terminal and press **r**. If a launcher changes `XDG_CONFIG_HOME`, set `GH_CONFIG_DIR` to your usual GitHub CLI configuration directory before launching it.
- **Cached** shows when the review was loaded. In one OpenCode process, reopening a complete review reuses it for 30 seconds when signed in or two minutes when anonymous. Stargate keeps up to three recent views in memory, separated by login, checkout and revision. Switching accounts, changing branches or changing the local commit requires a fresh lookup.
- **r** checks GitHub again. Unchanged revisions can reuse patches and commit lists. For signed-in reads, Stargate uses [conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate) when available. A `304` response saves primary quota. Sending feedback and publishing still require live verification.
- **r after** gives your local retry time. Until then Stargate skips blocked requests. A recent review can stay readable for up to an hour from its last successful load. **d a** opens the local comparison at any time.

Stargate queries GitHub when you choose a GitHub action, including [issue lookup and PR preparation](workflows.md#prepare-a-pull-request) from local Review. It uses `GH_TOKEN`, `GITHUB_TOKEN` or your existing GitHub CLI login, in that order. Public repos work without signing in. Thread resolution requires an authenticated query and may be unavailable. The plugin stores private notes per worktree, repository and PR. Before sending from the PR, Stargate checks the revision and reloads quoted discussion. Changed or removed quotes block delivery. Use `x` to keep an outdated note as a draft, then refresh and select the updated discussion. If the branch or commit differs from your checkout, or the PR comes from a fork, it asks the agent for analysis only. This is a prompt instruction. Your agent retains its configured permissions.

## Submit a GitHub review

The development build adds public reviews. In npm 0.0.1 GitHub access is read-only. To publish from this checkout, choose **Ctrl+K → Sign in to GitHub** or supply a token with **Pull requests** write access to the target repository. Stargate uses the credentials described above. Restart OpenCode after changing its environment.

When the local review summary shows a linked PR, press **Shift+S** or click **Submit review to GitHub**. This opens the review form for the published PR. Viewed marks and private notes stay local. To approve with a comment, press **b**, write the summary, save with **Ctrl+S**, then press **a** to preview the approval.

1. In the PR patch press **c** on a line. Use **V** and move before **c** for up to 100 lines on one side of one hunk. A comment on a deleted line targets the old side. A file-level **c** from the tree puts the filename and note in the Markdown summary, so all feedback can go in one [GitHub review](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
2. Write Markdown. **Enter** inserts a newline. **Ctrl+S** saves locally, **Esc** keeps nonempty text, and **Ctrl+X** cancels the edit. **Ctrl+G** shows help while typing. A diamond marks files with drafts. Drafts survive restarts in the private review store for this worktree, repository and PR.
3. Press **S**, then choose **c** Comment, **a** Approve or **r** Request changes. Each opens a preview. If text is required, write it and press **Ctrl+S** to continue, or **Esc** to save for later. Request changes leaves the PR open. Choose Comment on your own PR or a draft PR.
4. Check the account, PR, commit and text. Only **Ctrl+Enter** or typing **:publish** and pressing Enter from this preview posts a review. **Esc** takes you back. Private agent notes and code excerpts stay out of the submission.
5. On success, **y** copies the review URL and **Enter** refreshes the PR. Sending a review never merges or closes it. Use **a** in Discussion for replies and thread actions.

To revise a draft, open **S** and use **j/k** to select it, **Enter** to visit its location, **e** to edit or **x** then **y** to remove. **b** edits the optional summary. **P** repeats the last preview choice, which defaults to Comment when you reopen **S**.

### If something changes

- A different account, remote or PR revision blocks submission. Outside the review, refresh with **r**. Review the new diff, then press **S** and **u** to validate your draft against the new revision. If the lines or adjacent context moved, remove the affected draft and select the lines again.
- An explicit rejection keeps the drafts editable. If delivery is unknown, check the PR on GitHub before proceeding. Type `:posted` in **S** to clear a review you found there, or `:unsent` to keep a confirmed unsent draft for another preview. Stargate never retries a submission automatically.
- The local limits are 6,000 characters per entry, 100 inline comments per submission and 60,000 characters in the combined summary. GitHub can impose additional limits.

## Verify GitHub feedback locally

1. Use **Alt+R**, then **t** or the **Discussion** page. Choose comments with **j/k** and press **Space** on each to include it in a private agent request. Press **Space** again to deselect. For custom instructions use **C** and save with **Ctrl+S**. **R** then **P** previews the private handoff. Return to the summary and press **Ctrl+Enter** or type `:submit` and press Enter.
2. On a matching branch and commit, Stargate takes a private checkpoint of the current files, including uncommitted edits. **Alt+R** waits for the entire prompt to finish and opens **Local fixes**. The diff includes every net change since sending, including commits and any edits made by other tools. It works before you push and without contacting GitHub. **d p** shows the published version.
3. Check the original comment, agent response and patch together. Use **z** to resolve the private thread or **c** to follow up. Local fixes includes analysis replies in the same thread. If you press **z** on an earlier comment, check the newest reply before pressing **z** again. Each follow-up starts a fresh checkpoint. Use **R** to inspect all threads, including ones with no changed file. Resolving a thread here leaves GitHub unchanged.
4. **d** then **f** returns to the PR fixes when a checkpoint is available. **d** then **All** shows your whole branch with its independent notes. Once all local threads are resolved, **Alt+R** returns to your last local source or All. The ordinary **Since last review** source keeps its own checkpoint.

Analysis-only requests leave the local checkpoint alone. The same snapshot limits apply as for local reviews. If you explicitly send without a checkpoint, there is no exact local diff for that round. A changed remote or rewritten history can prevent automatic verification.

## Reply to a conversation

In the development build, choose a comment in **Discussion** or **t** and press **a**. Each action has its own preview. Check the PR, account, original comment and exact outgoing text. Only **Ctrl+Enter** or typing `:publish` and pressing Enter on that preview sends the action to GitHub.

| Key   | Action                                                                                                                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **r** | Write or edit a reply. **Ctrl+S** saves and previews. **Esc** saves nonempty text locally. **Ctrl+X** cancels editing.                                                                                                 |
| **p** | Preview a saved reply. **x** then **y** discards it locally.                                                                                                                                                           |
| **+** | Choose a [reaction](https://docs.github.com/en/rest/reactions/reactions) by number for an inline or general comment.                                                                                                   |
| **z** | Preview [resolving or reopening](https://docs.github.com/en/graphql/reference/pulls#resolvereviewthread) the selected GitHub thread when its status is available. This is independent of private **z** in Local fixes. |

[Inline replies](https://docs.github.com/en/rest/pulls/comments#create-a-reply-for-a-review-comment) stay in the original thread. A reply to a general comment or review summary creates a [PR comment](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) mentioning the author. Reactions target the individual comment.

### Agent proposals

For a matching checkout, Stargate asks OpenCode to test and commit scoped fixes locally and propose a separate reply per addressed comment. When the entire turn finishes, Stargate checks the cited hashes against up to 256 new commits since the local checkpoint. **◆ Reply** marks saved drafts. Open **a** to read the proposal and **r** to edit. Check the patch with **Alt+R** and the latest test report with **R** then **T**. The agent can make mistakes. Check its claims and remove any private details before publishing.

Stargate never pushes. After you push the fixes, refresh the published diff with **r**. A proposed reply can be published only if GitHub lists every cited commit on this PR. After a squash or rebase, select the original discussion entry, press **Ctrl+O** and choose **Replace cited commit**. Inspect the replacement patch, confirm the new reference and check the wording again. An incomplete listing or missing patch can block replacement. Keep the draft until you can verify the commit or write a fresh reply. Missing checkpoints, unverified commits, incomplete responses and analysis-only requests produce no new proposal. You can always draft a reply yourself.

If the account, PR or comment changes during confirmation, refresh and review again. If delivery is uncertain, check GitHub before using `:posted` or `:unsent` in the conversation menu. Both commands update only the local record. Posting a reply and changing thread status always require separate confirmations.

See [leaving feedback](feedback.md#leave-feedback) for range selection, draft notes and sending to an agent.
