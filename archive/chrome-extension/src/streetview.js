/*
 * Draws the proposal into Google Street View: 3D buildings in a chosen architecture style, plazas,
 * trees and bike lanes, projected with the Street View camera read from the URL.
 * Buildings that stay are "cut out" of the drawing so the real photo shows through them.
 */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const geo = isNode ? require('./geo.js') : root.WN.geo;
  const { STYLES, ORDER } = isNode ? require('./styles.js') : root.WN.styles;
  const rand = isNode ? require('./analyze.js').rand : (...a) => root.WN.analyze.rand(...a);
  const DEG = Math.PI / 180;
  const CAM_H = 2.5;        // GUESS: Street View car camera height in meters
  const NEAR = 0.8, MAX_DIST = 280, DETAIL_DIST = 150, GROUND_DIST = 140;
  const GROUND_H = 4.4, FLOOR_H = 3.1, HOUSE_FLOOR = 3.0;
  const SUN = (() => { const x = -0.45, y = -0.89; return { x, y }; })(); // light from the south-southwest

  /** Reads a Street View camera from the URL, e.g. @30.74,-99.23,3a,75y,90h,95t/data=!3m6!1e1... */
  function parseStreetViewUrl(url) {
    // Google leaves out parts that are at their default: "0h" (facing due north) and "90t" (level) are often
    // missing, e.g. "@37.32,-122.03,74a,75y,90t" or "...,3a,75y/". Treat each as optional.
    const m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)a(?:,(\d+(?:\.\d+)?)y)?(?:,(-?\d+(?:\.\d+)?)h)?(?:,(\d+(?:\.\d+)?)t)?(?=[,/?!]|$)/.exec(url);
    if (!m) return null;
    const isSV = /!1e1(?!\d)/.test(url) || (parseFloat(m[3]) < 10 && m[4] != null);
    if (!isSV) return null;
    return { lat: +m[1], lon: +m[2], fov: m[4] != null ? +m[4] : 75, heading: m[5] != null ? +m[5] : 0, pitch: (m[6] != null ? +m[6] : 90) - 90 };
  }

  function makeCamera(cam, W, H) {
    const h = cam.heading * DEG, p = cam.pitch * DEG;
    const fx = Math.sin(h), fy = Math.cos(h);
    const r = [Math.cos(h), -Math.sin(h), 0];
    const fw = [fx * Math.cos(p), fy * Math.cos(p), Math.sin(p)];
    const up = [-fx * Math.sin(p), -fy * Math.sin(p), Math.cos(p)];
    const focal = (W / 2) / Math.tan((cam.fov * DEG) / 2); // GUESS: "y" in the URL is the horizontal field of view
    return {
      W, H, focal, local: geo.makeLocal(cam.lat, cam.lon),
      toCam(x, y, z) {
        const dz = z - CAM_H;
        return { X: x * r[0] + y * r[1], Y: x * up[0] + y * up[1] + dz * up[2], Z: x * fw[0] + y * fw[1] + dz * fw[2] };
      },
      proj(c) { return [W / 2 + (focal * c.X) / c.Z, H / 2 - (focal * c.Y) / c.Z]; },
    };
  }

  // ---------- color helpers ----------
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  // ---------- drawing primitives ----------
  /** Fills a 3D polygon (array of [x,y,z]) after clipping it to the near plane. */
  function poly(ctx, cam, pts, fill) {
    let cs = pts.map((p) => cam.toCam(p[0], p[1], p[2]));
    const out = [];
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i], b = cs[(i + 1) % cs.length];
      const ain = a.Z >= NEAR, bin = b.Z >= NEAR;
      if (ain) out.push(a);
      if (ain !== bin) {
        const t = (NEAR - a.Z) / (b.Z - a.Z);
        out.push({ X: a.X + (b.X - a.X) * t, Y: a.Y + (b.Y - a.Y) * t, Z: NEAR });
      }
    }
    if (out.length < 3) return false;
    ctx.beginPath();
    out.forEach((c, i) => { const [x, y] = cam.proj(c); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    return true;
  }

  /** Rectangle on a wall: u along the wall (meters from a), z height, d offset outward from the wall. */
  function wallRect(ctx, cam, w, u0, u1, z0, z1, fill, d = 0.02, d1 = d) {
    const P = (u, z, dd) => [w.a.x + w.t.x * u + w.n.x * dd, w.a.y + w.t.y * u + w.n.y * dd, z];
    return poly(ctx, cam, [P(u0, z0, d), P(u1, z0, d), P(u1, z1, d1), P(u0, z1, d1)], fill);
  }
  function wallArch(ctx, cam, w, u0, u1, z0, z1, fill) {
    const P = (u, z) => [w.a.x + w.t.x * u + w.n.x * 0.03, w.a.y + w.t.y * u + w.n.y * 0.03, z];
    const r = (u1 - u0) / 2, cu = u0 + r, zs = z1 - r, pts = [P(u0, z0), P(u1, z0), P(u1, zs)];
    for (let i = 1; i < 8; i++) { const a = (i / 8) * Math.PI; pts.push(P(cu + r * Math.cos(a), zs + r * Math.sin(a))); }
    pts.push(P(u0, zs));
    return poly(ctx, cam, pts, fill);
  }

  function tree(ctx, cam, t) {
    const base = cam.toCam(t.x, t.y, 0), top = cam.toCam(t.x, t.y, t.h - t.r * 0.8), crown = cam.toCam(t.x, t.y, t.h - t.r);
    if (crown.Z < NEAR || base.Z < NEAR) return;
    const [bx, by] = cam.proj(base), [tx, ty] = cam.proj(top), [cx, cy] = cam.proj(crown);
    ctx.strokeStyle = '#5a4632'; ctx.lineWidth = Math.max(1, (cam.focal * 0.3) / base.Z);
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    const R = (cam.focal * t.r) / crown.Z;
    ctx.fillStyle = t.color; ctx.beginPath(); ctx.ellipse(cx, cy, R, R * 0.9, 0, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,220,0.13)'; ctx.beginPath(); ctx.ellipse(cx - R * 0.25, cy - R * 0.3, R * 0.55, R * 0.45, 0, 0, 2 * Math.PI); ctx.fill();
  }

  function umbrella(ctx, cam, u) {
    const c = cam.toCam(u.x, u.y, 2.3), b = cam.toCam(u.x, u.y, 0);
    if (c.Z < NEAR || b.Z < NEAR) return;
    const [cx, cy] = cam.proj(c), [bx, by] = cam.proj(b), R = (cam.focal * 1.3) / c.Z;
    ctx.strokeStyle = '#444'; ctx.lineWidth = Math.max(1, (cam.focal * 0.06) / c.Z);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(bx, by); ctx.stroke();
    ctx.fillStyle = u.color; ctx.beginPath(); ctx.ellipse(cx, cy, R, R * 0.28, 0, Math.PI, 2 * Math.PI); ctx.fill();
    const tb = cam.toCam(u.x, u.y, 0.75), [tx, ty] = cam.proj(tb), TR = (cam.focal * 0.45) / tb.Z;
    ctx.fillStyle = '#e9e4da'; ctx.beginPath(); ctx.ellipse(tx, ty, TR, TR * 0.25, 0, 0, 2 * Math.PI); ctx.fill();
  }

  // ---------- buildings ----------
  function ccw(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; }
    return s > 0 ? pts : pts.slice().reverse();
  }
  function walls(pts) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.3) continue;
      const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      out.push({ a, b, L, t, n: { x: t.y, y: -t.x } });
    }
    return out;
  }
  function closestDist(pts) {
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
    }
    return best;
  }
  /** Main axis = direction of the longest edge; used for pitched roofs. */
  function ridgeOf(pts) {
    let best = null;
    for (const w of walls(pts)) if (!best || w.L > best.L) best = w;
    const c = geo.centroid(pts), t = best.t;
    let umin = Infinity, umax = -Infinity, vmax = 0;
    for (const p of pts) {
      const u = (p.x - c.x) * t.x + (p.y - c.y) * t.y, v = Math.abs(-(p.x - c.x) * t.y + (p.y - c.y) * t.x);
      umin = Math.min(umin, u); umax = Math.max(umax, u); vmax = Math.max(vmax, v);
    }
    return { c, t, umin, umax, half: vmax };
  }

  function pickStyle(lot, styleKey, seed) {
    if (styleKey !== 'mixed') return STYLES[styleKey];
    const pool = lot.kind === 'housing' ? ['rowhouse', 'nordic', 'modern', 'spanish', 'mainstreet']
      : ['mainstreet', 'modern', 'parisian', 'spanish', 'nordic'];
    return STYLES[pool[Math.floor(rand(lot.id, seed, 'style') * pool.length)]];
  }

  function drawBuilding(ctx, cam, b, opts) {
    const { st, pts, lot, seed } = b;
    const housing = lot.kind === 'housing';
    const g = housing ? HOUSE_FLOOR : GROUND_H, f = housing ? HOUSE_FLOOR : FLOOR_H;
    const H = g + (lot.stories - 1) * f;
    const detail = b.dist < DETAIL_DIST;
    const ws = walls(pts);
    const roofRise = st.roof === 'gable' ? 0.75 : st.roof === 'tile' ? 0.38 : 0;

    // Pitched roofs first (they're behind the street-facing walls at street level).
    if (roofRise) {
      const r = ridgeOf(pts), rise = Math.min(6, r.half * roofRise);
      const onRidge = (p) => {
        const u = Math.max(r.umin, Math.min(r.umax, (p.x - r.c.x) * r.t.x + (p.y - r.c.y) * r.t.y));
        return [r.c.x + r.t.x * u, r.c.y + r.t.y * u, H + rise];
      };
      for (const w of ws) {
        const a = [w.a.x, w.a.y, H], bb = [w.b.x, w.b.y, H], ra = onRidge(w.a), rb = onRidge(w.b);
        const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
        if (w.n.x * -mid.x + w.n.y * -mid.y <= 0 && H + rise < CAM_H) continue;
        const gableEnd = Math.abs(w.t.x * r.t.x + w.t.y * r.t.y) < 0.3;
        poly(ctx, cam, [a, bb, rb, ra], gableEnd ? shade(b.wall0, 0.9) : shade(st.roofColor || '#555', 0.85 + 0.15 * (w.n.x * SUN.x + w.n.y * SUN.y)));
      }
    }

    for (const w of ws) {
      const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
      if (w.n.x * -mid.x + w.n.y * -mid.y <= 0) continue; // faces away from the camera
      const light = 0.78 + 0.22 * (w.n.x * SUN.x + w.n.y * SUN.y);
      // Split long walls into narrower "buildings" so blocks read as a street of different fronts.
      const segs = [];
      const unit = housing && lot.type === 'townhomes' ? 6 : st.splitFacades ? 9 : 14;
      if (w.L > unit * 1.6) {
        let u = 0, k = 0;
        while (u < w.L - 0.5) {
          const len = Math.min(w.L - u, unit * (0.7 + 0.7 * rand(lot.id, seed, 'seg' + k)));
          segs.push([u, w.L - (u + len) < unit * 0.4 ? w.L : u + len]); u = segs[segs.length - 1][1]; k++;
        }
      } else segs.push([0, w.L]);

      segs.forEach(([u0, u1], k) => {
        const col = st.walls[Math.floor(rand(lot.id, seed, 'c' + k + ':' + Math.round(w.a.x)) * st.walls.length)];
        wallRect(ctx, cam, w, u0, u1, 0, H, shade(col, light), 0);
        if (!detail) {
          // Far away: a simple band of windows per floor is enough.
          for (let fl = 1; fl < lot.stories; fl++) wallRect(ctx, cam, w, u0 + 0.6, u1 - 0.6, g + (fl - 1) * f + 0.9, g + (fl - 1) * f + 2.3, shade(st.glass, 0.9));
          return;
        }
        const nb = Math.max(1, Math.round((u1 - u0) / st.bay)), bw = (u1 - u0) / nb;
        // Ground floor
        for (let i = 0; i < nb; i++) {
          const b0 = u0 + i * bw, c = b0 + bw / 2;
          if (lot.kind === 'mixed_use') {
            if (st.ground === 'arcade') wallArch(ctx, cam, w, b0 + bw * 0.12, b0 + bw * 0.88, 0, g - 0.5, 'rgba(40,32,28,0.85)');
            else {
              wallRect(ctx, cam, w, b0 + bw * 0.08, b0 + bw * 0.92, 0.35, g - 1.1, shade(st.glass, 1.15));
              wallRect(ctx, cam, w, b0 + bw * 0.06, b0 + bw * 0.94, g - 1.0, g - 0.55, shade(st.trim, 0.95));
              if (st.awnings.length && rand(lot.id, seed, 'aw' + i + k) < 0.6) {
                const ac = st.awnings[Math.floor(rand(lot.id, seed, 'ac' + k) * st.awnings.length)];
                wallRect(ctx, cam, w, b0 + bw * 0.1, b0 + bw * 0.9, g - 1.15, g - 1.8, shade(ac, light), 0.05, 1.3);
              }
            }
          } else {
            const isDoor = i === Math.floor(nb / 2) || (lot.type === 'townhomes' && i % 2 === 0);
            if (isDoor) {
              wallRect(ctx, cam, w, c - 0.55, c + 0.55, st.ground === 'stoop' ? 1.2 : 0.1, 2.4 + (st.ground === 'stoop' ? 1.1 : 0), shade(st.trim, 0.45));
              if (st.ground === 'stoop') wallRect(ctx, cam, w, c - 0.8, c + 0.8, 0, 1.2, shade(st.walls[0], 0.7), 0.02, 2.0);
            } else drawWindow(ctx, cam, w, st, c, bw, 0.9, f, light);
          }
        }
        // Upper floors
        for (let fl = 1; fl < lot.stories; fl++) {
          const z0 = g + (fl - 1) * f;
          for (let i = 0; i < nb; i++) {
            const c = u0 + i * bw + bw / 2;
            drawWindow(ctx, cam, w, st, c, bw, z0 + 0.8, f, light);
            if (st.balcony && !st.ironwork && fl % 2 === 1 && rand(lot.id, seed, 'b' + fl + i) < 0.5) {
              wallRect(ctx, cam, w, c - bw * 0.42, c + bw * 0.42, z0 + 0.05, z0 + 0.25, shade(st.trim, 1.0), 0.02, 1.2);
              wallRect(ctx, cam, w, c - bw * 0.42, c + bw * 0.42, z0 + 0.25, z0 + 1.2, 'rgba(60,70,75,0.35)', 1.2, 1.2);
            }
          }
          if (st.ironwork && (fl === 1 || fl === lot.stories - 1))
            wallRect(ctx, cam, w, u0 + 0.3, u1 - 0.3, z0 + 0.1, z0 + 1.1, 'rgba(25,25,28,0.55)', 0.5, 0.5);
        }
        if (st.cornice) wallRect(ctx, cam, w, u0, u1, H - st.cornice, H, shade(st.trim, light), 0.02, 0.35);
      });

      if (st.roof === 'mansard') {
        const P = (p, d, z) => [p.x - w.n.x * d, p.y - w.n.y * d, z];
        poly(ctx, cam, [P(w.a, 0, H), P(w.b, 0, H), P(w.b, 1.6, H + 3), P(w.a, 1.6, H + 3)], shade(st.roofColor, light));
        if (detail) {
          const nb = Math.max(1, Math.round(w.L / (st.bay * 2)));
          for (let i = 0; i < nb; i++) {
            const c = (i + 0.5) * (w.L / nb);
            wallRect(ctx, cam, { a: { x: w.a.x - w.n.x * 0.8, y: w.a.y - w.n.y * 0.8 }, t: w.t, n: w.n }, c - 0.6, c + 0.6, H + 0.6, H + 2.3, shade(st.trim, light), 0.1);
            wallRect(ctx, cam, { a: { x: w.a.x - w.n.x * 0.8, y: w.a.y - w.n.y * 0.8 }, t: w.t, n: w.n }, c - 0.4, c + 0.4, H + 0.8, H + 2.0, shade(st.glass, 1), 0.15);
          }
        }
      }
    }
  }

  function drawWindow(ctx, cam, w, st, c, bw, z0, f, light) {
    const ww = bw * st.winW, wh = f * st.winH;
    if (st.arched) {
      wallArch(ctx, cam, w, c - ww / 2 - 0.1, c + ww / 2 + 0.1, z0 - 0.1, z0 + wh + 0.1, shade(st.trim, light));
      wallArch(ctx, cam, w, c - ww / 2, c + ww / 2, z0, z0 + wh, shade(st.glass, 1));
    } else {
      wallRect(ctx, cam, w, c - ww / 2 - 0.12, c + ww / 2 + 0.12, z0 - 0.15, z0 + wh + 0.12, shade(st.trim, light));
      wallRect(ctx, cam, w, c - ww / 2, c + ww / 2, z0, z0 + wh, shade(st.glass, 1.05), 0.03);
    }
  }

  // ---------- scene ----------
  function render(ctx, view, result, opts) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!result || result.verdict !== 'candidate') return { drawn: 0 };
    const cam = makeCamera(view, W, H);
    const toXY = (ll) => ccw(ll.map((p) => cam.local.toXY(p.lat, p.lon)));
    const seed = opts.seed || 1, styleKey = opts.style || 'mixed';
    const items = [];

    for (const lot of result.proposal.lots) {
      if (lot.kind === 'keep') continue;
      const pts = toXY(lot.latlon), dist = closestDist(pts);
      if (dist > MAX_DIST || dist < 1) continue;
      const st = pickStyle(lot, styleKey, seed);
      // Big parking lots: leave a 4 m sidewalk around the new block.
      const inset = lot.from === 'parking lot' ? 4 : 0;
      const c = geo.centroid(pts);
      const ptsIn = inset ? pts.map((p) => { const d = Math.hypot(p.x - c.x, p.y - c.y) || 1; const k = Math.max(0.5, (d - inset) / d); return { x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k }; }) : pts;
      items.push({ type: 'b', dist: closestDist(ptsIn), pts: ptsIn, lot, st, seed, wall0: st.walls[0] });
    }
    for (const e of result.proposal.existing || []) {
      const pts = toXY(e.latlon), dist = closestDist(pts);
      if (dist > MAX_DIST) continue;
      items.push({ type: 'cut', dist, pts, h: e.levels ? e.levels * 3.4 + 0.8 : 6.5 });
    }

    // Ground: plazas, car-free street, bike lanes. Trees and umbrellas go into the depth-sorted list.
    const ground = [];
    const treeColor = (k) => ['#4d7a35', '#5b8a3c', '#43702f', '#6a9445'][Math.floor(rand(k, seed, 't') * 4)];
    for (const p of result.proposal.plazas || []) {
      const pts = toXY(p.latlon), dist = closestDist(pts);
      if (dist > GROUND_DIST) continue;
      ground.push({ pts, fill: p.kind === 'square' ? 'rgba(214,203,184,0.96)' : 'rgba(222,212,194,0.95)' });
      if (p.kind === 'square') {
        const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
        for (let x = Math.min(...xs) + 5; x < Math.max(...xs); x += 9) for (let y = Math.min(...ys) + 5; y < Math.max(...ys); y += 9) {
          if (!inside({ x, y }, pts)) continue;
          const id = Math.round(x) + ',' + Math.round(y);
          if (rand(id, seed, 'sq') < 0.55) items.push({ type: 'tree', dist: Math.hypot(x, y), t: { x, y, h: 7.5, r: 2.8, color: treeColor(id) } });
          else if (rand(id, seed, 'um') < 0.5) items.push({ type: 'umb', dist: Math.hypot(x, y), u: { x, y, color: ['#f3efe6', '#7a1f2b', '#2f5d50'][Math.floor(rand(id, seed, 'uc') * 3)] } });
        }
      }
    }
    for (const s of result.proposal.streets) {
      if (s.kind !== 'complete_street' && s.kind !== 'pedestrian') continue;
      const line = s.latlon.map((p) => cam.local.toXY(p.lat, p.lon));
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 1 || Math.min(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)) > GROUND_DIST) continue;
        const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: t.y, y: -t.x };
        if (s.kind === 'complete_street') {
          for (const side of [1, -1]) {
            const o0 = side * 5.2, o1 = side * 7.0; // GUESS: curb-side bike lane on a ~16 m wide arterial
            ground.push({ pts: [{ x: a.x + n.x * o0, y: a.y + n.y * o0 }, { x: b.x + n.x * o0, y: b.y + n.y * o0 }, { x: b.x + n.x * o1, y: b.y + n.y * o1 }, { x: a.x + n.x * o1, y: a.y + n.y * o1 }], fill: 'rgba(58,140,79,0.82)' });
          }
        }
        const off = s.kind === 'pedestrian' ? 6.5 : 9;
        for (let u = 4; u < L; u += s.kind === 'pedestrian' ? 9 : 12) for (const side of [1, -1]) {
          const x = a.x + t.x * u + n.x * off * side, y = a.y + t.y * u + n.y * off * side, id = `${Math.round(x)},${Math.round(y)}`;
          items.push({ type: 'tree', dist: Math.hypot(x, y), t: { x, y, h: 7, r: 2.6, color: treeColor(id) } });
          if (s.kind === 'pedestrian' && rand(id, seed, 'cafe') < 0.4) {
            const ux = a.x + t.x * (u + 4) + n.x * (off - 2.2) * side, uy = a.y + t.y * (u + 4) + n.y * (off - 2.2) * side;
            items.push({ type: 'umb', dist: Math.hypot(ux, uy), u: { x: ux, y: uy, color: ['#f3efe6', '#c48a2c', '#2f5d50'][Math.floor(rand(id, seed, 'uc') * 3)] } });
          }
        }
      }
    }
    for (const gr of ground) poly(ctx, cam, gr.pts.map((p) => [p.x, p.y, 0.02]), gr.fill);

    items.sort((a, b) => b.dist - a.dist);
    let drawn = 0;
    for (const it of items) {
      if (it.type === 'b') { drawBuilding(ctx, cam, it, opts); drawn++; }
      else if (it.type === 'tree') tree(ctx, cam, it.t);
      else if (it.type === 'umb') umbrella(ctx, cam, it.u);
      else if (it.type === 'cut') {
        // Existing building in front: erase our drawing there so the real building shows.
        ctx.globalCompositeOperation = 'destination-out';
        for (const w of walls(it.pts)) poly(ctx, cam, [[w.a.x, w.a.y, -0.5], [w.b.x, w.b.y, -0.5], [w.b.x, w.b.y, it.h], [w.a.x, w.a.y, it.h]], '#000');
        poly(ctx, cam, it.pts.map((p) => [p.x, p.y, it.h]), '#000');
        ctx.globalCompositeOperation = 'source-over';
        if (opts.debug) for (const w of walls(it.pts)) poly(ctx, cam, [[w.a.x, w.a.y, 0], [w.b.x, w.b.y, 0], [w.b.x, w.b.y, it.h], [w.a.x, w.a.y, it.h]], 'rgba(0,120,255,0.25)');
      }
    }
    return { drawn, items: items.length };
  }

  function inside(p, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  }

  const api = { parseStreetViewUrl, makeCamera, render, STYLE_ORDER: ORDER };
  if (isNode) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { sv: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
