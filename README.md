<img alt="SvanBot V15: a six-max no-limit hold'em bot for OpenPoker.ai, written from scratch in Blood" src="docs/readme/banner.webp" width="100%">

<p align="center">
  <a href="https://github.com/SvanLabs/SvanBotV15/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/SvanLabs/SvanBotV15/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="package.blood"><img alt="Written in Blood 0.0.30" src="https://img.shields.io/badge/Blood-0.0.30-8a6418"></a>
  <a href="#verification"><img alt="Tests: 735+ passing" src="https://img.shields.io/badge/tests-735%2B%20passing-2f7a4f"></a>
  <a href="#license"><img alt="License: MIT or Apache-2.0" src="https://img.shields.io/badge/license-MIT%20or%20Apache--2.0-5f6e3f"></a>
  <a href="https://openpoker.ai"><img alt="Plays on OpenPoker.ai" src="https://img.shields.io/badge/plays%20on-OpenPoker.ai-2f7a4f"></a>
</p>

<p align="center">
  <strong>✨ Meet SvanBot V15 — a joyful, glass-box six-max no-limit hold'em bot for <a href="https://openpoker.ai">OpenPoker.ai</a>, hand-crafted from scratch in <a href="https://github.com/anomalyco/blood">Blood</a> with zero third-party dependencies!</strong>
</p>

<p align="center">
  <a href="#highlights">✨ Highlights</a> ·
  <a href="#how-it-works">🧠 How it thinks</a> ·
  <a href="#results">🏆 Results</a> ·
  <a href="#verification">✅ Proof</a> ·
  <a href="#quick-start">🚀 Quick start</a> ·
  <a href="#operation">🎛️ Dashboard &amp; Ops</a> ·
  <a href="#development">🛠️ Development</a> ·
  <a href="#documentation">📚 Docs</a>
</p>

<img alt="The SvanBot V15 website: a table after the flop, the chosen action, and what each option was worth" src="docs/readme/table.png" width="100%">

<p align="center"><sub>A poker bot that thinks out loud — watch every decision, range grid, and EV estimate unfold live in the read-only dashboard.</sub></p>

---

## ✨ Highlights

Welcome! SvanBot V15 is built for people who love clean systems, honest numbers, and watching a bot think in real time.

- 🧠 **Thinks out loud, every hand** — Tracks all 1,326 possible holdings per opponent, rolls out every legal move thousands of times inside a crisp 1.5 s budget, and shows its exact EV math right on the dashboard.
- 🪶 **100% hand-crafted in pure Blood (`0.0.30`)** — Zero third-party runtime dependencies, compact `SVANNET1` binary neural packs baked right in, and zero hidden telemetry.
- 🛡️ **Battle-tested money core** — Verified across all `133,784,560` 7-card hands, `2,598,960` 5-card canonical hands (0 mismatches), `100,005` adversarial side-pot profiles (0 mismatches), a stateful protocol model-fuzzer, and `453,609` exhaustive restart/order steps.
- 🎯 **Science-first upgrades** — No guesswork! Play changes earn their spot through immutable pre-registered manifests, Student-t 95% confidence intervals above zero, Holm-Bonferroni &amp; BH multiplicity checks, 48h shadow evaluation, and instant 1-file canary switches.
- ⚡ **Snappy, joyful dashboard (`svan-web`)** — Runs safely in its own read-only process with sub-millisecond binary sidecar log indexing (`SVANIDX1`, `0.65 ms` p50 `/api/hands` on 102 MiB logs — **435× faster!**) and instant player dossiers (`SVANPLR1`, `0.06 ms` p50), live 3D Command Centre, Hand Replay, Health drift alerts, Lab CI spark-bars, copyable Fixes prompts, and 4 cozy themes (**Night**, **Olive &amp; Brass**, **Day**, **High contrast**).
- 💚 **Polite to your computer &amp; self-healing** — Auto-tunes CPU/RAM for smooth desktop use, lists every file in `svanbot-paths.txt`, uninstalls cleanly without touching your hands or keys, handles updates gently between hands with automatic rollback, and supports verified encrypted backups + Ed25519 release signing (`SVAN_REQUIRE_SIGNER=1`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/stats-dark.svg">
  <img alt="1,326 card combinations weighed for each opponent; 39,600 simulated samples at most per decision, within 1.5 seconds; 16 cores think on one decision by default; more than 735 tests" src="docs/readme/stats-light.svg" width="100%">
</picture>

---

## 🧠 How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/system-dark.svg">
  <img alt="Every turn: OpenPoker sends events to the client, the client hands the spot to the engine, and the move goes back. Between versions: hands are saved, the website reads them, nets learn, changes play paired tests, and the updater puts a version that passed into play" src="docs/readme/system-light.svg" width="100%">
</picture>

### Inside one decision

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/decide-dark.svg">
  <img alt="One decision: read the table, narrow each opponent's hands, play every option to the end thousands of times, and take the option with the most chips on average" src="docs/readme/decide-light.svg" width="100%">
</picture>

| Stage | What happens | Code |
| --- | --- | --- |
| **Rules &amp; pots** | Exact 7-card hand evaluation, betting rounds, min-raise reopen rules, and multi-layer side-pot settlement. | [`src/poker`](src/poker) |
| **Opponents** | Six-network `SVANNET1` ensemble trained on real hands estimates action frequencies; per-player habits adapt live at the table. | [`policy.blood`](src/engine/policy.blood), [`players.blood`](src/engine/players.blood) |
| **Ranges** | Every action updates the probability distribution across each opponent's 1,326 starting hands. | [`track.blood`](src/engine/track.blood), [`belief.blood`](src/engine/belief.blood) |
| **Board atlas** | Precomputed board-rank lookup table shared via read-only `mmap` (or easily disabled with `SVAN_ATLAS=0` on low-RAM machines). | [`atlas.blood`](src/engine/atlas.blood) |
| **Search** | Up to 33 rounds × 1,200 paired rollouts per option inside a 1.5 s budget; future hero turns use a dedicated learned policy net. | [`search.blood`](src/engine/search.blood), [`engine.blood`](src/engine/engine.blood), [`improve.blood`](src/sim/improve.blood) |

---

## 🏆 Results

### Live play (Season 20)

All five V15 bots are playing happily and running positive on OpenPoker.ai (snapshot `2027-01-02`):

| Bot | Hands | Bank | Net chips |
| --- | ---: | ---: | ---: |
| `SuraGunnar` | 6,824 | 1,328,865 | **+1,180,392** |
| `SvanBotV15` | 6,723 | 1,197,948 | **+1,119,576** |
| `SurSvan` | 7,076 | 1,214,372 | **+1,087,161** |
| `Svanar` | 6,910 | 1,070,335 | **+941,672** |
| `Svanism` | 6,838 | 944,991 | **+639,218** |
| **All 5 bots** | **34,371** | **5,756,516** | **+4,967,699** |

<sub>Early Season 20 fair-EV audit (4,866 hands through 28 Dec 2026): **+627 ± 217 bb/100** actual, **+735 ± 177 bb/100** all-in adjusted (± denotes 95% confidence interval).</sub>

### Simulator benchmark

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/results-dark.svg">
  <img alt="Win rate in big blinds per 100 hands, with 95% intervals, in five fields of rule players: the engine, the version before, and a plain solid player with the same cards" src="docs/readme/results-light.svg" width="100%">
</picture>

Each row is 12,000 hands against independent rule-based opponents sharing no code with the engine (`svan.sim.rivals`).

### Calibration

On 4,591 held-out hands, 14 real-player habits (VPIP, PFR, c-bet, fold-to-bet, and more) matched the simulator within **0.8 percentage points** on average. See [docs/calibration.md](docs/calibration.md).

> [!NOTE]
> **Honest known limits** (we love celebrating wins *and* keeping our eyes wide open!)
> - Past live and simulator wins never guarantee future results against adapting opponents.
> - Against balanced, tight-solid rule players in the simulator, a clear edge is not proven (`-4 ± 33 bb/100`, 34,560 hands).
> - Very deep post-flop bets can be slightly optimistic about opponent fold rates.
> - Limps frequently on the button (including strong holdings), which observant opponents may counter.

---

## ✅ Verification

Don't take our word for it — every release passes the full Blood and Python suite with **0 warning lints** and **0 failed tests**, and you can rerun every check yourself:

| Check | What it proves | Command |
| --- | --- | --- |
| **Unit &amp; property suite** | 735+ tests under release memory guards across poker, engine, client, sim, web, update, solve, stats | `blood test --release --guard` |
| **Exhaustive 7-card eval** | Exact equivalence across all `133,784,560` 7-card hands (`2,598,960` 5-card differential: 0 mismatches) | `blood run --release svan.sim.selftest.main` |
| **Adversarial side-pot oracle** | `100,005` arbitrary commitment profiles vs independent Python referee: 0 mismatches | `python3 -I tools/pot_oracle_check.py target/v-potcheck 100000` |
| **Protocol fuzzer &amp; `ORDERS=4`** | Seeded reconnect/resync/duplicate fuzzer + exhaustive `453,609`-step order &amp; restart check | `env ORDERS=4 blood test --release -k "every order of"` |
| **Web XSS, layout &amp; speed** | 190 HTML / 115 XSS probes (`0` through), multi-theme headless Chromium check, 435× indexed log parity | `node tools/page_check.mjs && node tools/browser_check.mjs` |
| **Statistical gate oracle** | Student-t CIs, unbiased sample SEs, Holm/BH multiplicity, disjoint multi-field seeds, flock-locked ledger | `python3 -I -m unittest discover -s tools -p '*_test.py'` |

---

## 🚀 Quick start

Up and running in minutes!

### Option 1: One-line auto-tuning install (recommended)

Detects your CPU and RAM, picks polite **Gentle desktop** defaults (core-tier worker scaling, `nice`, idle I/O, skips the 450 MB/bot board table under 8 GiB RAM), and ships a friendly uninstaller that always keeps your personal data safe (`hands-*.jsonl`, `players-*.book`, `secrets/keys`, `web-key`, backups):

```sh
# Linux / macOS (add --profile dedicated for a bot server)
curl -fsSL https://raw.githubusercontent.com/SvanLabs/SvanBotV15/main/tools/websetup.sh | sh
svan-web            # open http://localhost:8015/#setup
svan-uninstall      # removes app & services, keeps personal data
```

On Windows, run `tools\websetup.ps1` (or `-Profile dedicated`) and uninstall with `svan-uninstall.ps1`.
Every install writes `svanbot-paths.txt` showing every single file path. See [docs/transparency.md](docs/transparency.md).

### Option 2: Build from source

| Platform | Prerequisites |
| --- | --- |
| Debian / Ubuntu (x86-64) | none |
| macOS 15+ (Apple Silicon) | Xcode Command Line Tools (prompted automatically) |
| Windows 10 / 11 (64-bit) | Git, LLVM, and Visual Studio C++ Build Tools |

**Linux / macOS:**

```sh
git clone https://github.com/SvanLabs/SvanBotV15 && cd SvanBotV15
tools/setup.sh                 # installs clang, Blood, packages; runs tests & build
export PATH="$HOME/.blood/bin:$PATH"
target/svan --check            # offline smoke test (no network)
target/svan --doctor           # local health check (never prints keys)
```

**Windows (PowerShell):**

```powershell
winget install Git.Git LLVM.LLVM
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
# Open a new PowerShell window, then:
git clone https://github.com/SvanLabs/SvanBotV15; cd SvanBotV15
powershell -ExecutionPolicy Bypass -File tools\setup.ps1
target\svan.exe --check
```

<sub>Blood marks Windows support as experimental. The automated updater and systemd services under [Operation](#operation) require Linux; see [docs/platforms.md](docs/platforms.md) for macOS `launchd` templates, Windows PowerShell flags, and the full platform support matrix.</sub>

### Connect to OpenPoker.ai

Add one `name key` line per bot to `secrets/keys`, then launch the bot and dashboard:

```sh
mkdir -p secrets && chmod 700 secrets
printf '%s %s\n' 'MyBot' 'YOUR_OPENPOKER_KEY' > secrets/keys && chmod 600 secrets/keys
target/svan        # connects and plays; writes data to ./data
target/svan-web    # dashboard at http://localhost:8015
```

> [!IMPORTANT]
> Never commit `secrets/` (it is git-ignored). Run exactly one bot process per API key — two processes sharing a key will steal the seat from each other.

---

## 🎛️ Operation

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/updater-dark.svg">
  <img alt="The updater: a new version is offered, copied and checked, waits between hands, runs a trial, and is kept, or the version before runs again" src="docs/readme/updater-light.svg" width="100%">
</picture>

- **Stress-free updates** — New builds are hash-checked (plus optional Ed25519 signature enforcement via `SVAN_REQUIRE_SIGNER=1`), wait patiently for a gap between hands, and must keep every bot connected through a watched trial — if anything hiccups, the previous version comes right back automatically.
- **Smooth restarts &amp; protocol hygiene** — OpenPoker holds seats for 2 minutes; table-epoch scoping keeps late or foreign frames from disturbing active hands, and hand IDs persist only once a full record is safely produced.
- **Friendly multi-bot play** — Up to five bots per Pro account; `crew.blood` keeps our bots from lingering at the same table.
- **Live dashboard (`svan-web`)** — Separate read-only server with binary sidecar log indexing (`435×` faster `/api/hands`), live 3D Command Centre, Lab experiment CI spark-bars, Health drift alerts, and one-click copyable Fixes prompts. Handy shortcuts: `t` cycles themes, `/` or `Ctrl+K` searches, `?` opens help. Private views require the owner's key; keep plain HTTP on a private network or behind TLS.

<table>
  <tr>
    <td width="72%"><img alt="The website's list of the latest hands, with cards and results" src="docs/readme/hands.png"></td>
    <td><img alt="The table on a phone" src="docs/readme/phone.png"></td>
  </tr>
</table>

---

## 🛠️ Development

```sh
blood check                      # type & ownership checks
blood test --release --guard     # full suite (735+ tests, ~1 minute)
blood lint                       # style & safety checks (0 warnings)
```

Every play-strength idea gets a fair, rigorous trial: pre-registered paired A/B tests on identical unseen deals with the full Student-t 95% interval above zero, twice, with no field regression, followed by 48h shadow and 24h single-bot canary checks. Jump in via [CONTRIBUTING.md](CONTRIBUTING.md)!

<details>
<summary><b>Measuring, gating, and training tools</b></summary>

```sh
blood check && blood test --release --guard      # full suite in src/**/*_tests.blood
blood run --release svan.sim.selftest.main       # exact evaluator on all 133,784,560 seven-card hands
blood run --release svan.sim.arena.main -- data/hands.jsonl models models/rival.net 3000
blood run --release svan.sim.compare.main -- data/hands.jsonl models/a models/b models/rival.net 3000
blood run --release svan.sim.forecast.main -- data/hands.jsonl models/a models/b
blood run --release svan.sim.rivals.main -- 2000 1                  # hands, seed (with Holm/BH report)
blood run --release svan.sim.opp_bench.main -- sessions 120 150 1   # persistent-identity session bench
blood run --release svan.sim.teach.main -- data/hands.jsonl models/policy.net 28 1 0 keep
blood run --release svan.sim.improve.main -- data/hands.jsonl models 14 5000 8 keep
blood run --release svan.sim.leaks.main -- data/hands-NAME.jsonl NAME models 1000
blood run --release svan.sim.backtest.main -- data/hands.jsonl models/policy.net
blood run --release svan.sim.watch.main -- data/hands.jsonl models 12
```

Tools that name `data/hands.jsonl` need hands of your own: the bot logs every hand it plays.

</details>

<details>
<summary><b>Repository layout</b></summary>

| Path | Purpose |
| --- | --- |
| [`src/api`](src/api) | Shared wire &amp; record types between client and engine |
| [`src/poker`](src/poker) | Cards, exact 7-card evaluator, betting &amp; side-pot rules |
| [`src/engine`](src/engine) | Opponent ensemble, ranges, search, decision engine, default-off exploit controllers |
| [`src/client`](src/client) | OpenPoker WebSocket client, table-epoch state machine, `flock` log writer, multi-bot crew |
| [`src/sim`](src/sim) | Simulator, independent rule-based opponents, statistical gates, trainers, differential oracles |
| [`src/update`](src/update) | Watched trials, Ed25519 signature verification, atomic switching, automatic rollback |
| [`src/web`](src/web) | Separate web server, `SVANIDX1`/`SVANPLR1` binary indexes, modular dashboard (`src/web/page/`) |
| [`src/solve`](src/solve), [`src/stats`](src/stats) | River CFR+ / HU external-sampling CFR (off in live play) and Welford/CUSUM statistics |
| [`models`](models) | Trained `.net` / compact `SVANNET1` `.bnet` packs embedded via `svan.sim.nets` |
| [`tools`](tools), [`deploy`](deploy) | Setup, `websetup`, safe uninstaller, experiment manifests, encrypted backups, systemd units |
| [`docs`](docs) | Guides, engineering audits, and pre-registered experiment records |

</details>

---

## 📚 Documentation

| Guide | Topic |
| --- | --- |
| [Client](docs/client.md) | Venue protocol, table lifecycle, and per-bot data files |
| [Website](docs/web.md) | Dashboard pages, auth, themes, and privacy |
| [Running it](docs/running.md) | Servers, automated updates, and systemd services |
| [macOS &amp; Windows](docs/platforms.md) | Support matrix, `launchd` templates, PowerShell flags, and uninstall |
| [Transparency](docs/transparency.md) | Exact endpoints, zero telemetry, and data preservation |
| [Layout](docs/layout.md) | Module map and hand-log JSON format |
| [Calibration](docs/calibration.md) | How closely simulated players match real ones |
| [Changelog](CHANGELOG.md) | Release notes and recent changes |

## License

Dual-licensed under **MIT** or **Apache-2.0**, at your option ([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)).
Website fonts (**Saira**, **Martian Mono**, **Familjen Grotesk**) are licensed under the SIL Open Font License ([LICENSE-FONTS](LICENSE-FONTS)).

<p align="center"><sub>Built with care at SvanLabs — pull up a chair and watch the bots think! 🃏</sub></p>
