# What the website answers

Every address the website has, held against the program by `tools/api_check.py`, a part of `tools/validate.sh`: an
address without a row here, or a row without an address, fails the check.

- **Who.** *Guest* may ask without signing in. *Owner* needs the cookie that `/login` gives; without it the answer is
  403. The cookie is good for 30 days, or until the owner signs out everywhere.
- **Buttons.** Every POST but `/login` must come from the page itself: an `Origin` of another site, or none, gets 403.
- **Answers** are JSON (`application/json`) or one plain sentence for people. Times are Unix milliseconds, UTC. Never
  cached. An unknown address gets 404, a wrong method 405.
- **No version in the address.** The page and the program are always of the same version and go live together. Fields are
  only added, not changed.
- **No limits per caller.** The site listens on this computer and the private network only. Wrong keys never lock the
  owner out; the key has 64 characters.

| Method | Address | Who | What for | Asks for | Answers |
|---|---|---|---|---|---|
| GET | `/` | Guest | The page | | HTML |
| GET | `/page.css` | Guest | Its looks | | CSS |
| GET | `/page.js` | Guest | Its program | | JavaScript |
| GET | `/api/state` | Guest | The whole picture: bots, season, race, versions. For the owner also our cards, thoughts, how others play and the operator numbers | | `now, owner, until, ended, bots, season, race, rivals, ops, paused, version` |
| GET | `/api/stream` | Guest | The same as it changes, as server-sent events: `bot` with one bot, `bots` when a bot name is removed or renamed, `rest` with the season and versions; a sign of life every 15 s | | 503 when too many listen |
| POST | `/login` | Guest | Signing in | form `key` | 303 to `/` with the cookie; 403 for a wrong key |
| POST | `/logout` | Guest | Signing out in this browser | | 204 |
| GET | `/api/player` | Owner | How one player plays | `name` | the profile and the usual one; 404 when never met |
| GET | `/api/hands` | Owner | Our hands, 50 a page | `bot, place, end, player, cards, day, v, id, least, order=most, before` | `hands, more` |
| GET | `/api/hand` | Owner | One hand with every thought in it | `bot` (the log), `id` | `hand, thoughts`; 404 when not in the logs |
| GET | `/api/stats` | Owner | Results in groups, with and without the luck of all-ins, and the ends of each day; counted every two minutes | | `at, unknown, bad, undated, days, rows` |
| GET | `/api/health` | Owner | The last 24 hours: times, safe turns, missing and broken records, the copy, memory; `null` before the first count | | see `src/web/health.blood` |
| GET | `/api/trend` | Owner | A point every ten minutes, for the season | | `points` |
| GET | `/api/doors` | Owner | Who came in, what the buttons did, and the incidents | | `doors, since, incidents` |
| GET | `/api/lab` | Owner | Nets, experiments and gates, as a job on the server left them; `null` without one | | `at, nets, experiments, gates` |
| GET | `/api/incident-report` | Owner | Plain-text summary of open incidents, machine headroom and health for analysis | | text |
| GET | `/api/fixes` | Owner | Copyable fix prompts built deterministically from health, incidents and the lab report | | `at, prompts` |
| GET | `/api/experiments` | Owner | Pre-registered experiments with status, chip delta, 95% CI and evidence links (written atomically by the daily job from the ledger); `[]` before the first write | | array of experiment rows |
| GET | `/api/setup` | Owner | Detected CPU/RAM, Gentle & Dedicated tuning recommendations, saved `setup.env`, configured bot names (never keys), data file sizes, network endpoints, telemetry status, and `svanbot-paths.txt` location | | `specs, gentle, dedicated, saved, bots, data_dir, keys_path, paths_file, data_files, endpoints, telemetry, preserved_note` |
| POST | `/setup` | Owner | Saves auto-tuning settings to `<data>/setup.env`, ensures `svanbot-paths.txt` exists, and optionally appends a bot key | form `profile, workers, atlas, buy_in, bot_name, bot_key` | 200 with updated setup JSON; 400 on invalid input |
| POST | `/update` | Owner | Updates | form `act` = `install`, `back`, `auto` or `manual`; `id` of a version | 202; 409 when it can't be done now |
| POST | `/play` | Owner | Pausing the bots | form `act` = `pause` or `play` | 202; 400 for another word; 409 during a trial |
| POST | `/seen` | Owner | Marks all incidents as seen | | 202 |
| POST | `/signout-everywhere` | Owner | Ends every sign-in, this one too | | 202 |

Pressing a button twice does nothing more than once: pausing paused bots, an order while another waits (409), or signing
out again. So the page never sends one again by itself when an answer is lost.

Pictures and fonts lie at their own names (`PICTURES` in `src/web/site.blood`), for guests, kept by browsers for a day.
