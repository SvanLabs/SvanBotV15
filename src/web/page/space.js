"use strict";
// Every opponent as a point of light in a room: right plays more hands, up raises more, back folds to more bets. The third direction is
// what the flat map can't show: two players who look alike there may be far apart here. Green lost chips at our tables, red won some;
// a larger point is seen in more hands, a white ring is at our tables now. Needs WebGL2; the flat map and the list hold the same.
const Space = (() => {
  const { SHADERS, shader, points, look } = Light;
  let canvas = null, gl = null, tools = null, players = [], yaw = -.62, pitch = .32, hold = null, over = -1, tell = () => {}, watch = null;
  const place = p => [p.x * 2.4 - 1.2, p.y * 2.4 - 1.2, 1.2 - p.z * 2.4];
  function view() { const wide = canvas.width / canvas.height; return look(yaw, pitch, wide < 1 ? 6.2 : 4.3, wide, .02, 0); }
  function begin(node, say, lost = () => {}) {
    tell = say;
    if (canvas === node && gl) return true;
    if (canvas === node) {
      // The context was lost: a fresh canvas gets a new one, without old listeners or state.
      const fresh = node.cloneNode(false);
      node.replaceWith(fresh);
      canvas = fresh;
    } else {
      canvas = node;
    }
    gl = null; tools = null; over = -1; hold = null;
    gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
    const dust = gl && shader(gl, SHADERS.dust), wire = gl && shader(gl, SHADERS.wire);
    if (!dust || !wire) { gl = null; return false; }
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); gl = null; tools = null; lost(); });
    tools = { dust: Object.assign(points(gl, dust, [["place", 3], ["tone", 3], ["shine", 1], ["size", 1]], 4000), dust), wire: Object.assign(points(gl, wire, [["place", 3], ["tone", 3], ["shine", 1]], 4000), wire) };
    canvas.addEventListener("pointerdown", e => { hold = [e.clientX, e.clientY, 0]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", e => {
      if (hold) { const dx = e.clientX - hold[0], dy = e.clientY - hold[1]; hold = [e.clientX, e.clientY, hold[2] + Math.abs(dx) + Math.abs(dy)]; yaw += dx * .008; pitch = Math.min(1.2, Math.max(-.2, pitch + dy * .006)); paint(); }
      else find(e.offsetX, e.offsetY);
    });
    canvas.addEventListener("pointerup", e => { const still = hold && hold[2] < 6; hold = null; if (still) { find(e.offsetX, e.offsetY); if (over >= 0) canvas.dispatchEvent(new CustomEvent("choose", { detail: players[over].name, bubbles: true })); } });
    canvas.addEventListener("pointercancel", () => { hold = null; });
    canvas.addEventListener("pointerleave", () => { if (!hold) { over = -1; tell(null); paint(); } });
    canvas.addEventListener("keydown", e => {
      const turn = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08] }[e.key];
      if (!turn) return;
      e.preventDefault(); yaw += turn[0]; pitch = Math.min(1.2, Math.max(-.2, pitch + turn[1])); paint();
    });
    watch?.disconnect();
    watch = new ResizeObserver(paint); watch.observe(canvas);
    return true;
  }
  function find(x, y) {
    const m = view(), w = canvas.clientWidth, h = canvas.clientHeight; let best = 22, at = -1;
    players.forEach((p, i) => {
      const [a, b, c] = place(p), v = m[3] * a + m[7] * b + m[11] * c + m[15], px = ((m[0] * a + m[4] * b + m[8] * c + m[12]) / v * .5 + .5) * w, py = (.5 - (m[1] * a + m[5] * b + m[9] * c + m[13]) / v * .5) * h, d = Math.hypot(px - x, py - y);
      if (d < best) { best = d; at = i; }
    });
    if (at === over) return;
    over = at; tell(at < 0 ? null : players[at]); paint();
  }
  // Drawn when something changes, never on its own.
  function paint() {
    if (!gl || !canvas.clientWidth) return;
    const k = Math.min(3, devicePixelRatio); canvas.width = Math.round(canvas.clientWidth * k); canvas.height = Math.round(canvas.clientHeight * k);
    const m = view(), { dust, wire } = tools; let n = 0, l = 0;
    const put = (p, tone, shine, size) => dust.data.set([...p, ...tone, shine, size], n++ * dust.wide), line = (a, b, tone, shine) => { for (const p of [a, b]) wire.data.set([...p, ...tone, shine], l++ * wire.wide); };
    const pale = [.45, .64, .84];
    for (let i = 0; i <= 5; i++) {
      const v = -1.2 + i * .48, edge = i === 0 || i === 5 ? .28 : .16;
      line([v, -1.2, -1.2], [v, -1.2, 1.2], pale, edge); line([-1.2, -1.2, v], [1.2, -1.2, v], pale, edge);
      line([v, -1.2, -1.2], [v, 1.2, -1.2], pale, i === 0 || i === 5 ? .14 : .07); line([-1.2, v, -1.2], [1.2, v, -1.2], pale, i === 0 || i === 5 ? .14 : .07);
    }
    players.slice(0, 1200).forEach((p, i) => {
      const at = place(p), tone = p.net > 0 ? [1, .38, .46] : p.net < 0 ? [.25, .92, .62] : [.6, .7, .85];
      // A thread down to the floor says where it stands.
      line(at, [at[0], -1.2, at[2]], tone, i === over ? .95 : .14);
      put(at, i === over ? [1, 1, 1] : tone, i === over ? 1 : .95, (14 + 26 * p.size) * (i === over ? 1.4 : 1));
      if (i === over) put(at, [.85, .97, 1], .55, 48 * (.55 + p.size));
      if (p.here) put(at, [.85, .97, 1], .78, 56 * (.4 + p.size));
    });
    dust.count = n; dust.send(); wire.count = l; wire.send();
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(.03, .043, .066, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(wire.made); gl.uniformMatrix4fv(wire.at.view, false, m); gl.uniform1f(wire.at.water, 0); wire.draw(gl.LINES);
    gl.useProgram(dust.made); gl.uniformMatrix4fv(dust.at.view, false, m); gl.uniform1f(dust.at.water, 0); gl.uniform1f(dust.at.eye, m[15]); gl.uniform1f(dust.at.scale, canvas.height / 118); dust.draw(gl.POINTS);
  }
  return { begin, show(list) { players = list; over = -1; paint(); }, paint };
})();
