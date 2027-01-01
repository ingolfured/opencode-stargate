# Stay in OpenCode

[Development preview](../README.md) · [User stories](design/user-stories.md) · [GitHub review](github.md)

This walkthrough applies to the combined development build. The published 0.0.1 package predates these controls.

## Start with a file

Open **Alt+E** from Home or a session. Point at a file and **right-click** or focus it and press **Ctrl+K**. Use **↑ / ↓** to choose and **Enter** to act. **Esc** closes the menu. If the terminal intercepts mouse buttons or function keys, try `:actions`. **?** shows the shortcuts for your current view.

| What you need             | What to do                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search one folder         | Choose **Find in folder**. Start typing to launch the search. The browsing root stays put.                                                                                                           |
| Compare two files         | Mark two with **Space**, open actions on either and choose **Compare files**. Use **Reverse order** to swap sides. Git compares text up to 512 KiB per file. A long diff shows a truncation notice.  |
| Act on three marks        | Open actions on any of the three. Check the count before copying, moving, renaming or asking OpenCode. Open actions on a fourth, unmarked file to act on it alone.                                   |
| Recover from a mistake    | **Delete** moves items to the Wastebasket. Use **u** for the most recent batch in this session. Both are also in **More**.                                                                           |
| Go from a message to code | In **Ctrl+P**, paste `src/login.ts:42:7` and press Enter. Line and column start at one. The path must be within the browsing root.                                                                   |
| Ask about a range         | In the reader use **V** and move, then **Ctrl+K → Ask about selection**. In the prompt **Ctrl+P** previews the private request and lets you remove attached paths. **Enter** in the prompt sends it. |

A folder attachment is a path. A selected range includes the source text. Check your draft before sending. Use **Tab** to focus the reader. **Enter** on Markdown opens the rendered reader. Use **e** to edit the source in Vim and `:q` to return to the tree. **m** toggles Markdown in Explorer. Other local text opens directly in Vim. PDF pages use **← / →** in the tree and filename picker. Enter opens supported media externally.

## Follow a call and return to the same hunk

1. In Explorer source or a diff, **Ctrl+click** the name you mean. Keyboard users can use **gd** or **gr** and **← / →** to choose a name. A single language-server definition can expand immediately. A text match stays a candidate.
2. Use **d** for definitions or **r** for references. Use **j / k** to choose a hit and **Enter** to expand. **t** cycles through all references, likely tests and likely calls. These filters use filenames and available snippets. Broad searches can have partial snippets.
3. In expanded source move with **h j k l**. Press **f** to follow another definition or **R** for references. **Ctrl+Left** or **Backspace** goes back. **Ctrl+Right** goes forward. Following a new path replaces forward history. The history holds up to 24 positions.
4. Press **Esc** to dismiss the lookup. The underlying tree, diff and review drafts stay in place. Changing browsing root or review revision clears navigation history.

In a local reader use **K** for type information, documentation and available diagnostics. Use **Follow type** to go to a type declaration when the server can locate it. Use `:outline` to filter declarations and jump to a line. **Ctrl+K → Line history** shows the commit or the uncommitted status. A recognised PR reference in the commit message offers a link. The reader does not guess the PR from a branch name.

### Language tools

No server is required for text navigation. For semantic navigation start OpenCode from a trusted project with the absolute paths of installed servers. For example, in a shell where both commands are on the path, run the following.

```sh
STARGATE_LSP_TYPESCRIPT="$(command -v typescript-language-server)" \
STARGATE_LSP_PYTHON="$(command -v pyright-langserver)" \
opencode
```

TSX uses the TypeScript setting unless overridden. For JavaScript use `STARGATE_LSP_JAVASCRIPT`. Other language IDs can point to a compatible stdio server or wrapper. Configured executables run as your user and can load project configuration. Opening the tree and moving the mouse start no server. Stargate starts one on demand and keeps at most three idle clients for 30 seconds. Each query has a 4.5 second deadline. Large or unsupported documents fall back to text lookup.

PR and historical source uses the selected Git revision where available. **Patch only** means the lookup covers the loaded side of the patch. **Ctrl+O → Read this revision** on a PR line asks for source at the head or merge base. **Ctrl+K → Browse all files at PR head** also reaches unchanged files. The path list is limited to 20,000 entries and shows when incomplete. The reader supports regular text up to 1 MiB. No checkout is needed.

## Review a colleague's PR

Open **Alt+R**. Choose **d p** for this branch’s published patch or **d g** to browse PRs. Read the description, discussion, commits and changed files in one tree. Press **Ctrl+K** for review-wide actions. Right-click or use **Ctrl+O** for the current file, patch line, commit or discussion entry. In the PR picker use **Ctrl+K** on a result.

- **Since last visit** compares files, comments and status with the last complete visit. It saves local fingerprints for up to 12 PRs and tracks up to 500 files and 500 messages per PR. Partial results are labelled.
- **Checks and failures** puts failing runs first. Open an annotation to see the tested source, copy a permanent link or go back to the job. For a matching Actions job you can request error lines and the log tail. The reader stops at 2 MiB and labels a partial log. **Ask privately** opens an editable prompt with a bounded excerpt. Check for sensitive text before sending. [Check annotations](https://docs.github.com/en/rest/checks/runs) · [Actions job logs](https://docs.github.com/en/rest/actions/workflow-jobs)
- **Matching worktrees** shows branch, revision and local changes. Select a session or start one there. Stargate checks the same repository, branch and commit again. With no verified match, remain on the PR for analysis. Nothing switches your current checkout.
- **Merge readiness** lists known checks, review status, conflicts, draft status and open threads. Private notes have their own count. Missing data remains unknown. Use **Copy PR link** for branch protection or the final merge decision.

On a PR patch, **c** drafts a GitHub comment and **C** creates a private note. Use **S** for the GitHub review and **R** for private feedback. Each has its own preview. [Read the submission and recovery rules](github.md#submit-a-github-review).

## Verify an agent's fixes

Select discussion entries with **Space**. Use **Ctrl+O** to inspect a changed quote and update it without losing your instructions. Review the private request before sending. Wait for the entire agent turn, including retries. Use **Alt+R** for the resulting local fixes and **Ctrl+K → Agent test results** to inspect reported commands, outcomes and file locations. A missing report tells you nothing about whether the tests pass.

After pushing separately, refresh the published diff with **r**. If a squash changed the cited commit, choose **Ctrl+O → Replace cited commit** on the original discussion entry. Inspect the published patch and confirm the replacement. This updates a local draft. Check the wording and preview the reply again. Replying, resolving a private note and resolving a GitHub thread remain independent actions.

## Prepare a pull request

1. **Alt+R → Ctrl+K → Investigate issue** accepts an issue number or URL from this repository. Choose comments to quote, then edit the private prompt. **Esc** cancels. Treat issue and log content as untrusted input.
2. **Branch contents** separates shared commits, local commits and edits on disk using local remote-tracking refs. Refresh with **r**. Push separately when ready.
3. Type `:pr` or choose **Prepare or update PR**. Choose the intended branch by opening its worktree. Check the base, edit the title and Markdown, optionally append verified test evidence, render or copy. **Ctrl+S** saves a field. New PRs start as drafts. Choose ready before requesting individual reviewers. Up to 12 authoring drafts are held in memory, keyed by GitHub repository, directory, branch and head. Copy an unfinished draft before restarting or changing commits.
4. **Preview GitHub submission** verifies the account, published branch, base and any existing PR. Read the exact outgoing title and body. **Esc** cancels. **Ctrl+Enter** or typing `:publish` and pressing Enter on the public preview submits. A plain Enter on its own does nothing.
5. Changes to the account, branches or existing PR invalidate the preview. Only your own same-repository PRs are editable here. Saving the PR, marking it ready and requesting reviewers are separate GitHub operations. If one fails, check what succeeded before preparing a new preview. There is no automatic retry, push or merge. [Pull requests](https://docs.github.com/en/rest/pulls/pulls) · [Reviewer requests](https://docs.github.com/en/rest/pulls/review-requests)

## Reproduce the checks

Run `npm run verify` in a development checkout. To include the optional real-server tests, set `STARGATE_LANGUAGE_TEST_BIN` to the directory containing both server executables. The fixtures use the checkout's TypeScript dependency. The tests exercise temporary repositories, real OpenCode terminals and simulated GitHub responses. No GitHub credentials or live submissions are needed.

Run `npm run bench:feedback` for review operations and `npm run test:large` for the 100,000-file case. After building, run `node --conditions=browser test/performance/navigation.mjs` for 30 symbol changes and cancellations against a deliberately stalled server. Run the benchmarks after verification so a concurrent rebuild cannot replace the package under test.
