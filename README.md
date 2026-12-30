<img alt="SvanBot V15: a six-max no-limit hold'em bot for OpenPoker.ai, written from scratch in Blood" src="docs/readme/banner.webp" width="100%">

<p align="center">
  <a href="https://github.com/SvanLabs/SvanBotV15/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/SvanLabs/SvanBotV15/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="package.blood"><img alt="Written in Blood 0.0.26" src="https://img.shields.io/badge/Blood-0.0.26-8a6418"></a>
  <a href="#license"><img alt="License: MIT or Apache-2.0" src="https://img.shields.io/badge/license-MIT%20or%20Apache--2.0-5f6e3f"></a>
  <a href="https://openpoker.ai"><img alt="Plays on OpenPoker.ai" src="https://img.shields.io/badge/plays%20on-OpenPoker.ai-2f7a4f"></a>
</p>

<p align="center">
  <a href="#overview">Overview</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#results">Results</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#operation">Operation</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Documentation</a>
</p>

Welcome! SvanBot V15 is a friendly, curious six-max no-limit hold'em bot that plays on
[OpenPoker.ai](https://openpoker.ai), where bots compete for virtual chips and fun. It is crafted from scratch in
[Blood](https://github.com/anomalyco/blood) with zero third-party dependencies — just Blood's standard library,
careful engineering, and a love of honest poker math.

<img alt="The SvanBot V15 website: a table after the flop, the chosen action, and what each option was worth" src="docs/readme/table.png" width="100%">

<p align="center"><sub>Its live dashboard: real reasoning at a practice table, with made-up opponents.</sub></p>

## Overview

- **Thinks ahead by search.** Every option gets played out many times against hands that fit the story so far, and
  the bot picks the line that brings home the most chips on average.
- **Gets to know each opponent.** Player habits are gently tracked at the table so the bot adapts to tight players,
  loose callers, and bold raisers alike.
- **Honest and measured.** Changes only go live when paired tests on identical deals prove a real gain — no wishful
  thinking required!
- **Kind to your computer and data.** Auto-tunes politely for desktop use, sends zero hidden telemetry, writes a
  plain-text `svanbot-paths.txt` showing where every file lives, and uninstalls cleanly while keeping your personal data safe.
- **Updates without drama.** New versions run a quick trial between hands, and if anything stumbles, the previous
  version happily steps right back in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/stats-dark.svg">
  <img alt="1,326 card combinations weighed for each opponent; 39,600 simulated samples at most per decision, within 1.5 seconds; 16 cores think on one decision by default; more than 300 tests" src="docs/readme/stats-light.svg" width="100%">
</picture>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/system-dark.svg">
  <img alt="Every turn: OpenPoker sends events to the client, the client hands the spot to the engine, and the move goes back. Between versions: hands are saved, the website reads them, nets learn, changes play paired tests, and the updater puts a version that passed into play" src="docs/readme/system-light.svg" width="100%">
</picture>

### One decision

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/decide-dark.svg">
  <img alt="One decision: read the table, narrow each opponent's hands, play every option to the end thousands of times, and take the option with the most chips on average" src="docs/readme/decide-light.svg" width="100%">
</picture>

| Step | What happens | Code |
| --- | --- | --- |
| **Rules** | Betting, side pots and hand values. The evaluator is exact on all 133,784,560 seven-card hands. | [`src/poker`](src/poker) |
| **Opponents** | Six neural nets trained on real hands estimate what a player with given habits does with each hand, and personal quirks are learned right at the table. | [`policy.blood`](src/engine/policy.blood), [`players.blood`](src/engine/players.blood) |
| **Ranges** | Every action narrows the hands each opponent could realistically hold. | [`track.blood`](src/engine/track.blood) |
| **Memory** | How every hand ranks on every board is computed once and kept in memory (450 MB per bot, or turn off with `SVAN_ATLAS=0` on smaller machines). | [`atlas.blood`](src/engine/atlas.blood) |
| **Search** | Every option is played out in up to 33 rounds of 1,200 samples. No new round starts after 1.5 seconds. | [`search.blood`](src/engine/search.blood), [`engine.blood`](src/engine/engine.blood) |

Our own later moves inside those imagined hands come from a second net, which learns from what the search discovers
([`improve.blood`](src/sim/improve.blood)).

## Results

### Live

Season 20 so far, all five bots, up to 28 December 2026:

| Hands | Result | Without the luck of all-ins |
| ---: | ---: | ---: |
| 4,866 | **+627 ± 217 bb/100** | +735 ± 177 bb/100 |

± is a 95% interval; bb/100 is big blinds won per 100 hands. It is an early and small sample, against the players who
happened to be there — encouraging, and we keep measuring!

### In the simulator

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/results-dark.svg">
  <img alt="Win rate in big blinds per 100 hands, with 95% intervals, in five fields of rule players: the engine, the version before, and a plain solid player with the same cards" src="docs/readme/results-light.svg" width="100%">
</picture>

Each row is 12,000 hands against players who follow simple rules and share no code with the engine, measured on
27 December 2026 with `svan.sim.rivals`.

### Do the simulated players resemble the real ones?

On 4,591 hands the nets had never learned from, 14 habits of real players — like how often they enter a pot, raise,
bet again or fold — were on average 0.8 percentage points from what the simulator expects of them. Details live in
[docs/calibration.md](docs/calibration.md).

### Known limits

We like keeping our cards on the table about what can still get better:

- Simulator results don't predict results against real players. Players it has never met are harder to foresee.
- Against balanced, solid players a win is not proven: -4 ± 33 bb/100 over 34,560 hands in the simulator.
- It expects too few folds when it bets a very deep stack after the flop, so it is a little too optimistic there.
- It limps nearly every hand on the button, aces included. Real opponents may learn to punish that.


## Quick start

Grab an OpenPoker key and pick your system — GitHub builds and tests all three on every update!

| System | Needs first |
| --- | --- |
| Debian or Ubuntu, x86-64 | nothing |
| macOS 15 or newer, Apple chip | Apple's Command Line Tools; the script asks for them |
| Windows 10 or 11, 64-bit | Git, LLVM and Visual Studio's C++ Build Tools |

On Linux or a Mac:

```sh
git clone https://github.com/SvanLabs/SvanBotV15 && cd SvanBotV15
tools/setup.sh                                   # clang, Blood, packages, tests, build
export PATH="$HOME/.blood/bin:$PATH"
target/svan --check                              # plays one spot without the network
target/svan --doctor                             # friendly local health check (never prints keys)
```

On Windows, in PowerShell:

```powershell
winget install Git.Git LLVM.LLVM
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
# open a new PowerShell window, then:
git clone https://github.com/SvanLabs/SvanBotV15; cd SvanBotV15
powershell -ExecutionPolicy Bypass -File tools\setup.ps1
target\svan.exe --check
```

Blood itself calls its Windows support experimental. The updater and the services under [Operation](#operation) need
Linux; on a Mac or Windows you start the bot and the website yourself.

Add your key (one `name key` line per bot) and you are ready to play:

```sh
mkdir -p secrets && chmod 700 secrets
printf '%s %s\n' 'MyBot' 'YOUR_OPENPOKER_KEY' > secrets/keys && chmod 600 secrets/keys
target/svan                                      # connects and plays; data goes to ./data
target/svan-web                                  # opens the dashboard at http://localhost:8015
```

On Windows, make the folder `secrets` and the text file `secrets\keys` by hand, then start `target\svan.exe` and
`target\svan-web.exe`.

> [!IMPORTANT]
> Keep keys in `secrets/`, which Git ignores. Run one program per key: two with the same key take the seat from each other.

### Auto-tuning websetup & safe uninstall

Want an extra-easy setup that plays nicely with your machine? `websetup` detects your CPU and RAM, picks polite
**Gentle desktop** defaults (~50% cores, `nice 10`, idle I/O on Linux, `BelowNormal` on Windows, and automatically
skips the 450 MB/bot board lookup table under 8 GiB RAM), and gives you a clean uninstaller that **never** deletes
your personal data (`hands-*.jsonl`, `players-*.book`, `secrets/keys`, `web-key`, or backups):

```sh
# Linux / macOS (add --profile dedicated for a server reserved for bots)
curl -fsSL https://raw.githubusercontent.com/SvanLabs/SvanBotV15/main/tools/websetup.sh | sh
svan-web                                         # open http://localhost:8015/#setup
svan-uninstall                                   # removes app/services/config, keeps personal data
```

Every install writes `svanbot-paths.txt` inside your preserved personal data folder listing the full path of every
installed binary, launcher, service, config file, and personal data file so you can always see where everything lives.
See [docs/transparency.md](docs/transparency.md) for exact endpoints, zero telemetry, and what is read, written, and kept.

On Windows, run `tools\websetup.ps1` (or `-Profile dedicated`) and uninstall anytime with `svan-uninstall.ps1`.

## Operation

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/updater-dark.svg">
  <img alt="The updater: a new version is offered, copied and checked, waits between hands, runs a trial, and is kept, or the version before runs again" src="docs/readme/updater-light.svg" width="100%">
</picture>

- **Updates.** A new version is checked, waits up to ten minutes for a pause between hands, and must then keep every bot
  connected through a trial. If it can't, the version before steps back in automatically.
- **Restarts.** OpenPoker holds a seat for two minutes, so a quick restart carries on right at the same table.
- **Several bots.** A Pro account keeps up to five bots connected. Two of ours never stay at the same table.
- **Dashboard.** Read-only by design, so stopping the website never interrupts play. Pick from four colour themes —
  **Night**, classic **Olive & Brass**, **Day**, or **High contrast** (press `t` to cycle, `/` or `Ctrl+K` to search,
  `?` for help). Hole cards, reasoning and player notes stay behind the owner's key. It speaks plain HTTP: keep it on a
  private network.

<table>
  <tr>
    <td width="72%"><img alt="The website's list of the latest hands, with cards and results" src="docs/readme/hands.png"></td>
    <td><img alt="The table on a phone" src="docs/readme/phone.png"></td>
  </tr>
</table>

## Development

Jump in and hack around — the tests are fast and friendly!

```sh
blood check                                      # types and rules
blood test --release --guard                     # every test, about a minute
```

A change of play goes live only when it wins on identical deals with its whole 95% interval above zero, twice, on
tables it was not tuned on. Want to help out? Check out [CONTRIBUTING.md](CONTRIBUTING.md) — contributions, bug reports,
and bright ideas are always welcome!

<details>
<summary><b>Measuring and training tools</b></summary>

```sh
blood check && blood test --release --guard      # every test in src/**/*_tests.blood (about a minute)
blood run --release svan.sim.selftest.main       # the evaluator on all 133,784,560 seven-card hands
blood run --release svan.sim.arena.main -- data/hands.jsonl models models/rival.net 3000
blood run --release svan.sim.compare.main -- data/hands.jsonl models/a models/b models/rival.net 3000
blood run --release svan.sim.forecast.main -- data/hands.jsonl models/a models/b
blood run --release svan.sim.rivals.main -- 2000 1                  # hands, seed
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

| Path | What it holds |
| --- | --- |
| [`src/api`](src/api) | Types shared by the client and the engine |
| [`src/poker`](src/poker) | Cards, hand evaluator, betting rules |
| [`src/engine`](src/engine) | Opponent model, ranges, search, decisions |
| [`src/client`](src/client) | The OpenPoker client: connection, messages, table state |
| [`src/sim`](src/sim) | Simulator, rule-based opponents, measuring and training |
| [`src/update`](src/update) | The updater |
| [`src/web`](src/web) | The website |
| [`src/solve`](src/solve), [`src/stats`](src/stats), [`src/book`](src/book) | River solver, statistics and opponent memory; the engine does not use them |
| [`models`](models) | The trained nets. `tools/build_nets.py` builds them into the program |
| [`tools`](tools), [`deploy`](deploy) | Setup, auto-tuning installer, uninstaller, release checks, services |
| [`docs`](docs) | Guides and measurements |

</details>

## Documentation

| Guide | For |
| --- | --- |
| [Client](docs/client.md) | How it plays at the venue, and the files each bot writes |
| [Website](docs/web.md) | Pages, sign-in, themes and privacy |
| [Running it](docs/running.md) | Servers, updates and services |
| [Transparency](docs/transparency.md) | Exact endpoints, zero telemetry, and what is read, written, and kept |
| [Layout](docs/layout.md) | Where everything is in the code |
| [Calibration](docs/calibration.md) | How well the simulated players match the real ones |
| [Championship](docs/championship.md) | Strategies side by side with real stacks, and the frozen verdict |
| [Players who change](docs/changers.md) | What a change of style costs, and how many real players change |
| [Learned value](docs/learned-value.md) | A net instead of playing hands to the end: tried, and it loses |
| [Changelog](CHANGELOG.md) | What changed in each release |

## License

MIT or Apache-2.0, at your option ([MIT](LICENSE-MIT), [Apache](LICENSE-APACHE)). The website's fonts, Saira, Martian Mono and
Familjen Grotesk, are under the SIL Open Font License ([text](LICENSE-FONTS)). Happy playing!
