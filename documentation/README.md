# Stargate documentation

- [Quick start and keyboard guide](../README.md) covers Explorer, Review and installation.
- [Development walkthrough](workflows.md) covers file actions, source navigation, PR checks and authoring.
- [Installation and troubleshooting](installation.md) covers packages, local builds and optional tools.
- [Reviewing changes with your agent](feedback.md) covers private comments, delivery, storage and follow-up.
- [GitHub review](github.md) follows a pull request from a comment through local verification.
- [User stories and priorities](design/user-stories.md) describes the tasks we want to finish in OpenCode and how to test them.
- [Design](design/README.md) records the [interaction model](design/interaction.md), [review flow](design/review.md), [decisions](design/decisions.md) and [engineering targets](design/engineering.md).
- [Performance baseline and reproduction](performance/README.md) and [28–29 December 2026 results](performance/2026-12-28-to-2026-12-29.md) cover the initial Explorer benchmarks.
- [Contributing](../CONTRIBUTING.md) and [release preparation](../RELEASING.md) describe the checks to run for a change or preview.

## Module boundaries

[`src/tui.tsx`](../src/tui.tsx) registers the OpenCode commands, validates the local workspace and chooses the visible feature. The two views switch through a callback supplied by this entry point.

| Module                        | Owns                                                                            | May import from     |
| ----------------------------- | ------------------------------------------------------------------------------- | ------------------- |
| [`common`](../src/common)     | Host services, file reading, keyboard input, search, help and syntax colours    | Its own files only  |
| [`git`](../src/git)           | Git process, fetch, status, comparison types, patches and OpenCode diff adapter | common              |
| [`github`](../src/github)     | GitHub queries, checks, discussion and mapping remote patches to comparisons    | common, git         |
| [`explorer`](../src/explorer) | File tree, preview, Vim and file operations                                     | common, git         |
| [`review`](../src/review)     | Review UI, notes, checkpoints, delivery and agent results                       | common, git, github |

`npm run check:modules` checks relative imports, including type imports, re-exports and literal dynamic imports, against [these rules](../scripts/modules.mjs). It also rejects circular imports within each module. Both local verification and GitHub Actions run it through `npm run check`.

Keep feature state inside its module. When a second feature needs a shared capability, move the smallest useful interface into an existing lower-level module. Update the table, rules and [boundary tests](../test/unit/tooling/modules.test.js) together if a dependency changes.
