import { CONFIG } from './config.js';
import * as G from './game.js';
import { api, session } from './api.js';
import { Scene } from './render.js';

const $ = (s) => document.querySelector(s);
const fmt = G.fmt;

let state = null;
let scene = null;
let clockOffset = 0; // serverNow - Date.now()
let buyAmt = '1';
let dirty = false;
let lastSaveAt = 0;
let saving = false;
const serverTime = () => Date.now() + clockOffset;

// ── Theme ──────────────────────────────────────────────────────────────────
if (localStorage.getItem('rotunda.theme') === 'light') document.documentElement.classList.add('light');
const themeLabel = () => ($('#theme').textContent = document.documentElement.classList.contains('light') ? 'Dark' : 'Light');
themeLabel();
$('#theme').onclick = () => {
  const light = document.documentElement.classList.toggle('light');
  localStorage.setItem('rotunda.theme', light ? 'light' : 'dark');
  themeLabel();
  if (scene) scene.col = null;
};

// ── Toast & modal ──────────────────────────────────────────────────────────
let toastTimer;
function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

function modal(html, { ok = 'OK', cancel = null } = {}) {
  return new Promise((resolve) => {
    $('#modal-body').innerHTML = html;
    $('#modal-ok').textContent = ok;
    $('#modal-cancel').hidden = !cancel;
    if (cancel) $('#modal-cancel').textContent = cancel;
    $('#modal').hidden = false;
    const done = (v) => {
      $('#modal').hidden = true;
      resolve(v);
    };
    $('#modal-ok').onclick = () => done(true);
    $('#modal-cancel').onclick = () => done(false);
  });
}

// ── Auth ───────────────────────────────────────────────────────────────────
let signup = false;
$('#auth-toggle').onclick = () => {
  signup = !signup;
  $('#code-row').hidden = !signup;
  $('#auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  $('#auth-toggle').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account';
  $('#auth-form').password.autocomplete = signup ? 'new-password' : 'current-password';
  $('#auth-error').textContent = '';
};

$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#auth-error').textContent = '';
  $('#auth-submit').disabled = true;
  try {
    const r = signup
      ? await api.register(f.username.value, f.password.value, f.code.value)
      : await api.login(f.username.value, f.password.value);
    session.set(r.token, r.username);
    f.password.value = '';
    await start();
  } catch (err) {
    $('#auth-error').textContent = err.message;
  } finally {
    $('#auth-submit').disabled = false;
  }
};

$('#logout').onclick = async () => {
  await save(true).catch(() => {});
  session.clear();
  location.reload();
};

// ── Start / load ───────────────────────────────────────────────────────────
async function start() {
  let data;
  try {
    data = await api.load();
  } catch (err) {
    if (err.status === 401) {
      session.clear();
      $('#auth').hidden = false;
      return;
    }
    $('#auth').hidden = false;
    $('#auth-error').textContent = 'Could not reach the server. ' + err.message;
    return;
  }
  clockOffset = data.serverNow - Date.now();
  const backup = readBackup();
  let raw = data.save;
  // If this device has a newer local copy (e.g. the last save didn't reach the server), use it.
  if (backup && (!raw || backup.savedAt > (raw.savedAt || 0) + 1000)) raw = backup;
  state = raw ? G.migrate(raw) : G.newState();

  $('#auth').hidden = true;
  $('#game').hidden = false;
  $('#h-name').textContent = session.name;
  if (!scene) {
    scene = new Scene($('#scene'));
    setupInput();
    buildLists();
    requestAnimationFrame(frame);
    setInterval(() => save(), CONFIG.autosaveSeconds * 1000);
  }
  scene.resize();

  if (raw) {
    const away = (serverTime() - (raw.savedAt || serverTime())) / 1000;
    const r = G.applyOffline(state, away);
    if (r && r.people >= 1) {
      const capped = r.counted < r.seconds ? ` (counted up to ${G.fmtTime(r.counted)})` : '';
      modal(
        `<h2>While you were away</h2>
         <p>The door kept turning for ${G.fmtTime(r.seconds)}${capped}.</p>
         <p><b>${G.fmtInt(r.people)}</b> people came through and paid <b>${fmt(r.money)}</b>.</p>
         <p class="small">Idle runs at ${Math.round(G.stats(state).offlineEff * 100)}% of the motor's speed.</p>`,
        { ok: 'Back to work' },
      );
      dirty = true;
    }
  } else {
    modal(
      `<h2>Rotunda</h2>
       <p>You run one revolving door. Everyone who comes through pays.</p>
       <p>Draw circles on the door to spin it (or press <b>Push</b> / Space). Spend what you earn on upgrades, and keep going until all eight billion people have been through.</p>`,
      { ok: 'Open the doors' },
    );
  }
  renderUI(true);
  save();
}

function readBackup() {
  try {
    return JSON.parse(localStorage.getItem('rotunda.save.' + session.name?.toLowerCase()) || 'null');
  } catch {
    return null;
  }
}

async function save(final = false) {
  if (!state || (saving && !final)) return;
  state.savedAt = serverTime();
  const { justWon, ...clean } = state;
  localStorage.setItem('rotunda.save.' + session.name?.toLowerCase(), JSON.stringify(clean));
  saving = true;
  try {
    await api.save(clean, { keepalive: final });
    dirty = false;
    lastSaveAt = Date.now();
  } catch (err) {
    if (err.status === 401) {
      toast('Signed out: please sign in again');
      session.clear();
      setTimeout(() => location.reload(), 1500);
    } else if (!final) toast('Save failed, will retry: ' + err.message);
  } finally {
    saving = false;
  }
}

addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save(true);
});
addEventListener('pagehide', () => save(true));

// ── Input: draw circles on the door ────────────────────────────────────────
function setupInput() {
  const cv = $('#scene');
  let last = null;
  let spunOnce = false;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    cv.classList.add('dragging');
    last = angleAt(e);
  });
  const end = () => {
    last = null;
    cv.classList.remove('dragging');
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointermove', (e) => {
    if (last === null || !state) return;
    const r = cv.getBoundingClientRect();
    scene.addTrail(e.clientX - r.left, e.clientY - r.top);
    const a = angleAt(e);
    if (a === null) return;
    let d = a - last;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    last = a;
    if (Math.abs(d) < 1.2) {
      G.handSpin(state, d / (Math.PI * 2));
      if (!spunOnce) {
        spunOnce = true;
        $('#hint').style.opacity = 0;
      }
    }
  });
  function angleAt(e) {
    const r = cv.getBoundingClientRect();
    const { cx, cy, R } = scene.geometry();
    const x = e.clientX - r.left - cx;
    const y = e.clientY - r.top - cy;
    if (Math.hypot(x, y) < R * 0.25) return null;
    return Math.atan2(y, x);
  }
  const push = () => state && G.handSpin(state, CONFIG.spin.pushRotations);
  $('#push').onclick = push;
  addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'INPUT' && !$('#game').hidden) {
      e.preventDefault();
      push();
    }
  });
}

// ── Main loop ──────────────────────────────────────────────────────────────
let prev = performance.now();
let emitAcc = 0;
let uiAcc = 0;
function frame(now) {
  let dt = (now - prev) / 1000;
  prev = now;
  if (state) {
    if (dt > 30) {
      // tab was in the background for a while: catch up at idle rate
      const r = G.applyOffline(state, dt);
      if (r) toast(`Welcome back: ${G.fmtInt(r.people)} people came through`);
      dt = 0;
    }
    let admitted = 0;
    let left = Math.min(dt, 30);
    while (left > 0) {
      const step = Math.min(0.1, left);
      admitted += G.tick(state, step);
      left -= step;
    }
    if (admitted > 0) dirty = true;
    const st = G.stats(state);
    const perDot = Math.max(1, st.throughput / 18);
    emitAcc += admitted / perDot;
    const n = Math.floor(emitAcc);
    emitAcc -= n;
    scene.emit(n);
    const q = state.queue;
    scene.draw(
      {
        tier: st.tier,
        angle: state.angle,
        compartments: st.compartments,
        bladeStyle: Math.min(3, Math.floor(state.levels.blades / 2)),
        perCompartmentShown: Math.min(4, Math.ceil(Math.min(state.queue + st.throughput, st.perCompartment))),
        speed: st.speed,
        speedFrac: st.speed / st.maxSpeed,
        queueDots: q < 1 ? 0 : q <= 24 ? Math.floor(q) : Math.min(30, 18 + Math.ceil(Math.log10(q) * 2)),
      },
      Math.min(dt, 0.1),
    );
    if (state.justWon) {
      state.justWon = false;
      winScreen();
    }
    uiAcc += dt;
    if (uiAcc > 0.2) {
      uiAcc = 0;
      renderUI();
    }
  }
  requestAnimationFrame(frame);
}

function winScreen() {
  save();
  modal(
    `<h2>Everyone is through.</h2>
     <p>All eight billion people on Earth have passed through your door, in ${G.fmtTime(state.runTime)} this run
     and ${G.fmtTime(state.totalTime)} overall, after ${state.rebirths} reopening${state.rebirths === 1 ? '' : 's'}.</p>
     <p>The door keeps turning. Reopen to chase a faster run: your best time goes on the board.</p>`,
    { ok: 'Keep turning' },
  );
}

// ── Panel: tabs ────────────────────────────────────────────────────────────
let currentTab = 'upgrades';
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    currentTab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach((t) => (t.hidden = t.id !== 'tab-' + currentTab));
    if (currentTab === 'board') loadBoard();
    renderUI(true);
  };
});
document.querySelectorAll('.buyamt button').forEach((b) => {
  b.onclick = () => {
    buyAmt = b.dataset.amt;
    document.querySelectorAll('.buyamt button').forEach((x) => x.classList.toggle('on', x === b));
    renderUI(true);
  };
});

const UNITS = {
  promotion: (v) => `${fmt(v)} arriving / s`,
  fare: (v) => `×${fmt(v)} fare`,
  motor: (v) => `${fmt(v, 2)} turns / s`,
  gears: (v) => `${fmt(v, 2)} max turns / s`,
  width: (v) => `${fmt(v)} per compartment`,
  blades: (v) => `${v} compartments`,
  groups: (v) => `×${fmt(v)} capacity`,
};

function buildLists() {
  $('#upgrades').innerHTML = Object.entries(CONFIG.upgrades)
    .map(
      ([id, u]) => `<li class="item" data-id="${id}">
        <span class="name">${u.name}</span><span class="lvl"></span>
        <span class="desc">${u.desc}</span>
        <span class="eff"></span><span class="cost"></span></li>`,
    )
    .join('');
  $('#upgrades').onclick = (e) => {
    const li = e.target.closest('.item');
    if (!li) return;
    const id = li.dataset.id;
    const target = buyAmt === 'max' ? Infinity : Number(buyAmt);
    let n = 0;
    while (n < target && G.buyUpgrade(state, id)) n++;
    if (n) {
      dirty = true;
      renderUI(true);
    }
  };

  $('#perks').innerHTML = Object.entries(CONFIG.perks)
    .map(
      ([id, p]) => `<li class="item" data-id="${id}">
        <span class="name">${p.name}</span><span class="lvl"></span>
        <span class="desc">${p.desc}</span>
        <span class="eff"></span><span class="cost"></span></li>`,
    )
    .join('');
  $('#perks').onclick = (e) => {
    const li = e.target.closest('.item');
    if (li && G.buyPerk(state, li.dataset.id)) {
      dirty = true;
      save();
      renderUI(true);
    }
  };

  $('#reopen').onclick = async () => {
    const gain = G.energyGain(state);
    if (gain <= 0) return;
    const ok = await modal(
      `<h2>Reopen?</h2><p>Sell up and start again from a corner shop. Money, upgrades and this run's people reset.</p>
       <p>You gain <b>${gain}</b> Spin Energy.</p>`,
      { ok: 'Reopen', cancel: 'Not yet' },
    );
    if (ok && G.rebirth(state)) {
      scene.particles = [];
      toast(`Reopened. +${gain} Spin Energy`);
      await save();
      renderUI(true);
    }
  };
}

// Cost of buying `n` levels (or as many as affordable for max).
function bulkCost(id) {
  const lvl = state.levels[id];
  const max = CONFIG.upgrades[id].max ?? Infinity;
  let total = 0;
  let n = 0;
  const target = buyAmt === 'max' ? Infinity : Number(buyAmt);
  while (n < target && lvl + n < max) {
    state.levels[id] = lvl + n;
    const c = G.upgradeCost(state, id);
    if (buyAmt === 'max' && total + c > state.money && n > 0) break;
    total += c;
    n++;
    if (buyAmt === 'max' && total > state.money) break;
  }
  state.levels[id] = lvl;
  return { total, n };
}

function renderUI(force = false) {
  if (!state) return;
  const st = G.stats(state);
  $('#h-people').textContent = G.fmtInt(state.runPeople);
  $('#h-bar').style.width = Math.min(100, (state.runPeople / CONFIG.goal) * 100) + '%';
  $('#h-money').textContent = fmt(state.money);
  $('#h-income').textContent = fmt(st.throughput * st.fare);
  $('#h-rate').textContent = fmt(st.throughput);
  $('#h-speed').textContent = st.speed.toFixed(2);
  $('#h-queue').textContent = fmt(state.queue);
  $('#h-tier').textContent = CONFIG.tiers[st.tier].name;
  // After the first spin, the hint turns into a bottleneck tip.
  const hint = $('#hint');
  if (hint.style.opacity === '0' && state.runTime > 20) hint.style.opacity = 1;
  if (hint.style.opacity === '1')
    hint.textContent =
      st.idleRate >= st.arrivals * 0.98
        ? 'Idle: the queue is the limit. Promote'
        : st.motor >= st.maxSpeed * 0.98
          ? 'Idle: at top speed. Gearing or capacity'
          : 'Idle: the door is the limit. Motor or capacity';

  if (currentTab === 'upgrades' || force) {
    for (const li of document.querySelectorAll('#upgrades .item')) {
      const id = li.dataset.id;
      const u = CONFIG.upgrades[id];
      const L = state.levels[id];
      const maxed = G.upgradeMaxed(state, id);
      const { total, n } = bulkCost(id);
      li.classList.toggle('afford', !maxed && n > 0 && total <= state.money);
      li.classList.toggle('locked', maxed);
      li.querySelector('.lvl').textContent = `lv ${L}${u.max !== undefined ? ' / ' + u.max : ''}`;
      li.querySelector('.eff').textContent = maxed
        ? UNITS[id](u.effect(L))
        : `${UNITS[id](u.effect(L))} → ${UNITS[id](u.effect(L + Math.max(1, n)))}`;
      li.querySelector('.cost').textContent = maxed ? 'max' : `${fmt(total)}${n > 1 ? ` ×${n}` : ''}`;
    }
  }

  if (currentTab === 'reopen' || force) {
    const gain = G.energyGain(state);
    const r = CONFIG.rebirth;
    $('#r-passive').textContent = Math.round(r.passivePerPoint * 100) + '%';
    $('#r-energy').textContent = fmt(state.energy);
    $('#r-gain').textContent = '+' + fmt(gain);
    $('#reopen').disabled = gain <= 0;
    const nextAt = r.divisor * Math.pow(state.runEnergyBanked + gain + 1, 1 / r.power);
    $('#r-next').textContent =
      state.runPeople < r.minPeople
        ? `Reopening unlocks at ${G.fmtInt(r.minPeople)} people this run.`
        : `Next point at ${G.fmtInt(Math.max(nextAt, r.minPeople))} people this run.`;
    for (const li of document.querySelectorAll('#perks .item')) {
      const id = li.dataset.id;
      const p = CONFIG.perks[id];
      const L = state.perks[id];
      const maxed = G.perkMaxed(state, id);
      const c = G.perkCost(state, id);
      li.classList.toggle('afford', !maxed && c <= state.energy);
      li.classList.toggle('locked', maxed);
      li.querySelector('.lvl').textContent = `lv ${L}${p.max !== undefined ? ' / ' + p.max : ''}`;
      li.querySelector('.eff').textContent = perkText(id, L);
      li.querySelector('.cost').textContent = maxed ? 'max' : `${c} energy`;
    }
  }

  if (currentTab === 'stats' || force) {
    const rows = [
      ['Setting', CONFIG.tiers[st.tier].name],
      ['People this run', G.fmtInt(state.runPeople)],
      ['People all time', G.fmtInt(state.lifetimePeople)],
      ['Money earned this run', fmt(state.runEarned)],
      ['Run time', G.fmtTime(state.runTime)],
      ['Total time played', G.fmtTime(state.totalTime)],
      ['Reopenings', state.rebirths],
      ['Best full run', state.bestRunTime == null ? '–' : G.fmtTime(state.bestRunTime)],
      null,
      ['Arrivals', fmt(st.arrivals) + ' / s'],
      ['Door capacity', fmt(st.perRotation) + ' / turn'],
      ['Fare per person', fmt(st.fare)],
      ['Setting bonus', '×' + fmt(Math.pow(CONFIG.tierBonus, st.tier))],
      ['Spin Energy bonus', '×' + st.passive.toFixed(2)],
      ['Idle income', fmt(st.idleIncome) + ' / s'],
      ['While away', `${Math.round(st.offlineEff * 100)}% for up to ${st.offlineHours}h`],
    ];
    $('#stats').innerHTML = rows
      .map((r) => (r ? `<dt>${r[0]}</dt><dd>${r[1]}</dd>` : '<div class="sep"></div>'))
      .join('');
  }

  if (dirty && Date.now() - lastSaveAt > CONFIG.autosaveSeconds * 1000) save();
}

function perkText(id, L) {
  const e = CONFIG.perks[id].effect;
  switch (id) {
    case 'momentum':
    case 'crowds':
      return `×${e(L).toFixed(2)} → ×${e(L + 1).toFixed(2)}`;
    case 'headStart':
      return `${fmt(e(L))} → ${fmt(e(L + 1))}`;
    case 'selfStarter':
      return `motor lv ${e(L)} → ${e(L + 1)}`;
    case 'bulk':
      return `${Math.round((1 - e(L)) * 100)}% → ${Math.round((1 - e(L + 1)) * 100)}% off`;
    case 'nightShift':
      return `${50 + 10 * L}% / ${CONFIG.offline.maxHours + 4 * L}h`;
    case 'flywheel':
      return `level ${L}`;
  }
  return '';
}

// ── Leaderboard ────────────────────────────────────────────────────────────
async function loadBoard() {
  try {
    const { players } = await api.leaderboard();
    const me = session.name?.toLowerCase();
    $('#board').innerHTML =
      players
        .map(
          (p, i) => `<tr class="${p.name.toLowerCase() === me ? 'me' : ''}">
          <td>${i + 1}</td><td class="${p.won ? 'done' : ''}">${esc(p.name)}</td>
          <td title="${Math.floor(p.people).toLocaleString('en-GB')}">${fmt(p.people)}</td><td>${p.rebirths}</td></tr>`,
        )
        .join('') || '<tr><td colspan="4">No one yet.</td></tr>';
  } catch (err) {
    $('#board').innerHTML = `<tr><td colspan="4">${esc(err.message)}</td></tr>`;
  }
}
setInterval(() => currentTab === 'board' && !$('#game').hidden && loadBoard(), 30000);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Debug handle for local testing only.
if (location.hostname === 'localhost') window.rotunda = { get state() { return state; }, G, CONFIG };

// ── Boot ───────────────────────────────────────────────────────────────────
if (session.token) start();
else $('#auth').hidden = false;
