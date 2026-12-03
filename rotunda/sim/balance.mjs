// Balance simulator: a simple bot plays the game using the real logic and
// config, then prints how long things take. Run with `npm run sim`.
//
//   node sim/balance.mjs [activeMinutesPerRun=5] [maxDays=30]
//
// The bot hand-spins for the first few minutes of every run, then idles,
// buying whichever upgrade gives the best income per cost.
import { CONFIG } from '../web/config.js';
import * as G from '../web/game.js';

const ACTIVE_MIN = Number(process.argv[2] ?? 5);
const MAX_DAYS = Number(process.argv[3] ?? 30);

const s = G.newState();
const softmin = (a, b) => (a <= 0 || b <= 0 ? 0 : Math.pow(Math.pow(a, -4) + Math.pow(b, -4), -0.25));

function income(st, active) {
  const idle = softmin(st.motor * st.perRotation, st.arrivals) * st.fare;
  const hand = softmin(st.maxSpeed * st.perRotation, st.arrivals) * st.fare;
  return active ? 0.5 * hand + 0.5 * idle : idle;
}

function bestUpgrade(active) {
  const base = income(G.stats(s), active);
  let best = null;
  for (const id of Object.keys(CONFIG.upgrades)) {
    if (G.upgradeMaxed(s, id)) continue;
    const cost = G.upgradeCost(s, id);
    s.levels[id]++;
    const gain = income(G.stats(s), active) - base;
    s.levels[id]--;
    const score = gain / cost;
    if (!best || score > best.score) best = { id, cost, score };
  }
  return best;
}

function spendPerks() {
  const order = ['momentum', 'crowds', 'selfStarter', 'headStart', 'bulk', 'nightShift', 'flywheel'];
  for (let guard = 0; guard < 200; guard++) {
    let pick = null;
    for (const id of order) {
      if (G.perkMaxed(s, id)) continue;
      const c = G.perkCost(s, id);
      if (c <= s.energy && (!pick || c < pick.c)) pick = { id, c };
    }
    if (!pick) return;
    G.buyPerk(s, pick.id);
  }
}

const dt = 1;
let t = 0;
let runStart = 0;
let lastTier = 0;
const log = [];
const runs = [];
let tierTimes = {};

while (t < MAX_DAYS * 86400) {
  const runT = t - runStart;
  const active = runT < ACTIVE_MIN * 60;
  if (active) s.flywheel = G.stats(s).maxSpeed; // a keen player keeps it spinning
  // buy as much as sensible
  for (let k = 0; k < 50; k++) {
    const b = bestUpgrade(active);
    if (!b || b.cost > s.money) break;
    G.buyUpgrade(s, b.id);
  }
  G.tick(s, dt);
  t += dt;
  const ti = G.tierIndex(s.runPeople);
  if (ti > lastTier) {
    lastTier = ti;
    tierTimes[CONFIG.tiers[ti].name] = runT;
  }
  if (s.justWon) {
    s.justWon = false;
    log.push(`WIN after ${G.fmtTime(t)} total, run #${s.rebirths + 1} took ${G.fmtTime(runT)}`);
    break;
  }
  // rebirth policy: once gain is worth it and the run has slowed
  const gain = G.energyGain(s);
  const rate = G.stats(s).idleIncome;
  const nextCheapest = Math.min(...Object.keys(CONFIG.upgrades).filter((id) => !G.upgradeMaxed(s, id)).map((id) => G.upgradeCost(s, id)));
  const stalled = nextCheapest / Math.max(rate, 1e-9) > 1800; // > 30 min to afford anything
  if (gain >= Math.max(3, s.energyEarned) && (stalled || runT > 1200)) {
    runs.push({ run: s.rebirths + 1, time: runT, people: s.runPeople, gain, tiers: tierTimes });
    G.rebirth(s);
    spendPerks();
    runStart = t;
    lastTier = 0;
    tierTimes = {};
  }
}

for (const r of runs) {
  const tiers = Object.entries(r.tiers)
    .map(([n, x]) => `${n}@${G.fmtTime(x)}`)
    .join(', ');
  console.log(`run ${r.run}: ${G.fmtTime(r.time)}, ${G.fmt(r.people)} people, +${r.gain} energy | ${tiers}`);
}
const tiers = Object.entries(tierTimes)
  .map(([n, x]) => `${n}@${G.fmtTime(x)}`)
  .join(', ');
console.log(`final run ${s.rebirths + 1}: ${G.fmtTime(t - runStart)}, ${G.fmt(s.runPeople)} people | ${tiers}`);
console.log(log.join('\n') || `no win within ${MAX_DAYS} days (total ${G.fmtTime(t)})`);
console.log('final levels', JSON.stringify(s.levels), 'perks', JSON.stringify(s.perks));
