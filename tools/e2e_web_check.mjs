// Real-binary end-to-end interactive web UI workflow tests against compiled target/svan-web.
// Usage: node tools/e2e_web_check.mjs
// Optional env: SVAN_WEB_BIN (default target/svan-web), CHROME (path to headless Chromium).
//
// Launches target/svan-web with an isolated temp SVAN_DATA, fake keys only, and a local stand-in
// SVAN_API server (never contacts live bots or openpoker.ai), then drives headless Chromium via CDP
// through guest, owner login/logout, #settings/#setup persistence + #doors audit, #hands filter /
// replay / CSV export, #players dossier, #home panel chooser persistence, command palette keyboard
// navigation, and error/empty states.

import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const webBin = process.env.SVAN_WEB_BIN ? resolve(process.env.SVAN_WEB_BIN) : join(repoRoot, "target", "svan-web");
const pageDir = join(repoRoot, "src", "web", "page");

function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).sort().reverse()) {
      for (const rel of [
        "chrome-headless-shell-linux64/chrome-headless-shell",
        "chrome-linux64/chrome",
        "chrome-linux/chrome",
      ]) {
        const candidate = join(cache, dir, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

if (!existsSync(webBin)) {
  console.error(`FAIL: svan-web binary not found at ${webBin}. Run: blood build --release svan.web.main -o target/svan-web`);
  process.exit(1);
}
const chromeBin = findChrome();
if (!chromeBin) {
  console.error("FAIL: no headless Chromium found (set CHROME or install via Playwright).");
  process.exit(1);
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

async function waitFor(fn, label, timeoutMs = 15000, stepMs = 50) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await wait(stepMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`);
}

async function freePort() {
  const srv = createServer();
  await new Promise((resolve, reject) => srv.listen(0, "127.0.0.1", resolve).on("error", reject));
  const { port } = srv.address();
  await new Promise(resolve => srv.close(resolve));
  return port;
}

// ---- isolated fixtures (sanitized, fake keys only)
const tmpRoot = mkdtempSync(join(tmpdir(), "svan-e2e-"));
const dataDir = join(tmpRoot, "data");
const liveDir = join(dataDir, "live");
const webDir = join(dataDir, "web");
const downloadDir = join(tmpRoot, "downloads");
const chromeDir = join(tmpRoot, "chrome");
const keysPath = join(tmpRoot, "keys");
const savedPath = join(tmpRoot, "saved.json");
const fitPath = join(tmpRoot, "fit.json");
const labPath = join(tmpRoot, "lab.json");
for (const d of [liveDir, webDir, downloadDir, chromeDir]) mkdirSync(d, { recursive: true });

const now = Date.now();
const H = 3600_000;
const DAY_1 = Date.parse("2026-12-28T12:00:00Z");
const DAY_2 = Date.parse("2026-12-29T12:00:00Z");

const FAKE_KEY_ALPHA = "fake_e2e_key_alpha_0000000000";
const FAKE_KEY_BETA = "fake_e2e_key_beta_1111111111";
writeFileSync(keysPath, `SvanAlpha ${FAKE_KEY_ALPHA}\nSvanBeta ${FAKE_KEY_BETA}\n`, { mode: 0o600 });

const readSample = { hands: 60, plays: 24, raises: 10, faced: 30, folds: 14 };
const thinkSample = {
  move: "raise 60",
  win: 0.61,
  samples: 4000,
  options: [["fold", 0, 0], ["call", 40, 6], ["raise 60", 55, 7]],
};

function makeLiveBot(name, extra = {}) {
  return {
    v: 1,
    bot: name,
    at: now,
    state: "playing",
    trouble: "",
    hand: "e2e001",
    bb: 20,
    button: 1,
    hero: 0,
    street: 1,
    pot: 120,
    board: "Td2s6d",
    hole: "AhKs",
    turn: 0,
    seats: [
      { seat: 0, name, stack: 2000, bet: 20, in: true, rank: 2 },
      { seat: 1, name: "Ada", stack: 1850, bet: 20, in: true, rank: 1 },
      { seat: 2, name: "Ben", stack: 1920, bet: 20, in: true, rank: 4 },
    ],
    acts: [[1, 0, "c", 20], [2, 0, "f", 0], [0, 0, "r", 60], [1, 0, "c", 40]],
    result: null,
    think: thinkSample,
    score: 7400,
    bank: 200,
    here_hands: 6,
    here_net: 140,
    hands: 8,
    net: 220,
    recent: [
      { id: "h1001", at: now - 60_000, net: 180, hole: "8hJh", board: "Td2s6d", pot: 240, end: "show" },
      { id: "h1002", at: now - 120_000, net: -60, hole: "Qs9d", board: "Kc7s2h", pot: 160, end: "fold" },
    ],
    ...extra,
  };
}

writeFileSync(join(liveDir, "SvanAlpha.json"), JSON.stringify(makeLiveBot("SvanAlpha")));
writeFileSync(
  join(liveDir, "SvanBeta.json"),
  JSON.stringify(makeLiveBot("SvanBeta", { state: "seated", hand: "", hole: "", board: "", seats: [], think: null, recent: [] })),
);

function makeHand({ id, bot, t, hole, board, net, v = "9bbbc4c", opp = "Ada", shown = null }) {
  return JSON.stringify({
    deal: { btn: 1, seats: [[0, bot, 980, 20], [1, opp, 990, 10]] },
    bb: 20,
    b: board,
    a: [[1, "r", 50], [0, "c", 40], [1, "x", 0], [0, "r", 80], [1, net >= 0 ? "f" : "c", net >= 0 ? 0 : 80]],
    cuts: [2],
    sd: shown ?? {},
    won: [net >= 0 ? 0 : 1],
    t,
    id,
    v,
    h: hole,
    net,
  });
}

const alphaHands = [
  makeHand({ id: "h1001", bot: "SvanAlpha", t: DAY_1 + 1000, hole: "AhKh", board: "Td2s6d3hAs", net: 240, opp: "Ada", shown: { 0: "AhKh", 1: "QcJd" } }),
  makeHand({ id: "h1002", bot: "SvanAlpha", t: DAY_1 + 2000, hole: "7c7d", board: "Kc8s2h", net: -120, opp: "Ben" }),
  makeHand({ id: "h1003", bot: "SvanAlpha", t: DAY_2 + 1000, hole: "Qs9s", board: "JhTs3c4d", net: 160, opp: "Ada" }),
  makeHand({ id: "h1004", bot: "SvanAlpha", t: DAY_2 + 2000, hole: "AcJd", board: "9h4s2c", net: -60, opp: "Cleo" }),
];
writeFileSync(join(dataDir, "hands-SvanAlpha.jsonl"), alphaHands.join("\n") + "\n");

const alphaDecisions = [
  JSON.stringify({ hand: "h1001", at: DAY_1 + 500, street: 0, ms: 180, hole: "AhKh", board: "", v: "9bbbc4c", think: thinkSample }),
  JSON.stringify({ hand: "h1001", at: DAY_1 + 800, street: 1, ms: 240, hole: "AhKh", board: "Td2s6d", v: "9bbbc4c", think: { ...thinkSample, move: "raise 80", win: 0.72 } }),
  JSON.stringify({ hand: "h1002", at: DAY_1 + 1500, street: 0, ms: 210, hole: "7c7d", board: "", v: "9bbbc4c", think: thinkSample }),
  JSON.stringify({ hand: "h1003", at: now - 30_000, street: 0, ms: 195, hole: "Qs9s", board: "", v: "9bbbc4c", think: thinkSample }),
];
writeFileSync(join(dataDir, "decisions-SvanAlpha.jsonl"), alphaDecisions.join("\n") + "\n");

const betaHands = [
  makeHand({ id: "h2001", bot: "SvanBeta", t: DAY_2 + 3000, hole: "KdQh", board: "Ks5d2c", net: 140, opp: "Ada" }),
  makeHand({ id: "h2002", bot: "SvanBeta", t: DAY_1 + 3000, hole: "9c8c", board: "Ah6d2s", net: -80, opp: "Ben" }),
];
writeFileSync(join(dataDir, "hands-SvanBeta.jsonl"), betaHands.join("\n") + "\n");

const emptySpots = Array.from({ length: 6 }, () => ({ hands: 10, plays: 4, raises: 2 }));
const emptyStreets = Array.from({ length: 3 }, () => ({ seen: 20, free: 10, bets: 4, faced: 10, folds: 4, calls: 4, raises: 2 }));
const adaProfile = {
  hands: 60, plays: 24, raises: 10, limps: 4, opens: 8, open_tenths: 220,
  could3: 10, did3: 2, faced3: 6, gave3: 3, could_c: 8, did_c: 5, faced_c: 6, gave_c: 2,
  showdowns: 12, showwins: 7, net: -320, priced: 50, first: DAY_1, last: DAY_2,
  spots: emptySpots, streets: emptyStreets, sizes: [4, 6, 3, 1],
  spans: [{ at: DAY_1, hands: 30, plays: 12, raises: 5, net: -120 }, { at: DAY_2, hands: 30, plays: 12, raises: 5, net: -200 }],
  shown: [{ at: DAY_1 + 1000, hole: "QcJd", board: "Td2s6d3hAs", net: -240 }],
};
const boardRows = [
  { rank: 1, bot_name: "Ada", score: 8200, hands_played: 120, rebuys: 0 },
  { rank: 2, bot_name: "SvanAlpha", score: 7400, hands_played: 80, rebuys: 0 },
  { rank: 3, bot_name: "SvanBeta", score: 6100, hands_played: 60, rebuys: 0 },
  { rank: 4, bot_name: "Ben", score: 5400, hands_played: 90, rebuys: 1 },
  { rank: 5, bot_name: "Cleo", score: 4800, hands_played: 70, rebuys: 1 },
];
const knownFixture = {
  season: {
    n: 20,
    starts: now - 40 * H,
    ends: now + 200 * H,
    at: now,
    players: 120,
    next: { rank: 1, name: "Ada", score: 8200, hands: 120, rebuys: 0, won: 3200 },
    top: boardRows.map(r => ({ rank: r.rank, name: r.bot_name, score: r.score, hands: r.hands_played, rebuys: r.rebuys, won: r.score - 5000 - 1500 * r.rebuys })),
  },
  race: { names: ["SvanAlpha", "SvanBeta"], points: [[now - H, 8000, 7200, 70, 2200, 6000, 55, 1000], [now, 8200, 7400, 80, 2400, 6100, 60, 1100]] },
  reads: { ada: readSample, ben: { hands: 40, plays: 18, raises: 6, faced: 20, folds: 9 } },
  ranks: { ada: 1, svanalpha: 2, svanbeta: 3, ben: 4, cleo: 5 },
  own: { svanalpha: readSample },
  rivals: [
    { name: "Ada", read: readSample, rank: 1, could3: 10, did3: 2, pushes: 12, calls: 10, net: -320, priced: 50, last: DAY_2 },
    { name: "Ben", read: { hands: 40, plays: 18, raises: 6, faced: 20, folds: 9 }, rank: 4, could3: 6, did3: 1, pushes: 8, calls: 9, net: 110, priced: 35, last: DAY_1 },
  ],
  ops: { svanalpha: { decisions: 4, p50: 195, p95: 240, p99: 240, safe_turns: 0, last_at: now - 30_000, version: "9bbbc4c" } },
};
writeFileSync(join(webDir, "known.json"), JSON.stringify(knownFixture));
writeFileSync(join(webDir, "players.json"), JSON.stringify({
  players: { ada: adaProfile },
  board: Object.fromEntries(knownFixture.season.top.map(r => [r.name.toLowerCase(), r])),
  ours: ["svanalpha", "svanbeta"],
  field: adaProfile,
}));
writeFileSync(join(webDir, "stats.json"), JSON.stringify({
  at: now, unknown: 0, bad: 0, undated: 0,
  days: [["2026-12-28", [240, "SvanAlpha", "h1001", "SvanAlpha"], [-120, "SvanAlpha", "h1002", "SvanAlpha"]]],
  rows: [["all", "all", 6, 340, 283, 180, DAY_2, 340, 283, 180]],
}));
writeFileSync(join(webDir, "health.json"), JSON.stringify({
  at: now, streets: [["Before the flop", 3, 195, 210, 210], ["Flop", 1, 240, 240, 240]],
  bots: [["SvanAlpha", 4, 0, 195, 0, 0, now]], why: [], events: [], doubles: 0, logs: 2048,
  saved: { at: now - H, lines: 6, missing: 0, late: false, room: 1e11 }, started: now - H, used: 1e8, free: 8e9, total: 1.6e10, fit: null,
}));
writeFileSync(join(webDir, "trend.json"), JSON.stringify({ points: [] }));
writeFileSync(join(savedPath), JSON.stringify({ at: now - H, lines: 6, missing: 0, room: 1e11 }));
writeFileSync(join(fitPath), "null");
writeFileSync(join(labPath), JSON.stringify({
  at: now,
  knowledge: { at: now, decisions: 100, rows: [], recent: { days: 3, decisions: 0, rows: [] } },
  nets: [],
  experiments: [],
  gates: [],
}));

// ---- local stand-in SVAN_API so keeper never contacts openpoker.ai
const apiServer = createServer((req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  res.writeHead(200, { "Content-Type": "application/json" });
  if (path === "/api/season/current") {
    res.end(JSON.stringify({
      season_number: 20,
      start_date: new Date(now - 40 * H).toISOString(),
      end_date: new Date(now + 200 * H).toISOString(),
      total_registered: 120,
    }));
    return;
  }
  if (path === "/api/season/leaderboard") {
    res.end(JSON.stringify(boardRows));
    return;
  }
  res.end("{}");
});

let webProc = null;
let chromeProc = null;
let passed = [];
const consoleErrors = [];
const pageErrors = [];
let allowResourceErrors = false;

async function cleanup() {
  if (chromeProc) { chromeProc.removeAllListeners("exit"); chromeProc.kill("SIGKILL"); }
  if (webProc) { webProc.removeAllListeners("exit"); webProc.kill("SIGTERM"); await wait(200); if (webProc.exitCode === null) webProc.kill("SIGKILL"); }
  await new Promise(r => apiServer.close(() => r()));
  await wait(150);
  rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5 });
}

async function record(name, fn) {
  const t0 = Date.now();
  await fn();
  const ms = Date.now() - t0;
  passed.push({ name, ms });
  console.log(`PASS [${ms} ms] ${name}`);
}

try {
  await new Promise(r => apiServer.listen(0, "127.0.0.1", r));
  const apiPort = apiServer.address().port;
  const webPort = await freePort();
  const baseUrl = `http://127.0.0.1:${webPort}`;

  let webStderr = "";
  webProc = spawn(webBin, [], {
    cwd: repoRoot,
    env: {
      ...process.env,
      SVAN_DATA: dataDir,
      SVAN_PAGE: pageDir,
      SVAN_KEYS: keysPath,
      SVAN_WEB_PORT: String(webPort),
      SVAN_API: `http://127.0.0.1:${apiPort}/api`,
      SVAN_SAVED: savedPath,
      SVAN_FIT: fitPath,
      SVAN_LAB: labPath,
      SVAN_STEP_S: "600",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  webProc.stderr.on("data", d => { webStderr += d.toString(); });
  webProc.on("exit", code => {
    if (code !== null && code !== 0) webStderr += `\n[svan-web exited with ${code}]`;
  });

  await waitFor(async () => {
    if (webProc.exitCode !== null) throw new Error(`svan-web exited early: ${webStderr}`);
    const r = await fetch(`${baseUrl}/api/state`);
    return r.ok;
  }, "svan-web /api/state HTTP 200", 15000);

  const webKeyPath = join(dataDir, "web-key");
  assert(existsSync(webKeyPath), "svan-web did not generate <data>/web-key");
  const ownerKey = readFileSync(webKeyPath, "utf8").trim();
  assert(ownerKey.length >= 16, "generated web-key is unexpectedly short");
  console.log(`Launched real ${webBin} on ${baseUrl} (SVAN_API mock on :${apiPort})`);

  // Launch headless Chromium via CDP (same mechanism as tools/browser_check.mjs).
  chromeProc = spawn(
    chromeBin,
    [
      "--remote-debugging-port=0",
      "--no-sandbox",
      "--hide-scrollbars",
      "--no-first-run",
      `--user-data-dir=${chromeDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const debugPort = await new Promise((resolve, reject) => {
    let out = "";
    chromeProc.stderr.on("data", d => {
      out += d.toString();
      const m = out.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
      if (m) resolve(m[1]);
    });
    chromeProc.on("exit", () => reject(new Error(`Chromium exited early: ${out.slice(-400)}`)));
  });

  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => { ws.onopen = resolve; });
  const pending = new Map();
  let seq = 0;
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) {
      pending.get(msg.id)?.(msg.result ?? msg.error);
      pending.delete(msg.id);
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params.exceptionDetails.exception?.description?.split("\n")[0] ?? msg.params.exceptionDetails.text);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      const text = msg.params.args.map(a => a.value ?? a.description ?? "").join(" ");
      if (!allowResourceErrors) consoleErrors.push(`console.error: ${text}`);
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      if (!allowResourceErrors) consoleErrors.push(`log.error: ${msg.params.entry.text}`);
    }
  };
  const cdp = (method, params = {}) => new Promise(resolve => {
    pending.set(++seq, resolve);
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  const js = async expr => {
    const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "eval error");
    return r.result?.value;
  };
  const pressKey = async (key, code, vk, modifiers = 0, text = undefined) => {
    const base = { key, code, windowsVirtualKeyCode: vk, modifiers };
    await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text } : {}) });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await wait(30);
  };
  const navigate = async hash => {
    await cdp("Page.navigate", { url: `${baseUrl}/${hash}` });
    await waitFor(
      () => js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`),
      `page load for ${hash}`,
    );
    await wait(150);
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Log.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("look", '{"theme":"night","scene":"light","motion":"off"}');` });

  // Wait a tiny bit for keeper's initial pass so files are fresh & consistent.
  await wait(300);

  // ---- 1. Guest mode
  await record("guest mode: #home loads, owner endpoints return 403, no hole cards leak", async () => {
    await navigate("#home");
    const s = await (await fetch(`${baseUrl}/api/state`)).json();
    assert(s.owner === false, "guest /api/state should have owner=false");
    const raw = JSON.stringify(s);
    assert(!raw.includes("AhKs"), "hole card AhKs leaked in guest /api/state");
    assert(!raw.includes("8hJh"), "recent hole card 8hJh leaked in guest /api/state");
    assert(!raw.includes("0.61"), "think win probability leaked in guest /api/state");
    assert(Array.isArray(s.rivals) && s.rivals.length === 0, "guest rivals should be empty");
    assert(Object.keys(s.ops ?? {}).length === 0, "guest ops should be empty");

    for (const ep of ["/api/hands", "/api/setup", "/api/player?name=Ada", "/api/doors", "/api/stats", "/api/health", "/api/trend", "/api/lab"]) {
      const r = await fetch(`${baseUrl}${ep}`);
      assert(r.status === 403, `guest ${ep} expected 403, got ${r.status}`);
    }

    const ui = await js(`({ owner: state.owner, unlockVisible: !document.getElementById("unlock").hidden, leaveHidden: document.getElementById("leave").hidden })`);
    assert(ui.owner === false && ui.unlockVisible && ui.leaveHidden, `unexpected guest UI flags: ${JSON.stringify(ui)}`);
  });

  // ---- 2. Wrong key rejected & logged, owner login persists across reload, logout clears session
  await record("wrong owner key returns 403 without setting cookie", async () => {
    const r = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "key=wrong_key_attempt",
      redirect: "manual",
    });
    assert(r.status === 403, `wrong key expected 403, got ${r.status}`);
    assert(!r.headers.get("set-cookie"), "wrong key must not set session cookie");
  });

  const signInBrowser = async () => {
    await js(`document.getElementById("unlock").click()`);
    await waitFor(() => js(`document.getElementById("door").open`), "login dialog open");
    await js(`(() => { const inp = document.querySelector('#door input[name="key"]'); inp.value = ${JSON.stringify(ownerKey)}; document.querySelector('#door form').submit(); return true; })()`);
    await waitFor(() => js(`typeof state !== "undefined" && state && state.owner === true`), "owner state after login");
  };

  await record("owner login via #door form, cookie persists across reload, logout clears session", async () => {
    await signInBrowser();
    const afterLogin = await js(`({ owner: state.owner, unlockHidden: document.getElementById("unlock").hidden, leaveVisible: !document.getElementById("leave").hidden, hasHole: JSON.stringify(state).includes("AhKs") })`);
    assert(afterLogin.owner && afterLogin.unlockHidden && afterLogin.leaveVisible && afterLogin.hasHole, `unexpected owner UI: ${JSON.stringify(afterLogin)}`);

    // Hard reload must keep owner session cookie.
    await cdp("Page.reload");
    await waitFor(() => js(`document.readyState === "complete" && typeof state !== "undefined" && state && state.owner === true`), "owner state after reload");

    // Sign out via #leave button -> clears session cookie -> /api/hands returns 403 again.
    await js(`document.getElementById("leave").click()`);
    await waitFor(() => js(`document.readyState === "complete" && typeof state !== "undefined" && state && state.owner === false`), "guest state after logout");
    allowResourceErrors = true;
    const handsStatus = await js(`fetch("/api/hands").then(r => r.status)`);
    allowResourceErrors = false;
    assert(handsStatus === 403, `after logout /api/hands expected 403, got ${handsStatus}`);

    // Re-login for remaining owner workflow tests.
    await signInBrowser();
  });

  // ---- 3. #settings / #setup form save -> persists and logs entry in #doors
  await record("#settings / #setup save persists setup.env, never leaks keys, logs #doors entry", async () => {
    await navigate("#settings");
    await waitFor(() => js(`!document.getElementById("setup-panel").hidden`), "setup panel visible");
    const setupTitle = await js(`document.title`);
    assert(setupTitle === "Settings | Svan", `expected title 'Settings | Svan', got '${setupTitle}'`);

    const setupRaw = await js(`fetch("/api/setup").then(r => r.text())`);
    assert(!setupRaw.includes(FAKE_KEY_ALPHA) && !setupRaw.includes(FAKE_KEY_BETA), "bot key leaked in /api/setup");
    assert(setupRaw.includes("SvanAlpha") && setupRaw.includes("SvanBeta"), "expected bot names in /api/setup");

    // Verify unsaved form edits survive repeated redraws (SSE ticks) without refetching /api/setup.
    await js(`(() => {
      document.getElementById("setup-workers").value = "7";
      redraw(); drawSetup();
      return true;
    })()`);
    await wait(250);
    const keptEdit = await js(`document.getElementById("setup-workers").value`);
    assert(keptEdit === "7", `expected unsaved setup-workers edit '7' to survive redraw, got '${keptEdit}'`);

    await js(`(() => {
      document.querySelector('#setup-profiles button[data-profile="dedicated"]').click();
      document.getElementById("setup-workers").value = "4";
      document.getElementById("setup-buyin").value = "2500";
      document.getElementById("setup-form").requestSubmit();
      return true;
    })()`);
    await waitFor(() => js(`document.getElementById("setup-status").textContent.includes("Saved to setup.env")`), "setup saved status");

    const envFile = readFileSync(join(dataDir, "setup.env"), "utf8");
    assert(envFile.includes("SVAN_PROFILE=dedicated"), "setup.env missing SVAN_PROFILE=dedicated");
    assert(envFile.includes("SVAN_WORKERS=4"), "setup.env missing SVAN_WORKERS=4");
    assert(envFile.includes("SVAN_BUY_IN=2500"), "setup.env missing SVAN_BUY_IN=2500");

    // Reload #setup to verify persistence.
    await cdp("Page.reload");
    await waitFor(() => js(`!document.getElementById("setup-panel").hidden && document.getElementById("setup-workers").value === "4"`), "persisted setup values");
    const persisted = await js(`({
      profile: document.querySelector('#setup-profiles button[data-profile="dedicated"]').ariaPressed,
      workers: document.getElementById("setup-workers").value,
      buyIn: document.getElementById("setup-buyin").value,
    })`);
    assert(persisted.profile === "true" && persisted.workers === "4" && persisted.buyIn === "2500", `unexpected persisted setup: ${JSON.stringify(persisted)}`);

    // Check #doors audit log on #health.
    await navigate("#health");
    await waitFor(() => js(`document.getElementById("doors").innerText.includes("Changed setup")`), "setup audit entry in #doors");
    const doorsText = await js(`document.getElementById("doors").innerText`);
    assert(doorsText.includes("Signed in"), "expected 'Signed in' in #doors");
    assert(doorsText.includes("Tried a wrong key"), "expected 'Tried a wrong key' in #doors");
  });

  // ---- 4. #hands filtering, replay, and CSV export
  await record("#hands filters (bot/day/cards/result), replay, and CSV export", async () => {
    await navigate("#hands");
    await waitFor(() => js(`document.querySelectorAll("#past li[data-id]").length === 6`), "initial 6 hands");

    const filterAndWait = async (changes, expectedIds) => {
      await js(`(() => {
        const f = document.getElementById("sieve");
        f.reset();
        const ch = ${JSON.stringify(changes)};
        for (const [k, v] of Object.entries(ch)) f.elements[k].value = v;
        return search();
      })()`);
      await waitFor(
        () => js(`JSON.stringify([...document.querySelectorAll("#past li[data-id]")].map(x => x.dataset.id).sort()) === ${JSON.stringify(JSON.stringify([...expectedIds].sort()))}`),
        `filtered hands ${JSON.stringify(changes)} -> ${expectedIds.join(",")}`,
      );
    };

    await filterAndWait({ bot: "SvanAlpha" }, ["h1001", "h1002", "h1003", "h1004"]);
    await filterAndWait({ bot: "SvanBeta" }, ["h2001", "h2002"]);
    await filterAndWait({ day: "2026-12-28" }, ["h1001", "h1002", "h2002"]);
    await filterAndWait({ cards: "AKs" }, ["h1001"]);
    await filterAndWait({ went: "won" }, ["h1001", "h1003", "h2001"]);
    await filterAndWait({ went: "lost" }, ["h1002", "h1004", "h2002"]);

    // Reset to all 6 hands for replay + CSV export.
    await filterAndWait({}, ["h1001", "h1002", "h1003", "h1004", "h2001", "h2002"]);

    // Open replay for h1001.
    await js(`document.querySelector('#past li[data-id="h1001"]').click()`);
    await waitFor(() => js(`!document.getElementById("replay").hidden && document.getElementById("oncename").textContent.includes("SvanAlpha")`), "replay dialog for h1001");
    const initialStep = await js(`Number(document.getElementById("reel").value)`);
    assert(initialStep === 0, `expected replay reel at 0, got ${initialStep}`);
    await js(`document.querySelector('#replay [data-go="next"]').click()`);
    await waitFor(() => js(`Number(document.getElementById("reel").value) === 1`), "replay step forward");
    const hash = await js(`location.hash`);
    assert(hash === "#hands/SvanAlpha/h1001", `expected replay hash #hands/SvanAlpha/h1001, got ${hash}`);
    await js(`document.querySelector('#replay [data-go="close"]').click()`);
    await waitFor(() => js(`document.getElementById("replay").hidden`), "replay closed");

    // CSV export download.
    const csvPath = join(downloadDir, "svan-hands.csv");
    await js(`document.getElementById("keep").click()`);
    await waitFor(() => {
      if (!existsSync(csvPath)) return false;
      const text = readFileSync(csvPath, "utf8");
      return text.endsWith("\n") && text.trim().split("\n").length === 7;
    }, "svan-hands.csv download");
    const csv = readFileSync(csvPath, "utf8").trim().split("\n");
    assert(csv[0] === "time,bot,place,players,cards,board,big blind,pot,won or lost,ended,version,id", `unexpected CSV header: ${csv[0]}`);
    assert(csv.length === 7, `expected 1 header + 6 rows in CSV, got ${csv.length}`);
    for (const id of ["h1001", "h1002", "h1003", "h1004", "h2001", "h2002"]) {
      assert(csv.some(line => line.endsWith(`,${id}`)), `CSV missing hand ${id}`);
    }
  });

  // ---- 5. #players opening an opponent dossier
  await record("#players opens Ada opponent dossier modal from real /api/player", async () => {
    await navigate("#players");
    await waitFor(() => js(`!!document.querySelector('[data-who="Ada"]')`), "Ada player link");
    await js(`document.querySelector('[data-who="Ada"]').click()`);
    await waitFor(() => js(`document.getElementById("player").open && document.getElementById("whobody").innerText.includes("Habits")`), "Ada dossier loaded");
    const dossier = await js(`({ title: document.getElementById("whoname").textContent, body: document.getElementById("whobody").innerText })`);
    assert(dossier.title === "Ada", `expected dossier title Ada, got ${dossier.title}`);
    assert(dossier.body.includes("hands we saw") && dossier.body.includes("Our hands with this player"), "dossier missing expected sections");
    await js(`document.querySelector("#player .shut").click()`);
    await waitFor(() => js(`!document.getElementById("player").open`), "dossier closed");
  });

  // ---- 6. #home panel chooser persistence + command palette keyboard-only navigation
  await record("#home panel chooser persists across reload; command palette (/ and Ctrl+K) navigates by keyboard", async () => {
    await navigate("#home");
    await js(`document.getElementById("arrange").click()`);
    await waitFor(() => js(`document.getElementById("chooser").open`), "panel chooser open");
    await js(`(() => {
      const cb = document.querySelector('#choices input[data-box="tiles"]');
      cb.checked = false;
      cb.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("chosen").click();
      return true;
    })()`);
    await waitFor(() => js(`document.getElementById("tiles").classList.contains("off")`), "tiles panel hidden");

    // Persist across reload.
    await cdp("Page.reload");
    await waitFor(() => js(`document.readyState === "complete" && typeof state !== "undefined" && !!state`), "home reloaded");
    const stillOff = await js(`document.getElementById("tiles").classList.contains("off")`);
    assert(stillOff, "panel chooser toggle did not persist across reload");

    // Restore default home layout.
    await js(`document.getElementById("arrange").click()`);
    await waitFor(() => js(`document.getElementById("chooser").open`), "panel chooser reopen");
    await js(`document.getElementById("usualhome").click(); document.getElementById("chosen").click();`);
    assert(await js(`!document.getElementById("tiles").classList.contains("off")`), "usualhome did not restore tiles panel");

    // Command palette via '/' key -> type 'players' -> Enter.
    await pressKey("/", "Slash", 191, 0, "/");
    await waitFor(() => js(`document.getElementById("seek").open`), "palette opened with /");
    await cdp("Input.insertText", { text: "players" });
    await wait(80);
    await pressKey("Enter", "Enter", 13);
    await waitFor(() => js(`!document.getElementById("seek").open && location.hash === "#players"`), "palette navigated to #players");

    // Command palette via Ctrl+K -> type 'hands' -> Enter.
    await pressKey("k", "KeyK", 75, 2);
    await waitFor(() => js(`document.getElementById("seek").open`), "palette opened with Ctrl+K");
    await cdp("Input.insertText", { text: "hands" });
    await wait(80);
    await pressKey("Enter", "Enter", 13);
    await waitFor(() => js(`!document.getElementById("seek").open && location.hash === "#hands"`), "palette navigated to #hands");

    // Open with '/' and dismiss with Escape.
    await pressKey("/", "Slash", 191, 0, "/");
    await waitFor(() => js(`document.getElementById("seek").open`), "palette reopened with /");
    await pressKey("Escape", "Escape", 27);
    await waitFor(() => js(`!document.getElementById("seek").open`), "palette closed with Escape");
  });

  // ---- 7. Error / empty states
  await record("error and empty states: no matching hands, invalid hand id, path traversal, unknown player, CSRF origin check", async () => {
    await navigate("#hands");
    await js(`(() => { const f = document.getElementById("sieve"); f.reset(); f.elements.cards.value = "2c7d"; return search(); })()`);
    await waitFor(() => js(`document.getElementById("past").innerText.includes("No hand fits.") && document.getElementById("keep").hidden`), "empty hands state");

    allowResourceErrors = true;
    const checks = await js(`(async () => ({
      badHand: (await fetch("/api/hand?bot=SvanAlpha&id=nonexistent-id-999")).status,
      traversal: (await fetch("/api/hand?bot=..%2Fweb-key&id=h1")).status,
      badPlayer: (await fetch("/api/player?name=NoSuchPlayerEver")).status,
      badSetup: (await fetch("/setup", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "profile=bogus" })).status,
    }))()`);
    assert(checks.badHand === 404, `invalid hand id expected 404, got ${checks.badHand}`);
    assert(checks.traversal === 404, `path traversal expected 404, got ${checks.traversal}`);
    assert(checks.badPlayer === 404, `unknown player expected 404, got ${checks.badPlayer}`);
    assert(checks.badSetup === 400, `invalid setup profile expected 400, got ${checks.badSetup}`);

    // Deep link to invalid hand id surfaces #note alert cleanly.
    await navigate("#hands/SvanAlpha/nonexistent-id-999");
    await waitFor(() => js(`!document.getElementById("note").hidden && document.getElementById("note").textContent.includes("not in the logs")`), "invalid hand alert in #note");
    allowResourceErrors = false;

    // Cross-origin POST without matching Origin header is rejected.
    const csrfRes = await fetch(`${baseUrl}/logout`, { method: "POST", headers: { Origin: "https://evil.example" } });
    assert(csrfRes.status === 403, `cross-origin POST expected 403, got ${csrfRes.status}`);
  });

  // ---- 8. Console / uncaught page errors
  await record("zero unexpected console errors and zero uncaught page exceptions", async () => {
    assert(pageErrors.length === 0, `uncaught page errors: ${pageErrors.join(" | ")}`);
    assert(consoleErrors.length === 0, `unexpected console errors: ${consoleErrors.join(" | ")}`);
  });

  console.log(`\nALL ${passed.length} E2E WORKFLOW CHECKS PASSED against real target/svan-web.`);
} catch (err) {
  console.error(`\nFAIL: ${err.message}`);
  if (pageErrors.length) console.error("Page errors:", pageErrors);
  if (consoleErrors.length) console.error("Console errors:", consoleErrors);
  process.exitCode = 1;
} finally {
  await cleanup();
}
