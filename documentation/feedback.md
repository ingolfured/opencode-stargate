# Reviewing changes with your agent

## Leave feedback

These keys apply to local Review. In GitHub PRs use **Shift+C** for a private note. Plain **c** in the PR diff starts a [GitHub draft](github.md#submit-a-github-review).

1. In the tree, press `c` to comment on a file. In the patch, use `j/k` or click a line, then press `c`. For a range, press `V`, move, then press `c`. Removed lines use the old numbers. Added and context lines use the new numbers. Select each side and hunk separately.
2. Check the path and excerpt. Enter inserts a newline. **Ctrl+Enter** or **Ctrl+S** saves the comment locally. `Esc` keeps unfinished text as a draft. `Ctrl+G` opens help. A dot marks a file with notes.
3. Press `m` to mark a file viewed and advance to the next unseen file. Press it again on a viewed file to unmark it. Use `s` to skip with a reason. Changed content clears the matching mark on refresh. After a push, GitHub marks carry over when the path, file ID and patch still match. Recheck pending notes against the new revision.
4. **R** or `:review` opens the summary at any time. Marking the last file in local Review opens it too. Enter visits a note. `e` edits it, `x` excludes a pending note as a draft, and `z` resolves or reopens a note. If a location needs rechecking, exclude the old note and add a new one on the current code.
5. **P** previews the exact outgoing message. From the summary only, **Ctrl+Enter** or **:submit** sends pending comments in one request. While Stargate prepares a checkpoint, `Esc` or `Ctrl+C` cancels and keeps your notes. Once the status says Sending, wait for confirmation. Partial reviews are fine. Check the target first. Home creates a new session on explicit send. A chat uses its current idle session. The selected excerpts and comments go to the configured agent and potentially its model provider. This private handoff keeps your agent notes off GitHub.

## Verify a fix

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

Follow-ups get their own numbers and refer to the earlier comment. Only pending comments go into the next request. Use the summary for comments on unchanged files. After an interrupted or failed prompt, check the warning and any partial edits. No comment is automatically resolved. If a completion record is missing, check the original chat first. Press `Ctrl+S` on that screen only if you know the prompt stopped. A queued or active prompt cannot be cleared this way.

Review data lives under `$XDG_STATE_HOME/opencode-stargate/reviews` (normally `~/.local/state/opencode-stargate/reviews`), separate for each worktree and branch. It includes local notes, excerpts, agent replies, the latest test report, the target session and message IDs, marks and a private Git tree for the last accepted review. Uncommitted content is limited to 16 MiB and 512 changed paths. Sensitive filenames, binary changes, links and submodules can prevent an exact snapshot. Stargate warns before offering to send without one. Filename checks cannot identify every secret. Inspect feedback before sending.
