'use strict';

const COMMAND_TIMEOUT = 8000;
const FAIL_LIMIT = 2; // consecutive failures before the lamp is taken out of its effect
const COOLDOWN_MS = 60000; // after that, no effect commands to this lamp for a minute

/**
 * One controller per lamp. All commands to a lamp go through this queue:
 *  - only one command at a time is in flight per lamp, with a minimum pause between commands
 *  - a newer value for the same capability replaces an older one that was not sent yet
 *  - effect commands that would not change anything are skipped
 *  - if a lamp stops answering, it is taken out of its effect instead of being hammered
 *  - every command belongs to an effect "token"; cancelling the token drops its queued
 *    commands, so nothing from a stopped effect can arrive after the stop command.
 */
class DeviceController {

  constructor(app, deviceId, name) {
    this.app = app;
    this.deviceId = deviceId;
    this.name = name || deviceId;
    this.pending = new Map(); // capabilityId -> { value, duration, token }
    this.busy = false;
    this.idleWaiters = [];
    this.known = {}; // last value we successfully set, per capability
    this.lastSetAt = {}; // timestamps, per capability
    this.lastRequested = {}; // last value we tried to send, per capability
    this.lastSendEnd = 0;
    this.failures = 0;
    this.cooldownUntil = 0;
  }

  get coolingDown() {
    return Date.now() < this.cooldownUntil;
  }

  set(capabilityId, value, duration, token) {
    if (token && this.coolingDown) return; // lamp is struggling: no effect traffic
    this.pending.delete(capabilityId);
    this.pending.set(capabilityId, { value, duration, token });
    this._pump();
  }

  /** Drop all queued (not yet sent) commands belonging to a token. */
  dropToken(token) {
    for (const [cap, cmd] of this.pending) {
      if (cmd.token === token) this.pending.delete(cap);
    }
  }

  /** Resolves once the queue is empty and nothing is in flight. */
  idle(timeout) {
    if (!this.busy && this.pending.size === 0) return Promise.resolve();
    // allow for the command in flight, which may wait for a long transition
    if (timeout === undefined) timeout = (this.inflightTimeout || COMMAND_TIMEOUT) + 3000;
    return new Promise((resolve) => {
      const t = setTimeout(resolve, timeout);
      this.idleWaiters.push(() => { clearTimeout(t); resolve(); });
    });
  }

  async _pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.pending.size > 0) {
        const [cap, cmd] = this.pending.entries().next().value;
        if (cmd.token && (cmd.token.cancelled || this.coolingDown)) { this.pending.delete(cap); continue; }

        // Commands outside an effect (stop, restore, set colour) are urgent: no pacing.
        if (cmd.token) {
          // respect a minimum gap between two commands to the same lamp
          const gap = this.app.manager.settings().minGap;
          const wait = this.lastSendEnd + gap - Date.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          // wait for an app-wide slot; the value may still be updated while waiting
          await this.app.manager.acquireSlot(() => {
            const c = this.pending.get(cap);
            return !c || (c.token && c.token.cancelled) || [...this.pending.values()].some((x) => !x.token);
          });
        }
        const latest = this.pending.get(cap);
        if (!latest) continue; // dropped while waiting (effect stopped)
        this.pending.delete(cap);
        if (latest.token && (latest.token.cancelled || this.coolingDown)) continue;

        // Colour = hue + saturation. Many Zigbee lamps only show the right colour when both
        // arrive together (Homey converts them to the lamp's colour format as one command).
        const partner = { light_hue: 'light_saturation', light_saturation: 'light_hue' }[cap];
        const other = partner && this.pending.get(partner);
        if (other && !(other.token && other.token.cancelled)) {
          this.pending.delete(partner);
          await Promise.all([
            this._send(cap, latest.value, latest.duration, !!latest.token),
            this._send(partner, other.value, other.duration, !!other.token),
          ]);
          continue;
        }
        await this._send(cap, latest.value, latest.duration, !!latest.token);
      }
    } finally {
      this.busy = false;
      const waiters = this.idleWaiters.splice(0);
      waiters.forEach((w) => w());
    }
  }

  async _send(capabilityId, value, duration, fromEffect) {
    const settings = this.app.manager.settings();
    const args = { deviceId: this.deviceId, capabilityId, value };
    if (duration && duration > 0 && settings.sendDuration) args.opts = { duration: Math.round(duration) };
    this.lastSetAt[capabilityId] = Date.now();
    this.lastRequested[capabilityId] = value;
    if (capabilityId === 'onoff' && value === false) this.lastOffRequestedAt = Date.now();
    // Some lamps (e.g. Matter) only answer once a transition has finished: wait for that too.
    const timeout = COMMAND_TIMEOUT + (args.opts && args.opts.duration ? args.opts.duration : 0);
    this.inflightTimeout = timeout;
    let timer;
    try {
      await Promise.race([
        this.app.api.devices.setCapabilityValue(args),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(this.app.homey.__('err.timeout', { s: Math.round(timeout / 1000) }))), timeout);
        }),
      ]);
      this.known[capabilityId] = value;
      this.failures = 0;
    } catch (err) {
      delete this.known[capabilityId];
      this.failures += 1;
      const v = typeof value === 'number' ? value.toFixed(2) : value;
      this.app.log(this.app.homey.__('log.failed', {
        name: this.name, cap: capabilityId, value: v, error: err.message,
      }));
      if (fromEffect && this.failures >= FAIL_LIMIT) {
        this.cooldownUntil = Date.now() + COOLDOWN_MS;
        this.pending.clear();
        this.app.log(this.app.homey.__('log.takenOut', { name: this.name }));
        this.app.manager.onDeviceFailing(this.deviceId);
      }
    } finally {
      clearTimeout(timer);
      this.lastSendEnd = Date.now();
    }
  }

  /** Queue a command that is not part of an effect and wait until done. */
  async setAndWait(capabilityId, value, duration) {
    this.set(capabilityId, value, duration, null);
    await this.idle();
  }

}

module.exports = DeviceController;
