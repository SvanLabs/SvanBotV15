// Stats, Health, Lab, Experiments, and Fixes views. Loaded after page-hands.js.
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
    + box("trend-cpu", "Processor, all cores are 100%", [{ name: "Everything", colour: TWO, values: of("busy") }, { name: "The bots", colour: ONE, values: of("bots") }], v => `${num(v)}%`));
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
  return /^(https?:\/\/|\/(?![/\\])|docs\/|target\/)/.test(s) && !/[<>"'\s]/.test(s) ? s : null;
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
  const pulse = el("labpulse");
  if (pulse) pulse.hidden = !known;
  if (!known) { draw(el("labsub"), ""); draw(el("tried"), ""); draw(el("labnote"), state.owner ? "Nothing here yet: the daily job on the server fills this page." : "This is for the owner. “Show our cards” opens it with the key."); return; }
  const want = el("labkind").value, text = el("labfind").value.trim().toLowerCase(), sort = x => x === "solved" ? "kept" : x in VERDICT ? x : "other";
  const rowSort = x => x.status ? ({ passed: "kept", failed: "dropped" }[x.status] ?? "other") : sort(x.verdict);
  const allExp = Array.isArray(lab.experiments) ? lab.experiments : [];
  const keptCount = allExp.filter(x => rowSort(x) === "kept").length;
  const dropCount = allExp.filter(x => rowSort(x) === "dropped").length;
  const winPct = allExp.length ? Math.round((keptCount / allExp.length) * 100) : 0;
  const gatePass = (lab.gates ?? []).filter(g => g.state === "pass").length;
  if (pulse) {
    draw(pulse, `<div class="pulse-stat"><span>Experiments</span><b>${num(allExp.length)}</b></div>`
      + `<div class="pulse-stat good"><span>Kept / Passed</span><b>${num(keptCount)}</b></div>`
      + `<div class="pulse-stat bad"><span>Dropped</span><b>${num(dropCount)}</b></div>`
      + `<div class="pulse-stat"><span>Hit rate</span><b>${winPct}%</b><span class="pulse-meter"><i style="width:${winPct}%"></i></span></div>`
      + `<div class="pulse-stat"><span>Gates passing</span><b>${gatePass}/${(lab.gates ?? []).length}</b></div>`);
  }
  const rows = allExp.filter(x => (!want || rowSort(x) === want) && (!text || Object.values(x).join(" ").toLowerCase().includes(text)));
  draw(el("labsub"), `${count(rows.length, "experiment")}, as of ${date(lab.at)}`);
  draw(el("labnote"), "Failed ones stay here with the reason, so nobody tries them twice.");
  draw(el("tried"), rows.map(x => {
    const tag = String(x.status ?? x.verdict ?? "other");
    const tone = STATUS[x.status] ?? VERDICT[x.verdict] ?? "wait";
    return `<li class="lab-card ${tone}"><div><h3><span class="pill ${tone}">${esc(tag)}</span>${esc(x.name)}</h3><p>${esc(x.idea)}.</p><p><b>${esc(x.result)}</b></p><p class="dim">${esc(x.test)}. ${x.note ? `${esc(x.note)}.` : ""}</p>${linkHtml(x)}</div><span class="dim lab-date">${esc(x.date)}</span></li>`;
  }).join("") || `<li>Nothing fits.</li>`);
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
  const ciMax = Math.max(1, ...rows.flatMap(r => Array.isArray(r.ci) ? [Math.abs(Number(r.ci[0]) || 0), Math.abs(Number(r.ci[1]) || 0)] : [0]));
  const ciBar = r => {
    if (!Array.isArray(r.ci) || r.ci.length < 2) return `<span class="dim">–</span>`;
    const lo = Number(r.ci[0]), hi = Number(r.ci[1]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return `<span class="dim">–</span>`;
    const pct = v => Math.max(0, Math.min(100, 50 + (v / ciMax) * 46)).toFixed(1);
    const tone = lo > 0 ? "up" : hi < 0 ? "down" : "";
    const left = pct(Math.min(lo, hi)), right = (100 - Number(pct(Math.max(lo, hi)))).toFixed(1);
    const mid = r.delta != null && Number.isFinite(Number(r.delta)) ? pct(Number(r.delta)) : pct((lo + hi) / 2);
    return `<span class="range ${tone}" style="--zero:50%;--from:${left}%;--to:${right}%;--at:${mid}%"><i></i><b></b></span><small class="ci-txt">${expNum(lo)} to ${expNum(hi)}</small>`;
  };
  table("experiments", [
    { name: "Date", left: true, get: r => r.date ?? "", show: r => esc(r.date ?? "") },
    { name: "Experiment", left: true, get: r => r.name ?? r.id ?? "", show: r => `${esc(r.name ?? r.id ?? "")}<small>${esc(r.idea ?? "")}</small>` },
    { name: "Status", get: r => r.status ?? r.verdict ?? "", show: r => `<span class="pill ${STATUS[r.status] ?? VERDICT[r.verdict] ?? "wait"}">${esc(r.status ?? r.verdict ?? "unknown")}</span>` },
    { name: "Delta", hint: "Chips per table, or the metric's primary delta; whole 95% interval must be above 0", get: r => r.delta ?? null, show: r => r.delta == null ? `<span class="dim">–</span>` : n(expNum(r.delta), colour(r.delta)) },
    { name: "95% CI", get: r => Array.isArray(r.ci) ? r.ci[0] : null, show: ciBar },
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
function fixPriority(item) {
  const txt = `${item?.title ?? ""} ${item?.problem ?? ""} ${item?.evidence ?? ""}`.toLowerCase();
  if (/crash|oom|missing|lost|broken|corrupt|leak|down|panic|slowest|timeout|fail/.test(txt)) return "high";
  if (/drift|gap|calibration|spread|safe|warn|stale/.test(txt)) return "med";
  return "low";
}
function drawFixes() {
  const pulse = el("fixpulse"), tools = el("fixtools");
  if (!state.owner) {
    if (pulse) pulse.hidden = true;
    if (tools) tools.hidden = true;
    draw(el("fixsub"), "");
    draw(el("fixnote"), "This is for the owner. “Show our cards” opens it with the key.");
    draw(el("fixlist"), "");
    return;
  }
  if (!fixesData) {
    if (pulse) pulse.hidden = true;
    if (tools) tools.hidden = true;
    draw(el("fixsub"), "");
    draw(el("fixnote"), "Looking for fixes...");
    draw(el("fixlist"), "");
    if (Date.now() - asked_fixes > 5 * SECOND) askFixes();
    return;
  }
  if (Date.now() - asked_fixes > MINUTE) askFixes();
  const all = (Array.isArray(fixesData.prompts) ? fixesData.prompts : []).map((x, idx) => ({ x, idx, prio: fixPriority(x) }));
  const high = all.filter(r => r.prio === "high").length;
  const med = all.filter(r => r.prio === "med").length;
  const low = all.filter(r => r.prio === "low").length;
  if (pulse) {
    pulse.hidden = false;
    draw(pulse, `<div class="pulse-stat"><span>Open prompts</span><b>${num(all.length)}</b></div>`
      + `<div class="pulse-stat ${high ? "bad" : "good"}"><span>High priority</span><b>${num(high)}</b></div>`
      + `<div class="pulse-stat wait"><span>Medium</span><b>${num(med)}</b></div>`
      + `<div class="pulse-stat"><span>Low</span><b>${num(low)}</b></div>`);
  }
  if (tools) tools.hidden = !all.length;
  const want = el("fixprio")?.value ?? "";
  const list = all.filter(r => !want || r.prio === want);
  draw(el("fixsub"), `${count(list.length, "prompt")}, as of ${fixesData.at ? date(fixesData.at) : "unknown"}`);
  draw(el("fixnote"), "Deterministic prompts built from health, incidents and the lab. Copy one into a coding agent: every prompt requires a paired fresh-table gate and a PR, and never allows editing gates or live weights.");
  const tone = p => p === "high" ? "bad" : p === "med" ? "wait" : "good";
  draw(el("fixlist"), list.map(({ x, idx, prio }) => `<li class="fix-card ${tone(prio)}"><h3><span class="pill ${tone(prio)}">${prio.toUpperCase()}</span>${esc(x.title)}</h3><p>${esc(x.problem)}</p><p class="dim">${esc(x.evidence)}</p><p class="fixfiles dim">${esc((x.files ?? []).join(", "))}</p>${linkHtml(x)}<details class="fix-preview"><summary>Preview prompt</summary><pre>${esc(x.prompt ?? "")}</pre></details><p><button type="button" data-fixcopy="${idx}" aria-label="Copy prompt: ${esc(x.title)}">Copy prompt</button></p></li>`).join("") || `<li class="dim">${all.length ? "Nothing matches this priority filter." : "All quiet — nothing to fix right now."}</li>`);
}
if (el("fixprio")) el("fixprio").addEventListener("change", drawFixes);
if (el("fixcopyall")) el("fixcopyall").addEventListener("click", async () => {
  const list = Array.isArray(fixesData?.prompts) ? fixesData.prompts : [];
  if (!list.length) return;
  const joined = list.map((x, i) => `### ${i + 1}. ${x.title}\n\n${x.prompt ?? ""}`).join("\n\n---\n\n");
  const ok = await copyText(joined, `Copied ${list.length} prompts`, "Could not copy prompts.");
  if (ok) {
    const btn = el("fixcopyall"), prev = btn.textContent;
    btn.textContent = "Copied!";
    btn.classList.add("copied");
    setTimeout(() => { btn.textContent = prev; btn.classList.remove("copied"); }, 1400);
  }
});
el("fixlist").addEventListener("click", async event => {
  const button = event.target.closest("[data-fixcopy]");
  if (!button || !fixesData) return;
  const item = fixesData.prompts?.[Number(button.dataset.fixcopy)];
  if (item?.prompt) {
    const ok = await copyText(item.prompt, "Prompt copied", "Could not copy automatically — prompt opened and selected (press Ctrl+C).");
    if (ok) {
      const prev = button.textContent;
      button.textContent = "Copied!";
      button.classList.add("copied");
      setTimeout(() => { button.textContent = prev; button.classList.remove("copied"); }, 1400);
    } else {
      const card = button.closest("li");
      const details = card?.querySelector("details.fix-preview");
      const pre = details?.querySelector("pre");
      if (details) details.open = true;
      if (pre && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }
});

/* ---- one light for all of it ---- */
