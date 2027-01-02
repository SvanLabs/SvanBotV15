// Does page.js let a stranger's text become HTML? node tools/page_check.mjs
// Runs the page's script with a stand-in document, gives it a state in which every string is an
// attack, draws every page and looks at the HTML that comes out. Needs nothing but node.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const EVIL = `"'><img src=x onerror=alert(1)>`;
const made = [];
// Stands for any element: takes every call, and gives itself back.
function fake() {
  const own = { dataset: {}, classList: { contains: () => false, toggle() {} }, childNodes: [], children: [], attributes: [], clientWidth: 1200, clientHeight: 500, value: "", hidden: false, style: { setProperty() {} } };
  const node = new Proxy(function () {}, {
    get: (_, key) => key in own ? own[key] : key === "firstChild" || key === "then" ? null : key === Symbol.toPrimitive ? () => "" : node,
    set: (_, key, value) => { if (key === "innerHTML") made.push(value); own[key] = value; return true; },
    apply: () => node,
  });
  return node;
}
const nodes = new Map();
const PAGES = ["home", "table", "players", "hands", "stats", "health", "lab", "fixes", "command", "help", "about", "setup", "updates"];
const document = {
  hidden: true, title: "", addEventListener() {}, createElement: fake, querySelector: fake,
  getElementById: id => nodes.get(id) ?? nodes.set(id, fake()).get(id),
  querySelectorAll: what => what === "article" ? PAGES.map(id => ({ id })) : [],
};
const page = vm.createContext({
  document, Intl, Date, location: { hash: "" }, localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }), structuredClone, ResizeObserver: class { observe() {} },
  addEventListener() {}, setInterval() {}, setTimeout() {}, clearTimeout() {}, scrollTo() {},
  requestAnimationFrame: () => 1, performance, URLSearchParams,
  // The scene draws light, no words; what it says of the table comes back as an attack too.
  Core: { start() {}, tell() {}, set() {}, facts: () => ({ pairs: 1326, open: 1000, weighed: true, focus: EVIL, tables: 1, drawn: "WebGL2" }) },
  look_: { now: { theme: "night", scene: "auto", motion: "auto", table: "space", sound: "off" }, set() {}, reset() {}, volume: () => .5 },
  Space: { begin: () => true, show() {} }, Sound: { hear() {}, sample() {} },
});
for (const file of ["views.js", "page.js", "page-table.js", "page-players.js", "page-hands.js", "page-ops.js", "page-updates.js", "page-boot.js", "palette.js"]) vm.runInContext(readFileSync(new URL(`../src/web/page/${file}`, import.meta.url), "utf8"), page);

const now = Date.now(), read = { hands: 50, plays: 20, raises: 9, faced: 30, folds: 9 };
const bot = (name, more) => ({
  bot: name + EVIL, at: now, state: "playing", trouble: "", hand: EVIL, bb: 20, button: 1, hero: 0, street: 1, pot: 90, board: "Td2s6d", hole: "AhKs", turn: 0,
  seats: [{ seat: 0, name, stack: 900, bet: 20, in: true, rank: 3 }, { seat: 1, name: EVIL, stack: 800, bet: 40, in: true, rank: 9, read }],
  acts: [[1, 0, "r", 60], [1, 1, "r", 40]], result: null, score: 7000, bank: 100, here_hands: 5, here_net: 50, read, hands: 40, net: 70,
  think: { move: EVIL, win: .6, samples: 100, options: [[EVIL, 5, 1], ["fold", 0, 0]], others: [[1, EVIL, EVIL], [EVIL, 5, EVIL]] },
  recent: [1, 2, 3].map(i => ({ id: EVIL + i, at: now - i, net: 50 - 40 * i, hole: "8hJh", board: "Td2s6d", pot: 90, end: EVIL })), ...more,
});
const rank = (n, name) => ({ rank: n, name, score: 9000 - n, hands: 100, rebuys: 1, won: 50 });
const version = { live: EVIL, ready: `bbbb ${EVIL}`, failed: true, phase: "idle", since: now, to: EVIL, from: EVIL, before: 5, reached: 3, running_since: now, updated: now, installed: 1, undone: 1, refused: 1, auto: false, kept: [EVIL, `cccc ${EVIL}`], log: [{ at: now, kind: "undone", text: EVIL }, { at: now, kind: "installed", text: EVIL }, { at: now, kind: EVIL, text: EVIL }] };
page.evil = {
  text: EVIL,
  now, owner: true, until: 0, ended: false, version, rivals: Array.from({ length: 8 }, (_, i) => ({ name: EVIL + i, read, rank: 2, could3: 20, did3: 5, pushes: 9, calls: 4, net: 40 - 10 * i, priced: 45, last: now })),
  bots: [bot("a"), bot("b", { result: { net: 50, winners: [0], shown: { 0: "AhKs", 1: EVIL } } }), bot("c", { state: "offline", trouble: `Resting: ${EVIL}`, seats: [] }), bot("d", { state: "waiting", trouble: EVIL, seats: [] })],
  season: { n: 20, starts: now - 9e8, ends: now + 9e8, at: now, players: 90, next: rank(2, EVIL), top: [rank(1, EVIL), rank(3, `a${EVIL}`)] },
  race: { names: [`a${EVIL}`], points: [5, 4, 3, 2].map(h => [now - h * 36e5, 9000, 5000, 10, 0]) },
};
const habits = { hands: 90, plays: 40, raises: 9, limps: 5, opens: 5, open_tenths: 125, could3: 30, did3: 20, faced3: 3, gave3: 1, could_c: 5, did_c: 3, faced_c: 4, gave_c: 2, showdowns: 9, showwins: 4, net: -500, priced: 80, first: now - 9e7, last: now,
  spots: Array(6).fill({ hands: 15, plays: 6, raises: 2 }), streets: Array(3).fill({ seen: 9, free: 9, bets: 3, faced: 9, folds: 3, calls: 3, raises: 3 }), sizes: [1, 2, 3, 4],
  spans: [3, 2, 1].map(i => ({ at: now - i * 108e5, hands: 30, plays: 9, raises: 3, net: 50 - i })), shown: [{ at: now, hole: "8hJh", board: "Td2s6d", net: 9 }, { at: 0, hole: EVIL, board: EVIL, net: 0 }] };
page.dossier1 = { name: EVIL, ours: false, rank: rank(2, EVIL), profile: habits, field: { ...habits, did3: 3, could3: 90 } };
vm.runInContext(`
  state = evil;
  for (const phase of ["idle", "asked", "waiting", "trial", "back"]) { state.version.phase = phase; drawUpdates(); }
  for (const answer of [dossier1, { ...dossier1, profile: null }, null]) { open = { name: evil.rivals[0].name, data: answer, failed: evil.rivals[0].name }; drawWho(); }
  for (const b of state.bots) { watched = b.bot; for (const name of PAGES) DRAW[name](); }
  past = { more: true, hands: [{ bot: "a" + evil.text, log: evil.text, id: evil.text, at: 5, net: 50, hole: "AhKs", board: "Td2s6d", pot: 90, end: evil.text, place: evil.text, v: evil.text }] };
  drawPast();
  counted = Date.now(); stats = { days: [[evil.text, [5, evil.text, evil.text, evil.text], [5, evil.text, evil.text, evil.text]]], unknown: 1, bad: 1, undated: 1, rows: [["all", "all", 9, 5, 5, 9, 9, 5, 5, 9], ["version", evil.text, 9, 5, 5, 9, 9, 5, 5, 9], ["day", evil.text, 9, 5, 5, 9, 9, 5, 5, 9], ["foe", evil.text, 900, 5, 5, 9, 9, 5, 5, 9], ...GROUPS.map(g => [g[0], evil.text, 400, 5, 5, 9, 9, 5, 5, 9])] };
  drawStats(); lucky = false; drawStats();
  examined = Date.now(); health = { at: 1, streets: [[evil.text, 5, 5, 5, 5]], bots: [[evil.text, 5, 5, 5, 5, 5, 5]], why: [[evil.text, 5]], events: [[5, evil.text, evil.text, evil.text, evil.text]], fit: { at: 5, hands: 5, habits: [[evil.text, 5, 5, 5, 5, 5]] }, logs: 5, doubles: 5, saved: { at: 1, lines: 5, missing: 5, late: true, room: 5 }, started: 5, used: 5, free: 5, total: 5 };
  trend = [1, 2, 3, 4].map(i => ({ at: i * 6e5, turns: 5, safe: 5, usual: 5, slow: 5, slowest: 5, hands: 5, used: 5, free: 5, logs: i, busy: 5, bots: 5 }));
  entries = { since: 5, doors: [{ at: 5, what: evil.text, by: evil.text }, { at: 5, what: "in", by: evil.text }], incidents: [{ kind: evil.text, what: evil.text, from: 5, until: 0 }, { kind: "slow", what: evil.text, from: 5, until: 9, seen: true }] };
  lab = { at: 5, nets: [[evil.text, evil.text, evil.text, evil.text, evil.text, evil.text, evil.text]], experiments: [{ date: evil.text, name: evil.text, idea: evil.text, test: evil.text, result: evil.text, verdict: evil.text, note: evil.text, status: "passed", links: { manifest: "docs/experiments/manifests/x.json", report: evil.text, bad: "javascript:alert(1)" } }], gates: [{ name: evil.text, state: evil.text, why: evil.text }] }; asked_lab = Date.now();
  fixesData = { at: 5, prompts: [{ id: evil.text, kind: evil.text, title: evil.text, problem: evil.text, evidence: evil.text, files: [evil.text], prompt: evil.text, links: ["docs/experiments/evidence/x.txt", "javascript:alert(1)", evil.text], timestamp: 5 }] }; asked_fixes = Date.now(); drawFixes();
  experimentsData = [{ date: evil.text, id: evil.text, name: evil.text, idea: evil.text, status: "passed", verdict: "kept", delta: 9.45, ci: [-17.36, 36.26], result: evil.text, links: { manifest: "docs/experiments/manifests/x.json", evidence: "docs/experiments/evidence/x.txt", bad: "javascript:alert(1)" } }, { date: "2027-01-01", id: evil.text + "q", name: evil.text + "q", idea: evil.text, status: "queued", delta: null, ci: null, links: { manifest: evil.text } }]; asked_exp = Date.now();
  drawLab(); drawHealth(); drawLight(); drawDays(); drawChoices(); el("seekfor").value = evil.rivals[0].name.slice(0, 3); find_(); el("seekfor").value = "biggest losses against " + evil.text; find_(); lately = [evil.text]; el("seekfor").value = ""; find_();
  Pulse.note(state.bots, 5); Pulse.note(state.bots.map(b => ({ ...b, hand: b.hand + 1 })), 9); el("pulse").innerHTML = Pulse.picture(state.bots, 10); mapWay = "space"; tellRoom({ name: evil.text, x: 1, z: 1, net: 5, read: { raises: 5, hands: 9 } });
  for (const two of [-1, 0]) { matrix = { minds: state.bots[0].think.others, names: [evil.text, evil.text], title: evil.text, one: 1, two, show: "" }; drawMatrix(); }
  const line = { deal: { btn: 1, seats: [[0, "a" + evil.text, 980, 20], [1, evil.text, 990, 10]] }, bb: 20, b: "Td2s6d", a: [[1, "c", 10], [0, "x", 0], [1, "r", 40], [0, "f", 0]], cuts: [2], sd: { 1: evil.text }, won: [1], t: 5, id: evil.text, v: evil.text, h: "AhKs" };
  once = { hand: line, bot: "a" + evil.text, net: 5, at: 0, thinks: [{ hole: "AhKs", think: state.bots[0].think }, { hole: "AhKs", think: state.bots[0].think }] };
  for (once.at = 0; once.at <= 5; once.at++) drawOnce();
  fillSetup({ specs: { cores: 4, ram_mib: 8192 }, gentle: { profile: "gentle", workers: 2, buy_in: 5000, atlas: true, nice: 10, cpu_quota: 50, mem_max_mib: 2048 }, dedicated: { profile: "dedicated", workers: 3, buy_in: 5000, atlas: true, nice: 0, cpu_quota: 90, mem_max_mib: 6144 }, saved: null, bots: [evil.text], data_dir: evil.text, keys_path: evil.text, paths_file: evil.text, preserved_note: evil.text, endpoints: [evil.text], telemetry: evil.text, data_files: [{ name: evil.text, bytes: 42 }] });
`, page);

const bad = made.filter(html => /<img/i.test(html));
for (const html of bad) console.log(`page.js makes an element of a stranger's text: ...${html.slice(Math.max(0, html.search(/<img/i) - 90), html.search(/<img/i) + 30)}`);
const seen = made.filter(html => html.includes("&lt;img")).length;
console.log(`${made.length} pieces of HTML, ${seen} with the attack in them, ${bad.length} let it through`);
process.exit(bad.length || seen < 20 ? 1 : 0);
