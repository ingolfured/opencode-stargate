# OpenCode Stargate

**Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.**

Revision 1.1 · Local preview · OpenCode 2.6.7 baseline · MIT

**[User stories](user-stories.md)** cover file actions, following code across files, agent feedback and both sides of a GitHub review. The [development walkthrough](../workflows.md) describes what to try in the combined preview and where each feature stops.

## Current entry points

| | 1 · Explorer | 2 · Review |
| --- | --- | --- |
| Open directly | `Alt+E` or `/sge` | `Alt+R` or `/sgr` |
| Main question | Where does this behaviour live? | What changed, and did the agent address my feedback? |
| Left pane | All files under the browsing root | Only changed files in the chosen comparison |
| Right pane | Current syntax-highlighted file | Diff, with the full file one key away |
| Primary action | Select, copy and ask | Comment, send, verify and follow up |
| Remembered | Root, folders, selected path, cursor and scroll | Own position, comparison preferences, viewed marks, comments and checkpoints |

Both commands open fullscreen with tree focus. The requested view always wins over the last view used. The native transcript and regular sidebar return on exit. Feedback lives inside Review. No GitHub PR, push or third mode is required.

**GitHub review.** `Alt+G` or `/sgg` opens the current branch’s pull request or the PR picker when there is no single match. Review also offers GitHub pull requests in its `d` source picker. Both routes use the same diff viewer. In a PR patch, `c` drafts a GitHub review and `C` leaves a private agent note. The [GitHub guide](../github.md) covers the PR tree, submission and replies in the development build.

**Reading guide.** [Design decisions](decisions.md) are recorded. The [keyboard guide](interaction.md) covers focus and search. The [review rules](review.md) define comparison endpoints and submission. The [engineering plan](engineering.md) lists host constraints, prototype gates and acceptance checks. Screens use fictional data and describe the intended experience.

## 1 · Explorer

```text
+--------------------------------------------------------------------------------+
| STARGATE   feature/auth    3 unpushed    7 behind origin/master    Fetching... |
+----------------------------+---------------------------------------------------+
| [EXPLORER]   ~/work/app    | src/auth/login.ts                          FILE   |
+----------------------------+---------------------------------------------------+
| v src                      |   15   async function login() {                   |
|   v auth                *  |   16     const user = await getUser()             |
|     > login.ts          M  |   17     if (!user) {                             |
|       logout.ts            |   18       throw new AuthError()                  |
|       token.ts          A  |   19     }                                        |
|   > services            *  |   20     return createToken(user)                 |
| > tests                 *  |   21   }                                          |
|   README.md                |                                                   |
+----------------------------+---------------------------------------------------+
| TREE   7 changes   +342 -87   Cached 1m ago                      Agent working |
| > Ask OpenCode...                                                              |
| Enter Edit   C Root   ^P Files   Alt+R Review   Tab Focus   ? Help   Esc Exit  |
+--------------------------------------------------------------------------------+
```

Select a file to preview it. `Enter` edits text directly in Vim. `Tab` focuses the preview. `Tab` cycles **tree → reader → prompt → tree**. The prompt expands on focus. Pressing `Enter` there sends the message to the active OpenCode session and exits Stargate on acceptance. A rejection keeps the draft and the current file.

- **Browse.** Use `j/k` and `h/l`, or click the tree. `C` roots the tree at a folder and `Backspace` goes up. These change browsing and search without moving the agent. The header distinguishes the two directories when they differ.
- **Search.** `Ctrl+P` finds files by fuzzy path. `Ctrl+F` filters the tree or searches the open file. `Ctrl+Shift+F` searches file contents with ripgrep. Start on the first non-empty query. No recursive search, index build or model call on entry.
- **Read.** Highlight syntax in the current theme. Ordinary previews and cache hits start immediately. Only rapid movement through uncached files waits 50 ms. `Enter` bypasses the wait.
- **Edit.** Press `Enter` on a file or `e` in the reader to edit its source in the right pane. Quitting returns to the same row in the tree. Markdown renders while browsing and `m` toggles its source. Fall back to handing Vim the whole terminal if embedding fails the [editor checks](engineering.md#vim-integration). Browsing and review must work without Vim.

### Ask about three lines

```text
Alt+E   Open Explorer at the saved position
Tab     Focus the previewed file
V 2j    Select the current line and the next two
y       Copy only the source text
Tab     Expand the prompt
Ctrl+V  Paste, then type the question
Enter   Send and return to the conversation
```

Reopen with `Alt+E` to resume at the same file. A new session on the same project can restore that position after a restart. Private chat drafts stay with the conversation that owns them.

## 1.5 · Select, ask and manage files

**Select once, then choose an action.** In the tree, `Space` toggles a file or directory and steps down. Ticks and a count stay visible when folders collapse. In filename search use `Ctrl+T` so spaces still work in queries. `Esc` dismisses search before clearing marks. Changing the browsing root preserves marks. Use `M` to inspect them. Marks outside the root block deleting the group. A staged copy or cut remembers its original root.

**Ask.** With marks, `Tab` jumps straight from the tree or file picker to the prompt. Show paths above the input. `Esc` returns to the tree, `Ctrl+U` removes attachments, and `Enter` sends the question and quoted paths to the active session. Keep the question and selection on delivery failure. Resolve paths relative to the agent's directory, using absolute paths outside it. A selected directory is one path. Never enumerate it or read contents to prepare a prompt. Ordinary Tab cycling stays unchanged without marks.

**Manage.** Use marked items or the cursor if none are marked. `yy` stages a copy, `dd` stages a move, `pp` pastes into the highlighted folder or the highlighted file's parent. `Esc` cancels staging. `a` creates a file, `A` creates a directory and `cw` renames one item. `Delete` moves targets directly to the Wastebasket and shows an undo hint. Tree `u` restores the last deletion batch for this session. Verify the stored identities and original paths, and retain undo on a destination conflict. No permanent deletion fallback. A selected folder includes its contents for file operations.

Validate roots, names and collisions before writing. Reject links as direct targets, nested destinations and overlapping source selections. Never merge or silently replace. Run operations asynchronously, identify partial failures, and refresh affected views and search results. Keep all file commands scoped to the tree. Show shortcuts in contextual help.

## 2 · Review

```text
+--------------------------------------------------------------------------------+
| STARGATE   feature/auth    All vs origin/master + local    2/7 viewed          |
+----------------------------+---------------------------------------------------+
| REVIEW   7 files           | [DIFF] src/auth/login.ts                  +3 -1   |
+----------------------------+---------------------------------------------------+
| v src                      |      @@ login @@                                  |
|   v auth                   | 16 16   const user = await getUser()              |
|     > [ ] login.ts      M  | 17    - if (!user) return null                    |
|       [x] token.ts      A  |    17 + if (!user) {                              |
|       [ ] session.ts    M  |    18 +   throw new AuthError()                   |
|   v services               |    19 + }                                         |
|       [x] users.ts      M  |         [1] Distinguish expired tokens here?      |
| v tests                    | 18 20   return createToken(user)                  |
|     [ ] login.test.ts   M  |                                                   |
|     [ ] token.test.ts   A  |                                                   |
|     [ ] users.test.ts   M  |                                                   |
+----------------------------+---------------------------------------------------+
| DIFF   1 pending comment   5 unviewed   Unified (Auto)              Agent idle |
| > Ask OpenCode...                                                              |
| d Source   [ ] Hunk   V Select   c Comment   m Viewed   f File   ? Help        |
+--------------------------------------------------------------------------------+
```

A clean working tree can still contain a seven-file feature. **All** compares the merge base with `origin/master` to current file contents, including committed and local changes. Use the configured base when different. Review spans the full worktree even when Explorer is rooted in a subfolder.

- **Compare.** `d` selects All, Committed, Uncommitted, Last turn or Since last review, and gives access to the base picker. `[` and `]` move between hunks. `n/p` step between files in a patch. `f` toggles patch and complete file for the current path. Auto chooses split or unified based on the width left after the tree. `v` in a patch overrides the layout.
- **Comment.** Press `c` on a line or file, or `V` then movement then `c` on a range. Save the comment locally. A deleted line retains the old path, side and excerpt. Marking a file viewed is independent of commenting.
- **Submit.** `m` marks viewed and advances. Open `:review` or click the progress count at any time, including after only five of twenty files. The last mark opens the same summary. `Ctrl+Enter` in that summary sends the comments once to the named agent with instructions to address them. No extra prompt is needed.
- **Verify.** After an accepted submission, `Alt+R` opens **Since last review**. Compare against the exact reviewed state even if the agent made several commits, amended or rebased. Use `d` → **All** to check the full feature and any previously unreviewed files. Only the reviewer resolves a thread.

### A partial review that spans two conversations

```text
First visit       All                20 changed    5 viewed    15 unviewed
Submit            3 comments         Checkpoint saved on acceptance
Agent             3 commits          4 previously viewed files changed
New conversation  Since last review  4 changed     0 viewed     4 unviewed
d -> All          Full feature       20 changed    1 viewed    19 unviewed
```

Here all twenty paths still belong to the feature. Four old marks expired. The fifteen untouched, unread files remain unread. If there are no new edits, show **No changes since submission** with the remaining full-review count and a route back to **All**.

## Shared behaviour

- **Refresh.** Open either local view to refresh in the background. Reuse a successful Git fetch for 30 seconds. Press lowercase `r` to fetch immediately. Paint cached information with its age first. Preserve focus, location and unsent work. A failure leaves browsing available.
- **Focus and safety.** `?` opens scrollable help for the current task, with essential actions first. `Ctrl+G` and a clickable help label work in Stargate text fields where `?` is punctuation. `Ctrl+C` cancels the current interaction or stays in Normal. `Esc` backs out one layer then exits. `:q` in Stargate exits to OpenCode. Vim owns its own keys while editing.
- **Persistence.** Restore Explorer and Review separately across restarts. Automatically restore review notes, viewed state and checkpoints for the same repository, worktree and branch, even in a new session. Never resume a send automatically. The summary shows the destination before submission.
- **Boundaries.** Build an independent plugin around supported OpenCode interfaces. Leave native `/diff` and other plugins intact. Stargate fetches Git information and may launch Vim, but never stages, commits, pushes or merges. A public review, conversation action or PR update requires explicit submission from its own GitHub preview. The agent continues under its own permissions.

## Visual language

| Element | Colour and additional cue |
| --- | --- |
| Code | Theme-aware syntax with distinct keywords, names, types, literals and comments. Verify light and dark themes on real files |
| Focus and selection | Cyan active title in brackets, row pointer and mode label. Purple visual selection with a high-contrast gutter |
| Tree | Folder triangles, plain filenames and one status column. Amber `M`, green `A`, red `D`, blue `R`, purple `?`, orange `!` and `*` for folders with changes |
| Patch | Green and red tinted rows, stronger inline word highlights, explicit signs and paired line numbers. Syntax and selection stay readable |
| Progress | Purple numbered notes, `[x]` viewed and `[ ]` pending. Briefly emphasise known agent edits without adding rows, timestamps or automatic jumps |

The mockups use plain ASCII. Monochrome users still need all essential information. The tree remains slim and visible. Activity and fetch indicators never displace the cursor or cover the file.

## Before a release

**Explorer is ready** when a 100,000-file project can be browsed, searched and reopened quickly, a selection can reach the right prompt safely, syntax is excellent, and both mouse and keyboard work. Verify keys in the target terminals and test the Vim fallback.

**Review is ready** when a clean multi-commit branch, dirty edits, partial submissions, agent replies across several commits and a new session all produce the correct review state. Confirm that a failed or ambiguous send never loses a note or silently sends twice.

The [user stories](user-stories.md#how-we-judge-progress) define acceptance checks. A custom Vim engine and a direct Neovim UI client remain outside the plan.

## Optional final milestone · Rust performance evaluation

After Explorer, file management and Review are complete, revisit Rust only if profiling shows a persistent bottleneck. Keep the UI and plugin in TypeScript. Compare a small Rust prototype against the existing implementation in the same OpenCode terminal workloads, including startup, input latency, cancellation and memory use. Skip the backend if the user-visible gains do not justify packaging and maintaining native binaries across platforms.
