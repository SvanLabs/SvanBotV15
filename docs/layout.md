# Layout

| Path | Namespace | Owns |
|---|---|---|
| `src/api` | `svan.api` | Types shared by the client and the engine |
| `src/poker` | `svan.poker` | Cards, hand evaluator, betting rules |
| `src/engine` | `svan.engine` | Opponent model, ranges, decisions |
| `src/sim` | `svan.sim` | Simulator, opponents, benchmarks, training |
| `src/client` | `svan.client` | OpenPoker: socket, messages, table state, and `crew.blood`, which decides which bots may play |
| `src/main.blood` | `svan` | Start-up of the bot: reads the keys file and starts one client per bot |
| `src/solve` | `svan.solve` | River CFR+ (`cfr.blood`, `river.blood`), heads-up external-sampling CFR (`escfr.blood`), turn stub (`turn.blood`), and speed check `speed.blood`. Off in live play (`Brain.count = false`); `solve_river` currently loses chips against the soft field (diagnosed in M3) |
| `src/stats` | `svan.stats` | Means, intervals, Welford/EWMA/CUSUM and win rates, for `svan.sim.results` and `svan.web.drift` |
| `src/update` | `svan.update` | The updater: versions on disk, a watched trial, the way back |
| `src/web` | `svan.web` | The website: a separate program that reads the client's files (`docs/web.md`) |

The client calls the engine through two functions:

- `svan.engine.Engine.decide(mut e, spot: svan.api.Spot) -> svan.api.Move`
- `svan.engine.Engine.learn(mut e, hand: svan.api.Record)` after every hand

Hands are stored one per line as JSON:
`{"deal":{"btn":0,"seats":[[seat,"name",stack,blind],..]},"bb":20,"b":"Td2s6d3hAs","a":[[seat,"r",added],..],"cuts":[8,12,14],"sd":{"1":"KhAc"},"won":[1]}`.
`a` lists actions with the chips they added (`f` fold, `x` check, `c` call, `r` raise or bet, `a` all-in).
Stacks in `deal` are after the blind went in; `Player.stack` is before.
`t` (when it ended, Unix ms), `id` (the venue's hand number), `v` (our version that played it), `h` (our cards) and `net` (our result) are optional.
`cuts` says how many actions came before the flop, turn and river.
`won` lists the seats that won chips.

Secrets never go in this repository. Run one bot per API key. Bots never share cards, hands in progress or seats.
