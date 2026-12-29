# The OpenPoker client

`blood run svan.main` (or `blood build svan.main -o svan`) starts one client per line of the keys
file. Without Pro only one of them plays: the first in the keys file that the venue takes. The
others rest (`src/client/crew.blood`). It reconnects, rejoins and moves to the next season by itself.
`svan --check` plays one spot without the network and exits 0 if the engine can play.

**Connecting a bot takes its seat from any other program using the same key.** Stop that one first.

| Variable | Meaning | Default |
|---|---|---|
| `SVAN_KEYS` | keys file, lines of `name key` (keep it mode 0600, outside git) | `secrets/keys` |
| `SVAN_DATA` | hand logs and website files | `data` |
| `SVAN_BUY_IN` | 1000 to 5000 chips | 5000 |
| `SVAN_URL`, `SVAN_API` | a stand-in server | OpenPoker |
| `SVAN_WORKERS` | cores that think about one decision together, 1 to 64 | 16 |
| `SVAN_LOCAL` | set to allow `ws://` and local addresses | unset |
| `SVAN_WIRE` | set to keep everything the venue sends in `<data>/wire-<bot>.log` | unset |

At the start these are checked (`settings.blood`). A keys line that cannot be used (no key, a name
or key already taken) is left out and a bad buy-in means 5000; both are noted and the bots play.
A bad `SVAN_URL` stops the program. Notes name line numbers, never what was typed.

It writes `<data>/hands-<bot>.jsonl` (format in `layout.md`), `<data>/decisions-<bot>.jsonl`,
`<data>/players-<bot>.book` and `<data>/live/<bot>.json` (mode 0600: it holds our hole cards). Keys
are never written or logged.

## How it is built

`session.blood` does no I/O: a message goes in, a list of things to do comes out, so
`session_tests.blood` can play any venue behaviour. `live.blood` is the only part with sockets.
`live_tests.blood` runs the whole client against a stand-in venue on the loopback address.

A hand's players, stacks and blinds are derived when asked for, from whatever has been seen of
each seat, because the venue does not list them when a hand starts. After a lost connection the
history is used only if it adds up to the pot; otherwise the bot checks or folds that hand.

Who was dealt in comes from the venue's table list. If it has not come by our turn, players the
action passed over, and blinds who paid nothing, are taken out. Heads-up the venue names the big
blind as the button.

While a resync answer is awaited (at most 20 seconds), messages about the hand wait, so that what
we missed comes first and nothing counts twice. A table with no hand for 90 seconds is asked for a
resync; without a new hand 50 seconds after the answer we leave and queue again.

A hand that ends while we are away, at a restart most often, is recorded and counted from the replayed
`hand_result`, if we followed it from its start and its actions account for the pot.

The venue shows us our cards again only when it is our turn. So a bot that comes back in the middle of
a hand while somebody else is to act asks for one more resync when its turn comes.

TLS and WebSockets are Blood's own `http` package. Blood calls its TLS unaudited.

The bot remembers how opponents play in `<data>/players-<bot>.book`. At start-up it reads that file,
then `models/players.book` (the shipped book), then every other `players-*.book` in the data folder,
its own included. It saves every 25 hands, after each connection and when stopped with Ctrl-C or
SIGTERM. If the engine cannot follow a hand it checks or folds, and the client logs a
warning.

`orders_tests.blood` tries every order of what can happen, not a random few: 33 venue messages, waits, lost lines
and restarts in rows of two in the daily tests and of four in `tools/validate.sh` (`ORDERS=5` for longer ones).
In every state a turn is answered once and in time, no hand is left without a table, and an honest venue has the
bot playing again within 320 seconds, of which it may ask us to wait 300 itself. The same is done for
`Door` in `crew.blood`, which says when a bot may connect: a resting bot never does, all bots together connect at most
nine times a minute (the venue allows ten), and without Pro a bot that is refused, for its key too, makes way for the next.

## Our stack

A short stack wins less. On the same 4,000 simulated tables the engine won, a hand: 48 chips with 1,000 at the
table, 62 with 1,500, 89 with 2,000, 106 with 2,500, 121 with 5,000, 138 with 15,000. So between hands
(`Session.reload`) a bot leaves

- with under 1,000 chips in all: the venue then gives it 1,500 more, which costs no score;
- with under 2,500 at the table, when the bank lets it come back with at least twice as many.

It never leaves because a stack is large.
