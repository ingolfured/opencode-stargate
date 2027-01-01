# Developing Stargate

Pull requests are welcome. Fork the repository, branch from `master` and open a PR against `master`. Aim for one user-facing change per PR, with its tests and documentation. Prefer fewer than 500 lines of production changes when practical. Split independent improvements and maintenance into separate PRs. For a large change, an issue is a good place to agree on scope first. Contributions are covered by the [MIT licence](LICENSE).

Describe the user-visible change, how to reproduce it and the checks you ran. Mention any skipped or failing checks. A screenshot helps with terminal changes. Remove personal paths, tokens and conversation content before sharing.

## Local setup

Work in a Linux checkout with Node 26.4 or newer, npm, Git, ripgrep and tar. The terminal tests also need Python 3, Vim and OpenCode 2.6.7 or 2.7.0 on `PATH`. For the full suite install GIO, ImageMagick, librsvg and Poppler utilities. Python uses only the standard library. See the [CI workflow](.github/workflows/ci.yml) for Ubuntu package names. Use `npm ci --ignore-scripts` to install the pinned development dependencies. Build with `npm run build`. The local plugin loads `dist/tui.js`.

See the [module map](documentation/README.md#module-boundaries) before adding an import. Put tests in the matching module under `test/unit/`, `test/integration/` or `test/e2e/`. Shared fixtures belong in `test/support/`.

## Pick a check

| Command                    | What it checks                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `npm run test:unit`        | Keyboard decoding, sequences, navigation, selections, theme mapping and search scoring                                    |
| `npm run test:integration` | Temporary folders, Solid tree state, ripgrep, clipboard adapters, Git and session routing                                 |
| `npm test`                 | Both suites above                                                                                                         |
| `npm run test:coverage`    | The same tests with enforced shared-module coverage                                                                       |
| `npm run check:package`    | Allowed archive contents, plugin entry, dependency boundaries, size and offline installation                              |
| `npm run check:modules`    | Module dependencies and circular imports                                                                                  |
| `npm run check`            | Formatting, lint with zero warnings, TypeScript, module boundaries, coverage and package validation                       |
| `npm run test:e2e`         | The packed plugin inside real, disposable OpenCode TUIs                                                                   |
| `npm run verify`           | All standard checks, including terminal tests                                                                             |
| `npm run bench:feedback`   | Offline review benchmarks for notes, messages, GitHub patches, reports and Git snapshots with warm-up and median budgets  |
| `npm run perf:review`      | Opt-in [terminal performance review](documentation/performance/README.md) with per-sample output and percentile summaries |
| `npm run test:large`       | An opt-in 100,000-file test with timing and memory diagnostics                                                            |

Run `npm run format` to apply formatting. The approved design is excluded from automated reformatting.

## What the tests prove

Node runs the shared code with Solid's browser condition so signals and effects stay live. The coverage check requires 95% lines, 90% functions and 85% branches in the measured modules. The OpenCode entry point, Solid view and Vim component run in the Bun host. They are excluded from the Node coverage percentage and checked by the terminal suite.

The terminal harness installs the archive offline outside the repository. CI pairs Node 26.4.0 with OpenCode 2.6.7 and current Node 26 with OpenCode 2.7.0. Each job passes its own newly built `STARGATE_ARCHIVE` to the suite. Leave that variable unset for ordinary development. The installation test serves that package from a temporary loopback registry, verifies the global CLI entry in an isolated home, exercises missing tool messages and removes the entry. A test plugin opens a new, local session. Each fixture gets a temporary home, configuration, data directories and sample files. The terminal driver uses a real pseudoterminal, and the test reads the rendered screen with xterm. Assertions wait for visible state. The clipboard is a private test file. The delivery test injects a local receiver that rejects the first attempt and accepts the retry. It checks the session ID and exact message text without contacting a model.

The Review tests also run a scripted model on loopback inside a disposable configuration. The harness waits for the configured model and checks the target session’s provider and model before forwarding a prompt. A real OpenCode tool step and an unfinished final answer exercise the waiting screen across two Git commits. The test releases the last token explicitly, then checks that only the final answer appears. Other cases use a controlled receiver to simulate interruptions and retries. No API key or paid model is needed.

The terminal suite needs permission to start OpenCode's private loopback server. If a test fails, look at the last rendered screen, then reproduce with `npm run test:e2e`. Avoid saving personal files, chat transcripts, access tokens or home-directory paths in fixtures.

The large-folder test creates and removes 100,000 empty files under the system temporary directory. It checks result completeness and order, then reports elapsed times, event loop delay and peak process memory. These figures measure the file and search modules. Terminal render latency requires a separate interactive check.

## Making changes

- Start with a failing test for the behaviour being changed. Use the [interaction guide](documentation/design/interaction.md) and [release checks](documentation/design/engineering.md#release-checks) to identify the intended behaviour.
- Keep public OpenCode calls at the plugin boundary. Use host-supplied colours and runtime modules. Do not import private OpenCode components.
- Keep global shortcuts to the three entry points (Alt+E, Alt+R and Alt+G). Prefer the existing Ctrl+K actions menu for new commands. Update help and the keyboard guide when a binding changes. Preserve native drafts and test cancellation, including repeated Ctrl+C.
- Keep Git fixtures local and independent of the developer's remotes. Use disposable paths for editor tests.
- Run `npm run verify` before review. Include the OpenCode version, terminal and exact reproduction keys for interactive changes.

The lockfile pins compiler, host types and test dependencies. The overrides for the OpenCode utility dependency tree and Solid compiler address audit findings in development packages. Recheck and remove the overrides when upstream versions no longer need them. CI checks the lockfile with npm audit. See [release preparation](RELEASING.md) for the package boundary.
