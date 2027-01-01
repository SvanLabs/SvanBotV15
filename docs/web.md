# The website

`blood build svan.web.main -o target/svan-web && target/svan-web`, then open http://localhost:8015.
It is a program of its own: it only reads the files the client writes and never connects a bot, so
it can start, stop or crash without touching play.

| Variable | Meaning | Default |
|---|---|---|
| `SVAN_DATA` | the client's data folder | `data` |
| `SVAN_PAGE` | the page's files | `src/web/page` |
| `SVAN_WEB_PORT` | port | 8015 |
| `SVAN_WEB_OPEN` | set to listen on every address | unset: this machine only |
| `SVAN_NEXT`, `SVAN_DESK` | folders for updates over the web | unset: no updates |
| `SVAN_API` | a stand-in venue | OpenPoker |

**Who sees what.** Everyone who can open the page sees the table, the standings and our results.
Our hole cards, the bot's thoughts, our reads on other players and the list of players we met need the owner's key: it is made
on the first start in `<data>/web-key` (mode 0600). Signing in lasts 30 days on that device, or until "Sign out". Signing out
removes the cookie from that browser only; a new key ends every sign-in. The other buttons work from our own page only: the
server compares `Origin` with `Host`. `view.blood` lists every field that may go out;
a new field in the live files stays private until it is named there. The page is plain HTTP: put it
behind a private network, not on the open internet.

| File | Does |
|---|---|
| `src/web/view.blood` | What may be shown, to guests and to the owner |
| `src/web/reads.blood` | Plays every logged hand (`<data>/hands-*.jsonl`) over and counts what each player did |
| `src/web/profile.blood` | All we know about one player, and `/api/player?name=...` for the owner, from `<data>/web/players.json` |
| `src/web/past.blood` | All hands for the owner: `/api/hands` (by bot, place, end, size, player; 50 at a time) and `/api/hand` (one hand with every thought) |
| `src/web/stats.blood` | Stats for the owner, `/api/stats`: every hand of the season once, by bot, place, street, stack, players, day and version |
| `src/web/health.blood` | Health for the owner, `/api/health`: thinking times, turns played safe, missing hands, broken lines, the nightly copy and memory, over the last day |
| `src/web/trend.blood` | One point every ten minutes, `/api/trend`: thinking times, hands, memory, processor; kept for a season in `<data>/web/trend.json` |
| `src/web/drift.blood` | Drift watch and the ops snapshot: cumulative sums over the daily promise gaps (one deduplicated incident per drifted series), and `<data>/web/health-ops.json` |
| `src/web/incidents.blood`, `src/web/doors.blood` | Incidents that the keeper opens and closes; who signed in and what the buttons did; signing out everywhere |
| `src/web/fixes.blood` | Fix prompts for the owner, `/api/fixes`: leaks and promise gaps, missing hands and health issues, open incidents, failed/kept/unproven experiments, gates; built only from `health.json`, `incidents.json` and the lab report, read-only |
| `src/web/keeper.blood` | Every two minutes: public standings, the season so far, reads, into `<data>/web/known.json` |
| `src/web/site.blood`, `main.blood` | Routes, sign-in, start-up |
| `src/web/push.blood` | Tells every open page what changed, about 30 ms after a bot wrote it |
| `src/web/update.blood` | Which version runs or waits, how far an update is, the totals, and the owner's buttons. The work is done by `src/update` |
| `src/web/page/` | The page itself, no libraries, no outside files: `tokens.css` every colour, corner, shadow and duration in three themes; `page.css` the rest of the look; `look.js` the visitor's choices, set before anything shows; `light.js` the shaders; `core.js` the Intelligence Core; `page.js` everything else |

## How it stays live

The page fetches `/api/state` once and then listens to `/api/stream` (server-sent events). While somebody
watches, the server compares the bots' files 25 times a second and sends only the bot that moved (`bot`), or the
season and versions (`rest`). Guests and the owner have a stream each, with the rules of `view.blood`. The page
changes only what differs (`draw` in `page.js`), so numbers glide and chips slide. If the stream breaks, the page
asks for the whole state every few seconds and keeps trying to get the stream back.

## What the numbers mean

- **This season** (rank, chips, hands, won per hand, bb/100): from the venue's public leaderboard, every two
  minutes. "Won" is the season score without what everyone is given: 5,000 at the start and 1,500 a rebuy.
- The table page shows what a bot has: season chips, chips at the table, and the bank (season chips off the
  table). The client counts the bank from the venue's `season/me` and moves chips in and out of it as the bot
  sits down and leaves. How our own bots play (`own` in `known.json`) is for the owner only, like our cards.
- **This season** (the Bots box, All our bots): hands and chips won from the venue's standings, so no restart touches them.
  Until a bot stands there, the client's own `hands` and `net` are shown.
- **Latest hands**, the moments and the result at the table: the client's own. After a restart it goes on from its last
  `live/<bot>.json`, so an update loses nothing. Only a missing or damaged file starts them at nothing.
- **All hands this season** (Hands, owner only): from the hand logs. Older hands without a time are left out. The replay rebuilds the table from
  the log's actions; what the bot thought comes from its decision log.
- **Stats** (owner only): big blinds won per 100 hands with a 95% interval, from the hand logs. Hands without a time may be last season's
  and are left out; so the count is below the venue's. Held against the venue over the same 14 hours, every bot's result was within 1.4%.
- **Search** (key `/`): pages, bots, players, and for the owner a hand by the beginning of its number. Enter opens the first.
- **The light** (owner only): the worst of the Health checks, on every page. It says "Not known" when the numbers are older than ten minutes.
- **Home** can hide and move its boxes; the choice stays in the browser. Troubles and updates can't be hidden.
- **Day by day** and **Against whom** (owner only): from the hand logs; what a hand brought is shared among those it came from or went to,
  as `svan.sim.foes` does.
- **Incidents** (owner only, on Health): a bot away for five minutes, slow answers, many safe turns, broken lines, a late or partial copy,
  little memory or disk. One closes only when its check is good again; "I have seen them" only puts out the light.
- **Sign out everywhere** ends all sign-ins from before that moment; the owner's live stream gets a new name, so open pages hear nothing more.
- **What it thought they held** (owner only, live and in the replay): the 169 kinds of hands in four steps for each opponent, as
  `src/engine/minds.blood` logs them with the decision. An estimate at that moment, never what they really had.
- **Lab** (owner only): what each kind of decision was said to bring and did bring (`svan.sim.knowledge`, once a day), nets, versions, experiments with the failed ones, gates. A job on the server writes `SVAN_LAB` (`/srv/svan/lab.json`).
- **Fixes** (owner only): copyable prompts for a coding agent, built deterministically from the leak rows and promise gaps in the lab report, missing/broken/safe-turn health checks, open incidents, experiments (do not retry dropped ones, keep proven ones, gate unproven ones) and unverified gates. Each prompt carries numbers, files to look at, the pre-registered gate rule (paired fresh-table compare, whole 95% CI > 0, no field worse, champion frozen cards, never edit gates/live weights, PR) and a timestamp. The page only shows and copies; it never changes the bots. Missing or damaged files yield fewer or no prompts, never an error.
- **Help** and **About** are for everyone. Every address is in [api.md](api.md).
- `tools/browser_check.mjs` opens every page in a real browser, part of `tools/validate.sh` where there is one.
- **Pause** (owner only, on Home): leaves `<data>/web/paused`. Each bot finishes its hand, leaves the table and rests until the file is
  gone, also through restarts and updates. Not possible while a new version is on trial.
- **Hands** (owner only): by bot, place, ending, size, our cards, day, version and player, newest or biggest first; `#hands/LOG/ID` opens one.
- **Health** (owner only): the last 24 hours from the bots' own records, worst first. A hand counts as missing when a bot decided
  something in it and it is not in the hand log ten minutes later. The points of the season name what creeps: an hour in
  which thinking is half as fast or answers take twice as long as before (`slower`), and memory of one run that grew by more
  than 300 MB and a tenth (`leak`). `tools/daily.sh` says the same of speed from the logs, and repeats the open incidents
  when the folder has `web/incidents.json`. The nightly copy leaves a note in `SVAN_SAVED`; it is late after 26 hours.
- **Ops snapshot** (`<data>/web/health-ops.json`, written by the keeper with the health page): one machine-readable
  object a cycle for scripts and the Lab page: memory now and at its peak, free disk as the nightly copy reports it
  (Blood has no statfs), log and generation sizes, broken lines and doubles, per bot hands in the last hour with a
  95% interval, the age of the last hand and turn, decision latency, the copy and fit notes, and the updater's phase.
  Bot append errors and fsync time are `null` with a note: they are not in the logs the keeper reads, so broken lines
  and doubles are the visible proxy. Missing or damaged inputs read as empty or null, never as a failure.
- **Drift** (in the snapshot, and as incidents): each new daily fit habit gap and lab knowledge kind gap feeds a
  cumulative sum — slack half a standard error a report, alarm past five after at least five reports; the thresholds
  are constants no automation edits. A series that drifts opens one `drift:` incident until it recovers: the
  deduplicated issue the daily report repeats. The sums live in keeper memory; a restart rebuilds them over the
  next reports, which the minimum count keeps quiet.
- **An hour**: the change in the standings over the last day at most, once there is an hour of them. Before that, the
  time between the bot's latest hands.
- The curve and the graph come from `race` in `known.json`: a point every half hour, started over each season.
- **Moments** (Home): the most chips won and lost in one hand and the longest run of hands won, from each bot's latest
  20 hands (`recent`). They are not "today".
- **Live line** (Table): the last action on this street, the pot, and when it is our turn. It holds no cards or thoughts.
- A finished hand's `pot` is the venue's number: what the winner gained, without the winner's own chips.
- Updates **undone** went live and did not play; **refused** ones never went in. The updater counts both in
  `status.json`; a file from before it did is counted from its log.

The home page is about the bot that is on. One whose `trouble` starts with "Resting:" is shown as resting; any
other `trouble` is why the venue does not let it play and gets a red box.

- **One player** (click a name): counted from our own hand logs, so only hands at our tables. "Chips won at our
  tables" is against everyone there, not only us. The log says who won but not how much: a hand with side pots
  whose winners put in different amounts has no price and is left out (about 2 in 100). "Usual" is everyone we met,
  added up, without our own bots. "What stands out" lists only habits more than 2.5 standard errors from usual.
  The lines over time leave out hands from before the log had a time.
- **Best and worst at our tables** (Home): the same number, for players seen in at least 30 hands with a price.

## Look at it without live bots

Make a folder with `live/<bot>.json`, `web/known.json` and a `web-key`, one with `status.json`, and one with `version`,
and start the site with `SVAN_DATA`, `SVAN_DESK` and `SVAN_NEXT` on them and `SVAN_API=http://127.0.0.1:9`, so the
made-up standings stay.

## Keep it running

Let your service manager start it again when it stops. To open the site under a name of its own, let nginx
listen on the private network address only, with `proxy_pass http://127.0.0.1:8015;` and
`proxy_set_header Host $host;` (without it the owner's buttons are refused).

## The look

"An observatory over black water." Night is the usual theme; day and high contrast are chosen under "Look and motion" at the
bottom of each page, with the scene's quality, motion off, and a flat poker table.

- **The Intelligence Core** (`core.js`) shows only what is known: 1,326 points for the pairs of cards a player can hold, dark when
  a card of the pair is on the table, and for the owner as bright as the bot thought them likely; an orbit for each table; a
  spark for each action. It stops when nobody sees it, has a Pause button, and stands still when the system asks for less motion.
- **Quality**: WebGL2 first. It measures its own frames and goes down to fewer pixels, then to a still picture drawn without a
  graphics card, which is also what a browser without WebGL2 gets. WebGPU was looked into and left out: it only starts over
  HTTPS and not in every browser, and 1,326 points are little work for WebGL2.
- **Motion** is the browser's own: View Transitions between pages, scroll-driven animations for panels and for "How it
  decides", each only where the browser has it. No scroll listeners, no animation library.
- `tools/browser_check.mjs` opens every page in all three themes at four sizes and checks contrast, width, names, focus and the core.
- **Views** (`views.js`, `space.js`): the replayed hand as a tree of our decisions; the 169 kinds of hands in large, two
  players compared; opponents as lights in a room, where the third direction, folds, tells apart who looks alike on the flat
  map; live activity since the page was opened. Each has its numbers in words or in a table beside it.
- **Command centre** (`#command`): the core with every table around it, also in full screen.
- **Search and commands** (`palette.js`, `/` or Ctrl K). Questions in plain words become the filters of a page by fixed rules, and
  the filters are shown first. There is no language model behind it, and it says so by never answering anything itself.
- **Sounds** (`sound.js`) are off until chosen. `app.webmanifest` lets a phone keep the page as an app; there is no offline copy, for
  live numbers must not look alive when they aren't, and a service worker needs HTTPS.
