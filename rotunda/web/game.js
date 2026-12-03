// Pure game logic. No DOM — the balance simulator imports this too.
import { CONFIG } from './config.js';

export const SAVE_VERSION = 1;

export function newState() {
  return {
    v: SAVE_VERSION,
    money: 0,
    runPeople: 0,
    runEarned: 0,
    runTime: 0,
    lifetimePeople: 0,
    energy: 0, // unspent Spin Energy
    energyEarned: 0, // all Spin Energy ever earned (drives the passive bonus)
    runEnergyBanked: 0,
    rebirths: 0,
    levels: Object.fromEntries(Object.keys(CONFIG.upgrades).map((k) => [k, 0])),
    perks: Object.fromEntries(Object.keys(CONFIG.perks).map((k) => [k, 0])),
    flywheel: 0, // rotations/sec from hand spinning
    angle: 0, // door angle in rotations (fractional part is what's drawn)
    queue: 0,
    bestRunTime: null, // fastest run (seconds) to reach the goal
    won: false,
    totalTime: 0,
    savedAt: Date.now(),
  };
}

// Fill in anything missing from an older save.
export function migrate(s) {
  const base = newState();
  const out = { ...base, ...(s || {}) };
  out.levels = { ...base.levels, ...(s?.levels || {}) };
  out.perks = { ...base.perks, ...(s?.perks || {}) };
  out.v = SAVE_VERSION;
  return out;
}

const up = CONFIG.upgrades;
const pk = CONFIG.perks;

export function tierIndex(people) {
  let i = 0;
  CONFIG.tiers.forEach((t, j) => {
    if (people >= t.at) i = j;
  });
  return i;
}

// All the numbers derived from the current state.
export function stats(s) {
  const L = s.levels;
  const P = s.perks;
  const tier = tierIndex(s.runPeople);
  const passive = 1 + s.energyEarned * CONFIG.rebirth.passivePerPoint;
  const arrivals = up.promotion.effect(L.promotion) * pk.crowds.effect(P.crowds);
  const fare =
    up.fare.effect(L.fare) * pk.momentum.effect(P.momentum) * passive * Math.pow(CONFIG.tierBonus, tier);
  const compartments = up.blades.effect(L.blades);
  const perCompartment = up.width.effect(L.width) * up.groups.effect(L.groups);
  const perRotation = compartments * perCompartment;
  const maxSpeed = up.gears.effect(L.gears);
  const motor = Math.min(up.motor.effect(L.motor), maxSpeed);
  const fly = pk.flywheel.effect(P.flywheel);
  const friction = CONFIG.spin.friction * Math.pow(0.82, fly);
  const handGain = CONFIG.spin.handGain * (1 + 0.25 * fly);
  const speed = Math.min(maxSpeed, motor + s.flywheel);
  const capacityRate = speed * perRotation; // people/sec the door could take
  const throughput = Math.min(capacityRate, arrivals);
  const idleRate = Math.min(motor * perRotation, arrivals);
  const night = pk.nightShift.effect(P.nightShift);
  return {
    tier,
    passive,
    arrivals,
    fare,
    compartments,
    perCompartment,
    perRotation,
    maxSpeed,
    motor,
    friction,
    handGain,
    speed,
    capacityRate,
    throughput,
    idleRate,
    idleIncome: idleRate * fare,
    queueCap: Math.max(10, arrivals * CONFIG.queueSeconds),
    offlineEff: Math.min(1, CONFIG.offline.efficiency + 0.1 * night),
    offlineHours: CONFIG.offline.maxHours + 4 * night,
    costMult: pk.bulk.effect(P.bulk),
  };
}

export function upgradeCost(s, id) {
  const u = up[id];
  const L = s.levels[id];
  return Math.ceil(u.baseCost * Math.pow(u.growth, L) * Math.pow(CONFIG.costScaling, L * L) * pk.bulk.effect(s.perks.bulk));
}

export function upgradeMaxed(s, id) {
  const m = up[id].max;
  return m !== undefined && s.levels[id] >= m;
}

export function buyUpgrade(s, id) {
  if (upgradeMaxed(s, id)) return false;
  const c = upgradeCost(s, id);
  if (s.money < c) return false;
  s.money -= c;
  s.levels[id] += 1;
  return true;
}

export function perkCost(s, id) {
  const p = pk[id];
  return Math.ceil(p.baseCost * Math.pow(p.growth, s.perks[id]));
}

export function perkMaxed(s, id) {
  const m = pk[id].max;
  return m !== undefined && s.perks[id] >= m;
}

export function buyPerk(s, id) {
  if (perkMaxed(s, id)) return false;
  const c = perkCost(s, id);
  if (s.energy < c) return false;
  s.energy -= c;
  s.perks[id] += 1;
  return true;
}

// Rotations the hand added (from drawing circles or pushing).
export function handSpin(s, rotations) {
  const st = stats(s);
  s.flywheel = Math.min(st.maxSpeed, s.flywheel + Math.abs(rotations) * st.handGain);
}

// Advance the simulation by dt seconds. Returns people admitted this tick.
export function tick(s, dt) {
  const st = stats(s);
  s.queue = Math.min(st.queueCap, s.queue + st.arrivals * dt);
  const rotations = st.speed * dt;
  s.angle = (s.angle + rotations) % 1000;
  const admitted = Math.min(s.queue, rotations * st.perRotation);
  s.queue -= admitted;
  admit(s, admitted, st.fare);
  s.flywheel *= Math.exp(-st.friction * dt);
  if (s.flywheel < 0.001) s.flywheel = 0;
  s.runTime += dt;
  s.totalTime += dt;
  return admitted;
}

function admit(s, people, fare) {
  const before = s.runPeople;
  s.runPeople += people;
  s.lifetimePeople += people;
  const earned = people * fare;
  s.money += earned;
  s.runEarned += earned;
  if (!s.won && before < CONFIG.goal && s.runPeople >= CONFIG.goal) {
    s.won = true;
    s.justWon = true;
    s.bestRunTime = s.bestRunTime == null ? s.runTime : Math.min(s.bestRunTime, s.runTime);
  } else if (s.won && before < CONFIG.goal && s.runPeople >= CONFIG.goal) {
    s.bestRunTime = Math.min(s.bestRunTime ?? Infinity, s.runTime);
  }
}

// Idle earnings for time spent away. Integrates in chunks so tier bonuses
// reached while away still apply. Returns a summary for the welcome-back note.
export function applyOffline(s, seconds) {
  const st0 = stats(s);
  const capped = Math.min(seconds, st0.offlineHours * 3600);
  if (capped < 5) return null;
  const startPeople = s.runPeople;
  const startMoney = s.money;
  const steps = 200;
  const dt = capped / steps;
  for (let i = 0; i < steps; i++) {
    const st = stats(s);
    admit(s, st.idleRate * st.offlineEff * dt, st.fare);
  }
  s.flywheel = 0;
  return {
    seconds,
    counted: capped,
    people: s.runPeople - startPeople,
    money: s.money - startMoney,
  };
}

// Spin Energy that reopening right now would give.
export function energyGain(s) {
  const r = CONFIG.rebirth;
  if (s.runPeople < r.minPeople) return 0;
  const total = Math.floor(Math.pow(s.runPeople / r.divisor, r.power));
  return Math.max(0, total - s.runEnergyBanked);
}

export function rebirth(s) {
  const gain = energyGain(s);
  if (gain <= 0) return false;
  s.energy += gain;
  s.energyEarned += gain;
  s.rebirths += 1;
  s.money = pk.headStart.effect(s.perks.headStart);
  s.runPeople = 0;
  s.runEarned = 0;
  s.runTime = 0;
  s.runEnergyBanked = 0;
  s.queue = 0;
  s.flywheel = 0;
  s.levels = Object.fromEntries(Object.keys(up).map((k) => [k, 0]));
  s.levels.motor = pk.selfStarter.effect(s.perks.selfStarter);
  return gain;
}

// ── Number formatting ───────────────────────────────────────────────────────
const SUFFIX = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];
export function fmt(n, digits = 2) {
  if (!isFinite(n)) return '∞';
  if (n < 0) return '-' + fmt(-n, digits);
  if (n < 1000) return n < 10 && n % 1 !== 0 ? n.toFixed(digits === 0 ? 0 : 1) : Math.floor(n).toString();
  const e = Math.min(Math.floor(Math.log10(n) / 3), SUFFIX.length - 1);
  const v = n / Math.pow(1000, e);
  return v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : digits) + SUFFIX[e];
}

export function fmtInt(n) {
  return n < 1e6 ? Math.floor(n).toLocaleString('en-GB') : fmt(n);
}

export function fmtTime(sec) {
  sec = Math.floor(sec);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}
