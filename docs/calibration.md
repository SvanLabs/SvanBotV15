# Do the simulated players resemble the real field?

Yes for players it has met, as far as 4,591 hands can tell. For players it has never met there is too little to say.
Measured on 28 December 2026 with `svan.sim.fit`:

```sh
blood run --release svan.sim.fit.main -- hands.jsonl models 4591
```

- **What is compared.** At every decision of a real hand: what the opponent net in the simulator expects of a player with
  those habits, against what the player did. So the simulator is judged in the spots real play leads to.
- **Unseen in time.** The nets learned from hands up to 27 December, 09:44 UTC. All 4,591 hands (season 20) are later. The habits of
  a player are those counted before each hand.
- **Unseen by person.** The second table holds only players who are in none of the earlier hands.
- **Margins** are 95%, with one player as one sample, since a player's decisions hang together. Our own bots are left out.
- **Verdict.** OFF: more than 3 points apart and outside the margin. Unsure: the margin is wider than 5 points. Too few: under 100 times.

## Everyone: 267 players in 4591 hands

| Habit | Seen | Simulated | Gap, points | Times | Verdict |
|---|---:|---:|---:|---:|---|
| enters an unraised pot (VPIP) | 40.3% | 40.6% | -0.2 ± 1.1 | 11,189 | fits |
| raises an unraised pot (PFR) | 28.5% | 28.5% | -0.0 ± 0.9 | 11,894 | fits |
| raises a raise (3-bet) | 4.8% | 4.9% | -0.1 ± 0.7 | 9,658 | fits |
| folds to a raise | 61.7% | 61.5% | +0.1 ± 1.3 | 9,658 | fits |
| folds to a 3-bet | 59.3% | 57.2% | +2.1 ± 2.3 | 2,609 | fits |
| raises a 3-bet (4-bet) | 5.3% | 6.4% | -1.2 ± 1.1 | 2,609 | fits |
| bets the flop after raising (c-bet) | 30.8% | 31.3% | -0.5 ± 2.3 | 1,923 | fits |
| bets the flop otherwise | 22.7% | 22.8% | -0.1 ± 1.8 | 3,477 | fits |
| folds to a flop bet | 45.4% | 45.6% | -0.3 ± 2.0 | 2,695 | fits |
| raises a flop bet | 16.3% | 14.7% | +1.7 ± 1.6 | 2,695 | fits |
| bets turn or river | 28.9% | 28.3% | +0.6 ± 1.5 | 6,300 | fits |
| folds to a turn bet | 39.2% | 37.3% | +1.9 ± 2.2 | 1,806 | fits |
| folds to a river bet | 38.2% | 37.3% | +0.9 ± 2.2 | 1,242 | fits |
| raises a turn or river bet | 12.7% | 10.9% | +1.8 ± 1.0 | 3,048 | fits |

Mean distance: 0.8 points.

## Players never met before: 19 players in 4591 hands

| Habit | Seen | Simulated | Gap, points | Times | Verdict |
|---|---:|---:|---:|---:|---|
| enters an unraised pot (VPIP) | 38.9% | 37.2% | +1.8 ± 4.0 | 601 | fits |
| raises an unraised pot (PFR) | 32.4% | 30.0% | +2.4 ± 3.8 | 638 | fits |
| raises a raise (3-bet) | 9.1% | 8.7% | +0.4 ± 3.4 | 460 | fits |
| folds to a raise | 66.1% | 66.3% | -0.2 ± 4.7 | 460 | fits |
| folds to a 3-bet | 47.3% | 51.3% | -4.0 ± 8.3 | 148 | unsure |
| raises a 3-bet (4-bet) | 14.2% | 9.3% | +4.9 ± 5.9 | 148 | unsure |
| bets the flop after raising (c-bet) | 47.3% | 39.7% | +7.5 ± 12.1 | 110 | unsure |
| bets the flop otherwise | 36.9% | 28.4% | +8.5 ± 9.4 | 149 | unsure |
| folds to a flop bet | 44.3% | 47.5% | -3.2 ± 3.9 | 131 | fits |
| raises a flop bet | 16.8% | 14.4% | +2.3 ± 5.7 | 131 | unsure |
| bets turn or river | 30.8% | 29.9% | +0.8 ± 5.0 | 247 | unsure |
| folds to a turn bet | 54.9% | 41.3% | +13.5 ± 10.6 | 82 | too few |
| folds to a river bet | 54.2% | 43.5% | +10.7 ± 13.5 | 59 | too few |
| raises a turn or river bet | 8.5% | 10.6% | -2.1 ± 4.6 | 141 | fits |

Mean distance: 4.5 points. They seem to fold more to bets on the turn and river, and to bet more, than the net expects,
but no habit has enough cases to say so.

## What this does not say

- How often hands reach a showdown is not measured by itself; it follows from the calls and folds above.
- Averages can fit while single spots do not. Known: big raises on the turn are folded to more often than expected.
- The fit is of single decisions, not of whole simulated hands.
