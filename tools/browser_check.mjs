// Opens every page of the website in a real browser: node tools/browser_check.mjs [PICTURES]
// As a guest and as the owner, at three sizes, with full, empty, old and failing answers, all made up here. Fails on an
// error in the console, a page wider than the window, a control without a name, a control the keyboard can't reach or
// that shows no focus, text too pale to read (contrast under 4.5, large text 3), an empty page and a slow one. PICTURES: a folder for a picture
// of each. Needs a headless Chromium: CHROME, or one that Playwright has fetched. Without one it says so and is content.
import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../src/web/page/", import.meta.url).pathname, pictures = process.argv[2];
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const at = join(homedir(), ".cache/ms-playwright");
  for (const d of existsSync(at) ? readdirSync(at).sort().reverse() : []) for (const f of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux64/chrome", "chrome-linux/chrome"]) if (existsSync(join(at, d, f))) return join(at, d, f);
}
const program = chrome();
if (!program) { console.log("no browser here: skipped"); process.exit(0); }

// ---- made-up answers
const now = Date.now(), H = 36e5, names = ["Ada", "Ben", "Cleo", "Dan", "Eve", "Finn", "Gus", "Hana"];
const read = { hands: 80, plays: 30, raises: 12, faced: 40, folds: 18 };
const think = { move: "raise 60", win: .61, samples: 9000, options: [["fold", 0, 0], ["call", 40, 6], ["raise 60", 55, 7]], others: [[1, 34, "_".repeat(20) + "Z".repeat(20) + "A".repeat(17)], [2, 71, "u".repeat(57)]] };
const bot = (name, more) => ({ bot: name, at: now, state: "playing", trouble: "", hand: "h1", bb: 20, button: 1, hero: 0, street: 1, pot: 90, board: "Td2s6d", hole: "AhKs", turn: 0,
  seats: names.slice(0, 5).map((n, i) => ({ seat: i, name: i ? n : name, stack: 900 + 100 * i, bet: 20, in: true, rank: i + 2, read })), acts: [[1, 0, "r", 60], [2, 0, "c", 60], [1, 1, "x", 0]], result: null, score: 7000, bank: 100, here_hands: 5, here_net: 50,
  read, hands: 40, net: 70, think, recent: Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, at: now - i * 6e4, net: 90 - 40 * (i % 5), hole: "8hJh", board: "Td2s6d", pot: 190, end: ["won", "fold", "show"][i % 3] })), ...more });
const rank = (n, name) => ({ rank: n, name, score: 90000 / n | 0, hands: 900, rebuys: 1, won: 5000 - 900 * n });
const version = { live: "aaaa111 What runs now", ready: "bbbb222 Something better", failed: false, phase: "idle", since: now, to: "", from: "", before: 5, reached: 5, running_since: now - H, updated: now - H, installed: 9, undone: 1, refused: 0, bots: "aaaa111 What runs now", auto: true, kept: ["cccc333 The one before"], log: [{ at: now - H, text: "Installed aaaa111 What runs now", good: true, kind: "installed" }] };
const full = {
  state: { now, owner: true, until: now + 9e8, ended: false, paused: false, version, bots: [bot("Swan"), bot("Goose", { state: "seated", hand: "", seats: [] }), bot("Duck", { state: "offline", trouble: "cannot connect", seats: [] })],
    season: { n: 20, starts: now - 40 * H, ends: now + 200 * H, at: now, players: 900, next: null, top: [rank(1, "Swan"), rank(2, "Ada"), rank(3, "Goose"), rank(4, "Duck")] }, race: { names: ["Swan", "Goose", "Duck"], points: Array.from({ length: 20 }, (_, i) => [now - (20 - i) * 2 * H, 900 * i, 5000 + 300 * i, 10 * i, 1, 5000 + 200 * i, 9 * i, 1, 5000 - 20 * i, 8 * i, 1]) },
    rivals: names.map((name, i) => ({ name, read, rank: i + 2, could3: 20, did3: 2, pushes: 3, calls: 4, net: 900 - 300 * i, priced: 60, last: now - i * H })), ops: { swan: { decisions: 90, p50: 200, p95: 900, p99: 1400, safe_turns: 0, last_at: now, version: "aaaa111" } } },
  hands: { more: true, hands: Array.from({ length: 30 }, (_, i) => ({ bot: "swan", log: "Swan", id: `h${i}`, at: now - i * 9e4, net: 300 - 90 * (i % 7), hole: "AhKs", board: "Td2s6d", pot: 400, bb: 20, end: "show", place: "BTN", players: 6, v: "aaaa111" })) },
  hand: { hand: { deal: { btn: 1, seats: [[0, "swan", 980, 20], [1, "Ada", 990, 10]] }, bb: 20, b: "Td2s6d", a: [[1, "c", 10], [0, "x", 0], [1, "r", 40], [0, "f", 0]], cuts: [2], sd: {}, won: [1], t: now, id: "h0", v: "aaaa111" }, thoughts: [{ hole: "AhKs", think }, { hole: "AhKs", think }] },
  stats: { at: now, unknown: 0, bad: 0, undated: 4, days: [["2026-12-27", [900, "Swan", "h0", "swan"], [-800, "Swan", "h1", "swan"]]], rows: [["all", "all"], ["bot", "swan"], ["bot", "goose"], ["place", "BTN"], ["place", "SB"], ["until", "Flop"], ["first", "Limped"], ["stack", "over 200"], ["players", "6"], ["day", "2026-12-27"], ["hour", "09"], ["foe", "ada"], ["foe", "ben"], ["version", "aaaa111"], ["version", "cccc333"], ["swan/place", "BTN"]].map(([a, b], i) => [a, b, 900 - 50 * i, 9000 - 1500 * i, 400 - 90 * i, 200, now, 8000, 380 - 80 * i, 160]) },
  health: { at: now, streets: ["Before the flop", "Flop", "Turn", "River"].map((s, i) => [s, 900, 400 - 90 * i, 1500, 2800]), bots: [["swan", 900, 1, 200, 2, 0, now], ["goose", 800, 0, 190, 0, 0, now]], why: [["no cards", 1]], events: [[now - H, "swan", "Swan", "h0", "no cards"], [now - H, "swan", "Swan", "", "hand not saved"]], doubles: 1, logs: 9e6, saved: { at: now - 5 * H, lines: 900, missing: 0, late: false, room: 7e11 }, started: now - H, used: 3e9, free: 2e10, total: 3e10,
    fit: { at: now, hands: 4000, habits: [["folds to a raise", 63.3, 62.2, 1.1, 1.5, 8703], ["bets the flop", 24.3, 20.2, 4.1, 1.8, 700]] } },
  trend: { points: Array.from({ length: 60 }, (_, i) => ({ at: now - (60 - i) * 6e5, turns: 90, safe: 0, usual: 200 + i, slow: 900 + 9 * i, slowest: 1500, hands: 60, used: 3500, free: 20000 - 9 * i, logs: 9 + i / 20 | 0, busy: 40, bots: 3 })) },
  doors: { since: 0, doors: [{ at: now - H, what: "wrong key", by: "Fox" }, { at: now, what: "in", by: "Fox on a phone" }], incidents: [{ kind: "bot Duck", what: "Duck is not connected", from: now - H, until: 0, seen: false }, { kind: "slow", what: "An answer took 21 seconds", from: now - 9 * H, until: now - 8 * H, seen: true }] },
  lab: { at: now, nets: [["policy.net", "ab12", "Opponents", "2026-12-28", "Hands", "28", "1"]], experiments: [{ date: "2026-12-28", name: "Bigger", idea: "More is better", test: "A match", result: "-51 ± 86", verdict: "dropped", note: "No gain" }, { date: "2026-12-28", name: "Six", idea: "More opinions", test: "A match", result: "+626 ± 214", verdict: "kept", note: "" }], gates: [{ name: "5 Strategy", state: "not verified", why: "Games are missing" }, { name: "Data", state: "pass", why: "Checked each night" }] },
  player: { name: "Ada", ours: false, rank: rank(2, "Ada"), profile: null, field: null },
};
const none = { ...full, state: { ...full.state, bots: [], season: null, race: { names: [], points: [] }, rivals: [], ops: {}, version: { ...version, live: "", ready: "", kept: [], log: [] } }, hands: { more: false, hands: [] }, stats: { at: 0, unknown: 0, bad: 0, undated: 0, rows: [] }, health: null, trend: { points: [] }, doors: { since: 0, doors: [], incidents: [] }, lab: null };
const old = { ...full, state: { ...full.state, now, bots: full.state.bots.map(b => ({ ...b, at: now - 9e5, state: "offline", seats: [] })) }, health: { ...full.health, at: now - 3 * H } };
const guest = { ...full, state: { ...full.state, owner: false, until: 0, rivals: [], ops: {}, bots: full.state.bots.map(b => ({ ...b, hole: "", think: null, read: null })) }, closed: true };
const kinds = { full, none, old, guest, broken: { ...full, fails: true } };

const types = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", png: "image/png", webp: "image/webp", woff2: "font/woff2" };
let kind = full;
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
const base = `http://127.0.0.1:${server.address().port}`;

// ---- the browser
const wait = ms => new Promise(done => setTimeout(done, ms)), home = mkdtempSync(join(tmpdir(), "svan-browser-"));
const browser = spawn(program, ["--remote-debugging-port=0", "--no-sandbox", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${home}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const port = await new Promise((done, fail) => { let said = ""; browser.stderr.on("data", d => { said += d; const m = said.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) done(m[1]); }); browser.on("exit", () => fail(new Error("the browser did not start: " + said.slice(-300)))); });
const errors = [], faults = [];
async function tab() {
  const { webSocketDebuggerUrl: url } = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json(), ws = new WebSocket(url), calls = new Map(); let id = 0;
  await new Promise(done => ws.onopen = done);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { calls.get(m.id)?.(m.result ?? m.error); calls.delete(m.id); } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.split("\n")[0] ?? m.params.exceptionDetails.text); };
  const cdp = (method, params = {}) => new Promise(done => { calls.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
  const js = async expression => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "script error"); return r.result.value; };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  return { cdp, js };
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
  const rgb = c => { const m = c.match(/[\\d.]+/g).map(Number); return c.startsWith("color(") ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : [m[0], m[1], m[2], m[3] ?? 1]; };
  const light = ([r, g, b]) => { const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const under = e => { for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c[3] > .95) return c; } return [20, 23, 17, 1]; };
  const pale = new Set(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement, text = walk.currentNode.textContent.trim();
    if (!text || !seen(e) || e.closest("svg, script, style, .thin, .few, [disabled], #hero, .felt, #felt, #again")) continue;
    const s = getComputedStyle(e), back = under(e), c = rgb(s.color); if (!back) continue;
    let clear = 1; for (let x = e; x; x = x.parentElement) clear *= +getComputedStyle(x).opacity;
    const a = c[3] * clear, mixed = [0, 1, 2].map(i => c[i] * a + back[i] * (1 - a)), l = [light(mixed), light(back)].sort((x, y) => y - x), ratio = (l[0] + .05) / (l[1] + .05), size = parseFloat(s.fontSize), large = size >= 24 || size >= 18.6 && +s.fontWeight >= 700;
    if (ratio < (large ? 3 : 4.5)) pale.add(ratio.toFixed(1) + " " + text.slice(0, 30) + " <" + e.tagName.toLowerCase() + " " + e.className + ">");
  }
  for (const p of [...pale].slice(0, 6)) bad.push("too pale: " + p);
  const shown = document.querySelector("article:not([hidden])");
  if (!shown || shown.innerText.trim().length < 20) bad.push("nothing on the page");
  return bad;
})()`;
const pages = [...readFileSync(root + "index.html", "utf8").matchAll(/<article id="(\w+)"/g)].map(m => m[1]), sizes = { desk: [1400, 900], tablet: [820, 1100], phone: [390, 844] };
const t = await tab(); let looked = 0, slowest = 0;
for (const [who, answers] of Object.entries(kinds)) {
  kind = answers;
  for (const [size, [width, height]] of Object.entries(sizes)) {
    // Every page in full at every size; the other answers once, on the phone, where room is scarce.
    if (who !== "full" && size !== "phone") continue;
    await t.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: size === "phone" });
    for (const page of pages) {
      const before = errors.length, start = performance.now();
      await t.cdp("Page.navigate", { url: `${base}/?${looked}#${page}` });
      for (let i = 0; i < 60 && !await t.js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`).catch(() => false); i++) await wait(25);
      const took = performance.now() - start; slowest = Math.max(slowest, took); await wait(140); looked++;
      const at = `${page}, ${who}, ${size}`;
      for (const fault of await t.js(LOOK)) faults.push(`${at}: ${fault}`);
      for (const e of errors.slice(before)) faults.push(`${at}: error in the console: ${e}`);
      if (took > 1500) faults.push(`${at}: ${Math.round(took)} ms until it shows something`);
      if (pictures) writeFileSync(join(pictures, `${page}-${who}-${size}.png`), Buffer.from((await t.cdp("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
  }
}
// By keyboard alone: Tab goes through the head, and what has the focus shows it.
kind = full; await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }); await t.cdp("Page.navigate", { url: `${base}/?keys#home` }); await wait(500);
const press = async (key, code, extra = {}) => { for (const type of ["rawKeyDown", "keyUp"]) await t.cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, ...extra }); await wait(20); };
for (let i = 0; i < 14; i++) {
  await press("Tab", 9);
  const at = await t.js(`(() => { const e = document.activeElement, s = getComputedStyle(e); return { name: e.outerHTML.slice(0, 70), body: e === document.body, shown: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== "none" || e.matches(".jump") }; })()`);
  if (at.body) { faults.push("the keyboard gets lost after " + i + " steps"); break; }
  if (!at.shown) faults.push("no sign of focus on " + at.name);
}
await t.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "/", text: "/", code: "Slash" }); await wait(80);
if (!await t.js(`document.querySelector("#seek").open`)) faults.push("the key / does not open the search");
await press("Escape", 27);
if (await t.js(`document.querySelector("#seek").open`)) faults.push("Escape does not close the search");
browser.kill(); server.close(); await wait(100); rmSync(home, { recursive: true, force: true, maxRetries: 5 });
const once = [...new Set(faults)];
console.log(once.slice(0, 40).join("\n") || `${looked} pages looked at in ${pages.length} kinds, the slowest there after ${Math.round(slowest)} ms`);
process.exit(once.length ? 1 : 0);
