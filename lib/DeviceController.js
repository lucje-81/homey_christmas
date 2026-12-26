'use strict';

const COMMAND_TIMEOUT = 12000;
const FAIL_LIMIT = 3; // consecutive failed rounds before the lamp is paused in its effect
const COOLDOWN_MS = 60000; // after that, no effect commands to this lamp for a minute, then it rejoins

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
    this.needsWake = false; // set when paused: on rejoining, the lamp gets on + dim again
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
          // hue + saturation is one colour: it counts as one success or one failure
          const results = await Promise.all([
            this._send(cap, latest.value, latest.duration),
            this._send(partner, other.value, other.duration),
          ]);
          this._afterSend(results.some(Boolean), !!latest.token || !!other.token);
          continue;
        }
        const ok = await this._send(cap, latest.value, latest.duration);
        this._afterSend(ok, !!latest.token);
      }
    } finally {
      this.busy = false;
      const waiters = this.idleWaiters.splice(0);
      waiters.forEach((w) => w());
    }
  }

  /** Send one command. Returns true when the lamp accepted it. */
  async _send(capabilityId, value, duration) {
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
      return true;
    } catch (err) {
      delete this.known[capabilityId];
      const v = typeof value === 'number' ? value.toFixed(2) : value;
      this.app.log(this.app.homey.__('log.failed', {
        name: this.name, cap: capabilityId, value: v, error: err.message,
      }));
      return false;
    } finally {
      clearTimeout(timer);
      this.lastSendEnd = Date.now();
    }
  }

  /**
   * Count failures per round. A lamp that keeps failing is paused for a minute (no effect
   * traffic), then it rejoins the effect by itself: it is never dropped for the rest of the run.
   */
  _afterSend(ok, fromEffect) {
    if (ok) {
      this.failures = 0;
      return;
    }
    this.failures += 1;
    if (fromEffect && this.failures >= FAIL_LIMIT) {
      this.failures = 0;
      this.cooldownUntil = Date.now() + COOLDOWN_MS;
      this.needsWake = true;
      for (const [cap, cmd] of this.pending) {
        if (cmd.token) this.pending.delete(cap);
      }
      this.app.log(this.app.homey.__('log.paused', { name: this.name, s: Math.round(COOLDOWN_MS / 1000) }));
    }
  }

  /** Queue a command that is not part of an effect and wait until done. */
  async setAndWait(capabilityId, value, duration) {
    this.set(capabilityId, value, duration, null);
    await this.idle();
  }

}

module.exports = DeviceController;
