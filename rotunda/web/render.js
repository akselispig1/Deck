// Draws the scene: an architectural plan view of the door and the building
// growing around it. Monochrome, thin lines, nothing but canvas strokes.

// Door radius in px as a fraction of the shorter screen side, per setting.
const ZOOM = [0.1, 0.085, 0.062, 0.045, 0.033, 0.024, 0.016, 0.012];
// The door itself grows with the setting (world units, 1 = starting size).
const DOOR = [1, 1.15, 1.5, 2, 2.6, 3.4, 4.6, 6];

export class Scene {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.particles = [];
    this.trail = [];
    this.zoom = ZOOM[0];
    this.ds = DOOR[0];
    this.vehicles = [];
    this.t = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const r = this.c.getBoundingClientRect();
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.c.width = Math.round(r.width * this.dpr);
    this.c.height = Math.round(r.height * this.dpr);
  }

  // Door centre and radius on screen (used for drag input too).
  geometry() {
    const R = Math.min(this.w, this.h) * this.zoom;
    return { cx: this.w / 2, cy: this.h * 0.5, R };
  }

  colours() {
    const cs = getComputedStyle(document.documentElement);
    return { fg: cs.getPropertyValue('--fg').trim(), dim: cs.getPropertyValue('--dim').trim(), faint: cs.getPropertyValue('--faint').trim(), line: cs.getPropertyValue('--line').trim(), bg: cs.getPropertyValue('--bg').trim() };
  }

  emit(n) {
    for (let i = 0; i < n && this.particles.length < 260; i++) {
      this.particles.push({ x: (Math.random() - 0.5) * 0.5, y: -1, vx: (Math.random() - 0.5) * 2.4, vy: -(1.2 + Math.random() * 1.6), life: 1 });
    }
  }

  addTrail(x, y) {
    this.trail.push({ x, y, life: 1 });
    if (this.trail.length > 60) this.trail.shift();
  }

  draw(view, dt) {
    const { g } = this;
    this.t += dt;
    this.zoom += (ZOOM[view.tier] - this.zoom) * Math.min(1, dt * 1.5);
    this.ds += (DOOR[view.tier] - this.ds) * Math.min(1, dt * 1.5);
    const col = (this.col ||= this.colours());
    const { cx, cy, R } = this.geometry();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    g.save();
    g.translate(cx, cy);
    g.scale(R, R); // 1 unit = door radius from here on
    const px = 1 / R; // one screen pixel in world units

    const ds = this.ds;
    g.save();
    g.scale(ds, ds);
    this.drawStreet(g, view, px / ds, col, dt);
    g.restore();
    this.drawBuilding(g, view.tier, px, col, 1.25 * ds, 1.12 * ds);
    g.save();
    g.scale(ds, ds);
    this.drawQueue(g, view, px / ds, col);
    this.drawDoor(g, view, px / ds, col);
    this.drawParticles(g, px / ds, col, dt);
    g.restore();
    g.restore();

    // hand trail (screen space)
    if (this.trail.length > 1) {
      g.strokeStyle = col.dim;
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.trail[i - 1];
        const b = this.trail[i];
        g.globalAlpha = b.life * 0.5;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
      g.globalAlpha = 1;
    }
    for (const p of this.trail) p.life -= dt * 2;
    this.trail = this.trail.filter((p) => p.life > 0);
  }

  drawDoor(g, v, px, col) {
    // floor disc
    g.fillStyle = col.bg;
    g.beginPath();
    g.arc(0, 0, 1, 0, Math.PI * 2);
    g.fill();
    // enclosure: two side arcs, open at front (y+) and back (y-)
    g.strokeStyle = col.fg;
    g.lineWidth = 3 * px;
    const gap = 0.62;
    g.beginPath();
    g.arc(0, 0, 1.06, -Math.PI / 2 + gap, Math.PI / 2 - gap);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 1.06, Math.PI / 2 + gap, (3 * Math.PI) / 2 - gap);
    g.stroke();
    // centre post
    g.fillStyle = col.fg;
    g.beginPath();
    g.arc(0, 0, 0.07, 0, Math.PI * 2);
    g.fill();

    // blades
    const n = v.compartments;
    const style = v.bladeStyle;
    const base = v.angle * Math.PI * 2;
    g.lineWidth = 2.2 * px;
    for (let i = 0; i < n; i++) {
      const a = base + (i / n) * Math.PI * 2;
      g.save();
      g.rotate(a);
      g.beginPath();
      if (style === 0) {
        g.moveTo(0.07, 0);
        g.lineTo(0.98, 0);
      } else if (style === 1) {
        g.moveTo(0.07, 0);
        g.lineTo(0.6, 0);
        g.lineTo(0.98, 0.14);
      } else if (style === 2) {
        g.moveTo(0.07, 0);
        g.quadraticCurveTo(0.6, -0.05, 0.98, 0.24);
      } else {
        g.moveTo(0.07, 0);
        g.bezierCurveTo(0.4, -0.25, 0.8, -0.1, 0.98, 0.32);
      }
      g.stroke();
      // people riding in the compartment just ahead of this blade
      const occ = Math.min(4, v.perCompartmentShown);
      const mid = (Math.PI * 2) / n / 2;
      const ang = -mid; // compartment centre (behind blade direction of travel)
      const worldA = a + ang;
      const sy = Math.sin(worldA);
      if (sy < 0.95 && Math.cos(worldA) < 0.6 && v.speed > 0) {
        g.fillStyle = col.fg;
        for (let k = 0; k < occ; k++) {
          const rr = 0.35 + 0.15 * (k % 2) + 0.12 * Math.floor(k / 2);
          const aa = ang + (k % 2 ? 0.12 : -0.12) * (3 / Math.max(3, n));
          g.beginPath();
          g.arc(Math.cos(aa) * rr, Math.sin(aa) * rr, 0.045, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
    }
    // speed ring
    if (v.speedFrac > 0.01) {
      g.strokeStyle = col.dim;
      g.lineWidth = 1 * px;
      g.beginPath();
      g.arc(0, 0, 1.22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * v.speedFrac);
      g.stroke();
    }
  }

  drawQueue(g, v, px, col) {
    // A line of people along the pavement, turning up into the door.
    const n = v.queueDots;
    g.fillStyle = col.fg;
    for (let i = 0; i < n; i++) {
      const d = i * 0.34 + 0.2;
      let x, y;
      if (d < 1.2) {
        x = -0.1;
        y = 1.35 + d;
      } else {
        x = -0.1 - (d - 1.2);
        y = 2.55;
      }
      const wob = Math.sin(this.t * 3 + i * 1.7) * 0.03;
      g.beginPath();
      g.arc(x + wob, y, 0.07, 0, Math.PI * 2);
      g.fill();
    }
  }

  drawParticles(g, px, col, dt) {
    g.fillStyle = col.fg;
    for (const p of this.particles) {
      p.x += p.vx * dt * 0.6;
      p.y += p.vy * dt;
      p.vx *= 0.985;
      p.life -= dt * 0.55;
      g.globalAlpha = Math.max(0, p.life);
      g.beginPath();
      g.arc(p.x, p.y, 0.06, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  drawStreet(g, v, px, col, dt) {
    const W = this.w / (Math.min(this.w, this.h) * this.zoom * this.ds) + 2;
    g.strokeStyle = col.faint;
    g.lineWidth = 1 * px;
    // kerb and road
    line(g, -W, 3.1, W, 3.1);
    line(g, -W, 6.2, W, 6.2);
    g.setLineDash([0.6, 0.6]);
    line(g, -W, 4.65, W, 4.65);
    g.setLineDash([]);
    // pavement before the door
    const half = 1.4;
    line(g, -W, 1.25, -half, 1.25);
    line(g, half, 1.25, W, 1.25);

    // traffic: buses, then trams/trains as the place grows
    if (v.tier >= 2 && Math.random() < dt * (0.15 + v.tier * 0.06)) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const long = v.tier >= 4 && Math.random() < 0.4;
      this.vehicles.push({ x: -dir * W, dir, y: dir > 0 ? 3.9 : 5.4, len: long ? 6 : 2.2, cars: long ? 3 : 1 });
    }
    g.strokeStyle = col.dim;
    for (const veh of this.vehicles) {
      veh.x += veh.dir * dt * (veh.cars > 1 ? 4 : 2.4);
      const carLen = veh.len / veh.cars;
      for (let k = 0; k < veh.cars; k++) {
        g.strokeRect(veh.x - veh.dir * k * (carLen + 0.15) - carLen / 2, veh.y - 0.35, carLen, 0.7);
      }
    }
    this.vehicles = this.vehicles.filter((veh) => Math.abs(veh.x) < W + 8);
  }

  drawBuilding(g, tier, px, col, front, gap) {
    // `front` is the façade line the door sits in; `gap` is half the door opening.
    g.strokeStyle = col.fg;
    g.lineWidth = 1.5 * px;
    const facade = (half) => {
      line(g, -half, front, -gap, front);
      line(g, gap, front, half, front);
    };
    const box = (x0, y0, x1, y1) => g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    const thin = () => {
      g.strokeStyle = col.faint;
      g.lineWidth = 1 * px;
    };
    const thick = () => {
      g.strokeStyle = col.fg;
      g.lineWidth = 1.5 * px;
    };

    if (tier === 0) {
      facade(3.2);
      g.beginPath();
      g.moveTo(-3.2, front);
      g.lineTo(-3.2, -3);
      g.lineTo(3.2, -3);
      g.lineTo(3.2, front);
      g.stroke();
      thin();
      box(-2.6, -2.5, -1.2, -1.8); // counter
      box(1.4, -2.6, 2.6, -0.6); // shelf
      return;
    }
    if (tier === 1) {
      facade(5);
      g.beginPath();
      g.moveTo(-5, front);
      g.lineTo(-5, -4.5);
      g.lineTo(5, -4.5);
      g.lineTo(5, front);
      g.stroke();
      thin();
      for (let i = -3; i <= 3; i += 2) box(i - 0.5, -3.6, i + 0.5, -2.4);
      line(g, -5, -1, -2, -1);
      line(g, 2, -1, 5, -1);
      return;
    }
    if (tier === 2) {
      // department store: big floor plate with a structural grid and escalators
      facade(9);
      g.beginPath();
      g.moveTo(-9, front);
      g.lineTo(-9, -8);
      g.lineTo(9, -8);
      g.lineTo(9, front);
      g.stroke();
      thin();
      for (let x = -6; x <= 6; x += 3) for (let y = -6; y <= -1; y += 2.5) dot(g, x, y, 0.08, col.faint);
      box(-1, -6.5, 1, -3.5);
      line(g, -0.5, -6.5, -0.5, -3.5);
      line(g, 0.5, -6.5, 0.5, -3.5);
      return;
    }
    if (tier === 3) {
      // shopping centre: wings around a domed court
      facade(14);
      g.beginPath();
      g.moveTo(-14, front);
      g.lineTo(-14, -6);
      g.lineTo(-6, -6);
      g.lineTo(-6, -12);
      g.lineTo(6, -12);
      g.lineTo(6, -6);
      g.lineTo(14, -6);
      g.lineTo(14, front);
      g.stroke();
      thin();
      g.beginPath();
      g.arc(0, -6, 3.5, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        line(g, 0, -6, Math.cos(a) * 3.5, -6 + Math.sin(a) * 3.5);
      }
      for (let x = -12; x <= 12; x += 3) if (Math.abs(x) > 5) box(x - 1.2, -4.5, x + 1.2, -1.5);
      return;
    }
    if (tier === 4) {
      // tower: square plan, inner core, plaza
      facade(12);
      box(-12, -22, 12, front);
      thin();
      box(-4, -14, 4, -6);
      box(-2, -12, 2, -8);
      for (let i = -10; i <= 10; i += 4) {
        line(g, i, -22, i, -20);
        line(g, -12, -22 + (i + 10) * 1.1, -10, -22 + (i + 10) * 1.1);
      }
      g.beginPath();
      g.arc(-18, -2, 2.5, 0, Math.PI * 2);
      g.arc(18, -2, 2.5, 0, Math.PI * 2);
      g.stroke();
      return;
    }
    // tier 5+: blocks of city around the HQ
    const span = tier === 5 ? 40 : 70;
    thick();
    facade(14);
    box(-14, -26, 14, front);
    thin();
    const step = tier === 5 ? 9 : 7;
    for (let x = -span; x < span; x += step) {
      for (let y = -span; y < -0.5; y += step) {
        if (x + step > -15 && x < 15 && y + step > -27) continue;
        box(x + 0.8, y + 0.8, x + step - 0.8, y + step - 0.8);
      }
      for (let y = 8; y < span; y += step) box(x + 0.8, y, x + step - 0.8, y + step - 1.6);
    }
    if (tier >= 6) {
      // a river through the city
      g.strokeStyle = col.dim;
      g.beginPath();
      g.moveTo(-span, -45);
      g.bezierCurveTo(-30, -30, 20, -60, span, -38);
      g.stroke();
    }
    if (tier >= 7) {
      // humanity: the globe drawn around everything
      g.strokeStyle = col.dim;
      g.beginPath();
      g.arc(0, -12, 48, 0, Math.PI * 2);
      g.stroke();
      for (let k = 1; k < 4; k++) {
        g.beginPath();
        g.ellipse(0, -12, 48 * (k / 4), 48, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }
}

function line(g, x0, y0, x1, y1) {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

function dot(g, x, y, r, c) {
  g.fillStyle = c;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}
