"use strict";
// Quiet tones, off until somebody turns them on: a hand won, a hand lost, a bot that stopped playing. Made here, no files. What a tone
// says always stands on the page too.
const Sound = (() => {
  let air = null, before = new Map();
  const on = () => look_.now.sound === "on";
  function tone(steps) {
    if (!on() || document.hidden) return;
    if (!air) {
      try { air = new AudioContext(); } catch { return; }
    }
    if (air.state === "suspended") air.resume().catch(() => {});
    const loud = air.createGain(); loud.gain.value = look_.volume() * .25; loud.connect(air.destination);
    steps.forEach(([pitch, at, length]) => {
      const wave = air.createOscillator(), swell = air.createGain(), from = air.currentTime + at;
      wave.type = "sine"; wave.frequency.value = pitch;
      swell.gain.setValueAtTime(0, from); swell.gain.linearRampToValueAtTime(1, from + .02); swell.gain.exponentialRampToValueAtTime(.001, from + length);
      wave.connect(swell).connect(loud); wave.start(from); wave.stop(from + length);
    });
  }
  const WON = [[523, 0, .5], [784, .09, .7]], LOST = [[330, 0, .6]], AWAY = [[440, 0, .35], [349, .22, .7]];
  function hear(bots) {
    for (const b of bots) {
      const old = before.get(b.bot), now = { hand: b.hand, over: !!b.result, away: b.state === "offline" && !!b.trouble && !resting(b) };
      if (old && now.over && !(old.over && old.hand === now.hand) && Math.abs(b.result.net ?? 0) >= 50 * (b.bb || 20)) tone(b.result.net > 0 ? WON : LOST);
      if (old && now.away && !old.away) tone(AWAY);
      before.set(b.bot, now);
    }
  }
  return { hear, sample: () => tone(WON) };
})();
