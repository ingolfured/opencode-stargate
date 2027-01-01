# Interaction guide

[Design home](README.md) · [Review rules](review.md) · [Decisions](decisions.md)

## Follow a symbol

In the Explorer reader (Tab on a source file) or on a Review patch line, use `gd` for a definition or `gr` for references. The reader uses the word under the cursor. Review starts on the first likely identifier. Use ← / → to pick another name on that line, `d` / `r` to switch the lookup, and `j` / `k` to select a result. Enter expands the source for scrolling. Esc closes everything and returns to your original position.

Text results use ripgrep and heuristic labels for definitions, calls and tests. For a language server in trusted local projects, set `STARGATE_LSP_TYPESCRIPT` (or the corresponding upper-case language ID) to an absolute server executable before starting OpenCode. Stargate starts it on demand over stdio, passes `--stdio` to `typescript-language-server`, and falls back to text when unavailable. Other servers that need arguments can use a wrapper. Configured servers run as your user and may read project configuration.

Historical and GitHub lookups use Git text search at the matching local revision. Where unavailable, **Patch only** searches the loaded patch side. No automatic checkout or fetch. These searches are capped at 500 matches.

In the combined preview, Ctrl+click follows an identifier. Use `f` or `R` to follow a result and Ctrl+Left / Ctrl+Right to move back or forward. Right-click or use Ctrl+K for Explorer actions. Review uses Ctrl+K for the whole review and Ctrl+O for the focused item. See the [development walkthrough](../workflows.md) for scope, PR authoring and recovery.

## Focus and exit

The current preview has two workspace views, three regular focus targets and temporary overlays. “Normal” means navigating a tree or reading a file or patch, with no text entry, selection or overlay active. The footer always names the active target.

- `/sge` and `Alt+E` open Explorer. `/sgr` and `Alt+R` open Review. Provide separate palette actions and independently configurable bindings, each with an off switch. Neither view is the default for the other. Selecting another view restores its own saved position.
- In OpenCode's non-empty prompt, leave `Alt+E` to the host's move-to-end action. Never erase a draft. When a terminal intercepts an Alt chord, show the equivalent slash command or palette entry. Explorer is available on Home, in a session and in ordinary Stargate navigation. Leave text overlays, native dialogs and a focused Vim terminal in control.
- Start in the tree. From Home, use the local directory selected in OpenCode, including a folder chosen with `/cd`. Opening, browsing and closing never create a conversation. Preserve Home’s draft and directory. Refresh files and Git in the background.
- `Tab` cycles **tree → reader → prompt → tree**. `Shift+Tab` goes backwards. In Review, `Enter` focuses the selected page or patch. In Explorer it opens Markdown for reading and other text in Vim. With marks, forward Tab from the tree or filename picker goes straight to the prompt. Tabs here mean keyboard focus, independent of OpenCode’s session tabs.
- A dialog captures input until dismissed. Closing it restores the previous focus, cursor, viewport and selection unless its action explicitly navigates. Mouse hover does not move keyboard focus.
- `Esc` removes one layer. From the reader or private prompt it returns to the same tree row. From the tree it exits to Home or the original OpenCode session once marks and staging are clear. `:q` entered from Normal also exits. Neither ends the conversation or cancels a running agent. No global single-letter quit binding is required.
- `Ctrl+C` is consumed by Stargate while it owns input. From Normal it does nothing. No event may also reach OpenCode's quit or interrupt commands. If the terminal intercepts a key before OpenCode receives it, expose an alternative binding.
- In ordinary text input `?` is literal. `Ctrl+G` and a clickable help label are available everywhere. In navigation and selection modes `?`, including terminals reporting `Shift+/`, opens the same help.

| State | Enter | Escape | Ctrl+C |
| --- | --- | --- | --- |
| Tree | Toggle folder, read Markdown or a diff, edit other text in Vim or open externally | Clear marks, cancel staging, then exit | Stay |
| Name entry | Confirm | Cancel | Cancel |
| Reader | Edit local text in Vim | Return to tree | Stay |
| Patch | Return to the tree | Return to the tree | Stay |
| Visual selection | Keep selection | Clear selection | Clear selection |
| Search or picker | Accept result if present | Restore prior context | Cancel search and restore |
| Help | Show binding details | Close help | Close help |
| Command line | Run a recognised command | Cancel command | Cancel command |
| Comment editor | Insert newline | Preserve unfinished draft and return | Same as Escape |
| Prompt | Send non-empty text once, subject to handoff checks | Keep draft and return to tree | Keep draft and go back |
| Review summary | Visit selected note | Return to review | Return to review |
| Embedded or external Vim | Vim controls the terminal | Vim rules | Forward to Vim only |

Stargate keeps keyboard focus in the reader after a successful yank. The prompt starts as one line and expands when focused. Paste is data. Enter on a non-empty message sends to the current session. From Home, it first creates a session in Home’s directory, even if the tree root has changed. Open the conversation only after acceptance. On failure, stay with the intact draft. Keep this draft separate from review comments. See [prompt handoff](engineering.md#prompt-handoff).

## Keys by task

The following defaults implement the [agreed decisions](decisions.md). All entries must have stable action IDs, scope, priority, help text and a keyboard-only fallback. Profiles must detect conflicts within a scope. No command consumes printable text inside an input except an explicitly documented input shortcut.

### Tree

| Key | Action |
| --- | --- |
| `Space` | Mark or unmark and advance. Use `Ctrl+T` in filename search |
| `yy` / `dd` / `pp` | Stage copy, stage move or paste into the highlighted directory or file’s parent |
| `a` / `A` / `cw` | Name a new file, new folder or rename one item |
| `Delete` | Move marked items or current row directly to Wastebasket |
| `u` | Restore the latest deletion batch without overwriting |
| `j` / `k` or arrows | Move one visible row. Folders retain the previous preview with its own path visible |
| `h` / `l` | Collapse or go to parent, expand or enter the first child |
| `gg` / `G` | First or last visible row |
| `Enter` | Toggle a folder, edit text in Vim or keep tree focus for external viewers |
| `b` / `B` | Visit a bookmark or common location / toggle the selected folder or root |
| `H` / `L` | Go back or forward through up to 50 root changes, restoring selection and expanded folders |
| `M` | Inspect marks from all roots. Space removes a path. Deletion is blocked when marks lie outside the current root |
| `cw` on multiple marks | Edit names with ↑↓, Ctrl+U and Backspace. Enter previews the plan. Enter again applies it. Swaps and existing names are refused |
| `Y` / `P` | Export local file URLs / preview up to 500 files from the clipboard. Enter stages a copy and `pp` pastes it |
| `z` | Browse ZIP or tar in memory with Python 3. Enter opens a folder or previews 64 KiB. Esc goes up and Ctrl+C exits. Large and encrypted archives can be unavailable |
| `C` / `Backspace` | Root at a selected directory, or move the browsing root up one level |
| `U` / `:root` | Move up with the previous root expanded, or restore the session directory |
| `r` | Refresh tree, visible file, Git status, diffs, upstream and base. Fetch asynchronously |
| `Alt+E` / `Alt+R` | Go directly to Explorer or Review, also available from the reader |
| `Ctrl+F` or `/` | Filter paths in the active tree. Clear to restore expansions and original selection |

Use `Ctrl+D` and `Ctrl+U` for half a page down and up in the tree, reader, visual selection, search results and help. `PageDown` and `PageUp` move a full page. In search results, `Ctrl+W` clears the query.

Images and PDFs preview in the right pane. Start each new PDF on page one. While the PDF is selected in the tree or file search, use `←` and `→` to turn pages. The same keys work with reader focus. Scrolling over the preview turns pages while scrolling over the list browses files. Keep `h` for the parent folder in the tree and leave vertical navigation, the search query and marks intact.

Show the current page and fetch the total asynchronously. Stop at either end without wrapping. Keep the last successful page visible until the requested page is ready. Cancel stale renders and cache by file version, page and size within the existing limits. Keep the tree and search page positions independent so cancelling search restores the original page. Enter opens the original externally with tree focus.

Show names without file-type badges. Keep folder triangles, selection marks and Git status visible. Markdown renders in one pane while browsing. In the tree or reader `m` toggles source and rendered text. Tab focuses the preview for scrolling. Search hits open raw Markdown at the matching line. Use source view for visual selection and copying. Enter edits the actual file and quitting restores the rendered view.

Highlight immediately. Preview files without an intentional delay except during rapid movement through uncached entries, when the last selection waits 50 ms. Enter and valid cache hits always bypass this pause. Never show an old file under the newly selected path.

The first visit selects the first usable entry with directories first. Display dotfiles via a toggle and exclude `.git` internals by default. Show unreadable paths without blocking siblings. Never automatically traverse symlink directories. Keep the active root visible in a breadcrumb. Root-changing keys apply only to Explorer. The Review tree covers the full worktree. Double-click should have a single predictable outcome, never two expand/collapse operations.

### Reader

| Key | Action |
| --- | --- |
| `h j k l` or arrows | Move by character or logical source line. Counts like `5j` work |
| `0` / `$`, `w` / `b` | Line boundaries and word movement |
| `gg` / `G`, `:42` | Beginning, end or a specific source line |
| `PageUp` / `PageDown`, `Ctrl+U` / `Ctrl+D` | Full or half page |
| `Ctrl+F` or `/` | Search within the displayed file or patch |
| `n` / `N` | Next or previous match while a find query is active |
| `V` / `v` | Select whole lines or characters in a file. In a patch `V` selects lines and lowercase `v` changes layout |
| `y` / `yy` | Copy selection or current line to the system clipboard |
| `:wrap` | Toggle wrapping while keeping the active source line visible |
| `Enter` or `e` | Edit the live local file in Vim at the selected source line. See [Vim integration](engineering.md#vim-integration) |
| `f` | Toggle file and patch for the same path. In Explorer, show why a file has no diff if unchanged |
| `r` | Refresh everything as in the tree, retaining the current line |

Copy original text, preserving indentation and line endings where supported. Exclude gutters, patch headers, comment text, diff prefixes, soft wraps and terminal escapes. On failure preserve selection and offer a visible manual copy option. Never claim clipboard success without a successful backend. If both host mouse copy and plugin copy are active, ensure one gesture copies once.

### Review

Patch navigation, source and layout actions also work when previewing a patch in Explorer. While browsing all files, changing the comparison affects the patch only. To mark viewed or comment on a file, switch to Review. A visible **Review this file** action takes you there with the current path selected if it belongs to that comparison. The ordinary Review shortcut always uses its own saved position.

| Key | Action |
| --- | --- |
| `[` / `]` | Previous or next hunk, with position and total |
| `n` / `p` in a patch | Next or previous changed file. While finding text, `n` / `N` navigate matches. Clear find to restore patch bindings |
| `Alt+Up` / `Alt+Down` | Previous or next changed file while Review has focus, matching native diff behaviour. Outside Review keep the host's tab controls |
| `d` / `:scope` | Choose All, Committed, Uncommitted, Last turn, Since last review or Base |
| `v` in a patch | Toggle split and unified. `:layout auto` restores width-based selection |
| `m` | Toggle viewed. After marking, advance to the next unviewed file. On unmarking, stay |
| `c` | Reply to the visible thread. Without one, comment on a file or a line |
| `C` or `V` then `c` | Start an independent comment on a file, line or selected range |
| `,` / `.` | Switch between open threads in the current file |
| `z` | Resolve the displayed thread after inspecting the result. In the summary, resolve or reopen |
| `t` in summary | Read the full selected discussion. Scroll with `j/k`, return with `Esc` |
| `Ctrl+Enter` in comment editor | Save locally and return. Fallback is the focused Save button |
| `gs` / `B` | Git summary or base picker. The summary also opens by clicking the header |
| `R` or `:review` inside Stargate | Open review summary. Clicking the progress counter does the same, even mid-review |
| `Ctrl+Enter` in summary | Send eligible feedback to the named session. Fallback is `:submit` from the summary or a dedicated Send button |

After a submission, opening Review while the recipient is working shows the waiting screen. Leave with `Esc` or `Alt+R`, switch to Explorer with `Alt+E`, or recheck the prompt with `r`. Review opens automatically if you stay. No diff actions are active on this screen.

**Key precedence.** Vim owns its keystrokes in edit mode. In Stargate the topmost dialog or input takes precedence, followed by Visual mode and then the focused pane. A pending count or sequence cancels on focus change. Dispatch at most one action per keystroke. In a patch outside active text search, the native `d`, `n/p` and `v` meanings win. Stargate is already fullscreen, so `f` is available for file versus patch. The native `/diff` command keeps all its original bindings.

`Ctrl+Enter` in the comment editor cannot submit the review. A held key cannot trigger both actions. When the terminal cannot distinguish Enter from Ctrl+Enter, disable the chord and display the fallback. Enter alone never submits a review from a selected comment.

### Search

| Shortcut | Scope | Result |
| --- | --- | --- |
| `Ctrl+P` | Filenames beneath the displayed root | Ranked fuzzy paths, including files in collapsed folders |
| `Ctrl+F` | Focused tree or reader | Filter paths or jump between text matches |
| `Ctrl+Shift+F` or `:grep` | Content under a clearly labelled root | File, line, column, highlighted excerpt and live preview |

In Review, start repository searches in the changed paths with an explicit **All files** switch. Show the active scope by the query. Opening an unchanged match switches to Explorer and preserves review position. Deleted content is searchable in its displayed patch, never represented as a live file on disk.

Typing filters without taking over navigation keys used for text editing. `Ctrl+N` / `Ctrl+P` and arrows move results inside a picker. `Enter` reveals the file and focuses the exact match. `Esc` cancels and restores the previous state. Empty, still searching, incomplete, permission denied and no matches are different states. Announce the cap when results are truncated.

In `Ctrl+P`, show results on the left and a live preview on the right. Stack them on narrow screens. The mouse wheel over the list changes the highlighted result. Show a short syntax-highlighted excerpt, rendered Markdown, an image or a PDF with page controls. Keep the tree, reader cursor and selection intact while browsing. Moving through results never launches an app. `Enter` opens the file as it would in the tree.

Update the highlight immediately. Wait 45 ms before loading an uncached file in the picker, cancel stale work and clear the previous preview when the highlighted path changes. In both views, show the quick thumbnail first. On graphics terminals, refine it to fit the pane after 180 ms if the resolution gain exceeds 10%. Limit the long edge to 1,600 pixels. Keep at most six quick thumbnails and one refined preview per panel.

```text
Find text    ~/work/app/src    Literal    23 matches so far    Searching
> getUser(
  auth/login.ts       16    const user = await getUser()
  auth/session.ts     41    return getUser(request.id)
  tests/login.ts      87    expect(getUser()).toBeDefined()
Up/Down Preview    Enter Open    Esc Cancel    Ctrl+G Help
```

Default to literal content search, case-insensitive unless the query includes uppercase. Expose case, regex and path filters without requiring flags. Distinguish literal search from executing commands. Start recursive discovery only after a non-empty query, including at home or the filesystem root. Clearing the last character cancels the running job. Never start indexing on launch.

## Help that matches the keyboard

Generate the footer and scrollable help from the live bindings. Each action lists its scope, label, effective key, alternative input, availability and disabled reason. Respect remaps and terminal capabilities. Keep navigation, cancel and exit first. The overlay covers the current pane without changing the underlying selection. Its scrollbar and position indicator remain visible when content overflows.

```text
TREE HELP                                              1/2
Enter   Edit file or toggle folder      Tab   Move to reader
C       Use folder as root              Backspace  Root up
Ctrl+P  Find file                       Alt+R Open Review
r       Refresh and fetch               ?     Close help
Esc     Close help                      :q    Exit from Normal

/ Filter shortcuts   PgDn More   ? or Esc Close   Ctrl+G Help
```

Clicking a footer action has the same effect as its shortcut. Help never triggers a send, fetch or edit just by highlighting an entry. When the terminal cannot distinguish Ctrl+Shift+F, display `:grep` in its place. The footer prioritises the current task. In Visual mode show `y Copy`, `c Comment` where supported, and `Esc Cancel`. In text entry show how to keep the draft and return.

## Diff width and layout

Use the **available reader width** after the tree, divider, gutters and any scrollbar. In Auto, start with a minimum of 48 usable text cells per side as a prototype threshold. Split only when both sides fit. Otherwise render unified. The decision uses the pane width after a resize, even when the overall terminal width is unchanged.

Remember Auto, Split or Unified per project across restarts. Narrowing a forced Split view temporarily shows Unified with a width hint. Restore Split when it fits. Reflow retains file, side, source line, selection, notes and viewed state. An old-side deletion has no current line. Keep the old-side context visible and disable editing that location.

## Sizing and mouse

- At 80 columns or wider start around 30% for the tree, clamped to 22–40 cells. The divider is draggable and has keyboard resize actions. Preserve at least 40 cells for the reader where feasible.
- At 60–79 columns compress status text, shorten paths from the middle, drop aggregate counts before dropping the base name, and keep a slim tree. Use unified patches. Move secondary information to `gs`.
- Below 60 columns propose a stacked tree and reader, both visible, with a short footer. Below a usable minimum show a resize notice with a working exit. Do not silently remove the tree.
- Click a folder to toggle it or a file to preview it. Click inside the reader to focus it. Scroll the pane beneath the pointer without moving focus. Drag to select code, click a comment marker to open it and click a viewed box to toggle it. A resize or mouse drag must never post feedback.
- Measure terminal cells, including tabs, wide characters and combining marks. Preserve the anchor source line through resize and wrap changes. Large horizontal scroll offsets must not detach line numbers from source text.

## Session boundaries and optional editing

The browsing root belongs to Stargate. `C`, `Backspace` and `U` affect tree and search only. To actually relocate an agent use native OpenCode `/cd path` outside Stargate. If the session location changes, cancel pending work and rebind to the new location. Within a repository, Review defaults to the full worktree even if browsing a subfolder. Label the scope. A different repository can be browsed locally but cannot receive a review meant for the original session.

Press `Enter` on a current, editable text file in the tree, filename picker or reader. In the reader `e` works too. The preferred terminal sits inside the reader, leaving the tree visible. A clear editor indicator shows **Vim · :q return**. Vim owns Tab, Escape, Ctrl+C, question mark and command editing while focused. Never send a Vim key to the agent. A tree click cannot replace a live editor with another file and discard an edit. Quit Vim to return to the same tree row and refresh its preview. A second `:q` exits Stargate.

If embedding cannot meet the quality checks, use external Vim in the same terminal. In either case, block editing deleted or historical content, virtual patches, remote paths, binary files and unresolved links. Warn and defer when the agent is writing the file. Changes made independently in real Vim can still race an agent write. Stargate never saves on the editor's behalf. See [prototype checks](engineering.md#vim-integration).

## GitHub access

- **Alt+R** toggles Review. Show the local patch first. A matching open PR adds context without changing the active comparison. **d p** opens the published patch, **d a** returns to local changes and **/sgg** opens the PR picker directly.
- The GitHub tree has a separate Pull Request section above Changes. Open the read-only Markdown description first when present, restore a saved position on return and keep Discussion and Commits selectable independently. Fetch history on demand. Display comment previews below matching lines without modifying the source patch or review anchors. See the [PR tree controls](../github.md#browse-the-pr-tree).
- Show the PR number and title, CI status, discussion count, unresolved thread count when known, approvals and merge conflicts. Use red for failed checks and green for passed checks. Keep CI to a summary. `gs` gives details about the comparison and reports missing data.
- When an explicit request for the published patch finds no unique match, open the [PR picker](../github.md) immediately. Esc returns to OpenCode. Keep fuzzy filtering local and fetch more results only on request. Keep lookup errors distinct so an unavailable connection or missing access never looks like an empty result.
- `Alt+R` or `/sgr` opens local Review, preserving its branch and checkpoint behaviour. Press `d` then `g` to select a remote comparison. Filter by title or author, enter a number, or paste a PR URL for the same repository.
- Press `t` for GitHub discussion. Move with `j/k`, scroll long comments with `Ctrl+D/U`, and press `Enter` to visit an inline location. Press `c` to quote one item privately, including the matching code line when available. In the PR patch, `C` writes a private note and `c` writes a GitHub draft. Both accept a `V` selection. `z` affects only local notes.
- `R` opens private feedback. `P` shows the exact message. Send it to OpenCode explicitly from the summary with `Ctrl+Enter`, `:submit` or a click on Send. A PR on a different branch, commit or fork gets an analysis-only prompt. The agent retains its own permissions.
- `S` opens GitHub review. Choose `c` Comment, `a` Approve or `r` Request changes to [preview a review](../github.md#submit-a-github-review). If a message is required, ask for it first. Only explicit confirmation from the preview posts to GitHub.
- Both routes open the same PR diff in Review. Keep the PR identity and review state separate from local agent feedback. Opening a PR does not check out its branch, send anything to an agent or post to GitHub.
- Check the PR head and base again before showing a comparison and before dispatch. Renew viewed marks for each revision. If a revision changes, preserve pending notes for inspection and block stale sends. Use the local Review completion rules while the agent is working. Remote patches never fall back to local files. An explicit send for a matching checkout takes a local checkpoint. Press `Alt+R` to verify the net changes, or `d` then `f` from the PR. See [Verify PR fixes](review.md#verify-pr-fixes).
- Keep local Review usable without GitHub credentials or connectivity. Cancel stale branch lookups and skip them during local fix verification.

### Re-review after another push

In local or GitHub Review, press `m` to mark a file viewed and `u` to toggle the remaining files. `n` and `p` follow this list. **SINCE VIEWED** compares the selected file to the last version you marked in this comparison, independently of sending agent feedback. **FULL DIFF** means there is no reliable incremental patch. Press `u` again to see the original patch and add line comments. Discussion and review threads remain available, even for hidden files.

This view covers files still in the current comparison. Skips count separately. GitHub uses an on-demand comparison of two commits and falls back to the full PR patch for changed bases, diverging history, missing paths or incomplete comparisons. Local text marks use Git blobs where available. Otherwise the private review store can retain up to 256 KiB per file and 1 MiB of encoded content per review for disk edits. Older marks and oversized files still filter the list. No additional content is sent to an agent.
