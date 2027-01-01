# Stay in OpenCode

**Stargate · 30 user stories** · [Design home](README.md)

I want to understand a change, ask for a fix and verify the result without losing my place in OpenCode. I still want the browser when I need to see a real page, a diagram or something only the site can do.

## The experience to aim for

> A colleague asks me to review a PR. I see a condition I don't understand. I follow the call into an unchanged file, find the test that explains it, and go back twice. My half-written comment is still on the same line. I can now ask my agent privately or leave a review for my colleague. I never had to check out their branch.

> On my own PR, I pick two review comments and ask my agent to fix them. It takes three commits and a retry. I come back when the prompt finishes, inspect the changes and test results, then decide which conversations are finished.

### Recommended order

1. **Let me discover actions where I am.** Start with right-click and keyboard menus for a file, folder and selection. Reuse existing commands. [Try the menu scenarios](#actions-where-i-am).
2. **Let me follow the code and come back.** Start in local source, then support both sides of a diff and PRs. This is the largest gap while reading code. [Walk through the jumps](#follow-code).
3. **Let me finish a review.** Connect a failing check to source, a review thread to a verified fix, and a rewritten commit to a recoverable reply. [Try the review scenarios](#finish-a-review).
4. **Let me prepare my own PR.** Start with an editable draft and the existing Git boundaries. Decide on publishing and merge permissions separately.

The labels below describe the starting point at `04280de`. **Keep** identifies existing behaviour, **Extend** identifies partial support and **New** identifies a gap at that point. See the [development walkthrough](../workflows.md) for the implemented controls, limits and verification steps.

[Files](#find-and-manage-files) · [Code](#understand-code) · [Agent](#work-with-my-agent) · [Reviewing a PR](#review-a-pull-request) · [Authoring a PR](#get-my-own-change-ready)

See the [current controls](interaction.md) for what works today. The baseline is the combined local preview at `04280de`. The [GitHub guide](../github.md#submit-a-github-review) distinguishes development features from npm 0.0.1. The walkthrough takes precedence over proposed gestures below.

## Find and manage files

**File 1 · Keep · Start without a conversation.** When I open a project, I want to look around before I decide what to ask. From Home, open Explorer, change the browsing root, search and exit. My original directory, draft and session list stay intact.

**File 2 · Keep · Find something I barely remember.** I might recall a path fragment, a line of text or the look of a PDF. Let me search by name or contents, preview matches as I move and turn PDF pages. Search starts on input. Cancelling restores the tree, marks and previous preview even if a late result arrives.

**File 3 · Keep · Read first, edit occasionally.** I want one good preview and a quick typo fix. Show rendered Markdown with a source toggle and highlighted code. Enter edits local text and quitting returns to the same tree row. For images and PDFs, Enter opens the system viewer and leaves tree focus ready.

**File 4 · Extend · Act without remembering a shortcut.** When I point at a file, folder or marked group, I want a short list of relevant actions. Opening or dismissing it has no side effects. The same list is reachable using only the keyboard. [Menu rules](#actions-where-i-am)

**File 5 · Keep · Organise a batch safely.** I want to collect items across folders, inspect my selection, copy, move, rename or clear it. A collision leaves the destination intact. Delete goes straight to the Wastebasket, and `u` restores the batch in this session. If trash is unavailable, the files stay put.

**File 6 · New · Compare two things I found.** When I find two similar configs, I want to compare them without changing branches or opening another editor. Choose two local text files, see both paths and their differences, reverse the order, then return to the same selection. Explain binary or size limits before trying to render.

## Understand code

**Code 1 · Extend · Follow this exact name.** When a line calls three functions, I want to choose the middle one with the mouse or keyboard. A single verified definition opens at its declaration. Multiple destinations let me preview and choose. A text match is always labelled as a candidate.

**Code 2 · New · Get back to my question.** I want to follow calls through several files without mentally bookmarking each line. Back twice from a test returns to the originating hunk, side, scroll position and draft. Forward retraces the trip until I take a different path.

**Code 3 · Extend · See who would be affected.** Before asking for a change, I want references grouped by file with useful previews. I can narrow them to likely tests or callers, inspect one, then return to the same filtered results. Distinguish server references from text matches and flag truncated lists.

**Code 4 · New · Navigate a large unfamiliar file.** I know the method name but the file has 4,000 lines. Let me filter its outline by symbol, preview the enclosing class or function and jump. If no outline is available, offer in-file search. Later, let the same search span symbols in the project.

**Code 5 · New · Understand a value without a detour.** Show the type, signature, documentation or diagnostic for the identifier I choose when the language tool supplies it. I can dismiss the explanation or follow the type. Merely moving the mouse never starts a server or covers the code.

**Code 6 · New · Understand why this line exists.** I want to inspect the last change to a line, read its commit and open its PR when a link is known. An uncommitted line says so. Missing history or an ambiguous PR leaves me on the original line with an explanation.

## Work with my agent

**Agent 1 · Extend · Ask about exactly this.** I want to include selected files, a range, a diff or a conversation in a private question. The draft shows paths, relevant lines, revision and destination as applicable. I can remove one item and check the exact outgoing context. A folder stays one path. Opening the draft sends nothing.

**Agent 2 · Keep · Review the whole feature.** Even with a clean tree, I want to see what my agent changed across commits. Local Review compares from the branch's merge base through the current files, including staged, unstaged and eligible untracked work. Show the base and scope. A failed fetch leaves usable local results with a freshness warning.

**Agent 3 · Keep · Review in pieces.** I want to mark files viewed, leave private notes on old or new lines, submit just the pending notes and resume later. Changed content invalidates the relevant marks. Unread files stay unread. An uncertain send retains the notes and requires reconciliation before another send.

**Agent 4 · Keep · Wait for the whole answer.** When my agent tries three fixes, I want one review after the prompt finishes. A commit, tool completion or pause between retries never unlocks it. I can still browse. Cancellation or failure is labelled and any edits are available to inspect without claiming success.

**Agent 5 · Extend · Verify the fix, including failures.** From a note, show the submitted version, resulting change and reported test commands with outcomes. Let me open a location such as `src/login.ts:42` from an agent response or failure report and return to the exact message. Offer a pasteable location in file search when the host cannot make the message clickable. Distinguish failed, skipped, unreported and passed. Only my decision resolves the private note.

**Agent 6 · New · Use the right worktree.** I want to find the session or worktree that matches a PR before asking for edits. Show repository, branch, revision and local changes. Offer to open a verified match explicitly. With no safe match, keep reading and offer analysis only. Never switch or overwrite my current checkout behind my back.

## Review a pull request

**Review 1 · Keep · Find the PR that needs me.** Open the current branch's PR or show the picker when there is no single match. I can filter by review requests, author or state, choose a familiar username and fuzzy-search loaded rows. Show how many are loaded, whether more exist and how to load another page or search GitHub.

**Review 2 · Extend · Catch up before reading code.** I want the description, discussion, commits, checks and changed files in one tree. After returning to an active PR, show what changed since my last visit, including new replies, updated files and outdated comments. Keep my place and flag missing data.

**Review 3 · Extend · Check the code behind a patch.** I want to inspect a helper outside the changed lines, including an unchanged file. Use the selected side's exact revision. If only the patch is available, say so and offer a deliberate way to read that revision. No silent branch change or substitution of local files.

**Review 4 · Keep · Choose my audience.** On a PR diff, `c` drafts GitHub feedback and `C` makes a private agent note. I can comment on either side, revisit drafts and preview one review. Show the account, PR, revision, audience and exact text before I submit. Comment, Approve and Request changes respect eligibility. Request changes leaves the PR open.

**Review 5 · Extend · Turn a conversation into a fix.** I want to choose two of ten comments, add instructions and check the private prompt. Show the selected count separately from thread numbers. Keep long quotes collapsible. If an original comment changed, show the difference and let me update my selection without losing my wording.

**Review 6 · Extend · Close the right conversation.** I want to verify a patch, edit a proposed response and reply in the original thread. Show **Local notes** and **GitHub threads** as separate counts. Posting a reply, resolving a private note and resolving a GitHub thread are three independent decisions. Preserve useful wording across a rebase. [Recovery scenario](#finish-a-review)

## Get my own change ready

**Author 1 · New · Start from a reported problem.** When someone sends an issue link, I want to read the issue and selected comments, then ask OpenCode to investigate. Show the repository, issue and source links in the editable prompt. Treat quotes as untrusted material. Never run a pasted command or reply automatically.

**Author 2 · Extend · Check what will actually be shared.** I want a short comparison of the intended base, commits already pushed, local-only commits and edits on disk. Let me inspect each group. Asking my agent to commit opens a prefilled prompt. A clean tree alone never means the remote is up to date.

**Author 3 · New · Draft the PR from verified work.** Prepare a title, Markdown description, linked issues and test results from the intended comparison. Let me edit, render and copy them. Flag missing test evidence and unpublished changes. Never include private review text, local machine paths or conversation history by default.

**Author 4 · New · Open or update the PR deliberately.** Once the branch is published, I want to choose draft or ready, base, head and reviewers. Detect an existing PR first. Preview the exact public changes and recheck the head before a separate submission. A timeout leads to a lookup before any retry. Only explicit confirmation on the public preview submits.

**Author 5 · Extend · Understand a failed check.** I want to move from a red badge to the failed job, relevant log excerpt and file at the tested commit. Let me copy a bounded excerpt into an editable agent request. Mark old runs, missing logs and unknown status clearly. Never forward an entire build log automatically.

**Author 6 · New · Know what still blocks merging.** Summarise requested changes, unresolved threads, conflicting files, outstanding checks and draft status when known. Each blocker takes me to the relevant conversation, check or comparison. Missing permissions mean unknown. Provide a targeted link for a final merge decision. No automatic merge.

## Actions where I am

**First delivery for the file action menu (File 4).** Right-click on a tree row, click a visible **Actions** control or use a keyboard command such as `:actions` in navigation mode. All three yield the same actions, target and shortcut hints. The preview uses Ctrl+K and `:actions`. Keep `?` for help and `Ctrl+G` while typing.

Example menus for three different targets. Only one is visible at a time.

```text
src/login.ts             src/                     3 selected items
  Ask OpenCode…            Find in folder…          Ask about 3…
  Edit in Vim              New file…                Copy 3
  Copy relative path       New folder…              Move 3
  Rename…                  Set as root              Rename 3…
  More…                    Bookmark                 More…
```

- **Respect the click.** A right-click consumes the gesture before the ordinary click or double-click handler. No expansion, edit, launch, paste or selection change on press or release. The menu identifies its target and stays on screen. `Esc` or a click outside dismisses it without activating the row underneath.
- **Make scope explicit.** Right-click a marked row to act on the whole marked group. Right-click an unmarked row to act only on that row, preserving other marks. If two files are marked and I ask about a third, only the third appears in the draft. Keyboard invocation uses the focused row under the same rules.
- **Offer useful verbs.** For a PDF, replace Edit with Open in default app. When a copy or move is staged, name the paste destination. Put less common actions and a clearly separated Wastebasket action under More. Copy and Move stage the operation. Recheck paths and the frozen selection before applying it. A stale target cannot redirect an action to a different row.
- **Keep one set of rules.** Menus, keyboard shortcuts, help and footer use the same underlying actions and explain disabled choices. Preserve existing Trash and undo behaviour. Block trash when the targeted group includes marks outside the root. Never offer local mutations for a virtual description, archive member or historical file.
- **Keep it accessible.** Arrow keys, Enter and Esc work in a short or scrolling menu. Show text as well as colour. Terminals may reserve right-click for paste or a system menu. The visible control and keyboard route must work independently. Leave Vim and text inputs in charge of their own events.

**After the tree works**, reuse this pattern on a search result (reveal in tree, copy path), a changed file (show file, mark viewed, copy revision link), a PR (read, copy URL) and a thread (reply, quote privately, resolve or reopen). Public actions always enter their existing previews. Opening a menu never sends anything.

## Follow code

**Development preview.** The [reader and patch viewer](interaction.md#follow-a-symbol) support Ctrl+click, `gd` and `gr` with a preview. Use Ctrl+Left and Ctrl+Right to retrace a trip. See the [walkthrough](../workflows.md#follow-a-call-and-return-to-the-same-hunk) for the exact controls and fallback behaviour.

### A journey worth testing

```text
PR  login.ts       +42   validate(token)        unfinished review note
    Ctrl+click            or use the keyboard
    token.ts        18   function validate      unchanged file at PR head
    References            choose the expired-token test
    token.test.ts   61   expect(expired)         inspect expected behaviour
    Back                  token.ts, same line and column
    Back                  login.ts, +42, same note and diff layout
```

1. **Pick the exact occurrence.** In the reader or a patch, use Ctrl+left-click for Follow definition when the terminal forwards it. A click on whitespace must never guess a nearby symbol. Plain click places the cursor, drag selects, and the existing double-click action stays separate. Keep `gd` and `gr` for keyboard lookup, including symbol choice in patches. Add a visible Follow action in the preview. Retain Enter for expanding a result.
2. **Show what we know.** One reliable destination can open directly. Multiple results open a chooser. Keep text-only candidates in a labelled list even if there is just one. Empty results show the name, scope and an alternate search. Cancelling or failing leaves the origin untouched.
3. **Remember the journey.** Provide visible Back and Forward controls and keyboard equivalents. Save a bounded history per workspace and review, including revision, side, source position, viewport, tree or search state, selection and focus. Preserve drafts in their original context. Opening previews alone adds no history. If the revision changed, return to the preserved original or offer to relocate the line with a warning. Never attach a draft to a new revision silently.
4. **Keep history distinct.** Follow into the reader in the same pane. A PR source stays read-only. Never open Vim, change the Explorer root, mark a file viewed or dismiss a draft as a side effect. Leave tree Backspace and root history intact. Choose final bindings after checking host and terminal conflicts.

### How to support multiple languages

Use the same model as Neovim. A language server understands the project and answers a query at a document position. Stargate owns the click, result chooser and return path. [Neovim LSP help](https://github.com/neovim/neovim/blob/master/runtime/doc/lsp.txt) · [LSP definition request](https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/language/definition.md)

- Prefer a supported OpenCode lookup if it can serve the right project and document version. Access to the host's running servers is unconfirmed. Otherwise extend Stargate's [existing language client](../../src/common/lsp.ts). No mandatory editor process or new parser per language.
- At the baseline the client launched an explicitly configured server per lookup. Measure first and repeated jumps. If startup dominates, reuse a bounded, idle-expiring server per trusted worktree and configuration. Start only on demand. Never download tools or execute server commands supplied by the checkout.
- For local code without a usable server, use labelled text search. For a patch, resolve the selected side to its actual source. Use revision text search when the correct Git object is available. Otherwise label the scope **Patch only**. Treat dependency locations outside the permitted root as unavailable and explain why.
- Test TypeScript, TSX and Python first, plus a project with no configured server. Include repeated names on one line, tabs, wide characters, wrapped lines, horizontal scrolling, both split panes, renamed files, deleted lines and missing revisions. A slow result for a previous file must never replace the current one.

## Finish a review

Use the [GitHub workflow](../github.md) and [agent feedback rules](../feedback.md) as the baseline. Three scenarios connect the review, agent and author stories.

**A colleague's PR.** Start with uncommitted local edits on a different branch. Pick a review request, read the description, trace a function and return to the patch. Leave a private question and a public draft. Preview the public review. Only the intended public feedback appears. Cancel and verify that local files, branch, draft and GitHub are unchanged.

**My agent's fix.** Select two comments on my PR and send them to a matching session. The agent commits, encounters a failure, retries and commits again. Only the end of the whole prompt makes verification available. Open the test report, inspect the new patch and mark one private issue resolved. Both GitHub conversations remain open. If the local snapshot was unavailable, explain exactly which comparison can still be made.

**A rewritten commit.** A proposed reply cites a local commit. I squash before pushing. Keep the old text as a private draft, show the original and published revisions and let me inspect the replacement diff. Require me to confirm the intended change, update the reference and preview the new reply. Matching file contents alone cannot prove which commit addressed a comment. A changed or removed target blocks posting. Never retry a possibly successful send automatically.

## When leaving OpenCode is useful

- **Visual work.** A rendered page, complex diagram or interactive preview can deserve a browser. Offer a deliberate Open action and keep the terminal position for my return.
- **Service-only work.** For sign-in, unavailable checks or protected settings, explain what is missing and link to the exact PR, job or page where possible. Never open a browser on a lookup failure.
- **Outside the current plan.** A general-purpose debugger, a replacement editor, repository administration and unattended publishing need separate decisions. Keep Stargate's existing boundaries on staging, committing, pushing and merging. An explicitly instructed agent has its own permissions.

## How we judge progress

Run the same tasks on a real OpenCode terminal with a mouse, then with keyboard only. Use a disposable project and unpublished drafts by default. Check delayed and missing language tools, slow GitHub responses and a terminal that consumes mouse modifiers.

| Task | Observable result |
| --- | --- |
| Find a file, act on three marks, undo a mistake | Correct paths, no accidental opens and no need to recall a hidden key |
| Follow a call to its definition and test, then return | Same revision, side, line, scroll and draft, with no manual search to get back |
| Review a colleague's PR from another branch | One public preview, no private content, no checkout change |
| Check an agent's response across retries | One completed turn, exact test outcomes or explicit unknowns, independent thread counts |
| Investigate a failed check and prepare a PR update | Correct tested revision, bounded evidence and an editable draft |

For each run, record time, lost positions, wrong targets and **why we left OpenCode**. Separate intentional external viewing from a missing capability. Aim for zero forced exits on the first four tasks when the required data is available. A single unintended write, send or wrong revision fails the run. Keep these notes local. No usage tracking is needed.

Keep the [performance targets](engineering.md#performance-acceptance) for 100,000 files. In particular, measure p95 highlight movement within 16 ms and cancellation within 50 ms while a lookup is running. Report time to first useful result separately. A slow server must never make navigation wait.
