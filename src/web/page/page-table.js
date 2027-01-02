// Cards, felt, table rendering, and thought/range panels. Loaded after page.js.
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

