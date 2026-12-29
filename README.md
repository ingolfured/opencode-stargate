# OpenCode Stargate

**Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.**

**Preview · Linux · OpenCode 2.6.7**

Stargate opens a fullscreen file tree in OpenCode. Browse highlighted source and rendered Markdown, press `Enter` to edit in Vim, or press `Tab` to read and copy lines for the agent.

**Alt+R** reviews your local branch, including the agent’s commits and uncommitted changes. **Alt+G** opens the branch’s GitHub PR in the same viewer. OpenCode’s own `/diff` remains available.

## Try it

Press **Alt+E** from an empty prompt on OpenCode’s home screen or in a local session. You can also type **/sge** or choose **Toggle Stargate Explorer** in the command palette. Browsing from Home works before you start a conversation. **Esc** or **Alt+E** returns you to Home or the session you came from.

With a native draft, Alt+E keeps OpenCode's move-to-end behaviour. Inside Explorer, `/sge` also closes the view. `Ctrl+F` can still search for the literal text `sge`. Vim keeps its keyboard bindings while editing.

Try this short walkthrough.

1. Press `Ctrl+P` and type part of a filename. Use the arrows, `Ctrl+N` / `Ctrl+P` or the mouse wheel to preview each result. `Esc` restores your previous view. Press `Tab` on a text result to focus the reader. Press `Enter` instead to edit it directly in Vim. Images, PDFs and other supported external files open in the system’s default app, leaving the tree focused on that file.
2. Search within the file with `/`. Accept a match and use `n` or `N` to cycle.
3. Press `V`, move with `j` and `k`, then press `y` to copy the original lines.
4. Press `Tab` once from the reader to focus the prompt. Paste with `Ctrl+V` or your terminal's paste shortcut. Type a question and press `Enter`. From Home this starts a session in the original directory. In a chat it continues that session. Stargate closes after acceptance. To keep the draft for later, press `Esc`.
5. Reopen Explorer to resume browsing. Focus starts in the tree.

### Review a branch

Press **Alt+R** or type **/sgr** at an empty OpenCode prompt on Home or in a local session. The tree lists only changed files. Move with `j/k` to preview each patch. Green lines were added and red lines were removed. Git-detected renames appear once with both paths above the patch.

**All** compares the point where your branch diverged from `origin/master` with the files on disk. It includes commits, staged and unstaged edits and new files that Git hasn’t ignored. You can still review a branch after the agent commits everything. If a staged edit was overwritten, use **Staged** to inspect that version separately.

Stargate falls back to the remote’s default branch when `origin/master` is missing. If neither is known, press `B` to choose a base. Your choice is saved per worktree. OpenCode supplies the branch list, ordinary patches and last-turn changes through the same APIs as `/diff`. Stargate uses Git for the combined file list, staged changes, rename detection and missing patches.

| Keys                 | Action                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `Enter` / `Tab`      | Switch between the tree and the patch                                                          |
| `n` / `p`, `]` / `[` | Jump to the next or previous file or change within a file                                      |
| `Ctrl+P` or `/`      | Search changed files                                                                           |
| `f`, `v`             | Toggle file and patch, or switch unified and split layout when space allows                    |
| `d`, `B`             | Choose All, Committed, Uncommitted, Staged, Last turn or Since last review, or change the base |
| `gs`, `r`            | Inspect upstream and base counts, or refresh and fetch                                         |
| `?`, `Alt+E`         | Show shortcuts or switch to Explorer                                                           |
| `Esc`, `Alt+R`       | Dismiss a menu or leave Review                                                                 |

Review limits comparisons to 10,000 changed paths. Very long lines and patches over 256 KiB or 3,000 changed lines get a size notice. Press `f` for a bounded file preview where available. Binary files, symbolic links, submodules and common credential filenames such as `.env` show metadata only.

### Read a GitHub pull request

Press **Alt+G** or **/sgg** for the current branch’s PR on GitHub.com. From either Review screen, press **d** then **g** to browse the first 100 open PRs in the tracked remote repository. Filter by title or author. Press Enter to open the highlighted row. For example, typing `7` can list #73 above a separate #7 lookup. Type `#7` to put the exact number first, or paste a PR URL from the same repository. Press `F1` for menu shortcuts and `Esc` to return. **Alt+R** returns to local Review.

- **t** opens the description, inline comments, reviews and conversation. Use `j/k` to choose an item, `Ctrl+D/U` to scroll and `Enter` to jump to an inline comment’s location.
- **c** in the discussion quotes just that item and its matching source line when available. Add your own private note. In the diff, comment on lines or files as usual. **R** then **P** previews the handoff to OpenCode. GitHub remains read-only, including when you mark a file viewed or resolve a local note.
- **r** keeps the last patch visible while reloading GitHub. Checks and discussion load separately from the diff. **gs** shows the base and head, CI and review summary and any unavailable data. The viewer uses GitHub patches, never checks out a PR and leaves local edits out of the diff. Missing or incomplete patches stay unavailable. Skipped or neutral checks alone do not count as a CI pass. PRs above 3,000 files or the 12 MiB response budget can’t be loaded.

Stargate queries the GitHub API only after you choose GitHub. It uses `GH_TOKEN`, `GITHUB_TOKEN` or your existing GitHub CLI login, in that order. Public repos work without signing in. Thread resolution requires an authenticated query and may be unavailable. The plugin stores private notes per worktree, repository and PR. Before sending from the PR, Stargate checks the revision and reloads quoted discussion. Changed or removed quotes block delivery. Use `x` to keep an outdated note as a draft, then refresh and select the updated discussion. If the branch or commit differs from your checkout, or the PR comes from a fork, it asks the agent for analysis only. This is a prompt instruction. Your agent retains its configured permissions.

### Verify GitHub feedback locally

1. Use **Alt+G**, then **t**. Choose a comment, press **c**, add your instruction and save with **F2**. Repeat for other comments. Use **R** then **P** to check the message. In the summary press **Ctrl+Enter** to send.
2. On a matching branch and commit, Stargate takes a private checkpoint of the current files, including uncommitted edits. **Alt+R** waits for the entire prompt to finish and opens **Local fixes**. The diff includes every net change since sending, including commits and any edits made by other tools. It works before you push and without contacting GitHub. **Alt+G** still shows the published version.
3. Check the original comment, agent response and patch together. Use **z** to resolve the private thread or **c** to follow up. Local fixes includes analysis replies in the same thread. If you press **z** on an earlier comment, check the newest reply before pressing **z** again. Each follow-up starts a fresh checkpoint. Use **R** to inspect all threads, including ones with no changed file. Resolving a thread here leaves GitHub unchanged.
4. **d** then **f** returns to the PR fixes when a checkpoint is available. **d** then **All** shows your whole branch with its independent notes. Once all local threads are resolved, **Alt+R** returns to your last local source or All. The ordinary **Since last review** source keeps its own checkpoint.

Analysis-only requests leave the local checkpoint alone. The same snapshot limits apply as for local reviews. If you explicitly send without a checkpoint, there is no exact local diff for that round. A changed remote or rewritten history can prevent automatic verification.

### Leave feedback

1. In the tree, press `c` to comment on a file. In the patch, use `j/k` or click a line, then press `c`. For a range, press `V`, move, then press `c`. Removed lines use the old numbers. Added and context lines use the new numbers. Select each side and hunk separately.
2. Check the path and excerpt. Enter inserts a newline. **Ctrl+Enter** or **F2** saves the comment locally. `Esc` keeps unfinished text as a draft. `F1` opens help. A dot marks a file with notes.
3. Press `m` to mark a file viewed and advance to the next unseen file. Press it again on a viewed file to unmark it. Use `s` to skip with a reason. Changed content clears the matching mark on refresh. After a push, GitHub marks carry over when the path, file ID and patch still match. Recheck pending notes against the new revision.
4. **R** or `:review` opens the summary at any time. Marking the last file opens it too. Enter visits a note. `e` edits it, `x` excludes a pending note as a draft, and `z` resolves or reopens a note. If a location needs rechecking, exclude the old note and add a new one on the current code.
5. **P** previews the exact outgoing message. From the summary only, **Ctrl+Enter** or **:submit** sends pending comments in one request. While Stargate prepares a checkpoint, `Esc` or `Ctrl+C` cancels and keeps your notes. Once the status says Sending, wait for confirmation. Partial reviews are fine. Check the target first. Home creates a new session on explicit send. A chat uses its current idle session. The selected excerpts and comments go to the configured agent and potentially its model provider. Stargate never posts review comments to GitHub.

### Verify a fix

Press **Alt+R** after sending. If the prompt is queued or running, Review waits and opens automatically when OpenCode finishes. `Esc` returns to chat and `Alt+E` still opens Explorer. You can leave and come back. Commits, tool calls, retries and streamed messages do not unlock the diff.

**Since last review** compares the submitted version with the current files, even after several agent commits. Use `d` for **All** to see the whole feature and its own viewed marks. If delivery is uncertain, check the original chat and use `P` to match the message. In the summary, type `:accepted` to record confirmed delivery or `:unsent` only after verifying it never arrived. Neither action sends a message.

The original comment and the agent's reported result appear above the diff. **Yellow** means the agent explicitly reported a fix in its final answer. **Green** means you resolved the thread. An open question, an unrecognized reply or a missing report stays unverified. Marking a file viewed is independent.

| Key                 | Action                                                                              |
| ------------------- | ----------------------------------------------------------------------------------- |
| `,` / `.`           | Previous or next open thread in this file                                           |
| `z`                 | Resolve the displayed thread. In the summary, resolve or reopen the selected thread |
| `c`                 | Reply to the displayed thread. Without one, start a comment                         |
| `C` or `V` then `c` | Start a separate comment                                                            |
| `R` then `t`        | Read the selected discussion, including previous attempts and full reviewer text    |
| `R` then `T`        | Inspect the agent’s test report for the latest handoff                              |

The agent is asked to list exact test commands, filters, results and failing tests, including unsuccessful attempts and reruns. Missing reports, skipped checks and blockers stay visible. Stargate also flags common Python and Node test failure summaries in recent shell output, even if a pipeline exited successfully. These hints can include earlier attempts and can miss unfamiliar or truncated output. Check the chat for full logs.

Follow-ups get their own numbers and refer to the earlier comment. Only pending comments go into the next request. Use the summary for comments on unchanged files. After an interrupted or failed prompt, check the warning and any partial edits. No comment is automatically resolved. If a completion record is missing, check the original chat first. Press `F2` on that screen only if you know the prompt stopped. A queued or active prompt cannot be cleared this way.

Review data lives under `$XDG_STATE_HOME/opencode-stargate/reviews` (normally `~/.local/state/opencode-stargate/reviews`), separate for each worktree and branch. It includes local notes, excerpts, agent replies, the latest test report, the target session and message IDs, marks and a private Git tree for the last accepted review. Uncommitted content is limited to 16 MiB and 512 changed paths. Sensitive filenames, binary changes, links and submodules can prevent an exact snapshot. Stargate warns before offering to send without one. Filename checks cannot identify every secret. Inspect feedback before sending.

### Read Markdown or edit a file

Highlight a Markdown file to see headings, lists, tables and code in the preview. Press `Tab` to browse with `j/k`, `Ctrl+D/U`, `gg` and `G`. Press `m` in the tree or reader to switch between the rendered document and source in the same pane. Search in the reader jumps to the matching source line. In source view you can select and copy the original Markdown.

Press `Enter` in the tree, file picker or reader to open a local text file in Vim, including empty files. The embedded editor uses OpenCode’s palette. Press `i` to insert, `Esc` for Normal mode, `:w` to save and `:q` to quit. `:wq` saves and quits. The tree stays on the file and its preview refreshes. Just browsing never launches Vim.

Large or incomplete Markdown previews show highlighted source to keep navigation responsive. Full rendering is limited to 131,072 characters and 2,000 lines, with a 32 KiB read limit in fuzzy results.

### Keyboard guide

| Where          | Keys                                        | What happens                                                                                                   |
| -------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Navigation     | `?` or `F1`                                 | Scrollable help for the current mode. In text inputs use F1.                                                   |
| All panes      | `Tab`, `Shift+Tab`                          | Tree → reader → prompt, or backwards                                                                           |
| Navigation     | `Esc`, `:q` then Enter                      | Back one layer, or leave Explorer                                                                              |
| Navigation     | `Ctrl+C`                                    | Cancel the current layer. Stay in Explorer from Normal.                                                        |
| Tree           | `j k` / arrows, `h l`, `Enter`              | Preview, collapse or expand, edit text in Vim or open media                                                    |
| PDF preview    | `←` / `→` or wheel over the preview         | Previous or next page in the tree, reader and fuzzy file search                                                |
| Tree or reader | `o` or `Ctrl+O`                             | Open the file in your system’s default app. In search results use `Ctrl+O` on the highlighted file.            |
| Tree           | `C`, `Backspace`, `U`, `:root`              | Browse a folder, go up, go up keeping it open, reset to the session directory                                  |
| Tree           | `.`, `[`, `]`                               | Toggle dotfiles, narrow or widen the tree                                                                      |
| Tree or reader | `Ctrl+P`, `Ctrl+F`, `Ctrl+Shift+F`          | Fuzzy paths, local find, search file contents. Use `:grep` then Enter if the terminal merges the two F chords. |
| Tree or reader | `r`                                         | Refresh and asynchronously fetch the configured Git remote                                                     |
| Reader         | `gg`, `G`, `:42`, `5j`, `w b`, `0 $`        | Jump to the start, end, line, relative line, word or line boundary                                             |
| Reader         | `PgUp`, `PgDn`, `Ctrl+U`, `Ctrl+D`, `:wrap` | Move a page, move half a page, toggle soft wrap                                                                |
| Reader         | `V`, `v`, `y`, `yy`                         | Select lines, select characters, copy selection, copy current line                                             |
| Markdown       | `m`                                         | Switch the preview between rendered Markdown and raw source                                                    |
| Reader         | `Enter` or `e`                              | Edit at the current line in Vim. Use `:q` or `:wq` to return to the same file in the tree.                     |

### Select, ask and manage files

Press `Space` on files or folders to mark them and move down. In `Ctrl+P` search, press `Ctrl+T` to mark a result. Press `Tab` with marks to jump to the prompt. Type a question and press `Enter`. Stargate sends a list of paths alongside the question. The agent decides what to read. Directories stay as single paths, even outside the session directory. `Ctrl+U` removes marks in the prompt. Marks last until cleared, the browsing root changes or Explorer closes.

Tree actions use marked items or the highlighted row. `yy` stages a copy and `dd` stages a move. Navigate to a folder and press `pp` to paste inside it. On a file, paste targets its parent. `Esc` clears marks or cancels staging. Use `a` for a new file, `A` for a new folder or `cw` to rename one item. In name entry use Backspace or `Ctrl+U` to clear, then Enter to confirm.

**Delete moves items to the Wastebasket immediately.** This includes marked items inside collapsed folders. Press `u` in the tree to restore the latest batch in this OpenCode session. If a destination is occupied, move the replacement aside and retry. Undo is in memory and survives closing the panel. After restarting OpenCode, use Files → Wastebasket to restore items.

On Linux, move and rename use GNU `mv`, and trash uses `gio trash`. Direct deletion requires the Linux home filesystem and a working Wastebasket. There is no permanent deletion fallback. Folder operations include hidden contents. Existing destinations are never merged. Batches are not transactional. If an operation fails midway, check completed items before retrying.

Highlight a PDF in the tree or `Ctrl+P` results. Press `←` or `→` to turn pages without leaving the list. You can also scroll over the PDF. Use `↑` and `↓` to move between files. In the tree, `h` still takes you to the parent folder. Press `Esc` in search to return to the page you were reading, or `Enter` to open the original in your default app.

On terminals with graphics support, Stargate shows a quick image or PDF preview first. If the pane has room for more detail, it requests a sharper version after a 180 ms pause, up to 1,600 pixels on the long edge. Moving on cancels that work. Text-only terminals use coloured blocks.

Stargate uses Poppler’s `pdftocairo` for PDF pages and `pdfinfo` for the page count. Paging still works if the count is unavailable. Images use ImageMagick (`magick` or `convert`) for raster formats and `rsvg-convert` for SVG. Files over 64 MiB, unsupported formats and missing decoders still allow external opening.

Use `Ctrl+D` and `Ctrl+U` for half a page down and up in the tree, reader, visual selection, search results and help. `PageDown` and `PageUp` move a full page. In search results, `Ctrl+W` clears the query.

Folder arrows show collapsed `▶` and expanded `▼` folders. Muted rows distinguish empty folders `○` from folders with only filtered entries `◐`. Press `.` to toggle dotfiles. Stargate always hides `.git`.

Click a folder or file in the tree, click the reader to focus it, and scroll the pane under the mouse. Drag the divider to resize. The prompt accepts plain text only. Pasted slash commands and shell prefixes are message text. If delivery is uncertain, check the chat before retrying. Stargate keeps drafts in memory per session or, when opened from Home, per starting directory. Navigation is stored by directory in OpenCode's plugin storage.

## Installation

The preview is available as a local build or a standalone archive. There is no published npm release yet.

**From an archive**

Place the supplied `.tgz` and `.sha256` files together. Check the digest, then extract into an empty directory. OpenCode provides the runtime. No development dependencies are needed.

```sh
sha256sum --check opencode-stargate-0.1.0-alpha.1.tgz.sha256
mkdir opencode-stargate
tar -xzf opencode-stargate-0.1.0-alpha.1.tgz -C opencode-stargate --strip-components=1
```

**From a checkout**

Use Node 26.4 or newer and npm. Run `npm ci --ignore-scripts` followed by `npm run build`. Rebuild after editing the source.

**Enable Stargate**

In the OpenCode CLI config (on Linux, usually `~/.config/opencode/cli.json`), add an entry to the existing `plugins` array using the absolute path to this project. Keep the directory in place while registered. To disable it, remove just that entry and restart the TUI.

```json
{
  "plugins": [{ "package": "/absolute/path/to/opencode-stargate" }]
}
```

Restart the TUI after changing the configuration. Use `"options": { "embeddedVim": false }` beside `package` to prefer the same-terminal external editor. The global commands are `stargate.explore`, `stargate.review` and `stargate.github`. Running a new shell or service on a remote machine is outside this preview.

## Preview boundaries

- Tested on Linux with local OpenCode. Windows and WSL still need separate testing. The design's release checks remain open.
- The reader caps previews at 1 MiB or 50,000 lines and stops at very long lines. It skips binary files and links. Enter won’t automatically launch known executable types or open files that failed path checks. When a grammar is missing, small recognised formats get basic token colours. Unknown or very large files can fall back to plain text. Selection and wrapping around tabs and wide characters need further testing.
- Install `rg` for file and content search. It starts when you type and respects ignore rules. Filename search scans up to 200,000 paths and reads up to 32 KiB for a text preview. Once you move to a result, later matches keep that path selected. At the scan limit, press Esc, highlight a folder, then press `C` to search within it. A complete listing may be reused for up to 30 seconds within the same panel. Press `r` to invalidate it if a change was missed. Content search uses literal smart case, skips files over 4 MiB, and shows up to 500 matching lines. Tree filtering searches visible rows. Regex controls remain planned.
- Opening Explorer or local Review refreshes local Git status and reuses a successful fetch for up to 30 seconds per worktree and remote. Press `r` to bypass the cache and fetch immediately. Concurrent requests share the current fetch. This can contact configured remotes and update remote-tracking refs. It does not push or check out changes. Root changes affect browsing only.
- Vim and the platform clipboard tools are optional. Linux uses `wl-copy` and `wl-paste` on Wayland or `xclip` on X11. If direct copy fails, the terminal may accept OSC 52. Verify the pasted result.
- Run `npm run bench:feedback` for a short offline benchmark of line mapping, viewed marks, message preparation, final reports, thread matching, GitHub patch preparation, local PR verification and a verified Git snapshot. It uses deterministic fixtures, warm-up runs and median time limits. It never contacts an agent.
- Contributors can run `npm run verify` with the development checkout, Git, ripgrep, Python 3, Vim and OpenCode on `PATH`. See `CONTRIBUTING.md` in the source for individual test commands.

[Design and screens](https://github.com/ingolfured/opencode-stargate/tree/master/design) · [Keyboard design](https://github.com/ingolfured/opencode-stargate/blob/master/design/interaction.md) · [MIT licence](LICENSE)
