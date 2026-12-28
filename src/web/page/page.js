"use strict";
// Gets the whole picture once from /api/state, then every change from /api/stream as it happens. Names and version texts were written by
// strangers or tools: whatever is not a number goes through esc() before it becomes HTML.

const el = id => document.getElementById(id);
const ENTITY = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = text => String(text ?? "").replace(/[&<>"']/g, mark => ENTITY[mark]);
const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const GAIN = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0, signDisplay: "exceptZero" });
const num = x => NUMBER.format(Number(x) || 0);
const gain = x => GAIN.format(Number(x) || 0);
const colour = x => x > 0 ? "up" : x < 0 ? "down" : "";
const count = (n, one, many = one + "s") => `${num(n)} ${Number(n) === 1 ? one : many}`;
const percent = (part, whole) => whole ? `${Math.round(100 * part / whole)}%` : "–";
const upper = text => text.slice(0, 1).toUpperCase() + text.slice(1);
const n = (html, extra = "") => `<span class="n ${extra}">${html}</span>`;

let state = null;
let watched = "";       // the bot on the table page, by name
let ordered = null;     // our last update order, until the updater reacts

// Makes a box look like `html` by changing only what differs. What stays keeps its place, focus
// and running animations; numbers marked with `live` glide to their new value.
const drawn = new WeakMap();
const still = matchMedia("(prefers-reduced-motion: reduce)");
const FORMAT = { num, gain };
const live = (value, how = "num") => `<span class="n" data-v="${Math.round(value) || 0}" data-how="${how}">${FORMAT[how](value)}</span>`;
function draw(box, html) {
  if (drawn.get(box) === html) return false;
  const next = document.createElement("template");
  next.innerHTML = html;
  match(box, next.content);
  drawn.set(box, html);
  return true;
}
const keyOf = node => node.nodeType === 1 ? node.dataset?.k : undefined;
function match(old, next) {
  const keyed = new Map();
  for (const node of old.childNodes) if (keyOf(node)) keyed.set(keyOf(node), node);
  let at = old.firstChild;
  for (const want of Array.from(next.childNodes)) {
    const key = keyOf(want);
    while (at?.leaving) at = at.nextSibling;
    let have = key ? keyed.get(key) : at && !keyOf(at) ? at : null;
    if (have && have.nodeName !== want.nodeName) have = null;
    if (!have) { old.insertBefore(want, at); continue; }
    if (have !== at) old.insertBefore(have, at); else at = at.nextSibling;
    keyed.delete(key);
    if (have.nodeType !== 1) { if (have.data !== want.data) have.data = want.data; continue; }
    const before = have.dataset?.v;
    for (const { name } of Array.from(have.attributes)) if (!want.hasAttribute(name)) have.removeAttribute(name);
    for (const { name, value } of want.attributes) if (have.getAttribute(name) !== value) have.setAttribute(name, value);
    if (want.dataset?.v === undefined || before === undefined) match(have, want);
    else if (before !== want.dataset.v) glide(have, Number(before), Number(want.dataset.v));
  }
  while (at) { const gone = at; at = at.nextSibling; if (!gone.leaving) leave(gone); }
  for (const node of keyed.values()) if (node.parentNode === old && !node.leaving) leave(node);
}
function glide(node, from, to) {
  const write = FORMAT[node.dataset.how], begin = performance.now(), run = node.run = {};
  from = node.shown ?? from;
  if (still.matches || document.hidden) { node.shown = undefined; node.textContent = write(to); return; }
  const step = t => {
    if (node.run !== run) return;
    const part = Math.min(1, Math.max(0, (t - begin) / 350)), eased = 1 - (1 - part) ** 3;
    node.shown = part < 1 ? from + (to - from) * eased : undefined;
    node.textContent = write(node.shown ?? to);
    if (part < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// Bets slide into the middle when a street ends; everything else simply goes.
function leave(node) {
  if (!node.classList?.contains("put") || still.matches || document.hidden) { node.remove(); return; }
  node.leaving = true;
  node.animate([{}, { left: "50%", top: "54%", opacity: .2 }], { duration: 380, easing: "cubic-bezier(.4,0,.3,1)" }).finished.finally(() => node.remove());
}

/* ---- time ---- */
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
let ahead = 0;          // the server's clock minus ours
const clock = () => Date.now() + ahead;
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const DATE_ONLY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const date = ms => DATE.format(ms);

function lasting(ms) {
  const parts = [["d", DAY], ["h", HOUR], ["min", MINUTE], ["s", SECOND]];
  const first = parts.findIndex(([, size]) => ms >= size);
  if (first < 0) return "0 s";
  return parts.slice(first, first + 2).map(([unit, size], i, two) => `${Math.floor((i ? ms % two[0][1] : ms) / size)} ${unit}`).join(" ");
}
// A time that keeps counting: filled in every second without redrawing anything around it.
const timer = since => `<time class="n" data-from="${Number(since)}"></time>`;
const before = when => `<time class="n" data-ago="${Number(when)}"></time>`;
function count_on() {
  for (const t of document.querySelectorAll("time[data-from]")) t.textContent = lasting(clock() - t.dataset.from);
  for (const t of document.querySelectorAll("time[data-ago]")) {
    const gone = clock() - t.dataset.ago;
    t.textContent = gone < MINUTE ? "a moment ago" : `${lasting(gone).split(" ").slice(0, 2).join(" ")} ago`;
  }
  // Our sign-in is over: connect again, as a guest.
  if (state?.until && clock() > state.until) { state.until = 0; listen(); }
  const s = state?.season;
  if (s?.ends) el("left").textContent = s.ends > clock() ? `Season ${s.n}, ${lasting(s.ends - clock())} to go` : `Season ${s.n} is over`;
}

/* ---- bots ---- */
const REST = "Resting: ";
const resting = b => b.state === "offline" && b.trouble.startsWith(REST);
const active = b => b.state !== "offline";
const atTable = b => b.state === "playing" || b.state === "seated";
const STATE = { playing: "Playing", seated: "Seated", waiting: "Waiting for a table", offline: "Not connected" };
const doing = b => resting(b) ? "Resting" : STATE[b.state] ?? "";
const alike = (a, b) => a.toLowerCase() === b.toLowerCase();
const standing = b => state.season?.top.find(r => alike(r.name, b.bot));

// The bot the home page is about: one that is on if there is one, then by rank.
function leader() {
  const rank = b => standing(b)?.rank ?? Infinity;
  const pool = state.bots.filter(active);
  return (pool.length ? pool : state.bots).toSorted((a, b) => resting(a) - resting(b) || (rank(a) < rank(b) ? -1 : 1))[0];
}

// One bot's season, oldest first: the keeper's half-hour notes, then the newest standings.
function history(b) {
  const { season, race } = state;
  if (!season) return [];
  const column = 2 + 3 * race.names.findIndex(name => alike(name, b.bot));
  const notes = column < 2 ? [] : race.points.filter(p => p[column] >= 0)
    .map(p => ({ at: p[0], first: p[1], score: p[column], hands: p[column + 1], won: p[column + 2] }));
  const r = standing(b);
  if (r && season.at > (notes.at(-1)?.at ?? 0)) notes.push({ at: season.at, first: season.top[0].score, score: r.score, hands: r.hands, won: r.won });
  return notes;
}

// Speed per hour over the last day, or less when we know less. Nothing under an hour.
function speed(b) {
  const all = history(b), last = all.at(-1), start = all.find(p => p.at >= last.at - DAY);
  const hours = last ? (last.at - start.at) / HOUR : 0;
  if (hours < 1) return null;
  const per = key => (last[key] - start[key]) / hours;
  return { hours: Math.round(hours), hands: per("hands"), won: per("won"), catching: hours < 6 ? null : per("score") - per("first") };
}
// Until we have an hour: the time between its latest hands, while it plays.
function rhythm(b) {
  const ends = b.recent.map(h => h.at).filter(Boolean), span = ends[0] - ends.at(-1);
  if (!atTable(b) || ends.length < 6 || !span || state.now - ends[0] > 10 * MINUTE) return null;
  return { last: ends.length, hands: (ends.length - 1) * HOUR / span };
}

const luck = hands => hands < 1000 ? "too few hands to tell skill from luck" : hands < 10000 ? "luck still weighs a lot" : "";

/* ---- home ---- */
const tile = (value, label, extra = "") => `<div><dt>${label}</dt><dd class="n ${extra}">${value}</dd></div>`;

function drawTiles(b) {
  const r = b && standing(b), s = state.season, fast = b && speed(b), beat = b && rhythm(b), out = [];
  if (r) {
    out.push(tile(`#${r.rank}`, s.players ? `season rank, of ${num(s.players)}` : "season rank"));
    out.push(tile(num(r.score), r.rebuys ? `season chips, with ${count(r.rebuys, "rebuy")}` : "season chips"));
    if (s.next && s.next.rank < r.rank) out.push(tile(num(s.next.score - r.score), `chips to #${s.next.rank}, ${esc(s.next.name)}`));
    if (r.rank > 1) out.push(tile(num(s.top[0].score - r.score), "chips to first place"));
    if (s.at) out.push(tile(num(r.hands), "hands this season"));
    if (r.hands && b.bb) out.push(tile(gain(r.won / r.hands / b.bb * 100), `big blinds per 100 hands this season${luck(r.hands) && `, ${luck(r.hands)}`}`));
  }
  if (fast) out.push(tile(num(fast.hands), `hands an hour over ${fast.hours} h`), tile(gain(fast.won), `chips won an hour over ${fast.hours} h`));
  else if (beat) out.push(tile(num(beat.hands), `hands an hour, going by its last ${beat.last}`));
  el("tiles").hidden = !out.length;
  draw(el("tiles"), out.join(""));
}

// The moments in our bots' latest hands: the most won in one, the most lost, the longest run won.
function longestRun(b) {
  let best = 0, now = 0;
  for (const h of b.recent) best = Math.max(best, now = h.net > 0 ? now + 1 : 0);
  return best;
}
function drawMoments() {
  const all = state.bots.flatMap(b => b.recent.map(h => ({ ...h, bot: b.bot }))).sort((a, b) => b.net - a.net);
  const top = all[0], low = all.at(-1), run = state.bots.map(b => ({ bot: b.bot, n: longestRun(b) })).sort((a, b) => b.n - a.n)[0];
  const moment = (title, value, tone, bot, more) => `<div><h3>${title}</h3><b class="n ${tone}">${value}</b><p><b class="cut">${esc(bot)}</b>${more}</p></div>`;
  const hand = (title, h) => {
    const board = pairs(h.board);
    return moment(title, gain(h.net), colour(h.net), h.bot, `<small>${[h.at ? TIME.format(h.at) : "", ENDED[h.end] ?? ""].filter(Boolean).join(", ")}</small>${board.length ? cards(board.map(c => card(c))) : ""}`);
  };
  const out = [];
  if (top?.net > 0) out.push(hand("Best hand", top));
  if (low?.net < 0) out.push(hand("Worst hand", low));
  if (run?.n > 1) out.push(moment("Longest winning run", count(run.n, "hand"), "", run.bot, "<small>won in a row</small>"));
  el("moments").hidden = !out.length;
  draw(el("highs"), out.join(""));
}

function drawHero(b) {
  if (!b) { draw(el("score"), "<p>No bot has been started yet.</p>"); draw(el("scene"), scenery(el("hero").clientWidth, 400)); return; }
  const r = standing(b), season = r?.hands > 0, won = season ? r.won : b.net;
  const others = state.bots.filter(x => x !== b && resting(x)).length;
  draw(el("score"), `<p><i class="lamp ${active(b) ? "good" : ""}"></i>${esc(b.bot)}: ${doing(b).toLowerCase()}${others ? `. ${count(others, "bot rests", "bots rest")}` : ""}</p>
    <h1 class="${colour(won)}">${live(won, "gain")}</h1>
    <p>chips ${won < 0 ? "lost" : "won"} at the tables ${season ? `this season, over ${count(r.hands, "hand")}` : `over ${count(b.hands, "hand")}`}</p>`);
  const curve = season && state.season.starts ? [[state.season.starts, 0], ...history(b).filter(p => p.at > state.season.starts).map(p => [p.at, p.won])] : [];
  draw(el("scene"), scenery(el("hero").clientWidth, el("hero").clientHeight, curve));
  el("scene").setAttribute("aria-label", curve.length > 1 ? `Chips won through the season, ${gain(won)} so far` : "");
}

// Evening on the water. The shore line is what we have won so far, with the svan at its end.
function scenery(w, h, curve = []) {
  if (!w) return "";
  const wave = (level, size, turns, fill) => {
    const pts = Array.from({ length: 41 }, (_, i) => `${(i * w / 40).toFixed(1)},${(level + size * Math.sin(i / 40 * turns * 2 * Math.PI)).toFixed(1)}`);
    return `<polygon fill="${fill}" points="0,${h} ${pts.join(" ")} ${w},${h}"/>`;
  };
  const back = `<circle cx="${w * .66}" cy="${h * .56}" r="${h * .2}" fill="#f0d08a"/>` + wave(h * .62, 14, 1.3, "#5b663a") + wave(h * .7, 9, 2.4, "#3f4a2a");
  const bird = (x, y, size) => `<svg x="${x - size / 2}" y="${y - size * .8}" width="${size}" height="${size * .875}" viewBox="0 0 64 56" color="#fbfaf2"><use href="#bird"/></svg>`;
  if (curve.length < 2) return `<svg>${back}${wave(h * .82, 3, 4, "#1d2417")}${bird(w * .6, h * .83, 84)}</svg>`;

  // On a wide screen the curve starts beside the headline, on a phone below it.
  const wide = w > 820, left = wide ? Math.max(380, w / 2 - 300) : 0, right = w - (wide ? 110 : 60);
  const top = wide ? 80 : h * .62, bottom = h - 60;
  const won = curve.map(p => p[1]), most = Math.max(...won), least = Math.min(...won), start = curve[0][0], end = curve.at(-1)[0];
  const x = t => left + (t - start) / (end - start) * (right - left);
  const y = v => bottom - (v - least) / (most - least || 1) * (bottom - top);
  const line = curve.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(" "), last = y(won.at(-1));
  const shore = `0,${y(0)} ${line} ${w},${last}`;
  const every = Math.max(1, Math.ceil((end - start) / DAY / ((right - left) / 80))), days = [];
  const midnight = new Date(start); midnight.setHours(24, 0, 0, 0);
  for (let t = +midnight; t < end; t += every * DAY) days.push(`<text x="${x(t)}" y="${h - 14}">${DATE_ONLY.format(t)}</text>`);
  return `<svg>${back}<polygon fill="#1d2417" points="0,${h} ${shore} ${w},${h}"/>
    <line x1="${left}" x2="${w}" y1="${y(0)}" y2="${y(0)}" stroke="#fff5" stroke-dasharray="2 7"/>
    <polyline fill="none" stroke="#f3ecd2" stroke-width="3" stroke-linejoin="round" points="${shore}"/>${days.join("")}${bird(right, last, wide ? 84 : 60)}</svg>`;
}

// What stops a bot, in the venue's words. A bot that rests is fine.
function drawTrouble() {
  const stuck = state.bots.filter(b => b.trouble && !resting(b) && !atTable(b));
  el("trouble").hidden = !stuck.length;
  draw(el("trouble"), stuck.map(b => `<p><b>${esc(b.bot)} is not playing</b>${esc(b.trouble)}</p>`).join(""));
}

/* ---- operator panel: owner only, read from the decision logs, nothing to press ---- */
function drawOps() {
  el("opsbox").hidden = !state.owner;
  if (!state.owner) return;
  const ops = state.ops ?? {}, line = b => {
    const o = ops[b.bot.toLowerCase()];
    const lat = o?.p50 == null ? "–" : `${num(o.p50)} / ${num(o.p95)} / ${num(o.p99)} ms`;
    const err = b.trouble && !resting(b) ? esc(b.trouble) : o?.safe_turns ? `${count(o.safe_turns, "turn")} played safe without thinking` : "no error";
    const fact = o ? `${count(o.decisions, "decision", "decisions")}${o.version ? `, version ${esc(o.version)}` : ""}` : "no decisions yet";
    return `<p><b class="cut">${esc(b.bot)}</b> ${doing(b).toLowerCase()} · answers in ${lat} (p50 / p95 / p99) · ${fact} · ${err}</p>`;
  };
  draw(el("ops"), state.bots.map(line).join("") || `<p class="dim">No bot yet.</p>`);
}

function outlook(b) {
  const r = standing(b), s = state.season;
  if (!r) return `${esc(b.bot)} is not on the leaderboard yet.`;
  if (r.rank === 1) return `<b>${esc(r.name)} is first.</b>`;
  const gap = s.top[0].score - r.score, rate = speed(b)?.catching, there = state.now + gap / rate * HOUR;
  const words = rate == null ? "" : rate <= 0 ? `The distance grew by ${num(-rate * 24)} a day lately.`
    : `The distance shrank by ${num(rate * 24)} a day lately. ${there < s.ends ? `At that speed it is first on ${DATE_ONLY.format(there)}.` : "That is not enough for first place this season."}`;
  const track = s.top.slice(0, 3).reverse().map(x => `<i class="puck ${x.rank === 1 ? "one" : ""}" style="--at:${100 * x.score / s.top[0].score}%" title="${esc(x.name)}: ${num(x.score)}">${x.rank}</i>`).join("");
  return `<span class="chase"><b class="rank">#${r.rank}</b><span class="track" style="--us:${Math.max(0, 100 * r.score / s.top[0].score)}%">${track}<svg aria-hidden="true"><use href="#bird"/></svg></span></span><b>${esc(r.name)} needs ${num(gap)} more chips for first place.</b> <span class="dim">${words}</span>`;
}

let moments = [], picked = -1;
function drawGraph(b) {
  moments = history(b);
  if (moments.length < 3) { draw(el("graph"), `<p class="dim">The graph starts once there is an hour of standings.</p>`); return; }
  const start = moments[0].at, end = moments.at(-1).at, W = 600, H = 200;
  const rest = state.bots.filter(x => x !== b).map(history).filter(l => l.some(p => p.hands)).map(l => l.filter(p => p.at >= start));
  const values = [...moments.flatMap(p => [p.first, p.score]), ...rest.flat().map(p => p.score)];
  const step = [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000].find(s => Math.max(...values) / s <= 4) ?? 1e6;
  const ceiling = Math.max(...values) * 1.05, x = t => (t - start) / (end - start) * W, y = v => H - v / ceiling * H;
  const trace = (points, key, kind) => `<path class="${kind}" d="${points.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)},${y(p[key]).toFixed(1)}`).join("")}"/>`;
  const levels = []; for (let v = step; v < ceiling; v += step) levels.push(v);
  const fresh = draw(el("graph"), `<figure><div class="area" tabindex="0" role="slider" aria-label="Moment in the season" aria-valuemin="0" aria-valuemax="${moments.length - 1}">
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${levels.map(v => `<path class="grid" d="M0,${y(v)}H${W}"/>`).join("")}${rest.map(l => trace(l, "score", "")).join("")}${trace(moments, "first", "first")}${trace(moments, "score", "main")}</svg>
    ${levels.map(v => `<span class="level" style="top:${y(v) / H * 100}%">${num(v)}</span>`).join("")}<i class="cursor" hidden></i></div>
    <p class="when"><small>${date(start)}</small><small>${date(end)}</small></p><figcaption></figcaption></figure>`);
  if (fresh) pick(-1);
}
function pick(i) {
  const box = el("graph").querySelector(".area"), p = moments.at(i);
  if (!box || !p) return;
  picked = i;
  const cursor = box.querySelector(".cursor");
  cursor.hidden = i < 0;
  cursor.style.left = `${100 * (p.at - moments[0].at) / (moments.at(-1).at - moments[0].at)}%`;
  const when = i < 0 ? "Now" : date(p.at), name = leader().bot;
  box.setAttribute("aria-valuenow", i < 0 ? moments.length - 1 : i);
  box.setAttribute("aria-valuetext", `${when}: first place ${num(p.first)}, ${name} ${num(p.score)}`);
  draw(el("graph").querySelector("figcaption"), `<span class="dim">${when}</span><span><b style="--c:var(--brass)">First place</b> ${n(num(p.first))}</span><span><b style="--c:var(--up)">${esc(name)}</b> ${n(num(p.score))}</span>`);
}
el("graph").addEventListener("pointermove", event => {
  const box = event.target.closest(".area")?.getBoundingClientRect();
  if (!box) return;
  const at = moments[0].at + (event.clientX - box.left) / box.width * (moments.at(-1).at - moments[0].at);
  const later = moments.findIndex(p => p.at >= at);
  pick(later < 0 ? moments.length - 1 : later);
});
el("graph").addEventListener("pointerleave", () => pick(-1));
el("graph").addEventListener("keydown", event => {
  const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key], end = moments.length - 1;
  if (!step || end < 2) return;
  event.preventDefault();
  pick(Math.min(end, Math.max(0, (picked < 0 ? end : picked) + step)));
});

function drawSeason(b) {
  const s = state.season;
  el("season").hidden = el("board").hidden = !s?.top.length;
  if (!s?.top.length) return;
  if (b) { draw(el("outlook"), outlook(b)); drawGraph(b); }
  const rows = s.next && !s.top.some(r => r.rank === s.next.rank) ? [...s.top, s.next].sort((a, b) => a.rank - b.rank) : s.top;
  draw(el("asof"), s.at ? before(s.at) : "");
  draw(el("ranks"), `<table><thead><tr><th class="l" scope="col">Rank</th><th class="l who" scope="col">Player</th><th scope="col">Chips</th><th scope="col">Won a hand</th></tr></thead><tbody>${rows.map((r, i) => {
    const kind = [state.bots.some(b => alike(b.bot, r.name)) && "us", i && r.rank > rows[i - 1].rank + 1 && "skip"].filter(Boolean).join(" ");
    return `<tr class="${kind}"><td class="l">${r.rank}</td><td class="l who"><div class="cut">${esc(r.name)}</div><i class="meter" style="--p:${Math.max(0, 100 * r.score / Math.max(1, s.top[0].score))}%"></i></td><td>${num(r.score)}</td><td>${r.hands ? gain(r.won / r.hands) : "–"}</td></tr>`;
  }).join("")}</tbody></table>`);
}

// A bot's hands and chips won: the venue's count for the season, or our own until it has one.
function tally(b) {
  const r = standing(b);
  return r?.hands ? { hands: r.hands, net: r.won } : { hands: b.hands, net: b.net };
}

function drawCrew() {
  const up = state.bots.filter(b => !resting(b)), idle = state.bots.filter(resting);
  const rows = up.map(b => [b, tally(b)]).map(([b, t]) => `<a class="bot" href="#table" data-bot="${esc(b.bot)}"><span><b class="cut">${esc(b.bot)}</b><small>${doing(b)}</small></span>
    <span><b class="n ${colour(t.net)}">${t.hands ? gain(t.net) : "–"}</b><small>${count(t.hands, "hand")}${t.hands && b.bb ? `, ${n(gain(t.net / t.hands / b.bb * 100))} bb/100` : ""}</small></span>
    <span><b class="n">${b.score == null ? "–" : num(b.score)}</b><small>season chips</small></span></a>`);
  const most = Math.max(0, ...up.map(b => tally(b).hands));
  if (most && most < 1000) rows.push(`<p class="few"><small>bb/100 is big blinds won per 100 hands. Under 1,000 hands it is mostly luck.</small></p>`);
  if (idle.length) rows.push(`<div class="rest"><h3>Resting</h3><p>${esc(upper(idle[0].trouble.slice(REST.length)))}</p><ul>${idle.map(b => `<li>${esc(b.bot)}</li>`).join("")}</ul></div>`);
  draw(el("crew"), rows.join("") || `<p class="dim">No bot has been started yet.</p>`);
}
el("crew").addEventListener("click", event => {
  const row = event.target.closest("[data-bot]");
  if (row) watch(row.dataset.bot);
});

/* ---- cards ---- */
const ORDER = "23456789TJQKA";
const SUIT = { h: "hearts", d: "diamonds", s: "spades", c: "clubs" };
const FACE = { T: "ten", J: "jack", Q: "queen", K: "king", A: "ace", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine" };
const many = r => FACE[r] === "six" ? "sixes" : `${FACE[r]}s`;
const pairs = text => Array.from({ length: (text ?? "").length >> 1 }, (_, i) => text.substr(2 * i, 2)).filter(c => ORDER.includes(c[0]) && c[1] in SUIT);
// Where the marks sit on a card, as [across, down] in parts of the inner field.
const L = .22, M = .5, R = .78;
const PIPS = {
  2: [[M, 0], [M, 1]], 3: [[M, 0], [M, .5], [M, 1]], 4: [[L, 0], [R, 0], [L, 1], [R, 1]], 5: [[L, 0], [R, 0], [M, .5], [L, 1], [R, 1]],
  6: [[L, 0], [R, 0], [L, .5], [R, .5], [L, 1], [R, 1]], 7: [[L, 0], [R, 0], [M, .25], [L, .5], [R, .5], [L, 1], [R, 1]],
  8: [[L, 0], [R, 0], [M, .25], [L, .5], [R, .5], [M, .75], [L, 1], [R, 1]],
  9: [[L, 0], [R, 0], [L, .333], [R, .333], [M, .5], [L, .667], [R, .667], [L, 1], [R, 1]],
  T: [[L, 0], [R, 0], [M, .167], [L, .333], [R, .333], [L, .667], [R, .667], [M, .833], [L, 1], [R, 1]],
};
const mark = (suit, x, y, size, turned) => `<use href="#${suit}" x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" transform="translate(${x} ${y})${turned ? " rotate(180)" : ""}"/>`;
function face([rank, suit]) {
  const corner = `<text x="9" y="19">${rank === "T" ? 10 : rank}</text>${mark(suit, 9, 28, 11)}`;
  const inside = PIPS[rank]?.map(([x, y]) => mark(suit, 14 + x * 42, 20 + y * 60, 14.5, y > .5)).join("")
    ?? (rank === "A" ? mark(suit, 35, 50, 34) : `<rect class="court" x="17" y="14" width="36" height="72" rx="3"/><text class="royal" x="35" y="55">${rank}</text>${mark(suit, 35, 70, 17)}${mark(suit, 35, 29, 11)}`);
  return `<svg viewBox="0 0 70 100" aria-hidden="true">${corner}<g transform="rotate(180 35 50)">${corner}</g>${inside}</svg>`;
}
const naming = c => `role="img" aria-label="${FACE[c[0]]} of ${SUIT[c[1]]}"`;
const card = c => `<span class="card ${c[1]}" ${naming(c)}><span>${c[0] === "T" ? 10 : c[0]}</span><svg aria-hidden="true"><use href="#${c[1]}"/></svg></span>`;
const BACK = `<span class="card hid"></span>`;
// A full playing card, for the board and our own hand. The key deals it in only once.
const big = (c, key) => `<span class="card big ${c[1]}" data-k="${esc(key)}${c}" ${naming(c)}>${face(c)}</span>`;
const cards = list => `<span class="cards">${list.join("")}</span>`;
const spoken = text => pairs(text).map(c => `${FACE[c[0]]} of ${SUIT[c[1]]}`).join(" and ");

// The highest card of five in a row, or nothing. An ace also counts below the two.
function straight(ranks) {
  const has = new Set(ranks);
  for (let top = 12; top >= 3; top--) if ([0, 1, 2, 3, 4].every(k => has.has(ORDER[(top - k + 13) % 13]))) return ORDER[top];
  return "";
}
// The best hand in up to seven cards, in words.
function named(text) {
  const all = pairs(text), ranks = all.map(c => c[0]).sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a));
  if (!all.length) return "";
  const suited = Object.keys(SUIT).map(s => all.filter(c => c[1] === s).map(c => c[0])).find(l => l.length > 4);
  const top = suited && straight(suited);
  if (top) return top === "A" ? "a royal flush" : `a straight flush to the ${FACE[top]}`;
  const times = k => [...new Set(ranks)].filter(r => ranks.filter(x => x === r).length >= k);
  const [four] = times(4), [three] = times(3), two = times(2), other = two.find(r => r !== three);
  if (four) return `four ${many(four)}`;
  if (three && other) return `a full house, ${many(three)} and ${many(other)}`;
  if (suited) return "a flush";
  if (straight(ranks)) return `a straight to the ${FACE[straight(ranks)]}`;
  if (three) return `three ${many(three)}`;
  if (two.length > 1) return `two pairs, ${many(two[0])} and ${many(two[1])}`;
  return two.length ? `a pair of ${many(two[0])}` : `${FACE[ranks[0]]} high`;
}

/* ---- table ---- */
const COINS = [[1000, "gold"], [500, "violet"], [100, "ink"], [25, "green"], [5, "red"], [1, "pale"]];
// A bet as stacks of chips: at most three stacks of five, the largest chips first.
function heap(amount) {
  const stacks = [];
  let left = Math.round(amount);
  for (const [worth, colour] of COINS) {
    const count = Math.min(5, Math.floor(left / worth));
    left %= worth;
    if (count && stacks.length < 3) stacks.push(`<span class="stack ${colour}">${"<i></i>".repeat(count)}</span>`);
  }
  return `<span class="heap" aria-hidden="true">${stacks.join("")}</span>`;
}
const STREET = ["Before the flop", "Flop", "Turn", "River"];
// Every bot has its own colour, as since V10.
const RIM = { suragunnar: "#e07a5f", svanar: "#7fb8e8", svanism: "#c79bd6", sursvan: "#8cd6ad" };
const portrait = name => `<span class="face" style="--c:${RIM[name.toLowerCase()] ?? "#e3a92b"}" aria-hidden="true"><svg><use href="#bird"/></svg></span>`;
const narrow = matchMedia("(max-width: 640px)");
// Our bot sits at the bottom and the others follow clockwise.
function around(b) {
  const seats = b.seats.toSorted((p, q) => p.seat - q.seat), us = Math.max(0, seats.findIndex(s => s.seat === b.hero));
  return seats.map((_, i) => seats[(us + i) % seats.length]).map((s, i) => {
    const turn = 2 * Math.PI * i / seats.length;
    const at = (wide, high) => `--x:${(50 - wide * Math.sin(turn)).toFixed(1)}%;--y:${(50 + high * Math.cos(turn)).toFixed(1)}%`;
    const chair = `--r:${(Math.atan2(narrow.matches ? 34 * Math.sin(turn) : 43 * Math.sin(turn), Math.cos(turn) * (narrow.matches ? 52 : 24)) * 180 / Math.PI).toFixed(0)}deg;`;
    return narrow.matches ? { s, seat: at(35, 38), bet: i ? at(20, 25) : "--x:27%;--y:78%", chair: chair + at(40, 41) } : { s, seat: at(39, 35), bet: i ? at(25, 20.5) : "--x:36%;--y:69%", chair: chair + at(41, 39) };
  });
}
// The last thing a player did on this street.
function lastMove(b, s) {
  const a = b.acts.findLast(x => x[0] === s.seat);
  if (!a || (a[1] !== b.street && a[2] !== "f")) return "";
  return { f: "Folds", x: "Checks", c: "Calls", r: b.street && !b.acts.some(x => x !== a && x[1] === a[1] && (x[2] === "r" || x[2] === "a")) ? "Bets" : "Raises", a: "All in" }[a[2]] ?? "";
}
function drawSeat(b, { s, seat }) {
  const us = s.seat === b.hero, over = b.result, open = pairs(us ? b.hole : over?.shown?.[s.seat]), did = over ? "" : lastMove(b, s);
  const kind = ["spot", us && "me", !s.in && "fold", !over && b.turn === s.seat && "turn", over?.winners?.includes(s.seat) && "won"].filter(Boolean).join(" ");
  const held = open.length ? cards(open.map(c => big(c, b.hand))) : s.in ? cards([0, 1].map(i => `<span class="card hid" data-k="${esc(b.hand)}${i}"></span>`)) : "";
  const act = did && b.acts.findLast(x => x[0] === s.seat)?.[2];
  return `<div class="${kind}" data-k="s${s.seat}" style="${seat}"><div class="held">${held}</div><div class="plate"><div class="cut">${esc(us ? b.bot : s.name)}</div><b>${live(s.stack)}</b>${s.seat === b.button ? `<i class="dealer" title="Dealer">D</i>` : ""}</div><span class="did ${did ? act : "none"}">${did}</span></div>`;
}
function drawFelt(b) {
  const places = b?.seats.length ? around(b) : around({ hero: 0, seats: [0, 1, 2, 3, 4, 5].map(seat => ({ seat })) });
  const room = places.map(p => `<i class="chair" data-k="c${p.s.seat}" style="${p.chair}"></i>`).join("")
    + `<div class="oval" data-k="oval"><div class="cloth"><span class="logo"><svg aria-hidden="true"><use href="#bird"/></svg>SVANBOT</span></div></div>`;
  if (!b?.seats.length) { draw(el("felt"), `${room}<p class="quiet" data-k="quiet">${b ? `${esc(b.bot)}: ${doing(b).toLowerCase()}` : "No bot yet"}</p>`); return; }
  const board = pairs(b.board), row = [0, 1, 2, 3, 4].map(i => board[i] ? big(board[i], b.hand) : `<span class="card gap" data-k="gap${i}"></span>`);
  const net = b.result?.net ?? 0;
  const end = b.result ? `<p class="verdict ${net > 0 ? "won" : ""}" data-k="end">${net ? `${esc(b.bot)} ${net > 0 ? "wins" : "loses"} ${num(Math.abs(net))}` : "Hand over"}</p>` : "";
  draw(el("felt"), room + `<div class="centre" data-k="centre">${cards(row)}<span class="pot" title="Pot">${b.pot ? heap(b.pot) : ""}${live(b.pot)}</span>${end}</div>`
    + places.filter(p => p.s.bet && !b.result).map(p => `<span class="put" data-k="b${esc(b.hand)}${b.street}${p.s.seat}" style="${p.bet}">${heap(p.s.bet)}<b>${live(p.s.bet)}</b></span>`).join("")
    + places.map(p => drawSeat(b, p)).join(""));
}

const moveText = label => label.startsWith("raise ") ? `raise to ${num(label.slice(6))}` : label;
function thoughts(b) {
  const name = esc(b.bot), t = b.think;
  if (!b.seats.length) return `<h2>${resting(b) ? "Resting" : "No table"}</h2><p class="dim">What ${name} thinks appears here during a hand.</p>`;
  if (!state.owner) return `<h2>Our side is hidden</h2><p class="dim">Our cards and thoughts are for the owner. “Show our cards” opens them with the key.</p>`;
  if (b.hero < 0) return `<h2>Just sat down</h2><p class="dim">${name} plays from the next hand.</p>`;
  if (!t) return `<h2>${b.turn === b.hero ? "Thinking" : "Waiting for its turn"}</h2><p class="dim">${b.hole ? upper(spoken(b.hole)) : ""}</p>`;
  const best = t.options.toSorted((a, b) => b[1] - a[1]).slice(0, 5), list = t.options.filter(o => best.includes(o) || o[0] === t.move);
  const worth = list.map(o => o[1]), high = Math.max(1, ...worth), low = Math.max(-high, Math.min(0, ...worth)), part = v => 100 * v / (high - low);
  const rows = list.map(([label, value, error]) => {
    const v = Math.max(low, value);
    return `<div class="choice ${label === t.move ? "took" : ""}"><span>${esc(upper(moveText(label)))}</span><i style="--from:${part(Math.min(0, v) - low)}%;--wide:${Math.max(1, part(Math.abs(v)))}%"></i><span class="n">${gain(value)}${error ? ` <small>±${num(error)}</small>` : ""}</span></div>`;
  });
  return `<div><h2>${esc(upper(moveText(t.move)))}</h2><p class="dim">with ${spoken(b.hole)}${b.board ? `: ${named(b.hole + b.board)}` : ""}</p></div>
    <div><i class="chance" style="--p:${100 * t.win}%"></i><p><b>${percent(t.win, 1)}</b> to win when it decided${t.samples ? `, by ${num(t.samples)} trials` : ""}</p></div>
    ${rows.length > 1 ? `<div><h3>Expected chips for each choice</h3>${rows.join("")}</div>` : ""}`;
}
// The hand as a story, street by street.
function story(b) {
  const who = seat => seat === b.hero ? `<b>${esc(b.bot)}</b>` : esc(b.seats.find(s => s.seat === seat)?.name ?? `seat ${Number(seat) + 1}`);
  const VERB = { f: "folds", x: "checks", c: "calls with", r: "puts in", a: "goes all in with" };
  const parts = STREET.map((title, i) => [title, b.acts.filter(a => a[1] === i)]).filter(([, acts]) => acts.length)
    .map(([title, acts]) => `<p><small>${title}</small><br>${acts.map(([seat, , kind, added]) => `${who(seat)} ${VERB[kind] ?? ""}${added ? ` ${num(added)}` : ""}`).join(", ")}</p>`);
  for (const [seat, held] of Object.entries(b.result?.shown ?? {})) parts.push(`<p>${who(Number(seat))} shows ${spoken(held)}: ${named(held + b.board)}</p>`);
  return parts.join("") || `<p class="dim">Nothing has happened yet.</p>`;
}
// What the bot has: in all, here, and in the bank.
const mine = b => b.seats.find(s => s.seat === b.hero);
// One plain line for what is happening at the watched bot's table, from what every guest may see.
const SAID = { f: "folds", x: "checks", c: "calls", r: "raises", a: "goes all in" };
function commentary(b) {
  if (!b) return "";
  if (!b.seats.length) return resting(b) ? `${esc(b.bot)} is resting.` : `${esc(b.bot)} is not at a table.`;
  const seat = i => b.seats.find(s => s.seat === i), name = i => i === b.hero ? esc(b.bot) : esc(seat(i)?.name ?? "A player");
  if (b.result) {
    const net = b.result.net ?? 0;
    return `Hand over.${net ? ` ${esc(b.bot)} ${net > 0 ? "won" : "lost"} ${num(Math.abs(net))}.` : ""}`;
  }
  if (!b.hand) return "Waiting for the next hand.";
  const acts = b.acts.filter(a => a[1] === b.street), last = acts.at(-1);
  // `turn` is only ever our own seat, and stays a moment after we have acted: then it is over unless somebody raised.
  const ours = acts.findLastIndex(a => a[0] === b.turn), next = seat(b.turn) && (ours < 0 || acts.slice(ours + 1).some(a => a[2] === "r" || a[2] === "a"));
  const said = last ? `${name(last[0])} ${SAID[last[2]] ?? "acts"}.` : "No action yet.";
  return [`<b>${STREET[b.street] ?? ""}</b>:`, said, b.pot ? `Pot ${num(b.pot)}.` : "", next ? `${name(b.turn)} to act.` : ""].join(" ");
}
function drawMoney(b) {
  const r = b && standing(b), s = b && mine(b), out = [];
  if (b) {
    const total = b.score ?? r?.score, here = atTable(b) && s;
    if (total != null) out.push(tile(live(total), "season chips"));
    out.push(tile(here ? live(s.stack) : "–", "chips at this table"));
    out.push(tile(b.bank == null ? "–" : live(b.bank), "in the bank, off the table"));
    out.push(tile(here ? live(b.here_net, "gain") : "–", here ? `won here, ${count(b.here_hands, "hand")}` : "won at this table", here ? colour(b.here_net) : ""));
    if (r) {
      out.push(tile(`#${num(r.rank)}`, "season rank"));
      out.push(tile(gain(r.won), `won this season, ${count(r.hands, "hand")}`, colour(r.won)));
      out.push(tile(num(r.rebuys), r.rebuys === 1 ? "rebuy" : "rebuys"));
    }
  }
  el("money").hidden = !out.length;
  draw(el("money"), out.join(""));
}
// Its latest hands as bars, oldest first, and how it plays by its own hand log.
function drawForm(b) {
  const hands = (b?.recent ?? []).toReversed(), sum = hands.reduce((all, h) => all + h.net, 0), most = Math.max(1, ...hands.map(h => Math.abs(h.net)));
  draw(el("formname"), b ? `${esc(b.bot)}: latest hands` : "Latest hands");
  draw(el("formsub"), hands.length ? `the last ${num(hands.length)}: ${n(gain(sum), colour(sum))} chips` : "");
  // Square roots, so that one huge pot does not flatten the others.
  const bar = h => { const tall = h.net ? Math.max(3, 48 * Math.sqrt(Math.abs(h.net) / most)) : 0; return `<i class="${h.net > 0 ? "won" : "lost"}" data-k="${esc(h.id)}" title="${gain(h.net)}" style="--tall:${tall}%;--top:${h.net > 0 ? 100 * (50 - tall) / (100 - tall) : 100 * 50 / (100 - tall)}%"></i>`; };
  draw(el("runs"), hands.length ? `<div class="bars" role="img" aria-label="Chips won and lost in the last ${hands.length} hands">${hands.map(bar).join("")}</div>` : `<p class="dim">No finished hands yet.</p>`);
  const r = b?.read, part = (some, all, name) => all ? `<div><b class="n">${percent(some, all)}</b><i class="meter" style="--p:${100 * some / all}%"></i><small>${name}, of ${num(all)}</small></div>` : "";
  draw(el("form"), r?.hands ? part(r.plays, r.hands, "hands it plays") + part(r.raises, r.hands, "raises before the flop") + part(r.folds, r.faced, "folds to bets after it") : "");
}
function drawFleet(b) {
  const all = state.bots, sum = f => all.reduce((total, x) => total + (f(x) || 0), 0), won = sum(x => tally(x).net), hands = sum(x => tally(x).hands);
  const fact = (value, name) => `<div><b>${value}</b><small>${name}</small></div>`;
  draw(el("fleet"), `<div class="sums">${fact(live(sum(x => x.score)), "season chips in all")}${fact(live(sum(x => atTable(x) ? mine(x)?.stack : 0)), "on the tables")}${fact(live(sum(x => x.bank)), "in the bank")}${fact(`<span class="${colour(won)}">${live(won, "gain")}</span>`, `won in ${count(hands, "hand")}`)}</div>`
    + all.map(x => { const r = standing(x); return `<button class="mate" data-k="${esc(x.bot)}" data-bot="${esc(x.bot)}" aria-current="${x === b}">${portrait(x.bot)}<span><b class="cut">${esc(x.bot)}</b><small>${r ? `#${num(r.rank)} · ` : ""}${doing(x)}</small></span><span><b class="n">${x.score == null ? "–" : live(x.score)}</b><small>${tally(x).hands ? n(gain(tally(x).net), colour(tally(x).net)) : "no hands"}</small></span></button>`; }).join(""));
}
el("fleet").addEventListener("click", event => {
  const row = event.target.closest("[data-bot]");
  if (!row) return;
  watch(row.dataset.bot);
  scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" });
});
function drawTable() {
  const b = state.bots.find(x => x.bot === watched) ?? state.bots[0];
  draw(el("tabs"), state.bots.map(x => `<button data-bot="${esc(x.bot)}" aria-pressed="${x === b}" class="${resting(x) ? "off" : ""}">${portrait(x.bot)}<span><b class="cut">${esc(x.bot)}</b><small>${atTable(x) && x.score != null ? `${n(num(x.score))} chips` : doing(x)}</small></span></button>`).join(""));
  draw(el("say"), commentary(b));
  drawMoney(b);
  drawForm(b);
  drawFleet(b);
  drawFelt(b);
  if (draw(el("mind"), b ? `${thoughts(b)}<div class="story" tabindex="0" role="group" aria-label="This hand">${story(b)}</div>` : "<h2>No bot yet</h2>")) {
    const box = el("mind").querySelector(".story");
    if (box) box.scrollTop = box.scrollHeight;
  }
  draw(el("here"), b?.seats.filter(s => s.seat !== b.hero).map(s => person(s, "")).join("") || `<p class="dim">Nobody.</p>`);
}
function watch(name) {
  watched = name;
  try { localStorage.setItem("watch", name); } catch { /* private window: not remembered */ }
  drawTable();
}
el("tabs").addEventListener("click", event => {
  const tab = event.target.closest("button");
  if (tab) watch(tab.dataset.bot);
});
addEventListener("keydown", event => {
  const b = state?.bots[Number(event.key) - 1];
  if (b && location.hash === "#table" && !event.ctrlKey && !event.metaKey && !event.altKey) watch(b.bot);
});

/* ---- players ---- */
const ENOUGH = 30;
function kind(r) {
  if (r.hands < ENOUGH) return "Too few hands to say";
  const plays = r.plays / r.hands, folds = r.faced < 20 ? null : r.folds / r.faced;
  const cardsIn = plays < .18 ? "Very careful" : plays < .32 ? "Careful" : plays < .5 ? "Loose" : "Plays nearly any hand";
  return cardsIn + (folds == null ? "" : folds > .55 ? ", lets go when bet at" : folds < .35 ? ", hard to push out" : "");
}
function person(s, where) {
  const r = s.read, facts = [`${n(num(s.stack))} chips`, s.rank && n(`#${s.rank}`), where ? `plays ${esc(where)}` : !s.in && "folded"].filter(Boolean).join(" · ");
  const read = r ? `<dl><div><dt>plays</dt><dd>${percent(r.plays, r.hands)}</dd></div><div><dt>raises</dt><dd>${percent(r.raises, r.hands)}</dd></div><div><dt>folds to bets</dt><dd>${percent(r.folds, r.faced)}</dd></div></dl><small>${kind(r)}. ${count(r.hands, "hand")} seen.</small>` : state.owner ? "<small>New to us.</small>" : "";
  return `<div class="person ${s.in || where ? "" : "fold"}"><h3 class="cut">${esc(s.name)}</h3><p><small>${facts}</small></p>${read}</div>`;
}
let sortBy = "hands";
const SORT = { hands: r => -r.read.hands, rank: r => r.rank || Infinity, plays: r => -r.read.plays / r.read.hands };
function drawMet() {
  const all = state.rivals, text = el("find").value.trim().toLowerCase();
  el("tools").hidden = !all.length;
  draw(el("metsub"), all.length ? `${count(all.length, "player")}, counted from our own hands` : "");
  if (!all.length) { draw(el("met"), `<p class="dim">${state.owner ? "Nobody yet. The list grows with every hand." : "How others play is for the owner. “Show our cards” opens it with the key."}</p>`); return; }
  // Shares of a handful of hands would lead every list.
  const list = all.filter(r => r.name.includes(text) && (sortBy !== "plays" || r.read.hands >= ENOUGH));
  const key = SORT[sortBy];
  list.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  draw(el("met"), !list.length ? `<p class="dim">No such player.</p>` : `<table><thead><tr><th class="l" scope="col">Player</th><th scope="col">Hands</th><th scope="col">Plays</th><th scope="col">Raises</th><th scope="col">Folds to bets</th><th class="kind" scope="col">Style</th></tr></thead><tbody>${list.map(({ name, rank, read: r }) =>
    `<tr><td class="l"><div class="cut">${esc(name)}</div>${rank ? `<small>#${num(rank)}</small>` : ""}</td><td>${num(r.hands)}</td><td>${percent(r.plays, r.hands)}</td><td>${percent(r.raises, r.hands)}</td><td>${percent(r.folds, r.faced)}</td><td class="kind">${kind(r)}</td></tr>`).join("")}</tbody></table>`);
}
el("find").addEventListener("input", () => state && drawMet());
el("sort").addEventListener("click", event => {
  const choice = event.target.closest("button");
  if (!choice) return;
  sortBy = choice.dataset.by;
  for (const b of el("sort").children) b.setAttribute("aria-pressed", b === choice);
  drawMet();
});
function drawPlayers() {
  const all = state.bots.flatMap(b => b.seats.filter(s => s.seat !== b.hero).map(s => ({ s, bot: b.bot })));
  all.sort((a, b) => (a.s.rank || Infinity) < (b.s.rank || Infinity) ? -1 : 1);
  draw(el("nowsub"), all.length ? `${count(all.length, "player")}, best season rank first` : "");
  draw(el("nowlist"), all.map(p => person(p.s, p.bot)).join("") || `<p class="dim">Nobody. No bot is at a table.</p>`);
  drawMet();
}

/* ---- hands ---- */
const ENDED = { fold: "Folded", won: "Everyone else folded", show: "Showdown" };
function drawHands() {
  const all = state.bots.flatMap(b => b.recent.map(h => ({ ...h, bot: b.bot }))).sort((a, b) => b.at - a.at);
  const sum = all.reduce((total, h) => total + h.net, 0);
  draw(el("handsub"), all.length ? `the last ${num(all.length)}: ${n(gain(sum), colour(sum))} chips` : "");
  draw(el("feed"), all.map(h => {
    const hole = pairs(h.hole), board = pairs(h.board), made = h.end === "show" && hole.length && board.length ? ` with ${named(h.hole + h.board)}` : "";
    return `<li><time class="n dim">${h.at ? TIME.format(h.at) : ""}</time><b class="cut">${esc(h.bot)}</b><span>${cards(hole.length ? hole.map(c => card(c)) : [BACK, BACK])}</span><span>${board.length ? cards(board.map(c => card(c))) : `<small>No flop</small>`}</span><span class="sum n ${colour(h.net)}">${gain(h.net)}</span><small class="how">${ENDED[h.end] ?? ""}${made}${h.net <= 0 && h.pot ? `, the winner made ${num(h.pot)}` : ""}</small></li>`;
  }).join("") || `<li>No finished hands yet.</li>`);
}

/* ---- updates ---- */
// A version is one line: its id, then what it changes.
const idOf = version => version.split(" ", 1)[0];
const change = version => esc(version.slice(idOf(version).length).trim() || version);
const versionText = version => `${change(version)} <small>${esc(idOf(version))}</small>`;
const HEAD = { asked: "Checking the new version", waiting: "Waiting for a gap between hands", trial: "New version on trial", back: "Going back to the version before" };
const PLACE = { asked: 0, waiting: 1, trial: 2, back: 3 };

// The updater takes an order off the desk before it checks, and reports only afterwards.
function step(v) {
  if (v.phase !== "idle") return v.phase;
  return ordered && ordered.log === (v.log[0]?.at ?? 0) && Date.now() - ordered.at < 90 * SECOND ? "asked" : "idle";
}
// The bots run an older version than the website when nothing they use has changed since.
const playOn = (v, version) => v.bots && idOf(v.bots) !== idOf(version);
function about(v, phase) {
  if (phase === "asked") return "Every file is checked and each program tests itself. Play goes on meanwhile.";
  if (phase === "trial" && playOn(v, v.to)) return "The bots play on: nothing they use has changed. Only the website is tried. If it does not answer, the old version comes back by itself.";
  if (phase === "trial") return v.before ? "The seats are kept. All bots must return and play for a minute, else the old version comes back by itself. This takes one to five minutes." : "No bot was on before the restart, so only the programs and the website are tried.";
  if (phase === "back") return `The new version did not do well. ${v.from ? `“${change(v.from)}” is being put back.` : ""}`;
  const ends = state.season?.ends ?? 0, playing = state.bots.filter(b => b.state === "playing").length;
  if (ends && Math.abs(clock() - ends) < 30 * MINUTE) return "Nothing restarts within half an hour of a season change. It goes on after that.";
  return `${playing ? `${count(playing, "bot is", "bots are")} in a hand. ` : ""}It starts when nobody is in a hand, or after ten minutes.`;
}
function progress(v, phase) {
  const names = ["Check", "Wait for a gap", "Trial", phase === "back" ? "Go back" : "Done"], here = PLACE[phase];
  const steps = names.map((name, i) => `<li class="${i === here ? "here" : i > here ? "" : phase === "back" && i === 2 ? "failed" : "done"}"${i === here ? ` aria-current="step"` : ""}>${name}</li>`);
  const returned = phase === "trial" && v.before ? `<div class="back"><p><b class="n">${num(v.reached)} of ${num(v.before)}</b> ${v.before === 1 ? "bot is" : "bots are"} back</p><i style="--p:${Math.min(100, 100 * v.reached / v.before)}%"></i></div>` : "";
  return `<div class="top"><h2 role="status">${HEAD[phase]}</h2>${v.since ? `<p class="dim">for ${timer(v.since)}</p>` : ""}</div>
    <ol class="path">${steps.join("")}</ol>${returned}<p class="dim">${about(v, phase)}</p>`;
}
const offer = v => `<div class="offer"><div><h3>New version ready</h3><p>${versionText(v.ready)}</p>${v.failed ? `<p class="down">It was tried before and did not work.</p>` : ""}</div>${state.owner ? `<button class="go" data-act="install" data-id="${esc(idOf(v.ready))}">${v.failed ? "Try it again" : "Update the bots"}</button>` : "<small>The owner decides when it goes in.</small>"}</div>`;
function calm(v) {
  const undone = v.log[0]?.kind === "undone";
  const [lamp, title] = undone ? ["bad", "The last update was undone"] : v.ready ? ["wait", "An update is ready"] : ["good", "Up to date"];
  return `<h2><i class="lamp ${lamp}"></i>${title}</h2>${undone ? `<p class="dim">${esc(v.log[0].text)}</p>` : ""}${v.ready ? offer(v) : ""}`;
}
function drawUpdates() {
  const v = state.version, phase = step(v), busy = phase !== "idle", off = busy ? "disabled" : "";
  el("mark").hidden = !busy && !v.ready;
  el("notice").hidden = !busy && !v.ready;
  draw(el("notice"), busy ? `<div class="offer"><div><h3>${HEAD[phase]}</h3>${v.since ? `<p class="dim">for ${timer(v.since)}</p>` : ""}</div><a class="button" href="#updates">Follow the update</a></div>` : v.ready ? offer(v) : "");
  draw(el("version"), v.live ? `, version ${esc(idOf(v.live))}` : "");
  for (const id of ["totals", "more"]) el(id).hidden = !v.live;
  if (!v.live) { draw(el("now"), `<h2>No updater here</h2><p class="dim">It has not reported yet, or is not set up on this machine.</p>`); return; }

  const runs = phase === "trial" && v.to ? v.to : phase === "back" && v.from ? v.from : v.live;
  draw(el("now"), (busy ? progress(v, phase) : calm(v)) + `<div class="lives"><small>${phase === "trial" ? "On trial now" : "Running now"}</small><b>${change(runs)}</b><small>${esc(idOf(runs))}${v.running_since ? `, since ${date(v.running_since)}, for ${timer(v.running_since)}` : ""}</small>${playOn(v, runs) ? `<p class="dim">Only the website changed. The bots play on as of ${esc(idOf(v.bots))}.</p>` : ""}</div>`
    + (v.to && phase !== "trial" && phase !== "back" ? `<div><small>Going in next</small><p>${versionText(v.to)}</p></div>` : ""));
  draw(el("totals"), tile(num(v.installed), "updates installed") + tile(num(v.undone), "undone by itself") + tile(num(v.refused), "refused before they went in") + tile(v.updated ? before(v.updated) : "–", "last good update"));
  draw(el("log"), v.log.map(e => {
    const sort = ["installed", "undone", "refused"].includes(e.kind) ? e.kind : "note";
    return `<li><span class="sort ${sort}">${upper(sort)}</span><span>${sort === "installed" ? versionText(e.text.replace("Installed ", "")) : esc(e.text)}</span><small class="n">${date(e.at)}</small></li>`;
  }).join("") || "<li><span>Nothing yet.</span></li>");
  draw(el("auto"), `<div><h2 id="autoname">Update by itself</h2><p class="dim">${v.auto ? "New versions go in without asking. One that failed is not tried again." : "New versions wait for the owner."}</p></div>${state.owner ? `<button role="switch" aria-checked="${v.auto}" aria-labelledby="autoname" data-act="${v.auto ? "manual" : "auto"}" ${off}></button>` : `<b>${v.auto ? "On" : "Off"}</b>`}`);
  draw(el("kept"), v.kept.map(line => `<li><span>${versionText(line)}</span>${state.owner ? `<button data-act="back" data-id="${esc(idOf(line))}" aria-label="Go back to ${esc(idOf(line))}" ${off}>Go back</button>` : "<i></i>"}</li>`).join("") || "<li><span>None yet. From the next update on, the version before is kept.</span></li>");
}
function tell(text) {
  el("note").textContent = text;
  el("note").hidden = !text;
}
let sending = false;
document.addEventListener("click", async event => {
  const button = event.target.closest("button[data-act]");
  if (!button || sending) return;
  const { act, id = "" } = button.dataset;
  sending = true;
  try {
    const reply = await fetch("/update", { method: "POST", body: new URLSearchParams({ act, id }) });
    tell(reply.ok ? "" : await reply.text());
    if (reply.ok && id) {
      ordered = { at: Date.now(), log: state.version.log[0]?.at ?? 0 };
      drawUpdates();
      setTimeout(drawUpdates, 91 * SECOND);
    }
  } catch { tell("The website did not answer. Please try again."); }
  sending = false;
});

/* ---- pages and news ---- */
const PAGES = Array.from(document.querySelectorAll("article"), a => a.id);
const DRAW = {
  home() { const b = leader(); drawHero(b); drawTiles(b); drawMoments(); drawTrouble(); drawOps(); drawSeason(b); drawCrew(); },
  table: drawTable, players: drawPlayers, hands: drawHands, updates: drawUpdates,
};
let page = "home", asked = 0;
function drawAll() {
  asked = 0;
  if (!state) return;
  DRAW[page]();
  // The mark on the menu and the box on the home page tell of a new version.
  if (page !== "updates") drawUpdates();
  count_on();
}
// However many changes arrive, one picture per frame is enough.
const redraw = () => { asked ||= requestAnimationFrame(drawAll); };
function openPage() {
  page = PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home";
  for (const id of PAGES) el(id).hidden = id !== page;
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === `#${page}`) link.ariaCurrent = "page"; else link.ariaCurrent = null;
  }
  document.title = page === "home" ? "Svan" : `${upper(page)} | Svan`;
  drawAll();
  scrollTo(0, 0);
}
addEventListener("hashchange", openPage);
document.querySelector(".jump").addEventListener("click", event => { event.preventDefault(); el("main").focus(); });
el("unlock").addEventListener("click", () => el("door").showModal());
el("close").addEventListener("click", () => el("door").close());
el("leave").addEventListener("click", async () => {
  try {
    const reply = await fetch("/logout", { method: "POST" });
    if (reply.ok) location.reload(); else tell(await reply.text());
  } catch { tell("The website did not answer. You are still signed in."); }
});
new ResizeObserver(redraw).observe(el("main"));
setInterval(count_on, SECOND);

function news(next) {
  const first = !state;
  // Those that rest go last, so the number keys start with a bot that plays.
  next.bots.sort((a, b) => resting(a) - resting(b));
  state = next;
  if (state.version.phase !== "idle") ordered = null;
  if (first) {
    try { watched = localStorage.getItem("watch") ?? ""; } catch { /* private window */ }
    const old = state.bots.find(b => b.bot === watched);
    if (!old || resting(old)) watched = leader()?.bot ?? "";
  }
  redraw();
}
// The whole picture. Asked for at the start, after every gap, and in turns when the stream won't work.
async function ask() {
  const reply = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(6 * SECOND) });
  if (!reply.ok) throw new Error(reply.status);
  const next = await reply.json();
  ahead = next.now - Date.now();
  news(next);
  el("unlock").hidden = state.owner;
  el("leave").hidden = !state.owner;
  if (state.ended) tell("Your sign-in has ended. Press “Show our cards” and sign in again with the same key as before.");
}
function say(lost) {
  const on = state?.bots.filter(active).length;
  el("line").textContent = lost ? "No connection, retrying" : on ? `Live, ${count(on, "bot")} on` : "No bot on";
  el("line").className = lost ? "lost" : "";
}
function told(kind, message) {
  if (message.now < state.now) return;
  ahead = message.now - Date.now();
  if (kind === "rest") news({ ...state, ...message.rest, now: message.now });
  else {
    const i = state.bots.findIndex(b => b.bot === message.bot.bot);
    news({ ...state, now: message.now, bots: i < 0 ? [...state.bots, message.bot] : state.bots.with(i, message.bot) });
  }
  say(false);
}
let stream = null, again = 0, broken = 0;
function listen() {
  clearTimeout(again);
  stream?.close();
  if (document.hidden) return;
  let early = [];
  const mine = stream = new EventSource("/api/stream");
  const hear = kind => event => { const message = JSON.parse(event.data); if (early) early.push([kind, message]); else told(kind, message); };
  for (const kind of ["bot", "rest"]) mine.addEventListener(kind, hear(kind));
  const fail = async () => {
    if (mine !== stream) return;
    mine.close();
    // Without a stream we ask now and then, and keep trying to get it back.
    broken++;
    try { await ask(); say(false); } catch { say(true); }
    again = setTimeout(listen, Math.min(5, broken) * SECOND);
  };
  mine.onerror = fail;
  mine.onopen = async () => {
    // What changes while we fetch the whole picture is told right after it.
    try { await ask(); } catch { fail(); return; }
    const missed = early;
    early = null;
    broken = 0;
    say(false);
    for (const [kind, message] of missed) told(kind, message);
  };
}
document.addEventListener("visibilitychange", listen);
openPage();
listen();
