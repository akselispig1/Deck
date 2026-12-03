// ─────────────────────────────────────────────────────────────────────────────
//  ROTUNDA — game balance
//
//  Every number that shapes the game lives in this file. Change a value, then
//  run `npm run sim` (in /rotunda) to see how long a playthrough takes, and
//  redeploy (see README).
//
//  Upgrade cost at level L  =  baseCost × growth^L × costScaling^(L²)
//  (costScaling builds a soft wall into every run, so rebirths matter)
//  Effects are the small functions under `effect`; L is the current level.
// ─────────────────────────────────────────────────────────────────────────────

export const CONFIG = {
  // All of humanity. A run that reaches this many admissions wins.
  goal: 8_000_000_000,

  // Saving & idle earnings
  autosaveSeconds: 30,
  offline: {
    maxHours: 8, // offline time beyond this is ignored (perks raise it)
    efficiency: 0.5, // fraction of the idle rate earned while away (perks raise it)
  },

  // Hand spinning & flywheel
  spin: {
    // Flywheel speed (rotations/sec) added per full circle drawn by hand.
    handGain: 1.2,
    // Fraction of flywheel speed lost per second (lower = spins longer).
    friction: 0.55,
    // Rotations added by one tap of the Push button / Space bar.
    pushRotations: 0.25,
  },

  // How many seconds of arrivals the queue can hold before people give up.
  queueSeconds: 20,

  // Extra cost growth that bites at high levels (see formula at the top).
  costScaling: 1.0008,

  // Upgrades bought with money. They reset on rebirth.
  upgrades: {
    promotion: {
      name: 'Promotion',
      desc: 'Flyers, signs, word of mouth. More people join the queue.',
      baseCost: 8,
      growth: 1.2,
      effect: (L) => (1 + 0.25 * L) * Math.pow(1.07, L), // arrivals / sec
    },
    fare: {
      name: 'Entry fare',
      desc: 'Every visitor pays a little more.',
      baseCost: 20,
      growth: 1.25,
      effect: (L) => (1 + 0.1 * L) * Math.pow(1.05, L), // money / person
    },
    motor: {
      name: 'Motor drive',
      desc: 'Turns the door for you, day and night.',
      baseCost: 40,
      growth: 1.33,
      effect: (L) => 0.1 + 0.15 * L * Math.pow(1.06, L), // rotations / sec (0.1 = visitors pushing it themselves)
    },
    gears: {
      name: 'Gearing',
      desc: 'Raises the safe top speed of the door and the flywheel.',
      baseCost: 60,
      growth: 1.4,
      effect: (L) => 1.5 * Math.pow(1.12, L), // max rotations / sec
    },
    width: {
      name: 'Wider door',
      desc: 'Each compartment fits one more person.',
      baseCost: 30,
      growth: 1.55,
      effect: (L) => 1 + L, // people per compartment
    },
    blades: {
      name: 'Extra blade',
      desc: 'One more wing, one more compartment.',
      baseCost: 150,
      growth: 5,
      max: 8,
      effect: (L) => 2 + L, // compartments (2..10)
    },
    groups: {
      name: 'Group admission',
      desc: 'Families, tours, whole coach parties at once. Doubles capacity.',
      baseCost: 4_000,
      growth: 9,
      effect: (L) => Math.pow(2, L), // capacity multiplier
    },
  },

  // Settings the building grows through, by people admitted in the current run.
  // Each one reached multiplies income by `tierBonus` for the rest of the run.
  tierBonus: 1.5,
  tiers: [
    { at: 0, name: 'Corner shop' },
    { at: 1_000, name: 'Boutique' },
    { at: 50_000, name: 'Department store' },
    { at: 2_000_000, name: 'Shopping centre' },
    { at: 75_000_000, name: 'Headquarters tower' },
    { at: 600_000_000, name: 'Business district' },
    { at: 3_000_000_000, name: 'The whole city' },
    { at: 8_000_000_000, name: 'Humanity' },
  ],

  // Rebirth ("Reopen"). Spin Energy earned = floor((runPeople / divisor) ^ power)
  // minus what this run has already banked. Each point ever earned adds
  // `passivePerPoint` to all income (0.02 = +2%).
  rebirth: {
    divisor: 25_000,
    power: 0.5,
    minPeople: 25_000,
    passivePerPoint: 0.01,
  },

  // Perks bought with Spin Energy. They survive rebirth.
  perks: {
    momentum: {
      name: 'Momentum',
      desc: '×1.25 money from every visitor.',
      baseCost: 1,
      growth: 2,
      effect: (L) => Math.pow(1.25, L),
    },
    crowds: {
      name: 'Crowd pull',
      desc: '×1.25 people arriving.',
      baseCost: 1,
      growth: 2,
      effect: (L) => Math.pow(1.25, L),
    },
    headStart: {
      name: 'Head start',
      desc: 'Begin each run with money in the till.',
      baseCost: 2,
      growth: 2.2,
      max: 8,
      effect: (L) => (L === 0 ? 0 : 50 * Math.pow(12, L - 1)),
    },
    selfStarter: {
      name: 'Self-starter',
      desc: 'Begin each run with motor levels already fitted.',
      baseCost: 3,
      growth: 2.0,
      max: 10,
      effect: (L) => 3 * L,
    },
    bulk: {
      name: 'Bulk contracts',
      desc: 'All upgrades 6% cheaper per level.',
      baseCost: 4,
      growth: 2.1,
      max: 10,
      effect: (L) => Math.pow(0.94, L),
    },
    nightShift: {
      name: 'Night shift',
      desc: '+10% idle efficiency and +4h idle cap.',
      baseCost: 3,
      growth: 2.4,
      max: 5,
      effect: (L) => L,
    },
    flywheel: {
      name: 'Heavy flywheel',
      desc: 'Hand spins last longer and push harder.',
      baseCost: 2,
      growth: 2.3,
      max: 6,
      effect: (L) => L,
    },
  },
};
