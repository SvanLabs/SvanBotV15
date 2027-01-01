"use strict";
// Search and commands, with / or Ctrl K: pages, bots, players, hands, versions, experiments, settings, and questions in plain words.
// A question is matched by the rules below and becomes the filters of a page that exists. Nothing here guesses or makes up an
// answer, there is no language model behind it, and the filters it used are always shown.

/* ---- questions ---- */
const ASK_PLACE = [["button", "BTN"], ["cutoff", "CO"], ["hijack", "HJ"], ["first to act", "UTG"], ["under the gun", "UTG"], ["small blind", "SB"], ["big blind", "BB"]];
const ASK_STATS = [[/posit|place|seat/, "place"], [/street|how far/, "until"], [/stack|deep|short/, "stack"], [/hour|time of day/, "hour"], [/\bday|daily/, "day"], [/opponent|against whom|player/, "foe"], [/bot\b/, "bot"], [/before the flop|preflop/, "first"], [/starting hand|hole cards|our cards/, "hand"], [/bet size|size/, "size"], [/kind of player|style|type/, "style"]];
// What a text asks for: { where, words, go }, or null. `words` says in full what will be shown.
function asked_for(text) {
  const t = text.toLowerCase(), has = r => r.test(t);
  if (t.split(/\s+/).length < 2) return null;
  const bot = state.bots.find(b => t.includes(b.bot.toLowerCase()));
  if (has(/\b(hands?|pots?)\b/) && !has(/\b(by|per)\b/) || has(/\b(biggest|worst|best) (loss|win|pot|hand)/)) {
    const what = {}, said = [];
    const add = (name, value, words) => { what[name] = value; said.push(words); };
    if (bot) add("bot", bot.bot, `bot ${bot.bot}`);
    const place = ASK_PLACE.find(([word]) => t.includes(word)); if (place) add("place", place[1], `place ${PLACE_NAME[place[1]]}`);
    const lost = has(/\blos[tse]|loss|worst/), won = !lost && has(/\bw[io]n\b|best/); if (lost || won) add("went", lost ? "lost" : "won", lost ? "lost" : "won");
    const least = t.match(/(?:at least|over|more than|above)\s+(\d[\d.,]*)(k?)/);
    if (least) {
      const val = parseFloat(least[1].replaceAll(",", "")) * (least[2] ? 1000 : 1);
      if (Number.isFinite(val)) add("least", Math.round(val), `at least ${num(val)} chips`);
    }
    const held = text.match(/\bwith\s+([2-9TJQKA]{2}[so]?)\b/i); if (held) add("cards", held[1].slice(0, 2).toUpperCase() + held[1].slice(2).toLowerCase(), `our cards ${held[1].slice(0, 2).toUpperCase()}${held[1].slice(2).toLowerCase()}`);
    const foe = text.match(/\bagainst\s+([\w.-]+)/i); if (foe) add("player", foe[1], `player ${foe[1]}`);
    if (has(/showdown/)) add("end", "show", "ended at showdown"); else if (has(/\bfold/)) add("end", "fold", "we folded");
    const day = has(/yesterday/) ? 1 : has(/today/) ? 0 : -1; if (day >= 0) { const d = new Date(clock() - day * DAY).toISOString().slice(0, 10); add("day", d, `day ${d} (UTC)`); }
    if (has(/biggest|worst|best|largest/)) add("order", "most", "biggest first");
    return said.length ? { where: "Hands", words: said.join(", "), go: () => lookFor(what) } : null;
  }
  if (has(/version/)) return { where: "Lab", words: "every version with its hands and results", go: () => goTo("lab", "labversions") };
  if (has(/calibrat|foresee|predict/)) return { where: "Health", words: "what the nets expected of others against what they did", go: () => goTo("health", "fits") };
  if (has(/slow|long|thinking time/) && has(/decision|think|answer/)) return { where: "Health", words: "thinking time by street over the last day", go: () => goTo("health", "times") };
  if (has(/weak|leak|spot|promis|river|turn|flop/) && !has(/\bby\b/)) return { where: "Lab", words: "what each kind of decision was said to bring and brought", go: () => { el("spotkind").value = has(/weak|leak/) ? "leak" : ""; goTo("lab", "spots"); } };
  const by = has(/result|perform|chips|win|won|by|per/) && ASK_STATS.find(([rule]) => has(rule));
  if (by) return { where: "Stats", words: `results ${GROUPS.find(g => g[0] === by[1])?.[1].toLowerCase() ?? ""}${bot ? `, bot ${bot.bot}` : ""}`, go: () => { statsOf = bot ? bot.bot.toLowerCase() : ""; goTo("stats", `by-${by[1]}`); } };
  return null;
}
// Opens a page and brings one part of it into view.
function goTo(name, part) {
  location.hash = `#${name}`;
  setTimeout(() => el(part)?.closest(".box")?.scrollIntoView({ block: "center", behavior: moving() ? "smooth" : "auto" }), 350);
}

/* ---- commands ---- */
const COMMANDS = () => [
  ["Command centre", "all tables around the core", "full screen everything tables", () => { location.hash = "#command"; }],
  ["Night colours", "look", "theme dark", () => look_.set("theme", "night")], ["Olive colours", "look", "theme olive brass classic green", () => look_.set("theme", "olive")], ["Day colours", "look", "theme light bright", () => look_.set("theme", "day")], ["High contrast", "look", "theme accessibility", () => look_.set("theme", "contrast")], ["Cycle colours (key t)", "look", "theme next switch olive night day contrast", () => cycleTheme()], ["Settings & setup", "appearance, tuning, keys and uninstall", "settings setup install tune specs uninstall transparency", () => { location.hash = "#setup"; }],
  ["Calm: no movement, a still scene", "look", "pause quiet motion off distraction", () => { look_.set("motion", "off"); look_.set("scene", "light"); Core.set(sceneNow()); drawHold(); }],
  ["Movement and scene as usual", "look", "motion on play", () => { look_.set("motion", "auto"); look_.set("scene", "auto"); Core.set(sceneNow()); drawHold(); }],
  ["Look and motion", "settings", "theme quality sound table", () => { drawLooks(); drawRate(); el("looks").showModal(); }], ["Choose what Home shows", "settings", "panels workspace arrange", () => { location.hash = "#home"; setTimeout(() => el("arrange").click(), 200); }],
  ...state.owner ? [[state.paused ? "Let the bots play" : "Pause the bots", "to the button on Home", "stop halt resume", () => goTo("home", "playing")], ["Results by place", "Stats", "position button blind", () => goTo("stats", "by-place")], ["Incidents", "Health", "trouble errors", () => goTo("health", "incidents")]] : [],
];

/* ---- the box ---- */
const PAGE_WORDS = { home: "season bots leaderboard days", table: "live cards thinking", players: "opponents rivals", hands: "replay history search", stats: "results place street version luck opponents", health: "errors backup memory trouble time", updates: "version install rollback", lab: "nets experiments gates versions leaks", fixes: "fix prompts copy repair health incidents leaks", setup: "settings install tune specs cpu ram uninstall keys", help: "keys words questions", about: "what is this source", command: "command centre full screen tables" };
let sought = 0, lately = [], seekTimer = 0, seekAbort = null;
try { lately = JSON.parse(localStorage.getItem("lately") ?? "[]").filter(x => typeof x === "string").slice(0, 5); } catch { /* private window */ }
function seek() {
  if (!state) return;
  el("seekfor").value = "";
  if (state.owner && !lab) askLab();
  find_();
  el("seek").showModal();
}
async function find_() {
  const raw = el("seekfor").value.trim(), text = raw.toLowerCase(), mine = ++sought, has = s => s.toLowerCase().includes(text);
  const line = (html, what) => `<li>${html}<small class="dim">${what}</small></li>`;
  const pages = PAGES.filter(p => has(p) || text.length > 2 && has(PAGE_WORDS[p] ?? "")).map(p => line(`<a href="#${p}" data-found>${upper(p === "command" ? "command centre" : p)}</a>`, "page"));
  const question = text && state.owner ? asked_for(raw) : null;
  const top = question ? [line(`<button data-found data-ask>${esc(question.where)}: ${esc(question.words)}</button>`, "your question, as these filters")] : [];
  const does = COMMANDS().map((c, i) => [c, i]).filter(([c]) => text.length > 1 && has(`${c[0]} ${c[2]}`)).slice(0, 5).map(([c, i]) => line(`<button data-found data-do="${i}">${esc(c[0])}</button>`, esc(c[1])));
  const bots = text ? state.bots.filter(b => has(b.bot)).map(b => line(`<button data-found data-watch="${esc(b.bot)}">${esc(b.bot)}</button>`, "bot")) : [];
  const names = new Map();
  if (text) for (const x of [...state.bots.flatMap(b => b.seats), ...state.rivals, ...(state.season?.top ?? [])]) if (has(x.name)) names.set(x.name.toLowerCase(), x.name);
  const people = [...names.values()].slice(0, 12).map(name => line(who(name), "player"));
  // The lab and the versions are the owner's; a guest never has them here.
  const tried = text.length > 2 && lab ? lab.experiments.filter(x => has(`${x.name} ${x.idea}`)).slice(0, 5).map(x => line(`<button data-found data-lab="${esc(x.name)}">${esc(x.name)}</button>`, `experiment, ${esc(x.verdict)}`)) : [];
  const kept = text.length > 2 && state.owner ? state.version.log.filter(e => e.kind === "installed" && has(e.text)).slice(0, 4).map(e => line(`<a href="#updates" data-found>${esc(e.text.replace("Installed ", ""))}</a>`, "version")) : [];
  const old = text ? [] : lately.map(x => line(`<button data-found data-again="${esc(x)}">${esc(x)}</button>`, "searched lately"));
  const show = hands => { if (mine === sought) draw(el("found"), [...top, ...old, ...does, ...bots, ...people, ...hands, ...tried, ...kept, ...pages].join("") || `<li>Nothing found.</li>`); };
  show([]);
  clearTimeout(seekTimer);
  seekAbort?.abort();
  // A hand's number: letters a to f, digits and dashes.
  if (!state.owner || !/^[0-9a-f-]{6,64}$/.test(text)) return;
  seekTimer = setTimeout(async () => {
    const ctrl = seekAbort = new AbortController();
    try {
      const reply = await fetch(`/api/hands?${new URLSearchParams({ id: text })}`, { cache: "no-store", signal: ctrl.signal });
      if (reply.ok) show((await reply.json()).hands.slice(0, 8).map(h => line(`<a data-found href="#hands/${encodeURIComponent(h.log)}/${encodeURIComponent(h.id)}">${esc(proper(h.bot))}, ${WHEN.format(h.at)}</a>`, "hand")));
    } catch { /* aborted or the rest was found without it */ }
  }, 200);
}
el("seekopen").addEventListener("click", seek);
el("seekfor").addEventListener("input", find_);
el("seek").addEventListener("keydown", event => {
  const all = [...el("found").querySelectorAll("a, button")], at = all.indexOf(document.activeElement);
  if (event.key === "Enter" && event.target === el("seekfor")) { event.preventDefault(); all[0]?.click(); }
  const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!by || !all.length) return;
  event.preventDefault();
  if (at + by < 0) el("seekfor").focus(); else all[Math.min(all.length - 1, at + by)].focus();
});
el("seek").addEventListener("click", event => {
  const at = event.target.closest("[data-found], [data-who]"), text = el("seekfor").value.trim();
  if (at?.dataset.again) { el("seekfor").value = at.dataset.again; find_(); el("seekfor").focus(); return; }
  if (event.target === el("seek") || at) el("seek").close();
  if (!at) return;
  if (text.length > 2) { lately = [text, ...lately.filter(x => x !== text)].slice(0, 5); try { localStorage.setItem("lately", JSON.stringify(lately)); } catch { /* not remembered */ } }
  if (at.dataset.watch) { watched = at.dataset.watch; location.hash = "#table"; redraw(); }
  if (at.dataset.do) COMMANDS()[at.dataset.do][3]();
  if ("ask" in at.dataset) asked_for(text)?.go();
  if (at.dataset.lab) { el("labkind").value = ""; el("labfind").value = at.dataset.lab; goTo("lab", "tried"); redraw(); }
});
addEventListener("keydown", event => {
  const plain = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target.closest?.("input, select, textarea"), k = event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey);
  if ((plain || k) && state && !document.querySelector("dialog[open]")) { event.preventDefault(); seek(); }
});
