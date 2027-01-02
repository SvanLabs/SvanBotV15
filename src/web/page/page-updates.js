// Light, Home choices, Updates, Changelog modal, Command centre, and Setup views. Loaded after page-ops.js.
function drawLight() {
  el("light").hidden = !state.owner;
  if (!state.owner) return;
  if (Date.now() - examined > MINUTE) askHealth();
  // Nothing heard, or heard long ago, is not "good".
  const known = health && clock() - health.at < 10 * MINUTE, worst = known ? checks(health)[0][0] : "";
  const hurt = entries.incidents.some(x => !x.until && !x.seen);
  const away = state.bots.some(b => b.trouble && !resting(b) && !atTable(b));
  const [lamp, word] = away ? ["bad", "A bot is not playing"] : !known ? ["", "Not known"] : state.paused ? ["wait", "Paused"] : worst === "bad" || hurt ? ["bad", "Needs a look"] : ["good", "All is well"];
  draw(el("light"), `<i class="lamp ${lamp}"></i><span>${word}</span>`);
  el("light").ariaLabel = `${word}. To the Health page`;
}

/* ---- what Home shows ---- */
const BOXES = { opsbox: "Operator panel", tiles: "The leader's numbers", pulsebox: "Live activity", moments: "Moments", season: "Season", crewbox: "Bots", foesbox: "Best and worst at our tables", board: "Leaderboard", daybox: "The last hours", daysbox: "Day by day" };
const first_order = Object.keys(BOXES).map(id => el(id));
let choice = { off: [], order: [] };
try {
  const saved = JSON.parse(localStorage.getItem("home") ?? "{}");
  if (saved && typeof saved === "object") {
    if (Array.isArray(saved.off)) choice.off = saved.off;
    if (Array.isArray(saved.order)) choice.order = saved.order;
  }
} catch { /* private window, or not ours */ }
// Boxes move among those of their own column.
function arrange() {
  const known = id => id in BOXES && el(id);
  for (const id of Object.keys(BOXES)) el(id).classList.toggle("off", choice.off.includes(id));
  for (const id of choice.order.filter(known)) el(id).parentNode.append(el(id));
  // The buttons under all of it stay last.
  el("home").append(...el("home").querySelectorAll(":scope > .halves, :scope > .row"));
}
function drawChoices() {
  const ids = [...document.querySelectorAll(Object.keys(BOXES).map(id => `#${id}`).join())].map(x => x.id);
  draw(el("choices"), ids.map(id => `<li data-k="${id}"><label class="check"><input type="checkbox" data-box="${id}" ${choice.off.includes(id) ? "" : "checked"}>${BOXES[id]}</label><button type="button" data-up="${id}" aria-label="${BOXES[id]} further up">&#8593;</button></li>`).join(""));
}
function keepChoice() {
  arrange();
  try { localStorage.setItem("home", JSON.stringify(choice)); } catch { /* private window: until it is closed */ }
  drawChoices();
  // A checkbox clicked by the user keeps its dirty checkedness: sync the live property, not only the attribute.
  for (const input of el("choices").querySelectorAll("input[data-box]")) input.checked = !choice.off.includes(input.dataset.box);
}
el("arrange").addEventListener("click", () => { drawChoices(); el("chooser").showModal(); });
el("chosen").addEventListener("click", () => el("chooser").close());
el("usualhome").addEventListener("click", () => { choice = { off: [], order: Object.keys(BOXES) }; keepChoice(); choice.order = []; try { localStorage.removeItem("home"); } catch { /* private window */ } });
el("choices").addEventListener("change", event => {
  const id = event.target.dataset.box;
  if (!id) return;
  choice.off = event.target.checked ? choice.off.filter(x => x !== id) : [...choice.off, id];
  keepChoice();
});
el("choices").addEventListener("click", event => {
  const id = event.target.closest("[data-up]")?.dataset.up;
  if (!id) return;
  const mates = [...el(id).parentNode.children].map(x => x.id).filter(x => x in BOXES), at = mates.indexOf(id);
  if (at < 1) return;
  [mates[at - 1], mates[at]] = [mates[at], mates[at - 1]];
  choice.order = [...choice.order.filter(x => !mates.includes(x)), ...mates];
  keepChoice();
  el("choices").querySelector(`[data-up="${id}"]`)?.focus();
});
arrange();

/* ---- updates ---- */
// A version is one line: its id, then what it changes.
const idOf = version => version.split(" ", 1)[0];
const change = version => esc(version.slice(idOf(version).length).trim() || version);
const versionText = version => `${change(version)} <small>${esc(idOf(version))}</small>`;
const HEAD = { asked: "Checking the new version", waiting: "Waiting for a gap between hands", trial: "New version on trial", back: "Going back to the version before" };
const PLACE = { asked: 0, waiting: 1, trial: 2, back: 3 };

// The updater takes an order off the desk before it checks, and reports only afterwards.
function step(v) {
  if (v.phase !== "idle") return v.phase;
  return ordered && ordered.log === (v.log[0]?.at ?? 0) && Date.now() - ordered.at < 90 * SECOND ? "asked" : "idle";
}
// The bots run an older version than the website when nothing they use has changed since.
const playOn = (v, version) => v.bots && idOf(v.bots) !== idOf(version);
function about(v, phase) {
  if (phase === "asked") return "Every file is checked and each program tests itself. Play goes on meanwhile.";
  if (phase === "trial" && playOn(v, v.to)) return "The bots play on: nothing they use has changed. Only the website is tried. If it does not answer, the old version comes back by itself.";
  if (phase === "trial") return v.before ? "The seats are kept. All bots must return and play for a minute, else the old version comes back by itself. This takes one to five minutes." : "No bot was on before the restart, so only the programs and the website are tried.";
  if (phase === "back") return `The new version did not do well. ${v.from ? `“${change(v.from)}” is being put back.` : ""}`;
  const ends = state.season?.ends ?? 0, playing = state.bots.filter(b => b.state === "playing").length;
  if (ends && Math.abs(clock() - ends) < 30 * MINUTE) return "Nothing restarts within half an hour of a season change. It goes on after that.";
  return `${playing ? `${count(playing, "bot is", "bots are")} in a hand. ` : ""}It starts when nobody is in a hand, or after ten minutes.`;
}
function progress(v, phase) {
  const names = ["Check", "Wait for a gap", "Trial", phase === "back" ? "Go back" : "Done"], here = PLACE[phase];
  const steps = names.map((name, i) => `<li class="${i === here ? "here" : i > here ? "" : phase === "back" && i === 2 ? "failed" : "done"}"${i === here ? ` aria-current="step"` : ""}>${name}</li>`);
  const returned = phase === "trial" && v.before ? `<div class="back"><p><b class="n">${num(v.reached)} of ${num(v.before)}</b> ${v.before === 1 ? "bot is" : "bots are"} back</p><i style="--p:${Math.min(100, 100 * v.reached / v.before)}%"></i></div>` : "";
  return `<div class="top"><h2 role="status">${HEAD[phase]}</h2>${v.since ? `<p class="dim">for ${timer(v.since)}</p>` : ""}</div>
    <ol class="path">${steps.join("")}</ol>${returned}<p class="dim">${about(v, phase)}</p>`;
}
const offer = v => `<div class="offer"><div><h3>New version ready</h3><p>${versionText(v.ready)}</p>${v.failed ? `<p class="down">It was tried before and did not work.</p>` : ""}</div>${state.owner ? `<button class="go" data-act="install" data-id="${esc(idOf(v.ready))}">${v.failed ? "Try it again" : "Update the bots"}</button>` : "<small>The owner decides when it goes in.</small>"}</div>`;
function calm(v) {
  // Notes such as an update check request must not hide the last real update outcome.
  const last = v.log.find(e => e.kind !== "note") ?? v.log[0];
  const undone = last?.kind === "undone";
  const [lamp, title] = undone ? ["bad", "The last update was undone"] : v.ready ? ["wait", "An update is ready"] : ["good", "Up to date"];
  return `<h2><i class="lamp ${lamp}"></i>${title}</h2>${undone ? `<p class="dim">${esc(last.text)}</p>` : ""}${v.ready ? offer(v) : ""}`;
}
// What the bots won with a version, once its hands are counted. For the owner, as all statistics.
function brought(id) {
  const r = stats?.rows.find(r => r[0] === "version" && id.startsWith(r[1]));
  return r ? ` <small>${count(r[2], "hand")}, ${r[2] >= THIN ? `${gain(r[4])} ± ${num(r[5])} bb/100` : "too few to say"}</small>` : "";
}
/* ---- updates: a changelog window for each installed entry ---- */
const LOG_ENTRY = /^Installed\s+([0-9a-f]{7,40})\s+([\s\S]*)$/;
let changelogCache = null;
let changelogBodiesCache = null;

async function loadChangelog() {
  if (changelogCache) return changelogCache;
  const reply = await fetch("changelog.json", { cache: "no-cache" });
  if (!reply.ok) throw new Error(`changelog HTTP ${reply.status}`);
  changelogCache = await reply.json();
  return changelogCache;
}

async function loadChangelogBodies() {
  if (changelogBodiesCache) return changelogBodiesCache;
  const reply = await fetch("changelog-bodies.json", { cache: "no-cache" });
  if (!reply.ok) throw new Error(`changelog bodies HTTP ${reply.status}`);
  changelogBodiesCache = await reply.json();
  return changelogBodiesCache;
}

async function openChangelog(hash, subject) {
  const dialog = el("logdialog"), title = el("logdialogtitle"), meta = el("logdialogmeta"), body = el("logdialogbody");
  title.textContent = "Changelog";
  meta.textContent = "Loading…";
  body.replaceChildren();
  try {
    const data = await loadChangelog();
    const commit = hash ? data.commits.find(c => c.hash === hash || c.short === hash || c.hash.startsWith(hash)) : null;
    if (commit) {
      title.textContent = commit.subject;
      const bits = [date(Date.parse(commit.date)), `commit ${commit.short}`];
      if (commit.pr) bits.push(`PR #${commit.pr}`);
      meta.textContent = bits.join(" · ");
      let text = commit.body || "";
      if (!text) {
        try {
          const bodies = await loadChangelogBodies();
          text = bodies[commit.hash] || "";
        } catch {
          text = "";
        }
      }
      text = text || "No changelog was recorded for this commit.";
      for (const part of text.split(/\n{2,}/)) {
        const p = document.createElement("p");
        p.textContent = part.trim();
        body.append(p);
      }
    } else {
      title.textContent = subject || "Changelog";
      meta.textContent = `Commit ${hash}`;
      const p = document.createElement("p");
      p.textContent = "No detailed changelog was recorded for this commit.";
      body.append(p);
    }
  } catch {
    title.textContent = subject || "Changelog";
    meta.textContent = `Commit ${hash}`;
    const p = document.createElement("p");
    p.textContent = "The changelog could not be loaded. Check the connection and try again.";
    body.append(p);
  }
  if (!dialog.open) dialog.showModal();
}

el("logdialogclose").addEventListener("click", () => el("logdialog").close());
el("logdialogcopy").addEventListener("click", () => {
  copyText(`${el("logdialogtitle").textContent}\n\n${el("logdialogbody").innerText}`, "Changelog copied.");
});
document.addEventListener("click", event => {
  const entry = event.target.closest(".logentry");
  if (entry) openChangelog(entry.dataset.hash, entry.dataset.subject);
});

function drawUpdates() {
  if (page === "updates" && state.owner && Date.now() - counted > 2 * MINUTE) askStats();
  const v = state.version, phase = step(v), busy = phase !== "idle", off = busy ? "disabled" : "";
  el("checknow").hidden = !state.owner || !v.live;
  el("mark").hidden = !busy && !v.ready;
  el("notice").hidden = !busy && !v.ready && !(state.owner && state.bots.length === 0);
  draw(el("notice"), busy ? `<div class="offer"><div><h3>${HEAD[phase]}</h3>${v.since ? `<p class="dim">for ${timer(v.since)}</p>` : ""}</div><a class="button" href="#updates">Follow the update</a></div>` : v.ready ? offer(v) : state.owner && state.bots.length === 0 ? `<div class="offer"><div><h3>First-run setup</h3><p>No bots are running yet. Auto-tune settings and add a bot key.</p></div><a class="button go" href="#setup">Open setup</a></div>` : "");
  draw(el("version"), v.live ? `, version ${esc(idOf(v.live))}` : "");
  for (const id of ["totals", "more"]) el(id).hidden = !v.live;
  if (!v.live) { draw(el("now"), `<h2>No updater here</h2><p class="dim">It has not reported yet, or is not set up on this machine.</p>`); return; }

  const runs = phase === "trial" && v.to ? v.to : phase === "back" && v.from ? v.from : v.live;
  draw(el("now"), (busy ? progress(v, phase) : calm(v)) + `<div class="lives"><small>${phase === "trial" ? "On trial now" : "Running now"}</small><b>${change(runs)}</b><small>${esc(idOf(runs))}${v.running_since ? `, since ${date(v.running_since)}, for ${timer(v.running_since)}` : ""}</small>${playOn(v, runs) ? `<p class="dim">Only the website changed. The bots play on as of ${esc(idOf(v.bots))}.</p>` : ""}</div>`
    + (v.to && phase !== "trial" && phase !== "back" ? `<div><small>Going in next</small><p>${versionText(v.to)}</p></div>` : ""));
  draw(el("totals"), tile(num(v.installed), "updates installed") + tile(num(v.undone), "undone by itself") + tile(num(v.refused), "refused before they went in") + tile(v.updated ? before(v.updated) : "–", "last good update"));
  draw(el("log"), v.log.map(e => {
    const sort = ["installed", "undone", "refused"].includes(e.kind) ? e.kind : "note";
    const entry = sort === "installed" ? LOG_ENTRY.exec(e.text) : null;
    const hash = entry?.[1] ?? "";
    const subject = entry?.[2] ?? e.text;
    const content = sort === "installed"
      ? `<button class="logentry" type="button" data-hash="${esc(hash)}" data-subject="${esc(subject)}" aria-label="Show the changelog for ${esc(subject)}">${versionText(`${hash} ${subject}`) + brought(hash)}</button>`
      : `<span>${esc(e.text)}</span>`;
    return `<li><span class="sort ${sort}">${upper(sort)}</span>${content}<small class="n">${date(e.at)}</small></li>`;
  }).join("") || "<li><span>Nothing yet.</span></li>");
  draw(el("auto"), `<div><h2 id="autoname">Update by itself</h2><p class="dim">${v.auto ? "New versions go in without asking. One that failed is not tried again." : "New versions wait for the owner."}</p></div>${state.owner ? `<button role="switch" aria-checked="${v.auto}" aria-labelledby="autoname" data-act="${v.auto ? "manual" : "auto"}" ${off}></button>` : `<b>${v.auto ? "On" : "Off"}</b>`}`);
  if (state.owner) draw(el("checknow"), `<button class="go" data-act="check" ${off}>Check for updates now</button>`);
  else draw(el("checknow"), "");
  draw(el("kept"), v.kept.map(line => `<li><span>${versionText(line)}</span>${state.owner ? `<button data-act="back" data-id="${esc(idOf(line))}" aria-label="Go back to ${esc(idOf(line))}" ${off}>Go back</button>` : "<i></i>"}</li>`).join("") || "<li><span>None yet. From the next update on, the version before is kept.</span></li>");
}
let tellTimer = 0;
function tell(text, ms = 0) {
  clearTimeout(tellTimer);
  el("note").textContent = text;
  el("note").hidden = !text;
  if (text && ms > 0) tellTimer = setTimeout(() => { el("note").hidden = true; }, ms);
}
function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = String(text ?? "");
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:2em;height:2em;padding:0;border:0;opacity:0;font-size:16px";
  document.body.appendChild(ta);
  let ok = false;
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    ok = document.execCommand("copy");
  } catch { ok = false; }
  ta.remove();
  return ok;
}
async function copyText(text, done, fail = "Could not copy.") {
  const value = String(text ?? "");
  let ok = false;
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); ok = true; } catch { ok = false; }
  }
  if (!ok) ok = legacyCopy(value);
  tell(ok ? done : fail, 2500);
  return ok;
}
function cycleTheme() {
  const list = LOOKS.theme;
  const next = list[(list.indexOf(look_.now.theme) + 1) % list.length];
  look_.set("theme", next);
  tell(`Theme: ${WAYS.theme[1][next]}`, 2500);
}
let sending = false;
document.addEventListener("click", async event => {
  const button = event.target.closest("button[data-act]");
  if (!button || sending) return;
  const { act, id = "" } = button.dataset;
  sending = true;
  try {
    const reply = await fetch("/update", { method: "POST", body: new URLSearchParams({ act, id }) });
    tell(reply.ok ? "" : await reply.text());
    if (reply.ok) {
      if (id) { ordered = { at: Date.now(), log: state.version.log[0]?.at ?? 0 }; }
      drawUpdates();
      setTimeout(drawUpdates, 91 * SECOND);
    }
  } catch { tell("The website did not answer. Please try again."); }
  sending = false;
});

document.addEventListener("click", async event => {
  const button = event.target.closest("button[data-play]");
  if (!button || sending) return;
  const act = button.dataset.play;
  if (act === "pause" && !confirm("Pause all bots? They finish their hands and leave the tables.")) return;
  sending = true;
  try {
    const reply = await fetch("/play", { method: "POST", body: new URLSearchParams({ act }) });
    tell(reply.ok ? "" : await reply.text());
    if (reply.ok) { state.paused = act === "pause"; drawAll(); }
  } catch { tell("The website did not answer. Please try again."); }
  sending = false;
});

/* ---- command centre: the core in the middle, every table around it ---- */
function drawCommand() {
  const b = leader(), on = state.bots.filter(x => !resting(x)), won = state.bots.reduce((all, x) => all + tally(x).net, 0), hands = state.bots.reduce((all, x) => all + tally(x).hands, 0);
  // One scene for both pages: it is carried over, not started twice.
  if (el("scene").parentNode !== el("bridgecore")) el("bridgecore").append(el("scene"));
  Core.tell(state.bots, (state.bots.find(x => x.bot === watched && x.seats.length) ?? state.bots.find(x => x.seats.length))?.bot ?? "");
  draw(el("bridgescore"), `<p class="over">${state.season ? `Season ${num(state.season.n)}, ` : ""}${count(state.bots.filter(active).length, "bot")} at work</p><b class="${colour(won)}">${live(won, "gain")}</b><p>${count(hands, "hand")}${b && standing(b) ? `, best rank #${num(standing(b).rank)}` : ""}</p>`);
  const boxes = el("bridgetables");
  draw(boxes, on.map(x => `<section data-k="${esc(x.bot)}" aria-label="${esc(x.bot)}'s table"><h2><a href="#table" data-watch="${esc(x.bot)}">${portrait(x.bot)}${esc(x.bot)}</a><small>${esc(doing(x))}</small></h2><div class="felt"></div></section>`).join(""));
  on.forEach((x, i) => { const at = boxes.children[i]?.querySelector(".felt"); if (at) drawFelt(x, at); });
}
el("bridgetables").addEventListener("click", event => { const at = event.target.closest("[data-watch]"); if (at) watched = at.dataset.watch; });
el("wholescreen").addEventListener("click", async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await el("command").requestFullscreen(); }
  catch { tell("This browser does not allow the whole screen here."); }
});
document.addEventListener("fullscreenchange", () => { el("wholescreen").textContent = document.fullscreenElement ? "Leave full screen" : "Full screen"; });

/* ---- pages and news ---- */
const PAGES = Array.from(document.querySelectorAll("article"), a => a.id);
let setupData = null, setupProfile = "gentle", setupLoaded = false, setupLoading = false;
function showSetupProfile(profile) {
  setupProfile = profile === "dedicated" ? "dedicated" : "gentle";
  for (const btn of document.querySelectorAll("#setup-profiles button")) btn.ariaPressed = String(btn.dataset.profile === setupProfile);
  if (!setupData) return;
  const t = setupProfile === "dedicated" ? setupData.dedicated : setupData.gentle;
  el("setup-workers").value = t.workers;
  el("setup-buyin").value = t.buy_in;
  el("setup-atlas").checked = Boolean(t.atlas);
  el("setup-explain").textContent = setupProfile === "dedicated"
    ? `Dedicated: ${t.workers} workers, nice ${t.nice}, up to ${t.cpu_quota}% CPU, ${t.mem_max_mib} MiB cap.`
    : `Gentle desktop: ${t.workers} workers, nice ${t.nice} + idle I/O, up to ${t.cpu_quota}% CPU, ${t.mem_max_mib} MiB cap.`;
}
function fillSetup(d) {
  setupData = d;
  const ram = d.specs.ram_mib ? `${(d.specs.ram_mib / 1024).toFixed(1)} GiB RAM` : "RAM unknown";
  const cpus = d.specs.cores ? `${d.specs.cores} CPU cores` : "CPU cores unknown";
  el("setup-specs").textContent = `Detected: ${cpus}, ${ram}. Data folder (preserved on uninstall): ${d.data_dir}`;
  el("setup-panel").hidden = false;
  el("setup-bots").textContent = d.bots.length ? d.bots.join(", ") : "none";
  el("setup-preserved").textContent = d.preserved_note;
  el("setup-paths").textContent = d.paths_file ? `Full file path list: ${d.paths_file}` : "";
  const net = d.endpoints?.length ? d.endpoints.join(", ") : "configured OpenPoker endpoints";
  el("setup-net").textContent = `Endpoints: ${net}. Telemetry: ${d.telemetry || "none"}.`;
  draw(el("setup-files"), (d.data_files || []).map(f => `<li><span>${esc(f.name)}</span><small class="n">${num(f.bytes)} B</small></li>`).join("") || "<li><span class=\"dim\">No data files yet.</span></li>");
  const active = d.saved || d.gentle;
  showSetupProfile(active.profile);
  el("setup-workers").value = active.workers;
  el("setup-buyin").value = active.buy_in;
  el("setup-atlas").checked = Boolean(active.atlas);
}
async function drawSetup() {
  if (!state?.owner) {
    setupLoaded = false;
    el("setup-specs").textContent = "Sign in as owner to view detected specs and tune settings.";
    el("setup-panel").hidden = true;
    return;
  }
  if (setupLoaded || setupLoading) return;
  setupLoading = true;
  try {
    const r = await fetch("/api/setup", { cache: "no-store" });
    if (!r.ok) { el("setup-specs").textContent = await r.text(); return; }
    fillSetup(await r.json());
    setupLoaded = true;
  } catch { el("setup-specs").textContent = "Could not load setup info."; }
  finally { setupLoading = false; }
}
el("setup-profiles").addEventListener("click", event => {
  const btn = event.target.closest("button[data-profile]");
  if (btn) showSetupProfile(btn.dataset.profile);
});
el("setup-copy-uninstall").addEventListener("click", () => copyText("svan-uninstall", "Copied: svan-uninstall", "Could not copy command."));
el("setup-copy-paths").addEventListener("click", () => {
  const path = setupData?.paths_file || "data/svanbot-paths.txt";
  copyText(path, `Copied: ${path}`, "Could not copy path.");
});
el("setup-look").addEventListener("click", () => { drawLooks(); drawRate(); el("looks").showModal(); });
el("setup-home").addEventListener("click", () => { drawChoices(); el("chooser").showModal(); });
el("setup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const status = el("setup-status");
  status.textContent = "Saving...";
  const body = new URLSearchParams({
    profile: setupProfile,
    workers: el("setup-workers").value,
    buy_in: el("setup-buyin").value,
    atlas: el("setup-atlas").checked ? "1" : "0",
    bot_name: el("setup-botname").value,
    bot_key: el("setup-botkey").value,
  });
  try {
    const r = await fetch("/setup", { method: "POST", body });
    if (!r.ok) { status.textContent = await r.text(); return; }
    el("setup-botname").value = "";
    el("setup-botkey").value = "";
    fillSetup(await r.json());
    setupLoaded = true;
    status.textContent = "Saved to setup.env. Restart svan to apply.";
  } catch { status.textContent = "Could not reach the server."; }
});

