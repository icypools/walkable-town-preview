// Small geometry helpers. Local coordinates are meters: x east, y north, around a chosen origin.
export const EARTH = 6378137,
  DEG = Math.PI / 180;
export function makeLocal(lat0, lon0) {
  const k = Math.cos(lat0 * DEG);
  return {
    lat0,
    lon0,
    toXY: (lat, lon) => ({ x: (lon - lon0) * DEG * EARTH * k, y: (lat - lat0) * DEG * EARTH }),
    toLatLon: (x, y) => ({ lat: lat0 + y / (DEG * EARTH), lon: lon0 + x / (DEG * EARTH * k) }),
  };
}
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function signedArea(p) {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i],
      b = p[(i + 1) % n];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
export const area = (p) => Math.abs(signedArea(p));
export function centroid(p) {
  let x = 0,
    y = 0,
    s = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i],
      b = p[(i + 1) % n],
      c = a.x * b.y - b.x * a.y;
    s += c;
    x += (a.x + b.x) * c;
    y += (a.y + b.y) * c;
  }
  if (Math.abs(s) < 1e-6) {
    const m = { x: 0, y: 0 };
    for (const q of p) {
      m.x += q.x / p.length;
      m.y += q.y / p.length;
    }
    return m;
  }
  return { x: x / (3 * s), y: y / (3 * s) };
}
export function inPoly(q, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (p[i].y > q.y !== p[j].y > q.y && q.x < ((p[j].x - p[i].x) * (q.y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) c = !c;
  return c;
}
export function segDist(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    L = dx * dx + dy * dy,
    t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export const lineDist = (p, pts) => {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]));
  return d;
};
export const lineLen = (pts) => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
};
/** Smallest rectangle around a polygon: { c, u (long axis), v, hw, hd, fill } */
export function minRect(p) {
  let best = null;
  const A = area(p);
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = p[(i + 1) % p.length],
      L = dist(a, b);
    if (L < 1) continue;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L },
      v = { x: -u.y, y: u.x };
    let x0 = 1e9,
      x1 = -1e9,
      y0 = 1e9,
      y1 = -1e9;
    for (const q of p) {
      const s = q.x * u.x + q.y * u.y,
        t = q.x * v.x + q.y * v.y;
      x0 = Math.min(x0, s);
      x1 = Math.max(x1, s);
      y0 = Math.min(y0, t);
      y1 = Math.max(y1, t);
    }
    const S = (x1 - x0) * (y1 - y0);
    if (!best || S < best.S - 1e-6) {
      const cs = (x0 + x1) / 2,
        ct = (y0 + y1) / 2;
      best = { S, c: { x: u.x * cs + v.x * ct, y: u.y * cs + v.y * ct }, u, v, hw: (x1 - x0) / 2, hd: (y1 - y0) / 2 };
    }
  }
  if (!best) return null;
  if (best.hd > best.hw) {
    const { u, v, hw, hd } = best;
    best.u = v;
    best.v = { x: -u.x, y: -u.y };
    best.hw = hd;
    best.hd = hw;
  }
  best.fill = A / best.S;
  return best;
}
export const rectPts = (r) =>
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([s, t]) => ({ x: r.c.x + r.u.x * r.hw * s + r.v.x * r.hd * t, y: r.c.y + r.u.y * r.hw * s + r.v.y * r.hd * t }));
/** Do two convex polygons overlap (separating axis test), with an extra margin in meters? */
export function convexOverlap(p, q, margin = 0) {
  for (const [a, b] of [
    [p, q],
    [q, p],
  ]) {
    for (let i = 0; i < a.length; i++) {
      const s = a[i],
        t = a[(i + 1) % a.length],
        L = dist(s, t);
      if (L < 1e-6) continue;
      const nx = (t.y - s.y) / L,
        ny = -(t.x - s.x) / L;
      let a0 = 1e9,
        a1 = -1e9,
        b0 = 1e9,
        b1 = -1e9;
      for (const r of a) {
        const d = r.x * nx + r.y * ny;
        a0 = Math.min(a0, d);
        a1 = Math.max(a1, d);
      }
      for (const r of b) {
        const d = r.x * nx + r.y * ny;
        b0 = Math.min(b0, d);
        b1 = Math.max(b1, d);
      }
      if (a1 + margin <= b0 || b1 + margin <= a0) return false;
    }
  }
  return true;
}
/** Removes points that barely bend the outline. */
export function tidy(pts, tol = 0.35, closed = true) {
  let p = pts.filter((q, i) => i === 0 || dist(q, pts[i - 1]) > 0.3);
  if (closed && p.length > 1 && dist(p[0], p[p.length - 1]) < 0.3) p = p.slice(0, -1);
  for (let pass = 0; pass < 3; pass++) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      if (!closed && (i === 0 || i === p.length - 1)) {
        out.push(p[i]);
        continue;
      }
      const a = out.length ? out[out.length - 1] : p[(i - 1 + p.length) % p.length],
        b = p[(i + 1) % p.length];
      if (segDist(p[i], a, b) > tol) out.push(p[i]);
    }
    if (out.length === p.length || (closed && out.length < 4)) break;
    p = out;
  }
  return p;
}
/** Stable 0..1 random for a key. */
export function hash(...k) {
  let h = 2166136261;
  const s = k.join(':');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function rng(seed) {
  let s = (hash(seed) * 4294967296) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Bucket grid for neighbour lookups. */
export class Grid {
  constructor(cell = 30) {
    this.c = cell;
    this.m = new Map();
  }
  add(it, p, r = 0) {
    const c = this.c;
    for (let i = Math.floor((p.x - r) / c); i <= Math.floor((p.x + r) / c); i++)
      for (let j = Math.floor((p.y - r) / c); j <= Math.floor((p.y + r) / c); j++) {
        const k = i * 100003 + j;
        const l = this.m.get(k);
        if (l) l.push(it);
        else this.m.set(k, [it]);
      }
  }
  near(p, r = 0) {
    const c = this.c,
      out = new Set();
    for (let i = Math.floor((p.x - r) / c); i <= Math.floor((p.x + r) / c); i++)
      for (let j = Math.floor((p.y - r) / c); j <= Math.floor((p.y + r) / c); j++) for (const it of this.m.get(i * 100003 + j) || []) out.add(it);
    return out;
  }
}
