// Page registry, router, look/motion controls, and live SSE stream startup. Loaded last.
const DRAW = {
  command: drawCommand,
  home() { const b = leader(); if (el("scene").parentNode !== el("hero")) el("hero").prepend(el("scene")); drawHero(b); drawTiles(b); drawMoments(); drawTrouble(); drawOps(); drawSeason(b); drawCrew(); drawDay(); drawDays(); drawFoes(); },
  table: drawTable, players: drawPlayers, hands: drawHands, stats: drawStats, health: drawHealth, lab: drawLab, fixes: drawFixes, setup: drawSetup, help() {}, about() {}, updates: drawUpdates,
};
let page = "home", asked = 0, linked = null;
function drawAll() {
  asked = 0;
  if (!state) return;
  DRAW[page]();
  drawWho();
  drawLight();
  // The mark on the menu and the box on the home page tell of a new version.
  if (page !== "updates") drawUpdates();
  count_on();
}
// However many changes arrive, one picture per frame is enough.
const redraw = () => { asked ||= requestAnimationFrame(drawAll); };
function openPage() {
  // "#hands/Svanar/one-id" opens that hand; "#settings" opens the Settings/Setup page.
  const [name, log, id] = location.hash.slice(1).split("/").map(x => { try { return decodeURIComponent(x); } catch { return ""; } });
  const mapped = name === "settings" ? "setup" : name;
  page = PAGES.includes(mapped) ? mapped : "home";
  if (page === "setup") setupLoaded = false;
  if (page === "hands" && log && id) { if (state) replay(log, id); else linked = [log, id]; }
  document.title = page === "home" ? "Svan" : page === "setup" ? "Settings | Svan" : `${upper(page)} | Svan`;
  const turn = () => {
    for (const id of PAGES) el(id).hidden = id !== page;
    for (const link of document.querySelectorAll("nav a")) {
      if (link.hash === `#${page}`) link.ariaCurrent = "page"; else link.ariaCurrent = null;
    }
    el("settings").ariaCurrent = page === "setup" ? "page" : null;
    drawAll();
    scrollTo(0, 0);
  };
  turn();
  // The new page rises into place. Nothing is copied first: a picture of the old page made a press wait for it.
  if (state && opened) el("main").classList.add("turned");
  opened = true;
}
let opened = false;
addEventListener("hashchange", openPage);
document.querySelector(".jump").addEventListener("click", event => { event.preventDefault(); el("main").focus(); });
el("unlock").addEventListener("click", () => el("door").showModal());
el("close").addEventListener("click", () => el("door").close());
el("leave").addEventListener("click", async () => {
  try {
    const reply = await fetch("/logout", { method: "POST" });
    if (reply.ok) location.reload(); else tell(await reply.text());
  } catch { tell("The website did not answer. You are still signed in."); }
});
new ResizeObserver(redraw).observe(el("main"));

/* ---- look and motion ---- */
const moving = () => !still.matches && look_.now.motion !== "off";
const WAYS = {
  theme: ["Colours", { night: "Night", olive: "Olive", day: "Day", contrast: "High contrast" }], scene: ["Scene on Home", { auto: "By this computer", max: "Best", balanced: "Lighter", light: "Still picture" }],
  motion: ["Motion", { auto: "As the system asks", off: "Off" }], table: ["Poker table", { space: "In space", flat: "Flat" }],
  sound: ["Sounds for big hands and a bot that stops", { off: "Off", on: "On" }],
};
const sceneNow = () => ({ quality: look_.now.scene, still: !moving() });
function drawLooks() {
  draw(el("lookways"), Object.entries(WAYS).map(([what, [title, ways]]) => `<fieldset><legend>${title}</legend><div class="picks">${Object.entries(ways).map(([way, name]) => `<button type="button" data-what="${what}" data-way="${way}" aria-pressed="${look_.now[what] === way}">${name}</button>`).join("")}</div>${what === "sound" && look_.now.sound === "on" ? `<label class="loud">How loud<input type="range" id="loud" min="0" max="1" step="0.05" value="${look_.volume()}"></label>` : ""}</fieldset>`).join(""));
}
el("lookways").addEventListener("change", event => { if (event.target.id === "loud") { look_.volume(Number(event.target.value)); Sound.sample(); } });
// What this computer manages, measured, so that the choice above is no guess.
function drawRate() {
  const f = Core.facts(), how = { max: "best", balanced: "lighter", light: "a still picture" }[f.grade];
  draw(el("lookrate"), f.drawn !== "WebGL2" ? "The scene is a still picture here." : f.rate ? `The scene ran here with ${num(f.rate)} pictures a second, quality: ${how}.` : "How smoothly the scene runs is measured while Home is open.");
}
el("lookopen").addEventListener("click", () => { drawLooks(); drawRate(); el("looks").showModal(); });
el("lookdone").addEventListener("click", () => el("looks").close());
el("lookways").addEventListener("click", event => {
  const b = event.target.closest("button");
  if (!b) return;
  look_.set(b.dataset.what, b.dataset.way);
  drawLooks();
  if (b.dataset.what === "sound") Sound.sample();
  if (b.dataset.what === "scene" || b.dataset.what === "motion") { Core.set(sceneNow()); drawHold(); }
});
el("lookreset").addEventListener("click", () => { look_.reset(); drawLooks(); Core.set(sceneNow()); drawHold(); });
still.addEventListener("change", () => { Core.set(sceneNow()); drawHold(); });
el("hold").addEventListener("click", () => {
  look_.set("motion", look_.now.motion === "off" ? "auto" : "off");
  Core.set(sceneNow());
  drawHold();
});
function drawHold() {
  const off = !moving();
  // Nothing to pause where a still picture stands.
  el("hold").hidden = still.matches || Core.facts().grade === "light";
  el("hold").textContent = off ? "Move" : "Pause";
  el("hold").removeAttribute("aria-pressed");
  el("hold").setAttribute("aria-label", off ? "Move the scene" : "Pause the scene");
}
drawHold();
Core.start(el("scene").firstElementChild, sceneNow());
setInterval(count_on, SECOND);

let lastHeard = 0, heardLoading = false;
function news(next) {
  const first = !state;
  lastHeard = Date.now();
  if (first) document.documentElement.dataset.ready = "";
  // Those that rest go last, so the number keys start with a bot that plays.
  next.bots.sort((a, b) => resting(a) - resting(b));
  state = next;
  Pulse.note(state.bots, clock());
  Sound.hear(state.bots);
  if (state.version.phase !== "idle") ordered = null;
  if (first) {
    try { watched = localStorage.getItem("watch") ?? ""; } catch { /* private window */ }
    const old = state.bots.find(b => b.bot === watched);
    if (!old || resting(old)) watched = leader()?.bot ?? "";
  }
  redraw();
  if (linked) { const [log, id] = linked; linked = null; replay(log, id); }
}
// The whole picture. Asked for at the start, after every gap, and in turns when the stream won't work.
let endedTold = false;
async function ask() {
  const reply = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(6 * SECOND) });
  if (!reply.ok) throw new Error(reply.status);
  const next = await reply.json();
  const wasOwner = state?.owner;
  ahead = next.now - Date.now();
  news(next);
  lastHeard = Date.now();
  el("unlock").hidden = state.owner;
  el("leave").hidden = !state.owner;
  if (state.ended && !endedTold) { endedTold = true; tell("Your sign-in has ended. Press “Show our cards” and sign in again with the same key as before."); }
  if (!state.ended) endedTold = false;
  if (wasOwner !== undefined && next.owner !== wasOwner) listen();
}
function say(lost) {
  const on = state?.bots.filter(active).length;
  document.documentElement.toggleAttribute("data-lost", lost && !!state);
  el("line").textContent = lost ? `No connection, retrying${state ? `. Shown as of ${TIME.format(state.now)}` : ""}` : on ? `Live, ${count(on, "bot")} on` : "No bot on";
  el("line").className = lost ? "lost" : "";
}
function told(kind, message) {
  if (message.now < state.now) return;
  ahead = message.now - Date.now();
  if (kind === "rest") news({ ...state, ...message.rest, now: message.now });
  else if (kind === "bots") news({ ...state, now: message.now, bots: state.bots.filter(b => message.names.includes(b.bot)) });
  else {
    const i = state.bots.findIndex(b => b.bot === message.bot.bot);
    news({ ...state, now: message.now, bots: i < 0 ? [...state.bots, message.bot] : state.bots.with(i, message.bot) });
  }
  say(false);
}
let stream = null, again = 0, broken = 0;
function listen() {
  clearTimeout(again);
  stream?.close();
  if (document.hidden) return;
  let early = [];
  const mine = stream = new EventSource("/api/stream");
  const hear = kind => event => {
    let message;
    try { message = JSON.parse(event.data); } catch { fail(); return; }
    if (early) early.push([kind, message]); else told(kind, message);
  };
  for (const kind of ["bot", "rest", "bots"]) mine.addEventListener(kind, hear(kind));
  const fail = async () => {
    if (mine !== stream) return;
    mine.close();
    // Without a stream we ask now and then, and keep trying to get it back.
    broken++;
    try { await ask(); if (mine !== stream) return; say(false); } catch { if (mine !== stream) return; say(true); el("waitwords").textContent = `No answer from the website yet, asking again (${num(broken)})`; }
    if (mine !== stream) return;
    again = setTimeout(listen, Math.min(5, broken) * SECOND);
  };
  mine.onerror = fail;
  mine.onopen = async () => {
    // What changes while we fetch the whole picture is told right after it.
    try { await ask(); } catch { fail(); return; }
    if (mine !== stream) return;
    const missed = early ?? [];
    early = null;
    broken = 0;
    say(false);
    for (const [kind, message] of missed) told(kind, message);
  };
}
document.addEventListener("visibilitychange", listen);
openPage();
listen();
