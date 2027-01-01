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
  if (state?.owner && !healthLoading && Date.now() - examined > 30 * SECOND) askHealth();
  // Our sign-in is over: connect again, as a guest.
  if (state?.until && clock() > state.until) { state.until = 0; listen(); }
  // An owner stream can be re-keyed on the server (sign out everywhere elsewhere) without an SSE error.
  if (state?.owner && Date.now() - lastHeard > MINUTE && !heardLoading) {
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
const RIM = { suragunnar: 1, svanar: 2, svanism: 3, sursvan: 4 };
const portrait = name => `<span class="face" style="--c:var(--bot-${RIM[name.toLowerCase()] ?? 5})" aria-hidden="true"><svg><use href="#bird"/></svg></span>`;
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
  return `<div class="${kind}" data-k="s${s.seat}" style="${seat}"><div class="held">${held}</div><div class="plate"${us || !s.name ? "" : ` data-who="${esc(s.name)}"`}><div class="cut">${esc(us ? b.bot : s.name)}</div><b>${live(s.stack)}</b>${s.seat === b.button ? `<i class="dealer" title="Dealer">D</i>` : ""}</div><span class="did ${did ? act : "none"}">${did}</span></div>`;
}
function drawFelt(b, box = el("felt")) {
  const places = b?.seats.length ? around(b) : around({ hero: 0, seats: [0, 1, 2, 3, 4, 5].map(seat => ({ seat })) });
  const room = places.map(p => `<i class="chair" data-k="c${p.s.seat}" style="${p.chair}"></i>`).join("")
    + `<div class="oval" data-k="oval"><div class="cloth"><span class="logo"><svg aria-hidden="true"><use href="#bird"/></svg>SVANBOT</span></div></div>`;
  if (!b?.seats.length) { draw(box, `${room}<p class="quiet" data-k="quiet">${b ? `${esc(b.bot)}: ${doing(b).toLowerCase()}` : "No bot yet"}</p>`); return; }
  const board = pairs(b.board), row = [0, 1, 2, 3, 4].map(i => board[i] ? big(board[i], b.hand) : `<span class="card gap" data-k="gap${i}"></span>`);
  const net = b.result?.net ?? 0;
  const end = b.result ? `<p class="verdict ${net > 0 ? "won" : ""}" data-k="end">${net ? `${esc(b.bot)} ${net > 0 ? "wins" : "loses"} ${num(Math.abs(net))}` : "Hand over"}</p>` : "";
  draw(box, room + `<div class="centre" data-k="centre">${cards(row)}<span class="pot" title="Pot">${b.pot ? heap(b.pot) : ""}${live(b.pot)}</span>${end}</div>`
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
    ${rows.length > 1 ? `<div><h3>Expected chips for each choice</h3>${rows.join("")}</div>` : ""}${second(t)}${others(b)}`;
}
// Why this one: how much better it was than the next, and whether that is more than the trials can tell.
function second(t) {
  const took = t.options.find(o => o[0] === t.move), next = t.options.filter(o => o !== took).sort((a, b) => b[1] - a[1])[0];
  if (!took || !next) return "";
  const gap = took[1] - next[1], sure = 2 * Math.hypot(took[2], next[2]);
  return `<p class="dim">${gap >= 0 ? `${num(gap)} chips better than ${esc(moveText(next[0]))}, the next best` : `${esc(moveText(next[0]))} looked ${num(-gap)} chips better, but the venue did not offer it as weighed`}${Math.abs(gap) <= sure ? "; so close that the trials can't tell them apart" : ""}.</p>`;
}
// What it thought the others held: 169 kinds of hands, three to a letter, as `minds.blood` writes them.
const LETTERS64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", RANKS = "AKQJT98765432";
const kindName = k => { const row = k / 13 | 0, column = k % 13; return row === column ? RANKS[row] + RANKS[row] : row < column ? `${RANKS[row]}${RANKS[column]}s` : `${RANKS[column]}${RANKS[row]}o`; };
const kindStep = (grid, k) => LETTERS64.indexOf(String(grid)[k / 3 | 0]) >> (2 - k % 3) * 2 & 3;
const LIKELY = ["hardly ever", "now and then", "often", "likeliest"];
function range(grid, name = "They") {
  const all = Array.from({ length: 169 }, (_, k) => [kindName(k), kindStep(grid, k)]), likely = all.filter(x => x[1] === 3).map(x => x[0]);
  return `<div class="grid13" role="img" aria-label="${esc(name)}, likeliest: ${likely.slice(0, 12).join(", ") || "nothing stands out"}">${all.map(([kind, step]) => `<i class="s${step}" data-tip="${kind}: ${LIKELY[step]}">${kind.slice(0, 2)}</i>`).join("")}</div>`;
}
function others(b) {
  if (!b.think?.others?.length) return "";
  return `<div class="minds"><h3>What it thought they held</h3>${b.think.others.map(([seat, share, grid]) => {
    const name = b.seats.find(s => s.seat === seat)?.name ?? `seat ${Number(seat) + 1}`;
    return `<figure><figcaption>${esc(name)}: about ${num(share)}% of all hands</figcaption>${range(grid, name)}</figure>`;
  }).join("")}<button type="button" data-matrix>Large, and compare</button><p class="dim">Its estimate at that moment, from what everyone could see. Pairs run down the middle, suited hands lie to the right.</p></div>`;
}
// The large view belongs to the hand beside it: the live table or a replay.
document.addEventListener("click", event => {
  const at = event.target.closest("[data-matrix]");
  if (!at) return;
  const b = at.closest("#then") ? moment(once.hand, once.bot, once.thinks, once.at) : state.bots.find(x => x.bot === watched) ?? state.bots[0];
  if (b?.think?.others?.length) openMatrix(b.think.others, b.think.others.map(([seat]) => b.seats.find(s => s.seat === seat)?.name ?? `Seat ${Number(seat) + 1}`), "What they may hold");
});
el("matrixtools").addEventListener("change", event => {
  matrix[{ matrixone: "one", matrixtwo: "two", matrixshow: "show" }[event.target.id]] = event.target.id === "matrixshow" ? event.target.value : Number(event.target.value);
  drawMatrix();
});
el("matrixclose").addEventListener("click", () => el("matrix").close());
el("matrixcopy").addEventListener("click", async () => {
  // Without https the browser has no clipboard for us: then the text is there to be copied by hand.
  try { await navigator.clipboard.writeText(matrixText()); el("matrixcopy").textContent = "Copied"; }
  catch { draw(el("matrixkey"), `<textarea readonly rows="4" aria-label="The hands as text">${esc(matrixText())}</textarea>`); }
  setTimeout(() => { el("matrixcopy").textContent = "Copy as text"; }, 2 * SECOND);
});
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
  scrollTo({ top: 0, behavior: moving() ? "smooth" : "auto" });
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
  if (event.target.closest?.("input, select, textarea") || document.querySelector("dialog[open]") || event.ctrlKey || event.metaKey || event.altKey) return;
  const b = state?.bots[Number(event.key) - 1];
  if (b && location.hash === "#table") watch(b.bot);
  else if (event.key === "t" && state) cycleTheme();
  else if (event.key === "?" && state) location.hash = "#help";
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
  return `<div class="person ${s.in || where ? "" : "fold"}"><h3>${who(s.name)}</h3><p><small>${facts}</small></p>${read}</div>`;
}
// The columns of the list; the first is what it starts with.
const pushing = r => r.calls ? r.pushes / r.calls : null;
const MET = [
  { name: "Player", left: true, up: true, cls: "name-cell", get: r => r.name, show: r => who(r.name) },
  { name: "Rank", up: true, hint: "Season rank", get: r => r.rank || null, show: r => r.rank ? `#${num(r.rank)}` : `<span class="dim">–</span>` },
  { name: "Hands", hint: "Hands we saw them dealt into", get: r => r.read.hands, show: r => num(r.read.hands) },
  { name: "Plays", hint: "Hands with chips put in by choice before the flop", get: r => share(r.read.plays, r.read.hands), show: r => whole(share(r.read.plays, r.read.hands)) },
  { name: "Raises", hint: "Hands raised before the flop", get: r => share(r.read.raises, r.read.hands), show: r => whole(share(r.read.raises, r.read.hands)) },
  { name: "Re-raises", hint: "Raises somebody else's raise before the flop, when it can", get: r => r.could3 < 10 ? null : r.did3 / r.could3, show: r => whole(r.could3 < 10 ? null : r.did3 / r.could3) },
  { name: "Folds to bets", hint: "Of the bets it faced after the flop", get: r => share(r.read.folds, r.read.faced), show: r => whole(share(r.read.folds, r.read.faced)) },
  { name: "Pushing", hint: "Bets and raises for each call after the flop", get: pushing, show: r => maybe(pushing(r), v => v.toFixed(1)) },
  { name: "Result", hint: "Chips won at our tables", get: r => r.priced ? r.net : null, show: r => signed(r.priced ? r.net : null) },
  { name: "Last met", get: r => r.last || null, show: r => r.last ? before(r.last) : `<span class="dim">–</span>` },
  { name: "Style", left: true, cls: "kind", show: r => kind(r.read) },
];
let picksOnly = "all", every = false;
const PICK = { all: () => true, sure: r => r.read.hands >= ENOUGH, now: r => state.bots.some(b => b.seats.some(s => alike(s.name, r.name))) };
function drawMet() {
  const all = state.rivals, text = el("find").value.trim().toLowerCase();
  el("tools").hidden = !all.length;
  draw(el("metsub"), all.length ? `${count(all.length, "player")}, counted from our own hands` : "");
  const list = all.filter(r => r.name.includes(text) && PICK[picksOnly](r)), most = every ? Infinity : 40;
  table("met", MET, list, { by: 2, key: r => r.name, most, none: all.length ? "No such player." : state.owner ? "Nobody yet. The list grows with every hand." : "How others play is for the owner. “Show our cards” opens it with the key." });
  el("every").hidden = list.length <= most;
  draw(el("every"), `Show all ${num(list.length)}`);
}
el("find").addEventListener("input", () => state && drawMet());
el("every").addEventListener("click", () => { every = true; drawMet(); });
el("sort").addEventListener("click", event => {
  const choice = event.target.closest("button");
  if (!choice) return;
  picksOnly = choice.dataset.by;
  for (const b of el("sort").children) b.setAttribute("aria-pressed", b === choice);
  drawMet();
});
let mapWay = "flat";
const tellRoom = p => draw(el("roomsay"), p ? `<b>${esc(p.name)}</b> plays ${percent(p.x, 1)}, raises ${percent(p.read.raises, p.read.hands)}, folds to ${percent(p.z, 1)} of bets, ${n(gain(p.net), colour(p.net))} chips at our tables, ${num(p.read.hands)} hands seen` : "Point at a light.");
el("mapway").addEventListener("click", event => {
  const b = event.target.closest("[data-way]");
  if (!b) return;
  mapWay = b.dataset.way;
  drawField();
  for (const x of el("mapway").children) x.setAttribute("aria-pressed", x.dataset.way === mapWay);
  tellRoom(null);
});
el("room").addEventListener("choose", event => meet(event.detail));
// What is usual here, and everybody as a dot: how many hands they play against how many they raise.
function drawField() {
  const all = state.rivals, sum = f => all.reduce((total, r) => total + f(r), 0), sure = all.filter(r => r.read.hands >= ENOUGH);
  el("usual").hidden = !all.length;
  el("mapbox").hidden = sure.length < 5;
  if (!all.length) return;
  const hands = sum(r => r.read.hands);
  draw(el("usual"), tile(num(all.length), "players met") + tile(num(sure.length), `seen for ${ENOUGH} hands or more`) + tile(percent(sum(r => r.read.plays), hands), "of hands are played, on average")
    + tile(percent(sum(r => r.read.raises), hands), "are raised before the flop") + tile(percent(sum(r => r.read.folds), sum(r => r.read.faced)), "of bets after the flop get a fold"));
  if (sure.length < 5) return;
  const most = Math.max(...sure.map(r => r.read.hands)), top = Math.max(.3, ...sure.map(r => r.read.raises / r.read.hands)) * 1.08;
  const dot = r => {
    const x = r.read.plays / r.read.hands, y = r.read.raises / r.read.hands;
    return `<button tabindex="-1" class="dot ${PICK.now(r) ? "here" : ""}" data-k="${esc(r.name)}" data-who="${esc(r.name)}" aria-label="${esc(r.name)}" data-tip="${esc(`${r.name}: plays ${percent(x, 1)}, raises ${percent(y, 1)}, ${num(r.read.hands)} hands`)}" style="left:${(100 * x).toFixed(1)}%;bottom:${(100 * y / top).toFixed(1)}%;--size:${(9 + 13 * Math.sqrt(r.read.hands / most)).toFixed(0)}px"></button>`;
  };
  const lines = [.1, .2, .3, .4, .5, .6, .7, .8, .9].filter(v => v < top && (top < .5 || Math.round(v * 10) % 2 === 0));
  const deep = mapWay === "space";
  el("map").hidden = deep; el("room").hidden = !deep;
  if (deep) {
    if (!Space.begin(el("room").firstElementChild, tellRoom, () => { if (mapWay === "space") redraw(); })) {
      mapWay = "flat";
      for (const x of el("mapway").children) x.setAttribute("aria-pressed", x.dataset.way === mapWay);
      tell("This browser can't draw in space here. The flat map shows the same players.");
      drawField();
      return;
    }
    Space.show(sure.filter(r => r.read.faced >= 20).map(r => ({ name: r.name, x: r.read.plays / r.read.hands, y: Math.min(1, r.read.raises / r.read.hands / top), z: r.read.folds / r.read.faced, size: Math.sqrt(r.read.hands / most), net: r.priced ? r.net : 0, here: PICK.now(r), read: r.read })));
    return;
  }
  // The big ones first, so that a small one is never hidden behind one.
  draw(el("map"), `<div class="field">${lines.map(v => `<span class="line" style="bottom:${100 * v / top}%"><small>${percent(v, 1)}</small></span>`).join("")}${sure.toSorted((a, b) => b.read.hands - a.read.hands).map(dot).join("")}</div>
    <p class="when"><small>plays no hand</small><small>half of them</small><small>every hand</small></p>`);
}
function drawPlayers() {
  const all = state.bots.flatMap(b => b.seats.filter(s => s.seat !== b.hero).map(s => ({ s, bot: b.bot })));
  all.sort((a, b) => (a.s.rank || Infinity) < (b.s.rank || Infinity) ? -1 : 1);
  draw(el("nowsub"), all.length ? `${count(all.length, "player")}, best season rank first` : "");
  draw(el("nowlist"), all.map(p => person(p.s, p.bot)).join("") || `<p class="dim">Nobody. No bot is at a table.</p>`);
  drawField();
  drawMet();
}

/* ---- one player ---- */
// Fetched when it is opened: `/api/player` holds far more than the page needs all the time.
let open = null;
const SPOT = ["Early", "Middle", "Cutoff", "Button", "Small blind", "Big blind"], SIZE = ["up to 40%", "41 to 75%", "76 to 110%", "over 110%"];
const ONE = "var(--s1)", TWO = "var(--s2)", THREE = "var(--s3)";
// Each habit: how often, of how many chances.
const total = (p, key) => p.streets.reduce((all, s) => all + s[key], 0);
const HABITS = [
  ["Plays a hand", p => [p.plays, p.hands]], ["Raises before the flop", p => [p.raises, p.hands]], ["Only calls the big blind", p => [p.limps, p.hands]],
  ["Raises a raise", p => [p.did3, p.could3]], ["Folds when raised again", p => [p.gave3, p.faced3]],
  ["Bets the flop after raising", p => [p.did_c, p.could_c]], ["Folds to that bet", p => [p.gave_c, p.faced_c]],
  ["Folds to any bet after the flop", p => [total(p, "folds"), total(p, "faced")]], ["Goes to showdown after a flop", p => [Math.min(p.showdowns, p.streets[0].seen), p.streets[0].seen]], ["Wins at showdown", p => [p.showwins, p.showdowns]],
];
const FEW = 20;
function habits(p, field) {
  return HABITS.map(([name, of]) => {
    const [some, all] = of(p), [usual, chances] = of(field), at = share(usual, chances);
    return `<div class="habit ${all < FEW ? "few" : ""}"><span>${name}</span><i style="--p:${all ? 100 * some / all : 0}%">${at == null ? "" : `<u style="left:${(100 * at).toFixed(1)}%" data-tip="Usual: ${percent(at, 1)}"></u>`}</i><b class="n">${percent(some, all)}</b><small class="n">${num(some)} of ${num(all)}</small></div>`;
  }).join("");
}
// Only what chance does not explain: more than 2.5 standard errors away from what is usual.
function standsOut(p, field) {
  return HABITS.map(([name, of]) => {
    const [some, all] = of(p), [usual, chances] = of(field), q = share(usual, chances);
    return { name, is: share(some, all), q, off: all < FEW || !q || q >= 1 ? 0 : (some / all - q) / Math.sqrt(q * (1 - q) / all) };
  }).filter(h => Math.abs(h.off) > 2.5).sort((a, b) => Math.abs(b.off) - Math.abs(a.off)).slice(0, 4)
    .map(h => `<li><b>${h.name} ${h.off > 0 ? "more" : "less"} than usual</b><span>${percent(h.is, 1)}, others ${percent(h.q, 1)}</span></li>`).join("");
}
// Three-hour spans put together until each holds enough hands for a share to mean something.
function stretches(spans) {
  const out = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && last.hands < 25) { last.hands += s.hands; last.plays += s.plays; last.raises += s.raises; last.at = s.at; } else out.push({ ...s });
  }
  if (out.length > 1 && out.at(-1).hands < 25) { const end = out.pop(), last = out.at(-1); last.hands += end.hands; last.plays += end.plays; last.raises += end.raises; last.at = end.at; }
  return out;
}
const panel = (title, sub, inside, wide = "") => `<section class="panel ${wide}"><h3>${title}</h3>${sub ? `<small>${sub}</small>` : ""}${inside}</section>`;
const few = text => `<p class="dim">${text}</p>`;
function columns(p) {
  const top = Math.max(.2, ...p.spots.map(s => share(s.plays, s.hands) ?? 0));
  const col = (s, i) => `<div data-tip="${SPOT[i]}: plays ${percent(s.plays, s.hands)}, raises ${percent(s.raises, s.hands)}, ${num(s.hands)} hands"><b class="n">${percent(s.plays, s.hands)}</b><span><i style="--h:${100 * (share(s.plays, s.hands) ?? 0) / top}%;--c:${ONE}"></i><i style="--h:${100 * (share(s.raises, s.hands) ?? 0) / top}%;--c:${TWO}"></i></span><small>${SPOT[i]}</small></div>`;
  return legend([["Plays", ONE], ["Raises", TWO]]) + `<div class="columns">${p.spots.map(col).join("")}</div>`;
}
function streets(p) {
  const row = (s, i) => {
    const parts = [["Folds", s.folds, ONE], ["Calls", s.calls, TWO], ["Raises", s.raises, THREE]].filter(x => x[1]);
    return `<div><span>${STREET[i + 1]}</span><span class="stacked">${parts.map(([name, some, c]) => `<i style="flex:${some};--c:${c}" data-tip="${STREET[i + 1]}: ${name.toLowerCase()} ${percent(some, s.faced)}, ${num(some)} of ${num(s.faced)}">${some / s.faced >= .16 ? percent(some, s.faced) : ""}</i>`).join("") || "<small>no bet faced</small>"}</span><small class="n">${percent(s.bets, s.free)}</small></div>`;
  };
  return legend([["Folds", ONE], ["Calls", TWO], ["Raises", THREE]]) + `<div class="streets"><div><small></small><small>when bet at</small><small>bets itself</small></div>${p.streets.map(row).join("")}</div>`;
}
function sizes(p) {
  const all = p.sizes.reduce((a, b) => a + b, 0), most = Math.max(...p.sizes, 1);
  return all ? p.sizes.map((s, i) => `<div class="habit"><span>${SIZE[i]}</span><i style="--p:${100 * s / most}%"></i><b class="n">${percent(s, all)}</b><small class="n">${num(s)}</small></div>`).join("") : few("No bets after the flop yet.");
}
function dossier({ profile: p, field, rank: r }) {
  const bb = per100(p.net, p.priced), luckless = luck(p.priced), spans = p.spans, parts = stretches(spans);
  let sum = 0;
  const won = spans.map(s => sum += s.net), times = spans.map(s => Math.min(s.at + 3 * HOUR, p.last)), notes = standsOut(p, field);
  const tiles = [tile(num(p.hands), "hands we saw"), tile(gain(p.net), `chips won at our tables, over ${count(p.priced, "hand")}`, colour(p.net))];
  if (bb != null) tiles.push(tile(gain(bb), `big blinds per 100 hands${luckless && `, ${luckless}`}`, colour(bb)));
  if (r) tiles.push(tile(num(r.score), `season chips, ${count(r.rebuys, "rebuy")}`), tile(r.hands ? gain(r.won) : "–", `won this season, ${count(r.hands, "hand")}`, colour(r.won)));
  if (p.opens) tiles.push(tile((p.open_tenths / 10 / p.opens).toFixed(1), "big blinds, its usual first raise"));
  return `<dl class="tiles">${tiles.join("")}</dl>
    ${panel("What stands out", "", notes ? `<ul class="notes">${notes}</ul>` : few(p.hands < 100 ? "Too few hands to tell habit from chance." : "Nothing: it plays much like the others."), "wide")}
    ${panel("Habits", "The mark is what is usual among everyone we met. Faint: under 20 chances.", habits(p, field), "wide")}
    ${panel("Chips won at our tables", "", spans.length > 1 ? plot("won", times, [{ name: "Won", colour: ONE, values: won }], gain, { label: `Chips won over time, ${gain(p.net)} in all` }) : few("The line starts once we have met at two different times."))}
    ${panel("Does it change?", "", parts.length > 1 ? legend([["Plays", ONE], ["Raises", TWO]]) + plot("change", parts.map(s => s.at), [{ name: "Plays", colour: ONE, values: parts.map(s => s.plays / s.hands) }, { name: "Raises", colour: TWO, values: parts.map(s => s.raises / s.hands) }], v => percent(v, 1), { floor: .1, label: "Share of hands played and raised over time" }) : few("Needs about 50 hands at different times."))}
    ${panel("By place at the table", "", columns(p))}
    ${panel("After the flop", "", streets(p))}
    ${panel("Size of its bets", "in parts of the pot, after the flop", sizes(p))}
    ${panel("Cards it showed", p.shown.length ? `the last ${num(p.shown.length)} showdowns, with what it won or lost` : "", p.shown.length ? `<ol class="shown">${p.shown.map(h => `<li>${cards(pairs(h.hole).map(c => card(c)))}${cards(pairs(h.board).map(c => card(c)))}<small>${pairs(h.board).length > 2 ? named(h.hole + h.board) : ""}</small>${signed(h.net || null)}</li>`).join("")}</ol>` : few("None yet."), "wide")}`;
}
function drawWho() {
  if (!open || !state) return;
  const { name, data, failed } = open, r = data?.rank ?? state.season?.top.find(x => alike(x.name, name)), p = data?.profile;
  const at = state.bots.filter(b => b.seats.some(s => s.seat !== b.hero && alike(s.name, name))).map(b => b.bot), seat = state.bots.flatMap(b => b.seats).find(s => alike(s.name, name));
  const place = r?.rank || seat?.rank, facts = [data?.ours && "one of ours", place && `#${num(place)} this season`, at.length && `at a table with ${esc(at.join(" and "))} now`, p?.last && `last met ${before(p.last)}`].filter(Boolean);
  draw(el("whohead"), `<h2 class="cut" id="whoname">${esc(r?.name ?? name)}</h2><p>${p ? `<b>${kind({ hands: p.hands, plays: p.plays, raises: p.raises, faced: total(p, "faced"), folds: total(p, "folds") })}</b>` : ""}<small>${facts.join(" · ")}</small></p>`);
  const known = r ? `<dl class="tiles">${tile(num(r.score), "season chips")}${tile(num(r.hands), "hands this season")}${tile(gain(r.won), "won this season", colour(r.won))}${tile(num(r.rebuys), "rebuys")}</dl>` : "";
  draw(el("whobody"), p ? dossier(data) + `<p class="row wide"><button data-with="${esc(name)}">Our hands with this player</button></p>` : known + `<p class="dim wide">${failed ? esc(failed) : data ? "We have not played a hand with this player yet." : "Looking it up"}</p>`);
  count_on();
}
async function meet(name) {
  const hidden = "How others play is for the owner. “Show our cards” opens it with the key.";
  const mine = open = { name, failed: state.owner ? "" : hidden };
  drawWho();
  if (!el("player").open) el("player").showModal();
  el("player").scrollTop = 0;
  if (mine.failed) return;
  try {
    const reply = await fetch(`/api/player?name=${encodeURIComponent(name)}`, { cache: "no-store", signal: AbortSignal.timeout(6 * SECOND) });
    if (reply.ok) mine.data = await reply.json();
    else mine.failed = reply.status === 403 ? hidden : await reply.text();
  } catch { mine.failed = "The website did not answer. Close this and try again."; }
  // Another player may have been opened, or this one closed, while we waited.
  if (open === mine) drawWho();
}
document.addEventListener("click", event => {
  const name = event.target.closest("[data-who]")?.dataset.who;
  if (name) { tip(""); meet(name); }
});
el("player").addEventListener("click", event => { if (event.target === el("player") || event.target.closest(".shut")) el("player").close(); });
el("player").addEventListener("close", () => { open = null; tip(""); });

/* ---- hands ---- */
const ENDED = { fold: "Folded", won: "Everyone else folded", show: "Showdown" };
let handsOf = "", handsBy = "all";
const HANDS = { all: () => true, won: h => h.net > 0, lost: h => h.net < 0, show: h => h.end === "show" };
function drawHands() {
  drawPast();
  const every = state.bots.flatMap(b => b.recent.map(h => ({ ...h, bot: b.bot }))).sort((a, b) => b.at - a.at);
  const all = every.filter(h => (!handsOf || h.bot === handsOf) && HANDS[handsBy](h)), sum = list => list.reduce((total, h) => total + h.net, 0), won = all.filter(h => h.net > 0), lost = all.filter(h => h.net < 0);
  const pick = (key, value, now, name) => `<button data-${key}="${esc(value)}" aria-pressed="${value === now}">${esc(name)}</button>`;
  draw(el("handbots"), [["", "All bots"], ...state.bots.filter(b => b.recent.length).map(b => [b.bot, b.bot])].map(([value, name]) => pick("of", value, handsOf, name)).join(""));
  draw(el("handkinds"), [["all", "All"], ["won", "Won"], ["lost", "Lost"], ["show", "Showdowns"]].map(([value, name]) => pick("by", value, handsBy, name)).join(""));
  el("handtiles").hidden = !all.length;
  draw(el("handtiles"), tile(gain(sum(all)), `chips in ${count(all.length, "hand")}`, colour(sum(all))) + tile(percent(won.length, all.length), "of hands won") + tile(won.length ? gain(sum(won) / won.length) : "–", "chips, a won hand") + tile(lost.length ? gain(sum(lost) / lost.length) : "–", "chips, a lost hand") + tile(percent(all.filter(h => h.end === "show").length, all.length), "went to showdown"));
  const timed = all.filter(h => h.at).reverse();
  el("handline").hidden = timed.length < 3;
  let run = 0;
  if (timed.length > 2) draw(el("handplot"), plot("hands", timed.map(h => h.at), [{ name: "Won so far", colour: ONE, values: timed.map(h => run += h.net) }], gain, { label: `Chips won over these hands, ${gain(sum(timed))} in all` }));
  draw(el("handsub"), all.length ? `each bot's last 20, newest first` : "");
  const row = h => { const hole = pairs(h.hole), board = pairs(h.board); return { hole, board, made: h.end === "show" && hole.length && board.length ? `, ${named(h.hole + h.board)}` : "" }; };
  table("feed", [
    { name: "Time", left: true, get: h => h.at, show: h => h.at ? TIME.format(h.at) : "" },
    { name: "Bot", left: true, up: true, get: h => h.bot.toLowerCase(), show: h => `<b>${esc(h.bot)}</b>` },
    { name: "Cards", left: true, show: h => { const { hole } = row(h); return cards(hole.length ? hole.map(c => card(c)) : [BACK, BACK]); } },
    { name: "Board", left: true, get: h => pairs(h.board).length, show: h => { const { board } = row(h); return board.length ? cards(board.map(c => card(c))) : `<small>No flop</small>`; } },
    { name: "Result", get: h => h.net, show: h => `<b>${signed(h.net)}</b>` },
    { name: "Winner made", get: h => h.pot, show: h => h.pot ? num(h.pot) : `<span class="dim">–</span>` },
    { name: "How it ended", left: true, cls: "kind", get: h => ENDED[h.end] ?? "", show: h => `${ENDED[h.end] ?? ""}${row(h).made}` },
  ], all, { by: 0, key: h => `${h.bot}${h.id}`, none: every.length ? "No such hands among the latest." : "No finished hands yet." });
}
document.querySelector("#hands .tools").addEventListener("click", event => {
  const choice = event.target.closest("button");
  if (!choice) return;
  if (choice.dataset.by) handsBy = choice.dataset.by; else handsOf = choice.dataset.of;
  drawHands();
});

/* ---- all hands, for the owner ---- */
const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const PLACE_NAME = { BTN: "Button", CO: "Cutoff", HJ: "Hijack", UTG: "First to act", SB: "Small blind", BB: "Big blind" };
// The logs hold names as the venue writes them, in lower case.
const proper = name => state.bots.find(b => b.bot.toLowerCase() === name.toLowerCase())?.bot ?? name;
let past = null, asking = 0, busy = false, once = null, ticking = 0, replaying = 0;
function drawWhose() {
  const sel = el("whose"), keep = sel.value;
  draw(sel, `<option value="">All</option>${state.bots.map(b => `<option value="${esc(b.bot)}">${esc(b.bot)}</option>`).join("")}`);
  if (keep && state.bots.some(b => b.bot === keep)) sel.value = keep;
  else if (keep) { sel.value = ""; if (handsOf === keep) handsOf = ""; }
}
function drawPast() {
  el("all").hidden = !state.owner;
  if (!state.owner) return;
  drawWhose();
  if (!past) { past = { hands: [], more: false }; search(); return; }
  const sum = past.hands.reduce((all, h) => all + (h.net ?? 0), 0);
  draw(el("allsub"), past.hands.length ? `${count(past.hands.length, "hand")}${past.more ? " so far" : ""}: ${n(gain(sum), colour(sum))} chips. Press one to replay it.` : "");
  draw(el("past"), past.hands.map(h => {
    const hole = pairs(h.hole), board = pairs(h.board);
    return `<li tabindex="0" role="button" data-k="${esc(h.log + h.id)}" data-id="${esc(h.id)}" data-log="${esc(h.log)}"><time class="n dim">${WHEN.format(h.at)}</time><b class="cut">${esc(proper(h.bot))}</b><span>${cards(hole.length ? hole.map(c => card(c)) : [BACK, BACK])}</span><span>${board.length ? cards(board.map(c => card(c))) : `<small>No flop</small>`}</span><span class="sum n ${colour(h.net)}">${h.net == null ? "?" : gain(h.net)}</span><small class="how">${PLACE_NAME[h.place] ?? ""}, ${(ENDED[h.end] ?? "").toLowerCase()}</small></li>`;
  }).join("") || `<li>${busy ? "Looking..." : "No hand fits."}</li>`);
  el("older").hidden = !past.more;
  el("keep").hidden = !past.hands.length;
}
// Asks for the first page, or for the one after what is shown. Only the newest question counts.
async function search(older = false) {
  busy = true;
  const mine = ++asking, query = new URLSearchParams(new FormData(el("sieve")));
  if (older) query.set("before", past.hands.at(-1).at);
  try {
    const reply = await fetch(`/api/hands?${query}`, { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    const next = await reply.json();
    if (mine !== asking) return;
    past = { hands: older ? past.hands.concat(next.hands) : next.hands, more: next.more };
  } catch (e) { if (mine === asking) tell(e.message || "The website did not answer."); }
  if (mine === asking) { busy = false; redraw(); }
}
// The table as it was after `k` actions, in the shape of a live bot, so that the same felt draws it.
function moment(h, name, thinks, k) {
  const seats = h.deal.seats, hero = seats.find(s => s[1].toLowerCase() === name.toLowerCase())?.[0] ?? -1, over = k > h.a.length;
  const street = i => (h.cuts ?? []).filter(c => c <= i).length, now = street(Math.min(k, h.a.length)), done = h.a.slice(0, k);
  const acts = done.map(([seat, kind, added], i) => [seat, street(i), kind, added]);
  const put = (seat, only) => acts.filter(a => a[0] === seat && (!only || a[1] === now)).reduce((all, a) => all + a[3], 0);
  // Our decisions in order; one more or less than our actions only blurs which picture shows it.
  const ours = done.filter(a => a[0] === hero).length, turn = over ? -1 : h.a[k]?.[0] ?? -1;
  return {
    bot: name, hand: h.id ?? "", hero, button: h.deal.btn, street: now, turn, acts, hole: h.h ?? thinks[0]?.hole ?? h.sd?.[hero] ?? "", board: h.b.slice(0, [0, 6, 8, 10][now]),
    pot: seats.reduce((all, s) => all + s[3], 0) + done.reduce((all, a) => all + a[2], 0),
    seats: seats.map(([seat, who, stack, post]) => ({ seat, name: who, stack: stack - put(seat), bet: over ? 0 : put(seat, true) + (now ? 0 : post), in: !done.some(a => a[0] === seat && a[1] === "f") })),
    think: (turn === hero ? thinks[ours] : thinks[ours - 1])?.think ?? null,
    // The board it decided on: what came later must not show in its thoughts.
    seen: (turn === hero ? thinks[ours] : thinks[ours - 1])?.board ?? "",
    result: over ? { net: once?.net ?? h.net ?? 0, winners: h.won ?? [], shown: h.sd ?? {} } : null,
  };
}
function drawOnce() {
  el("replay").hidden = !once;
  if (!once) return;
  const b = moment(once.hand, once.bot, once.thinks, once.at), last = b.acts.at(-1), who = seat => seat === b.hero ? esc(b.bot) : esc(b.seats.find(s => s.seat === seat)?.name ?? "A player");
  drawFelt(b, el("again"));
  draw(el("then"), thoughts(b.think ? { ...b, board: b.seen } : b));
  draw(el("oncename"), `${esc(once.bot)}, ${once.hand.t ? WHEN.format(once.hand.t) : ""}`);
  draw(el("oncesub"), `${n(gain(once.net), colour(once.net))} chips${once.hand.v ? `, version ${esc(once.hand.v.slice(0, 7))}` : ""}`);
  draw(el("stepped"), `<b>${STREET[b.street]}</b>: ${b.result ? "Hand over." : last ? `${who(last[0])} ${(lastMove(b, { seat: last[0] }) || SAID[last[2]] || "acts").toLowerCase()}${last[3] ? ` ${num(last[3])}` : ""}.` : "The blinds are in."} Pot ${num(b.pot)}.`);
  const tree = treeOf(once.hand, once.bot, once.thinks, once.at);
  draw(el("tree"), tree ? `<h3>The hand as a tree of decisions</h3>${tree}` : "");
  el("reel").max = once.hand.a.length + 1;
  el("reel").value = once.at;
  el("play").textContent = ticking ? "Pause" : "Play";
}
function pause() { clearInterval(ticking); ticking = 0; }
function go(to) {
  if (!once) return;
  once.at = Math.max(0, Math.min(once.hand.a.length + 1, to));
  if (once.at > once.hand.a.length) pause();
  drawOnce();
}
async function replay(log, id) {
  const h = past?.hands.find(x => x.log === log && x.id === id), mine = ++replaying;
  try {
    const reply = await fetch(`/api/hand?${new URLSearchParams({ bot: log, id })}`, { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    const got = await reply.json();
    if (mine !== replaying) return;
    pause();
    once = { hand: got.hand, thinks: got.thoughts, bot: proper(h?.bot ?? log), net: h?.net ?? got.hand.net ?? 0, at: 0 };
    drawOnce();
    // The address now leads to this hand, for whoever has the key.
    history.replaceState(null, "", `#hands/${encodeURIComponent(log)}/${encodeURIComponent(id)}`);
    el("replay").scrollIntoView({ block: "start", behavior: moving() ? "smooth" : "auto" });
  } catch (e) { if (mine === replaying) tell(e.message || "The website did not answer."); }
}
for (const kind of ["click", "keydown"]) el("past").addEventListener(kind, event => {
  const row = event.target.closest("[data-id]");
  if (!row || (kind === "keydown" && event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  replay(row.dataset.log, row.dataset.id);
});
el("sieve").addEventListener("input", () => { clearTimeout(el("sieve").wait); el("sieve").wait = setTimeout(() => search(), 250); });
el("sieve").addEventListener("submit", event => event.preventDefault());
el("older").addEventListener("click", () => search(true));
el("reel").addEventListener("input", () => { pause(); go(Number(el("reel").value)); });
el("tree").addEventListener("click", event => { const at = event.target.closest("[data-at]"); if (at) { pause(); go(Number(at.dataset.at)); } });
el("replay").addEventListener("click", event => {
  const what = event.target.closest("[data-go]")?.dataset.go;
  if (!what) return;
  const running = ticking;
  pause();
  if (what === "close") { once = null; drawOnce(); }
  else if (what === "copy") copyText(location.href, "Link copied", "Could not copy link.");
  else if (what === "play" && !running) { if (once.at > once.hand.a.length) once.at = 0; ticking = setInterval(() => go(once.at + 1), 1100); drawOnce(); }
  else go({ first: 0, back: once.at - 1, next: once.at + 1, last: Infinity }[what] ?? once.at);
});

el("keep").addEventListener("click", () => {
  const columns = ["time", "bot", "place", "players", "cards", "board", "big blind", "pot", "won or lost", "ended", "version", "id"];
  // A spreadsheet would run a text that begins like a formula.
  const cell = x => { const s = String(x ?? ""), safe = typeof x !== "number" && /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  const rows = past.hands.map(h => [new Date(h.at).toISOString(), proper(h.bot), h.place, h.players, h.hole, h.board, h.bb, h.pot, h.net ?? "", h.end, h.v.slice(0, 7), h.id]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([[columns, ...rows].map(r => r.map(cell).join(",")).join("\n") + "\n"], { type: "text/csv" }));
  link.download = "svan-hands.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), MINUTE);
});
el("player").addEventListener("click", event => {
  const name = event.target.closest("[data-with]")?.dataset.with;
  if (name) { el("player").close(); lookFor({ player: name }); }
});
// Shows the hands that fit, from another page: `lookFor({ player: "bob" })`.
function lookFor(what) {
  if (state?.owner) drawWhose();
  el("sieve").reset();
  for (const [name, value] of Object.entries(what)) el("sieve").elements[name].value = value;
  past = { hands: [], more: false };
  location.hash = "#hands";
  search();
  requestAnimationFrame(() => el("all").scrollIntoView({ block: "start" }));
}

/* ---- stats, for the owner ---- */
const GROUPS = [
  ["bot", "By bot", null], ["first", "By what we did before the flop", ["Raised first", "Reraised", "Called a raise", "Called a reraise", "Limped", "Checked the big blind", "Folded", "Won without acting"]], ["place", "By place at the table", ["BTN", "CO", "HJ", "UTG", "SB", "BB"]],
  ["until", "By how far we went", ["Before the flop", "Flop", "Turn", "River", "Showdown"]],
  ["stack", "By stack at stake, in big blinds", ["under 50", "50 to 100", "100 to 200", "over 200"]],
  ["size", "By our largest bet after the flop", ["No bet after the flop", "Up to half the pot", "Half to one pot", "One to two pots", "Over two pots"]],
  ["style", "Against what kind of player", null], ["players", "By players at the table", null], ["day", "By day (UTC)", null], ["hour", "By hour (UTC)", null], ["foe", "Against whom: the worst and the best for us", null], ["version", "By version", null],
];
// Fewer hands than this say nothing yet.
const THIN = 300;
let stats = null, counted = 0, statsOf = "", lucky = true, statsLoading = false;
el("statbots").addEventListener("click", event => { const bot = event.target.closest("[data-of]"); if (bot) { statsOf = bot.dataset.of; drawStats(); } });
el("statluck").addEventListener("click", event => { const how = event.target.closest("[data-luck]"); if (how) { lucky = how.dataset.luck === "with"; drawStats(); } });
async function askStats() {
  if (statsLoading) return;
  statsLoading = true;
  try {
    const reply = await fetch("/api/stats", { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    stats = await reply.json();
    counted = Date.now();
    redraw();
  } catch (e) {
    counted = Date.now() - 2 * MINUTE + 10 * SECOND;
    tell(e.message || "The website did not answer.");
  } finally { statsLoading = false; }
}
function drawStats() {
  if (!state.owner) { draw(el("statnote"), "How we play is for the owner. “Show our cards” opens it with the key."); draw(el("statsub"), ""); draw(el("grids"), ""); return; }
  if (Date.now() - counted > 2 * 60 * SECOND) askStats();
  if (!stats) { draw(el("statnote"), "Counting..."); return; }
  // With and without the luck of all-ins the rows look the same from here on.
  const counts = lucky ? [...stats.rows] : stats.rows.map(r => [r[0], r[1], r[2], r[7], r[8], r[9], r[6]]), all = counts.find(r => r[0] === "all");
  if (!all) { draw(el("statnote"), "No hands yet."); return; }
  draw(el("statsub"), `${count(all[2], "hand")}, ${n(gain(all[3]), colour(all[3]))} chips, ${n(gain(all[4]), colour(all[4]))} ± ${num(all[5])} bb/100`);
  draw(el("statnote"), `Big blinds won per 100 hands, this season, from our own hand logs.${lucky ? "" : " An all-in counts as what it brings on average over the cards that could still have come."} ± is the 95% interval: when it crosses zero, luck alone can explain the number. Rows under ${THIN} hands are pale.${stats.undated + stats.unknown + stats.bad ? ` Left out: ${count(stats.undated, "hand")} saved without a time, which may be last season's, and ${num(stats.unknown + stats.bad)} the log can't settle.` : ""}`);
  draw(el("statluck"), [["with", "Chips won"], ["without", "Without the luck of all-ins"]].map(([how, name]) => `<button data-luck="${how}" aria-pressed="${lucky === (how === "with")}">${name}</button>`).join(""));
  draw(el("statbots"), ["", ...counts.filter(r => r[0] === "bot").map(r => r[1])].map(bot => `<button data-of="${esc(bot)}" aria-pressed="${bot === statsOf}">${bot ? esc(proper(bot)) : "All bots"}</button>`).join(""));
  // What kind of player: the rows of single opponents, put together by how each of them plays.
  const styles = new Map(), reads = new Map(state.rivals.map(r => [r.name.toLowerCase(), r.read]));
  for (const r of statsOf ? [] : counts.filter(r => r[0] === "foe")) {
    const read = reads.get(r[1].toLowerCase()), name = read ? kind(read).replace("Too few hands to say", "Too few hands seen") : "Not known";
    const sum = styles.get(name) ?? ["style", name, 0, 0, 0, 0, 0]; styles.set(name, sum);
    sum[2] += r[2]; sum[3] += r[3]; sum[4] += r[4] * r[2]; sum[5] += (r[5] * r[2]) ** 2; sum[6] = Math.max(sum[6], r[6]);
  }
  for (const sum of styles.values()) { sum[4] = Math.round(sum[4] / sum[2]); sum[5] = Math.round(Math.sqrt(sum[5]) / sum[2]); counts.push(sum); }
  drawHeat(counts);
  draw(el("grids"), GROUPS.map(([group, title, order]) => {
    const rows = counts.filter(r => r[0] === (statsOf && group !== "bot" ? `${statsOf}/${group}` : group) && r[2] > 0);
    if (!rows.length || group === "bot" && statsOf) return "";
    if (order) rows.sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1])); else if (group === "bot") rows.sort((a, b) => b[4] - a[4]); else if (group === "foe") { rows.sort((a, b) => a[3] - b[3]); if (rows.length > 16) rows.splice(8, rows.length - 16); } else if (group === "version") rows.sort((a, b) => b[6] - a[6]); else rows.reverse();
    // One scale per table, from the rows that say something.
    const sure = rows.filter(r => r[2] >= THIN), scale = sure.length ? sure : rows, low = Math.min(0, ...scale.map(r => r[4] - r[5])), high = Math.max(1, ...scale.map(r => r[4] + r[5]));
    const part = v => Math.max(0, Math.min(100, v)).toFixed(1) + "%", at = v => part(100 * (v - low) / (high - low)), back = v => part(100 * (high - v) / (high - low));
    // Whether a version did better than the one before it, or whether it is too early to say.
    const against = group === "version" ? versions(rows) : "";
    const label = name => group === "foe" ? who(name) : group === "place" ? PLACE_NAME[name] ?? name : group === "bot" ? proper(name) : name;
    return `<section class="box" data-k="${group}"><header><h2 id="by-${group}">${title}</h2></header><table class="rates"><thead><tr><th></th><th>Hands</th><th>Chips</th><th>bb/100</th><th></th></tr></thead><tbody>${rows.map(([, name, hands, chips, rate, wide]) => {
      const tone = rate - wide > 0 ? "up" : rate + wide < 0 ? "down" : "";
      return `<tr class="${hands < THIN ? "thin" : ""}"><td>${group === "foe" ? label(name) : esc(label(name))}</td><td class="n">${num(hands)}</td><td class="n ${colour(chips)}">${gain(chips)}</td><td class="n">${gain(rate)} <small>±${num(wide)}</small></td><td><span class="range ${tone}" style="--zero:${at(0)};--from:${at(rate - wide)};--to:${back(rate + wide)};--at:${at(rate)}"><i></i><b></b></span></td></tr>`;
    }).join("")}</tbody></table>${against}</section>`;
  }).join(""));
}
// Every starting hand in its place: green won, red lost, stronger the surer it is; pale where few hands say little.
function drawHeat(counts) {
  const mine = new Map(counts.filter(r => r[0] === (statsOf ? `${statsOf}/hand` : "hand")).map(r => [r[1], r])), blind = mine.get("unknown");
  el("heatbox").hidden = !mine.size;
  if (!mine.size) return;
  const cell = k => {
    const name = kindName(k), r = mine.get(name);
    if (!r) return `<i data-tip="${name}: not yet dealt">${name}</i>`;
    const [, , hands, chips, rate, wide] = r, sure = Math.min(1, Math.abs(rate) / Math.max(1, wide)), few_ = Math.min(1, hands / 25);
    const deep = Math.round(12 + 70 * sure * few_);
    return `<i class="${rate > 0 ? "won" : "lost"} ${deep > 45 ? "deep" : ""}" style="--sure:${deep}%" data-tip="${name}: ${gain(chips)} chips in ${count(hands, "hand")}, ${gain(rate)} ± ${num(wide)} bb/100">${name}</i>`;
  };
  const best = [...mine.values()].filter(r => r[1] !== "unknown" && r[2] >= 15).sort((a, b) => b[3] - a[3]), words = list => list.map(r => `${r[1]} ${gain(r[3])}`).join(", ");
  draw(el("heat"), `<div class="grid13 large heat" role="img" aria-label="Results by starting hand.${best.length ? ` Best: ${words(best.slice(0, 5))}. Worst: ${words(best.slice(-5).reverse())}` : " Not enough hands yet."}">${Array.from({ length: 169 }, (_, k) => cell(k)).join("")}</div>`);
  draw(el("heatsub"), `${best.length ? `Most won with ${words(best.slice(0, 3))}. Most lost with ${words(best.slice(-3).reverse())}.` : "Needs at least 15 hands of one starting hand."}${blind ? ` The cards of ${count(blind[2], "older hand")} are not in the log.` : ""}`);
}
// The newest version with enough hands against all hands of the versions before it.
function versions(rows) {
  const now = rows.find(r => r[2] >= THIN), past = rows.slice(rows.indexOf(now) + 1).filter(r => r[2] > 1);
  if (!now || !past.length) return "";
  const hands = past.reduce((all, r) => all + r[2], 0), rate = past.reduce((all, r) => all + r[4] * r[2], 0) / hands, wide = Math.sqrt(past.reduce((all, r) => all + (r[5] * r[2]) ** 2, 0)) / hands;
  const gap = now[4] - rate, sure = Math.hypot(now[5], wide);
  return `<p class="dim">${esc(now[1])} against all before it: ${gain(gap)} ± ${num(sure)} bb/100. ${gap > sure ? "It plays better." : gap < -sure ? "It plays worse." : "Too early to say which is better."}</p>`;
}

/* ---- health: owner only, counted by the keeper every two minutes ---- */
let health = null, examined = 0, trendExamined = 0, healthLoading = false, trend = [], entries = { doors: [], incidents: [], since: 0 };
async function askHealth() {
  if (healthLoading) return;
  healthLoading = true;
  examined = Date.now();
  try {
    const reply = await fetch("/api/health", { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    health = await reply.json();
    if (page === "health") {
      trendExamined = Date.now();
      const past = await fetch("/api/trend", { cache: "no-store" });
      if (past.ok) trend = (await past.json()).points;
    }
    const log = await fetch("/api/doors", { cache: "no-store" });
    if (log.ok) entries = await log.json();
    redraw();
  } catch (e) { tell(e.message || "The website did not answer."); }
  finally { healthLoading = false; }
}
const size = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${num(Math.round(bytes / 1e6))} MB`;
const sumOf = (rows, i) => rows.reduce((all, r) => all + r[i], 0);
// What to look at, worst first: [lamp, title, what we saw].
function checks(h) {
  const turns = sumOf(h.bots, 1), safe = sumOf(h.bots, 2), hands = sumOf(h.bots, 3), lost = sumOf(h.bots, 4), broken = sumOf(h.bots, 5), copy = h.saved;
  const slow = Math.max(0, ...h.streets.map(s => s[4])), old = clock() - h.at > 10 * MINUTE;
  // Colors follow the recent window (last 30 min); the 24 h numbers stay alongside as context.
  const rec = h.recent, spanMin = rec ? Math.max(1, Math.round(rec.window_ms / MINUTE)) : 24 * 60;
  const rTurns = rec ? rec.turns : turns, rSafe = rec ? rec.safe : safe, rHands = rec ? rec.hands : hands;
  const rLost = rec ? rec.missing : lost, rBroken = rec ? rec.broken : broken, rSlow = rec ? rec.slowest : slow;
  const list = [
    [old ? "bad" : "good", "These numbers", `counted ${before(h.at)}${old ? ". They should be two minutes old at most" : ""}`],
    [rSafe >= 5 && rSafe * 50 > rTurns ? "bad" : rSafe ? "wait" : "good", "Turns played without thinking", rSafe
      ? `${num(rSafe)} of ${num(rTurns)} in the last ${count(spanMin, "minute")}; ${num(safe)} of ${num(turns)} in the last day`
      : `none in the last ${count(spanMin, "minute")}${safe ? `; ${num(safe)} of ${num(turns)} in the last day` : ` of ${num(turns)}`}`],
    [rSlow > 20000 ? "bad" : rSlow > 5000 ? "wait" : "good", "Slowest answer", rSlow > 0
      ? `${(rSlow / 1000).toFixed(1)} s in the last ${count(spanMin, "minute")}; day worst ${(slow / 1000).toFixed(1)} s. The venue allows 45 s`
      : `none in the last ${count(spanMin, "minute")}; day worst ${(slow / 1000).toFixed(1)} s`],
    [rLost > 0 ? "bad" : "good", "Hands missing from the records", rLost > 0
      ? `${num(rLost)} in the last ${count(spanMin, "minute")}; ${num(lost)} in the last day, ${num(hands)} saved. A restart or lost connection in a hand does this`
      : `none in the last ${count(spanMin, "minute")}; ${num(lost)} in the last day, ${num(hands)} saved`],
    [rBroken > 0 ? "bad" : "good", "Broken lines in the records", broken || rBroken
      ? `${num(broken)} in the whole record${rBroken ? `, ${num(rBroken)} new in the last ${count(spanMin, "minute")}` : ""}${broken ? ` in ${size(h.logs)}` : ""}`
      : `none in ${size(h.logs)}`],
    copy ? [copy.late || copy.missing ? "bad" : "good", "Nightly copy off this server", `${before(copy.at)}, ${num(copy.lines)} lines checked${copy.missing ? `, ${num(copy.missing)} missing in the copy` : ""}${copy.late ? ". Last night's did not come through" : ""}`]
      : ["wait", "Nightly copy off this server", "no note of one yet"],
  ];
  if (h.doubles) list.push(["wait", "Hands saved twice", num(h.doubles)]);
  const span = trend.length > 6 ? trend.at(-1).at - trend[0].at : 0;
  const grown = span > 0 ? (trend.at(-1).logs - trend[0].logs) / span * DAY : 0;
  if (copy?.room) list.push([copy.room < 20e9 ? "bad" : copy.room < 60e9 ? "wait" : "good", "Room on the disk", `${size(copy.room)} at the last copy; the records are ${size(h.logs)}${grown > 0 ? ` and grow by ${size(grown * 1e6)} a day` : ""}`]);
  if (h.total) list.push([h.free < h.total / 10 ? "bad" : "good", "Memory", `${size(h.free)} of ${size(h.total)} free${h.used ? `, the bots use ${size(h.used)}` : ""}`]);
  if (h.started) list.push(["good", "The bots' program", `started ${before(h.started)}`]);
  const order = { bad: 0, wait: 1, good: 2 };
  return list.sort((a, b) => order[a[0]] - order[b[0]]);
}
function drawHealth() {
  el("healthmore").hidden = !state.owner || !health;
  if (!state.owner || !health) {
    el("checks").hidden = !state.owner;
    draw(el("healthsub"), ""); draw(el("checks"), "");
    draw(el("healthnote"), state.owner ? "Counting..." : "This is for the owner. “Show our cards” opens it with the key.");
    if (state.owner && Date.now() - examined > 5 * SECOND) askHealth();
    return;
  }
  if (Date.now() - examined > MINUTE || Date.now() - trendExamined > MINUTE) askHealth();
  const all = checks(health), bad = all.filter(c => c[0] === "bad").length, wait = all.filter(c => c[0] === "wait").length;
  draw(el("healthsub"), bad ? `<span class="down">${count(bad, "thing needs", "things need")} a look</span>` : wait ? `nothing serious, ${count(wait, "small thing")}` : "yes, everything");
  draw(el("healthnote"), "The last 24 hours, from the bots' own records. This page only shows, it changes nothing.");
  el("checks").hidden = false;
  draw(el("checks"), all.map(([lamp, title, text]) => `<li><span><i class="lamp ${lamp}"></i>${title}</span><span class="dim">${text}</span></li>`).join(""));
  const ms = i => ({ get: s => s[1] ? s[i] : null, show: s => s[1] ? `${num(s[i])} ms` : "–" });
  table("times", [
    { name: "Street", left: true, show: s => esc(s[0]) },
    { name: "Turns", get: s => s[1], show: s => num(s[1]) },
    { name: "Usual", hint: "Half of the answers are faster", ...ms(2) },
    { name: "Slow", hint: "One answer in 20 is slower", ...ms(3) },
    { name: "Slowest", ...ms(4) },
  ], health.streets, { key: s => s[0] });
  const recentBots = new Map((health.recent?.bots ?? []).map(b => [b[0], b]));
  const hot = (b, recentIndex) => { const r = recentBots.get(b[0]); return r ? r[recentIndex] : b[recentIndex]; };
  const warn = i => ({ get: b => b[i], show: b => n(num(b[i]), hot(b, i) ? "down" : "") });
  table("records", [
    { name: "Bot", left: true, up: true, get: b => b[0], show: b => `<b>${esc(proper(b[0]))}</b>` },
    { name: "Turns", get: b => b[1], show: b => num(b[1]) },
    { name: "Hands", get: b => b[3], show: b => num(b[3]) },
    { name: "Without thinking", hint: "Last day; colored when it happened in the last 30 minutes", ...warn(2) },
    { name: "Missing hands", hint: "Last day; colored when it happened in the last 30 minutes", ...warn(4) },
    { name: "Broken lines", hint: "In the whole record; colored when a new one appeared in the last 30 minutes", ...warn(5) },
    { name: "Last turn", get: b => b[6], show: b => b[6] ? before(b[6]) : "–" },
  ], health.bots, { key: b => b[0], none: "No records yet." });
  drawTrends();
  drawIncidents();
  draw(el("events"), health.events.map(([at, bot, log, hand, what]) => `<li><time class="n dim">${WHEN.format(at)}</time><span><b>${esc(proper(bot))}</b> ${what === "hand not saved" ? "a hand was not saved" : `played a turn safe: ${esc(what)}`}</span>${hand ? `<button data-log="${esc(log)}" data-hand="${esc(hand)}">See the hand</button>` : ""}</li>`).join("") || `<li>Nothing in the last day.</li>`);
  const fit = health.fit;
  draw(el("fitsub"), fit ? `${count(fit.hands, "hand")}, ${before(fit.at)}` : "");
  draw(el("fitnote"), fit ? "What the bot expected the others to do, and what they did. The gap is in percentage points with its 95% interval." : "The daily look at this has not run yet.");
  if (!fit) { draw(el("fits"), ""); return; }
  const part = i => ({ get: h => h[i], show: h => `${h[i].toFixed(1)}%` });
  table("fits", [
    { name: "What a player does", left: true, show: h => upper(esc(h[0])) },
    { name: "Times", get: h => h[5], show: h => num(h[5]) },
    { name: "Expected", ...part(2) },
    { name: "Seen", ...part(1) },
    { name: "Gap", get: h => Math.abs(h[3]), show: h => n(`${h[3] > 0 ? "+" : ""}${h[3].toFixed(1)} ± ${h[4].toFixed(1)}`, Math.abs(h[3]) > Math.max(3, h[4]) ? "down" : "") },
  ], fit.habits, { key: h => h[0] });
}
const SORTS = { data: ["safe", "lost", "broken", "copy-late", "copy-missing"], machine: ["slow", "slower", "leak", "memory", "disk", "update"] };
const DID = { "in": "Signed in", "wrong key": "Tried a wrong key", "out everywhere": "Signed out everywhere", pause: "Paused the bots", play: "Let the bots play", update: "Pressed an update button", setup: "Changed setup" };
function drawIncidents() {
  const want = el("inckind").value, open_ = entries.incidents.filter(x => !x.until);
  const rows = entries.incidents.filter(x => !want || (want === "now" ? !x.until : want === "bot" ? x.kind.startsWith("bot ") : SORTS[want]?.includes(x.kind))).slice(0, 40);
  draw(el("incsub"), open_.length ? `<span class="down">${count(open_.length, "is", "are")} not over</span>` : entries.incidents.length ? "none right now" : "none so far");
  el("incseen").hidden = !entries.incidents.some(x => !x.seen);
  draw(el("incidents"), rows.map(x => `<li><time class="n dim">${WHEN.format(x.from)}</time><span>${!x.until && !x.seen ? `<i class="lamp bad"></i>` : ""}${esc(x.what)}</span><span class="dim">${x.until ? `over after ${span(x.until - x.from)}` : `for ${span(clock() - x.from)}`}</span></li>`).join("") || `<li>Nothing here.</li>`);
  draw(el("doors"), entries.doors.slice(-12).reverse().map(x => `<li><time class="n dim">${WHEN.format(x.at)}</time><span>${x.what === "wrong key" ? `<i class="lamp wait"></i>` : ""}${DID[x.what] ?? esc(x.what)}</span><span class="dim cut">${esc(x.by)}</span></li>`).join("") || `<li>Nobody yet.</li>`);
}
const span = ms => ms < 90 * MINUTE ? count(Math.max(1, Math.round(ms / MINUTE)), "minute") : count(Math.round(ms / HOUR), "hour");
async function press(path, sure) {
  if (sure && !confirm(sure)) return false;
  try {
    const reply = await fetch(path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "" });
    tell(reply.ok ? "" : await reply.text());
    return reply.ok;
  } catch { tell("The website did not answer. Please try again."); return false; }
}
el("inckind").addEventListener("change", drawIncidents);
el("incseen").addEventListener("click", async () => { if (await press("/seen")) { for (const x of entries.incidents) x.seen = true; drawIncidents(); } });
el("outall").addEventListener("click", async () => { if (await press("/signout-everywhere", "Sign out every browser, this one too? You need the owner's key to come back.")) location.reload(); });
// Points from before a restart of the program are kept, so a slow growth over days can be seen.
function drawTrends() {
  if (trend.length < 3) { draw(el("trendsub"), ""); draw(el("trends"), `<p class="dim">A point is added every ten minutes. The graphs start with the third.</p>`); return; }
  const times = trend.map(p => p.at), marks = state.version.log.filter(e => e.kind === "installed").map(e => e.at), of = key => trend.map(p => p[key]);
  const some = key => trend.map(p => p.turns ? p[key] : null), gb = mb => `${(mb / 1000).toFixed(1)} GB`;
  draw(el("trendsub"), `a point every ten minutes, ${count(trend.length, "point")}; upright lines are updates`);
  const box = (id, title, lines, show) => `<div><h3>${title}</h3>${legend(lines.map(l => [l.name, l.colour]))}${plot(id, times, lines, show, { label: `${title}, ${lines.map(l => `${l.name} now ${show(l.values.at(-1) ?? 0)}`).join(", ")}`, marks })}</div>`;
  draw(el("trends"),
    box("trend-ms", "Thinking time", [{ name: "Usual", colour: ONE, values: some("usual") }, { name: "Slow (1 in 20)", colour: TWO, values: some("slow") }], v => `${num(v)} ms`)
    + box("trend-hands", "Hands an hour", [{ name: "All bots", colour: ONE, values: trend.map(p => p.hands * 6) }], num)
    + box("trend-mem", "Memory", [{ name: "The bots", colour: ONE, values: of("used") }, { name: "Free", colour: TWO, values: of("free") }], gb)
    + box("trend-cpu", "Processor, all 16 cores are 100%".replace("16 ", ""), [{ name: "Everything", colour: TWO, values: of("busy") }, { name: "The bots", colour: ONE, values: of("bots") }], v => `${num(v)}%`));
}
el("events").addEventListener("click", event => {
  const at = event.target.closest("[data-hand]");
  if (at) { location.hash = "#hands"; replay(at.dataset.log, at.dataset.hand); }
});

/* ---- the lab: what a job on the server left, for the owner ---- */
let lab = null, asked_lab = 0, labLoading = false;
async function askLab() {
  if (labLoading) return;
  labLoading = true;
  try {
    const reply = await fetch("/api/lab", { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    lab = await reply.json();
    asked_lab = Date.now();
    redraw();
  } catch (e) {
    asked_lab = Date.now() - 10 * MINUTE + 10 * SECOND;
    tell(e.message || "The website did not answer.");
  } finally { labLoading = false; }
}
const VERDICT = { kept: "good", solved: "good", dropped: "bad" };
const STATUS = { passed: "good", failed: "bad", queued: "wait", running: "wait" };
function safeHref(u) {
  const s = String(u ?? "");
  return /^(https?:\/\/|\/|docs\/|target\/)/.test(s) && !/[<>"'\s]/.test(s) ? s : null;
}
function linkList(x) {
  const raw = x?.links;
  const items = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
  return items.map(safeHref).filter(Boolean).slice(0, 4);
}
function linkHtml(x) {
  const items = linkList(x);
  return items.length ? `<p class="fixfiles dim">${items.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`).join(" · ")}</p>` : "";
}
function drawLab() {
  if (state.owner && Date.now() - asked_lab > 10 * MINUTE) askLab();
  if (state.owner && Date.now() - counted > 2 * MINUTE) askStats();
  const known = state.owner && lab;
  el("labmore").hidden = el("labtools").hidden = !known;
  if (!known) { draw(el("labsub"), ""); draw(el("tried"), ""); draw(el("labnote"), state.owner ? "Nothing here yet: the daily job on the server fills this page." : "This is for the owner. “Show our cards” opens it with the key."); return; }
  const want = el("labkind").value, text = el("labfind").value.trim().toLowerCase(), sort = x => x === "solved" ? "kept" : x in VERDICT ? x : "other";
  const rowSort = x => x.status ? ({ passed: "kept", failed: "dropped" }[x.status] ?? "other") : sort(x.verdict);
  const rows = lab.experiments.filter(x => (!want || rowSort(x) === want) && (!text || Object.values(x).join(" ").toLowerCase().includes(text)));
  draw(el("labsub"), `${count(rows.length, "experiment")}, as of ${date(lab.at)}`);
  draw(el("labnote"), "Failed ones stay here with the reason, so nobody tries them twice.");
  draw(el("tried"), rows.map(x => `<li><div><h3><i class="lamp ${STATUS[x.status] ?? VERDICT[x.verdict] ?? "wait"}"></i>${esc(x.name)}</h3><p>${esc(x.idea)}.</p><p><b>${esc(x.result)}</b></p><p class="dim">${esc(x.test)}. ${x.note ? `${esc(x.note)}.` : ""}</p>${linkHtml(x)}</div><span class="dim">${esc(x.status ?? x.verdict)}<br>${esc(x.date)}</span></li>`).join("") || `<li>Nothing fits.</li>`);
  drawSpots();
  drawOppV2();
  drawExperiments();
  const names = new Map(state.version.log.filter(e => e.kind === "installed").map(e => [e.text.split(" ")[1]?.slice(0, 7), e.text.replace("Installed ", "")]));
  table("labversions", [
    { name: "Version", left: true, show: r => names.has(r[1]) ? versionText(names.get(r[1])) : `<small>${esc(r[1])}</small>` },
    { name: "Hands", get: r => r[2], show: r => num(r[2]) },
    { name: "bb/100", hint: "As won, with the 95% interval", get: r => r[4], show: r => r[2] < THIN ? `<span class="dim">too few</span>` : `${n(gain(r[4]), colour(r[4]))} ± ${num(r[5])}` },
    { name: "Without luck", hint: "All-ins counted as what they bring on average", get: r => r[8], show: r => r[2] < THIN ? "" : `${n(gain(r[8]), colour(r[8]))} ± ${num(r[9])}` },
  ], stats ? stats.rows.filter(r => r[0] === "version").sort((a, b) => b[6] - a[6]) : [], { key: r => r[1], most: 12, none: "Counting..." });
  table("nets", ["Net", "Fingerprint", "Job", "In use since", "Learned from", "Passes", "Seed"].map((name, i) => ({ name, left: true, show: r => esc(r[i]) })), lab.nets, { key: r => r[0] });
  draw(el("gates"), lab.gates.map(g => `<li><span><i class="lamp ${g.state === "pass" ? "good" : "wait"}"></i>${esc(g.name)}: ${esc(g.state)}</span><span class="dim">${esc(g.why)}</span></li>`).join(""));
}
// Rows: kind, decisions, hands, said, came, ± of came, ± of the difference, lead over the next best, mark.
function drawSpots() {
  const all = lab.knowledge, some = el("spotdays").value ? all?.recent : all, want = el("spotkind").value;
  const raising = name => /raise|bet|squeeze|open|more than the pot/.test(name) && !/(call|check|fold)$/.test(name) && !/^no /.test(name);
  const rows = (some?.rows ?? []).filter(r => !r[0].endsWith("fold") && r[2] >= 60 && (!want || (want === "leak" ? r[8] : raising(r[0]))));
  draw(el("spotsub"), some ? `${num(some.decisions)} decisions${some.days ? `, last ${count(some.days, "day")}` : ""}, as of ${date(all.at)}` : "");
  table("spots", [
    { name: "Kind of spot", left: true, get: r => r[0], up: true, show: r => `${esc(upper(r[0]))}${r[8] ? `<small class="bad">${esc(r[8])}</small>` : ""}` },
    { name: "Times", get: r => r[1], show: r => num(r[1]) },
    { name: "Expected", hint: "What the bot said it would bring", get: r => r[3], show: r => gain(r[3]) },
    { name: "Came", hint: "What it brought, with the 95% interval", get: r => r[4], show: r => `${n(gain(r[4]), colour(r[4]))} ± ${num(r[5])}` },
    { name: "Difference", hint: "Came less expected, with the 95% interval", get: r => r[4] - r[3], show: r => `${gain(r[4] - r[3])} ± ${num(r[6])}` },
    { name: "Lead", hint: "By how much the choice between a raise and the rest was said to matter", get: r => r[7], show: r => num(r[7]) },
  ], rows, { by: 1, key: r => r[0], kind: r => r[8] ? "marked" : "", most: 100, none: all ? "Nothing marked." : "The daily job has not counted yet." });
}
/* ---- experiments: pre-registered gates, status, chip delta and 95% interval from the ledger ---- */
let experimentsData = null, asked_exp = 0, expLoading = false;
async function askExperiments() {
  if (expLoading) return;
  expLoading = true;
  try {
    const reply = await fetch("/api/experiments", { cache: "no-store" });
    if (!reply.ok) throw new Error(reply.status);
    const rows = await reply.json();
    experimentsData = Array.isArray(rows) ? rows : [];
    asked_exp = Date.now();
    redraw();
  } catch {
    asked_exp = Date.now() - 30 * SECOND + 10 * SECOND;
  } finally { expLoading = false; }
}
const expNum = x => {
  const v = Number(x);
  return Number.isFinite(v) ? v.toLocaleString("en-US", { maximumFractionDigits: 2, signDisplay: "exceptZero" }) : "–";
};
function drawOppV2() {
  const box = el("labopp");
  if (!box) return;
  const opp = lab?.opponent_v2;
  box.hidden = !opp || !opp.baseline || !opp.opp_v2;
  if (box.hidden) return;
  const b = opp.baseline, v = opp.opp_v2;
  const f4 = x => Number.isFinite(Number(x)) ? Number(x).toFixed(4) : "–";
  draw(el("oppsub"), `${num(opp.decisions ?? 0)} held-out decisions across ${num(opp.held_out_players ?? 0)} unseen players`);
  draw(el("oppnote"), "Strict player-disjoint & temporal calibration screen. Better calibration never replaces paired chip gates.");
  table("oppmetrics", [
    { name: "Metric", left: true, show: r => esc(r[0]) },
    { name: "Baseline (6-net + Lean)", show: r => esc(r[1]) },
    { name: "Opponent V2", show: r => `<b>${esc(r[2])}</b>` },
  ], [
    ["Log-loss (nats/action)", f4(b.log_loss), f4(v.log_loss)],
    ["Brier score", f4(b.brier), f4(v.brier)],
    ["10-bin ECE", f4(b.ece), f4(v.ece)],
    ["Showdown range cal error", f4(b.showdown_cal_err), f4(v.showdown_cal_err)],
    ["6-net OOD spread (normal / surprise)", "–", `${f4(v.ood_normal)} / ${f4(v.ood_surprise)}`],
  ], { key: r => r[0] });
  const bins = Array.isArray(v.reliability) ? v.reliability : [];
  if (bins.length) {
    const pts = bins.filter(x => x.count > 0).map(x => `${(24 + x.pred * 212).toFixed(1)},${(136 - x.actual * 120).toFixed(1)}`).join(" ");
    const bpts = (Array.isArray(b.reliability) ? b.reliability : []).filter(x => x.count > 0).map(x => `${(24 + x.pred * 212).toFixed(1)},${(136 - x.actual * 120).toFixed(1)}`).join(" ");
    draw(el("opprel"), `<svg role="img" aria-label="10-bin reliability calibration curve" viewBox="0 0 260 154" width="260" height="154"><line x1="24" y1="136" x2="236" y2="16" stroke="currentColor" stroke-opacity="0.3" stroke-dasharray="3 3"/><polyline fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5" points="${bpts}"/><polyline fill="none" stroke="var(--good,#4ade80)" stroke-width="2" points="${pts}"/><text x="24" y="150" font-size="9" fill="currentColor">0.0</text><text x="218" y="150" font-size="9" fill="currentColor">1.0</text></svg>`);
  } else { draw(el("opprel"), ""); }
  const arch = opp.archetypes && typeof opp.archetypes === "object" ? Object.entries(opp.archetypes) : [];
  table("opparch", [
    { name: "Archetype", left: true, show: r => esc(r[0].replace(/_/g, " ")) },
    { name: "Held-out players", get: r => r[1], show: r => num(r[1]) },
  ], arch, { by: 1, key: r => r[0], none: "" });
}
function drawExperiments() {
  if (state.owner && !expLoading && Date.now() - asked_exp > 30 * SECOND) askExperiments();
  const allRows = Array.isArray(experimentsData) ? experimentsData : [];
  const wantStatus = el("expstatus")?.value ?? "";
  const matchStatus = r => {
    if (!wantStatus) return true;
    const st = String(r.status ?? r.verdict ?? "").toLowerCase();
    if (wantStatus === "passed") return st === "pass" || st === "passed" || st === "kept";
    if (wantStatus === "failed") return st === "fail" || st === "failed" || st === "dropped";
    if (wantStatus === "not-proven") return st === "not-proven" || st === "unproven" || st === "inconclusive";
    return st === "queued" || st === "running" || st === "proposed";
  };
  const rows = allRows.filter(matchStatus);
  draw(el("expsub"), experimentsData ? `${count(rows.length, "experiment")}, updated ${date(asked_exp)}` : "Waiting for the daily export.");
  draw(el("expnote"), "Status, chip delta and 95% interval come from the pre-registered experiment ledger. Evidence links open the saved report.");
  table("experiments", [
    { name: "Date", left: true, get: r => r.date ?? "", show: r => esc(r.date ?? "") },
    { name: "Experiment", left: true, get: r => r.name ?? r.id ?? "", show: r => `${esc(r.name ?? r.id ?? "")}<small>${esc(r.idea ?? "")}</small>` },
    { name: "Status", get: r => r.status ?? r.verdict ?? "", show: r => `<i class="lamp ${STATUS[r.status] ?? VERDICT[r.verdict] ?? "wait"}"></i>${esc(r.status ?? r.verdict ?? "unknown")}` },
    { name: "Delta", hint: "Chips per table, or the metric's primary delta; whole 95% interval must be above 0", get: r => r.delta ?? null, show: r => r.delta == null ? `<span class="dim">–</span>` : n(expNum(r.delta), colour(r.delta)) },
    { name: "95% CI", get: r => Array.isArray(r.ci) ? r.ci[0] : null, show: r => Array.isArray(r.ci) ? `${expNum(r.ci[0])} to ${expNum(r.ci[1])}` : `<span class="dim">–</span>` },
    { name: "Evidence", left: true, show: r => linkHtml(r) || `<span class="dim">–</span>` },
  ], rows, { by: 0, key: r => r.id ?? r.name ?? "", most: 60, none: experimentsData ? "No experiments recorded yet." : "Loading..." });
}
for (const id of ["spotdays", "spotkind"]) el(id).addEventListener("change", drawLab);
el("labkind").addEventListener("change", drawLab);
el("labfind").addEventListener("input", drawLab);
if (el("expstatus")) el("expstatus").addEventListener("change", drawExperiments);
if (el("labexport")) el("labexport").addEventListener("click", () => {
  const payload = { exported_at: new Date().toISOString(), lab: lab ?? null, experiments: experimentsData ?? [] };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "svanbot-lab-evidence.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

/* ---- fixes: copyable prompts for the owner, read-only ---- */
let fixesData = null, asked_fixes = 0, fixesLoading = false;
async function askFixes() {
  if (fixesLoading) return;
  fixesLoading = true;
  asked_fixes = Date.now();
  try {
    const reply = await fetch("/api/fixes", { cache: "no-store" });
    if (!reply.ok) throw new Error(await reply.text());
    fixesData = await reply.json();
    redraw();
  } catch (e) {
    tell(e.message || "The website did not answer.");
  } finally { fixesLoading = false; }
}
function drawFixes() {
  if (!state.owner) {
    draw(el("fixsub"), "");
    draw(el("fixnote"), "This is for the owner. “Show our cards” opens it with the key.");
    draw(el("fixlist"), "");
    return;
  }
  if (!fixesData) {
    draw(el("fixsub"), "");
    draw(el("fixnote"), "Looking for fixes...");
    draw(el("fixlist"), "");
    if (Date.now() - asked_fixes > 5 * SECOND) askFixes();
    return;
  }
  if (Date.now() - asked_fixes > MINUTE) askFixes();
  const list = Array.isArray(fixesData.prompts) ? fixesData.prompts : [];
  draw(el("fixsub"), `${count(list.length, "prompt")}, as of ${fixesData.at ? date(fixesData.at) : "unknown"}`);
  draw(el("fixnote"), "Deterministic prompts built from health, incidents and the lab. Copy one into a coding agent: every prompt requires a paired fresh-table gate and a PR, and never allows editing gates or live weights.");
  draw(el("fixlist"), list.map((x, i) => `<li><h3>${esc(x.title)}</h3><p>${esc(x.problem)}</p><p class="dim">${esc(x.evidence)}</p><p class="fixfiles dim">${esc((x.files ?? []).join(", "))}</p>${linkHtml(x)}<p><button type="button" data-fixcopy="${i}" aria-label="Copy prompt: ${esc(x.title)}">Copy prompt</button></p></li>`).join("") || `<li class="dim">Nothing to fix right now, or the health, incident and lab files are not there yet.</li>`);
}
el("fixlist").addEventListener("click", event => {
  const button = event.target.closest("[data-fixcopy]");
  if (!button || !fixesData) return;
  const item = fixesData.prompts?.[Number(button.dataset.fixcopy)];
  if (item?.prompt) copyText(item.prompt, "Prompt copied", "Could not copy the prompt.");
});

/* ---- one light for all of it ---- */
function drawLight() {
  el("light").hidden = !state.owner;
  if (!state.owner) return;
  if (Date.now() - examined > MINUTE) askHealth();
  // Nothing heard, or heard long ago, is not "good".
  const known = health && clock() - health.at < 10 * MINUTE, worst = known ? checks(health)[0][0] : "";
  const hurt = entries.incidents.some(x => !x.until && !x.seen);
  const away = state.bots.some(b => b.trouble && !resting(b) && !atTable(b));
  const [lamp, word] = away ? ["bad", "A bot is not playing"] : !known ? ["", "Not known"] : state.paused ? ["wait", "Paused"] : worst === "bad" || hurt ? ["bad", "Needs a look"] : ["good", "All is well"];
  draw(el("light"), `<i class="lamp ${lamp}"></i><span>${word}</span>`);
  el("light").ariaLabel = `${word}. To the Health page`;
}

/* ---- what Home shows ---- */
const BOXES = { opsbox: "Operator panel", tiles: "The leader's numbers", pulsebox: "Live activity", moments: "Moments", season: "Season", crewbox: "Bots", foesbox: "Best and worst at our tables", board: "Leaderboard", daybox: "The last hours", daysbox: "Day by day" };
const first_order = Object.keys(BOXES).map(id => el(id));
let choice = { off: [], order: [] };
try {
  const saved = JSON.parse(localStorage.getItem("home") ?? "{}");
  if (saved && typeof saved === "object") {
    if (Array.isArray(saved.off)) choice.off = saved.off;
    if (Array.isArray(saved.order)) choice.order = saved.order;
  }
} catch { /* private window, or not ours */ }
// Boxes move among those of their own column.
function arrange() {
  const known = id => id in BOXES && el(id);
  for (const id of Object.keys(BOXES)) el(id).classList.toggle("off", choice.off.includes(id));
  for (const id of choice.order.filter(known)) el(id).parentNode.append(el(id));
  // The buttons under all of it stay last.
  el("home").append(...el("home").querySelectorAll(":scope > .halves, :scope > .row"));
}
function drawChoices() {
  const ids = [...document.querySelectorAll(Object.keys(BOXES).map(id => `#${id}`).join())].map(x => x.id);
  draw(el("choices"), ids.map(id => `<li data-k="${id}"><label class="check"><input type="checkbox" data-box="${id}" ${choice.off.includes(id) ? "" : "checked"}>${BOXES[id]}</label><button type="button" data-up="${id}" aria-label="${BOXES[id]} further up">&#8593;</button></li>`).join(""));
}
function keepChoice() {
  arrange();
  try { localStorage.setItem("home", JSON.stringify(choice)); } catch { /* private window: until it is closed */ }
  drawChoices();
  // A checkbox clicked by the user keeps its dirty checkedness: sync the live property, not only the attribute.
  for (const input of el("choices").querySelectorAll("input[data-box]")) input.checked = !choice.off.includes(input.dataset.box);
}
el("arrange").addEventListener("click", () => { drawChoices(); el("chooser").showModal(); });
el("chosen").addEventListener("click", () => el("chooser").close());
el("usualhome").addEventListener("click", () => { choice = { off: [], order: Object.keys(BOXES) }; keepChoice(); choice.order = []; try { localStorage.removeItem("home"); } catch { /* private window */ } });
el("choices").addEventListener("change", event => {
  const id = event.target.dataset.box;
  if (!id) return;
  choice.off = event.target.checked ? choice.off.filter(x => x !== id) : [...choice.off, id];
  keepChoice();
});
el("choices").addEventListener("click", event => {
  const id = event.target.closest("[data-up]")?.dataset.up;
  if (!id) return;
  const mates = [...el(id).parentNode.children].map(x => x.id).filter(x => x in BOXES), at = mates.indexOf(id);
  if (at < 1) return;
  [mates[at - 1], mates[at]] = [mates[at], mates[at - 1]];
  choice.order = [...choice.order.filter(x => !mates.includes(x)), ...mates];
  keepChoice();
  el("choices").querySelector(`[data-up="${id}"]`)?.focus();
});
arrange();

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
  // Notes such as an update check request must not hide the last real update outcome.
  const last = v.log.find(e => e.kind !== "note") ?? v.log[0];
  const undone = last?.kind === "undone";
  const [lamp, title] = undone ? ["bad", "The last update was undone"] : v.ready ? ["wait", "An update is ready"] : ["good", "Up to date"];
  return `<h2><i class="lamp ${lamp}"></i>${title}</h2>${undone ? `<p class="dim">${esc(last.text)}</p>` : ""}${v.ready ? offer(v) : ""}`;
}
// What the bots won with a version, once its hands are counted. For the owner, as all statistics.
function brought(id) {
  const r = stats?.rows.find(r => r[0] === "version" && id.startsWith(r[1]));
  return r ? ` <small>${count(r[2], "hand")}, ${r[2] >= THIN ? `${gain(r[4])} ± ${num(r[5])} bb/100` : "too few to say"}</small>` : "";
}
/* ---- updates: a changelog window for each installed entry ---- */
const LOG_ENTRY = /^Installed\s+([0-9a-f]{7,40})\s+([\s\S]*)$/;
let changelogCache = null;

async function loadChangelog() {
  if (changelogCache) return changelogCache;
  const reply = await fetch("changelog.json", { cache: "no-cache" });
  if (!reply.ok) throw new Error(`changelog HTTP ${reply.status}`);
  changelogCache = await reply.json();
  return changelogCache;
}

async function openChangelog(hash, subject) {
  const dialog = el("logdialog"), title = el("logdialogtitle"), meta = el("logdialogmeta"), body = el("logdialogbody");
  title.textContent = "Changelog";
  meta.textContent = "Loading…";
  body.replaceChildren();
  try {
    const data = await loadChangelog();
    const commit = hash ? data.commits.find(c => c.hash === hash || c.short === hash || c.hash.startsWith(hash)) : null;
    if (commit) {
      title.textContent = commit.subject;
      const bits = [date(Date.parse(commit.date)), `commit ${commit.short}`];
      if (commit.pr) bits.push(`PR #${commit.pr}`);
      meta.textContent = bits.join(" · ");
      const text = commit.body || "No changelog was recorded for this commit.";
      for (const part of text.split(/\n{2,}/)) {
        const p = document.createElement("p");
        p.textContent = part.trim();
        body.append(p);
      }
    } else {
      title.textContent = subject || "Changelog";
      meta.textContent = `Commit ${hash}`;
      const p = document.createElement("p");
      p.textContent = "No detailed changelog was recorded for this commit.";
      body.append(p);
    }
  } catch {
    title.textContent = subject || "Changelog";
    meta.textContent = `Commit ${hash}`;
    const p = document.createElement("p");
    p.textContent = "The changelog could not be loaded. Check the connection and try again.";
    body.append(p);
  }
  if (!dialog.open) dialog.showModal();
}

el("logdialogclose").addEventListener("click", () => el("logdialog").close());
el("logdialogcopy").addEventListener("click", () => {
  copyText(`${el("logdialogtitle").textContent}\n\n${el("logdialogbody").innerText}`, "Changelog copied.");
});
document.addEventListener("click", event => {
  const entry = event.target.closest(".logentry");
  if (entry) openChangelog(entry.dataset.hash, entry.dataset.subject);
});

function drawUpdates() {
  if (page === "updates" && state.owner && Date.now() - counted > 2 * MINUTE) askStats();
  const v = state.version, phase = step(v), busy = phase !== "idle", off = busy ? "disabled" : "";
  el("checknow").hidden = !state.owner || !v.live;
  el("mark").hidden = !busy && !v.ready;
  el("notice").hidden = !busy && !v.ready && !(state.owner && state.bots.length === 0);
  draw(el("notice"), busy ? `<div class="offer"><div><h3>${HEAD[phase]}</h3>${v.since ? `<p class="dim">for ${timer(v.since)}</p>` : ""}</div><a class="button" href="#updates">Follow the update</a></div>` : v.ready ? offer(v) : state.owner && state.bots.length === 0 ? `<div class="offer"><div><h3>First-run setup</h3><p>No bots are running yet. Auto-tune settings and add a bot key.</p></div><a class="button go" href="#setup">Open setup</a></div>` : "");
  draw(el("version"), v.live ? `, version ${esc(idOf(v.live))}` : "");
  for (const id of ["totals", "more"]) el(id).hidden = !v.live;
  if (!v.live) { draw(el("now"), `<h2>No updater here</h2><p class="dim">It has not reported yet, or is not set up on this machine.</p>`); return; }

  const runs = phase === "trial" && v.to ? v.to : phase === "back" && v.from ? v.from : v.live;
  draw(el("now"), (busy ? progress(v, phase) : calm(v)) + `<div class="lives"><small>${phase === "trial" ? "On trial now" : "Running now"}</small><b>${change(runs)}</b><small>${esc(idOf(runs))}${v.running_since ? `, since ${date(v.running_since)}, for ${timer(v.running_since)}` : ""}</small>${playOn(v, runs) ? `<p class="dim">Only the website changed. The bots play on as of ${esc(idOf(v.bots))}.</p>` : ""}</div>`
    + (v.to && phase !== "trial" && phase !== "back" ? `<div><small>Going in next</small><p>${versionText(v.to)}</p></div>` : ""));
  draw(el("totals"), tile(num(v.installed), "updates installed") + tile(num(v.undone), "undone by itself") + tile(num(v.refused), "refused before they went in") + tile(v.updated ? before(v.updated) : "–", "last good update"));
  draw(el("log"), v.log.map(e => {
    const sort = ["installed", "undone", "refused"].includes(e.kind) ? e.kind : "note";
    const entry = sort === "installed" ? LOG_ENTRY.exec(e.text) : null;
    const hash = entry?.[1] ?? "";
    const subject = entry?.[2] ?? e.text;
    const content = sort === "installed"
      ? `<button class="logentry" type="button" data-hash="${esc(hash)}" data-subject="${esc(subject)}" aria-label="Show the changelog for ${esc(subject)}">${versionText(`${hash} ${subject}`) + brought(hash)}</button>`
      : `<span>${esc(e.text)}</span>`;
    return `<li><span class="sort ${sort}">${upper(sort)}</span>${content}<small class="n">${date(e.at)}</small></li>`;
  }).join("") || "<li><span>Nothing yet.</span></li>");
  draw(el("auto"), `<div><h2 id="autoname">Update by itself</h2><p class="dim">${v.auto ? "New versions go in without asking. One that failed is not tried again." : "New versions wait for the owner."}</p></div>${state.owner ? `<button role="switch" aria-checked="${v.auto}" aria-labelledby="autoname" data-act="${v.auto ? "manual" : "auto"}" ${off}></button>` : `<b>${v.auto ? "On" : "Off"}</b>`}`);
  if (state.owner) draw(el("checknow"), `<button class="go" data-act="check" ${off}>Check for updates now</button>`);
  else draw(el("checknow"), "");
  draw(el("kept"), v.kept.map(line => `<li><span>${versionText(line)}</span>${state.owner ? `<button data-act="back" data-id="${esc(idOf(line))}" aria-label="Go back to ${esc(idOf(line))}" ${off}>Go back</button>` : "<i></i>"}</li>`).join("") || "<li><span>None yet. From the next update on, the version before is kept.</span></li>");
}
let tellTimer = 0;
function tell(text, ms = 0) {
  clearTimeout(tellTimer);
  el("note").textContent = text;
  el("note").hidden = !text;
  if (text && ms > 0) tellTimer = setTimeout(() => { el("note").hidden = true; }, ms);
}
function copyText(text, done, fail = "Could not copy.") {
  if (!navigator.clipboard?.writeText) { tell(fail, 2500); return; }
  navigator.clipboard.writeText(text).then(() => tell(done, 2500), () => tell(fail, 2500));
}
function cycleTheme() {
  const list = LOOKS.theme;
  const next = list[(list.indexOf(look_.now.theme) + 1) % list.length];
  look_.set("theme", next);
  tell(`Theme: ${WAYS.theme[1][next]}`, 2500);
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
    if (reply.ok) {
      if (id) { ordered = { at: Date.now(), log: state.version.log[0]?.at ?? 0 }; }
      drawUpdates();
      setTimeout(drawUpdates, 91 * SECOND);
    }
  } catch { tell("The website did not answer. Please try again."); }
  sending = false;
});

document.addEventListener("click", async event => {
  const button = event.target.closest("button[data-play]");
  if (!button || sending) return;
  const act = button.dataset.play;
  if (act === "pause" && !confirm("Pause all bots? They finish their hands and leave the tables.")) return;
  sending = true;
  try {
    const reply = await fetch("/play", { method: "POST", body: new URLSearchParams({ act }) });
    tell(reply.ok ? "" : await reply.text());
    if (reply.ok) { state.paused = act === "pause"; drawAll(); }
  } catch { tell("The website did not answer. Please try again."); }
  sending = false;
});

/* ---- command centre: the core in the middle, every table around it ---- */
function drawCommand() {
  const b = leader(), on = state.bots.filter(x => !resting(x)), won = state.bots.reduce((all, x) => all + tally(x).net, 0), hands = state.bots.reduce((all, x) => all + tally(x).hands, 0);
  // One scene for both pages: it is carried over, not started twice.
  if (el("scene").parentNode !== el("bridgecore")) el("bridgecore").append(el("scene"));
  Core.tell(state.bots, (state.bots.find(x => x.bot === watched && x.seats.length) ?? state.bots.find(x => x.seats.length))?.bot ?? "");
  draw(el("bridgescore"), `<p class="over">${state.season ? `Season ${num(state.season.n)}, ` : ""}${count(state.bots.filter(active).length, "bot")} at work</p><b class="${colour(won)}">${live(won, "gain")}</b><p>${count(hands, "hand")}${b && standing(b) ? `, best rank #${num(standing(b).rank)}` : ""}</p>`);
  const boxes = el("bridgetables");
  draw(boxes, on.map(x => `<section data-k="${esc(x.bot)}" aria-label="${esc(x.bot)}'s table"><h2><a href="#table" data-watch="${esc(x.bot)}">${portrait(x.bot)}${esc(x.bot)}</a><small>${esc(doing(x))}</small></h2><div class="felt"></div></section>`).join(""));
  on.forEach((x, i) => { const at = boxes.children[i]?.querySelector(".felt"); if (at) drawFelt(x, at); });
}
el("bridgetables").addEventListener("click", event => { const at = event.target.closest("[data-watch]"); if (at) watched = at.dataset.watch; });
el("wholescreen").addEventListener("click", async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await el("command").requestFullscreen(); }
  catch { tell("This browser does not allow the whole screen here."); }
});
document.addEventListener("fullscreenchange", () => { el("wholescreen").textContent = document.fullscreenElement ? "Leave full screen" : "Full screen"; });

/* ---- pages and news ---- */
const PAGES = Array.from(document.querySelectorAll("article"), a => a.id);
let setupData = null, setupProfile = "gentle", setupLoaded = false, setupLoading = false;
function showSetupProfile(profile) {
  setupProfile = profile === "dedicated" ? "dedicated" : "gentle";
  for (const btn of document.querySelectorAll("#setup-profiles button")) btn.ariaPressed = String(btn.dataset.profile === setupProfile);
  if (!setupData) return;
  const t = setupProfile === "dedicated" ? setupData.dedicated : setupData.gentle;
  el("setup-workers").value = t.workers;
  el("setup-buyin").value = t.buy_in;
  el("setup-atlas").checked = Boolean(t.atlas);
  el("setup-explain").textContent = setupProfile === "dedicated"
    ? `Dedicated: ${t.workers} workers, nice ${t.nice}, up to ${t.cpu_quota}% CPU, ${t.mem_max_mib} MiB cap.`
    : `Gentle desktop: ${t.workers} workers, nice ${t.nice} + idle I/O, up to ${t.cpu_quota}% CPU, ${t.mem_max_mib} MiB cap.`;
}
function fillSetup(d) {
  setupData = d;
  const ram = d.specs.ram_mib ? `${(d.specs.ram_mib / 1024).toFixed(1)} GiB RAM` : "RAM unknown";
  const cpus = d.specs.cores ? `${d.specs.cores} CPU cores` : "CPU cores unknown";
  el("setup-specs").textContent = `Detected: ${cpus}, ${ram}. Data folder (preserved on uninstall): ${d.data_dir}`;
  el("setup-panel").hidden = false;
  el("setup-bots").textContent = d.bots.length ? d.bots.join(", ") : "none";
  el("setup-preserved").textContent = d.preserved_note;
  el("setup-paths").textContent = d.paths_file ? `Full file path list: ${d.paths_file}` : "";
  const net = d.endpoints?.length ? d.endpoints.join(", ") : "configured OpenPoker endpoints";
  el("setup-net").textContent = `Endpoints: ${net}. Telemetry: ${d.telemetry || "none"}.`;
  draw(el("setup-files"), (d.data_files || []).map(f => `<li><span>${esc(f.name)}</span><small class="n">${num(f.bytes)} B</small></li>`).join("") || "<li><span class=\"dim\">No data files yet.</span></li>");
  const active = d.saved || d.gentle;
  showSetupProfile(active.profile);
  el("setup-workers").value = active.workers;
  el("setup-buyin").value = active.buy_in;
  el("setup-atlas").checked = Boolean(active.atlas);
}
async function drawSetup() {
  if (!state?.owner) {
    setupLoaded = false;
    el("setup-specs").textContent = "Sign in as owner to view detected specs and tune settings.";
    el("setup-panel").hidden = true;
    return;
  }
  if (setupLoaded || setupLoading) return;
  setupLoading = true;
  try {
    const r = await fetch("/api/setup", { cache: "no-store" });
    if (!r.ok) { el("setup-specs").textContent = await r.text(); return; }
    fillSetup(await r.json());
    setupLoaded = true;
  } catch { el("setup-specs").textContent = "Could not load setup info."; }
  finally { setupLoading = false; }
}
el("setup-profiles").addEventListener("click", event => {
  const btn = event.target.closest("button[data-profile]");
  if (btn) showSetupProfile(btn.dataset.profile);
});
el("setup-copy-uninstall").addEventListener("click", () => copyText("svan-uninstall", "Copied: svan-uninstall", "Could not copy command."));
el("setup-copy-paths").addEventListener("click", () => {
  const path = setupData?.paths_file || "data/svanbot-paths.txt";
  copyText(path, `Copied: ${path}`, "Could not copy path.");
});
el("setup-look").addEventListener("click", () => { drawLooks(); drawRate(); el("looks").showModal(); });
el("setup-home").addEventListener("click", () => { drawChoices(); el("chooser").showModal(); });
el("setup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const status = el("setup-status");
  status.textContent = "Saving...";
  const body = new URLSearchParams({
    profile: setupProfile,
    workers: el("setup-workers").value,
    buy_in: el("setup-buyin").value,
    atlas: el("setup-atlas").checked ? "1" : "0",
    bot_name: el("setup-botname").value,
    bot_key: el("setup-botkey").value,
  });
  try {
    const r = await fetch("/setup", { method: "POST", body });
    if (!r.ok) { status.textContent = await r.text(); return; }
    el("setup-botname").value = "";
    el("setup-botkey").value = "";
    fillSetup(await r.json());
    setupLoaded = true;
    status.textContent = "Saved to setup.env. Restart svan to apply.";
  } catch { status.textContent = "Could not reach the server."; }
});

const DRAW = {
  command: drawCommand,
  home() { const b = leader(); if (el("scene").parentNode !== el("hero")) el("hero").prepend(el("scene")); drawHero(b); drawTiles(b); drawMoments(); drawTrouble(); drawOps(); drawSeason(b); drawCrew(); drawDay(); drawDays(); drawFoes(); },
  table: drawTable, players: drawPlayers, hands: drawHands, stats: drawStats, health: drawHealth, lab: drawLab, fixes: drawFixes, setup: drawSetup, help() {}, about() {}, updates: drawUpdates,
};
let page = "home", asked = 0, linked = null;
function drawAll() {
  asked = 0;
  if (!state) return;
  DRAW[page]();
  drawWho();
  drawLight();
  // The mark on the menu and the box on the home page tell of a new version.
  if (page !== "updates") drawUpdates();
  count_on();
}
// However many changes arrive, one picture per frame is enough.
const redraw = () => { asked ||= requestAnimationFrame(drawAll); };
function openPage() {
  // "#hands/Svanar/one-id" opens that hand; "#settings" opens the Settings/Setup page.
  const [name, log, id] = location.hash.slice(1).split("/").map(x => { try { return decodeURIComponent(x); } catch { return ""; } });
  const mapped = name === "settings" ? "setup" : name;
  page = PAGES.includes(mapped) ? mapped : "home";
  if (page === "setup") setupLoaded = false;
  if (page === "hands" && log && id) { if (state) replay(log, id); else linked = [log, id]; }
  document.title = page === "home" ? "Svan" : page === "setup" ? "Settings | Svan" : `${upper(page)} | Svan`;
  const turn = () => {
    for (const id of PAGES) el(id).hidden = id !== page;
    for (const link of document.querySelectorAll("nav a")) {
      if (link.hash === `#${page}`) link.ariaCurrent = "page"; else link.ariaCurrent = null;
    }
    el("settings").ariaCurrent = page === "setup" ? "page" : null;
    drawAll();
    scrollTo(0, 0);
  };
  turn();
  // The new page rises into place. Nothing is copied first: a picture of the old page made a press wait for it.
  if (state && opened) el("main").classList.add("turned");
  opened = true;
}
let opened = false;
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

/* ---- look and motion ---- */
const moving = () => !still.matches && look_.now.motion !== "off";
const WAYS = {
  theme: ["Colours", { night: "Night", olive: "Olive", day: "Day", contrast: "High contrast" }], scene: ["Scene on Home", { auto: "By this computer", max: "Best", balanced: "Lighter", light: "Still picture" }],
  motion: ["Motion", { auto: "As the system asks", off: "Off" }], table: ["Poker table", { space: "In space", flat: "Flat" }],
  sound: ["Sounds for big hands and a bot that stops", { off: "Off", on: "On" }],
};
const sceneNow = () => ({ quality: look_.now.scene, still: !moving() });
function drawLooks() {
  draw(el("lookways"), Object.entries(WAYS).map(([what, [title, ways]]) => `<fieldset><legend>${title}</legend><div class="picks">${Object.entries(ways).map(([way, name]) => `<button type="button" data-what="${what}" data-way="${way}" aria-pressed="${look_.now[what] === way}">${name}</button>`).join("")}</div>${what === "sound" && look_.now.sound === "on" ? `<label class="loud">How loud<input type="range" id="loud" min="0" max="1" step="0.05" value="${look_.volume()}"></label>` : ""}</fieldset>`).join(""));
}
el("lookways").addEventListener("change", event => { if (event.target.id === "loud") { look_.volume(Number(event.target.value)); Sound.sample(); } });
// What this computer manages, measured, so that the choice above is no guess.
function drawRate() {
  const f = Core.facts(), how = { max: "best", balanced: "lighter", light: "a still picture" }[f.grade];
  draw(el("lookrate"), f.drawn !== "WebGL2" ? "The scene is a still picture here." : f.rate ? `The scene ran here with ${num(f.rate)} pictures a second, quality: ${how}.` : "How smoothly the scene runs is measured while Home is open.");
}
el("lookopen").addEventListener("click", () => { drawLooks(); drawRate(); el("looks").showModal(); });
el("lookdone").addEventListener("click", () => el("looks").close());
el("lookways").addEventListener("click", event => {
  const b = event.target.closest("button");
  if (!b) return;
  look_.set(b.dataset.what, b.dataset.way);
  drawLooks();
  if (b.dataset.what === "sound") Sound.sample();
  if (b.dataset.what === "scene" || b.dataset.what === "motion") { Core.set(sceneNow()); drawHold(); }
});
el("lookreset").addEventListener("click", () => { look_.reset(); drawLooks(); Core.set(sceneNow()); drawHold(); });
still.addEventListener("change", () => { Core.set(sceneNow()); drawHold(); });
el("hold").addEventListener("click", () => {
  look_.set("motion", look_.now.motion === "off" ? "auto" : "off");
  Core.set(sceneNow());
  drawHold();
});
function drawHold() {
  const off = !moving();
  // Nothing to pause where a still picture stands.
  el("hold").hidden = still.matches || Core.facts().grade === "light";
  el("hold").textContent = off ? "Move" : "Pause";
  el("hold").removeAttribute("aria-pressed");
  el("hold").setAttribute("aria-label", off ? "Move the scene" : "Pause the scene");
}
drawHold();
Core.start(el("scene").firstElementChild, sceneNow());
setInterval(count_on, SECOND);

let lastHeard = 0, heardLoading = false;
function news(next) {
  const first = !state;
  lastHeard = Date.now();
  if (first) document.documentElement.dataset.ready = "";
  // Those that rest go last, so the number keys start with a bot that plays.
  next.bots.sort((a, b) => resting(a) - resting(b));
  state = next;
  Pulse.note(state.bots, clock());
  Sound.hear(state.bots);
  if (state.version.phase !== "idle") ordered = null;
  if (first) {
    try { watched = localStorage.getItem("watch") ?? ""; } catch { /* private window */ }
    const old = state.bots.find(b => b.bot === watched);
    if (!old || resting(old)) watched = leader()?.bot ?? "";
  }
  redraw();
  if (linked) { const [log, id] = linked; linked = null; replay(log, id); }
}
// The whole picture. Asked for at the start, after every gap, and in turns when the stream won't work.
let endedTold = false;
async function ask() {
  const reply = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(6 * SECOND) });
  if (!reply.ok) throw new Error(reply.status);
  const next = await reply.json();
  const wasOwner = state?.owner;
  ahead = next.now - Date.now();
  news(next);
  lastHeard = Date.now();
  el("unlock").hidden = state.owner;
  el("leave").hidden = !state.owner;
  if (state.ended && !endedTold) { endedTold = true; tell("Your sign-in has ended. Press “Show our cards” and sign in again with the same key as before."); }
  if (!state.ended) endedTold = false;
  if (wasOwner !== undefined && next.owner !== wasOwner) listen();
}
function say(lost) {
  const on = state?.bots.filter(active).length;
  document.documentElement.toggleAttribute("data-lost", lost && !!state);
  el("line").textContent = lost ? `No connection, retrying${state ? `. Shown as of ${TIME.format(state.now)}` : ""}` : on ? `Live, ${count(on, "bot")} on` : "No bot on";
  el("line").className = lost ? "lost" : "";
}
function told(kind, message) {
  if (message.now < state.now) return;
  ahead = message.now - Date.now();
  if (kind === "rest") news({ ...state, ...message.rest, now: message.now });
  else if (kind === "bots") news({ ...state, now: message.now, bots: state.bots.filter(b => message.names.includes(b.bot)) });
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
  for (const kind of ["bot", "rest", "bots"]) mine.addEventListener(kind, hear(kind));
  const fail = async () => {
    if (mine !== stream) return;
    mine.close();
    // Without a stream we ask now and then, and keep trying to get it back.
    broken++;
    try { await ask(); if (mine !== stream) return; say(false); } catch { if (mine !== stream) return; say(true); el("waitwords").textContent = `No answer from the website yet, asking again (${num(broken)})`; }
    if (mine !== stream) return;
    again = setTimeout(listen, Math.min(5, broken) * SECOND);
  };
  mine.onerror = fail;
  mine.onopen = async () => {
    // What changes while we fetch the whole picture is told right after it.
    try { await ask(); } catch { fail(); return; }
    if (mine !== stream) return;
    const missed = early ?? [];
    early = null;
    broken = 0;
    say(false);
    for (const [kind, message] of missed) told(kind, message);
  };
}
document.addEventListener("visibilitychange", listen);
openPage();
listen();
