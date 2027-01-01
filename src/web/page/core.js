"use strict";
// The Intelligence Core on Home. Nothing in it is made up:
//   The sphere    1,326 points, one for every pair of cards a player can hold, the strongest at the top. That is what the bot
//                 weighs for each opponent. A pair with a card that lies on the table goes dark. For the owner a point is as
//                 bright as the bot thought that pair likely, over all opponents at that moment.
//   The orbits    One for each bot at a table, with its players in their seats, larger with more chips.
//   The sparks    An action at that table, running in from the player's seat. A ring of light: a hand ended, green for
//                 chips won, red for chips lost.
// The turning is for the eye alone. Drawn with WebGL2 (light.js); without it, or in the light setting, as a still picture.

const Core = (() => {
  const { SHADERS, shader, points, look } = Light;
  const RANK = "23456789TJQKA", KIND = "AKQJT98765432", SUITS = "cdhs";
  const FAR = 5.1, FLOOR = -1.31, TRAIL = 12, MOST = 48;
  const ICE = [.82, .95, 1], CYAN = [.22, .82, 1], BLUE = [.30, .52, 1], VIOLET = [.56, .42, 1], GREEN = [.25, .92, .62], ROSE = [1, .36, .45], DIM = [.45, .5, .62];
  const TILT = [[-.26, .4], [.2, 1.9], [-.12, 3.1], [.3, 4.4], [.07, 5.4]];

  // How strong a pair of cards is before the flop, by Bill Chen's rule of thumb. It only orders the points.
  function strength(a, b) {
    const [x, y] = [a >> 2, b >> 2].sort((p, q) => q - p), top = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10][x];
    if (x === y) return Math.max(5, top * 2) + x / 100;
    const gap = x - y - 1;
    return top + ((a & 3) === (b & 3) ? 2 : 0) - [0, 1, 2, 4][gap] - (gap > 3 ? 5 : 0) + (gap < 2 && x < 10 ? 1 : 0) + x / 100 + y / 1000 || 0;
  }
  const pairs = [];
  for (let a = 1; a < 52; a++) for (let b = 0; b < a; b++) pairs.push({ a, b, value: strength(a, b) });
  pairs.sort((p, q) => q.value - p.value);
  pairs.forEach((p, i) => {
    // Even steps down a spiral: every point has the same room.
    const y = 1 - 2 * (i + .5) / pairs.length, out = Math.sqrt(1 - y * y), turn = i * 2.399963;
    p.at = [out * Math.cos(turn), y, out * Math.sin(turn)];
    const x = 12 - (p.a >> 2), z = 12 - (p.b >> 2), high = Math.min(x, z), low = Math.max(x, z), suited = (p.a & 3) === (p.b & 3);
    p.kind = suited ? high * 13 + low : low * 13 + high;
    p.tone = x === z ? ICE : suited ? CYAN : high < 5 ? BLUE : VIOLET;
    p.shine = p.want = .5;
  });
  const cardOf = text => RANK.indexOf(text[0]) * 4 + SUITS.indexOf(text[1]);
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  let canvas = null, gl = null, flat = null, tools = null, quality = "auto", grade = "max", still = false, seen = true, running = false, sight = null, fitter = null;
  let ringed = "", tables = [], focus = "", open = pairs.length, weighed = false, sparks = [], ring = { from: -9, tone: CYAN };
  let yaw = .4, push = 0, tilt = 0, wantTilt = 0, last = 0, slow = [], frames = 0, drawings = 0, cost = 0, usual = 0;

  /* ---- what is known ---- */
  function tell(bots, name) {
    const now = performance.now() / 1000, before = new Map(tables.map(t => [t.bot, t]));
    focus = name;
    tables = bots.filter(b => b.seats?.length).slice(0, TILT.length).map(b => {
      const most = Math.max(1, ...b.seats.map(s => s.stack)), old = before.get(b.bot);
      const t = { bot: b.bot, hand: b.hand, done: b.acts.length, over: !!b.result, seats: b.seats.map(s => ({ seat: s.seat, ours: s.seat === b.hero, in: s.in, size: .35 + .65 * Math.sqrt(s.stack / most) })) };
      if (old) {
        const fresh = old.hand === t.hand ? b.acts.slice(old.done) : b.acts;
        fresh.slice(-6).forEach(([seat, , kind], i) => sparks.push({ bot: b.bot, seat, from: now + i * .12, tone: { r: CYAN, a: ICE, c: BLUE, x: DIM, f: VIOLET }[kind] ?? DIM, size: kind === "a" ? 1.8 : kind === "r" ? 1.4 : 1 }));
        if (b.result?.net && !(old.over && old.hand === t.hand)) ring = { from: now, tone: b.result.net > 0 ? GREEN : ROSE };
      }
      return t;
    });
    sparks = sparks.slice(-MOST);
    const b = bots.find(x => x.bot === name), cards = text => (text ?? "").match(/../g)?.map(cardOf) ?? [];
    const gone = new Set(b?.seats?.length && b.hand ? [...cards(b.board), ...cards(b.hole)] : []);
    const minds = b?.hand ? b.think?.others ?? [] : [], step = (grid, k) => LETTERS.indexOf(grid[k / 3 | 0]) >> (2 - k % 3) * 2 & 3;
    weighed = minds.length > 0;
    open = 0;
    for (const p of pairs) {
      const possible = !gone.has(p.a) && !gone.has(p.b);
      open += possible;
      p.want = !possible ? .03 : weighed ? .07 + .93 * minds.reduce((all, [, , grid]) => all + step(String(grid), p.kind), 0) / 3 / minds.length : .5;
    }
    if (still || !gl) { for (const p of pairs) p.shine = p.want; frame(performance.now(), true); }
    wake();
  }
  const facts = () => ({ pairs: pairs.length, open, weighed, focus, tables: tables.length, drawn: gl ? "WebGL2" : "still", grade, drawings, cost, rate: usual ? Math.round(1000 / usual) : 0 });

  /* ---- where things are ---- */
  function orbit(i, turn) {
    const [lean, way] = TILT[i], r = 1.52 + .19 * i, x = r * Math.cos(turn), z = r * Math.sin(turn);
    // A circle, leaned over about a level axis that points the way `way`.
    const along = x * Math.cos(way) + z * Math.sin(way), across = -x * Math.sin(way) + z * Math.cos(way);
    return [along * Math.cos(way) - across * Math.cos(lean) * Math.sin(way), across * Math.sin(lean), along * Math.sin(way) + across * Math.cos(lean) * Math.cos(way)];
  }
  const seatAt = (i, seat, time) => orbit(i, seat * Math.PI / 3 + time * (i % 2 ? -.05 : .06) + i);
  const screen = () => { const wide = canvas.width / canvas.height; return { wide, pitch: .17 + tilt, lift: wide < 1 ? .02 : .16, far: wide < 1 ? FAR * 1.25 : FAR, aside: wide > 1.5 ? .3 : 0 }; };

  /* ---- drawing ---- */
  function lay(time) {
    const { dust, wire } = tools;
    let n = 0;
    const put = (p, tone, shine, size) => { if (n < dust.data.length / dust.wide) dust.data.set([p[0], p[1], p[2], tone[0], tone[1], tone[2], shine, size], n++ * dust.wide); };
    const since = time - ring.from, flash = since < 1 ? 1 - since : 0;
    for (const p of pairs) put(p.at, p.tone, p.shine * (1 + flash * .4), 5 + 5 * p.shine);
    tables.forEach((t, i) => { for (const s of t.seats) put(seatAt(i, s.seat, time), s.ours ? ICE : s.in ? CYAN : DIM, s.in ? 1 : .4, (s.ours ? 26 : 20) * s.size); });
    for (const s of sparks) {
      const i = tables.findIndex(t => t.bot === s.bot), part = (time - s.from) / 1.1;
      if (i < 0 || part < 0 || part > 1) continue;
      const from = seatAt(i, s.seat, time), length = Math.hypot(...from);
      for (let k = 0; k < TRAIL; k++) {
        const x = part * 1.12 - k * .014; if (x < 0 || x > 1) continue;
        // To the skin of the sphere, not into it.
        const e = x * x * (3 - 2 * x), scale = 1 - e * (1 - 1.02 / length);
        put(from.map((v, a) => v * scale + (a === 1 ? Math.sin(x * Math.PI) * .22 : 0)), s.tone, (1 - k / TRAIL) * .9, 13 * s.size * (1 - k / TRAIL * .7));
      }
    }
    sparks = sparks.filter(s => time - s.from < 1.2);
    dust.count = n; dust.send();
    // The rings stand still: built again only when a table comes or goes, or another is looked at.
    const now = tables.map(t => t.bot === focus).join();
    if (now === ringed) return;
    ringed = now;
    let m = 0;
    const line = (p, tone, shine) => wire.data.set([p[0], p[1], p[2], tone[0], tone[1], tone[2], shine], m++ * wire.wide);
    tables.forEach((t, i) => {
      const main = t.bot === focus;
      for (let k = 0; k < 96; k++) for (const at of [k, k + 1]) line(orbit(i, at * Math.PI / 48), main ? CYAN : BLUE, main ? .5 : .2);
    });
    wire.count = m; wire.send();
  }
  function paint(time) {
    const { wide, pitch, lift, far, aside } = screen(), view = look(yaw + push, pitch, far, wide, lift, aside), { sky, dust, wire } = tools;
    const level = (1.9 * FLOOR * Math.cos(pitch) / (far - FLOOR * Math.sin(pitch)) + lift) * .5 + .5, since = time - ring.from;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(sky.made);
    gl.uniform2f(sky.at.size, canvas.width, canvas.height);
    gl.uniform1f(sky.at.time, time); gl.uniform1f(sky.at.level, level); gl.uniform1f(sky.at.aside, aside); gl.uniform1f(sky.at.pulse, since < 2.4 ? since / 2.4 : 0); gl.uniform3fv(sky.at.tone, ring.tone);
    sky.all.draw(gl.TRIANGLES);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (const water of [0]) {
      gl.useProgram(wire.made); gl.uniformMatrix4fv(wire.at.view, false, view); gl.uniform1f(wire.at.water, water); gl.uniform1f(wire.at.time, time); wire.draw(gl.LINES);
      gl.useProgram(dust.made); gl.uniformMatrix4fv(dust.at.view, false, view); gl.uniform1f(dust.at.water, water); gl.uniform1f(dust.at.time, time); gl.uniform1f(dust.at.eye, far); gl.uniform1f(dust.at.scale, canvas.height / 118); dust.draw(gl.POINTS);
    }
  }
  // The same picture without a graphics card: every point once, no movement.
  function sketch() {
    const { wide, pitch, lift, far, aside } = screen(), m = look(yaw + push, pitch, far, wide, lift, aside), w = canvas.width, h = canvas.height, c = flat;
    const at = ([x, y, z]) => { const v = m[3] * x + m[7] * y + m[11] * z + m[15]; return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / v * .5 + .5) * w, (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / v * .5) * h, v]; };
    const floor = Math.min(.95 * h, Math.max(.05 * h, at([0, 0, 0])[1])), air = c.createLinearGradient(0, 0, 0, h), rgb = (t, a) => `rgb(${t.map(v => v * 255 | 0).join(" ")} / ${a.toFixed(2)})`;
    for (const [stop, tone] of [[0, "#04070d"], [floor / h, "#0a1a26"], [1, "#04070d"]]) air.addColorStop(stop, tone);
    c.globalCompositeOperation = "source-over"; c.fillStyle = air; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "lighter";
    const dot = (p, tone, shine, size) => { const [x, y, v] = at(p), near = Math.min(1, Math.max(0, (far + 1.6 - v) / 3.2)); c.fillStyle = rgb(tone, shine * (.22 + .78 * near)); c.beginPath(); c.arc(x, y, size * h / 1500 * (.6 + .6 * near), 0, 7); c.fill(); };
    tables.forEach((t, i) => {
      c.strokeStyle = rgb(t.bot === focus ? CYAN : BLUE, t.bot === focus ? .55 : .25); c.lineWidth = Math.max(1, h / 480); c.beginPath();
      for (let k = 0; k <= 96; k++) { const [x, y] = at(orbit(i, k * Math.PI / 48)); if (k) c.lineTo(x, y); else c.moveTo(x, y); }
      c.stroke();
    });
    for (const p of pairs) dot(p.at, p.tone, p.shine, 2 + 3 * p.shine);
    tables.forEach((t, i) => { for (const s of t.seats) dot(seatAt(i, s.seat, 0), s.ours ? ICE : s.in ? CYAN : DIM, s.in ? 1 : .4, 13 * s.size); });
  }

  /* ---- the clockwork ---- */
  // Twice the screen's own dots are kept for those who ask for the best.
  // HD: keep up to the screen's full device pixel ratio when quality is max.
  const fine = () => grade === "max" ? Math.min(quality === "max" ? 3 : 2, devicePixelRatio) : 1;
  function fit() {
    const box = canvas.getBoundingClientRect(), k = gl ? fine() : Math.min(3, devicePixelRatio), w = Math.round(box.width * k), h = Math.round(box.height * k);
    if (!w || !h) return false;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return true;
  }
  function frame(now, once = false) {
    if (!canvas || !fit()) return;
    const time = now / 1000, step = Math.min(.1, (now - last) / 1000), from = performance.now();
    if (!once) {
      yaw += step * .07; tilt += (wantTilt - tilt) * Math.min(1, step * 4);
      for (const p of pairs) p.shine += (p.want - p.shine) * Math.min(1, step * 3.5);
    }
    drawings++;
    if (gl) { lay(time); paint(time); } else sketch();
    cost += (performance.now() - from - cost) * .1;
    // Too slow for this computer: fewer pixels, and if that is not enough a still picture.
    if (!once && last && ++frames > 20) {
      slow.push(now - last);
      if (slow.length === 40) {
        usual = slow.sort((a, b) => a - b)[20];
        slow = [];
        if (usual > 45 && quality === "auto") { if (grade === "max") grade = "balanced"; else { grade = "light"; begin(); return; } }
      }
    }
    last = now;
  }
  function turn(now) {
    if (!running) return;
    if (!canvas.offsetWidth) { running = false; return; }
    // Thirty pictures a second are enough for a slow turn, and half the work of sixty.
    if (now - last > 30) frame(now);
    if (running) requestAnimationFrame(turn);
  }
  function wake() {
    const should = !!(gl && canvas && seen && !still && !document.hidden);
    if (should === running) return;
    running = should;
    if (running) { last = 0; frames = 0; slow = []; requestAnimationFrame(now => { last = now; turn(now); }); }
  }
  // Watches the canvas itself, so moving it between Home and the command centre keeps it drawn.
  function watch() {
    sight?.disconnect(); fitter?.disconnect();
    sight = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; wake(); });
    fitter = new ResizeObserver(() => {
      if (running) return;
      // Only an actual pixel-size change needs a still frame; observing again must not redraw.
      const box = canvas.getBoundingClientRect(), k = gl ? fine() : Math.min(3, devicePixelRatio);
      const w = Math.round(box.width * k), h = Math.round(box.height * k);
      if (!w || !h || (canvas.width === w && canvas.height === h)) return;
      frame(performance.now(), true);
    });
    sight.observe(canvas); fitter.observe(canvas);
  }
  // A canvas keeps the kind of drawing it began with, so a change of kind takes a new one.
  function begin() {
    running = false;
    if (gl && !gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh); canvas = fresh; gl = flat = tools = null; ringed = "";
    if (grade !== "light") {
      gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
      const sky = gl && shader(gl, SHADERS.sky), dust = gl && shader(gl, SHADERS.dust), wire = gl && shader(gl, SHADERS.wire);
      if (sky && dust && wire) {
        const all = points(gl, sky, [["place", 2]], 3);
        all.data.set([-1, -1, 3, -1, -1, 3]); all.count = 3; all.send();
        tools = {
          sky: { ...sky, all }, dust: Object.assign(points(gl, dust, [["place", 3], ["tone", 3], ["shine", 1], ["size", 1]], pairs.length + 40 + MOST * TRAIL), dust),
          wire: Object.assign(points(gl, wire, [["place", 3], ["tone", 3], ["shine", 1]], TILT.length * 192), wire),
        };
        canvas.addEventListener("webglcontextlost", event => {
          if (event.currentTarget !== canvas) return;
          event.preventDefault(); grade = "light"; begin();
        }, { once: true });
      } else {
        gl = null; grade = "light";
        const next = canvas.cloneNode(false); canvas.replaceWith(next); canvas = next;
      }
    }
    if (!gl) flat = canvas.getContext("2d");
    canvas.dataset.drawn = gl ? "gl" : "still";
    hold();
    watch();
    for (const p of pairs) p.shine = p.want;
    frame(performance.now(), true);
    wake();
  }
  // Turning it by hand: sideways with a finger or the mouse, so the page still scrolls; with the arrow keys too.
  function hold() {
    let at = null;
    canvas.addEventListener("pointerdown", event => { at = event.clientX; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener("pointermove", event => {
      if (event.pointerType === "mouse") wantTilt = (event.offsetY / canvas.clientHeight - .5) * .16;
      if (at === null) return;
      push += (event.clientX - at) * .006; at = event.clientX;
      if (!running) frame(performance.now(), true);
    });
    for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { at = null; });
    canvas.addEventListener("pointerleave", () => { wantTilt = 0; });
    canvas.addEventListener("keydown", event => {
      const by = { ArrowLeft: -.15, ArrowRight: .15 }[event.key];
      if (!by) return;
      event.preventDefault(); push += by;
      if (!running) frame(performance.now(), true);
    });
  }
  function start(node, how) {
    canvas = node;
    set(how);
    document.addEventListener("visibilitychange", wake);
  }
  function set({ quality: q, still: s }) {
    quality = q; still = s;
    grade = q === "auto" ? "max" : q;
    if (canvas) begin();
  }
  return { start, tell, set, facts };
})();
