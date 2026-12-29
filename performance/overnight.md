# Overnight optimisation log

Local branch `milestone-1-explorer`. The starting point is `05c3bfd`. Compare against the original `../stargate-samples.jsonl.csv` from the checkout directory. All benchmarks use isolated local OpenCode sessions. Use the same local ext4 fixture directory by setting `TMPDIR="$PWD/../../work/perf/tmp"` before running `npm run perf:review`. Keep runs serial. The comparison helper `python3 ../../work/perf/compare.py A5lmLf` reads an artifact directory by suffix. Additional suffixes use the latest 30 records for each metric.

## Final verification

The final runtime is `cbf4d70`. The serial OpenCode 2.6.7 run covered 17 scenarios and recorded 1,059 samples. The [final CSV](../artifacts/performance-BQl4tr/samples.jsonl.csv) and [raw measurements](../artifacts/performance-BQl4tr/samples.jsonl) are local. `npm run verify` passed all 74 unit and integration tests and all eight terminal tests. The terminal samples used temporary fixtures, a synthetic agent receiver where needed and local Git remotes.

| Operation                                         | Original p95 |  Final p95 | Change |
| ------------------------------------------------- | -----------: | ---------: | -----: |
| First tree, fresh OpenCode                        |     58.66 ms |   55.38 ms |  -5.6% |
| Reopen a small project                            |     56.72 ms |   53.40 ms |  -5.9% |
| Escape back to OpenCode                           |     61.60 ms |   60.99 ms |  -1.0% |
| First 32 KiB TypeScript colour                    |    137.46 ms |  133.74 ms |  -2.7% |
| Next uncached 32 KiB colour                       |     67.83 ms |   68.96 ms |  +1.7% |
| Reopen a flat 100k folder, fully sorted           |    461.39 ms |   45.25 ms | -90.2% |
| Fuzzy search, 100k nested paths                   |    213.83 ms |   26.86 ms | -87.4% |
| Fuzzy search, 100k flat paths                     |    189.37 ms |   26.42 ms | -86.0% |
| Cancel nested fuzzy search after 25 ms            |    184.73 ms |   12.98 ms | -93.0% |
| Filter loaded flat tree                           |     85.90 ms |   58.27 ms | -32.2% |
| Text search, rare match and scan complete, flat   |    179.91 ms |  170.96 ms |  -5.0% |
| Text search, rare match and scan complete, nested |    133.81 ms |  139.90 ms |  +4.6% |
| Colour after switching away from 512 KiB          |    164.72 ms |   57.72 ms | -65.0% |
| Rapid switching peak client RSS                   |   666.34 MiB | 403.67 MiB | -39.4% |
| Git refresh, 100k tracked files                   |    276.65 ms |  142.37 ms | -48.5% |
| Move during Git refresh                           |     29.29 ms |   26.85 ms |  -8.3% |
| Jump to bottom of a loaded 1 MiB file             |     21.33 ms |   24.70 ms | +15.8% |

The full run is the source for the baseline comparison above. In separate large-file comparisons, bottom colour after a 1 MiB jump fell from 538.86 to 345.13 ms p95 and peak client RSS from 1,177.28 to 810.51 MiB. Revisiting the last large file through colour on its final line fell from 303.76 to 74.43 ms p95. The largest delay across five keys coinciding with the final colour frame was 40.41 ms, down from the previous whole-file styling control at 218.48 ms. Five overlaps support a worst-observed comparison only.

The filename results above use a warm path list. One first query in each layout showed a full page at 51.09 ms in the flat folder and 30.39 ms in the nested project. The scan remained active until 82.07 and 99.79 ms respectively. The tracked Git fixture ran one fetch and 31 status commands across 30 opens. Manual refresh still bypasses the 30-second cache.

First small-file colour still exceeds the 120 ms goal at p95. Nested text scan completion and jumping to the bottom of an already loaded large file were slower than the original baseline in the final run. First navigation into an uncoloured part of a very large file still depends on a full syntax parse and transfer. Synthetic fixtures and short sessions leave real-project and long-session behaviour to be checked during daily testing.

## First pass

- `2627700` scores relative paths directly, yields between batches and reuses complete filename scans for up to 30 seconds. The one-list cache is panel-local and bounded by 200,000 paths and 12 million UTF-16 code units. File events, editing and manual refresh invalidate it. Root and hidden-file choices must match. No scan starts before the first query.
- `4e795e4` combines porcelain status reads and caches successful fetches for 30 seconds. Local status always refreshes. Manual refresh bypasses the timer. The original every-open fetch decision is superseded by the user's explicit preference.
- `dacbc77` saves one verified root listing with 30-second expiry and checks device, inode, modification and change timestamps, path and visibility. Manual refresh rereads the directory. Flat trees avoid duplicating all entries.
- `7e89c5f` displays large files as text immediately and lets a rapidly superseded selection skip syntax parsing. In the first 30-switch trial, p95 time to colour the next 32 KiB file fell from 164.72 ms to 54.40 ms. Client peak RSS fell from 666 to 391 MiB. In a single ascending trial, 1 MiB colour time rose from 416 to 594 ms. The large-file trade-off needs more tests.

For any follow-up, keep the full file contents, highlighting, keyboard bindings and exact yanks. Do not hide cold costs. The 70 ms cancellation probe may occur after the improved query already finished. Use the 25 ms measurement and check completion state. Run `npm run verify` before signing off. Keep changes local.

## Reproducible comparison

The complete suite in `artifacts/performance-A5lmLf` used the first-pass runtime. The second trial in `artifacts/performance-AZTYTp` remeasured opens, a single wide folder, the reader and rapid switching with `9ab7053`. That follow-up warms one bundled grammar and makes large tree filters yield. The warm-up lowered first-colour p95 from 196 to 173 ms on this machine during this session, still above the previous 137 ms baseline. Do not count this as a win over baseline. Test earlier initialisation and compare with a contemporaneous control before retaining extra warm-up work long term.

The first two trials passed every stale-result check. The 100k tracked fixture ran one fetch and 31 status commands across 30 opens, down from 30 fetches and 120 status commands. Late cancellation often occurred after completion. Search results can be provisional until the total count settles. The message receiver and clipboard were simulated for the handoff test.

## Progressive highlighting

`artifacts/performance-2sa84z` tested colouring an 8 KiB prefix. `artifacts/performance-Lc71id` used a 4 KiB prefix and a 70 ms settling interval before the full parse. The second version cut p95 colour after a rapid switch from 94 to 52 ms, below the 120 ms target. In the latter run 28 of 30 departing files already had prefix colour. Thus the old pending flag now measures missing prefix colour only. No stale files were observed. Nonzero jump targets start full highlighting directly.

In the latest 1 MiB trial, first text appeared at 59 ms, first colour at 59 ms, the bottom text at 78 ms after an immediate G jump, and the last lines were coloured by 607 ms. These are cumulative times from opening the file. Initial styles are provisional. Full parsing still takes time and high water RSS in the ascending reader trial reached 723 MiB, up from 580 MiB. Investigate memory and full parsing overhead, cold first colour and the wide filter next. Keep tracking real first text and last-line colour separately. No synthetic delay should be added to other benchmarks.

## Interim measurements

Before and after p95 in ms, except peak client RSS in MiB. Negative changes mean less time or memory. Each row uses the most recent 30 observations of that metric across the complete pass, the warm-up pass and the final progressive highlighting pass, in that order. These are separate local runs. Repeat on a single final revision before claiming release results.

| Metric               | Baseline | Latest | Change |
| -------------------- | -------: | -----: | -----: |
| opens.cold           |    58.66 |  62.81 |  +7.1% |
| opens.reopen         |    56.72 |  53.70 |  -5.3% |
| opens.close          |    61.60 |  48.11 | -21.9% |
| opens.firstPreview   |   137.46 | 173.14 | +26.0% |
| opens.nextPreview    |    67.83 |  67.96 |  +0.2% |
| opens.cached         |    51.11 |  46.63 |  -8.8% |
| opens.restored       |    94.41 | 103.29 |  +9.4% |
| flat.reopen.first    |    76.21 |  47.03 | -38.3% |
| flat.reopen.complete |   461.39 |  47.19 | -89.8% |
| deep.reopen.first    |    42.63 |  40.61 |  -4.7% |
| flat.fuzzy.first     |   189.37 |  26.50 | -86.0% |
| deep.fuzzy.first     |   213.83 |  28.53 | -86.7% |
| flat.fuzzy.complete  |   189.57 |  37.83 | -80.0% |
| deep.fuzzy.complete  |   214.05 |  44.84 | -79.1% |
| flat.fuzzy.cancel    |    14.89 |  14.25 |  -4.3% |
| deep.fuzzy.cancel    |   184.73 |  16.20 | -91.2% |
| flat.fuzzy.exact     |   126.09 |  34.74 | -72.4% |
| deep.fuzzy.exact     |   136.45 |  37.89 | -72.2% |
| flat.fuzzy.filter    |    85.90 |  61.96 | -27.9% |
| flat.typing.result   |   127.72 |  28.17 | -77.9% |
| deep.typing.result   |   138.66 |  30.68 | -77.9% |
| flat.grep.single     |   179.91 | 186.26 |  +3.5% |
| deep.grep.single     |   133.81 | 139.62 |  +4.3% |
| tracked.first        |    57.93 |  54.35 |  -6.2% |
| tracked.move         |    29.29 |  27.13 |  -7.4% |
| tracked.done         |   276.65 | 180.47 | -34.8% |
| slowgit.moved        |    18.76 |  19.24 |  +2.6% |
| skip.text            |    19.71 |  20.54 |  +4.2% |
| skip.color           |   164.72 |  52.01 | -68.4% |
| skip.peak            |   666.34 | 416.05 | -37.6% |
| reader.1024.top      |    18.69 |  17.47 |  -6.5% |
| reader.1024.bottom   |    21.33 |  17.82 | -16.5% |
| uncached.preview     |   103.95 |  97.60 |  -6.1% |
| handOff.submit       |    38.97 |  25.86 | -33.6% |
| vim.launch           |    70.36 |  68.28 |  -3.0% |

## Source loading

The reader now scans newline offsets directly, yields every 8,192 lines and reuses the decoded text for LF-only previews. Mixed line endings still render consistently and preserve their original bytes for yanking. A regression test covers mixed endings, control-character cleanup and clipping at a long line.

An interleaved Node control with 40 paired reads per fixture produced p95 of 7.61 → 2.56 ms for LF and 7.95 → 3.23 ms for CRLF. A second run confirmed the direction. The control compares identical decoded source objects for a warm 22,000-line file. It excludes rendering.

The isolated OpenCode run in `artifacts/performance-gfMhkt` showed first colour on the 1 MiB sample at 51 ms and last-line colour at 576 ms. The preceding single run measured 59 and 607 ms respectively. In 30 rapid switches, next-file colour took 55.33 ms at p95, versus 52.01 ms in the prior run and 164.72 ms in the original baseline. The client high-water mark was 363 MiB for these switches. Full-file colouring still dominates time and memory on the largest preview. One large-file trial per run cannot establish the size of the improvement. Formatting, lint, type checking, packaging, 73 unit and integration tests and seven terminal tests passed.

## Cold colour control

A fresh 30-client control of `bd104a3` measured first-file colour at 122.59 ms p95, down from the original 137.46 ms and the earlier 173.14 ms run. Tree open took 61.91 ms and process peak RSS was 317.59 MiB at p95. The control checkout and samples are under `../../work/parser-control`.

Starting OpenTUI's bundled parser worker at local-session validation measured 128.52 ms to first colour and 71.38 ms to second colour, versus 122.59 and 65.91 ms in the control. Median first colour was effectively unchanged at 98.51 versus 98.32 ms. The candidate tried to overlap worker startup with the directory read and is discarded. Its samples are in `artifacts/performance-rsBuWx`. Focus future large-preview work on the full-file syntax cost. The size sweep currently has one sample per size, so add repeated measurements before changing how full highlighting works.

## Jumping outside the highlighted prefix

The full syntax parse now starts as soon as the reader scrolls beyond the coloured prefix. Previews that stay at the top still give the user time to move to another file. Files with no complete line in the prefix budget go straight to full syntax.

The new `large.preview` scenario uses 30 separate 1 MiB TypeScript files in six fresh clients. It opens each file, jumps to the final line as soon as the top has colour and checks that the last line gains colour. The control uses the previous runtime. The candidate preserves the file-switch workload as a separate check.

| 1 MiB action                           |  Control p95 | Candidate p95 |
| -------------------------------------- | -----------: | ------------: |
| Open to visible text                   |     43.87 ms |      52.68 ms |
| Open to first colour                   |    108.43 ms |     106.22 ms |
| Jump to visible bottom text            |     32.52 ms |      30.03 ms |
| Jump to bottom colour                  |    573.63 ms |     538.86 ms |
| Open through bottom colour             |    642.63 ms |     614.50 ms |
| Peak client RSS, five files per client | 1,194.75 MiB |  1,177.28 MiB |

Median jump-to-colour improved from 455.22 to 420.06 ms. Median time to initial text was nearly the same at 35.45 and 34.69 ms, with a slower p95 in this run. The rapid-switch check measured 54.81 ms at p95, close to the previous 55.33 ms, and all 30 switches showed the correct file. Samples are under `artifacts/performance-kngobg` and `artifacts/performance-DyYJv1`. Full syntax parsing and rendering still dominate large-file time and memory.

## Text search feedback

Sparse ripgrep results now reach the picker after an 8 ms batch interval instead of 45 ms. Dense matches continue to use the existing 45 ms interval and final results still publish immediately. Progress frames with no new matches are skipped. A fake-ripgrep integration test confirms that one match appears before completion and later statistics do not duplicate it.

| Text search over 100k files        |  Control p50 / p95 |  Updated p50 / p95 |
| ---------------------------------- | -----------------: | -----------------: |
| Flat, first visible sparse match   | 142.14 / 163.46 ms | 102.76 / 162.99 ms |
| Nested, first visible sparse match | 123.77 / 140.39 ms | 101.42 / 139.37 ms |
| Flat, sparse query completed       | 156.01 / 166.69 ms | 153.69 / 179.90 ms |
| Nested, sparse query completed     | 128.11 / 140.99 ms | 131.05 / 142.90 ms |
| Flat, broad query hit the limit    |   40.77 / 50.50 ms |   40.81 / 45.23 ms |
| Nested, broad query hit the limit  |   19.31 / 36.49 ms |   18.95 / 35.40 ms |

The pair used 30 queries per layout with targets distributed across the fixture. Sparse results appeared about 28% sooner at the median in the flat folder and 18% sooner in the nested project. The p95 for first results was essentially unchanged. Final flat scan p95 was 13 ms slower in the updated trial. An immediate publication experiment brought the first flat result p95 down to 145 ms but increased broad flat query p95 from 51 to 64 ms. The short batching interval preserved broad-query performance in the repeat. Samples are in `artifacts/performance-zaL6mf` and `artifacts/performance-ytZzaW`. All 74 unit and integration tests and seven real-terminal tests passed.

## Large-file syntax profile

The 1 MiB TypeScript fixture produces about 170,000 Tree-sitter captures and 292,000 styled chunks. A temporary instrumented build measured five files in one isolated client. The worker request through response transfer took 240–320 ms. After that, capture-to-style conversion on the UI thread took 85–152 ms and the native text update took 36–48 ms. These are diagnostic ranges from five files. The instrumentation is in the scratch checkout at `../../work/render-profile` and the stage samples are in `../../work/render-stage-profile.log`.

OpenTUI's streaming mode was also tested as a way to reuse the rendered prefix. In 30 loads it made first-colour p95 substantially worse at 484 ms versus 106 ms, with similar memory and only a small improvement in time to final colour. The experiment is discarded. Its data is in `artifacts/performance-oHvxdH`. The dominant opportunity is now avoiding full-file styling work on the UI thread while preserving native line mapping, selection, wrap, themes and grammar semantics. Avoid further timer tuning as a substitute for that work.

## Style only the visible region of large previews

For files at or above 256 KiB, the worker still parses the whole source so multiline syntax and language injections keep their context. The UI converts captures into styled text for the visible lines and a small margin. The rest of the text stays available for wrapping, navigation, find, selection and yanking. The window moves when the reader scrolls. The first prefix waits for the renderer's initial plain-text frame so its colour is retained. Aborted previews drop their pending frame listener and cached captures.

| 1 MiB preview, 30 loads                | Whole-file styling p95 | Viewport styling p95 | Change |
| -------------------------------------- | ---------------------: | -------------------: | -----: |
| Open to text                           |               52.68 ms |             53.15 ms |  +0.9% |
| Open to first colour                   |              106.22 ms |             90.82 ms | −14.5% |
| Jump to bottom colour                  |              538.86 ms |            332.63 ms | −38.3% |
| Open through bottom colour             |              614.50 ms |            419.81 ms | −31.7% |
| Peak client RSS, five files per client |           1,177.28 MiB |           816.61 MiB | −30.6% |

Rapid switch p95 was 58.42 ms versus 54.81 ms in the previous run and 164.72 ms in the original baseline. The viewport run had slightly higher small-file-switch peak RSS at 377 MiB versus 348 MiB in the previous run. Samples are in `artifacts/performance-5qKG0f`. All 74 unit and integration tests and eight real-terminal tests passed. The new terminal test checks a long wrapped file, true comment colour across a large boundary, syntax colour after the comment, exact yanks and colour when returning to the top. The full parse response remains the largest cost for a first jump into an uncoloured region.

## Complete run on the integrated runtime

All 15 scenarios ran serially on runtime commit `de67bec` in fresh local OpenCode 2.6.7 sessions. The run recorded 829 samples with no stale result or selection failures. The CSV is `artifacts/performance-gplKSj/samples.jsonl.csv`. The original comparison uses `../stargate-samples.jsonl.csv` from the checkout. All times include terminal drawing. This table supersedes the earlier mixed-run snapshot.

| Operation                                         | Original p95 |  Final p95 | Change |
| ------------------------------------------------- | -----------: | ---------: | -----: |
| First tree, fresh OpenCode                        |     58.66 ms |   57.57 ms |  -1.9% |
| Reopen a small project                            |     56.72 ms |   58.65 ms |  +3.4% |
| Escape back to OpenCode                           |     61.60 ms |   58.06 ms |  -5.7% |
| First 32 KiB TypeScript colour                    |    137.46 ms |  127.81 ms |  -7.0% |
| Next uncached 32 KiB colour                       |     67.83 ms |   74.34 ms |  +9.6% |
| Reopen a flat 100k folder, fully sorted           |    461.39 ms |   46.50 ms | -89.9% |
| Fuzzy search, 100k nested paths                   |    213.83 ms |   28.20 ms | -86.8% |
| Fuzzy search, 100k flat paths                     |    189.37 ms |   26.16 ms | -86.2% |
| Cancel nested fuzzy search after 25 ms            |    184.73 ms |   14.98 ms | -91.9% |
| Filter loaded flat tree                           |     85.90 ms |   56.93 ms | -33.7% |
| Text search, rare match and scan complete, flat   |    179.91 ms |  169.58 ms |  -5.7% |
| Text search, rare match and scan complete, nested |    133.81 ms |  152.21 ms | +13.8% |
| Colour after switching away from 512 KiB          |    164.72 ms |   55.65 ms | -66.2% |
| Rapid switching peak client RSS                   |   666.34 MiB | 377.06 MiB | -43.4% |
| Git refresh, 100k tracked files                   |    276.65 ms |  213.09 ms | -23.0% |
| Move during Git refresh                           |     29.29 ms |   22.84 ms | -22.0% |
| Jump to bottom of a loaded 1 MiB file             |     21.33 ms |   22.28 ms |  +4.5% |

The separate repeated 1 MiB benchmark measured first colour at 78.23 ms and colour after jumping to the bottom at 332.63 ms p95. The matched whole-file styling control was 106.22 and 538.86 ms respectively. Peak client RSS over five such files per session went from 1,177.28 to 829.39 MiB. That stress case is different from rapid switching. Small project open speed was broadly stable, and the table exposes slower results for some ordinary previews and nested grep completion.

### Input while a large file gains colour

The `large.input` scenario presses 40 alternating motion keys on each of five 1 MiB files in one local session, starting immediately after jumping to the last line. It separates input while the worker parses from the input that coincides with the first fully coloured frame. It checks the exact requested row on every key. Run with `npm run perf:review -- large.input`. The control used `8c9b7e9`, before the viewport styling change. Raw samples are under `../../work/large-input-{control,final}.jsonl`.

| Input phase               | Observation count, control / final | Whole-file styling p95 | Viewport styling p95 |
| ------------------------- | ---------------------------------: | ---------------------: | -------------------: |
| Before the coloured frame |                            74 / 71 |               17.27 ms |             18.11 ms |
| After colour              |                          121 / 124 |               20.65 ms |             16.93 ms |

The five keys overlapping the colouring frame had a median delay of 181.14 ms in the control and 34.97 ms with viewport styling. The worst observed delays were 218.48 and 42.07 ms respectively. These five observations are too few for a tail estimate. The remaining delay coincides with applying captures from the worker and the native text update.

## Revisit one large file without reparsing

The panel now keeps captures for only its most recently parsed large file, capped at 200,000 captures. A valid source cache hit must return the same version-checked source object. Opening a different large file drops the saved parse, as do manual refresh, root changes, changes reported for the file and returning from Vim. The parse remains local to one panel. Colours still come from the current theme, and the cache carries no rendered screen data.

The `large.revisit` scenario opens a 1 MiB TypeScript file, waits for its syntax, switches to a small plain file and returns to the large file. Returning through colour at the last line fell from 303.76 to 67.84 ms at p95 across 30 files, a 77.7% reduction. Peak client RSS fell from 840.62 to 798.78 MiB in the same comparison. Cold large-file jump-to-colour remained near the integrated result at 329.53 ms p95. One first-colour load took 360 ms in this run, with p95 at 89.95 ms. Data is in `artifacts/performance-NcgPfA` and `artifacts/performance-5ZpG8I`. All 74 unit and integration tests and eight terminal tests passed. The long wrapped-file terminal test now changes the file while another preview is active and verifies that reopening renders the updated text with correct syntax.
