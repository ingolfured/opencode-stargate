# OpenCode Stargate

Explore files, review a branch and ask your agent to fix selected lines, all in the OpenCode terminal.

**[0.0.1 on npm](https://www.npmjs.com/package/opencode-stargate/v/0.0.1) · Early preview · Linux · tested on OpenCode 2.6.7 and 2.7.0**

**Working from this checkout?** The [development walkthrough](documentation/workflows.md) covers right-click menus, following code, investigating checks and preparing a pull request. These additions are local preview features beyond npm 0.0.1.

## Installation

Run this once in your terminal to install Stargate across your OpenCode projects.

```sh
opencode plugin add opencode-stargate@next
```

**Include `@next`** to install the preview. OpenCode handles the configuration. You don't need a separate Node.js installation or an npm account.

Start `opencode` in your project and press **Alt+E** to browse files. You can do this before sending your first message.

| Open from an empty prompt | What you can do                                        |
| ------------------------- | ------------------------------------------------------ |
| **Alt+E** or `/sge`       | Browse files, preview Markdown, search and edit in Vim |
| **Alt+R** or `/sgr`       | Review local changes and the associated GitHub PR      |
| `/sgg`                    | Open the PR picker directly                            |

Press **?** for shortcuts, **Ctrl+G** while typing or **Esc** to go back. Features and shortcuts, especially GitHub review, may change. OpenCode’s own `/diff` stays available.

![Stargate in OpenCode showing a file tree, fuzzy search, a branch diff and a private comment](documentation/media/tour.gif)

[Explorer screenshot](documentation/media/explorer.png) · [Review screenshot](documentation/media/review.png) · [Optional tools and troubleshooting](documentation/installation.md)

Git powers branch review, ripgrep (`rg`) powers search and Vim enables editing. File browsing works without them. See the [installation guide](documentation/installation.md#from-npm) to check for updates, pin a version or uninstall.

**GitHub sign-in (development build)** · Open **Alt+R → Ctrl+K** in a GitHub repository. If you see **Signed out**, click **Sign in** or choose **Ctrl+K → Sign in to GitHub**. Press **y** to copy the one-time code and **Enter** to open GitHub. Approve GitHub CLI in the browser. Your PR or search refreshes automatically. Public PRs remain readable without signing in, subject to GitHub’s anonymous limits. [Setup and troubleshooting](documentation/github.md#sign-in-from-opencode)

## Try it

Press **Alt+E** from an empty prompt on OpenCode’s home screen or in a local session. You can also type **/sge** or choose **Toggle Stargate Explorer** in the command palette. Browsing from Home works before you start a conversation. **Esc** or **Alt+E** returns you to Home or the session you came from.

With a native draft, Alt+E keeps OpenCode's move-to-end behaviour. Inside Explorer, `/sge` also closes the view. `Ctrl+F` can still search for the literal text `sge`. Vim keeps its keyboard bindings while editing.

Try this short walkthrough.

1. Press `Ctrl+P` and type part of a filename. Use the arrows, `Ctrl+N` / `Ctrl+P` or the mouse wheel to preview each result. `Esc` restores your previous view. Press `Tab` on a text result to focus the reader. Press `Enter` to read rendered Markdown or to edit other text files in Vim. Images, PDFs and other supported external files open in the system’s default app, leaving the tree focused on that file.
2. Search within the file with `/`. Accept a match and use `n` or `N` to cycle.
3. Press `V`, move with `j` and `k`, then press `y` to copy the original lines.
4. Press `Tab` once from the reader to focus the prompt. Paste with `Ctrl+V` or your terminal's paste shortcut. Type a question and press `Enter`. From Home this starts a session in the original directory. In a chat it continues that session. Stargate closes after acceptance. To keep the draft for later, press `Esc`.
5. Reopen Explorer to resume browsing. Focus starts in the tree.

### Review a branch

Press **Alt+R** or type **/sgr** at an empty OpenCode prompt on Home or in a local session. Local changes appear first. On a GitHub.com branch, Review looks for one open PR in the background. It adds the description, discussion, commits and check status without moving your selection. A file marked **local** is absent from the PR diff. **+local** flags uncommitted work on a PR file. **differs** marks a different committed version, including an agent’s unpushed edits. Move with `j/k` to preview each patch. Green lines were added and red lines were removed. Git-detected renames appear once with both paths above the patch.

**All** compares the point where your branch diverged from `origin/master` with the files on disk. It includes commits, staged and unstaged edits and new files that Git hasn’t ignored. You can still review a branch after the agent commits everything. If a staged edit was overwritten, use **Staged** to inspect that version separately.

Stargate falls back to the remote’s default branch when `origin/master` is missing. If neither is known, press `B` to choose a base. Your choice is saved per worktree. OpenCode supplies the branch list, ordinary patches and last-turn changes through the same APIs as `/diff`. Stargate uses Git for the combined file list, staged changes, rename detection and missing patches.

| Keys                 | Action                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `Enter`, `Esc`       | Read the selected patch, return to the same tree row                                                                         |
| `Tab`, `Shift+Tab`   | Cycle tree → reader → private prompt → tree, or reverse                                                                      |
| `n` / `p`, `]` / `[` | Jump to the next or previous file or change within a file                                                                    |
| `Ctrl+P` or `/`      | Search changed files                                                                                                         |
| `f`, `v`             | Toggle file and patch, or switch unified and split layout when space allows                                                  |
| `d`, `B`             | Choose a diff source or change the base branch                                                                               |
| `u`                  | Show only remaining files, comparing each with its last viewed version where available. Press again for the full comparison. |
| `gs`, `r`            | Inspect upstream and base counts, or refresh and fetch                                                                       |
| `?`, `Alt+E`         | Show shortcuts or switch to Explorer                                                                                         |
| `Esc`, `Alt+R`       | Back one level or leave Review from the tree. Alt+R toggles Review                                                           |

Press `d` for **All changes**, **GitHub PR** or **More**. Local PR fixes appear when available. **More** includes Committed, Uncommitted, Staged and the base branch. Last turn requires a session and Since last review requires a saved checkpoint.

In Review, press `Tab` from the reader to ask OpenCode a private question. `Enter` sends only your text and opens the conversation. `Esc` keeps the draft and returns to the tree. Review notes and GitHub comments stay separate.

If Review shows an uncommitted changes warning, click it or press `d c` to edit a suggested commit request. Enter sends the prompt to the agent, Esc cancels. Stargate leaves Git untouched.

Review limits comparisons to 10,000 changed paths. Very long lines and patches over 256 KiB or 3,000 changed lines get a size notice. Press `f` for a bounded file preview where available. Binary files, symbolic links, submodules and common credential filenames such as `.env` show metadata only.

### Review a GitHub pull request

In **Alt+R**, press **Enter** on a PR page or **d p** to review the published patch. **S** opens the GitHub review form. Only the final confirmation posts anything. Use **d a** for the local branch, **d g** to choose another PR or **/sgg** to open the picker from chat. **Alt+R** closes either view.

On the local diff, **c** leaves a private note. On the published patch, **c** drafts a GitHub comment. **C** is always private. Local notes and line selections never turn into GitHub drafts.

The tree starts with **Description.md**, **Discussion** and **Commits**. The commit list loads in the background. On the description, press `m` to switch between rendered Markdown and source, `t` for discussion or `n` to jump straight to the first changed file.

In Review, select or hover over a Markdown file to see rendered changes. Press `Enter` to scroll, `M` to toggle the source diff and `m` to mark the file viewed. Use `Ctrl+K` for review actions and `Ctrl+O` or right-click for the current item.

Your inline comments appear below the last selected line. A green background marks each line number in the range. In GitHub Review, `c` creates a **GitHub draft** and `C` creates a **private note** for the agent. Long comments wrap automatically. If a comment fills the screen, use `j` and `k` to scroll through it.

In the [PR picker](documentation/github.md), press **Ctrl+R** to see open PRs awaiting your review, most recently updated first. Press it again to return. Type to fuzzy find. Press `@` for suggested authors, `Tab` for state, `Ctrl+A` for your PRs or others, `Ctrl+F` for GitHub text search and `Ctrl+L` for more results.

**In the development build** (npm 0.0.1 can only read GitHub PRs)

1. Press **c** on a file or line, or **V** then **c** on a range. **Ctrl+S** saves locally.
2. Press **S**, then **c** Comment, **a** Approve or **r** Request changes. If prompted, write your message and press **Ctrl+S**.
3. Check the preview. **Ctrl+Enter** or **:publish** posts to GitHub. **Esc** goes back.

In **Discussion**, press **Space** to pick comments for your agent or **C** for private instructions. **R** then **P** previews the request. On a matching checkout, **Alt+R** shows local fixes after the agent finishes. **a** opens [replies, reactions and thread actions](documentation/github.md#reply-to-a-conversation). Agent replies stay private until you verify the fixes, push the commits and confirm each preview.

Stargate uses `GH_TOKEN`, `GITHUB_TOKEN` or the GitHub CLI login, in that order. Public repositories can be read anonymously. Posting requires a signed-in account with permission to review. See the [GitHub review guide](documentation/github.md).

### Leave private feedback in local Review

1. Press `c` on a file or line. To comment on a range, press `V`, move and press `c`.
2. Save locally with `Ctrl+S` or `Ctrl+Enter`. Press `m` to mark a file viewed.
3. Press `R` for the summary, then `P` to inspect the exact outgoing message. From the summary, `Ctrl+Enter` sends it to your agent. Home creates a session only on send. Your comments and excerpts may reach your model provider.
4. Reopen with `Alt+R`. Review waits for the entire agent turn, including retries and commits. Check the diff, inspect the test report with `R` then `T` and press `z` to resolve a thread.

The [feedback guide](documentation/feedback.md) covers drafts, local storage, snapshot limits and recovery after an uncertain send. Private agent notes stay off GitHub.

**Follow code** with `gd` for a definition or `gr` for references in the reader or a patch. Use ← → to switch symbols, Enter to expand and Esc to return. See the [navigation guide](documentation/design/interaction.md#follow-a-symbol) for optional language servers.

### Read Markdown or edit a file

Highlight a Markdown file to see headings, lists, tables and code in the preview. Press `Enter` or `Tab` to browse with `j/k`, `Ctrl+D/U`, `gg` and `G`. Press `m` in the tree or reader to switch between the rendered document and source in the same pane. Search in the reader jumps to the matching source line. In source view you can select and copy the original Markdown.

In the Markdown reader, press `e` or `Enter` to edit the local source in Vim. Other text files, including empty files, open directly in Vim with `Enter`. The embedded editor uses OpenCode’s palette. Press `i` to insert, `Esc` for Normal mode, `:w` to save and `:q` to quit. `:wq` saves and quits. The tree stays on the file and its preview refreshes. Just browsing never launches Vim.

Large or incomplete Markdown previews show highlighted source to keep navigation responsive. Full rendering is limited to 131,072 characters and 2,000 lines, with a 32 KiB read limit in fuzzy results.

### Keyboard guide

| Where          | Keys                                        | What happens                                                                                                   |
| -------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Navigation     | `?` or `Ctrl+G`                             | Scrollable help for the current mode. In text inputs use Ctrl+G.                                               |
| All panes      | `Tab`, `Shift+Tab`                          | Tree → reader → prompt, or backwards                                                                           |
| Navigation     | `Esc`, `:q` then Enter                      | Back one layer, or leave Explorer                                                                              |
| Navigation     | `Ctrl+C`                                    | Cancel the current layer. Stay in Explorer from Normal.                                                        |
| Tree           | `j k` / arrows, `h l`, `Enter`              | Preview, toggle folders, read Markdown, edit other text or open media                                          |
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

Press `Space` on files or folders to mark them and move down. In `Ctrl+P` search, press `Ctrl+T` to mark a result. Press `Tab` with marks to jump to the prompt. Type a question and press `Enter`. Stargate sends a list of paths alongside the question. The agent decides what to read. Directories stay as single paths, even outside the session directory. `Ctrl+U` removes marks in the prompt. Marks follow you across browsing roots. Press `M` to inspect the list and Space to remove one. Esc in the tree clears the list. Closing Explorer also clears it.

Tree actions use marked items or the highlighted row. `yy` stages a copy and `dd` stages a move. Navigate to a folder and press `pp` to paste inside it. On a file, paste targets its parent. `Esc` clears marks or cancels staging. Use `a` for a new file, `A` for a new folder or `cw` to rename one item. In name entry use Backspace or `Ctrl+U` to clear, then Enter to confirm.

- `b` opens Places. `B` toggles a bookmark for the selected folder or current root. `H` and `L` go back and forward between roots.
- With several marks, `cw` opens an editable list. Use ↑↓ and Ctrl+U to replace each name. Enter previews all changes. Enter again applies them. Esc goes back. Existing destinations are refused.
- `Y` copies files to the system clipboard as local file URLs. `P` previews a copied list. Enter stages copies, then `pp` pastes in the tree. External cuts are always imported as copies.
- `z` browses a ZIP or tar archive using optional Python 3. Enter opens folders or previews text in memory. Esc goes up, Ctrl+C closes.

**Delete moves items to the Wastebasket immediately.** This includes marked items inside collapsed folders. Press `u` in the tree to restore the latest batch in this OpenCode session. If a destination is occupied, move the replacement aside and retry. Undo is in memory and survives closing the panel. After restarting OpenCode, use Files → Wastebasket to restore items.

On Linux, move and rename use GNU `mv`, and trash uses `gio trash`. Direct deletion requires the Linux home filesystem and a working Wastebasket. There is no permanent deletion fallback. Folder operations include hidden contents. Existing destinations are never merged. Batches are not transactional. If an operation fails midway, check completed items before retrying.

Highlight a PDF in the tree or `Ctrl+P` results. Press `←` or `→` to turn pages without leaving the list. You can also scroll over the PDF. Use `↑` and `↓` to move between files. In the tree, `h` still takes you to the parent folder. Press `Esc` in search to return to the page you were reading, or `Enter` to open the original in your default app.

On terminals with graphics support, Stargate shows a quick image or PDF preview first. If the pane has room for more detail, it requests a sharper version after a 180 ms pause, up to 1,600 pixels on the long edge. Moving on cancels that work. Text-only terminals use coloured blocks.

Stargate uses Poppler’s `pdftocairo` for PDF pages and `pdfinfo` for the page count. Paging still works if the count is unavailable. Images use ImageMagick (`magick` or `convert`) for raster formats and `rsvg-convert` for SVG. Files over 64 MiB, unsupported formats and missing decoders still allow external opening.

Use `Ctrl+D` and `Ctrl+U` for half a page down and up in the tree, reader, visual selection, search results and help. `PageDown` and `PageUp` move a full page. In search results, `Ctrl+W` clears the query.

Folder arrows show collapsed `▶` and expanded `▼` folders. Muted rows distinguish empty folders `○` from folders with only filtered entries `◐`. Press `.` to toggle dotfiles. Stargate always hides `.git`.

Click a folder or file in the tree, click the reader to focus it, and scroll the pane under the mouse. Drag the divider to resize. The prompt accepts plain text only. Pasted slash commands and shell prefixes are message text. If delivery is uncertain, check the chat before retrying. Stargate keeps drafts in memory per session or, when opened from Home, per starting directory. Navigation is stored by directory in OpenCode's plugin storage.

## Preview boundaries

- Tested on Linux with local OpenCode. Windows and WSL still need separate testing. The design's release checks remain open.
- The reader caps previews at 1 MiB or 50,000 lines and stops at very long lines. It skips binary files and links. Enter won’t automatically launch known executable types or open files that failed path checks. When a grammar is missing, small recognised formats get basic token colours. Unknown or very large files can fall back to plain text. Selection and wrapping around tabs and wide characters need further testing.
- Install `rg` for file and content search. It starts when you type and respects ignore rules. Filename search scans up to 200,000 paths and reads up to 32 KiB for a text preview. Once you move to a result, later matches keep that path selected. At the scan limit, press Esc, highlight a folder, then press `C` to search within it. A complete listing may be reused for up to 30 seconds within the same panel. Press `r` to invalidate it if a change was missed. Content search uses literal smart case, skips files over 4 MiB, and shows up to 500 matching lines. Tree filtering searches visible rows. Regex controls remain planned.
- Opening Explorer or local Review refreshes local Git status and reuses a successful fetch for up to 30 seconds per worktree and remote. Press `r` to bypass the cache and fetch immediately. Concurrent requests share the current fetch. This can contact configured remotes and update remote-tracking refs. It does not push or check out changes. Root changes affect browsing only.
- Vim and the platform clipboard tools are optional. Linux uses `wl-copy` and `wl-paste` on Wayland or `xclip` on X11. If direct copy fails, the terminal may accept OSC 52. Verify the pasted result.

## Development

Pull requests are welcome. See [Contributing](https://github.com/ingolfured/opencode-stargate/blob/master/CONTRIBUTING.md) for setup and checks.

[Documentation](https://github.com/ingolfured/opencode-stargate/tree/master/documentation) · [Keyboard design](https://github.com/ingolfured/opencode-stargate/blob/master/documentation/design/interaction.md) · [MIT licence](LICENSE)
