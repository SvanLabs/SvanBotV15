# The nets

Which nets the bots use, what they learned from and how they did. `tools/build_nets.py check`, part of
`tools/validate.sh`, fails when a net in `models/` and its row here don't belong together. So a new net
needs its row changed in the same pull request. `svan.sim.teach` writes the facts beside each net it
teaches, in `<net>.from`.

The six nets for opponents have learned from hands up to 2026-12-30 06:00 UTC. `tools/teach_nets.py` reads that time: it
teaches them the hands since then, examines them on the newest and leaves a verdict here. Its `take` puts them into `models/`.
`tools/retrain.sh` accepts `LARGE_RAISE_WEIGHT`/`LARGE_RAISE_X8` (defaults 1) to oversample `own.net` lessons that are
shoves or raises of at least that multiple of the pot; `tools/teach_nets.py` passes the same options to `svan.sim.teach`.
Defaults leave the training math unchanged; a value above 1 is an experiment, not a default.

| File | SHA-256 begins | Job | In use since | Learned from | Passes | Seed |
|---|---|---|---|---|---|---|
| `policy.net` | `71f6995869d0` | Opponents, 1 of 6 | 2026-12-31 (#266) | Hands B | 16 | 51 |
| `policy-2.net` | `ee6af7543220` | Opponents, 2 of 6 | 2026-12-31 (#266) | Hands B | 16 | 52 |
| `policy-3.net` | `ce789db259ad` | Opponents, 3 of 6 | 2026-12-31 (#266) | Hands B | 16 | 53 |
| `policy-4.net` | `c6058e9316a5` | Opponents, 4 of 6 | 2026-12-31 (#266) | Hands B | 16 | 54 |
| `policy-5.net` | `2d5abacaa66f` | Opponents, 5 of 6 | 2026-12-31 (#266) | Hands B | 16 | 55 |
| `policy-6.net` | `0ecf300341bd` | Opponents, 6 of 6 | 2026-12-31 (#266) | Hands B | 16 | 56 |
| `own.net` | `0aad8de050ef` | Our later moves in an imagined hand | 2026-12-31 (TKT-0170) | Tables it played (aggressor-aware company) | 4 rounds | not noted |
| `rival.net` | `ffc8fc02175e` | Players in the simulator. Never in the bots | 2026-12-27 | Half of an early file | not noted | not noted |

All have the same shape: 64 numbers in, layers of 64 and 48, 192 numbers out (16 traits), 16,688 weights. The file is
one weight a line, so its size says nothing about memory: a net takes 65 KB there. Older 12-trait nets are still read and padded.

- **Hands A**: 67,369 hands, seasons 18 and 19 added to the first file (SHA-256 begins `131cbf5d0cb1`). Learned from
  62,339; the 5,030 newest were kept for the exam.
- **Hands B**: 87,124 whole hands, seasons 18 to 20 through 2026-12-30 06:00 UTC (15,383 + 16,947 + 54,794), taught with `GUESSES=128`, log-pot loss weighting `1 + 0.05*log2(1+pot/bb)` and recency weighting (gain 0.3, half-life 20,000 hands). Learned from 82,094; the 5,030 newest (2026-12-29 13:01 to 2026-12-30 06:00 UTC) were kept for the exam.
- **`own.net`** went on from the net before it: 7 rounds of 3,000 tables, 12 passes each, a quarter of the
  tables with rule players, mostly maniacs. Its opponent was the one net in use then. Stacks and habits came
  from 41,639 hands (`cd2884b4b91e`).
- **`rival.net`** learned from half of the hands so that the simulator's players aren't the ones the engine believes in.

## Exams and games

± and brackets are 95%.

| Net | Measured | Result |
|---|---|---|
| Six for opponents | Foreseeing play, 5,030 unseen hands, each player known, against the one net before | +0.190 ± 0.018 nats a hand |
| Six for opponents (v2) | Foreseeing play on 5,030 unseen Season 20 hands, against the six nets before, by habits | +0.573 ± 0.035 nats a hand |
| | The same, knowing the person | +0.335 ± 0.026 nats a hand |
| | `svan.sim.fit`, 5,030 unseen Season 20 hands: mean frequency distance | 1.263 points (< 1.5 target; no OFF rows on postflop fold/c-bet) |
| | Gauntlet (absolute, seeds 12345 and 67890, 7,500 hands each) | PASS: overall +876 and +763 bb/100; every field positive, no field CI below 0 |
| | The same on 15,253 hands of season 17, which they never saw | +0.197 ± 0.012 |
| | Simulator, 36,000 tables | +6.9 chips a table (-5.0 to 18.7), not proven |
| | With each player's own habits (#86), full thinking, bb/100: folders, maniacs, mixed, balanced | +852 ± 260, +658 ± 223, +626 ± 214, +98 ± 54 |
| `own.net` | Simulator, 36,000 tables, against the one before | +9.9 chips a table (0.3 to 19.5) |
| | Again on 72,000 fresh tables | +4.5 (-2.1 to 11.0), not confirmed. It stays |

## Against plain counting

`svan.sim.plain`, 28 December 2026: baselines that learned from the same 62,339 hands (594,706 actions) as the six nets, all examined
on 7,863 hands of season 20 played after the last of those. Nats a hand, all opponents' actions together; a smaller loss is better.
The baselines' settings were chosen on 5,030 other hands.

| What foresees | Loss a hand | The nets by habits lead by | Knowing the person they lead by |
|---|---|---|---|
| The six nets, knowing the person | 7.32 | | |
| The six nets, by habits alone | 7.59 | | |
| A straight line on the net's inputs, corrected by each person's own counts | 8.24 | 0.65 ± 0.04 | 0.91 ± 0.03 |
| The same without own counts | 8.70 | 1.11 ± 0.04 | 1.37 ± 0.04 |
| A table by street, raises, price and two habits, corrected by own counts | 8.84 | 1.26 ± 0.05 | 1.52 ± 0.04 |
| The same without own counts | 9.74 | 2.15 ± 0.05 | 2.41 ± 0.05 |
| Always the average of what is allowed | 11.53 | 3.95 ± 0.11 | 4.21 ± 0.11 |

They lead in every kind of spot. Part of it is that the nets go by the cards a player may hold, given what they did earlier in the
hand; the baselines only see the spot. The intervals take hands as independent, though a table's hands hang together a little.
This is about foreseeing, not about chips: better forecasts did not always win more.

## Tried and not used

| What | Result |
|---|---|
| Opponent nets twice as wide | Foresee better (+0.060 ± 0.028 nats a hand), play -51 ± 86 bb/100, think 1.6 times as long |
| `own.net` taught against the six nets, 60 rounds of 6,000 tables | +9.8 chips a table (-2.3 to 21.9), 24,000 tables |

## Taught on by `tools/teach_nets.py`

| Taught | Learned from | Exam | Nats a hand against the ones in use | Verdict |
|---|---|---|---|---|
| 2026-12-28 | 5418, 2026-12-27 17:36 to 2026-12-28 04:49 | 1805, to 2026-12-28 10:04 | +0.019 ± 0.010 | better; dropped after 48,000 tables: -6.5 (-20.8 to 7.9) and -20.6 (-34.6 to -6.6) chips a table |
