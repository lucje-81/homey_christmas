'use strict';

const Homey = require('homey');
const { HomeyAPI } = require('homey-api');
const EffectManager = require('./lib/EffectManager');
const { parseColor, parsePalette } = require('./lib/colors');

const EFFECT_CARDS = ['two_color', 'breathe', 'cycle', 'blink', 'random'];

class LightEffectsApp extends Homey.App {

  async onInit() {
    this.recentLog = [];
    this.api = await HomeyAPI.createAppAPI({ homey: this.homey });
    this.manager = new EffectManager(this);

    // --- effect cards ---
    for (const id of EFFECT_CARDS) {
      const card = this.homey.flow.getActionCard(id);
      card.registerArgumentAutocompleteListener('target', (q) => this.autocomplete(q));
      card.registerRunListener(async (args) => {
        const devices = await this.resolveTarget(args.target);
        const params = this.buildParams(id, args);
        const after = id === 'blink' ? args.after : 'restore';
        await this.manager.start(id, devices, params, after, args.target && args.target.name);
        return true;
      });
    }

    // --- set colour ---
    const setColor = this.homey.flow.getActionCard('set_color');
    setColor.registerArgumentAutocompleteListener('target', (q) => this.autocomplete(q));
    setColor.registerRunListener(async (args) => {
      const devices = await this.resolveTarget(args.target);
      const ids = devices.map((d) => d.id);
      await this.manager.stopDevices(ids, 'keep');
      const color = parseColor(args.color);
      const duration = Math.max(0, Number(args.transition) || 0) * 1000;
      await Promise.all(devices.map(async (d) => {
        const c = this.manager.controller(d.id);
        const caps = d.capabilities || [];
        if (color && !color.warm && caps.includes('light_hue')) {
          c.set('light_hue', color.hue, duration, null);
          if (caps.includes('light_saturation')) c.set('light_saturation', color.saturation, duration, null);
        }
        if (caps.includes('dim')) c.set('dim', args.dim, duration, null);
        c.set('onoff', true, 0, null);
        await c.idle();
      }));
      // the lamps now have a new "normal" state; forget the pre-effect state
      ids.forEach((id) => {
        this.manager.saved.delete(id);
        this.manager._unwatch(id);
      });
      return true;
    });

    // --- stop ---
    const stop = this.homey.flow.getActionCard('stop');
    stop.registerArgumentAutocompleteListener('target', (q) => this.autocomplete(q));
    stop.registerRunListener(async (args) => {
      const devices = await this.resolveTarget(args.target);
      await this.manager.stopDevices(devices.map((d) => d.id), args.after);
      return true;
    });

    this.homey.flow.getActionCard('stop_all').registerRunListener(async (args) => {
      await this.manager.stopAll(args.after);
      return true;
    });

    // --- condition ---
    const running = this.homey.flow.getConditionCard('effect_running');
    running.registerArgumentAutocompleteListener('target', (q) => this.autocomplete(q));
    running.registerRunListener(async (args) => {
      const devices = await this.resolveTarget(args.target);
      return this.manager.isRunning(devices.map((d) => d.id));
    });

    this.log(this.homey.__('started'));
  }

  /** Keep the last log lines so they can be shown on the settings page. */
  log(...args) {
    super.log(...args);
    const line = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    const time = new Date().toLocaleTimeString(this.homey.i18n.getLanguage() === 'nl' ? 'nl-BE' : 'en-GB', { timeZone: this.homey.clock.getTimezone() });
    if (!this.recentLog) this.recentLog = [];
    this.recentLog.push(`${time}  ${line}`);
    if (this.recentLog.length > 60) this.recentLog.shift();
  }

  error(...args) {
    super.error(...args);
    this.log('FOUT:', ...args);
  }

  async onUninit() {
    // Leave lamps in a defined state when the app stops or updates.
    try {
      await this.manager.stopAll('keep');
    } catch (e) { /* ignore */ }
  }

  buildParams(id, args) {
    const p = { ...args };
    delete p.target;
    for (const k of ['color', 'color1', 'color2']) {
      if (k in p) p[k] = parseColor(p[k]) || { hue: 0, saturation: 0 };
    }
    if (id === 'cycle') {
      p.colors = parsePalette(args.palette);
      if (p.colors.length === 0) throw new Error(this.homey.__('err.noColors'));
    }
    return p;
  }

  // ---------- devices & zones ----------

  /** Homey Device Group (built-in) or a group from the <group> app. */
  static isGroup(d) {
    const uri = String(d.driverId || d.driverUri || '');
    return uri.includes('virtualdrivergroup') || uri.includes('com.swttt.devicegroups');
  }

  static hasColor(d) {
    return (d.capabilities || []).includes('light_hue');
  }

  static isLight(d) {
    if (LightEffectsApp.isGroup(d)) return false; // its members are counted themselves
    const caps = d.capabilities || [];
    if (!caps.includes('onoff')) return false;
    return d.class === 'light' || d.virtualClass === 'light'
      || caps.includes('light_hue') || caps.includes('dim');
  }

  static isSwitchable(d) {
    const caps = d.capabilities || [];
    if (!caps.includes('onoff')) return false;
    return LightEffectsApp.isGroup(d) || LightEffectsApp.isLight(d) || d.class === 'socket';
  }

  /**
   * Find the lamps inside a group. Homey does not offer a "get members" call, so look for
   * device ids inside the group object (member list) and, failing that, for devices that
   * refer to the group's id. Nested groups are expanded.
   */
  groupMembers(group, devices, seen = new Set()) {
    seen.add(group.id);
    const byId = new Map(devices.map((d) => [d.id, d]));
    const found = [];
    const add = (id) => { if (!found.includes(id) && !seen.has(id) && byId.has(id)) found.push(id); };

    const scan = (o, depth) => {
      if (o === null || o === undefined || depth > 8) return;
      if (typeof o === 'string') { add(o); return; }
      if (Array.isArray(o)) { o.forEach((x) => scan(x, depth + 1)); return; }
      if (typeof o === 'object') {
        for (const [k, v] of Object.entries(o)) {
          if (k === 'capabilitiesObj' || k === 'id' || k === 'zone' || k === 'parent') continue;
          scan(v, depth + 1);
        }
      }
    };
    scan(plain(group), 0);

    // reverse lookup: members that mention the group (in addition to the list above)
    devices
      .filter((d) => d.id !== group.id && JSON.stringify(plain(d)).includes(group.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .forEach((d) => add(d.id));

    // predictable order (by name, "Lamp 2" before "Lamp 10"): this decides who is "even" and "odd" in alternating mode
    found.sort((a, b) => byId.get(a).name.localeCompare(byId.get(b).name, undefined, { numeric: true }));
    const out = [];
    for (const id of found) {
      const d = byId.get(id);
      if (LightEffectsApp.isGroup(d)) out.push(...this.groupMembers(d, devices, seen));
      else if ((d.capabilities || []).includes('onoff')) out.push(d);
    }
    return out;
  }

  async getZoneTree() {
    const zones = await this.api.zones.getZones();
    return Object.values(zones);
  }

  zoneAndChildren(zones, rootId) {
    const ids = new Set([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const z of zones) {
        if (z.parent && ids.has(z.parent) && !ids.has(z.id)) {
          ids.add(z.id);
          added = true;
        }
      }
    }
    return ids;
  }

  async autocomplete(query) {
    const [devicesObj, zones] = await Promise.all([this.api.devices.getDevices(), this.getZoneTree()]);
    const devices = Object.values(devicesObj);
    const zoneName = (id) => (zones.find((z) => z.id === id) || {}).name || '';
    const results = [];

    const allLights = devices.filter(LightEffectsApp.isLight);
    results.push({
      id: 'all', type: 'all', name: this.homey.__('ac.all'), description: this.homey.__('ac.allDesc', { n: allLights.length }),
    });

    for (const z of zones) {
      const ids = this.zoneAndChildren(zones, z.id);
      const n = allLights.filter((d) => ids.has(d.zone)).length;
      if (n === 0) continue;
      results.push({
        id: `zone:${z.id}`, type: 'zone', zoneId: z.id, name: this.homey.__('ac.zone', { name: z.name }), description: this.homey.__('ac.zoneDesc', { n }),
      });
      const nColor = allLights.filter((d) => ids.has(d.zone) && LightEffectsApp.hasColor(d)).length;
      if (nColor > 0 && nColor < n) {
        results.push({
          id: `zonecolor:${z.id}`,
          type: 'zone',
          colorOnly: true,
          zoneId: z.id,
          name: this.homey.__('ac.zoneColor', { name: z.name }),
          description: this.homey.__('ac.zoneColorDesc', { n: nColor }),
        });
      }
    }

    devices
      .filter(LightEffectsApp.isSwitchable)
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((d) => {
        const caps = d.capabilities || [];
        let kind = this.homey.__(caps.includes('light_hue') ? 'ac.color' : caps.includes('dim') ? 'ac.dim' : 'ac.onoff');
        if (LightEffectsApp.isGroup(d)) {
          kind = this.homey.__('ac.group', { n: this.groupMembers(d, devices).length });
        }
        results.push({
          id: `device:${d.id}`, type: 'device', deviceId: d.id, name: d.name, description: `${zoneName(d.zone)} · ${kind}`,
        });
      });

    const q = String(query || '').toLowerCase();
    return results.filter((r) => r.name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q));
  }

  /** Returns fresh homey-api device objects for a target chosen in a flow card. */
  async resolveTarget(target) {
    if (!target) throw new Error(this.homey.__('err.noTarget'));
    const devices = Object.values(await this.api.devices.getDevices());
    let list = [];
    if (target.type === 'device') {
      list = devices.filter((d) => d.id === target.deviceId);
      if (list.length === 0) throw new Error(this.homey.__('err.deviceGone', { name: target.name }));
      const group = list[0];
      if (LightEffectsApp.isGroup(group)) {
        const members = this.groupMembers(group, devices);
        if (members.length > 0) {
          list = members;
          this.log(this.homey.__('log.groupMembers', {
            name: group.name, n: members.length, names: members.map((d) => d.name).join(', '),
          }));
        } else {
          // members not found: control the group as one lamp (no alternating possible)
          this.log(this.homey.__('log.groupNoMembers', { name: group.name }));
        }
      }
    } else if (target.type === 'zone') {
      const zones = await this.getZoneTree();
      const ids = this.zoneAndChildren(zones, target.zoneId);
      list = devices.filter((d) => LightEffectsApp.isLight(d) && ids.has(d.zone)
        && (!target.colorOnly || LightEffectsApp.hasColor(d)));
    } else {
      list = devices.filter(LightEffectsApp.isLight);
    }
    // skip unavailable devices (offline) so they don't block the others
    return list.filter((d) => d.available !== false);
  }

}

/** homey-api objects -> plain JSON, so their fields can be searched. */
function plain(o) {
  try {
    return JSON.parse(JSON.stringify(o));
  } catch (e) {
    return {};
  }
}

module.exports = LightEffectsApp;
