// Opens every page of the website in a real browser: node tools/browser_check.mjs [PICTURES]
// As a guest and as the owner, in every theme, at four sizes, with full, empty, old and failing answers, all made up here. Fails on an
// error in the console, a page wider than the window, a control without a name, a control the keyboard can't reach or
// that shows no focus, text too pale to read (contrast under 4.5, large text 3), an empty page and a slow one. PICTURES: a folder for a picture
// of each. Needs a headless Chromium: CHROME, or one that Playwright has fetched. Without one it says so and is content.
import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src/web/page/", import.meta.url)), pictures = process.argv[2];
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const at = join(homedir(), ".cache/ms-playwright");
  for (const d of existsSync(at) ? readdirSync(at).sort().reverse() : []) for (const f of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux64/chrome", "chrome-linux/chrome"]) if (existsSync(join(at, d, f))) return join(at, d, f);
}
const program = chrome();
if (!program) { console.log("no browser here: skipped"); process.exit(0); }

// ---- made-up answers
const now = Date.UTC(2026, 11, 31, 12, 0), H = 36e5, names = ["Ada", "Ben", "Cleo", "Dan", "Eve", "Finn", "Gus", "Hana"];
const read = { hands: 80, plays: 30, raises: 12, faced: 40, folds: 18 };
const think = { move: "raise 60", win: .61, samples: 9000, options: [["fold", 0, 0], ["call", 40, 6], ["raise 60", 55, 7]], others: [[1, 34, "_".repeat(20) + "Z".repeat(20) + "A".repeat(17)], [2, 71, "u".repeat(57)]] };
const bot = (name, more) => ({ bot: name, at: now, state: "playing", trouble: "", hand: "h1", bb: 20, button: 1, hero: 0, street: 1, pot: 90, board: "Td2s6d", hole: "AhKs", turn: 0,
  seats: names.slice(0, 5).map((n, i) => ({ seat: i, name: i ? n : name, stack: 900 + 100 * i, bet: 20, in: true, rank: i + 2, read })), acts: [[1, 0, "r", 60], [2, 0, "c", 60], [1, 1, "x", 0]], result: null, score: 7000, bank: 100, here_hands: 5, here_net: 50,
  read, hands: 40, net: 70, think, recent: Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, at: now - i * 6e4, net: 90 - 40 * (i % 5), hole: "8hJh", board: "Td2s6d", pot: 190, end: ["won", "fold", "show"][i % 3] })), ...more });
const rank = (n, name) => ({ rank: n, name, score: 90000 / n | 0, hands: 900, rebuys: 1, won: 5000 - 900 * n });
const version = { live: "aaaa111 What runs now", ready: "bbbb222 Something better", failed: false, phase: "idle", since: now, to: "", from: "", before: 5, reached: 5, running_since: now - H, updated: now - H, installed: 9, undone: 1, refused: 0, bots: "aaaa111 What runs now", auto: true, kept: ["cccc333 The one before"], log: [{ at: now - H, text: "Installed 9d90849d821e feat(tools): verify ops panel equivalence and define Bloodify (TKT-0220) (#327)", good: true, kind: "installed" }] };
const full = {
  state: { now, owner: true, until: now + 9e8, ended: false, paused: false, version, bots: [bot("Svan"), bot("Goose", { state: "seated", hand: "", seats: [] }), bot("Duck", { state: "offline", trouble: "cannot connect", seats: [] })],
    season: { n: 20, starts: now - 40 * H, ends: now + 200 * H, at: now, players: 900, next: null, top: [rank(1, "Svan"), rank(2, "Ada"), rank(3, "Goose"), rank(4, "Duck")] }, race: { names: ["Svan", "Goose", "Duck"], points: Array.from({ length: 20 }, (_, i) => [now - (20 - i) * 2 * H, 900 * i, 5000 + 300 * i, 10 * i, 1, 5000 + 200 * i, 9 * i, 1, 5000 - 20 * i, 8 * i, 1]) },
    rivals: names.map((name, i) => ({ name, read, rank: i + 2, could3: 20, did3: 2, pushes: 3, calls: 4, net: 900 - 300 * i, priced: 60, last: now - i * H })), ops: { svan: { decisions: 90, p50: 200, p95: 900, p99: 1400, safe_turns: 0, last_at: now, version: "aaaa111" } } },
  hands: { more: true, hands: Array.from({ length: 30 }, (_, i) => ({ bot: "svan", log: "Svan", id: `h${i}`, at: now - i * 9e4, net: 300 - 90 * (i % 7), hole: "AhKs", board: "Td2s6d", pot: 400, bb: 20, end: "show", place: "BTN", players: 6, v: "aaaa111" })) },
  hand: { hand: { deal: { btn: 1, seats: [[0, "svan", 980, 20], [1, "Ada", 990, 10]] }, bb: 20, b: "Td2s6d", a: [[1, "c", 10], [0, "x", 0], [1, "r", 40], [0, "f", 0]], cuts: [2], sd: {}, won: [1], t: now, id: "h0", v: "aaaa111" }, thoughts: [{ hole: "AhKs", think }, { hole: "AhKs", think }] },
  stats: { at: now, unknown: 0, bad: 0, undated: 4, days: [["2026-12-27", [900, "Svan", "h0", "svan"], [-800, "Svan", "h1", "svan"]]], rows: [["all", "all"], ["bot", "svan"], ["bot", "goose"], ["place", "BTN"], ["place", "SB"], ["until", "Flop"], ["first", "Limped"], ["stack", "over 200"], ["players", "6"], ["day", "2026-12-27"], ["hour", "09"], ["foe", "ada"], ["foe", "ben"], ["version", "aaaa111"], ["version", "cccc333"], ["svan/place", "BTN"]].map(([a, b], i) => [a, b, 900 - 50 * i, 9000 - 1500 * i, 400 - 90 * i, 200, now, 8000, 380 - 80 * i, 160]) },
  health: { at: now, streets: ["Before the flop", "Flop", "Turn", "River"].map((s, i) => [s, 900, 400 - 90 * i, 1500, 2800]), bots: [["svan", 900, 1, 200, 2, 0, now], ["goose", 800, 0, 190, 0, 0, now]], why: [["no cards", 1]], events: [[now - H, "svan", "Svan", "h0", "no cards"], [now - H, "svan", "Svan", "", "hand not saved"]], doubles: 1, logs: 9e6, saved: { at: now - 5 * H, lines: 900, missing: 0, late: false, room: 7e11 }, started: now - H, used: 3e9, free: 2e10, total: 3e10,
    fit: { at: now, hands: 4000, habits: [["folds to a raise", 63.3, 62.2, 1.1, 1.5, 8703], ["bets the flop", 24.3, 20.2, 4.1, 1.8, 700]] } },
  trend: { points: Array.from({ length: 60 }, (_, i) => ({ at: now - (60 - i) * 6e5, turns: 90, safe: 0, usual: 200 + i, slow: 900 + 9 * i, slowest: 1500, hands: 60, used: 3500, free: 20000 - 9 * i, logs: 9 + i / 20 | 0, busy: 40, bots: 3 })) },
  doors: { since: 0, doors: [{ at: now - H, what: "wrong key", by: "Fox" }, { at: now, what: "in", by: "Fox on a phone" }], incidents: [{ kind: "bot Duck", what: "Duck is not connected", from: now - H, until: 0, seen: false }, { kind: "slow", what: "An answer took 21 seconds", from: now - 9 * H, until: now - 8 * H, seen: true }] },
  lab: { at: now, knowledge: { at: now, decisions: 900, rows: [["turn, more than the pot", 533, 500, 1203, 789, 153, 151, 80, "less than said"], ["limp", 90, 90, 20, 31, 50, 50, 4, ""]], recent: { days: 3, decisions: 0, rows: [] } }, nets: [["policy.net", "ab12", "Opponents", "2026-12-28", "Hands", "28", "1"]], experiments: [{ date: "2026-12-28", name: "Bigger", idea: "More is better", test: "A match", result: "-51 ± 86", verdict: "dropped", note: "No gain" }, { date: "2026-12-28", name: "Six", idea: "More opinions", test: "A match", result: "+626 ± 214", verdict: "kept", note: "" }], gates: [{ name: "5 Strategy", state: "not verified", why: "Games are missing" }, { name: "Data", state: "pass", why: "Checked each night" }] },
  experiments: [
    { id: "oppv2-combo-300s", name: "oppv2-combo-300s", date: "2027-01-01", idea: "Opponent Intelligence V2 + exploit controller + bluff dampener", status: "passed", verdict: "kept", delta: 1938.79, ci: [904.27, 2973.32], links: { evidence: "docs/experiments/evidence/tkt0294-combo-300s.json" } },
    { id: "dyn-size-confirm", name: "dyn-size-confirm", date: "2027-01-01", idea: "Dynamic bet sizing confirmation on 12k fresh tables", status: "failed", verdict: "dropped", delta: -7.3, ci: [-19.7, 5.2], links: { evidence: "docs/experiments/evidence/dyn-size.txt" } },
    { id: "fresh66k-c64-3k", name: "fresh66k-c64-3k", date: "2027-01-01", idea: "Fresh 68.5k-hand full-EM 6-net pack", status: "unproven", verdict: "unproven", delta: 9.43, ci: [-22.93, 41.79], links: { evidence: "docs/experiments/evidence/tkt0294-fresh66k-c64-3k.txt" } },
  ],
  fixes: { at: now, prompts: [{ id: "leak:turn more than the pot", kind: "leak", title: "Leak: turn, more than the pot", problem: "Spot 'turn, more than the pot' is marked 'less than said': what the bot said a decision would bring is above what actually came.", evidence: "533 decisions in 500 hands; said 1203 chips, came 789 ± 153; gap -414 ± 151 (95% intervals).", files: ["src/engine/search.blood", "src/engine/track.blood", "src/engine/game.blood", "docs/engineering/EV_SIZING_PROTOCOL.md"], prompt: "Problem: ...", timestamp: now }, { id: "do-not-retry:Bigger", kind: "experiment", title: "Do not retry: Bigger", problem: "Experiment 'Bigger' was dropped: do not retry it as-is.", evidence: "idea: More is better; result: -51 ± 86; verdict: dropped; note: No gain", files: ["src/engine/search.blood", "src/engine/track.blood", "src/engine/game.blood"], prompt: "Problem: ...", timestamp: now }] },
  player: { name: "Ada", ours: false, rank: rank(2, "Ada"), profile: null, field: null },
};
const none = { ...full, state: { ...full.state, bots: [], season: null, race: { names: [], points: [] }, rivals: [], ops: {}, version: { ...version, live: "", ready: "", kept: [], log: [] } }, hands: { more: false, hands: [] }, stats: { at: 0, unknown: 0, bad: 0, undated: 0, rows: [] }, health: null, trend: { points: [] }, doors: { since: 0, doors: [], incidents: [] }, lab: null, experiments: [] };
const old = { ...full, state: { ...full.state, now, bots: full.state.bots.map(b => ({ ...b, at: now - 9e5, state: "offline", seats: [] })) }, health: { ...full.health, at: now - 3 * H } };
const guest = { ...full, state: { ...full.state, owner: false, until: 0, rivals: [], ops: {}, bots: full.state.bots.map(b => ({ ...b, hole: "", think: null, read: null })) }, closed: true };
const kinds = { full, none, old, guest, broken: { ...full, fails: true } };

const types = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", png: "image/png", webp: "image/webp", woff2: "font/woff2" };
// One website for each kind of answer, so that they can be looked at side by side.
async function site(kind) {
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname, send = (status, type, body) => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
    if (path === "/api/stream") { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(": here\n\n"); return; }
    if (path.startsWith("/api/")) {
      const what = path.slice(5);
      if (what !== "state" && kind.closed) return send(403, "text/plain", "Only the owner can look through our hands.");
      if (what !== "state" && kind.fails) return send(500, "text/plain", "That went wrong.");
      return send(200, "application/json", JSON.stringify(kind[what] ?? null));
    }
    const file = path === "/" ? "index.html" : path.slice(1);
    if (!/^[\w.-]+$/.test(file) || !existsSync(root + file)) return send(404, "text/plain", "Not here.");
    send(200, types[file.split(".").pop()] ?? "text/plain", readFileSync(root + file));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${server.address().port}`;
}

// ---- the browser
const wait = ms => new Promise(done => setTimeout(done, ms)), home = mkdtempSync(join(tmpdir(), "svan-browser-"));
// Two kinds of browser run one at a time: plain draws as most do without a graphics card, deep has WebGL in software, which is slow, for the core alone.
const browsers = new Map();
async function stop(port) {
  const b = browsers.get(port);
  if (!b) return;
  browsers.delete(port);
  b.removeAllListeners("exit");
  b.kill();
  await wait(100);
}
async function cleanup() {
  for (const port of [...browsers.keys()]) await stop(port);
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
async function launch(name, ...flags) {
  const browser = spawn(program, ["--remote-debugging-port=0", "--no-sandbox", "--renderer-process-limit=2", ...flags, "--hide-scrollbars", "--no-first-run", `--user-data-dir=${join(home, name)}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  return new Promise((done, fail) => {
    let said = "";
    browser.stderr.on("data", d => {
      said += d;
      const m = said.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
      if (m) { browsers.set(m[1], browser); done(m[1]); }
    });
    browser.on("exit", () => fail(new Error("the browser did not start: " + said.slice(-300))));
  });
}
const faults = [];
async function tab(port) {
  const errors = [];
  const { webSocketDebuggerUrl: url } = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json(), ws = new WebSocket(url), calls = new Map(); let id = 0;
  await new Promise(done => ws.onopen = done);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { calls.get(m.id)?.(m.result ?? m.error); calls.delete(m.id); } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.split("\n")[0] ?? m.params.exceptionDetails.text); else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map(a => a.value ?? a.description ?? "").join(" ")); };
  const cdp = (method, params = {}) => new Promise(done => { calls.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
  const js = async expression => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "script error"); return r.result.value; };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  return { cdp, js, errors };
}
// Runs in the page: what a person could not use or read.
const LOOK = `(() => {
  const bad = [], seen = e => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && +s.opacity > .3; };
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push("the page is " + document.documentElement.scrollWidth + " wide, the window " + innerWidth);
  for (const e of document.querySelectorAll("body > header > *, nav > *")) if (seen(e) && e.getBoundingClientRect().right > innerWidth + 1) bad.push("cut off at the right: " + e.outerHTML.slice(0, 60));
  for (const e of document.querySelectorAll("a[href], button, input, select, textarea")) {
    if (!seen(e)) continue;
    const name = e.ariaLabel || e.getAttribute("aria-labelledby") || e.labels?.[0]?.innerText || e.title || (e.matches("input, select, textarea") ? "" : e.innerText.trim());
    if (!name) bad.push("no name: " + e.outerHTML.slice(0, 90));
    // The dots of the map are in the list below it too.
    if (e.tabIndex < 0 && !e.matches(".dot")) bad.push("the keyboard can't reach: " + e.outerHTML.slice(0, 90));
  }
  // Any way of writing a colour, by letting the browser paint it.
  const brush = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), seen_ = new Map();
  const rgb = c => { if (!seen_.has(c)) { brush.clearRect(0, 0, 1, 1); brush.fillStyle = c; brush.fillRect(0, 0, 1, 1); const [r, g, b, a] = brush.getImageData(0, 0, 1, 1).data; seen_.set(c, [r, g, b, a / 255]); } return seen_.get(c); };
  const light = ([r, g, b]) => { const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const under = e => { for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c[3] > .95) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
  const pale = new Set(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement, text = walk.currentNode.textContent.trim();
    if (!text || !seen(e) || e.closest("svg, script, style, .grid13, .thin, .few, [disabled], #hero, .felt, #felt, #again")) continue;
    const s = getComputedStyle(e), back = under(e), c = rgb(s.color); if (!back) continue;
    let clear = 1; for (let x = e; x; x = x.parentElement) clear *= +getComputedStyle(x).opacity;
    const a = c[3] * clear, mixed = [0, 1, 2].map(i => c[i] * a + back[i] * (1 - a)), l = [light(mixed), light(back)].sort((x, y) => y - x), ratio = (l[0] + .05) / (l[1] + .05), size = parseFloat(s.fontSize), large = size >= 24 || size >= 18.6 && +s.fontWeight >= 700;
    if (ratio < (large ? 3 : 4.5)) pale.add(ratio.toFixed(1) + " " + text.slice(0, 30) + " <" + e.tagName.toLowerCase() + " " + e.className + ">");
  }
  for (const p of [...pale].slice(0, 6)) bad.push("too pale: " + p);
  const shown = document.querySelector("article:not([hidden])");
  if (!shown || !document.documentElement.matches("[data-ready]") || shown.innerText.trim().length < 20) bad.push("nothing on the page");
  return bad;
})()`;
// Colours, corners and times live in tokens.css alone.
const css = readFileSync(root + "page.css", "utf8");
for (const m of css.matchAll(/oklch\((?!from)[^)]*\)|rgba?\([^)]*\)|(?<![\w-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?=[\s;,)])|border-radius: \d+px|(?:transition|animation)[^;}]*?[\s(][1-9.][\d.]*m?s\b/gi)) faults.push(`page.css: ${m[0].slice(0, 60)} belongs into tokens.css`);
const ids = [...readFileSync(root + "index.html", "utf8").matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]);
for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) faults.push(`two elements are called ${id}`);
const pages = [...readFileSync(root + "index.html", "utf8").matchAll(/<article id="(\w+)"/g)].map(m => m[1]), sizes = { desk: [1400, 900], tablet: [820, 1100], phone: [390, 844], laptop: [1024, 768] };
// How every page looked last time: tools/looks.json.
const store = new URL("looks.json", import.meta.url), rewrite = process.env.LOOKS === "write", known = existsSync(store) ? JSON.parse(readFileSync(store, "utf8")) : {}, seen = {};
let looked = 0, slowest = 0; const worst = { paint: 0, jumped: 0 };
// Every page in full at every size and in every look; the other answers once, on the phone, where room is scarce.
const lanes = [["full", "desk"], ["full", "tablet"], ["full", "laptop"], ["full", "phone"], ["full", "desk", "day"], ["full", "phone", "contrast"], ["none", "phone"], ["old", "phone"], ["guest", "phone"], ["broken", "phone", "day"]];
let code = 0;
try {
let plain = await launch("plain");
async function lane([who, size, theme = "night"]) {
  const t = await tab(plain), base = await site(kinds[who]), [width, height] = sizes[size];
  await t.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: size === "phone" });
  await t.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("look", '{"theme":"${theme}","scene":"light"}');
    window.measured = { paint: 0, jumped: 0, what: "" };
    new PerformanceObserver(list => { for (const e of list.getEntries()) measured.paint = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) { measured.jumped += e.value; const by = e.sources?.[0]?.node; if (e.value > .02) measured.what += \` \${e.value.toFixed(2)} \${by?.id || by?.parentElement?.id || by?.className || by?.nodeName}\`; } }).observe({ type: "layout-shift", buffered: true });` });
  for (const page of pages) {
    const before = t.errors.length, start = performance.now(), at = `${page}, ${who}, ${size}, ${theme}`;
    await t.cdp("Page.navigate", { url: `${base}/?${page}#${page}` });
    for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(25);
    const took = performance.now() - start; slowest = Math.max(slowest, took); await wait(400); looked++;
    // What a page fetches for itself may take a moment more.
    for (let i = 0; i < 40 && await t.js(`(document.querySelector("article:not([hidden])")?.innerText.trim().length ?? 0) < 20`); i++) await wait(50);
    // Health fetches its own answer after the page shows its headings; wait for it before looking.
    if (page === "health") for (let i = 0; i < 100 && await t.js(`state.owner && (typeof healthLoading === "undefined" || healthLoading || !(examined > 0) || !(trendExamined > 0))`); i++) await wait(50);
    // A phone widens its window to fit what sticks out, so that is where to look.
    const wide = await t.js("innerWidth"); if (wide > width + 1) faults.push(`${at}: something is ${wide} wide in a window of ${width}: ${await t.js(`[...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > ${width} + 1 && !e.closest(".scroll, #tabs")).slice(0, 3).map(e => e.tagName + " " + e.id + " " + e.className).join(", ")`)}`);
    for (const fault of await t.js(LOOK)) faults.push(`${at}: ${fault}`);
    if (page === "updates") {
      const box = await t.js(`(() => { const e = el("checknow"); return { hidden: e.hidden, button: !!e.querySelector("[data-act=check]"), want: state.owner && !!state.version.live }; })()`);
      if (box.want ? box.hidden || !box.button : !box.hidden) faults.push(`${at}: Check for updates box shown wrongly: ${JSON.stringify(box)}`);
    }
    for (const e of t.errors.slice(before)) faults.push(`${at}: error in the console: ${e}`);
    // What the web calls good is the largest thing painted within 2.5 s, and hardly any jumping (0.1). Ten lanes on a busy computer get 5 s.
    const m = await t.js("measured"); worst.paint = Math.max(worst.paint, m.paint); worst.jumped = Math.max(worst.jumped, m.jumped);
    if (m.paint > 5000) faults.push(`${at}: the largest part was there only after ${Math.round(m.paint)} ms`);
    if (m.jumped > .1) faults.push(`${at}: the page jumps while it loads, ${m.jumped.toFixed(2)}:${m.what}`);
    // Nine lanes share the computer, so this is a wide mark.
    if (took > 5000) faults.push(`${at}: ${Math.round(took)} ms until it shows something`);
    const shot = (await t.cdp("Page.captureScreenshot", { format: "png" })).data;
    if (pictures) writeFileSync(join(pictures, `${page}-${who}-${size}-${theme}.png`), Buffer.from(shot, "base64"));
    // How the page looks, in 24 by 24 greys (their square roots, for the pages are dark): small
    // enough to keep, coarse enough that a clock or a number doesn't matter.
    const name = `${page} ${who} ${size} ${theme}`, look = await t.js(`(async () => { const i = await createImageBitmap(await (await fetch("data:image/png;base64,${shot}")).blob()), c = new OffscreenCanvas(24, 24).getContext("2d"); c.imageSmoothingQuality = "high"; c.drawImage(i, 0, 0, 24, 24); const d = c.getImageData(0, 0, 24, 24).data; let s = ""; for (let k = 0; k < d.length; k += 4) s += String.fromCharCode(40 + 7.5 * Math.sqrt(d[k] * .3 + d[k + 1] * .59 + d[k + 2] * .11) | 0); return s; })()`);
    seen[name] = look;
    if (known[name] && !rewrite) {
      const gaps = [...look].map((x, k) => Math.abs(x.charCodeAt(0) - known[name].charCodeAt(k))), off = gaps.filter(g => g > 7).length;
      if (process.env.GAPS) console.log(name, off, Math.max(...gaps));
      if (off > 14) faults.push(`${at}: looks different in ${Math.round(100 * off / 576)}% of the picture. If that is meant: LOOKS=write node tools/browser_check.mjs`);
    }
  }
}
// From a press until the browser has painted the answer, on every page and for the heaviest buttons. Under 200 ms counts as good.
let answer = 0, slowest_press = "";
async function presses() {
  const t = await tab(plain), base = await site(full);
  await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await t.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.pressed = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.interactionId) pressed = Math.max(pressed, e.duration); }).observe({ type: "event", buffered: true, durationThreshold: 16 });` });
  await t.cdp("Page.navigate", { url: `${base}/?press#home` });
  for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(50);
  const best = new Map(), press = async (what, name) => {
    const at = await t.js(`(() => { const e = document.querySelector(${JSON.stringify(what)}); if (!e) return null; e.scrollIntoView({ block: "center", behavior: "instant" }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    if (!at) { faults.push(`nothing to press: ${name}`); return; }
    await t.js("pressed = 0");
    for (const type of ["mousePressed", "mouseReleased"]) await t.cdp("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
    await wait(450); const took = await t.js("pressed"); best.set(name, Math.min(best.get(name) ?? Infinity, took || 16));
  };
  // Three rounds, the best of each: what else runs on this computer slows some of them, the page itself all.
  for (let round = 0; round < 3; round++) {
    for (const page of pages.filter(p => !["command", "help", "about", "setup"].includes(p))) await press(`nav a[href="#${page}"]`, page);
    await press('nav a[href="#table"]', "table"); await press("[data-matrix]", "the large matrix"); await press("#matrixclose", "close");
    await press('nav a[href="#home"]', "home"); await wait(600); await press("#lookopen", "look and motion"); await press(`#lookways [data-way="${round % 2 ? "night" : "day"}"]`, "colours"); await press("#lookdone", "done");
  }
  for (const [name, took] of best) { if (process.env.TIMES) console.log("press", name, took); if (took > answer) { answer = took; slowest_press = name; } }
  if (answer > 200) faults.push(`a press on "${slowest_press}" was answered only after ${answer} ms`);
  // The header must fit between the phone bottom-nav breakpoint and laptop width too.
  await t.cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
  await t.cdp("Page.navigate", { url: `${base}/?header#home` });
  for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(50);
  const short = await t.js(`(() => { const w = innerWidth; const bad = [...document.querySelectorAll("body > header > *")].filter(e => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().right > w + 1); return document.documentElement.scrollWidth > w + 1 ? "page " + document.documentElement.scrollWidth : bad.map(e => e.id || e.className || e.tagName).join(","); })()`);
  if (short) faults.push("the header overflows at 900 px: " + short);
}
async function slow() {
  // A computer that draws slowly gets fewer pixels, then a still picture. Software 3D is slow enough to show it.
  const deep = await launch("deep", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist");
  try {
    const t = await tab(deep), base = await site(full), grades = [];
    await t.cdp("Emulation.setDeviceMetricsOverride", { width: 2200, height: 1400, deviceScaleFactor: 2, mobile: false });
    // Every frame comes late, so the steps down don't depend on how fast the computer that checks is.
    await t.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `const soon = requestAnimationFrame.bind(window); window.requestAnimationFrame = f => setTimeout(() => soon(f), 60);` });
    await t.cdp("Page.navigate", { url: `${base}/?slow#home` });
    for (let i = 0; i < 900 && grades.at(-1) !== "light"; i++) { await wait(60); const g = await t.js(`typeof Core === "undefined" ? "" : Core.facts().grade`).catch(() => ""); if (g && g !== grades.at(-1)) grades.push(g); }
    if (grades.join() !== "max,balanced,light") faults.push(`a slow computer goes ${grades.join(", ")} instead of max, balanced, light`);
    else if (await t.js(`Core.facts().drawn`) !== "still") faults.push("the last step is no still picture");
  } finally {
    await stop(deep);
  }
}
const maxLanes = Math.max(1, Number(process.env.BROWSER_LANES || 2));
const queue = [...lanes];
await Promise.all(Array.from({ length: Math.min(maxLanes, queue.length) }, async () => {
  while (queue.length) await lane(queue.shift());
}));
await stop(plain);
await slow();
plain = await launch("plain-2");
await presses();
// Each Updates entry opens its changelog in a window; the button and Escape both close it.
{
  const t = await tab(plain), base = await site(full);
  await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await t.cdp("Page.navigate", { url: `${base}/?updates#updates` });
  for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state && document.querySelector("#log .logentry")`).catch(() => false); i++) await wait(50);
  const open = async label => { for (let i = 0; i < 100; i++) { if (await t.js(`document.getElementById("logdialog").open`)) return; await wait(50); } faults.push(`${label} did not open`); };
  const closed = async label => { for (let i = 0; i < 100; i++) { if (!(await t.js(`document.getElementById("logdialog").open`))) return; await wait(50); } faults.push(`${label} did not close`); };
  await t.js(`document.querySelector("#log .logentry").click()`);
  await open("the changelog window");
  const shown = await t.js(`({ title: document.getElementById("logdialogtitle").textContent, body: document.getElementById("logdialogbody").innerText })`);
  if (!/Bloodify/.test(shown.title) || !/TKT-0220/.test(shown.body)) faults.push(`the changelog window does not show the entry: ${JSON.stringify(shown).slice(0, 300)}`);
  await t.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: 4, y: 4, button: "left", clickCount: 1 });
  await t.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: 4, y: 4, button: "left", clickCount: 1 });
  await closed("the changelog window closed by clicking outside");
  await t.js(`document.querySelector("#log .logentry").click()`);
  await open("the changelog window again");
  await t.js(`document.getElementById("logdialogclose").click()`);
  await closed("the changelog window closed by its button");
  await t.js(`document.querySelector("#log .logentry").click()`);
  await open("the changelog window again");
  await t.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await t.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await closed("the changelog window closed by Escape");
}
if (process.env.TIMES) console.log("lanes done after", Math.round(performance.now()), "ms");

await stop(plain);
const deep = await launch("deep-2", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist");
const t = await tab(deep), base = await site(full);
await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
// The core on Home: drawn in 3D, moving, told of the table, still when nobody looks or when motion is off.
await t.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `if (location.search === "?core") localStorage.setItem("look", '{"scene":"max"}')` });
await t.cdp("Page.navigate", { url: `${base}/?core#home` });
for (let i = 0; i < 100 && !await t.js(`typeof state !== "undefined" && !!state && Core.facts().tables > 0`).catch(() => false); i++) await wait(50);
const drawn = () => t.js(`Core.facts().drawings`);
const facts = await t.js(`Core.facts()`);
if (facts.drawn !== "WebGL2") faults.push(`the core is not drawn in 3D: ${JSON.stringify(facts)}`);
if (facts.open !== 1326 - (52 * 51 / 2 - 47 * 46 / 2)) faults.push(`five cards known, but ${facts.open} pairs still open`);
// Drawn without a graphics card on a busy computer one picture can take a second.
const one = await drawn(); for (let i = 0; i < 100 && await drawn() === one; i++) await wait(50); if (await drawn() === one) faults.push("the core does not move");
// The command centre carries the same scene over; it must keep moving and fill its new box.
await t.js(`location.hash = "#command"`); await wait(500);
const carried = await drawn(); for (let i = 0; i < 100 && await drawn() === carried; i++) await wait(50); if (await drawn() === carried) faults.push("the core does not move on the command page");
const filled = await t.js(`(() => { const c = document.querySelector("#bridgecore canvas"), b = document.querySelector("#bridgecore").getBoundingClientRect(); return !!c && b.width > 0 && c.width > 0 && Math.abs(c.width - b.width * Math.min(devicePixelRatio, 3)) < 4; })()`);
if (!filled) faults.push("the core canvas did not resize for the command page");
await t.js(`location.hash = "#home"`); await wait(300);
await t.js(`location.hash = "#lab"`); await wait(1500); const away = await drawn(); await wait(400); if (await drawn() !== away) faults.push("the core goes on drawing where nobody sees it");
await t.js(`look_.set("motion", "off"); Core.set({ quality: "max", still: true }); location.hash = "#home"`); await wait(500); const rest = await drawn(); await wait(400); if (await drawn() !== rest) faults.push("motion is off and the core still moves");
// The command centre: a bot's news redraws the boxes around the tables, and must leave the tables in them.
await t.cdp("Page.navigate", { url: `${base}/?felts#command` });
for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && !!document.querySelector("#bridgetables .oval")`).catch(() => false); i++) await wait(50);
await t.js(`news({ ...state, bots: state.bots.map(b => ({ ...b, state: b.state === "playing" ? "seated" : b.state === "seated" ? "playing" : b.state })) })`); await wait(500);
const bare = await t.js(`[...document.querySelectorAll("#bridgetables .felt")].filter(f => !f.querySelector(".oval")).length`);
if (bare) faults.push(`${bare} tables on the command page are empty after a bot's news`);
// A slower replay answer for the first hand must not overwrite the hand chosen second.
await t.cdp("Page.navigate", { url: `${base}/?race#hands` });
for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(50);
await t.js(`(() => { const real = window.fetch; window.fetch = (url, opt) => { const s = String(url); if (!s.startsWith("/api/hand?")) return real(url, opt); const id = new URL(s, location.href).searchParams.get("id"), wait = id === "h0" ? 250 : 10; return new Promise(done => setTimeout(() => { const hand = { deal: { btn: 1, seats: [[0, "Svan", 1000, 10], [1, "Ada", 1000, 20]] }, bb: 20, b: "Td2s6d", a: [[0, "c", 10], [1, "x", 0]], cuts: [], sd: {}, won: [0], t: 1, id, v: "aaaa111" }; done(new Response(JSON.stringify({ hand, thoughts: [] }), { status: 200, headers: { "Content-Type": "application/json" } })); }, wait)); }; })()`);
await t.js(`replay("Svan", "h0"); replay("Svan", "h1");`);
await wait(500);
if (await t.js(`typeof once === "undefined" || !once || once.hand.id`) !== "h1") faults.push("a slower replay answer overwrote the newer hand chosen");
if (!await t.js(`calm({ log: [{ kind: "note", text: "Update check requested by the owner." }, { kind: "undone", text: "Went back, it broke." }] }).includes("last update was undone")`)) faults.push("an update check note hides the undone warning");
// "As it was" must tick the boxes again, even after the user clicked one.
await t.cdp("Page.navigate", { url: `${base}/?choose#home` });
for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(50);
const chosen = await t.js(`(async () => { el("arrange").click(); const box = el("choices").querySelector("input[data-box]"); box.click(); el("usualhome").click(); const again = el("choices").querySelector("input[data-box]"); const ok = again.checked && !choice.off.length; el("chosen").click(); return ok; })()`);
if (!chosen) faults.push("As it was did not re-check a Home panel box");
// By keyboard alone: Tab goes through the head, and what has the focus shows it.
await t.js(`look_.set("scene", "light")`);
await t.cdp("Page.navigate", { url: `${base}/?keys#home` });
for (let i = 0; i < 100 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(50);
const press = async (key, code, extra = {}) => { for (const type of ["rawKeyDown", "keyUp"]) await t.cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, ...extra }); await wait(20); };
for (let i = 0; i < 14; i++) {
  await press("Tab", 9);
  const at = await t.js(`(() => { const e = document.activeElement ?? document.body, s = getComputedStyle(e); return { name: e.outerHTML.slice(0, 70), body: e === document.body, shown: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== "none" || e.matches(".jump") }; })()`);
  if (at.body) { faults.push("the keyboard gets lost after " + i + " steps"); break; }
  if (!at.shown) faults.push("no sign of focus on " + at.name);
}
await t.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "/", text: "/", code: "Slash" }); await wait(80);
if (!await t.js(`document.querySelector("#seek").open`)) faults.push("the key / does not open the search");
await press("Escape", 27);
if (await t.js(`document.querySelector("#seek").open`)) faults.push("Escape does not close the search");
for (const e of t.errors) faults.push(`error in the console: ${e}`);
if (rewrite) { writeFileSync(store, JSON.stringify(Object.fromEntries(Object.entries(seen).sort()), null, 1) + "\n"); console.log(`${Object.keys(seen).length} looks kept`); }
const once = [...new Set(faults)].sort((a, b) => b.includes("looks different") - a.includes("looks different"));
console.log(once.slice(0, 40).join("\n") || `${looked} pages looked at, the slowest there after ${Math.round(slowest)} ms, largest paint ${Math.round(worst.paint)} ms at most, jumping ${worst.jumped.toFixed(2)} at most, a press answered within ${answer} ms (${slowest_press})`);
code = once.length ? 1 : 0;
} finally {
  await cleanup();
}
process.exit(code);
