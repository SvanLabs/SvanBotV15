# Running it around the clock

The bots and the website run as the user `bots`, from `~bots/svanbot-v15`. Whoever works on the
code does so as another user, in a checkout of their own, and never touches the live files.

## A new version

1. `tools/ship.sh` checks, tests and builds the commit you are on and leaves it in `/srv/svan/next`.
   With `deploy/svan-offer.timer` running, that happens by itself for whatever is newest on `main`.
2. The website says "New version ready". The owner presses **Update the bots**, or has chosen
   **Update by itself**.
3. The updater (`src/update`, service `svan-update`) does the rest:
   - It takes only signed versions once `/etc/svan/signer` names a key. `tools/offer_main.sh` signs what is on main after its
     checks, tests and build; `tools/ship.sh` by hand leaves a version unsigned, and the updater then says "nobody has signed it".
     `tools/make_signer.sh` makes the key, and with `trust` hands it to the updater (needs sudo). To undo: `sudo rm /etc/svan/signer`.
     This keeps out versions nobody checked. It does not keep out somebody who can become root or read the key.
   - copies the version to `releases/<id>`, checks every file, and lets each program test itself;
   - waits until every bot is between hands: first it asks them to rest through `<data>/web/paused`
     (unless the owner already paused them or stopped the service), lets them finish the hand in
     progress, and if they are still busy after 20 seconds stops them and switches anyway; the
     pause it set is removed once the new programs are up so the normal trial counts them. An
     owner's pause is never removed. It never restarts from half an hour before to half an hour
     after a season change;
   - moves the link `current` and asks the bots to stop; systemd starts them again from there;
   - watches: the bots must run for a minute without a stop, as many must be connected as before, and the
     website must answer, all within five minutes;
   - otherwise puts the version before it back, and never installs the failed one by itself again.

   When everything the bots use is the same to the byte (all in `SUMS` but `page/`, `svan-web`, `svan-update` and
   `version`), the bots play on: no waiting, and only the website is restarted and tried. Their hands then
   keep the older version in `v` until they next start; `bots` in `status.json` names the version that last changed them.
4. The **Updates** page on the website shows each step while it happens, what runs and since when, how many
   versions were installed, undone and refused, what happened, and older versions to go back to.

It runs as `bots`, without root. What it is doing is on disk first, so it carries on after a crash or
power cut. If bots were stopped by hand, they stay stopped.

A pause or a stop by hand says nothing about a version. While the bots are paused, a new version passes when its
programs run for a minute and the website answers; stopped by hand, when the website answers. If they play again
before that, at least one must connect. So a version that starts but can't connect may pass during a pause: go back on
the **Updates** page then. `src/update/orders_tests.blood` tries every order of updates, pauses, stops, crashes and time.

OpenPoker holds a seat for two minutes, so a restart carries on at the same tables. Two programs
with the same key take the seat from each other: run only one.

## Make a version again

Every version has a file `RELEASE`, written by `tools/ship.sh`: commit, compiler with its SHA-256, clang, kind of
processor, packages, nets, tests and their seeds. It is in `SUMS`, so the signature covers it. How each net was taught,
with its own seed, is in [nets.md](nets.md).

`tools/rebuild.sh` builds the commit you are on twice, in different folders and without a cache, and compares the
programs; `tools/rebuild.sh FOLDER` also holds them against the version in that folder. You need the same version of Blood
and of clang.

## How many bots play

The venue lets a free account keep one bot connected, and a Pro account five. The client asks the
venue: with Pro all bots in the keys file play. Without Pro the venue takes only the account's first bot
(SvanBotV15) and refuses the others, so the first in the keys file that it takes plays alone. Pro is
bought per season. The website shows under each bot why it is not playing.

## A new server

The keys, one line per bot (name, space, key), go in `~bots/svanbot-v15/secrets/keys`, mode 0600.
Never in the repository. Then, from the repository:

```sh
sudo install -d -o "$USER" /srv/svan
tools/ship.sh
sudo deploy/install.sh        # once; also moves an older installation over
```

To offer what is on `main` by itself, as the user who builds:

```sh
git clone https://github.com/SvanLabs/SvanBotV15 ~/svan-offer
cp deploy/svan-offer.* ~/.config/systemd/user/ && systemctl --user enable --now svan-offer.timer
```

| To | Do |
|---|---|
| See what the bots say | `journalctl -u svan-bot -f` |
| See how an update went | the website, or `journalctl -u svan-update` |
| Stop playing | `sudo systemctl stop svan-bot` |
| Go back to an earlier version | the website, under Versions |

What it writes, all in the data folder:

| File | Holds |
|---|---|
| `hands-<bot>.jsonl` | every finished hand as the table saw it |
| `decisions-<bot>.jsonl` | every decision: our cards, what each option was worth, time taken. A turn played without thinking has only `safe`, the reason |
| `players-<bot>.book` | how each opponent plays |
| `live/<bot>.json` | the table right now, for the website |
| `wire-<bot>.log` | what the venue sends in the first 90 seconds of a connection, or everything with `SVAN_WIRE` set. Holds our hole cards |

Past 200 MB a decisions or wire log is renamed to end in `.1` (the one before is dropped) and a new one
started. Hand logs are never cut.

`decisions-*` and `live/*` hold our hole cards and are readable only by `bots`. To see where chips
were given up:
`blood run --release svan.sim.leaks.main -- <data>/hands-<bot>.jsonl <name> models 1000 <data>/decisions-<bot>.jsonl`.

How long decisions took, per street: `blood run --release svan.sim.times.main -- <data>/decisions-<bot>.jsonl`.

What a bot won, with and without the luck of all-ins, per version, and turns it played without thinking:
`blood run --release svan.sim.results.main -- <data>/hands-<bot>.jsonl <data>/decisions-<bot>.jsonl <name>`.

Two of our bots never play each other: between hands, the one whose name sorts later leaves the table.

## Daily self-check timer

The daily report (`tools/daily.sh`) can run on a timer instead of by hand:

```sh
cp deploy/svan-daily.timer deploy/svan-daily.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now svan-daily.timer
```

The timer is disabled by default in the repository; the owner enables it. Output goes to the report file
(`~/reports/daily.md`) and the journal (`journalctl --user -u svan-daily`).
