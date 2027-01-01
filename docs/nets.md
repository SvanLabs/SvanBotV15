# The nets

Which nets the bots use, what they learned from and how they did. `svan.sim.nets check` (and its kept
Python twin `tools/build_nets.py check`), part of `tools/validate.sh`, fails when a net in `models/` and its row here don't belong together. So a new net
needs its row changed in the same pull request. `svan.sim.teach` writes the facts beside each net it
teaches, in `<net>.from`.

The six nets for opponents have learned from hands up to 2026-12-30 06:00 UTC. `tools/teach_nets.py` reads that time: it
teaches them the hands since then, examines them on the newest and leaves a verdict here. Its `take` puts them into `models/`.
`tools/retrain.sh` accepts `LARGE_RAISE_WEIGHT`/`LARGE_RAISE_X8` (defaults 1) to oversample `own.net` lessons that are
shoves or raises of at least that multiple of the pot; `tools/teach_nets.py` passes the same options to `svan.sim.teach`.
Defaults leave the training math unchanged; a value above 1 is an experiment, not a default.

### Distillation from a stronger teacher (TKT-0223)

`svan.sim.improve` can distil a stronger teacher into `own.net` with soft targets: pass
`soft=<beta>` (for example `models,apart,count=1` as the teacher spec, where `count=1` enables the
exact river solver and `apart` uses all six opponent nets in turn), with optional `effort=boards,samples,runs`,
`seed=N`, `exam=N` (held-out teacher tables for nats/ECE), `out=PATH` (student net), and `report=PATH`
(deterministic provenance and held-out report). `count=1` is also a `svan.sim.compare` build token.
The generator is deterministic for fixed hands, teacher spec and seed (same net and report SHA-256 on rerun);
provenance records the teacher spec and SHA-256, hands SHA-256, data cutoff, beta, effort, seed and held-out
metrics. Default `svan.sim.improve` (no `soft=`) is unchanged.

Pre-registered experiment `distill-river-2027-01-01` (manifest `docs/experiments/manifests/distill-river-2027-01-01.json`,
ledger `docs/experiments/ledger.jsonl`, evidence `docs/experiments/evidence/distill-river-2027-01-01.txt`):
teacher `models,apart,count=1`, effort `24,320,6`, beta 2, 3 rounds x 300 tables, seed 20270101, 120 exam
tables (305 held-out turns). Training took 11 s CPU-only on the same 15,120-weight shape.
Held-out against the teacher: incumbent `own.net` nats 7.879, ECE 0.582, top agreement 67.9%; student
nats 3.121, ECE 0.318, top agreement 35.7%. Chip gate on 3,000 fresh tables: **-98.93 chips a table
(95% CI -140.35 to -57.51), Worse / FAIL**. Soft distillation lowered held-out cross-entropy and
calibration error but played far worse; closed negative with no model shipped.

### Data preprocessing and calibration challenger (TKT-0210)

`svan.sim.teach` adds default-off v2 data/calibration options keeping the exact 15,120-weight shape and
bit-identical default math: `robust=1` (median/IQR scaling on continuous slots, folded into Layer 1 on
save via `Policy.fold_affine`/`unfold_affine` with zero serve overhead), `hard=<weight>` (bounded NLL
reweighting), `replay=<share>` (evenly-spaced older hands mixed in `on` mode), and `temp=1` (reserves
the last 10% of training lines to fit post-hoc output temperature scaling via `Policy.scale_logits`).
`tools/teach_nets.py` forwards optional `ROBUST_SCALE`, `HARD_WEIGHT`, `REPLAY_SHARE`, and `TEMP_SCALE`
env vars. `svan.sim.forecast` reports 10-bin held-out ECE (per action and street) and Brier score.
Active v2 options and `cal_nll` are recorded in `<net>.from` without altering the 7 core provenance lines.

Pre-registered experiment `v2-data-calib-2027-01-01` (manifest `docs/experiments/manifests/v2-data-calib-2027-01-01.json`,
ledger `docs/experiments/ledger.jsonl`, evidence `docs/experiments/evidence/v2-data-calib-2027-01-01.txt`):
6 opponent nets trained on `data/hands.jsonl` (31,159 unique hands, 8 passes, seeds 61..66,
`robust=1 large=1.5 hard=1.3 temp=1`; `own.net` unchanged). Seed spread unseen nats/line: mean `-1.75405`,
sd `0.00437` (`T` in `[0.96, 1.00]`). Same-data, same-seed ablation (seed 61 vs vanilla default flags,
4,452 unseen hands): by habits alone **+0.052 ± 0.024 nats/hand** (ECE `0.0115` vs `0.0077`), knowing
the person `+0.009 ± 0.020` (ECE `0.0270` vs `0.0264`). Chip gate on 3,000 fresh tables against the
87k-trained incumbent: **+35.2 chips a table (95% CI -13.0 to +83.5), FAIL (not proven)**. Champion
stage skipped; no model shipped.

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

All have the same compact runtime shape: 64 numbers in, layers of 64 and 48, 160 numbers out (16 traits), 15,120 weights.
Legacy text `.net` files hold one weight a line (16,688 padded or older 12-trait 13,552) and are still read and remapped.

### Binary model packs (`SVANNET1`)

`svan.sim.nets` (Blood; `tools/build_nets.py` kept as its independent twin, both checked in `tools/validate.sh`) compiles the 7 live nets (`policy`, `policy-2`..`policy-6`, `own`) into canonical little-endian binary packs (`models/*.bnet`) and embeds them as `SVANNET1\n<base64>` in `src/engine/{learned,instinct,voices}.blood`.
Each `.bnet` file starts with a 64-byte header (`SVANNET1` magic, version `1`, dtype `f32` LE, shape `64/64/48/10/16`, `aux_dim=0`, `flags=0`, `meta_len <= 8192`, and SHA-256 over the payload), followed by UTF-8 `key=value\n` provenance (role `name`, `source_sha256`, and verified `.net.from` fields with no paths or player names) and `15,120` finite `f32` weights in action-major order.

At startup the client loads all 7 `.bnet` files atomically from `SVAN_MODELS` (default `models`).
If a pack is missing when `SVAN_MODELS` is unset, it uses the compiled-in embedded pack; if any file in an active pack is corrupt, truncated, mismatched on SHA-256 or role, or holds a non-finite weight, the whole pack falls back atomically to the embedded nets.
`svan --doctor` verifies the active pack in its `nets` check (and fails when an explicit `SVAN_MODELS` directory is incomplete or corrupt).
Live packs change only through a gated pull request and between-hands restart (`svan-update`); rollback restores the previous pack directory and identical decisions.
Measured on the 7 live nets (`SVANNET1` vs legacy text `.net`): binary packs shrink on disk from 1,346,165 B to 425,304 B (-68.4%), embedded `.blood` source shrinks from 1,463,567 B to 567,736 B (-61.2%), the `svan` binary shrinks from 4,381,080 B to 3,647,896 B (-16.7%), and `svan --check` median startup time moves from 562 ms to 511 ms (-9.1%).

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
