# OpenCode Stargate

**Explore your codebase, review your agent's changes and leave feedback without leaving OpenCode.**

**Preview · Linux · OpenCode 2.6.7**

Stargate opens a fullscreen file tree and a syntax-highlighted reader in your current conversation. Find a file, copy a few lines, then ask the agent about them. Press `e` when you want real Vim.

This preview covers **Milestone 1 · Explorer**. The review and feedback features in the [design](https://github.com/ingolfured/opencode-stargate/tree/main/design) are planned for Milestone 2. OpenCode's own `/diff` remains available.

## Try it

Start a new OpenCode TUI, open an existing local session and press **Alt+E** from an empty prompt. You can also type **/sge** or select **Toggle Stargate Explorer** in the command palette. Press **Alt+E** again or enter **/sge** inside Explorer to close it. **Ctrl+F** can still search for the literal text `sge`. Vim keeps its keyboard bindings while editing. A non-empty native prompt keeps OpenCode's own Alt+E behaviour. On the home screen, open a session first.

Try this short walkthrough.

1. Press `Ctrl+P`, type part of a filename and press `Enter`. The tree expands to the result and the reader takes focus.
2. Search within the file with `/`. Accept a match and use `n` or `N` to cycle.
3. Press `V`, move with `j` and `k`, then press `y` to copy the original lines.
4. Press `Tab` once from the reader to focus the prompt. Paste with `Ctrl+V` or your terminal's paste shortcut. Type a question and press `Enter` to send to the current session. Stargate closes after acceptance. To keep the draft for later, press `Esc`.
5. Reopen Explorer to resume browsing. Focus starts in the tree.

### Keyboard guide

| Where          | Keys                                        | What happens                                                                                                   |
| -------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Navigation     | `?` or `F1`                                 | Scrollable help for the current mode. In text inputs use F1.                                                   |
| All panes      | `Tab`, `Shift+Tab`                          | Tree → reader → prompt, or backwards                                                                           |
| Navigation     | `Esc`, `:q` then Enter                      | Back one layer, or leave Explorer                                                                              |
| Navigation     | `Ctrl+C`                                    | Cancel the current layer. Stay in Explorer from Normal.                                                        |
| Tree           | `j k` / arrows, `h l`, `Enter`              | Preview, collapse or expand, open a file                                                                       |
| Tree           | `C`, `u`, `U`, `:root`                      | Browse a folder, go up, go up keeping it open, reset to the session directory                                  |
| Tree           | `.`, `[`, `]`                               | Toggle dotfiles, narrow or widen the tree                                                                      |
| Tree or reader | `Ctrl+P`, `Ctrl+F`, `Ctrl+Shift+F`          | Fuzzy paths, local find, search file contents. Use `:grep` then Enter if the terminal merges the two F chords. |
| Tree or reader | `r`                                         | Refresh and asynchronously fetch the configured Git remote                                                     |
| Reader         | `gg`, `G`, `:42`, `5j`, `w b`, `0 $`        | Jump to the start, end, line, relative line, word or line boundary                                             |
| Reader         | `PgUp`, `PgDn`, `Ctrl+U`, `Ctrl+D`, `:wrap` | Move a page, move half a page, toggle soft wrap                                                                |
| Reader         | `V`, `v`, `y`, `yy`                         | Select lines, select characters, copy selection, copy current line                                             |
| Reader         | `e`                                         | Edit the file in real Vim at the current line. Vim owns its keys. Use `:q` or `:wq` to return.                 |

Click a folder or file in the tree, click the reader to focus it, and scroll the pane under the mouse. Drag the divider to resize. The prompt accepts plain text only. Pasted slash commands and shell prefixes are message text. If delivery is uncertain, check the chat before retrying. Drafts stay in memory per session. Navigation is stored by session directory in OpenCode's plugin storage.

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

- Tested on Linux. Use a local OpenCode session. Windows and WSL still need separate testing. The design's release checks remain open.
- The reader caps previews at 1 MiB or 50,000 lines and stops at very long lines. It skips binary files and links. A missing grammar falls back to plain text. Selection and wrapping around tabs and wide characters need further testing.
- Install `rg` for file and content search. It starts when you type and respects ignore rules. Filename search scans up to 200,000 paths. A complete listing may be reused for up to 30 seconds within the same panel. Press `r` to invalidate it if a change was missed. Content search uses literal smart case, skips files over 4 MiB, and shows up to 500 matching lines. Tree filtering searches visible rows. Regex controls and live file previews inside search pickers remain planned.
- Opening Explorer refreshes local Git status and reuses a successful fetch for up to 30 seconds per worktree and remote. Press `r` to bypass the cache and fetch immediately. Concurrent requests share the current fetch. This can contact the configured remote and update remote-tracking refs. It does not push or check out changes. Root changes affect browsing only. Branch comparisons, patches, comments and viewed marks remain in [Review](https://github.com/ingolfured/opencode-stargate/blob/main/design/review.md).
- Vim and the platform clipboard tools are optional. Linux uses `wl-copy` and `wl-paste` on Wayland or `xclip` on X11. If direct copy fails, the terminal may accept OSC 52. Verify the pasted result.
- Contributors can run `npm run verify` with the development checkout, Git, ripgrep, Python 3, Vim and OpenCode on `PATH`. See `CONTRIBUTING.md` in the source for individual test commands.

[Design and screens](https://github.com/ingolfured/opencode-stargate/tree/main/design) · [Keyboard design](https://github.com/ingolfured/opencode-stargate/blob/main/design/interaction.md) · [MIT licence](LICENSE)
