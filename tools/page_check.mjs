// Does page.js let a stranger's text become HTML? node tools/page_check.mjs
// Runs the page's script with a stand-in document, gives it a state in which every string is an
// attack, draws every page and looks at the HTML that comes out. Needs nothing but node.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const EVIL = `"'><img src=x onerror=alert(1)>`;
const made = [];
// Stands for any element: takes every call, and gives itself back.
function fake() {
  const own = { dataset: {}, classList: { contains: () => false }, childNodes: [], children: [], attributes: [], clientWidth: 1200, clientHeight: 500, value: "", hidden: false, style: {} };
  const node = new Proxy(function () {}, {
    get: (_, key) => key in own ? own[key] : key === "firstChild" || key === "then" ? null : key === Symbol.toPrimitive ? () => "" : node,
    set: (_, key, value) => { if (key === "innerHTML") made.push(value); own[key] = value; return true; },
    apply: () => node,
  });
  return node;
}
const nodes = new Map();
const PAGES = ["home", "table", "players", "hands", "updates"];
const document = {
  hidden: true, title: "", addEventListener() {}, createElement: fake, querySelector: fake,
  getElementById: id => nodes.get(id) ?? nodes.set(id, fake()).get(id),
  querySelectorAll: what => what === "article" ? PAGES.map(id => ({ id })) : [],
};
const page = vm.createContext({
  document, Intl, Date, location: { hash: "" }, localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} },
  addEventListener() {}, setInterval() {}, setTimeout() {}, clearTimeout() {}, scrollTo() {},
  requestAnimationFrame: () => 1, performance, URLSearchParams,
});
vm.runInContext(readFileSync(new URL("../src/web/page/page.js", import.meta.url), "utf8"), page);

const now = Date.now(), read = { hands: 50, plays: 20, raises: 9, faced: 30, folds: 9 };
const bot = (name, more) => ({
  bot: name + EVIL, at: now, state: "playing", trouble: "", hand: EVIL, bb: 20, button: 1, hero: 0, street: 1, pot: 90, board: "Td2s6d", hole: "AhKs", turn: 0,
  seats: [{ seat: 0, name, stack: 900, bet: 20, in: true, rank: 3 }, { seat: 1, name: EVIL, stack: 800, bet: 40, in: true, rank: 9, read }],
  acts: [[1, 0, "r", 60], [1, 1, "r", 40]], result: null, score: 7000, bank: 100, here_hands: 5, here_net: 50, read, hands: 40, net: 70,
  think: { move: EVIL, win: .6, samples: 100, options: [[EVIL, 5, 1], ["fold", 0, 0]] },
  recent: [1, 2, 3].map(i => ({ id: EVIL + i, at: now - i, net: 50 - 40 * i, hole: "8hJh", board: "Td2s6d", pot: 90, end: EVIL })), ...more,
});
const rank = (n, name) => ({ rank: n, name, score: 9000 - n, hands: 100, rebuys: 1, won: 50 });
const version = { live: EVIL, ready: `bbbb ${EVIL}`, failed: true, phase: "idle", since: now, to: EVIL, from: EVIL, before: 5, reached: 3, running_since: now, updated: now, installed: 1, undone: 1, refused: 1, auto: false, kept: [EVIL, `cccc ${EVIL}`], log: [{ at: now, kind: "undone", text: EVIL }, { at: now, kind: "installed", text: EVIL }, { at: now, kind: EVIL, text: EVIL }] };
page.evil = {
  now, owner: true, until: 0, ended: false, version, rivals: [{ name: EVIL, read, rank: 2 }],
  bots: [bot("a"), bot("b", { result: { net: 50, winners: [0], shown: { 0: "AhKs", 1: EVIL } } }), bot("c", { state: "offline", trouble: `Resting: ${EVIL}`, seats: [] }), bot("d", { state: "waiting", trouble: EVIL, seats: [] })],
  season: { n: 20, starts: now - 9e8, ends: now + 9e8, at: now, players: 90, next: rank(2, EVIL), top: [rank(1, EVIL), rank(3, `a${EVIL}`)] },
  race: { names: [`a${EVIL}`], points: [5, 4, 3, 2].map(h => [now - h * 36e5, 9000, 5000, 10, 0]) },
};
vm.runInContext(`
  state = evil;
  for (const phase of ["idle", "asked", "waiting", "trial", "back"]) { state.version.phase = phase; drawUpdates(); }
  for (const b of state.bots) { watched = b.bot; for (const name of PAGES) DRAW[name](); }
`, page);

const bad = made.filter(html => /<img/i.test(html));
for (const html of bad) console.log(`page.js makes an element of a stranger's text: ...${html.slice(Math.max(0, html.search(/<img/i) - 90), html.search(/<img/i) + 30)}`);
const seen = made.filter(html => html.includes("&lt;img")).length;
console.log(`${made.length} pieces of HTML, ${seen} with the attack in them, ${bad.length} let it through`);
process.exit(bad.length || seen < 20 ? 1 : 0);
