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
    // Left empty here and drawn by itself before (a felt on the command page): what it holds is its own.
    if (!want.firstChild && drawn.has(have)) continue;
    if (want.dataset?.v === undefined || before === undefined) match(have, want);
    else if (before !== want.dataset.v) glide(have, Number(before), Number(want.dataset.v));
  }
  while (at) { const gone = at; at = at.nextSibling; if (!gone.leaving) leave(gone); }
  for (const node of keyed.values()) if (node.parentNode === old && !node.leaving) leave(node);
}
function glide(node, from, to) {
  const write = FORMAT[node.dataset.how], begin = performance.now(), run = node.run = {};
  from = node.shown ?? from;
  if (!moving() || document.hidden) { node.shown = undefined; node.textContent = write(to); return; }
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
  if (!node.classList?.contains("put") || !moving() || document.hidden) { node.remove(); return; }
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
  if (state && page === "home") draw(el("pulse"), Pulse.picture(state.bots, clock()));
  if (state && page === "command") draw(el("pulse2"), Pulse.picture(state.bots, clock()));
  for (const t of document.querySelectorAll("time[data-from]")) t.textContent = lasting(clock() - t.dataset.from);
  for (const t of document.querySelectorAll("time[data-ago]")) {
    const gone = clock() - t.dataset.ago;
    t.textContent = gone < MINUTE ? "a moment ago" : `${lasting(gone).split(" ").slice(0, 2).join(" ")} ago`;
  }
  // Refresh owner health/incidents on a timer, whether or not the stream sends something.
  if (!document.hidden && state?.owner && !healthLoading && Date.now() - examined > 30 * SECOND) askHealth();
  // Our sign-in is over: connect again, as a guest.
  if (state?.until && clock() > state.until) { state.until = 0; listen(); }
  // An owner stream can be re-keyed on the server (sign out everywhere elsewhere) without an SSE error.
  if (!document.hidden && state?.owner && Date.now() - lastHeard > MINUTE && !heardLoading) {
    heardLoading = true;
    ask().catch(() => {}).finally(() => { heardLoading = false; });
  }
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
function raceOf(b) {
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
  const all = raceOf(b), last = all.at(-1);
  if (!last) return null;
  const start = all.find(p => p.at >= last.at - DAY);
  const hours = (last.at - start.at) / HOUR;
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

/* ---- tables and charts ---- */
// Every table on the page: a click on a column's name sorts by it, a second click turns it round. `columns` are
// { name, get (what it sorts by), show (its HTML), left, up (smallest first), wide (not on a phone), hint }.
const sorts = new Map(), tables = new Map();
function table(id, columns, rows, { by = null, key, kind = () => "", most = Infinity, none = "Nothing yet." }) {
  tables.set(id, { columns, again: () => table(id, columns, rows, { by, key, kind, most, none }) });
  if (!rows.length) { draw(el(id), `<p class="dim">${none}</p>`); return; }
  const sort = sorts.get(id) ?? (by === null ? null : { at: by, down: !columns[by].up });
  const list = sort ? sorted(rows, columns[sort.at].get, sort.down) : rows;
  const cls = c => `${c.left ? "l" : ""} ${c.wide ? "wide" : ""} ${c.cls ?? ""}`.trim();
  const head = columns.map((c, i) => `<th scope="col" class="${cls(c)}"${sort?.at === i ? ` aria-sort="${sort.down ? "descending" : "ascending"}"` : ""}>${c.get ? `<button data-sort="${i}" data-table="${id}"${c.hint ? ` data-tip="${esc(c.hint)}"` : ""}>${c.name}</button>` : c.name}</th>`).join("");
  const body = list.slice(0, most).map((r, i) => `<tr data-k="${esc(key(r))}" class="${kind(r, list[i - 1], sort)}">${columns.map(c => `<td class="${cls(c)}">${c.show(r)}</td>`).join("")}</tr>`).join("");
  draw(el(id), `<div class="scroll"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
}
// What is not known goes last, whichever way it is sorted.
function sorted(rows, get, down) {
  return rows.toSorted((a, b) => {
    const x = get(a), y = get(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
  });
}
document.addEventListener("click", event => {
  const head = event.target.closest("[data-sort]");
  if (!head) return;
  const { columns, again } = tables.get(head.dataset.table), at = Number(head.dataset.sort), was = head.closest("th").getAttribute("aria-sort");
  sorts.set(head.dataset.table, { at, down: was ? was === "ascending" : !columns[at].up });
  again();
});

const share = (part, whole) => whole ? part / whole : null;
const per100 = (net, hands) => { const bb = state.bots.find(b => b.bb)?.bb; return hands && bb ? net / hands / bb * 100 : null; };
const maybe = (value, show) => value == null ? `<span class="dim">–</span>` : show(value);
const signed = x => maybe(x, v => n(gain(v), colour(v)));
const whole = x => maybe(x, v => `${Math.round(100 * v)}%`);
// A name that opens the player's profile.
const who = (name, extra = "") => `<button class="who cut ${extra}" data-who="${esc(name)}">${esc(name)}</button>`;
const legend = parts => `<p class="legend">${parts.map(([name, colour]) => `<span style="--c:${colour}">${name}</span>`).join("")}</p>`;

// A line chart over time. `lines` are { name, colour, values }, one value for each of `times`; null leaves a gap.
const plots = new Map();
function plot(id, times, lines, show, { floor = null, label = "", marks = [] } = {}) {
  const all = lines.flatMap(l => l.values).filter(v => v != null), W = 600, H = 170;
  const least = Math.min(...all, 0), most = Math.max(...all, floor ?? 0), room = (most - least || 1) * .08;
  const low = least < 0 ? least - room : 0, high = most + room, start = times[0], end = times.at(-1);
  const x = t => (t - start) / (end - start || 1) * W, y = v => H - (v - low) / (high - low) * H;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5].map(s => floor ? s / 100 : s).find(s => (high - low) / s <= 4) ?? 1e6;
  const levels = []; for (let v = Math.ceil(low / step) * step; v < high; v += step) levels.push(v);
  const path = l => { let pen = "M"; return l.values.map((v, i) => { if (v == null) { pen = "M"; return ""; } const at = `${pen}${x(times[i]).toFixed(1)},${y(v).toFixed(1)}`; pen = "L"; return at; }).join(""); };
  plots.set(id, { times, lines, show });
  return `<div class="plot" data-plot="${id}" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${marks.filter(m => m > start && m < end).map(m => `<path class="moment" d="M${x(m).toFixed(1)},0V${H}"/>`).join("")}${levels.map(v => `<path class="${v === 0 ? "zero" : "rule"}" d="M0,${y(v).toFixed(1)}H${W}"/>`).join("")}${lines.map(l => `<path style="stroke:${l.colour}" d="${path(l)}"/>`).join("")}</svg>${levels.map(v => `<small class="level" style="top:${(y(v) / H * 100).toFixed(1)}%">${show(v)}</small>`).join("")}<i class="cursor" hidden></i></div>
    <p class="when"><small>${date(start)}</small><small>${date(end)}</small></p>`;
}
// One tip for the whole page: `data-tip` on anything, or the nearest moment of a line chart.
function tip(html, x, y) {
  const box = el("tip");
  const canPopover = typeof box.showPopover === "function";
  if (!html) {
    if (canPopover) { if (box.matches(":popover-open")) box.hidePopover(); } else box.hidden = true;
    return;
  }
  draw(box, html);
  if (canPopover) { if (!box.matches(":popover-open")) box.showPopover(); } else {
    const home = document.fullscreenElement ?? [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
    if (box.parentNode !== home) home.append(box);
    box.hidden = false;
  }
  box.style.left = `${Math.min(Math.max(8, x + 14), innerWidth - box.offsetWidth - 8)}px`;
  box.style.top = `${y - box.offsetHeight - 12 < 8 ? y + 18 : y - box.offsetHeight - 12}px`;
}
const uncross = () => { for (const line of document.querySelectorAll(".plot .cursor")) line.hidden = true; };
document.addEventListener("pointermove", event => {
  const chart = event.target.closest?.("[data-plot]"), thing = event.target.closest?.("[data-tip]");
  uncross();
  if (!chart) { tip(thing ? esc(thing.dataset.tip) : "", event.clientX, event.clientY); return; }
  const { times, lines, show } = plots.get(chart.dataset.plot), box = chart.getBoundingClientRect(), span = times.at(-1) - times[0];
  const at = times[0] + (event.clientX - box.left) / box.width * span;
  const i = times.reduce((best, t, j) => Math.abs(t - at) < Math.abs(times[best] - at) ? j : best, 0), line = chart.querySelector(".cursor");
  line.hidden = false;
  line.style.left = `${100 * (times[i] - times[0]) / (span || 1)}%`;
  tip(`<b>${date(times[i])}</b>${lines.map(l => `<span style="--c:${l.colour}">${esc(l.name)} ${l.values[i] == null ? "–" : show(l.values[i])}</span>`).join("")}`, event.clientX, event.clientY);
});
document.addEventListener("focusin", event => {
  const thing = event.target.closest("[data-tip]"), box = thing?.getBoundingClientRect();
  if (thing?.matches(":focus-visible")) tip(esc(thing.dataset.tip), box.left, box.top); else tip("");
});
// Bars that hang from a middle line: right is won, left is lost.
function sides(rows) {
  const most = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  return `<div class="sides">${rows.map(r => `<div data-k="${esc(r.name)}"><span class="cut">${r.html ?? esc(r.name)}</span><i class="${r.value < 0 ? "lost" : "won"}" style="--wide:${(50 * Math.abs(r.value) / most).toFixed(1)}%"></i><b class="n ${colour(r.value)}">${gain(r.value)}</b></div>`).join("")}</div>`;
}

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
  const s = state.season;
  if (!b) { draw(el("score"), "<h1>Svan</h1><p>No bot has been started yet.</p>"); draw(el("corewords"), ""); if (page === "home") Core.tell([], ""); return; }
  // The bot whose table lights the core: ours to look at if it plays, else one that does.
  const main = state.bots.find(x => x.bot === watched && x.seats.length) ?? state.bots.find(x => x.seats.length) ?? b;
  const on = state.bots.filter(active).length, won = state.bots.reduce((all, x) => all + tally(x).net, 0), hands = state.bots.reduce((all, x) => all + tally(x).hands, 0), season = !!s && state.bots.some(x => standing(x)?.hands);
  const best = standing(b);
  draw(el("score"), `<p class="over">${s ? `Season ${num(s.n)}, ` : ""}${count(on, "bot")} at work</p>
    <h1 class="${colour(won)}">${live(won, "gain")}</h1>
    <p>chips ${won < 0 ? "lost" : "won"} ${season ? "this season" : ""} by ${state.bots.length === 1 ? "our bot" : `our ${num(state.bots.length)} bots`}, over ${count(hands, "hand")}</p>
    ${best ? `<p>${esc(b.bot)} leads them, #${num(best.rank)}${s.players ? ` of ${num(s.players)} players` : ""}</p>` : ""}`);
  if (page === "home") Core.tell(state.bots, main.bot);
  drawHold();
  const f = Core.facts(), at = main.seats.length ? esc(main.bot) : "";
  draw(el("corewords"), at ? f.open < f.pairs ? `<b class="n">${num(f.open)}</b> of ${num(f.pairs)} pairs of cards are still possible at ${at}'s table${main.board ? ` ${cards(pairs(main.board).map(card))}` : ""}` : `No card is on ${at}'s table yet: all <b class="n">${num(f.pairs)}</b> pairs of cards are possible` : "No bot is at a table");
  draw(el("coreshine"), f.weighed ? `As bright as ${at} thought that pair likely when it last decided, over all its opponents.` : state.owner ? "All alike until the bot has decided in this hand." : "All alike here. For the owner each is as bright as the bot thinks it likely.");
  el("scene").firstElementChild.ariaLabel = `The Intelligence Core: ${f.open} of ${f.pairs} pairs of cards are still possible${at ? ` at ${main.bot}'s table` : ""}, ${count(f.tables, "table")} around it`;
}

// What stops a bot, in the venue's words. A bot that rests is fine.
function drawTrouble() {
  const stuck = state.bots.filter(b => b.trouble && !resting(b) && !atTable(b));
  el("trouble").hidden = !stuck.length;
  draw(el("trouble"), stuck.map(b => `<p><b>${esc(b.bot)} is not playing</b>${esc(b.trouble)}</p>`).join(""));
}

/* ---- operator panel: owner only, read from the decision logs, and the pause button ---- */
function drawOps() {
  el("opsbox").hidden = !state.owner;
  if (!state.owner) return;
  const of = b => state.ops?.[b.bot.toLowerCase()], ms = key => ({ get: b => of(b)?.[key] ?? null, show: b => maybe(of(b)?.[key], v => `${num(v)} ms`) });
  const trouble = b => b.trouble && !resting(b) ? b.trouble : "";
  table("ops", [
    { name: "Bot", left: true, up: true, get: b => b.bot.toLowerCase(), show: b => `<b>${esc(b.bot)}</b>` },
    { name: "State", left: true, show: doing },
    { name: "Decisions", get: b => of(b)?.decisions ?? null, show: b => maybe(of(b)?.decisions, num) },
    { name: "Usual answer", hint: "Half of its answers are faster (p50)", ...ms("p50") },
    { name: "Slow", hint: "One answer in 20 is slower (p95)", ...ms("p95") },
    { name: "Slowest", hint: "One answer in 100 is slower (p99)", ...ms("p99") },
    { name: "Played safe", hint: "Turns answered without thinking", get: b => of(b)?.safe_turns ?? null, show: b => maybe(of(b)?.safe_turns, v => n(num(v), v ? "down" : "")) },
    { name: "Version", left: true, cls: "kind", show: b => esc(of(b)?.version || "–") },
    { name: "Trouble", left: true, cls: "kind", get: trouble, show: b => esc(trouble(b)) || "none" },
  ], state.bots, { key: b => b.bot, none: "No bot yet." });
  const still_in = state.bots.filter(active).length, trial = ["trial", "back"].includes(state.version.phase);
  draw(el("playing"), state.paused
    ? `<div class="offer"><div><h3>${still_in ? `Pausing: ${count(still_in, "bot finishes its hand", "bots finish their hands")}` : "All bots are paused"}</h3><p class="dim">They stay paused through updates and restarts until you let them play.</p></div><button class="go" data-play="play">Play again</button></div>`
    : `<div class="offer"><p class="dim">${trial ? "A new version is on trial. Pausing works again once that is over." : "Each bot finishes its hand, then leaves the table with its chips."}</p><button data-play="pause" ${trial ? "disabled" : ""}>Pause all bots</button></div>`);
}

function outlook(b) {
  const r = standing(b), s = state.season;
  if (!r) return `${esc(b.bot)} is not on the leaderboard yet.`;
  if (r.rank === 1) return `<b>${esc(r.name)} is first.</b>`;
  const gap = s.top[0].score - r.score, rate = speed(b)?.catching, there = state.now + gap / rate * HOUR;
  const words = rate == null ? "" : rate <= 0 ? `The distance grew by ${num(-rate * 24)} a day lately.`
    : `The distance shrank by ${num(rate * 24)} a day lately. ${there < s.ends ? `At that speed it is first on ${DATE_ONLY.format(there)}.` : "That is not enough for first place this season."}`;
  const lead = Math.max(1, s.top[0].score);
  const track = s.top.slice(0, 3).reverse().map(x => `<i class="puck ${x.rank === 1 ? "one" : ""}" style="--at:${100 * x.score / lead}%" title="${esc(x.name)}: ${num(x.score)}">${x.rank}</i>`).join("");
  return `<span class="chase"><b class="rank">#${r.rank}</b><span class="track" style="--us:${Math.max(0, 100 * r.score / lead)}%">${track}<svg aria-hidden="true"><use href="#bird"/></svg></span></span><b>${esc(r.name)} needs ${num(gap)} more chips for first place.</b> <span class="dim">${words}</span>`;
}

let moments = [], picked = -1;
function drawGraph(b) {
  moments = raceOf(b);
  if (moments.length < 3) { draw(el("graph"), `<p class="dim">The graph starts once there is an hour of standings.</p>`); return; }
  const start = moments[0].at, end = moments.at(-1).at, W = 600, H = 200;
  const rest = state.bots.filter(x => x !== b).map(raceOf).filter(l => l.some(p => p.hands)).map(l => l.filter(p => p.at >= start));
  const values = [...moments.flatMap(p => [p.first, p.score]), ...rest.flat().map(p => p.score)];
  const step = [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000].find(s => Math.max(...values) / s <= 4) ?? 1e6;
  const ceiling = Math.max(1, ...values) * 1.05, span = end - start || 1, x = t => (t - start) / span * W, y = v => H - v / ceiling * H;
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
  cursor.style.left = `${100 * (p.at - moments[0].at) / (moments.at(-1).at - moments[0].at || 1)}%`;
  const when = i < 0 ? "Now" : date(p.at), name = leader().bot;
  box.setAttribute("aria-valuenow", i < 0 ? moments.length - 1 : i);
  box.setAttribute("aria-valuetext", `${when}: first place ${num(p.first)}, ${name} ${num(p.score)}`);
  draw(el("graph").querySelector("figcaption"), `<span class="dim">${when}</span><span><b style="--c:var(--violet)">First place</b> ${n(num(p.first))}</span><span><b style="--c:var(--beam)">${esc(name)}</b> ${n(num(p.score))}</span>`);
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

// What each of our bots won over the last day, from the keeper's half-hour notes.
function lastDay(b) {
  const all = raceOf(b), last = all.at(-1);
  if (!last) return null;
  const start = all.find(p => p.at >= last.at - DAY);
  return last.at - start.at < HOUR ? null : { won: last.won - start.won, hands: last.hands - start.hands, hours: Math.round((last.at - start.at) / HOUR) };
}
function drawDay() {
  const rows = state.bots.map(b => ({ name: b.bot, day: lastDay(b) })).filter(r => r.day).map(r => ({ name: r.name, value: r.day.won, ...r.day }));
  el("daybox").hidden = !rows.length;
  if (!rows.length) return;
  const won = rows.reduce((all, r) => all + r.value, 0), hands = rows.reduce((all, r) => all + r.hands, 0);
  draw(el("daysub"), `${n(gain(won), colour(won))} chips in ${count(hands, "hand")}`);
  draw(el("dayname"), `Last ${Math.max(...rows.map(r => r.hours))} hours`);
  draw(el("day"), sides(rows.sort((a, b) => b.value - a.value)));
}
// Each day of the season: what all bots won, the same without the luck of all-ins, and its two ends.
function drawDays() {
  if (state.owner && Date.now() - counted > 2 * MINUTE) askStats();
  const rows = state.owner && stats?.days ? stats.rows.filter(r => r[0] === "day").reverse().slice(0, 7) : [];
  el("daysbox").hidden = !rows.length;
  if (!rows.length) return;
  const at = ([chips, log, id, bot]) => id ? `<a href="#hands/${encodeURIComponent(log)}/${encodeURIComponent(id)}" title="${esc(proper(bot))}">${n(gain(chips), colour(chips))}</a>` : n(gain(chips), colour(chips));
  table("days", [
    { name: "Day", left: true, show: r => esc(r[1].slice(5)) },
    { name: "Hands", get: r => r[2], show: r => num(r[2]) },
    { name: "Chips", get: r => r[3], show: r => n(gain(r[3]), colour(r[3])) },
    { name: "Without luck", hint: "All-ins counted as what they bring on average", get: r => r[7], show: r => n(gain(r[7]), colour(r[7])) },
    { name: "Best hand", show: r => { const d = stats.days.find(d => d[0] === r[1]); return d ? at(d[1]) : "–"; } },
    { name: "Worst hand", show: r => { const d = stats.days.find(d => d[0] === r[1]); return d ? at(d[2]) : "–"; } },
  ], rows, { key: r => r[1] });
}
// Who does best and worst at our tables, whoever they took it from.
function drawFoes() {
  const rows = state.rivals.filter(r => r.priced >= ENOUGH).sort((a, b) => b.net - a.net).map(r => ({ name: r.name, value: r.net, html: who(r.name) }));
  el("foesbox").hidden = rows.length < 6;
  if (rows.length < 6) return;
  const few = Math.min(5, rows.length >> 1);
  draw(el("foes"), sides([...rows.slice(0, few), ...rows.slice(-few)]));
}

function drawSeason(b) {
  const s = state.season;
  el("season").hidden = el("board").hidden = !s?.top.length;
  if (!s?.top.length) return;
  if (b) { draw(el("outlook"), outlook(b)); drawGraph(b); }
  const rows = s.next && !s.top.some(r => r.rank === s.next.rank) ? [...s.top, s.next].sort((a, b) => a.rank - b.rank) : s.top;
  draw(el("asof"), s.at ? before(s.at) : "");
  table("ranks", [
    { name: "Rank", left: true, up: true, get: r => r.rank, show: r => r.rank },
    { name: "Player", left: true, up: true, cls: "name-cell", get: r => r.name.toLowerCase(), show: r => `${who(r.name)}<i class="meter" style="--p:${Math.max(0, 100 * r.score / Math.max(1, s.top[0].score))}%"></i>` },
    { name: "Chips", get: r => r.score, show: r => num(r.score) },
    { name: "Hands", wide: true, get: r => r.hands, show: r => num(r.hands) },
    { name: "Rebuys", wide: true, hint: "Each rebuy adds 1,500 chips that don't count as won", get: r => r.rebuys, show: r => num(r.rebuys) },
    { name: "Won a hand", get: r => share(r.won, r.hands), show: r => signed(share(r.won, r.hands)) },
  ], rows, {
    by: 0, key: r => r.name,
    kind: (r, above, sort) => [state.bots.some(b => alike(b.bot, r.name)) && "us", sort.at === 0 && !sort.down && above && r.rank > above.rank + 1 && "skip"].filter(Boolean).join(" "),
  });
}

// A bot's hands and chips won: the venue's count for the season, or our own until it has one.
function tally(b) {
  const r = standing(b);
  return r?.hands ? { hands: r.hands, net: r.won } : { hands: b.hands, net: b.net };
}

// A bot's chips won through the season, small.
function spark(b) {
  const all = raceOf(b);
  if (all.length < 3) return "";
  const won = all.map(p => p.won), low = Math.min(0, ...won), high = Math.max(0, ...won), start = all[0].at, end = all.at(-1).at;
  const y = v => 27 - (v - low) / (high - low || 1) * 24;
  return `<svg class="spark" viewBox="0 0 90 30" preserveAspectRatio="none" role="img" aria-label="Chips won through the season"><path class="zero" d="M0,${y(0).toFixed(1)}H90"/><path d="M${all.map(p => `${((p.at - start) / (end - start || 1) * 90).toFixed(1)},${y(p.won).toFixed(1)}`).join("L")}"/></svg>`;
}
function drawCrew() {
  const up = state.bots.filter(b => !resting(b)), idle = state.bots.filter(resting);
  table("crew", [
    { name: "Bot", left: true, up: true, cls: "name-cell", get: b => b.bot.toLowerCase(), show: b => `<a class="cut" href="#table" data-bot="${esc(b.bot)}">${esc(b.bot)}</a><small>${doing(b)}</small>` },
    { name: "Season", left: true, wide: true, show: spark },
    { name: "Hands", get: b => tally(b).hands, show: b => num(tally(b).hands) },
    { name: "Won", get: b => tally(b).net, show: b => tally(b).hands ? signed(tally(b).net) : "–" },
    { name: "bb/100", hint: "Big blinds won per 100 hands. Under 1,000 hands it is mostly luck", get: b => per100(tally(b).net, tally(b).hands), show: b => signed(per100(tally(b).net, tally(b).hands)) },
    { name: "Chips", get: b => b.score, show: b => maybe(b.score, num) },
  ], up, { by: 3, key: b => b.bot, none: "No bot is on." });
  draw(el("idle"), idle.length ? `<div class="rest"><h3>Resting</h3><p>${esc(upper(idle[0].trouble.slice(REST.length)))}</p><ul>${idle.map(b => `<li>${esc(b.bot)}</li>`).join("")}</ul></div>` : "");
}
el("crew").addEventListener("click", event => {
  const row = event.target.closest("[data-bot]");
  if (row) watch(row.dataset.bot);
});

/* ---- players ---- */
const ENOUGH = 30;
