'use strict';

const DeviceController = require('./DeviceController');
const EffectRun = require('./EffectRun');
const effects = require('./effects');

const STATE_CAPS = ['onoff', 'dim', 'light_hue', 'light_saturation', 'light_temperature', 'light_mode'];

class EffectManager {

  constructor(app) {
    this.app = app;
    this.controllers = new Map(); // deviceId -> DeviceController
    this.runs = new Map(); // runId -> EffectRun
    this.deviceRun = new Map(); // deviceId -> runId
    this.saved = new Map(); // deviceId -> state before the first effect
    this.watchers = new Map(); // deviceId -> capability instance (external off detection)
    this.nextId = 1;
    this.queue = Promise.resolve();
    this.nextSlot = 0;
  }

  /**
   * App-wide pacing: commands to different lamps are spread out by `stagger` ms,
   * so a zone never fires a burst of simultaneous commands at Homey / the Wi-Fi network.
   */
  async acquireSlot(shouldAbort = () => false) {
    const stagger = this.settings().stagger;
    if (stagger <= 0) return;
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + stagger;
    // wait in small steps, so a stop does not have to wait for slots of cancelled commands
    while (Date.now() < slot && !shouldAbort()) {
      await new Promise((r) => setTimeout(r, Math.min(50, slot - Date.now())));
    }
  }

  /** Run start/stop operations one after another, so simultaneous flows can't interfere. */
  serial(fn) {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  settings() {
    const s = this.app.homey.settings;
    const stepInterval = Number(s.get('stepInterval'));
    const minGap = Number(s.get('minGap'));
    const fadeMode = s.get('fadeMode') || 'native';
    const stagger = Number(s.get('stagger'));
    return {
      stagger: s.get('stagger') !== null && s.get('stagger') !== undefined && stagger >= 0 ? stagger : 200,
      fadeMode,
      sendDuration: fadeMode !== 'steps',
      minGap: minGap >= 0 && s.get('minGap') !== null && s.get('minGap') !== undefined ? minGap : 300,
      stepInterval: stepInterval >= 150 ? stepInterval : 400,
      verifyOff: s.get('verifyOff') !== false,
      externalOffStops: s.get('externalOffStops') !== false,
    };
  }

  controller(deviceId, name) {
    if (!this.controllers.has(deviceId)) {
      this.controllers.set(deviceId, new DeviceController(this.app, deviceId, name));
    }
    const c = this.controllers.get(deviceId);
    if (name) c.name = name;
    return c;
  }

  /** Called by a controller when its lamp keeps failing: take it out of its effect. */
  onDeviceFailing(id) {
    if (!this.deviceRun.has(id)) return;
    this.serial(() => this.releaseDevices([id], 'keep')).then(() => {
      this.saved.delete(id);
      this._unwatch(id);
    });
  }

  isRunning(deviceIds) {
    return deviceIds.some((id) => this.deviceRun.has(id));
  }

  status() {
    return [...this.runs.values()].map((r) => ({
      id: r.id,
      effect: r.label ? `${r.name} · ${r.label}` : r.name,
      lights: r.deviceIds.map((id) => (r.devices[id] && r.devices[id].name) || id),
      since: new Date(r.startedAt).toISOString(),
    }));
  }

  /**
   * Start an effect. Lamps that are already running another effect are taken over
   * (their original state is kept, so "restore" still goes back to before the first effect).
   */
  start(...args) {
    return this.serial(() => this._start(...args));
  }

  async _start(name, devices, params, afterFinish = 'restore', label = null) {
    const deviceIds = devices.map((d) => d.id);
    if (deviceIds.length === 0) throw new Error(this.app.homey.__('err.noLights'));
    if (!effects[name]) throw new Error(this.app.homey.__('err.unknownEffect', { name }));

    // take over lamps from other runs
    await this.releaseDevices(deviceIds, 'keep');

    // remember the original state (only if not already saved from a previous effect)
    for (const d of devices) {
      this.controller(d.id, d.name);
      if (!this.saved.has(d.id)) this.saved.set(d.id, readState(d));
    }

    const devMap = {};
    devices.forEach((d) => { devMap[d.id] = d; });
    const run = new EffectRun(this, {
      id: this.nextId++, name, label, deviceIds: [...deviceIds], devices: devMap, params,
    });
    this.runs.set(run.id, run);
    deviceIds.forEach((id) => this.deviceRun.set(id, run.id));
    deviceIds.forEach((id) => this._watch(id));

    this.app.log(this.app.homey.__('log.start', { effect: name, id: run.id, n: deviceIds.length }));

    // run the loop in the background
    effects[name](run, params)
      .catch((err) => this.app.error(this.app.homey.__('log.crashed', { effect: name, id: run.id }), err))
      .then(async () => {
        if (!this.runs.has(run.id)) return; // was stopped from outside
        // finite effect finished by itself (e.g. blink N times)
        const action = afterFinish === 'on' ? 'keep' : afterFinish;
        await this.stopDevices([...run.deviceIds], action);
      });

    return run;
  }

  /** Stop effects on these lamps (only these lamps; other lamps in the same effect continue). */
  stopDevices(...args) {
    return this.serial(() => this._stopDevices(...args));
  }

  async _stopDevices(deviceIds, after = 'off') {
    const affected = deviceIds.filter((id) => this.deviceRun.has(id));
    await this.releaseDevices(affected, after);
    // lamps that were not running anything: still honour "off" so the card is predictable
    if (after === 'off') {
      const idle = deviceIds.filter((id) => !affected.includes(id));
      await Promise.all(idle.map((id) => this._turnOff(id)));
    }
  }

  stopAll(after = 'off') {
    return this.serial(() => this.releaseDevices([...this.deviceRun.keys()], after));
  }

  async releaseDevices(deviceIds, after) {
    if (deviceIds.length === 0) return;

    // 1. detach lamps from their run (cancel the run if it has no lamps left)
    for (const id of deviceIds) {
      const runId = this.deviceRun.get(id);
      if (runId === undefined) continue;
      const run = this.runs.get(runId);
      this.deviceRun.delete(id);
      if (!run) continue;
      run.deviceIds = run.deviceIds.filter((d) => d !== id);
      this.controller(id).dropToken(run.token);
      if (run.deviceIds.length === 0) {
        run.cancel();
        if (this.runs.size <= 1) this.nextSlot = 0; // no effect left: forget reserved slots
        this.runs.delete(run.id);
        this.app.log(this.app.homey.__('log.stopped', { effect: run.name, id: run.id }));
      }
    }

    // 2. wait until any command that is already in flight has finished
    await Promise.all(deviceIds.map((id) => this.controller(id).idle()));

    // 3. final action
    if (after === 'keep') return; // keep saved state: another effect may follow
    await Promise.all(deviceIds.map(async (id) => {
      this._unwatch(id);
      const saved = this.saved.get(id);
      this.saved.delete(id);
      if (after === 'restore' && saved) await this._restore(id, saved);
      else if (after === 'off') await this._turnOff(id);
    }));
  }

  async _turnOff(id) {
    const c = this.controller(id);
    await c.setAndWait('onoff', false);
    if (this.settings().verifyOff) this._verify(id, false);
  }

  async _restore(id, s) {
    const c = this.controller(id);
    if (!s.onoff) {
      await this._turnOff(id);
      return;
    }
    if (typeof s.dim === 'number') c.set('dim', s.dim, 0, null);
    if (s.light_mode === 'temperature' && typeof s.light_temperature === 'number') {
      c.set('light_mode', 'temperature', 0, null);
      c.set('light_temperature', s.light_temperature, 0, null);
    } else {
      if (typeof s.light_hue === 'number') c.set('light_hue', s.light_hue, 0, null);
      if (typeof s.light_saturation === 'number') c.set('light_saturation', s.light_saturation, 0, null);
    }
    c.set('onoff', true, 0, null);
    await c.idle();
  }

  /**
   * Some lamps miss a command now and then (especially outdoors / far from Homey).
   * Read back the real state and resend a few times if it does not match.
   */
  async _verify(id, expectedOn, attempt = 1) {
    await new Promise((r) => setTimeout(r, 2000 * attempt));
    if (this.deviceRun.has(id)) return; // a new effect took over in the meantime
    try {
      const device = await this.app.api.devices.getDevice({ id });
      const v = device.capabilitiesObj && device.capabilitiesObj.onoff && device.capabilitiesObj.onoff.value;
      if (v !== expectedOn && attempt <= 3) {
        this.app.log(this.app.homey.__('log.stillOn', {
          name: device.name, state: this.app.homey.__(v ? 'log.on' : 'log.off'), attempt,
        }));
        await this.controller(id).setAndWait('onoff', expectedOn);
        this._verify(id, expectedOn, attempt + 1);
      }
    } catch (err) {
      this.app.log(this.app.homey.__('log.verifyFailed', { id, error: err.message }));
    }
  }

  /** Stop the effect when someone turns the lamp off another way (switch, app, other flow). */
  async _watch(id) {
    if (!this.settings().externalOffStops || this.watchers.has(id)) return;
    this.watchers.set(id, null); // placeholder against double registration
    try {
      const device = await this.app.api.devices.getDevice({ id });
      if (!this.watchers.has(id)) return;
      const instance = device.makeCapabilityInstance('onoff', (value) => {
        if (value !== false || !this.deviceRun.has(id)) return;
        const c = this.controller(id);
        // Lamps (especially Matter / Wi-Fi) report their state with a delay, so an "off" report
        // can arrive after we already switched the lamp on again. Treat any off report within
        // 15 s of our own "off" command as our own.
        const ownOff = Date.now() - (c.lastOffRequestedAt || 0) < 15000;
        if (ownOff) return;
        this.app.log(this.app.homey.__('log.externalOff', { name: device.name }));
        this.serial(() => this.releaseDevices([id], 'keep')).then(() => {
          this.saved.delete(id);
          this._unwatch(id);
        });
      });
      this.watchers.set(id, instance);
    } catch (err) {
      this.watchers.delete(id);
      this.app.log(this.app.homey.__('log.watchUnavailable', { id, error: err.message }));
    }
  }

  _unwatch(id) {
    const inst = this.watchers.get(id);
    this.watchers.delete(id);
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignore */ }
    }
  }

}

function readState(device) {
  const out = {};
  const obj = device.capabilitiesObj || {};
  for (const cap of STATE_CAPS) {
    if (obj[cap] && obj[cap].value !== undefined && obj[cap].value !== null) out[cap] = obj[cap].value;
  }
  if (out.onoff === undefined) out.onoff = false;
  return out;
}

module.exports = EffectManager;
