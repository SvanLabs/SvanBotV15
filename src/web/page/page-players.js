// Players view: list, field scatter, and player dossier dialog. Loaded after page.js.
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
  const list = all.filter(r => r.name.toLowerCase().includes(text) && PICK[picksOnly](r)), most = every ? Infinity : 40;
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
