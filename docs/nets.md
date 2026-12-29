# The nets

Which nets the bots use, what they learned from and how they did. `tools/build_nets.py check`, part of
`tools/validate.sh`, fails when a net in `models/` and its row here don't belong together. So a new net
needs its row changed in the same pull request. `svan.sim.teach` writes the facts beside each net it
teaches, in `<net>.from`.

The six nets for opponents have learned from hands up to 2026-12-27 09:44 UTC. `tools/teach_nets.py` reads that time: it
teaches them the hands since then, examines them on the newest and leaves a verdict here. Its `take` puts them into `models/`.

| File | SHA-256 begins | Job | In use since | Learned from | Passes | Seed |
|---|---|---|---|---|---|---|
| `policy.net` | `38816700d372` | Opponents, 1 of 6 | 2026-12-28 (#86) | Hands A | 28 | 51 |
| `policy-2.net` | `2e9235f60cea` | Opponents, 2 of 6 | 2026-12-28 (#86) | Hands A | 28 | 52 |
| `policy-3.net` | `0984f8823ca3` | Opponents, 3 of 6 | 2026-12-28 (#86) | Hands A | 28 | 53 |
| `policy-4.net` | `297c3c85765d` | Opponents, 4 of 6 | 2026-12-28 (#86) | Hands A | 28 | 54 |
| `policy-5.net` | `a7aac22f94a2` | Opponents, 5 of 6 | 2026-12-28 (#86) | Hands A | 28 | 55 |
| `policy-6.net` | `fb087e59f3da` | Opponents, 6 of 6 | 2026-12-28 (#86) | Hands A | 28 | 56 |
| `own.net` | `d0065013f87a` | Our later moves in an imagined hand | 2026-12-27 (#45) | Tables it played | 7 rounds | not noted |
| `rival.net` | `ffc8fc02175e` | Players in the simulator. Never in the bots | 2026-12-27 | Half of an early file | not noted | not noted |

All have the same shape: 64 numbers in, layers of 64 and 48, 128 numbers out, 13,552 weights. The file is
one weight a line, so its size says nothing about memory: a net takes 53 KB there.

- **Hands A**: 67,369 hands, seasons 18 and 19 added to the first file (SHA-256 begins `131cbf5d0cb1`). Learned from
  62,339; the 5,030 newest were kept for the exam.
- **`own.net`** went on from the net before it: 7 rounds of 3,000 tables, 12 passes each, a quarter of the
  tables with rule players, mostly maniacs. Its opponent was the one net in use then. Stacks and habits came
  from 41,639 hands (`cd2884b4b91e`).
- **`rival.net`** learned from half of the hands so that the simulator's players aren't the ones the engine believes in.

## Exams and games

± and brackets are 95%.

| Net | Measured | Result |
|---|---|---|
| Six for opponents | Foreseeing play, 5,030 unseen hands, each player known, against the one net before | +0.190 ± 0.018 nats a hand |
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
