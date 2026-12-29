# Changelog

All notable changes to SvanBot V15 are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Play-strength changes are only released after passing paired `svan.sim.compare` and `svan.sim.rivals` checks.

## [Unreleased]

### Fixed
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
