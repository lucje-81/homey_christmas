'use strict';

const COLOR_SETTLE_MS = 250;

/**
 * A running effect on a set of lamps. The effect loop uses the helpers below;
 * every wait is cancellable, so a stop takes effect immediately.
 */
class EffectRun {

  constructor(manager, {
    id, name, label, deviceIds, devices, params,
  }) {
    this.manager = manager;
    this.app = manager.app;
    this.id = id;
    this.name = name;
    this.label = label;
    this.deviceIds = deviceIds; // mutable: lamps can be removed while running
    this.devices = devices; // deviceId -> homey-api device object (snapshot)
    this.params = params;
    this.token = { cancelled: false };
    this.wakers = new Set();
    this.startedAt = Date.now();
    this.lastDim = {}; // deviceId -> last dim level sent by the effect
    this.wantOn = new Set(); // lamps this effect switched on (until it switches them off)
  }

  get cancelled() {
    return this.token.cancelled;
  }

  cancel() {
    this.token.cancelled = true;
    for (const w of this.wakers) w();
    this.wakers.clear();
  }

  sleep(ms) {
    return new Promise((resolve) => {
      if (this.cancelled || ms <= 0) return resolve();
      let timer = null;
      const done = () => {
        if (timer) clearTimeout(timer);
        this.wakers.delete(done);
        resolve();
      };
      timer = setTimeout(done, ms);
      this.wakers.add(done);
    });
  }

  /** Wait until all queued commands of this effect have actually been sent (or the effect stops). */
  flush() {
    if (this.cancelled) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { this.wakers.delete(done); resolve(); };
      this.wakers.add(done);
      Promise.all(this.deviceIds.map((id) => this.ctl(id).idle())).then(done);
    });
  }

  has(deviceId, cap) {
    const d = this.devices[deviceId];
    return !!(d && Array.isArray(d.capabilities) && d.capabilities.includes(cap));
  }

  ctl(deviceId) {
    return this.manager.controller(deviceId);
  }

  /**
   * Apply a state to one lamp. state = { onoff, dim, color: {hue,saturation}|{warm:true} }
   */
  apply(deviceId, state, duration = 0) {
    if (this.cancelled) return;
    const c = this.ctl(deviceId);
    const t = this.token;
    if (c.coolingDown) return; // paused lamp: it rejoins after the cooldown

    // A lamp that was paused, or whose "on" never got through, is switched on again
    // (at the effect's level) with the next command instead of staying dark all evening.
    const missedOn = this.wantOn.has(deviceId) && c.known.onoff !== true && state.onoff === undefined;
    if ((c.needsWake || missedOn) && state.onoff !== false) {
      c.needsWake = false;
      state = { ...state, onoff: true };
      if (typeof state.dim !== 'number') {
        const d = this.lastDim[deviceId];
        if (typeof d === 'number') state.dim = d;
      }
    }

    // Switch on first: many Zigbee lamps ignore or do not answer colour commands while off.
    if (state.onoff === true) {
      this.wantOn.add(deviceId);
      c.set('onoff', true, 0, t);
    }

    if (state.color) {
      if (state.color.warm) {
        if (this.has(deviceId, 'light_temperature')) {
          if (this.has(deviceId, 'light_mode')) c.set('light_mode', 'temperature', 0, t);
          c.set('light_temperature', 1, duration, t);
        } else if (this.has(deviceId, 'light_saturation')) {
          c.set('light_hue', 0.08, duration, t);
          c.set('light_saturation', 0.6, duration, t);
        }
      } else if (this.has(deviceId, 'light_hue')) {
        c.set('light_hue', state.color.hue, duration, t);
        if (this.has(deviceId, 'light_saturation')) c.set('light_saturation', state.color.saturation, duration, t);
      }
    }

    if (typeof state.dim === 'number') {
      this.lastDim[deviceId] = state.dim;
      if (this.has(deviceId, 'dim')) {
        c.set('dim', clamp(state.dim), duration, t);
      } else if (this.has(deviceId, 'onoff') && state.onoff === undefined) {
        // lamp/socket without dimming: treat low as off, high as on
        c.set('onoff', state.dim > 0.3, 0, t);
      }
    }

    if (state.onoff === false) {
      this.wantOn.delete(deviceId);
      c.set('onoff', false, 0, t);
    }
  }

  applyAll(fn, duration = 0) {
    this.deviceIds.forEach((id, i) => {
      const s = fn(i, id);
      if (s) this.apply(id, s, duration);
    });
  }

  /** Fade dim of all lamps to target (number, or fn(i,id)) over durationMs. */
  async fade(target, durationMs) {
    if (this.cancelled) return;
    const targetFor = (i, id) => (typeof target === 'function' ? target(i, id) : target);
    const settings = this.manager.settings();

    if (settings.fadeMode !== 'steps' || durationMs < settings.stepInterval * 2) {
      this.applyAll((i, id) => ({ dim: targetFor(i, id) }), durationMs);
      await this.flush(); // timing starts when the last lamp got its command
      await this.sleep(durationMs + 150);
      return;
    }

    // Software fade: send intermediate values
    const steps = Math.max(1, Math.round(durationMs / settings.stepInterval));
    const from = {};
    this.deviceIds.forEach((id, i) => {
      const k = this.ctl(id).known.dim;
      from[id] = typeof k === 'number' ? k : targetFor(i, id);
    });
    for (let s = 1; s <= steps; s++) {
      if (this.cancelled) return;
      const f = s / steps;
      const eased = 0.5 - Math.cos(Math.PI * f) / 2; // ease-in-out
      this.applyAll((i, id) => {
        const to = targetFor(i, id);
        const a = from[id] !== undefined ? from[id] : to;
        return { dim: a + (to - a) * eased };
      }, 0);
      const t = Date.now();
      await this.flush();
      await this.sleep(durationMs / steps - (Date.now() - t));
    }
  }

  async settle() {
    await this.flush();
    await this.sleep(COLOR_SETTLE_MS);
  }

}

function clamp(v) {
  return Math.min(1, Math.max(0.01, Math.round(v * 100) / 100));
}

module.exports = EffectRun;
