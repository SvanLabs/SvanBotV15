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
| `src/web/reads.blood` | How others play, counted from `<data>/hands-*.jsonl` |
| `src/web/keeper.blood` | Every two minutes: public standings, the season so far, reads, into `<data>/web/known.json` |
| `src/web/site.blood`, `main.blood` | Routes, sign-in, start-up |
| `src/web/push.blood` | Tells every open page what changed, about 30 ms after a bot wrote it |
| `src/web/update.blood` | Which version runs or waits, how far an update is, the totals, and the owner's buttons. The work is done by `src/update` |
| `src/web/page/` | The page itself, no libraries, no outside files |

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

## Look at it without live bots

Make a folder with `live/<bot>.json`, `web/known.json` and a `web-key`, one with `status.json`, and one with `version`,
and start the site with `SVAN_DATA`, `SVAN_DESK` and `SVAN_NEXT` on them and `SVAN_API=http://127.0.0.1:9`, so the
made-up standings stay.

## Keep it running

Let your service manager start it again when it stops. To open the site under a name of its own, let nginx
listen on the private network address only, with `proxy_pass http://127.0.0.1:8015;` and
`proxy_set_header Host $host;` (without it the owner's buttons are refused).
