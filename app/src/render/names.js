// Street names: painted signs on the corners, map-style labels from above, and the name of the street you are walking on.
import * as THREE from 'three';
import { lineDist } from '../data/geo.js';
import { walkLine } from '../plan/plan.js';

const SHORT = {
  Street: 'St',
  Avenue: 'Ave',
  Boulevard: 'Blvd',
  Road: 'Rd',
  Drive: 'Dr',
  Lane: 'Ln',
  Court: 'Ct',
  Place: 'Pl',
  Parkway: 'Pkwy',
  Highway: 'Hwy',
  Terrace: 'Ter',
  Circle: 'Cir',
  North: 'N',
  South: 'S',
  East: 'E',
  West: 'W',
};
const isName = (n) => n && !/[0-9a-f]{8}-/.test(n);
/** The way a sign maker writes it: "N De Anza Blvd". The first and last words only, so "North Street" keeps its North. */
export function shortName(n) {
  const w = n.split(' ');
  if (w.length > 1) w[w.length - 1] = SHORT[w[w.length - 1]] || w[w.length - 1];
  if (w.length > 2) w[0] = SHORT[w[0]] || w[0];
  return w.join(' ');
}

const CW = 768,
  CH = 96,
  TALL = 0.21; // one line of the lettering texture, and its height on the sign in meters
/** Posts and green blades at the corners, with the lettering on both faces. Returns the lettering mesh. */
export function cornerSigns(corners, terrain, kit) {
  const names = [...new Set(corners.flatMap((c) => c.blades.map((b) => b.name)))].filter(isName).slice(0, 80);
  if (!names.length) return null;
  const cv = document.createElement('canvas'),
    rows = Math.ceil(names.length / 2),
    wide = new Map();
  cv.width = CW * 2;
  cv.height = CH * rows;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = "700 66px 'Overpass Variable', 'Highway Gothic', 'Helvetica Neue', Arial, sans-serif";
  names.forEach((n, i) => {
    const t = shortName(n),
      w = g.measureText(t).width,
      k = Math.min(1, (CW - 16) / w);
    g.save();
    g.translate((i % 2) * CW + CW / 2, Math.floor(i / 2) * CH + CH / 2 + 5);
    g.scale(k, 1);
    g.fillText(t, 0, 0);
    g.restore();
    wide.set(n, { i, m: ((w * k) / CH) * TALL });
  });
  const p = [],
    nn = [],
    uv = [],
    ix = [];
  for (const c of corners) {
    const y0 = terrain.at(c.x, c.y) + 0.145;
    kit.put('sign_post', c.x, c.y, y0, 0, { sy: 2.79 / 3.36 });
    c.blades.forEach((b, k) => {
      const t = wide.get(b.name);
      if (!t) return;
      const y = y0 + 2.78 + k * 0.27,
        half = Math.max(0.36, t.m / 2 + 0.07);
      kit.put('sign_blade', c.x, c.y, y, b.a, { sx: half * 2 });
      for (const side of [1, -1]) {
        const u = { x: Math.cos(b.a) * side, y: Math.sin(b.a) * side },
          n = { x: u.y, y: -u.x },
          s = p.length / 3,
          hw = ((CW / CH) * TALL) / 2,
          edge = Math.min(hw, half - 0.02);
        for (const [a, v] of [
          [-1, 0],
          [1, 0],
          [1, 1],
          [-1, 1],
        ]) {
          p.push(c.x + u.x * a * edge + n.x * 0.02, y + 0.015 + v * TALL, -(c.y + u.y * a * edge + n.y * 0.02));
          nn.push(n.x, 0, -n.y);
          uv.push(((t.i % 2) + 0.5 + (a * edge) / hw / 2) / 2, 1 - (Math.floor(t.i / 2) + 1 - v) / rows);
        }
        ix.push(s, s + 1, s + 2, s, s + 2, s + 3);
      }
    });
  }
  const G = new THREE.BufferGeometry();
  G.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  G.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3));
  G.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  G.setIndex(ix);
  const T = new THREE.CanvasTexture(cv);
  T.colorSpace = THREE.SRGBColorSpace;
  T.anisotropy = 8;
  const m = new THREE.Mesh(
    G,
    new THREE.MeshStandardMaterial({
      map: T,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.5,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    }),
  );
  m.userData.free = () => {
    T.dispose();
    m.material.dispose();
  };
  return m;
}

/** Labels laid along the streets while looking from above. They never overlap and hide when a building is in the way. */
export class Labels {
  constructor(box, where) {
    this.box = box;
    this.where = where;
    this.on = true;
    this.pool = [];
    this.tags = [];
    this.kept = new Set();
    this.v = new THREE.Vector3();
  }
  spots(world, streets) {
    if (world.nameSpots) return world.nameSpots;
    const out = [];
    for (const s of streets) {
      if (s.cls === 'service' || !isName(s.name) || s.len < 30) continue;
      const L = walkLine(s.pts, 6);
      for (let i = 3; i < L.length; i += 6)
        out.push({ name: s.name, x: L[i].x, y: L[i].y, u: L[i].u, big: s.kind === 'main' || s.kind === 'avenue' || s.kind === 'ped' ? 1 : 0 });
    }
    return (world.nameSpots = out);
  }
  /** Known buildings that exist today, biggest first. Only their names from the map are used. */
  landmarks(world, list) {
    if (world.landmarks) return world.landmarks;
    const seen = new Set();
    return (world.landmarks = list
      .filter((b) => b.existing && b.name && b.name.length < 34 && b.H)
      .sort((p, q) => q.area * q.stories - p.area * p.stories)
      .filter((b) => !seen.has(b.name) && seen.add(b.name))
      .slice(0, 40));
  }
  update(view) {
    const world = view.worlds[view.mode],
      show = this.on && world;
    this.box.hidden = !show || !!view.walk;
    this.where.hidden = !show || !view.walk;
    if (!show) return;
    const streets = view.plans[view.mode].streets;
    if (view.walk) return this.street(view.walk, streets);
    const { cam, w, h, terrain, ctl } = view,
      P = cam.position,
      at = (x, y, z) => {
        const q = this.v.set(x, y, z).project(cam);
        return q.z < 1 ? { x: ((q.x + 1) / 2) * w, y: ((1 - q.y) / 2) * h } : null;
      },
      list = [],
      side = document.getElementById('panel')?.getBoundingClientRect(),
      left = side && side.height > 200 && side.right < w * 0.5 ? side.right : 0;
    for (const s of this.spots(world, streets)) {
      const y = terrain.at(s.x, s.y) + 0.5,
        far = Math.hypot(s.x - P.x, y - P.y, -s.y - P.z);
      if (far > 900) continue;
      const a = at(s.x, y, -s.y);
      if (!a || a.x < left + 60 || a.y < 20 || a.x > w - 20 || a.y > h - 20) continue;
      list.push({ s, a, y, far, rank: Math.hypot(s.x - ctl.target.x, -s.y - ctl.target.z) - s.big * 90 - (this.kept.has(s) ? 140 : 0) });
    }
    list.sort((a, b) => a.rank - b.rank);
    const taken = [],
      shown = [];
    for (const o of list) {
      if (shown.length > 26) break;
      const { s, a, y } = o;
      if (shown.some((q) => q.s.name === s.name && Math.hypot(q.a.x - a.x, q.a.y - a.y) < 380)) continue;
      const b = at(s.x + s.u.x * 8, y, -(s.y + s.u.y * 8));
      if (!b) continue;
      let t = Math.atan2(b.y - a.y, b.x - a.x);
      if (Math.cos(t) < 0) t += Math.PI;
      const size = Math.max(12, Math.min(17, 5200 / o.far)),
        half = s.name.length * size * 0.29,
        dots = [];
      for (let d = -half; d <= half + 1; d += size) dots.push({ x: a.x + Math.cos(t) * d, y: a.y + Math.sin(t) * d });
      if (dots[0].x < left + 8 || dots[dots.length - 1].x > w - 8) continue;
      if (dots.some((d) => taken.some((q) => Math.hypot(q.x - d.x, q.y - d.y) < size * 1.9))) continue;
      if (this.blocked(world, s, y, P)) continue;
      taken.push(...dots);
      shown.push({ ...o, t, size });
    }
    let used = 0;
    for (const b of this.landmarks(world, view.plans[view.mode].buildings)) {
      if (used > 11) break;
      const y = (b.tip || b.H + (b.roof && b.roof !== 'flat' ? 4 : 0)) + 2,
        far = Math.hypot(b.c.x - P.x, y - P.y, -b.c.y - P.z);
      if (far > 620) continue;
      const a = at(b.c.x, y, -b.c.y),
        half = b.name.length * 3.7 + 9;
      if (!a || a.x - half < left + 8 || a.x + half > w - 8 || a.y < 24 || a.y > h - 90) continue;
      let hit = false;
      for (let d = -half; d <= half + 1 && !hit; d += 12) hit = taken.some((q) => Math.abs(q.x - a.x - d) < 15 && Math.abs(q.y - a.y) < 21);
      if (hit || this.blocked(world, b.c, y, P)) continue;
      for (let d = -half; d <= half + 1; d += 12) taken.push({ x: a.x + d, y: a.y });
      let e = this.tags[used++];
      if (!e) {
        e = document.createElement('b');
        this.box.append(e);
        this.tags.push(e);
      }
      if (e.textContent !== b.name) e.textContent = b.name;
      e.hidden = false;
      e.style.transform = `translate(${a.x.toFixed(1)}px,${a.y.toFixed(1)}px) translate(-50%,-50%)`;
    }
    for (let i = used; i < this.tags.length; i++) this.tags[i].hidden = true;
    this.kept = new Set(shown.map((o) => o.s));
    shown.forEach((o, i) => {
      let e = this.pool[i];
      if (!e) {
        e = document.createElement('span');
        this.box.append(e);
        this.pool.push(e);
      }
      if (e.textContent !== o.s.name) e.textContent = o.s.name;
      e.hidden = false;
      e.style.fontSize = o.size.toFixed(1) + 'px';
      e.style.transform = `translate(${o.a.x.toFixed(1)}px,${o.a.y.toFixed(1)}px) rotate(${o.t.toFixed(3)}rad) translate(-50%,-50%)`;
    });
    for (let i = shown.length; i < this.pool.length; i++) this.pool[i].hidden = true;
  }
  /** Does a building stand between this spot and the camera? */
  blocked(world, s, y, P) {
    const dx = P.x - s.x,
      dy = -P.z - s.y,
      dz = P.y - y,
      L = Math.hypot(dx, dy) || 1;
    for (let t = 3; t < Math.min(L, 90); t += 3) {
      const z = y + (dz * t) / L;
      if (z - y > 32) return false;
      if (world.roof(s.x + (dx * t) / L, s.y + (dy * t) / L) > z) return true;
    }
    return false;
  }
  street(p, streets) {
    let here = null,
      d = 14;
    for (const s of streets)
      if (s.cls !== 'service' && isName(s.name)) {
        const q = lineDist(p, s.pts) - s.half;
        if (q < d) {
          d = q;
          here = s.name;
        }
      }
    let next = null;
    d = 70;
    for (const s of streets)
      if (here && s.cls !== 'service' && isName(s.name) && s.name !== here) {
        const q = lineDist(p, s.pts);
        if (q < d) {
          d = q;
          next = s.name;
        }
      }
    const text = here ? shortName(here) + (next ? ` near ${shortName(next)}` : '') : '';
    if (this.where.textContent !== text) this.where.textContent = text;
    this.where.hidden = !text;
  }
}
