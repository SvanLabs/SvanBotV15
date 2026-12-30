# Changelog

All notable changes to SvanBot V15 are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Play-strength changes are only released after passing paired `svan.sim.compare` and `svan.sim.rivals` checks.

## [Unreleased]

### Changed
- **Engine hot-path performance (PR #252)**: right-sized per-street `Tree` capacities and high-water marks in `src/engine/tree.blood` (`Tree.note` reallocs `930.7 MiB -> 0 MiB`), split read-only `walk_tree` slice fast path, removed per-round `k.push.clone()` and write-only `ThinkScratch.weight`, hoisted slice views, and removed duplicate river atlas lookup in `src/engine/search.blood` / `src/engine/atlas.blood`. Verified 100% bit-identical across all `v-pace` checksums (`0/3/4/5` cards), **+14.8% to +21.0%** faster 4-worker `v-pace` medians (`p50 -14.2% to -21.6%`), total allocs **`1,069.0 -> 448.6 MiB` (−58.0%)**, and `buf-copies 67 -> 15` (−77.6%).
- **Zero `blood lint` warnings & advice cleanup (PR #251)**: eliminated all 4 remaining `blood lint` warnings (`4 -> 0`) and 8 owned-file advices (including both O(n²) `remove_front_in_loop` calls in `src/client/session.blood`, `discarded_allocating_call`, `unused_needs`, `shadowed_param`, and `manual_for_else`). Tightened CI lint ceiling in `.github/workflows/ci.yml` from `22` to `0`.
- **Blood `0.0.28` toolchain upgrade (PR #253)**: bumped `package.blood` pin (`0.0.27 -> 0.0.28`) and updated `package.lock` (5 verified deps, zero source rewrites required; AWS-LC/Argon2 replace OpenSSL upstream). Verified bit-identical `v-replay` (`31159/6387/55/3/2`) and `v-pace` (`answers as before`), `v-compare` self `0.0`, `478/478` tests, `lint_warnings=0`, `120/120` browser, `9/9` E2E, `v-solve 50` median `112.01 -> 107.45 ms`.
- **Shared memory-mapped board lookup table (`TKT-0131`)**: `svan.engine.Atlas` is now backed by a single read-only `std.sys.Fs.mmap_ro_fd` mapping (`std.ReadMap`), split into a non-linear `AtlasIndex` and borrowed `[u8]` slice so `Brain`/`Engine`/`Player`/`Seat` stay non-linear and all bots in `svan` share one OS page-cache copy (`boards.bin`). 60s 5-bot `pretend_venue` soak plateau RSS dropped from `~2,800 MB` (peak `2,823 MB`) to **`~980 MB` (peak `1,001 MB`, −1,820 MB / −65.0%)** with bit-identical `v-pace` and `v-replay` answers, zero `Atlas.read` 450 MB heap allocations, `478/478` tests passing, and `lint_warnings=4` (subsequently `0` in PR #251).

### Added
- **Live Season 20 diagnostics audit & doc sync (PR #250)**: added `docs/engineering/evidence/reproducibility/live-truth-audit-2026-12-30.md` (19,590 unique live hands, 70,714 decisions; `0` safe / `0` unthought across all 10,448 recent decisions; latest Dec 30 latency `p50=175 ms / p95=1,031 ms / p99=1,466 ms`; postflop `>4x pot` EV gap `-365.7 ± 86.5` -> `-155.7 ± 161.3`) and synced `ARCHITECTURE.md`, `CONCURRENCY_AUDIT.md`, `PERFORMANCE_BUDGET.md`, and `SYSTEM_INVENTORY.md`.
- **Operator kill-switches & diagnostics (PR #244)**: implemented `data/no-updates` (blocks auto/manual installs and pauses trials while keeping `back` rollbacks working), `data/safe-mode` (check/fold without search), `data/no-reads` (disables per-opponent `Lean` reads), and `data/no-refinement` (baseline first round only); `svan --doctor` prints live status of all 6 file-based flags; synced `FEATURE_FLAGS.md`, `RUNBOOK.md`, `docs/transparency.md`, and `KNOWN_LIMITATIONS.md`.
- **Resource bounds (PR #244)**: capped `Session.held` at 512 messages during `catching_up` (preserving `your_turn`/`hole_cards` first); windowed `Stats.read_holes` to `s.from` with bounded 64 MiB tail scan on `decisions-*.jsonl`.
- **Blood `0.0.27` toolchain upgrade (PR #223)**: explicit `tls.Tls` capability wiring (`tls.Unaudited` in production binaries, `tls.Disabled` in localhost tests), direct `tls` dep, updated `package.lock`, bit-identical replay and `v-pace` answers.
- **Automated SBOM & release provenance (TKT-0127, PR #225)**: stdlib-only `tools/sbom.py` (CycloneDX 1.5 & SPDX 2.3), `blood pkg fetch --frozen` and SHA-256 checksums in `.github/workflows/ci.yml`.
- **Real-binary web E2E tests (TKT-0143, PR #226)**: `tools/e2e_web_check.mjs` drives headless Chromium against real `target/svan-web` (9/9 workflows pass).
- **Adversarial fuzzing harness (TKT-0146, PR #229)**: 140k+ deterministic mutated inputs across client wire JSON, `Book`/`Lean`, web parsers, and updater manifests.
- **Retrain & real-field calibration tools (TKT-0150, PR #231)**: `tools/retrain.sh` and stdlib-only `tools/calibration_report.py` with live-hands/holdout report.
- **V14 guardrails (TKT-0157, PRs #232, #237)**: `data/no-trials` pause check, `Lean.decay`/`Book.decay`/`Engine.decay` + `apply_season_decay`, `should_take_over` (`z >= 2.5`) + `own.net.tried` snapshot.
- **Engineering docs (PR #224)**: OSINT study (`TKT-0147`), PR #150–#152 adversarial review & `page.js` decision (`TKT-0148`), frontend JS audit (`TKT-0134`), `PERFORMANCE_BUDGET.md`, `RUNBOOK.md`, `THREAT_MODEL.md`, `FEATURE_FLAGS.md`, `docs/versioning.md`.
- **Settings** link (`#settings` / `#setup`) placed directly to the right side of **Sign out** (`#leave`) in the web header, with **Appearance & layout** quick controls (`Look and motion`, `Choose what Home shows`) available to both guests and owners.
- Engineering evidence and audit documentation in `docs/engineering/` (architecture, system inventory, bug register, primary research register, ADRs, security audit, performance baseline/results, SBOM, and verification report).
- Auto-tuning web installer (`tools/websetup.sh`, `tools/websetup.ps1`) with a polite **Gentle desktop** default (~50% cores, `nice 10`, idle I/O on Linux, `BelowNormal` on Windows, RAM-safe `SVAN_ATLAS` toggle) and an optional **Dedicated** profile.
- Manifest-driven data-preserving uninstallers (`tools/uninstall.sh`, `tools/uninstall.ps1`) that stop services gently and remove binaries, wrappers, user units, and config while strictly refusing to delete personal data (`SVAN_DATA`, hand logs, opponent books, `secrets/keys`, `web-key`, backups).
- `SVAN_ATLAS` client environment flag (`0` skips the 450 MB/bot board table on lower-memory computers).
- Owner-only first-run setup backend (`src/web/setup.blood`, `GET /api/setup`, `POST /setup`) and `#setup` web page showing detected specs, profile toggles, key entry (names only ever returned), the full-path list location, and safe uninstall instructions.
- Human-readable `svanbot-paths.txt` written into the preserved personal data folder with full paths to all installed binaries, launchers, services, config files, and personal data files (kept and stamped on uninstall).
- Restored the classic Olive & Brass theme (`olive`) alongside Night, Day, and High contrast in Look and motion and the command palette.
- Transparency documentation (`docs/transparency.md`), live data-file size listing + endpoints + zero-telemetry status in `GET /api/setup` and `#setup`, and `svan --doctor` local non-network preflight check (never prints keys).
- CLI `--help` / `-h` on `svan`, `svan-web`, and `svan-update`, keyboard shortcuts (`t` cycles themes with auto-clearing toast, `?` opens Help), replay **Copy link** button, `#setup` copy buttons, palette entries (`Cycle colours`, `First-run setup`), and `PATH` hint in `tools/websetup.sh`.

### Fixed
- **Live hand-data saving (duplicate IDs & missing hands after reconnect/restart)**:
  - Carried each hand's own `hand_id` in `Out.Done` so multi-hand `resync_response` batches no longer overwrite every saved hand with the last hand's ID (`src/client/session.blood`, `src/client/live.blood`).
  - Called `Table.mend()` after `s.table.state(snapshot, id)` on non-truncated `resync_response` messages so still-running hands whose replayed actions match the pot are saved instead of dropped as broken when they finish (`src/client/session.blood`).
  - Seeded already-saved hand IDs from the tail of `hands-<bot>.jsonl` (`saved_hand_ids`, `FINISHED = 256`), persisted `finished` in `running-*.json` and `live/<bot>.json` recall, skipped already-saved hands in `Session.stale` across all event types, guarded `Player.finished` against duplicate appends, advanced `last_seq` before skipping stale replayed events, recollected hole cards during replay `hand_result`, stamped all un-dated entries in `Session.stamp`, and flushed `keep_running` on `hole_cards` updates, shutdown, and disconnect.
- **4-way bughunt wave (PRs #240–#243)**:
  - Core/solver (#240): range checks before `.to_u8()` in `read_hand`, zero-weight range guard in `Brain.deal_hands`, removed redundant `ThinkScratch.reclaim` before drop, validated `out.len()` before `sig` swap in `walk_into`, aligned `Lean.save`/`Lean.load` bounds.
  - Client/updater (#241): wired `SVAN_SEASON` with per-bot `season-id-<bot>` marker and write-before-decay after `caught_up()`; preserved newest-last answered-turn order on `resynced`/`resume`; kept held `hole_cards` during resync `release()`; handled foreign-table `resync_response` without clobbering current table; fixed `Hand.post_of` short-stack all-in cap, corrupt log tail > `BITE`, `Updater.wait` `seen_at` pause refresh & log throttle, `Updater.switch` PID capture before `point_at`, and `release.blood` `fetch()`/`intact()` atomicity & path checks.
  - Web (#242): `Stats.count` oversized-timestamp guard, tail-windowed `read_log_lines_indexed` with fair per-file RAM cap, `Hand.size(i64.MIN)`, depth-1 `line_time_bytes`, `Scene.prize` unique winner count, `SVAN_WEB_PORT` bounds, `signed_out_at` `<=` check, unique setup temp file, removed 40ms guest-only `signed-out` polling, `speed(b)` `!last` guard, `#setup-buyin` `min="1000"`, WebGL2 context loss/release fixes, and `air.resume().catch()`.
  - Tools/sim/CI (#243): measured late-batch sample SE gate in `src/sim/improve.blood`, safe empty-arg PowerShell launcher (`websetup.ps1`), nested `SVAN_DATA` guard in `uninstall.{sh,ps1}`, `publish.sh` `src_root` fallback, `sbom.py` `--no-fonts`/`--root`/missing-checksum fixes, CI SBOM validation order & `blood lint` exit check, early overlap & `ExecStart` guards in `websetup.sh`, `fileURLToPath` in `.mjs` checks, `teach_nets.py` empty split guard, quoted `svan-daily.service`, and `calibration_report.py`/`referee.py` robustness fixes.
- **Web graceful shutdown (TKT-0155, PR #230)**: `svan-web` handles `SIGINT`/`SIGTERM` cleanly via `std.sys.Signals` + `http.BoundServer.bind` + `run_on_signals` (exit 0 in ~976 ms; all 6 `web/*.json` files valid).
- **Defensive guards & incident report (PR #227)**: `msg.blood` caps (`str_of` 256, `list_of` 1024), div-by-zero/empty-key/side-pot guards, 1 MB/100 MB web caps, owner-only `GET /api/incident-report` documented in `docs/api.md`.
- **Sim audit (TKT-0156, PR #228)**: line-by-line audit of all 43 `src/sim/` production files; 25 files patched with numerical/bounds/empty-input/sort-precision guards + 9 test files.
- **Solver & engine perf (TKT-0130, TKT-0132, PRs #233, #234)**: `SolveScratch` (`v-solve 100` median 272 -> 164 ms, -39.7%, allocs -97.6%, `terminal_into` LoopTraps 29 -> 0) and `ThinkScratch`/`Tree.sized` (`Tree.note` reallocs -60% to -83%, `Table.payout`/`Tree.play` LoopTraps cleared from top 3), all bit-identical.
- **Disk I/O & fuzz findings (TKT-0133, PR #235)**: pre-sized `Bytes` in `Book.save`/`marks_text`, indexed timestamp-window reader in `src/web/past.blood`, fixed `day_of` `i64` overflow trap and `Book.load` bare-`\r` asymmetry.
- **Decision traceability (TKT-0138, PR #236)**: enriched `Session.decision_line` with `pot`, `hero`, `button`, `bb`, guarded empty `s.think` with `{}`, added cross-street consistency test.
- **Client & security**: stop falling back to `api.openpoker.ai` (or keeping invalid/plaintext remote `SVAN_API`) when a custom `SVAN_URL` is configured; guard unsigned `u64` timestamp subtractions in `Crew.dial`, `Door.closed`, and `Seat.held` against backwards clocks; enforce cross-platform `valid_bot_name` and case-insensitive duplicate bot checks across `parse_keys` and `add_bot_key`.
- **Engine, book & stats**: clamp `E[X^2] - E[X]^2` variance numerators before `sqrt` in `Brain.think`, `think_short`, and `think_mended` and make `Thought.sure()` NaN-safe; clamp effective stack to `[20, 16000]` in `Engine.table_worth` so ultra-deep stacks never extrapolate downward; cap loaded book counts at `1e9` and clamp/reject impossible `hit > had` / `fold + raise > had` corruption; guard `Running.variance` and `Sequential.verdict` against invalid domain inputs.
- **Solver (`svan.solve`)**: deduplicate identical clamped all-in bet/raise subtrees in `build`, guard zero-weight and clashing ranges against `0/0` NaN, evaluate river hands with bitmasks in `strengths_on`, and write terminal/child outputs directly into slices (`walk_into`, ~15% faster median on `v-solve 100`).
- **Web observatory**: record `setup` audit entries in `doors.jsonl` on successful `POST /setup`, preserve UTF-8 prefixes in `doors.blood` `short()`, serve `app.webmanifest` with `no-store`, prevent 390px phone header wrapping/CLS, and add `#setup` + `fillSetup()` coverage to `tools/page_check.mjs`.
- Filtered cross-platform test namespaces with `-k` in `tools/setup.ps1` so Blood `0.0.26` does not pull in Linux-only `svan.update` tests on Windows.

## [15.0.0] - 2026-12-29

### Added
- Native Blood CLI equivalents for operator and decision-EV reporting (`svan.sim.ops.main`, `svan.sim.ev.main`), reusing `svan.stats.Running` for Welford intervals with unit tests.
- `--version` flag on `svan`, `svan-web`, and `svan-update` (prints `<program> 15.0.0` plus the release ID when present).
- Native browser features in the web UI: Popover API top-layer tooltip (`#tip`), `<dialog closedby="any">`, `overscroll-behavior: contain`, `text-wrap: balance/pretty`, `scrollbar-gutter: stable`, `content-visibility: auto`, and `@starting-style` transitions.
- Signed release verification (`src/update`), allowing updates to be checked against an Ed25519 signer key before installation.
- Decision-quality and leak-detection diagnostics (`tools/leak_check.py`, `svan.sim.ops`, `svan.sim.ev`, and website observatory views).
- Interactive Observatory web interface with Intelligence Core visualization, live Command Centre, opponent space view, search palette, and Health/Stats pages.
- Automatic table selection: bots leave tables that are much poorer than the usual field.
- Concurrency cancellation and a `blood lint` step in `.github/workflows/ci.yml`.
- Regression tests across `update`, `client`, `engine`, `book`, `stats`, `sim`, and `web` (412/412 tests passing).

### Changed
- Upgraded Blood toolchain pin (and lockfile) from `0.0.25` to `0.0.26`.
- Reduced `blood lint` warnings from `62` to `22` by replacing wildcard `silent_catch` arms with explicit error types, fixing `unused_local`, `redundant_self_copy`, `conditional_assert`, `manual_for_else`, `unmarked_copy`, `needless_clone`, `shadowed_param`, and `unused_needs`. Remaining warnings are intentional tested library exports.
- Rewrote `.gitignore` into clear grouped sections (build outputs, runtime logs, secrets, Python/Node, OS/editors, coding assistants), anchoring `/core` and `core.[0-9]*` so `src/web/page/core.js` is never ignored.
- Streamed JSONL reads in `src/web/past.blood` with chunked `read_at` calls and backward matching in `hand_json` instead of loading entire logs into a single string.
- Split `"copy"` incidents into distinct `"copy-late"` and `"copy-missing"` kinds.
- Updated `tools/ship.sh` to swap releases via atomic rename, `tools/setup.sh` and `tools/setup.ps1` to clean temp files on exit, `tools/validate.sh` to guard missing `node` and clean up child processes, and `tools/publish.sh` to generate PR bodies from this changelog.
- Improved `src/web/page/page.css` and `src/web/page/page.js` layout and accessibility (scoped desktop `.felt` `16/11` while keeping phone `10/13`, removed swapped legacy graph colors, guarded hotkeys inside inputs/dialogs).

### Performance
- Bit-exact native SIMD policy net optimizations (`rows56` skipping unused output lanes `120..128`, `add120`/`scale120` vector ensemble averaging, `active_inputs`/`Policy.run_on` scanning non-zero inputs once per ensemble, SIMD bias `axpy` in `Policy.learn`):
  - `svan.sim.pace`: **+8.2%** preflop (`3,642 → 3,942 hands/s`, 0w), **+4.3%** flop (`8,200 → 8,556 hands/s`, 0w), **+12.1%** river (`449,207 → 503,409 hands/s`, 0w; p95 `38 → 28 ms`) with exact fixed-sample checksums.
  - Native Blood `svan.sim.ops` vs `tools/ops_panel.py`: **2.9× faster** (`0.512 s` vs `1.486 s`), exact JSON match.
  - Native Blood `svan.sim.ev` vs `tools/decision_ev.py`: **4.3× faster** (`0.658 s` vs `2.809 s`), matching all 24 rows across 59,705 decisions.
- Reduced web Intelligence Core drawing cost by half and made page switches render immediately without flickering Command Centre tables.

### Security
- Added `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` headers in `src/web/site.blood` (plus immutable 7-day caching on `font/woff2` assets).
- Enforced lock-free day-bucketed expiry on open owner SSE streams in `src/web/push.blood`.
- Hardened Linux systemd unit files (`deploy/svan-bot.service`, `deploy/svan-web.service`, `deploy/svan-update.service`) with `RestrictRealtime=yes`, `ProtectKernelLogs=yes`, `SystemCallArchitectures=native`, and `RestrictNamespaces=yes`.
- Hardened `/proc` reading in `src/web/health.blood` (1 MiB cap, zero boot/tick guards, multi-PID summation).
- Validated and bounded untrusted inputs across `engine`, `poker`, `book`, `update`, `client`, and `web` (ASCII guards before UTF-8 byte slicing, `i64` pot/raise arithmetic, stack/post/blind caps, finite checks on saved leans and probabilities).

### Fixed
- **Engine & client**: think when a turn arrives before the last player's action; treat lone `all_in` offers without `call`/`check` as callable; deduplicate profile slugs; keep waiting turns alive across late `resync_response` snapshots; switch client deadline checks to monotonic `Clock.now()`; skip corrupt memory lines > 1 MiB; avoid tight spin on `Signals.wait` errors; fix O(n²) `Vec.remove(0)` loops in `src/client/session.blood`.
- **Updater**: byte-decoded hex checksum parsing to avoid UTF-8 panics; guard `seen == 0` in `watch()`; persist `old_bots`/`old_site` PIDs before stopping services; guard empty offers and exact ID matches in `prepare()`.
- **Web backend**: clamp leaderboard `rebuys`/`score` before net calculation; reset offsets on log rotation; avoid re-reading `decisions-*.jsonl` every 2 minutes when no hands exist (`holes_loaded`); include `ops` in owner SSE `Rest`; apply `incidents-seen` in `GET /api/doors`; prune duplicate hand timestamps older than 24 hours; truncate `t.bots` cache when bot files shrink; case-insensitive `v` and `id` filters.
- **Web frontend**: preserve bot selector across re-sorts (`drawWhose()`); add `slower`, `leak`, `copy-late`, `copy-missing` to incident sorts; debounce and abort palette `/api/hands?id=` lookups; guard `seek()` before initial state loads; guard SSE `fail()`/`onopen` races and `missed ?? []`; reset volume in `look_.reset()`; guard empty `#heatsub` and non-array saved `home` preferences.
- **Tools & deploy**: fix `decision_ev.py` seat ordering for `n > 6`; handle malformed `incidents.json` and non-dict `think` in `daily.sh`; wait on background PIDs and assert sample counts in `play_check.sh`; fail cleanly if the service user is missing in `deploy/install.sh`.

## [0.1.0] - 2026-12-28
- Initial public release of SvanBot V15 in Blood with zero third-party dependencies, live client, updater, website, simulator, and validation suite.
