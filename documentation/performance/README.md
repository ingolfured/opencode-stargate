# Stargate Explorer performance review

**28 December 2026 · Milestone 1 · local build 2528dab · OpenCode 2.6.7**

See the [28–29 December follow-up](2026-12-28-to-2026-12-29.md) for the optimisations and final results. This report describes the original baseline. Source links point to the current modules.

Opening a project and moving through a loaded file already feel close to normal terminal input. The biggest interruption is waiting for the file picker to respond to new input. A second problem appears when a large preview is still colouring as you switch files.

## How the preview compares with the design

All times are milliseconds. Each row has 30 samples. **p95** is the second slowest of 30 runs, so a single exceptional run cannot decide the result. The [engineering targets](../design/engineering.md#performance-acceptance) use the time from input to visible output.

| Operation                                        |   p50 |   p95 | Goal | Result |
| ------------------------------------------------ | ----: | ----: | ---: | ------ |
| First usable tree, fresh session, 35 entries     |  43.2 |  58.7 |  150 | Pass   |
| Reopen, previously selected file visible in tree |  47.4 |  56.7 |   50 | Miss   |
| Reopen, 100k nested files, ten top-level folders |  37.3 |  42.6 |   50 | Pass   |
| Reopen, 100k files in one folder, first batch    |  57.5 |  76.2 |   50 | Miss   |
| Move during six-second fetch delay               |  15.8 |  18.8 |   16 | Miss   |
| Move during Git refresh, 100k tracked files      |  19.2 |  29.3 |   16 | Miss   |
| First 32 KiB TypeScript preview with colour      | 122.8 | 137.5 |  120 | Miss   |
| Next uncached 32 KiB preview after a pause       |  58.5 |  67.8 |  120 | Pass   |
| Return to previous preview within the panel      |  43.3 |  51.1 |  120 | Pass   |
| Switch to 32 KiB while 512 KiB still colouring   | 134.0 | 164.7 |  120 | Miss   |
| Warm fuzzy page, nested                          | 203.9 | 213.8 |   50 | Miss   |
| Warm fuzzy page, flat                            | 170.1 | 189.4 |   50 | Miss   |
| Cancel fuzzy query after 25 ms, nested           | 169.3 | 184.7 |   50 | Miss   |
| Cancel fuzzy query after 70 ms, flat             |  82.5 |  98.1 |   50 | Miss   |
| Escape back to chat after preview                |  48.8 |  61.6 |   50 | Miss   |

A “warm” operation reuses a running host and recently read files. This release remembers navigation across opens, rebuilds the tree and enumerates paths again for every fuzzy query. The cached tree and path list described in the design do not yet exist. These rows measure the experience available today. The ordinary file was restored with colour in 94.4 ms at p95 after reopening.

## 1. Make search interruptible

In both layouts `item` matched 100,000 paths. The picker shows nine rows and keeps up to 500 results. **2 of 60** warm first pages appeared before the final count. Opening the picker itself cost 19.25 ms or less at p95. Both initial trees launched zero `rg` processes.

| Action                                                | Flat p50 / p95 | Nested p50 / p95 |
| ----------------------------------------------------- | -------------: | ---------------: |
| First query, first page → final count (one trial)     | 188.13 → 188.7 |  206.44 → 206.88 |
| Subsequent broad query, first page                    |  170.1 / 189.4 |    203.9 / 213.8 |
| Subsequent broad query, final count                   |  170.4 / 189.6 |    204.1 / 214.1 |
| One path, `item99999`, final count                    |  110.9 / 126.1 |    125.4 / 136.5 |
| Ctrl+C after 25 ms of broad fuzzy search              |     6.7 / 14.9 |    169.3 / 184.7 |
| Ctrl+C after 70 ms of broad fuzzy search              |    82.5 / 98.1 |    125.3 / 139.7 |
| Text search, 500-hit limit                            |    41.8 / 49.8 |      16.7 / 34.2 |
| Text search, single result and scan complete          |  161.0 / 179.9 |    123.9 / 133.8 |
| Cancel a no-match text scan after 25 ms               |      6.9 / 7.9 |        7.6 / 9.2 |
| Type nine characters 50 ms apart, final key to result |   87.3 / 127.7 |    122.3 / 138.7 |

Typing a filename launched a median of seven scans in the flat layout and five in the nested one. The worst cancellation took 247 ms after a 25 ms delay and 233 ms after a 70 ms delay. The final path remained correct in 60/60 typing trials after 90 ms. No picker reappeared in the 60 ms observation window after 120 early cancellations. These checks cannot exclude a transient wrong frame.

**Where the time goes.** [Search](../../src/common/search.ts) joins each result to the root, computes its relative path for scoring and validates paths again for matches. The first timed publication waits 45 ms after a data batch. If that timer is the first update, it leaves just 5 ms of the 50 ms budget for discovery, matching and rendering. Each input change also starts a new process.

In an independent Node control, draining `rg --files` alone took **51 / 60 ms** flat and **33 / 39 ms** nested (p50 / p95). The full JS pipeline needed **330 / 360 ms** and **441 / 460 ms**. Its event loop stalled for up to 124 ms and 63 ms respectively. A separate six-query CPU profile attributed **1,812 of 2,275** self samples under the search module to `node:path`, chiefly normalisation, relative path calculation and resolution. These controls identify expensive work in Node. OpenCode runs the plugin in Bun and the terminal measurements above are the user-facing numbers.

**First change to test.** Score relative paths directly, keep the containment and symlink checks before exposing or opening a path, and publish a provisional page as soon as enough hits exist. Bound ranking work per event-loop turn or use a worker. Cancel by query generation so queued output cannot overwrite a newer query. Reuse a bounded path list only after the first non-empty query, keyed by root and visibility rules. Invalidate on filesystem changes and `r`. Keep text search streaming through ripgrep. Retest both cancel offsets before considering any indexing at startup.

## 2. Protect the active preview

The first 32 KiB preview missed 120 ms in **17/30** fresh sessions. Repeated movement across distinct 32 KiB files gave a row highlight in 18.7 ms and colour in 104.0 ms at p95. A jump immediately followed by Enter reached the right highlighted file in 30/30 trials, p95 50.6 ms. The [50 ms delay](../../src/explorer/workspace.tsx) applies to rapid uncached selections. Enter bypasses it.

The larger issue is obsolete highlighting. Switching away before a 512 KiB file finished colouring left the next file's text visible in 19.7 ms at p95. Its colour took 164.7 ms at p95, 297.4 ms worst case. **28/30** exceeded 120 ms. All 30 retained the correct file after a further 100 ms. The [keyed reader](../../src/explorer/workspace.tsx) gives the renderer the full display text. Aborting the filesystem read does not establish that parsing of already supplied code stopped.

| TypeScript size | First text | First colour |  Lines |
| --------------- | ---------: | -----------: | -----: |
| 32 KiB          |       32.2 |        141.0 |    806 |
| 128 KiB         |       31.5 |        124.1 |  3,031 |
| 256 KiB         |       28.2 |        153.1 |  6,010 |
| 512 KiB         |       33.6 |        240.6 | 11,883 |
| 1 MiB           |       46.9 |        416.3 | 22,785 |

One ascending trial per size, including parser startup on the first file. An oversized line and a binary file both showed their guard messages within 17 ms in single trials.

**Next experiment.** Keep immediate text and syntax colour. Instrument the renderer's pending work, prioritise the current selection and test delaying full parsing only for large files while the selection is moving. Preserve multi-line syntax, line numbering and exact yanks. The reader itself is fast once loaded.

| Interaction                       | 32 KiB p95 | 1 MiB p95 |
| --------------------------------- | ---------: | --------: |
| `G` with last lines visible       |       17.4 |      21.3 |
| `gg` with first line visible      |       17.2 |      18.7 |
| Find one occurrence in the reader |       16.8 |      16.9 |
| `Vj` select two lines             |       17.8 |      19.9 |
| `y` to clipboard confirmation     |       17.3 |      21.9 |

## 3. Reduce repeated work on open

- **Wide folders.** The first 256 entries are [sorted and streamed](../../src/common/files.ts) before the full sort. For 100,000 entries, the first open showed rows at 111.88 ms and completed at 462.67 ms. Reopening finished in 414.3 / 461.4 ms (p50 / p95). The nested project's ten top-level folders finished in 37.7 / 42.9 ms. Try a bounded snapshot of visible rows, refresh it asynchronously and preserve path identity as the sort completes. Avoid rebuilding every [flattened row](../../src/explorer/tree.ts) on each folder mutation.
- **Local filter.** [The tree filter](../../src/explorer/workspace.tsx) recomputes relative paths and filters all rows before taking 500. A single rare match took 60.4 / 85.9 ms in the TUI. In Node, filtering the same flat list cost 125.3 ms median with `relative()` and 9.5 ms with equivalent pre-existing names. For nested paths, retain relative labels and stop once there are 500 hits. The shortcut must preserve folder matching.
- **Git.** In the 100k tracked fixture with seven edits, the first rows appeared at 35.7 / 57.9 ms and `Fetched` at 232.3 / 276.7 ms. [Git refresh](../../src/git/status.ts) launched nine commands per open including four status calls and one fetch. A separate six-second delayed local fetch left the tree usable after 34.7 ms. Folder movement was 16.5 ms p95 idle, 18.8 ms during that delay and 29.3 ms under the tracked workload. Native OpenCode typing in the same harness took 19.9 ms p95. The 16 ms whole-terminal target is demanding even for the host.
- **Agreed follow-up.** The current build fetched on all 31 opens of the small repository. Reuse a **successful fetch for 30 seconds** per worktree and remote on automatic open. **`r` always requests an immediate fetch** and local status stays fresh. Failures must not renew the timer. This supersedes the original every-open policy for future implementation. Test combining branch and file data with one porcelain status read per refresh stage.

## Session behaviour and resources

- In 30 cycles, help opened in 21.3 ms and Ctrl+C restored the tree in 22.4 ms at p95. Reopening with Git took 47.3 ms. Closing took 45.7 ms. Escape after a first preview was slower, exceeding 50 ms in 15/30 fresh sessions. Time host Escape decoding and panel teardown separately before changing key handling.
- Embedded Vim displayed the file in 70.4 ms and returned to highlighted code in 35.7 ms at p95. Tab to the prompt took 18.5 ms, Ctrl+V 16.4 ms and Enter to chat 39.0 ms. All 30 accepted submissions matched the selected lines and session. The clipboard and agent receiver were local substitutes. The first simulated rejection was retried. These numbers exclude model and network time.
- Median client RSS before the first open was 224 MiB and 276 MiB with a restored preview. The 30-cycle Git run peaked at 440 MiB and settled to 260 MiB 1.5 seconds after closing. Rapid 512 KiB switches peaked at **666 MiB** and fell to 301 MiB after 1.5 seconds. The flat and nested scale runs peaked at 522 and 440 MiB. Their final RSS after 500 ms was 372 and 257 MiB. The tracked run launched 270 plugin Git commands across 30 opens. File descriptor counts stayed at 32 across the 30 small Git cycles. A short run cannot rule out long-session leaks. RSS covers the OpenCode client, excluding separate servers and utility processes.

## Reproduce

Use the [development prerequisites](../../CONTRIBUTING.md), Linux `/proc`, an idle machine, and a temporary directory on the filesystem being evaluated. Allow at least 1 GiB of free disk and 110,000 free inodes. The runner uses separate synthetic projects, offline plugin installation, isolated homes, local-only Git remotes and a PTY. It runs scenarios serially. It writes numbered samples and a CSV summary to a new `artifacts/performance-*` directory. Timings are diagnostic and never gate shared CI.

```sh
npm run perf:review
# Or choose specific scenarios
npm run perf:review -- opens interaction reader skip workflow
npm run perf:review -- flat deep flat.typing deep.typing tracked
npm run perf:review -- flat.pipeline deep.pipeline
# Separate CPU profile, outside the timing sample
SAMPLES=6 SHAPE=deep node --cpu-prof --cpu-prof-dir=artifacts --conditions=browser test/performance/profile.mjs
```

**Reference environment.** Intel Core Ultra 9 288V, 8 logical CPUs, 30 GiB RAM, AC power, powersave governor, WD PC SN560 NVMe, ext4, EndeavourOS Linux 7.3.10. Node 26.15.1, ripgrep 16.0.0, Git 2.98.0, Vim 9.2, xterm-256color, Aura theme, 120 × 32 cells with @xterm/headless 6.0.0. Set `TMPDIR` to local ext4 storage to repeat the baseline. System `/tmp` can be memory-backed.

**Measurement boundary.** Wall-clock time from dispatch into the PTY bridge to the decoded terminal update satisfying a screen predicate. Includes host scheduling and terminal decoding. Excludes OpenCode startup, physical display paint and input-device latency. The first preview requires the exact function signature with at least three foreground colours. Opens use visible focused rows and exits use the restored session screen as proxies for readiness. Each cold-open trial uses a fresh client and profile, with the OS page cache left intact. Other trials reuse a client within each scenario. Reported percentiles use nearest rank. Single trials have no percentile.

**Workloads.** Search fixtures use 100,000 tiny TypeScript files in one folder or 1,000 leaf folders seven levels deep. The Git fixture tracks 100,000 small files with identical initial content and seven edits. No production checkout, remote filesystem, external network, live agent, third-party plugins, GPU terminal, or multi-hour soak was measured. This review covers Explorer. The planned PR Review mode is outside the measured build.
