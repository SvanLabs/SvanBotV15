"use strict";
// How the page looks, kept in this browser and set before anything is drawn: no flash of another look.
//   theme   night, olive, day, contrast
//   scene   auto (by what this computer manages), max, balanced, light (a still picture)
//   motion  auto (as the system asks), off
//   table   space, flat
//   sound   off, on; and how loud, 0 to 1
const LOOKS = { theme: ["night", "olive", "day", "contrast"], scene: ["auto", "max", "balanced", "light"], motion: ["auto", "off"], table: ["space", "flat"], sound: ["off", "on"] };
const look_ = (() => {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem("look") ?? "{}") ?? {}; } catch { /* private window: as usual */ }
  const first = { theme: matchMedia("(prefers-contrast: more)").matches ? "contrast" : "night", scene: "auto", motion: "auto", table: "space", sound: "off" };
  const now = Object.fromEntries(Object.entries(LOOKS).map(([what, ways]) => [what, ways.includes(kept[what]) ? kept[what] : first[what]]));
  const show = () => {
    for (const [what, way] of Object.entries(now)) document.documentElement.dataset[what] = way;
    document.querySelector("meta[name=theme-color]")?.setAttribute("content", { night: "#070a10", olive: "#14170f", day: "#f7fafc", contrast: "#000000" }[now.theme]);
  };
  show();
  let loud = Math.min(1, Math.max(0, Number(kept.volume ?? .5) || 0));
  const keep = () => { try { localStorage.setItem("look", JSON.stringify({ ...now, volume: loud })); } catch { /* not remembered */ } };
  return {
    now,
    volume(to) { if (to !== undefined) { loud = to; keep(); } return loud; },
    set(what, way) {
      now[what] = way;
      keep();
      show();
    },
    reset() { for (const [what, way] of Object.entries(first)) now[what] = way; loud = .5; try { localStorage.removeItem("look"); } catch { /* nothing kept */ } show(); },
  };
})();
