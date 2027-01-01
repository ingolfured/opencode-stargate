# Engineering and verification plan

[Design home](README.md) · [Interaction](interaction.md) · [Review rules](review.md) · [Decisions](decisions.md)

This is an implementation plan, not a report of plugin tests. Baseline inspection used OpenCode 2.6.7. Recheck public types and release notes before the first build and on each supported version upgrade.

## Host boundaries

Use TypeScript, Solid and OpenTUI through the supported `@opencode/plugin/tui` entry point. In a session, register a uniquely named fullscreen `session.panel` contribution. The host supplies the panel session ID, dimensions, focus and close lifecycle. From Home, mount the same Explorer in a fullscreen plugin route with the selected local directory. Scope shortcuts to the focused view and dispose them when it closes. Leave session tabs, the regular sidebar, `/diff` and all other plugins untouched.

| Observed in the baseline | Proposed use | Proof needed |
| --- | --- | --- |
| [Panel and keyboard API](https://opencode.ai/docs/build/plugins/cli) and [public context types](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/plugin/src/tui/context.ts) | Own a fullscreen surface, focus and storage | Verify Ctrl+C and Ctrl+D never escape while Stargate owns input, including nested dialogs |
| [Session frame](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/component/session-frame.tsx) hides the normal session in fullscreen | Keep the reader and tree in one panel | Test transition back to native input without losing a draft or changing the session |
| [Native viewer](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/feature-plugins/system/diff-viewer.tsx) uses VCS base, branch and diff calls | Reuse the client and scope semantics | Compare output to Git fixtures for committed, dirty, renamed and new files |
| [Git adapter](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/plugin/vcs/git.ts) limits returned patches | Prefer light summaries and on-demand detail | Distinguish capped data, true emptiness, binaries and mode changes |
| [Patch renderer](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/component/patch-diff.tsx) chunks large patches | Use public OpenTUI renderers with source-line mappings | Test exact cursor, copy and comment behaviour in wrapped and deleted lines |
| [Session prompt](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/component/prompt/index.tsx) and [move service](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/session/move.ts) support changing location | Re-resolve location after session changes | Two tabs, one moved session, no cross-session prompts or leaked state |
| [Embedded terminal](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/component/terminal-pane.tsx) uses OpenTUI terminal rendering with internal host code | Prototype a real Vim process attached to a terminal in the reader | Prove input isolation, resizing, cleanup and supported process access without private host imports |
| [External editor](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/tui/src/editor.ts) suspends and resumes the renderer | Use this pattern if the embedded editor is unsuitable | Verify real file, terminal input, initial line, failure and restoration |

These are references to observable behaviour. Do not import private OpenCode components or edit installed package bundles. Isolate host calls behind a small adapter. Build the interface independently. Record any third-party dependency licences when implementation begins.

### Compatibility checks

The 2.6.7 host already uses Alt+E for move-to-end in a prompt. Verify we can tell when the prompt is empty using supported APIs. If the plugin cannot reliably distinguish empty from non-empty, prefer the host action and surface the palette, /sge and a remap. Flag this as an incomplete default shortcut until resolved. Leave OpenCode's own dialogs, session shortcuts and other plugins in control outside the intended contexts.

**Distribution checklist.** Include MIT licence text and the correct copyright holder before distributing. Verify package name availability, host version range, peer dependencies and any required notices. Keep private review material, environment-specific settings, logs and test fixtures outside release artefacts.

## Prototype order

1. Register the Explorer command in an active session, open fullscreen, render two minimal panes and return to the same draft. Exercise terminal key routing before adding more commands.
2. Render one real source file and one patch in light and dark themes. Verify the language grammar, colours, cursor, line numbers, clipboard and a removed-line anchor. If a grammar fails, show **Plain text · grammar unavailable**. Plain text must not silently pass the highlighting test.
3. Verify the prompt handoff, including a second tab pointing at the same directory. If targeting or input safety is uncertain, keep feedback local. Do not treat a manual paste workaround as completion.
4. Add virtualised tree and search. Measure cold and warm performance, cancellation and smooth scrolling. Verify navigation restoration after a complete restart.
5. Test the editor options below. Complete the Explorer walkthroughs before adding branch review.
6. Build Review in dependency order. First comparison and progress, then durable comments, then explicit agent submission, then checkpoint re-review. These are steps inside Milestone 2.

## Vim integration

The native highlighted reader is the default for every preview, selection and review. No Vim process starts on browse. `Enter` in the tree, filename picker or reader and `e` in the reader launch Vim only for a verified, current local text file. The first prototype uses **option E**. The fallback is **option A**.

| Gate | E · Embedded terminal | A · Same-terminal fallback |
| --- | --- | --- |
| Start | Attach Vim to a pseudoterminal in the reader, preserving the tree and status bar. Focus the terminal so OpenTUI draws the cursor and use the host palette for the embedded Vim process | Suspend rendering, launch Vim with inherited terminal input and wait for exit |
| Input | Give the terminal exclusive keyboard and mouse ownership while editing. No Tab, `?`, Ctrl+C or paste leaks | Vim owns the terminal. Never assume a Vim mapping also applies in Stargate |
| Exit | Quit Vim, dispose of the pseudoterminal and its input handlers, then focus the same tree row and refresh the preview | Resume rendering in a cleanup path on success, cancellation and error |
| Failure | Use A if supported public interfaces cannot provide reliable input, resize, process cleanup or acceptable responsiveness | If no local editor or safe terminal exists, explain why and leave the reader available |

The terminal renderer alone cannot launch the child process. Prove the complete path before committing to E. Check native Windows Terminal and Linux or WSL separately where available. Evidence on Linux alone does not establish Windows compatibility. Do not silently start a second editor when the first could still own an unsaved buffer. Prompt before leaving a live editor if the host allows interception.

Pass the path as a separate argument after the editor's option terminator. Start at the corresponding on-disk line. On return, reload changed content, map the reader back to a valid location, revalidate notes and invalidate affected viewed marks. Track content identities, not only file timestamps. The editor and agent may race. A fingerprint detects differences but cannot stop Vim overwriting another writer. Never automatically force a save.

## Prompt handoff

The required experience is a slim bottom input that expands on focus, accepts paste and plain text, and returns to the normal conversation on successful submission. A fullscreen panel cannot simply rely on the native composer remaining visible. Try supported integration points in this order.

1. If the host exposes an embeddable session-targeted composer by implementation time, use it. Test native history, existing text and attachments.
2. Otherwise prototype a small plain-text field using a supported client operation targeting an explicit session ID. Label any limits. Do not interpret pasted slash commands, shell prefixes, mentions or multi-line code as executable actions. Keep the user's native draft and attachments untouched. Preserve the session's agent, model, permissions and normal message routing. Check successful acceptance before closing.
3. If safe targeting cannot be guaranteed, block sending, preserve the text and explain the limitation. Allow explicit copying and return to OpenCode as recovery. Do not rely on directory-scoped append events alone. Two conversations can share a directory.

From Home, create a session only when sending a non-empty message. Use the selected model and Home directory. Recheck the active view and destination before delivery. A rejected send keeps the draft and a manual retry in that view reuses the same session after checking its location. Do not automatically retry or navigate away from a different view.

Submission of a review still needs the single-action, session-safe path in Milestone 2. An ordinary clipboard handoff does not satisfy that requirement. If the API cannot support a requirement, document the missing capability and consider an upstream change before adding a fragile workaround.

## Data flow and isolation

- **Location.** Read the active panel's session and location. Resolve repository top level, canonical worktree, environment and branch for that session. A local path is valid only when the session is known to refer to that local host. No fallback to the plugin process's working directory for a remote session.
- **UI state.** Keep view, focus, mode, tree root, selection, cursor, scroll, query, panel width and transient overlays separate. Persist root, expanded folders, selected path, cursor, scroll, tree width and layout preference by project, worktree and view. Restore automatically on restart. Persist comments, viewed marks and checkpoints separately by repository, worktree and branch. Keep the ordinary prompt draft private to its session. Do not replay queries, keystrokes, active overlays or submissions on restore.
- **Requests.** Attach session, worktree, root, request generation and relevant path or comparison to each operation. Revalidate on completion. Changing context cancels older work and prevents delayed results repainting another file.
- **Refresh.** On entry, refresh local state and start a background fetch unless the same worktree and remote fetched successfully within 30 seconds. Lowercase `r` bypasses that cache. Share an in-flight fetch when requests overlap. Refresh the filesystem, Git counters, comparisons and changed file previews after the appropriate results arrive. File and session events trigger local invalidation only. Coalesce event bursts after agent activity and editor return. Watch expanded folders and open files where practical. Avoid one watcher per repository file. Update by path identity, keep the selected source line stable where possible and show a stale marker for frozen content.
- **Host cleanup.** On close, cancel child tasks and timers, remove watchers, release focus and restore terminal settings. Retain only saved navigation and review state. A pending submission must remain recoverable after the panel unmounts.
- **Storage.** Keep preferences in plugin storage. Keep review material in private local application data outside the repository. Version the schema, write atomically, separate worktrees and detect concurrent writes. A second window must never overwrite newer drafts. If a write fails, preserve the in-memory edit, show the error and provide a copy-out path before exit.
- **Retention.** Propose one accepted comparison checkpoint, one in-flight attempt and unresolved discussions per review. Offer clear review data and visible storage usage. Do not silently evict pending comments. Prefer object IDs over duplicate code. Avoid source in logs or telemetry. See [exact re-review](review.md#exact-re-review) for partial coverage and exclusions.

## Responsive browsing

The first usable tree must not wait for a recursive file list, comparison or fetch. Render visible paths while local Git and remote work proceed independently. Start search discovery only for a non-empty query, even at the home directory. No background search index in these milestones unless benchmarks justify it.

| Work | Approach | When it gets expensive |
| --- | --- | --- |
| Tree | List one directory asynchronously. Virtualise visible rows. Batch sorting and updates | Page a huge single directory. Keep input live. Avoid repeated walks for aggregate badges |
| Preview | Start immediately for a single selection, a valid cache hit or Enter. Wait 50 ms only during rapid uncached movement. Use a bounded recent-file cache keyed by file version | Cancel obsolete reads. For long files start with a window and explicitly offer more. Avoid tokenising an enormous single line |
| Name search | Stream `rg --files` or equivalent into a bounded fuzzy matcher off the input path | Incremental top results, cancellable scan, bounded per-root cache. Never block on completion |
| Content search | Use ripgrep structured output for supported local sessions. Respect ignore rules, no symlink following, literal first | Debounce typing, cancel superseded processes, batch UI updates, cap at 500 displayed hits and offer refinement |
| Git | Cache branch metadata, request path summaries, then load patches for the active file | Never run a process per tree row. Batch counts. Missed or truncated data gets a visible status |
| Review | Compute line maps and content identity on demand. Recheck viewed paths incrementally | Avoid hashing the whole repository on each keypress. Block completion if coverage is uncertain |

Dispatch the first non-empty query immediately. For subsequent typing cancel obsolete work and batch results. Measure a 1 MiB initial preview ceiling. Display partial coverage and preserve complete logical line boundaries. These settings are tuning candidates. Never call preview text a complete file when it has been clipped. Search must have a separate cap from rendering.

For local tools, use argument arrays, explicit working directories, literal path handling, NUL-safe path formats and bounded output. Keep Git commands read-only except the agreed background fetch. Never fetch arbitrary repositories discovered by browsing. Only contact configured remotes of the active session worktree. Avoid interactive prompts, external diff programs and repository-defined text conversion during previews. Render control characters safely. If ripgrep or Git is missing, explain the affected feature and retain ordinary browsing. A remote client must provide equivalent supported operations before enabling any feature that needs them.

## Performance acceptance

These are proposed targets for a specified reference machine, not timings already achieved. Record CPU, storage, OS, terminal, dimensions, OpenCode version, repository shape, cache conditions and p50/p95 over at least 30 runs. Compare warm against cold explicitly. Do not describe any search tool as fastest without a reproducible comparison.

| Operation | Target p95 | Measurement boundary |
| --- | ---: | --- |
| Warm open | 50 ms | Command to first interactive cached tree |
| Cold open | 150 ms | Command to first usable root rows on local storage, independent of Git and network |
| Move highlight | 16 ms | Key receipt to row repaint while search or fetch runs |
| Preview ordinary file | 120 ms | Last navigation key to visible highlighted code for a 32 KiB source file |
| Warm fuzzy query | 50 ms | Accepted query to first ranked page across 100,000 cached paths |
| Cancel or exit | 50 ms | Key receipt to restored interactive focus, even if cleanup continues |

Also report cold search time to first result and completion, memory peak, process count, render stalls and stale results. Measure with indexing disabled. Consider a background index only if query-time discovery proves inadequate. Test both a deep tree and a 100,000-entry single folder. Do not hide slow tail cases by timing a small repository alone.

## Release checks

Each row describes a future test. No implementation is certified by this document.

| ID | Setup and action | Required outcome |
| --- | --- | --- |
| E01 | Open with a draft, sidebar and two session tabs. Browse, exit and reopen | Fullscreen first frame, tree focus, original draft and session restored |
| E02 | Press Ctrl+C repeatedly in tree, reader, Visual, search, prompt and comment editor | No host exit, silent send or agent interruption. Esc backs out one level |
| E03 | Test `?`, `Shift+/`, Ctrl+G and help scrolling with remaps, narrow terminal and keyboard-only navigation | Correct actions, top shortcuts, actual fallback keys and a visible close path |
| E04 | Read TS, Python, JSON, Markdown, unknown text, tabs, emoji, CRLF, wide glyphs and no final newline | Correct highlighting or explicit fallback. Yanks preserve source without UI characters |
| E05 | Open home, expand folders, narrow root, search, cancel and switch tabs during results | No launch scan, path escape or late result. Independent session locations |
| E06 | Simulate 100,000 files, rapid navigation, a slow fetch, long lines, symlink loops and denied folders | Input remains usable, progress and errors distinct, budgets reported |
| E07 | Use clicks, drag selection, scroll, resize and clipboard failure | No double action, stuck focus, wrong source line or silent clipboard failure |
| E08 | Launch real Vim on a selected line. Try Ctrl+C, typing, paste, resize, save, quit, process failure and a concurrent edit | Embedded terminal tested first, same-terminal fallback verified. No leaked input, stranded editor or stale viewed mark |
| E09 | Paste multi-line text containing commands. Change session or reject delivery | No unintended execution or cross-session send. Recoverable draft |
| E10 | Invoke `Alt+E`, `Alt+R`, `/sge`, `/sgr`, palette and rebound actions with empty and non-empty host input | Correct independent views. Native Alt+E survives in a non-empty prompt. Neither command hijacks another plugin's dialog |
| E11 | Set different roots, cursor positions and scroll offsets, restart, then open each view in a new session | Independent positions restored with tree focus. Missing paths recover. No cross-session chat draft |
| E12 | Move one row, hold a navigation key, return to cached content and press Enter during a pending preview | Immediate ordinary previews. 50 ms debounce only for rapid uncached movement. No stale paint |
| R01 | Seven-file feature, clean after five commits, remote master moved independently | Seven PR files, no unrelated master-only deletion, empty Uncommitted scope |
| R02 | Stage then undo on disk, add untracked folder, rename, delete and change mode | Net content correct. Index differences visible. No double count |
| R03 | Leave four notes on three files, mark seven viewed, hold submit, then make three commits | One submission. Four unchanged files stay viewed. Three affected ones need review |
| R04 | Review dirty bytes, then commit identical bytes. Amend or squash without content change | No phantom delta, viewed marks retained |
| R05 | Rebase onto new master, prune an old object, completely revert an added file | Distinguish real changes, missing evidence and removed paths. Never claim false completion |
| R06 | Select deleted lines, mixed sides, duplicate snippets or a rename. Edit under the cursor | Exact original side and excerpt retained. Ambiguity requires reviewer action |
| R07 | Disconnect after possible acceptance, reopen, switch worktrees or make two windows submit | No blind resend, wrong session or lost notes. Unknown delivery stays visible |
| R08 | Missing upstream, shallow checkout, binary, conflict, cap, offline or no Git | Accurate explanation, retry or scope choice, Explorer usable |
| R09 | Try to submit with zero notes, stale drafts, restricted files or a busy agent | Clear reason, no automatic send and no unapproved material in the payload |
| R10 | Resize the reader through the split threshold, manually override, reopen, then return to Auto | Layout preference persists. File, side, selected range and notes survive reflow. Colours, signs and word highlights remain legible |
| R11 | Open both views repeatedly, type lowercase `r` while fetching, then test offline | Local status stays fresh. Reuse a successful fetch for 30 seconds, join in-flight work, retry failed fetches and let r bypass the cache. Preserve input and position |
| R12 | Mark five of twenty files, send three notes, then change four of the five in several commits | Reopen to four in Since last review. All shows nineteen unviewed. Reminders of incomplete review remain visible |
| R13 | Use `d` in a patch. Check all five choices, Base, key conflicts, absent turn data and a zero delta | Correct endpoints, unambiguous controls, native `/diff` intact, no fabricated changes |
| R14 | Restart OpenCode in a new session on the branch, then compare a different branch and a different checkout | Original notes, marks and checkpoint restore automatically only for the matching review. Submission names the current session |

### Design-time Git check

A disposable local repository was used to check the comparison assumptions independently of a plugin. Five commits produced seven changed paths despite a clean status. Three follow-up commits changed three paths. Committing two already-reviewed dirty files made a HEAD-only comparison report two paths although the on-disk bytes were identical. Removing one previously added file took it out of the full PR while retaining it in the delta from the reviewed tree. This is why the specification requires a content checkpoint. Renderer, host interaction and performance remain untested.

## References

- [OpenCode keybindings and native diff controls](https://opencode.ai/docs/cli/keybinds/#diff-viewer) and [CLI configuration](https://opencode.ai/docs/cli/config/)
- [Git diff semantics](https://git-scm.com/docs/git-diff) and [merge bases](https://git-scm.com/docs/git-merge-base)
- [ripgrep guide](https://github.com/BurntSushi/ripgrep/blob/master/GUIDE.md) and [NERDTree root commands](https://github.com/preservim/nerdtree/blob/master/doc/NERDTree.txt)
- Related work includes [opencode-explorer](https://github.com/rhiacodr/opencode-explorer), [Cockpit review notes](https://github.com/Codestz/opencode-cockpit/blob/HEAD/site/src/content/docs/review/notes.md) and the [OpenCode request for inline review](https://github.com/anomalyco/opencode/issues/50561).
