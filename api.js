'use strict';

module.exports = {
  async getStatus({ homey }) {
    return { runs: homey.app.manager.status(), log: homey.app.recentLog || [] };
  },
  async stopAll({ homey, body }) {
    const after = (body && body.after) || 'off';
    await homey.app.manager.stopAll(after);
    return { runs: homey.app.manager.status(), log: homey.app.recentLog || [] };
  },
};
