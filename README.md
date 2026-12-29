# OpenCode Stargate

**Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.**

**Preview · Linux · OpenCode 2.6.7**

Stargate opens a fullscreen file tree in OpenCode. Browse highlighted source and rendered Markdown, press `Enter` to edit in Vim, or press `Tab` to read and copy lines for the agent.

This preview covers **Milestone 1.5 · Explorer, file management and agent context**. The review and feedback features in the [design](https://github.com/ingolfured/opencode-stargate/tree/main/design) are planned for Milestone 2. OpenCode's own `/diff` remains available.

## Try it

Press **Alt+E** from an empty prompt on OpenCode’s home screen or in a local session. You can also type **/sge** or choose **Toggle Stargate Explorer** in the command palette. Browsing from Home works before you start a conversation. **Esc** or **Alt+E** returns you to Home or the session you came from.

With a native draft, Alt+E keeps OpenCode's move-to-end behaviour. Inside Explorer, `/sge` also closes the view. `Ctrl+F` can still search for the literal text `sge`. Vim keeps its keyboard bindings while editing.

Try this short walkthrough.

1. Press `Ctrl+P` and type part of a filename. Use the arrows, `Ctrl+N` / `Ctrl+P` or the mouse wheel to preview each result. `Esc` restores your previous view. Press `Tab` on a text result to focus the reader. Press `Enter` instead to edit it directly in Vim. Images, PDFs and other supported external files open in the system’s default app, leaving the tree focused on that file.
2. Search within the file with `/`. Accept a match and use `n` or `N` to cycle.
3. Press `V`, move with `j` and `k`, then press `y` to copy the original lines.
4. Press `Tab` once from the reader to focus the prompt. Paste with `Ctrl+V` or your terminal's paste shortcut. Type a question and press `Enter`. From Home this starts a session in the original directory. In a chat it continues that session. Stargate closes after acceptance. To keep the draft for later, press `Esc`.
5. Reopen Explorer to resume browsing. Focus starts in the tree.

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

Restart the TUI after changing the configuration. Use `"options": { "embeddedVim": false }` beside `package` to prefer the same-terminal external editor. The global entry command is `stargate.explore`. Running a new shell or service on a remote machine is outside this preview.

## Preview boundaries

- Tested on Linux with local OpenCode. Windows and WSL still need separate testing. The design's release checks remain open.
- The reader caps previews at 1 MiB or 50,000 lines and stops at very long lines. It skips binary files and links. Enter won’t automatically launch known executable types or open files that failed path checks. When a grammar is missing, small recognised formats get basic token colours. Unknown or very large files can fall back to plain text. Selection and wrapping around tabs and wide characters need further testing.
- Install `rg` for file and content search. It starts when you type and respects ignore rules. Filename search scans up to 200,000 paths and reads up to 32 KiB for a text preview. A complete listing may be reused for up to 30 seconds within the same panel. Press `r` to invalidate it if a change was missed. Content search uses literal smart case, skips files over 4 MiB, and shows up to 500 matching lines. Tree filtering searches visible rows. Regex controls remain planned.
- Opening Explorer refreshes local Git status and reuses a successful fetch for up to 30 seconds per worktree and remote. Press `r` to bypass the cache and fetch immediately. Concurrent requests share the current fetch. This can contact the configured remote and update remote-tracking refs. It does not push or check out changes. Root changes affect browsing only. Branch comparisons, patches, comments and viewed marks remain in [Review](https://github.com/ingolfured/opencode-stargate/blob/main/design/review.md).
- Vim and the platform clipboard tools are optional. Linux uses `wl-copy` and `wl-paste` on Wayland or `xclip` on X11. If direct copy fails, the terminal may accept OSC 52. Verify the pasted result.
- Contributors can run `npm run verify` with the development checkout, Git, ripgrep, Python 3, Vim and OpenCode on `PATH`. See `CONTRIBUTING.md` in the source for individual test commands.

[Design and screens](https://github.com/ingolfured/opencode-stargate/tree/main/design) · [Keyboard design](https://github.com/ingolfured/opencode-stargate/blob/main/design/interaction.md) · [MIT licence](LICENSE)
