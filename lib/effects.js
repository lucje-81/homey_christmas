'use strict';

/*
 * Effect loops. Each receives an EffectRun and returns when cancelled
 * (or, for finite effects, when done). They never touch lamps directly;
 * everything goes through run.apply / run.fade so stops are clean.
 */

const s2ms = (s) => Math.max(0, Number(s) || 0) * 1000;

/** Colour per lamp: in "alternate" mode lamp i is shifted by i positions. */
function colorAt(colors, step, i, mode) {
  const n = colors.length;
  const idx = mode === 'alternate' ? (step + i) % n : step % n;
  return colors[idx];
}

async function colorCycleViaDark(run, { colors, fade, hold, min, max, mode }) {
  let step = 0;
  // start dark in the first colour
  run.applyAll((i) => ({ color: colorAt(colors, step, i, mode), onoff: true, dim: min }), 0);
  await run.settle();

  while (!run.cancelled) {
    await run.fade(max, fade);
    await run.sleep(hold);
    if (run.cancelled) break;
    await run.fade(min, fade);
    if (run.cancelled) break;
    step += 1;
    run.applyAll((i) => ({ color: colorAt(colors, step, i, mode) }), 0);
    await run.settle();
  }
}

async function colorCycleDirect(run, { colors, fade, hold, dim, mode }) {
  let step = 0;
  run.applyAll((i) => ({ color: colorAt(colors, step, i, mode), onoff: true, dim }), 0);
  await run.sleep(Math.max(hold, 500));

  while (!run.cancelled) {
    step += 1;
    run.applyAll((i) => ({ color: colorAt(colors, step, i, mode) }), fade);
    await run.flush();
    await run.sleep(fade + hold);
  }
}

const effects = {

  async two_color(run, p) {
    await colorCycleViaDark(run, {
      colors: [p.color1, p.color2],
      fade: s2ms(p.fade),
      hold: s2ms(p.hold),
      min: Math.min(p.min, p.max),
      max: Math.max(p.min, p.max),
      mode: p.mode,
    });
  },

  async cycle(run, p) {
    const opts = {
      colors: p.colors,
      fade: s2ms(p.fade),
      hold: s2ms(p.hold),
      mode: p.mode,
    };
    if (p.style === 'direct') {
      await colorCycleDirect(run, { ...opts, dim: p.dim });
    } else {
      // "min" was added in v1.2.0; older flows don't have it yet
      const min = typeof p.min === 'number' ? p.min : 0.01;
      await colorCycleViaDark(run, { ...opts, min: Math.min(min, p.dim), max: Math.max(min, p.dim) });
    }
  },

  async breathe(run, p) {
    const min = Math.min(p.min, p.max);
    const max = Math.max(p.min, p.max);
    const fade = s2ms(p.fade);
    const hold = s2ms(p.hold);
    run.applyAll(() => ({ color: p.color, onoff: true }), 0);
    await run.settle();
    while (!run.cancelled) {
      await run.fade(max, fade);
      await run.sleep(hold);
      await run.fade(min, fade);
      await run.sleep(hold);
    }
  },

  async blink(run, p) {
    const count = Math.max(0, Math.round(Number(p.count) || 0));
    const on = Math.max(200, s2ms(p.on));
    const off = Math.max(200, s2ms(p.off));

    // set colour + brightness first, then go dark, so the first flash is already right
    run.applyAll(() => ({ color: p.color, dim: p.dim }), 0);
    run.applyAll(() => ({ onoff: false }), 0);
    await run.flush();
    await run.sleep(400);

    for (let n = 0; !run.cancelled && (count === 0 || n < count); n++) {
      run.applyAll(() => ({ onoff: true }), 0);
      await run.flush();
      await run.sleep(on);
      if (run.cancelled) break;
      run.applyAll(() => ({ onoff: false }), 0);
      await run.flush();
      await run.sleep(off);
    }
  },

  async random(run, p) {
    const interval = Math.max(500, s2ms(p.interval));
    const transition = Math.min(s2ms(p.transition), interval);
    const last = {};
    const pick = (prev) => {
      let h;
      let tries = 0;
      do {
        h = Math.random();
        tries++;
      } while (prev !== undefined && hueDistance(h, prev) < 0.15 && tries < 20);
      return h;
    };

    let first = true;
    while (!run.cancelled) {
      const shared = pick(last.shared);
      last.shared = shared;
      run.applyAll((i, id) => {
        const hue = p.mode === 'sync' ? shared : pick(last[id]);
        last[id] = hue;
        const state = { color: { hue, saturation: 1 } };
        if (first) Object.assign(state, { onoff: true, dim: p.dim });
        return state;
      }, first ? 0 : transition);
      first = false;
      const t = Date.now();
      await run.flush();
      await run.sleep(interval - (Date.now() - t));
    }
  },

};

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 1;
  return Math.min(d, 1 - d);
}

module.exports = effects;
