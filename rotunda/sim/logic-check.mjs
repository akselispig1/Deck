// Quick checks of the game logic. Run: node sim/logic-check.mjs
import assert from 'node:assert/strict';
import { CONFIG } from '../web/config.js';
import * as G from '../web/game.js';

const s = G.newState();
for (let i = 0; i < 100; i++) G.tick(s, 0.1);
assert.ok(s.runPeople > 0, 'door turns on its own from the start');
// offline
s.levels.motor = 5;
const before = s.runPeople;
const r = G.applyOffline(s, 3600);
assert.ok(r.people > 0 && s.runPeople > before);
const r2 = G.applyOffline(G.migrate({ ...s }), 1e9);
assert.equal(r2.counted, G.stats(s).offlineHours * 3600, 'offline capped');
// win
s.runPeople = CONFIG.goal - 1;
s.queue = 100;
s.flywheel = 1;
for (let i = 0; i < 50; i++) G.tick(s, 0.1);
assert.ok(s.won && s.justWon && s.bestRunTime > 0);
// rebirth
const gain = G.energyGain(s);
assert.ok(gain > 0);
G.rebirth(s);
assert.equal(s.runPeople, 0);
assert.equal(s.energy, gain);
assert.ok(G.buyPerk(s, 'momentum'));
assert.equal(G.migrate(JSON.parse(JSON.stringify(s))).perks.momentum, 1);
console.log('logic checks passed; energy from a win =', gain);
