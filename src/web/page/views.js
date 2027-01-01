"use strict";
// Views with a job of their own. Each draws only what it is given; page.js knows when. The helpers (esc, num, draw, ...) are page.js's.

/* ---- a hand as a tree: our decisions along the trunk, what else we could have done as branches ---- */
// Above the trunk is what the bot thought better than what it did, below what it thought worse. A press goes to that moment.
function treeOf(hand, bot, thinks, at) {
  const hero = hand.deal.seats.find(s => s[1].toLowerCase() === bot.toLowerCase())?.[0] ?? -1, stops = [];
  hand.a.forEach(([seat, kind, added], i) => { if (seat === hero) stops.push({ i, kind, added, street: (hand.cuts ?? []).filter(c => c <= i).length }); });
  const nodes = stops.map((s, k) => ({ ...s, think: thinks[k]?.think, board: thinks[k]?.board ?? "" })).filter(s => s.think?.options?.length);
  if (!nodes.length) return "";
  const W = 236, H = 268, MID = 118, STEP = 27, wide = W * nodes.length + 150, words = [], lines = [];
  nodes.forEach((s, k) => {
    const x = 24 + k * W, took = s.think.options.find(o => o[0] === s.think.move), worth = took?.[1] ?? 0;
    const rest = s.think.options.filter(o => o !== took), up = rest.filter(o => o[1] > worth).sort((a, b) => a[1] - b[1]).slice(0, 2), down = rest.filter(o => o[1] <= worth).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const branch = (o, y) => {
      lines.push(`<path class="other" d="M${x + 10},${MID}C${x + 60},${MID} ${x + 50},${y} ${x + 96},${y}"/>`);
      words.push(`<span class="twig" style="left:${x + 102}px;top:${y - 11}px">${esc(upper(moveText(o[0])))} <b class="n">${gain(o[1])}</b></span>`);
    };
    up.forEach((o, i) => branch(o, MID - STEP * (i + 1) - 8)); down.forEach((o, i) => branch(o, MID + STEP * (i + 1) + 8));
    lines.push(`<path class="took" d="M${x + 10},${MID}H${x + W}"/>`);
    words.push(`<button type="button" class="node" data-at="${s.i}" aria-pressed="${at === s.i || at === s.i + 1}" style="left:${x - 4}px;top:${MID - 14}px" aria-label="${STREET[s.street]}: ${esc(moveText(s.think.move))}, expected ${gain(worth)}"></button>`);
    words.push(`<span class="twig main" style="left:${x + 30}px;top:${MID - 25}px">${esc(upper(moveText(s.think.move)))} <b class="n">${gain(worth)}</b></span>`);
    words.push(`<span class="when_" style="left:${x - 4}px">${STREET[s.street]}<small>${percent(s.think.win, 1)} to win</small></span>`);
  });
  const end = 24 + nodes.length * W, net = hand.net ?? once?.net ?? 0;
  words.push(`<span class="fruit ${colour(net)}" style="left:${end + 4}px;top:${MID - 17}px"><b class="n">${gain(net)}</b><small>chips in the end</small></span>`);
  return `<div class="scroll" tabindex="0" role="group" aria-label="Our decisions in this hand"><div class="tree" style="width:${wide}px;height:${H}px"><svg width="${wide}" height="${H}" aria-hidden="true">${lines.join("")}</svg>${words.join("")}</div></div>
    <p class="dim">Chips each move was thought to bring from there on. What lies below the line looked worse, what lies above looked better but could not be played as weighed. Press a point to see that moment.</p>`;
}

/* ---- the large matrix: what somebody may hold, and how two of them differ ---- */
let matrix = null;
function openMatrix(minds, names, title) {
  matrix = { minds, names, title, one: 0, two: -1, show: "" };
  drawMatrix();
  el("matrix").showModal();
}
// How many real pairs of cards a kind stands for: 6 for a pair, 4 suited, 12 of two suits.
const waysOf = kind => kind.length === 2 ? 6 : kind[2] === "s" ? 4 : 12;
function drawMatrix() {
  const { minds, names, one, two, show } = matrix, grid = String(minds[one][2]), other = two < 0 ? null : String(minds[two][2]);
  const cells = Array.from({ length: 169 }, (_, k) => {
    const kind = kindName(k), step = kindStep(grid, k), was = other ? kindStep(other, k) : 0, by = step - was;
    const pale = show && (show === "pairs" ? kind.length !== 2 : show === "suited" ? kind[2] !== "s" : kind[2] !== "o");
    const tone = other ? by > 0 ? `more${Math.min(2, by)}` : by < 0 ? `less${Math.min(2, -by)}` : "same" : `s${step}`;
    return `<i class="${tone} ${pale ? "off_" : ""}" data-tip="${kind}, ${waysOf(kind)} pairs of cards. ${esc(names[one])}: ${LIKELY[step]}${other ? `. ${esc(names[two])}: ${LIKELY[was]}` : ""}">${kind}</i>`;
  });
  draw(el("matrixname"), esc(matrix.title));
  const pick = (id, chosen, none) => `<select id="${id}">${none ? `<option value="-1">Nobody</option>` : ""}${names.map((name, i) => `<option value="${i}"${i === chosen ? " selected" : ""}>${esc(name)}</option>`).join("")}</select>`;
  draw(el("matrixtools"), `<label>Player${pick("matrixone", one)}</label>${names.length > 1 ? `<label>Compare with${pick("matrixtwo", two, true)}</label>` : ""}<label>Show<select id="matrixshow">${[["", "All hands"], ["pairs", "Pairs"], ["suited", "Suited"], ["mixed", "Two suits"]].map(([v, t]) => `<option value="${v}"${v === show ? " selected" : ""}>${t}</option>`).join("")}</select></label>`);
  const list = Array.from({ length: 169 }, (_, k) => k), ways = step => list.filter(k => kindStep(grid, k) === step).reduce((all, k) => all + waysOf(kindName(k)), 0);
  draw(el("matrixgrid"), `<div class="grid13 large" role="img" aria-label="${esc(names[one])}: likeliest ${list.filter(k => kindStep(grid, k) === 3).map(kindName).slice(0, 20).join(", ") || "nothing stands out"}">${cells.join("")}</div>`);
  draw(el("matrixkey"), other
    ? `<span><i class="more2"></i>likelier for ${esc(names[one])}</span><span><i class="same"></i>alike</span><span><i class="less2"></i>likelier for ${esc(names[two])}</span>`
    : [3, 2, 1, 0].map(s => `<span><i class="s${s}"></i>${LIKELY[s]} <small class="n">${num(ways(s))} of 1,326</small></span>`).join(""));
}
function matrixText() {
  const grid = String(matrix.minds[matrix.one][2]), of = step => Array.from({ length: 169 }, (_, k) => k).filter(k => kindStep(grid, k) === step).map(kindName).join(",");
  return `${matrix.names[matrix.one]}\n${[3, 2, 1].map(s => `${LIKELY[s]}: ${of(s) || "none"}`).join("\n")}\n`;
}

/* ---- live activity: what happened at our tables since the page was opened ---- */
const Pulse = (() => {
  const SPAN = 3 * 60e3, KIND = { f: "fold", x: "check", c: "call", r: "raise", a: "all in" };
  let seen = new Map(), events = [], since = 0;
  function note(bots, now) {
    since ||= now;
    for (const b of bots) {
      const old = seen.get(b.bot), fresh = !old ? [] : old.hand === b.hand ? b.acts.slice(old.done) : b.acts;
      fresh.forEach(([seat, , kind], i) => events.push({ bot: b.bot, at: now - (fresh.length - 1 - i) * 250, kind: KIND[kind] ?? "", ours: seat === b.hero }));
      if (old && b.result && !(old.over && old.hand === b.hand)) events.push({ bot: b.bot, at: now, kind: "end", net: b.result.net ?? 0 });
      seen.set(b.bot, { hand: b.hand, done: b.acts.length, over: !!b.result });
    }
    events = events.filter(e => now - e.at < SPAN);
  }
  function picture(bots, now) {
    const rows = bots.filter(b => !resting(b)), x = at => (100 * (1 - (now - at) / SPAN)).toFixed(2);
    if (!rows.length) return `<p class="dim">No bot is on.</p>`;
    const dot = e => `<i class="${e.kind === "end" ? `end ${colour(e.net)}` : e.kind.replace(" ", "")}${e.ours ? " ours" : ""}" style="left:${x(e.at)}%" data-tip="${e.kind === "end" ? `Hand over: ${gain(e.net)}` : `${e.ours ? "Our" : "A"} ${e.kind}`}"></i>`;
    return `<div class="pulse">${rows.map(b => { const mine = events.filter(e => e.bot === b.bot && now - e.at < SPAN); return `<div data-k="${esc(b.bot)}"><b class="cut">${esc(b.bot)}</b><span role="img" aria-label="${mine.filter(e => e.kind !== "end").length} actions, ${mine.filter(e => e.kind === "end").length} hands ended in the last three minutes">${mine.map(dot).join("")}</span></div>`; }).join("")}
      <div class="axis"><b></b><span><small>3 min ago</small><small>now</small></span></div></div>`;
  }
  return { note, picture, begun: () => since };
})();
