// Hands view: list, past search, and replay viewer. Loaded after page-players.js.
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
  if (older && past?.hands?.length) query.set("before", past.hands.at(-1).at);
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
