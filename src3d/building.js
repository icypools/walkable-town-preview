// Turns generated building footprints into detailed 3D buildings in a chosen architectural style:
// textured walls, real window frames with reflective glass, shopfronts you can see into, cornices,
// balconies, porches, stoops, dormers, turrets, and the roof forms of each style.
import * as THREE from 'three';
import { pbr, TINTED, signAtlas, SIGN_COUNT, awningAtlas, interiorAtlas, windowAtlas } from './pbr.js';

const GROUND_H = 5.0, FLOOR_H = 3.3, DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

// ---------- small helpers ----------
export function mergeList(list) {
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const keys = Object.keys(geos[0].attributes).filter((k) => geos.every((g) => g.attributes[k]));
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const k of keys) {
    const size = geos[0].attributes[k].itemSize, arr = new Float32Array(n * size);
    let o = 0; for (const g of geos) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
    out.setAttribute(k, new THREE.BufferAttribute(arr, size));
  }
  return out;
}
function colorize(g, color) {
  if (g.index) g = g.toNonIndexed();
  const c = color instanceof THREE.Color ? color : new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(Math.max(0.001, x1 - x0), Math.max(0.001, y1 - y0), Math.max(0.001, z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
/** Planar quad in facade space (x along wall, y up), at depth z, UVs in meters with offsets. */
function fquad(x0, x1, y0, y1, z, u0 = 0, v0 = 0) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const a = u0 + x0, b = u0 + x1, c = v0 + y0, d = v0 + y1;
  g.setAttribute('uv', new THREE.Float32BufferAttribute([a, c, b, c, b, d, a, c, b, d, a, d], 2));
  return g;
}
function shapeGeo(shape, z = 0, u0 = 0) { // ShapeGeometry in facade space, uv = shape coords (meters)
  const g = new THREE.ShapeGeometry(shape, 12).toNonIndexed(); g.translate(0, 0, z);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + u0);
  return g;
}
function prism(shape, depth) { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 }); return g.toNonIndexed(); }
/** Matrix mapping facade space (x along edge a->b, y up, z outward) to world. */
function frame(a, t, n, u = 0, z = 0, out = 0) {
  const m = new THREE.Matrix4();
  m.makeBasis(new THREE.Vector3(t.x, 0, -t.y), UP, new THREE.Vector3(n.x, 0, -n.y));
  m.setPosition(a.x + t.x * u + n.x * out, z, -(a.y + t.y * u + n.y * out));
  return m;
}
function edges(pts) {
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1e-6;
    return { a, b, L, t: { x: dx / L, y: dy / L }, n: { x: dy / L, y: -dx / L } };
  });
}
function centroid(p) { let x = 0, y = 0; for (const q of p) { x += q.x; y += q.y; } return { x: x / p.length, y: y / p.length }; }
/** Offsets a convex-ish polygon outward by d (negative = inward). */
function offsetPoly(pts, d) {
  const E = edges(pts);
  return pts.map((p, i) => {
    const e0 = E[(i - 1 + pts.length) % pts.length], e1 = E[i];
    let bx = e0.n.x + e1.n.x, by = e0.n.y + e1.n.y; const l = Math.hypot(bx, by) || 1; bx /= l; by /= l;
    const cos = Math.max(0.35, bx * e1.n.x + by * e1.n.y);
    return { x: p.x + (bx * d) / cos, y: p.y + (by * d) / cos };
  });
}
const mix = (c1, c2, t) => new THREE.Color(c1).lerp(new THREE.Color(c2), t);

// ---------- textures for railings ----------
function railingTex(kind) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  g.strokeStyle = '#fff'; g.fillStyle = '#fff';
  if (kind === 'iron') {
    g.lineWidth = 7; g.strokeRect(0, 6, 256, 0.1); g.fillRect(0, 2, 256, 10); g.fillRect(0, 116, 256, 8);
    g.lineWidth = 4; for (let x = 8; x < 256; x += 21) { g.beginPath(); g.moveTo(x, 12); g.lineTo(x, 116); g.stroke(); }
    g.lineWidth = 3; for (let x = 18; x < 256; x += 42) { g.beginPath(); g.arc(x + 10, 64, 12, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(x + 10, 34, 7, 0, Math.PI * 2); g.stroke(); }
  } else if (kind === 'wood') {
    g.fillRect(0, 0, 256, 14); g.fillRect(0, 112, 256, 16); for (let x = 6; x < 256; x += 26) g.fillRect(x, 14, 12, 98);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// ---------- window model per style (facade space, origin = bottom center of the opening) ----------
function windowModel(st, d) {
  const w = d.win.w, h = d.win.h, fw = d.win.top === 'round' ? 0.1 : Math.min(0.09, w * 0.08), parts = [], glassParts = [];
  const frameC = d.win.frame, trimC = st.trim;
  const add = (g, c) => parts.push(colorize(g, c));
  if (d.win.top === 'round') {
    const r = Math.min(w, h) / 2;
    add(new THREE.TorusGeometry(r, 0.09, 8, 28).translate(0, r, 0.06), frameC);
    add(new THREE.TorusGeometry(r + 0.12, 0.04, 6, 28).translate(0, r, 0.02), mix(frameC, '#000', 0.3));
    glassParts.push(new THREE.CircleGeometry(r - 0.02, 28).translate(0, r, 0.02));
    return { frame: mergeList(parts), glass: paneUV(mergeList(glassParts.map((g) => g.toNonIndexed()))), h: 2 * r };
  }
  const arch = d.win.top === 'arch', rise = arch ? w / 2 : 0, hs = h - rise; // straight part height
  // reveal (dark recess edge) + frame
  add(box(-w / 2 - 0.02, -w / 2 + fw, 0, hs, 0, 0.1), frameC); add(box(w / 2 - fw, w / 2 + 0.02, 0, hs, 0, 0.1), frameC);
  add(box(-w / 2, w / 2, 0, fw, 0, 0.1), frameC);
  if (!arch) add(box(-w / 2 - 0.02, w / 2 + 0.02, hs - fw, hs, 0, 0.1), frameC);
  else for (let k = 0; k < 14; k++) { // arched head made of segments
    const a0 = (k / 14) * Math.PI, a1 = ((k + 1) / 14) * Math.PI, r = w / 2 - fw / 2;
    const p0 = [Math.cos(a0) * r, hs + Math.sin(a0) * r], p1 = [Math.cos(a1) * r, hs + Math.sin(a1) * r];
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + 0.01;
    add(new THREE.BoxGeometry(L, fw, 0.1).rotateZ(Math.atan2(p1[1] - p0[1], p1[0] - p0[0])).translate((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, 0.05), frameC);
  }
  // muntins (glazing bars)
  const [cols, rows] = d.win.panes, mb = 0.028;
  for (let i = 1; i < cols; i++) { const x = -w / 2 + fw + ((w - 2 * fw) * i) / cols; add(box(x - mb, x + mb, fw, hs + rise * 0.9, 0.025, 0.06), frameC); }
  for (let j = 1; j < rows; j++) { const y = fw + ((hs - 2 * fw) * j) / rows; add(box(-w / 2 + fw, w / 2 - fw, y - mb, y + mb, 0.025, 0.06), frameC); }
  if (rows >= 2 && !st.d3.metallic) add(box(-w / 2 + fw, w / 2 - fw, hs / 2 - 0.035, hs / 2 + 0.035, 0.02, 0.075), frameC); // meeting rail of a sash window
  // glass
  if (arch) { const s = new THREE.Shape(); s.moveTo(-w / 2 + fw, fw); s.lineTo(w / 2 - fw, fw); s.lineTo(w / 2 - fw, hs); s.absarc(0, hs, w / 2 - fw, 0, Math.PI, false); s.lineTo(-w / 2 + fw, fw); glassParts.push(new THREE.ShapeGeometry(s, 16).translate(0, 0, 0.012)); }
  else glassParts.push(new THREE.PlaneGeometry(w - 2 * fw, hs - 2 * fw).translate(0, hs / 2, 0.012));
  // sill
  if (d.win.sill > 0.3) add(box(-w / 2 - 0.12, w / 2 + 0.12, -0.08, 0, 0, 0.2), trimC);
  // crown
  const c = d.win.crown;
  if (c === 'lintel') add(box(-w / 2 - 0.15, w / 2 + 0.15, h + 0.02, h + 0.24, 0, 0.07), trimC);
  if (c === 'lintelwood') add(box(-w / 2 - 0.25, w / 2 + 0.25, h + 0.02, h + 0.22, 0, 0.12), '#5a3d28');
  if (c === 'hood') { add(box(-w / 2 - 0.2, w / 2 + 0.2, h + 0.1, h + 0.24, 0, 0.24), trimC); add(box(-w / 2 - 0.12, -w / 2, h - 0.12, h + 0.1, 0, 0.16), trimC); add(box(w / 2, w / 2 + 0.12, h - 0.12, h + 0.1, 0, 0.16), trimC); add(box(-w / 2 - 0.1, w / 2 + 0.1, h + 0.02, h + 0.1, 0, 0.12), trimC); }
  if (c === 'pediment') {
    add(box(-w / 2 - 0.2, w / 2 + 0.2, h + 0.05, h + 0.22, 0, 0.16), trimC);
    const s = new THREE.Shape(); s.moveTo(-w / 2 - 0.25, 0); s.lineTo(w / 2 + 0.25, 0); s.lineTo(0, 0.42); s.lineTo(-w / 2 - 0.25, 0);
    add(prism(s, 0.14).translate(0, h + 0.22, 0), trimC);
    add(box(-w / 2 - 0.14, -w / 2 - 0.02, 0, h + 0.05, 0, 0.06), trimC); add(box(w / 2 + 0.02, w / 2 + 0.14, 0, h + 0.05, 0, 0.06), trimC);
  }
  if (c === 'brickarch' || c === 'keystone') {
    const r = w / 2 + 0.12, cy = hs - w * 0.15;
    for (let k = 0; k < 11; k++) { const a = Math.PI * (0.18 + (0.64 * k) / 10); add(new THREE.BoxGeometry(0.1, 0.26, 0.06).rotateZ(a - Math.PI / 2).translate(Math.cos(a) * r, cy + Math.sin(a) * r * 0.55 + 0.08, 0.03), k === 5 ? trimC : mix(st.walls[0], '#000', 0.25)); }
  }
  // shutters with louvers
  if (d.win.shutters && d.shutter) {
    for (const s of [-1, 1]) {
      const x0 = s < 0 ? -w / 2 - w * 0.5 - 0.04 : w / 2 + 0.04, x1 = x0 + w * 0.5;
      add(box(x0, x1, 0, hs, 0, 0.05), d.shutter);
      for (let y = 0.12; y < hs - 0.08; y += 0.09) add(box(x0 + 0.05, x1 - 0.05, y, y + 0.03, 0.05, 0.07), mix(d.shutter, '#000', 0.25));
    }
  }
  // railing in front of French windows / Juliet balconies
  if (d.win.railing === 'iron' && d.win.sill < 0.5) {
    add(box(-w / 2 - 0.05, w / 2 + 0.05, 0.95, 1.0, 0.12, 0.2), '#1d1e21'); add(box(-w / 2 - 0.05, w / 2 + 0.05, 0.04, 0.08, 0.12, 0.22), '#1d1e21');
    for (let x = -w / 2; x <= w / 2 + 0.01; x += 0.11) add(box(x - 0.012, x + 0.012, 0.06, 0.98, 0.15, 0.18), '#1d1e21');
    for (let x = -w / 2 + 0.15; x < w / 2; x += 0.33) add(new THREE.TorusGeometry(0.1, 0.012, 4, 12).translate(x + 0.08, 0.55, 0.165), '#1d1e21');
  }
  if (d.win.railing === 'glass' && d.win.sill < 0.5) { add(box(-w / 2, w / 2, 0.05, 1.05, 0.12, 0.14), '#9fb4bd'); add(box(-w / 2, w / 2, 1.05, 1.1, 0.1, 0.16), '#2b2e31'); }
  return { frame: mergeList(parts), glass: paneUV(mergeList(glassParts.map((g) => g.toNonIndexed()))), h };
}

// ---------- the builder ----------
/**
 * blds: [{id, kind, type, stories, pts (CCW, edge 0 = street), unit, units}]
 * opts: { styleKey, seed, rnd(...keys)->[0,1), isBuildingAt(pt) }
 * Returns a THREE.Group.
 */
export function buildBuildings(blds, STYLES, MIX, opts) {
  const { styleKey, seed, rnd, isBuildingAt } = opts;
  const group = new THREE.Group();
  const wallLists = new Map(), roofLists = new Map(), vc = [], metal = [], glow = [], railLists = { iron: [], wood: [], glass: [] };
  const shopGlass = [], interiors = [], signs = [], awnings = [], shopFloors = [];
  const winInst = new Map(); // styleKey -> { model, mats: [], colors: [] }
  const awnColors = ['#2f5d50', '#7a1f2b', '#1f3b5c', '#c48a2c', '#5a2d82', '#b8432f'];

  const wallAdd = (kind, g) => { if (!wallLists.has(kind)) wallLists.set(kind, []); wallLists.get(kind).push(g); };
  const roofAdd = (kind, g) => { if (!roofLists.has(kind)) roofLists.set(kind, []); roofLists.get(kind).push(g); };
  const vcAdd = (g, c, m) => vc.push(colorize(m ? g.applyMatrix4(m) : g, c));
  const metalAdd = (g, c, m) => metal.push(colorize(m ? g.applyMatrix4(m) : g, c));
  const winAdd = (sk, st, m, tint) => {
    if (!winInst.has(sk)) winInst.set(sk, { model: windowModel(st, st.d3), mats: [], colors: [] });
    const w = winInst.get(sk); w.mats.push(m); w.colors.push(tint);
  };
  const glassTints = ['#1c252e', '#222b33', '#2a3036', '#1a2129', '#3a3630', '#8c8272', '#c7a86f'].map((c) => new THREE.Color(c));

  // Mixed style: neighborhoods ("districts" of ~150 m) share a small palette of compatible styles, so a street
  // reads as a place rather than a sampler.
  const DISTRICTS = [['mainstreet', 'italianate', 'federal'], ['georgian', 'rowhouse', 'federal'], ['parisian', 'artdeco', 'modern'],
    ['spanish', 'pueblo', 'italian'], ['queenanne', 'craftsman', 'colonial'], ['amsterdam', 'nordic', 'modern'], ['tudor', 'colonial', 'craftsman'],
    ['italian', 'italianate', 'mainstreet'], ['modern', 'artdeco', 'mainstreet']];
  function styleFor(b) {
    if (styleKey !== 'mixed') return styleKey;
    const c = centroid(b.pts), dk = Math.floor(c.x / 150) + ',' + Math.floor(c.y / 150);
    const pal = DISTRICTS[Math.floor(rnd(dk, seed, 'district') * DISTRICTS.length)];
    const parcel = String(b.id).split(':')[0];
    return pal[Math.floor(rnd(parcel, seed, 'st') * pal.length)];
  }

  for (const b of blds) {
    if (!b.pts || b.pts.length < 3) continue;
    const sk = b.tower && b.tower.kind && STYLES[TOWER_GROUND[b.tower.kind]] ? TOWER_GROUND[b.tower.kind] : styleFor(b), st = STYLES[sk], d = st.d3;
    if (!d) continue;
    const mixed = b.kind === 'mixed_use', house = !mixed && b.type !== 'apartment';
    const r = (...k) => rnd(b.id, seed, ...k);
    const tintBase = st.walls[Math.floor(r('col') * st.walls.length)];
    const tint = (kind) => {
      if (TINTED.has(kind)) return new THREE.Color(tintBase);
      if (kind === 'cedar' && d.tintCedar) return mix('#ffffff', tintBase, 0.65);
      const j = 0.92 + r('j', kind) * 0.12; return new THREE.Color(j, j, j);
    };
    const upperMat = d.alt && r('alt') < 0.4 ? d.alt : (d.upper && !mixed ? d.upper : d.upper && mixed ? d.upper : d.wall);
    const groundMat = d.base && (mixed || d.houseBase) ? d.base : (house && d.upper ? d.wall : upperMat === d.upper ? d.wall : upperMat);
    const groundTint = d.base && (mixed || d.houseBase) ? new THREE.Color(d.baseTint || '#e6dccb') : tint(groundMat);
    const upperTint = tint(upperMat);

    // porch styles: pull houses back from the sidewalk so the porch fits in front
    let pts = b.pts.slice();
    const E0 = edges(pts);
    const porch = house && d.porch && E0[0].L >= 5;
    if (porch && pts.length === 4 && E0[1].L > 11) { const n = E0[0].n; pts = [{ x: pts[0].x - n.x * 2.6, y: pts[0].y - n.y * 2.6 }, { x: pts[1].x - n.x * 2.6, y: pts[1].y - n.y * 2.6 }, pts[2], pts[3]]; }
    const raise = house ? (d.stoop || (sk === 'georgian' ? 0.7 : 0.45)) : 0;
    const g0 = mixed ? GROUND_H : FLOOR_H + raise, nUp = Math.max(0, b.stories - 1);
    let H = g0 + nUp * FLOOR_H;
    const flatRoof = !!b.tower || ['flat', 'pueblo', 'deco', 'mission'].includes(d.roof) || (d.joke && true); // a tower's podium is flat-topped
    const parapet = flatRoof ? (d.roof === 'pueblo' ? 0.8 : d.cornice === 'none' ? 0.6 : 0.25) : 0;
    // setback top floor (modern, pueblo, art deco)
    const setback = d.setback && b.stories >= (sk === 'pueblo' ? 2 : 4) && pts.length === 4;
    const E = edges(pts);
    const party = E.map((e) => { // shared walls with a neighbor get no windows
      const m = { x: (e.a.x + e.b.x) / 2 + e.n.x * 0.8, y: (e.a.y + e.b.y) / 2 + e.n.y * 0.8 };
      return isBuildingAt(m);
    });
    const front = E[0];
    const jetty = d.jetty && nUp > 0 ? 0.45 : 0;

    // ----- walls -----
    let s = 0; // running perimeter for continuous texture
    const topH = setback ? H - FLOOR_H : H;
    E.forEach((e, i) => {
      const m = frame(e.a, e.t, e.n);
      const shopEdge = mixed && i === 0;
      // ground floor
      if (!shopEdge) wallAdd(groundMat, colorize(fquad(0, e.L, 0, g0, 0, s, 0).applyMatrix4(m), groundTint));
      else wallAdd(upperMat, colorize(fquad(0, e.L, g0 - 0.3, g0, 0, s, 0).applyMatrix4(m), upperTint));
      // upper floors (+ parapet)
      if (topH + parapet > g0) {
        const jm = i === 0 && jetty ? frame(e.a, e.t, e.n, 0, 0, jetty) : m;
        wallAdd(upperMat, colorize(fquad(0, e.L, g0, topH + (setback ? 0.9 : parapet), 0, s, 0).applyMatrix4(jm), upperTint));
        if (i === 0 && jetty) vcAdd(box(0, e.L, g0 - 0.15, g0, 0, jetty), mix(st.trim, '#000', 0.2), m);
      }
      s += e.L;
    });
    if (setback) {
      const top = offsetPoly(pts, -2.2), TE = edges(top);
      let s2 = 0;
      TE.forEach((e) => { wallAdd(upperMat, colorize(fquad(0, e.L, H - FLOOR_H, H + parapet, 0, s2, 0).applyMatrix4(frame(e.a, e.t, e.n)), upperTint)); s2 += e.L; });
      roofAdd('gravel', flat(top, H + 0.02));
      roofAdd(sk === 'modern' ? 'concrete' : 'gravel', flat(pts, H - FLOOR_H + 0.03));
      if (sk === 'modern') for (const e of E) railLists.glass.push(fquad(0, e.L, H - FLOOR_H + 0.9, H - FLOOR_H + 1.9, 0).applyMatrix4(frame(e.a, e.t, e.n)));
    }

    // ----- windows -----
    const floorsFor = (i) => {
      const list = [];
      if (!(mixed && i === 0)) list.push({ z: house ? raise : 0, f: 0 });
      for (let f = 1; f <= nUp; f++) list.push({ z: g0 + (f - 1) * FLOOR_H, f });
      return list;
    };
    const doorBay = { i: 0, k: -1 };
    E.forEach((e, i) => {
      if (party[i] || e.L < d.win.w + 0.8) return;
      const bays = Math.max(1, Math.floor(e.L / d.bay));
      if (i === 0 && !mixed) doorBay.k = Math.floor(r('door') * bays);
      for (const { z, f } of floorsFor(i)) {
        if (setback && f === nUp) continue;
        for (let k = 0; k < bays; k++) {
          if (i === 0 && f === 0 && k === doorBay.k) continue;
          if (i !== 0 && r('skip', i, f, k) < 0.25) continue; // side and back walls are plainer
          const u = ((k + 0.5) * e.L) / bays, out = i === 0 && f > 0 ? jetty : 0;
          const ys = sk === 'georgian' && f > 0 ? Math.max(0.62, 1 - 0.12 * (f - 1)) : 1;
          const m = frame(e.a, e.t, e.n, u, z + d.win.sill, out);
          if (ys !== 1) m.multiply(new THREE.Matrix4().makeScale(1, ys, 1));
          winAdd(sk, st, m, glassTints[Math.floor(r('g', i, f, k) * glassTints.length)]);
        }
      }
    });
    if (setback) { // windows on the set-back top floor
      const top = offsetPoly(pts, -2.2), TE = edges(top);
      TE.forEach((e, i) => { const bays = Math.floor(e.L / d.bay); for (let k = 0; k < bays; k++) winAdd(sk, st, frame(e.a, e.t, e.n, ((k + 0.5) * e.L) / bays, H - FLOOR_H + d.win.sill), glassTints[Math.floor(r('gt', i, k) * 7)]); });
    }

    // ----- horizontal bands: string courses, quoins, cornice -----
    const fm = (e) => frame(e.a, e.t, e.n);
    E.forEach((e, i) => {
      if (party[i] && i !== 0) return;
      const m = fm(e);
      if (d.string === 'ground' || d.string === 'all' || mixed) vcAdd(box(-0.05, e.L + 0.05, g0 - 0.2, g0, 0, 0.12), st.trim, m);
      if (d.string === 'all') for (let f = 2; f <= nUp; f++) vcAdd(box(-0.05, e.L + 0.05, g0 + (f - 1) * FLOOR_H - 0.12, g0 + (f - 1) * FLOOR_H, 0, 0.08), st.trim, m.clone());
      if (d.quoins) for (let y = 0.2, k = 0; y < topH - 0.3; y += 0.62, k++) { const w2 = k % 2 ? 0.45 : 0.75; vcAdd(box(-0.02, w2, y, y + 0.5, 0, 0.05), mix(st.trim, tintBase, 0.3), m.clone()); }
      if (flatRoof && !setback) cornice(e, m, H + parapet, i);
    });
    function cornice(e, m, top, i) {
      const c = d.cornice, tc = st.trim;
      if (c === 'simple') { vcAdd(box(-0.15, e.L + 0.15, top - 0.35, top, 0, 0.3), tc, m.clone()); vcAdd(box(-0.1, e.L + 0.1, top - 0.5, top - 0.35, 0, 0.12), tc, m.clone()); }
      if (c === 'bracketed' || c === 'heavy') {
        const ov = c === 'heavy' ? 0.55 : 0.7;
        vcAdd(box(-ov, e.L + ov, top - 0.28, top + 0.05, 0, ov), tc, m.clone());
        vcAdd(box(-0.1, e.L + 0.1, top - 0.95, top - 0.28, 0, 0.1), c === 'heavy' ? tc : mix(tintBase, '#000', 0.2), m.clone()); // frieze
        if (i === 0 || c === 'bracketed') for (let x = 0.3; x < e.L; x += 0.85) vcAdd(box(x - 0.08, x + 0.08, top - 0.8, top - 0.28, 0, ov - 0.08), tc, m.clone());
      }
      if (c === 'deco' && i === 0) { // stepped parapet in the middle of the front
        const mid = e.L / 2;
        for (let k = 0; k < 3; k++) vcAdd(box(mid - 2.4 + k * 0.7, mid + 2.4 - k * 0.7, top, top + 0.7 + k * 0.7, -0.05, 0.08), mix(tintBase, '#ffffff', 0.15), m.clone());
        vcAdd(box(-0.05, e.L + 0.05, top - 0.12, top + 0.05, 0, 0.12), d.spandrel || st.trim, m.clone());
      }
      if (c === 'none' && d.roof !== 'pueblo') vcAdd(box(-0.03, e.L + 0.03, top - 0.06, top + 0.04, -0.2, 0.05), mix(tintBase, '#000', 0.15), m.clone());
    }
    // Art Deco piers and spandrels
    if (d.piers && !party[0]) {
      const bays = Math.max(1, Math.floor(front.L / d.bay));
      for (let k = 0; k <= bays; k++) vcAdd(box((k * front.L) / bays - 0.18, (k * front.L) / bays + 0.18, g0, H + parapet + (k % 2 ? 0.4 : 1.2), 0, 0.18), mix(tintBase, '#fff', 0.2), fm(front));
      for (let f = 1; f < nUp; f++) for (let k = 0; k < bays; k++) { const u = ((k + 0.5) * front.L) / bays, y = g0 + (f - 1) * FLOOR_H + d.win.sill + d.win.h + 0.05; vcAdd(box(u - d.win.w / 2, u + d.win.w / 2, y, y + FLOOR_H - d.win.h - 0.1, 0, 0.04), d.spandrel, fm(front)); }
    }

    // ----- balconies -----
    if (!house && nUp >= 2 && !party[0]) {
      const m = fm(front), bays = Math.max(1, Math.floor(front.L / d.bay));
      const slab = (x0, x1, f, depth, rail, col) => {
        const z = g0 + (f - 1) * FLOOR_H;
        vcAdd(box(x0, x1, z - 0.12, z + 0.05, 0, depth), col || st.trim, m.clone());
        if (rail === 'glass') railLists.glass.push(fquad(x0, x1, z + 0.05, z + 1.05, depth - 0.03).applyMatrix4(m.clone()));
        else { const g = fquad(x0, x1, z + 0.05, z + 1.0, depth - 0.04); scaleUV(g, 1 / 1.2, 1 / 0.95, -x0); railLists[rail].push(g.applyMatrix4(m.clone())); }
        for (const x of [x0, x1]) { const sg = fquad(0, depth, z + 0.05, z + 1.0, 0); scaleUV(sg, 1 / 1.2, 1 / 0.95); const sm = m.clone().multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(0, 0, x)); railLists[rail].push(sg.applyMatrix4(sm)); }
      };
      if (d.balcony === 'paris') { slab(0.1, front.L - 0.1, Math.min(2, nUp), 0.75, 'iron', '#ebe3d2'); if (nUp >= 4) slab(0.1, front.L - 0.1, nUp, 0.7, 'iron', '#ebe3d2'); }
      if (d.balcony === 'iron1') slab(0.1, front.L - 0.1, 1, 0.55, 'iron', st.trim);
      if (d.balcony === 'some') for (let f = 1; f <= nUp; f++) for (let k = 0; k < bays; k++) if (r('bal', f, k) < 0.3) { const u = ((k + 0.5) * front.L) / bays; slab(u - d.win.w / 2 - 0.35, u + d.win.w / 2 + 0.35, f, 0.85, d.woodBalcony ? 'wood' : 'iron', d.woodBalcony ? '#6b4a2f' : st.trim); }
      if (d.balcony === 'modern') for (let f = 1; f <= nUp - (setback ? 1 : 0); f++) for (let k = 0; k < bays; k++) if ((k + f) % 2 === 0) { const u = ((k + 0.5) * front.L) / bays; slab(u - d.bay / 2 + 0.2, u + d.bay / 2 - 0.2, f, 1.5, 'glass', '#e3e1dc'); }
    }

    // ----- shopfronts -----
    if (mixed && !party[0]) shopfront(front, fm(front));
    function shopfront(e, m) {
      const kind = d.shopfront, n = Math.max(1, Math.round(e.L / (kind === 'arcade' ? 3.6 : 6.5))), mw = e.L / n;
      const pil = kind === 'modern' ? 0.18 : 0.42, fasciaY0 = g0 - 1.35, fasciaY1 = g0 - 0.35;
      const signCol = ['#1f3b5c', '#2f5d50', '#7a1f2b', '#2b2b2b', '#4a2f24', '#c48a2c'];
      const recess = kind === 'arcade' ? 2.6 : 0.3;
      for (let k = 0; k <= n; k++) { // pilasters / piers
        const x = k * mw;
        if (kind === 'arcade') vcAdd(box(x - 0.35, x + 0.35, 0, g0 - 0.3, -0.1, 0.12), mix(tintBase, '#fff', 0.1), m.clone());
        else vcAdd(box(x - pil / 2, x + pil / 2, 0, fasciaY1, -0.05, 0.18), kind === 'modern' ? '#2b2e31' : kind === 'deco' ? '#2d2a28' : st.trim, m.clone());
      }
      for (let k = 0; k < n; k++) {
        const x0 = k * mw + (kind === 'arcade' ? 0.35 : pil / 2), x1 = (k + 1) * mw - (kind === 'arcade' ? 0.35 : pil / 2), sc = signCol[Math.floor(r('sc', k) * signCol.length)];
        if (kind === 'arcade') {
          const sh = new THREE.Shape(), w = x1 - x0, spring = g0 - 0.5 - w / 2;
          sh.moveTo(0, spring); sh.lineTo(0, g0 - 0.3); sh.lineTo(w, g0 - 0.3); sh.lineTo(w, spring); sh.absarc(w / 2, spring, w / 2, 0, Math.PI, false);
          wallAdd(groundMat, colorize(shapeGeo(sh, 0.12, x0).applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(x0, 0, 0))), groundTint));
          vcAdd(box(x0, x1, g0 - 0.5, g0 - 0.3, -recess, 0.1), mix(tintBase, '#000', 0.1), m.clone()); // arcade ceiling
          shopFloors.push(colorize(fquad(x0 - 0.35, x1 + 0.35, -0.12, recess, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).translate(0, 0.02, 0).applyMatrix4(m.clone()), '#c9b9a0'));
        } else {
          vcAdd(box(x0 - 0.05, x1 + 0.05, fasciaY0, fasciaY1, 0, 0.22), sc, m.clone()); // sign board
          vcAdd(box(x0 - 0.1, x1 + 0.1, fasciaY1, fasciaY1 + 0.12, 0, 0.3), kind === 'modern' ? '#2b2e31' : st.trim, m.clone()); // cornice over sign
          const si = Math.floor(r('sign', k) * SIGN_COUNT), cu = (si % 4) / 4, cv = 1 - (Math.floor(si / 4) + 1) / 4, sw = Math.min(x1 - x0 - 0.3, 4.2);
          const sg = fquad((x0 + x1) / 2 - sw / 2, (x0 + x1) / 2 + sw / 2, fasciaY0 + 0.08, fasciaY1 - 0.08, 0.225);
          const uv = sg.attributes.uv; for (let q = 0; q < uv.count; q++) { const iu = q === 0 || q === 3 || q === 5 ? 0 : 1, iv = q === 0 || q === 1 || q === 3 ? 0 : 1; uv.setXY(q, cu + 0.02 / 4 + iu * 0.96 / 4, cv + 0.25 / 4 + iv * 0.5 / 4); }
          signs.push(sg.applyMatrix4(m.clone()));
        }
        const top = kind === 'arcade' ? g0 - 0.9 : fasciaY0;
        // kickplate, glass, mullions, door
        vcAdd(box(x0, x1, 0, 0.45, -recess - 0.05, -recess + 0.05), kind === 'modern' ? '#2b2e31' : mix(st.trim, '#000', 0.35), m.clone());
        const fr = kind === 'modern' || kind === 'deco' ? '#1f2224' : mix(st.trim, '#000', 0.15);
        vcAdd(box(x0, x1, top - 0.08, top, -recess - 0.05, -recess + 0.06), fr, m.clone());
        const doorX = x0 + (x1 - x0) * (kind === 'arcade' ? 0.5 : r('dx', k) < 0.5 ? 0.18 : 0.82);
        for (const x of [x0 + 0.04, x1 - 0.04, doorX - 0.55, doorX + 0.55]) vcAdd(box(x - 0.04, x + 0.04, 0.45, top, -recess - 0.05, -recess + 0.06), fr, m.clone());
        vcAdd(box(doorX - 0.55, doorX + 0.55, 2.3, 2.38, -recess - 0.05, -recess + 0.06), fr, m.clone());
        shopGlass.push(fquad(x0, x1, 0.45, top - 0.08, -recess).applyMatrix4(m.clone()));
        // the shop inside: back wall, floor, ceiling, sides (unlit textures with warm light baked in)
        const depth = 4, iy1 = Math.min(top + 0.2, g0 - 0.4), cell = Math.floor(r('int', k) * 4), v0 = 1 - (cell + 1) / 4, v1 = 1 - cell / 4;
        const back = fquad(x0, x1, 0, iy1, -recess - depth); setUV(back, 0, v0, 1, v1);
        const floor = fquad(x0, x1, -recess - depth, -recess, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)).translate(0, 0.02, 0); setUV(floor, 0.1, v0 + 0.01, 0.9, v0 + 0.03);
        const ceil = fquad(x0, x1, -recess - depth, -recess, 0).applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2)).translate(0, iy1, 0); setUV(ceil, 0.2, v1 - 0.0055, 0.8, v1 - 0.002); // the plain ceiling strip at the top of each interior
        const sideL = fquad(recess, recess + depth, 0, iy1, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2)).translate(x0, 0, 0); setUV(sideL, 0.0, v0, 0.15, v1);
        const sideR = fquad(-recess - depth, -recess, 0, iy1, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2)).translate(x1, 0, 0); setUV(sideR, 0.85, v0, 1.0, v1);
        for (const g of [back, floor, ceil, sideL, sideR]) interiors.push(g.applyMatrix4(m.clone()));
        // awning
        if (d.awning && kind !== 'arcade' && r('aw', k) < 0.75) {
          const ci = Math.floor(r('awc', k) * awnColors.length), y0 = fasciaY0 - 0.05, dep = 1.6;
          const a = new THREE.BufferGeometry(), P = [x0, y0, 0.25, x1, y0, 0.25, x1, y0 - 0.75, dep, x0, y0, 0.25, x1, y0 - 0.75, dep, x0, y0 - 0.75, dep];
          a.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); a.computeVertexNormals();
          const ua = ci / awnColors.length, ub = (ci + 1) / awnColors.length, rep = (x1 - x0) / 1.2;
          a.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, rep, 1, rep, 0, 0, 1, rep, 0, 0, 0], 2));
          a.userData.col = ci; awnings.push({ g: a.applyMatrix4(m.clone()), ci, rep });
          const val = fquad(x0, x1, y0 - 1.0, y0 - 0.75, dep); val.userData = {}; awnings.push({ g: val.applyMatrix4(m.clone()), ci, rep, valance: true });
        }
      }
      // residential entrance between shops is implied; arcade gets a floor
    }

    // ----- doors, stoops, porches -----
    if (!mixed && !party[0] && doorBay.k >= 0) {
      const bays = Math.max(1, Math.floor(front.L / d.bay)), u = ((doorBay.k + 0.5) * front.L) / bays, m = fm(front), dd = d.door || { color: '#333', top: 'flat', surround: 'none' };
      const dw = 1.0, dh = 2.2, y = raise;
      vcAdd(box(u - dw / 2, u + dw / 2, y, y + dh, -0.05, 0.03), dd.color, m.clone());
      for (const yy of [y + 0.3, y + 1.2]) for (const x of [u - 0.24, u + 0.24]) vcAdd(box(x - 0.17, x + 0.17, yy, yy + 0.7, 0.03, 0.05), mix(dd.color, '#fff', 0.12), m.clone());
      vcAdd(box(u - dw / 2 - 0.1, u + dw / 2 + 0.1, y + dh, y + dh + 0.1, 0, 0.1), st.trim, m.clone());
      if (dd.top === 'transom') { vcAdd(box(u - dw / 2, u + dw / 2, y + dh + 0.1, y + dh + 0.55, -0.02, 0.02), '#1d252c', m.clone()); vcAdd(box(u - dw / 2 - 0.1, u + dw / 2 + 0.1, y + dh + 0.55, y + dh + 0.65, 0, 0.1), st.trim, m.clone()); }
      if (dd.top === 'fanlight' || dd.top === 'arch') {
        const s2 = new THREE.Shape(); s2.moveTo(-dw / 2 - 0.1, 0); s2.absarc(0, 0, dw / 2 + 0.1, Math.PI, 0, true); s2.lineTo(-dw / 2 - 0.1, 0);
        vcAdd(new THREE.ShapeGeometry(s2, 16).toNonIndexed().translate(u, y + dh + 0.1, 0.0), dd.top === 'fanlight' ? '#1d252c' : dd.color, m.clone());
        vcAdd(new THREE.TorusGeometry(dw / 2 + 0.12, 0.06, 6, 18, Math.PI).translate(u, y + dh + 0.1, 0.04), st.trim, m.clone());
        if (dd.top === 'fanlight') for (let k = 1; k < 6; k++) { const a = (k / 6) * Math.PI; vcAdd(new THREE.BoxGeometry(0.02, dw / 2, 0.02).translate(0, dw / 4, 0).rotateZ(a - Math.PI / 2).translate(u, y + dh + 0.1, 0.02), st.trim, m.clone()); }
      }
      if (dd.surround === 'pilasters' || dd.surround === 'pediment') {
        for (const x of [u - dw / 2 - 0.3, u + dw / 2 + 0.1]) vcAdd(box(x, x + 0.2, y, y + dh + 0.6, 0, 0.12), st.trim, m.clone());
        vcAdd(box(u - dw / 2 - 0.4, u + dw / 2 + 0.4, y + dh + 0.6, y + dh + 0.85, 0, 0.2), st.trim, m.clone());
        if (dd.surround === 'pediment') { const s3 = new THREE.Shape(); s3.moveTo(-dw / 2 - 0.45, 0); s3.lineTo(dw / 2 + 0.45, 0); s3.lineTo(0, 0.55); s3.lineTo(-dw / 2 - 0.45, 0); vcAdd(prism(s3, 0.18).translate(u, y + dh + 0.85, 0), st.trim, m.clone()); }
      }
      if (raise > 0.05) { // stoop
        const steps = Math.round(raise / 0.18), run = 0.3, stoneC = sk === 'rowhouse' ? '#6a4b3c' : '#b9b2a6';
        vcAdd(box(u - 0.9, u + 0.9, 0, raise, 0, 1.0), stoneC, m.clone());
        for (let k = 0; k < steps; k++) vcAdd(box(u - 0.8, u + 0.8, 0, raise - (k + 1) * (raise / steps) + raise / steps, 1.0 + k * run, 1.0 + (k + 1) * run), stoneC, m.clone());
        if (sk === 'rowhouse' || sk === 'georgian') for (const x of [u - 0.85, u + 0.85]) { vcAdd(box(x - 0.03, x + 0.03, raise + 0.9, raise + 0.95, 0, 1.0 + steps * run * 0.95), '#1b1c1e', m.clone()); for (let z = 0.2; z < 1.0 + steps * run; z += 0.4) vcAdd(box(x - 0.02, x + 0.02, Math.max(0, raise - (z - 1.0) / run * (raise / steps)), raise + 0.92, z, z + 0.04), '#1b1c1e', m.clone()); }
      }
      if (d.railings && front.L > 4) { // area railings at the sidewalk edge (London, New York)
        const g = fquad(0.1, u - 1.0, 0, 1.0, 1.2); scaleUV(g, 1 / 1.2, 1, 0); railLists.iron.push(g.applyMatrix4(m.clone()));
        const g2 = fquad(u + 1.0, front.L - 0.1, 0, 1.0, 1.2); scaleUV(g2, 1 / 1.2, 1, 0); railLists.iron.push(g2.applyMatrix4(m.clone()));
      }
    }
    if (porch) {
      const m = fm(edges(pts)[0]), L = edges(pts)[0].L, x0 = 0.4, x1 = L - 0.4, dep = 2.4, ph = 0.6, top = Math.min(g0 + 0.1, FLOOR_H + raise);
      vcAdd(box(x0, x1, 0, ph, 0, dep), d.porch === 'craftsman' ? '#8a8378' : '#e9e4da', m.clone());
      vcAdd(box((x0 + x1) / 2 - 0.8, (x0 + x1) / 2 + 0.8, 0, ph * 0.5, dep, dep + 0.35), '#b9b2a6', m.clone());
      const posts = Math.max(2, Math.round((x1 - x0) / 2.4) + 1);
      for (let k = 0; k < posts; k++) {
        const x = x0 + 0.2 + (k * (x1 - x0 - 0.4)) / (posts - 1);
        if (d.porch === 'craftsman') { vcAdd(box(x - 0.3, x + 0.3, ph, ph + 0.9, dep - 0.7, dep - 0.1), '#7d5a44', m.clone()); vcAdd(new THREE.CylinderGeometry(0.13, 0.24, top - ph - 0.9, 4).rotateY(Math.PI / 4).translate(x, ph + 0.9 + (top - ph - 0.9) / 2, dep - 0.4), st.trim, m.clone()); }
        else if (d.porch === 'colonial') vcAdd(new THREE.CylinderGeometry(0.13, 0.15, top - ph, 14).translate(x, ph + (top - ph) / 2, dep - 0.3), '#ffffff', m.clone());
        else { vcAdd(new THREE.CylinderGeometry(0.07, 0.07, top - ph, 8).translate(x, ph + (top - ph) / 2, dep - 0.2), st.trim, m.clone()); vcAdd(box(x - 0.35, x + 0.35, top - 0.35, top - 0.3, dep - 0.25, dep - 0.15), st.trim, m.clone()); }
      }
      vcAdd(box(x0 - 0.2, x1 + 0.2, top, top + 0.25, -0.1, dep + 0.3), st.trim, m.clone());
      const pr = new THREE.Shape(); pr.moveTo(0, 0); pr.lineTo(dep + 0.6, 0); pr.lineTo(0, 0.9); pr.lineTo(0, 0);
      vcAdd(prism(pr, x1 - x0 + 0.6).rotateY(-Math.PI / 2).translate(x1 + 0.3, top + 0.25, -0.2), st.roofColor || '#4a443d', m.clone());
      const rail = fquad(x0, (x0 + x1) / 2 - 0.9, ph, ph + 0.85, dep - 0.05); scaleUV(rail, 1 / 1.2, 1 / 0.85, 0); railLists.wood.push(rail.applyMatrix4(m.clone()));
      const rail2 = fquad((x0 + x1) / 2 + 0.9, x1, ph, ph + 0.85, dep - 0.05); scaleUV(rail2, 1 / 1.2, 1 / 0.85, 0); railLists.wood.push(rail2.applyMatrix4(m.clone()));
    }
    // Queen Anne bay window and turret
    if (d.bayWindow && !party[0] && front.L > 6 && nUp >= 1) {
      const m = fm(front), u = front.L * 0.3, bw = 2.4, bd = 0.9, y1 = Math.min(H - 0.3, g0 + FLOOR_H);
      vcAdd(box(u - bw / 2, u + bw / 2, 0.3, y1, 0, bd), tintBase, m.clone());
      vcAdd(box(u - bw / 2 - 0.1, u + bw / 2 + 0.1, y1, y1 + 0.25, 0, bd + 0.15), st.trim, m.clone());
      for (const y of [raise + d.win.sill, g0 + d.win.sill]) winAdd(sk, st, frame(front.a, front.t, front.n, u, y, bd), glassTints[1]);
    }
    if (d.turret && !party[0] && front.L > 7 && b.stories >= 2) {
      const e = front, cx = e.b.x - e.t.x * 1.3 + e.n.x * 0.4, cy = e.b.y - e.t.y * 1.3 + e.n.y * 0.4, R = 1.6, th = H + 1.0;
      const cyl = new THREE.CylinderGeometry(R, R, th, 20, 1, true); const uv = cyl.attributes.uv;
      for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * 2 * Math.PI * R, uv.getY(q) * th);
      wallAdd(upperMat, colorize(cyl.translate(cx, th / 2, -cy).toNonIndexed(), upperTint));
      const cone = new THREE.ConeGeometry(R + 0.25, 4.2, 20, 1, true); const cu = cone.attributes.uv; for (let q = 0; q < cu.count; q++) cu.setXY(q, cu.getX(q) * 11, cu.getY(q) * 4.3);
      roofAdd(d.roofMat || 'slate', cone.translate(cx, th + 2.1, -cy).toNonIndexed());
      vcAdd(new THREE.SphereGeometry(0.15, 8, 6).translate(cx, th + 4.35, -cy), '#c9a85a');
      for (const a of [-0.6, 0.6]) { const dir = { x: e.n.x * Math.cos(a) + e.t.x * Math.sin(a), y: e.n.y * Math.cos(a) + e.t.y * Math.sin(a) }, nn = { x: dir.x, y: dir.y }, tt = { x: -dir.y, y: dir.x };
        for (let f = 1; f <= nUp; f++) winAdd(sk, st, frame({ x: cx + nn.x * R, y: cy + nn.y * R }, { x: -tt.x, y: -tt.y }, nn, 0, g0 + (f - 1) * FLOOR_H + d.win.sill), glassTints[2]); }
    }

    // ----- roofs -----
    const roofKind = d.joke || b.tower ? 'flat' : d.roof;
    if (roofKind === 'flat' || roofKind === 'deco' || roofKind === 'mission' || roofKind === 'pueblo') { if (!setback) roofAdd('gravel', flat(pts, H + 0.02)); }
    if (roofKind === 'mission' && !party[0]) { // curved front parapet and a strip of clay tile
      const e = front, m = fm(e), sh = new THREE.Shape(), w = e.L, rise = Math.min(2.2, w * 0.18);
      sh.moveTo(0, 0); sh.lineTo(w, 0); sh.lineTo(w, 0.5); sh.lineTo(w * 0.68, 0.5); sh.quadraticCurveTo(w * 0.6, 0.5 + rise, w * 0.5, 0.5 + rise); sh.quadraticCurveTo(w * 0.4, 0.5 + rise, w * 0.32, 0.5); sh.lineTo(0, 0.5); sh.lineTo(0, 0);
      const g = shapeGeo(sh, 0.01, 0); g.translate(0, H + parapet - 0.01, 0); wallAdd(upperMat, colorize(g.applyMatrix4(m.clone()), upperTint));
      const tile = fquad(0, e.L, 0, 1.0, 0); scaleUV(tile, 1, 1); const tm = m.clone().multiply(new THREE.Matrix4().makeTranslation(0, g0 - 0.05, 0)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2 + 0.45));
      roofAdd(d.roofMat || 'clay', tile.applyMatrix4(tm));
    }
    if (roofKind === 'pueblo') {
      for (const e of E) {
        const m = fm(e);
        vcAdd(new THREE.CylinderGeometry(0.18, 0.18, e.L, 8, 1).rotateZ(Math.PI / 2).translate(e.L / 2, H + parapet, 0.0), mix(tintBase, '#000', 0.04), m.clone());
        if (party[edges(pts).indexOf(e)]) continue;
        for (let x = 0.5; x < e.L - 0.3; x += 0.85) vcAdd(new THREE.CylinderGeometry(0.11, 0.11, 0.7, 7).rotateX(Math.PI / 2).translate(x, (setback ? H - FLOOR_H : H) - 0.35, 0.3), '#6b4a30', m.clone());
      }
    }
    if (roofKind === 'gable' || roofKind === 'hip' || roofKind === 'frontgable' || roofKind === 'stepgable') pitched(roofKind);
    if (roofKind === 'mansard') mansard();
    function pitched(kind) {
      if (pts.length !== 4) { roofAdd('gravel', flat(pts, H + 0.02)); return; }
      const ov = d.cornice === 'eaves' || d.rafters ? 0.5 : 0.25;
      const P = offsetPoly(pts, ov), [p0, p1, p2, p3] = P, pitch = (d.pitch || 35) * DEG, rm = d.roofMat || 'slate';
      const along = kind === 'frontgable' || kind === 'stepgable';
      // ridge runs parallel to the street (gable/hip) or away from it (front gable)
      const A = along ? [p1, p2, p3, p0] : [p0, p1, p2, p3];
      const r0 = { x: (A[0].x + A[3].x) / 2, y: (A[0].y + A[3].y) / 2 }, r1 = { x: (A[1].x + A[2].x) / 2, y: (A[1].y + A[2].y) / 2 };
      const half = Math.hypot(A[3].x - A[0].x, A[3].y - A[0].y) / 2, rise = Math.min(7, half * Math.tan(pitch)), Hr = H - ov * Math.tan(pitch);
      let R0 = r0, R1 = r1;
      if (kind === 'hip') { const t = { x: r1.x - r0.x, y: r1.y - r0.y }, l = Math.hypot(t.x, t.y), k = Math.min(half, l * 0.45) / l; R0 = { x: r0.x + t.x * k, y: r0.y + t.y * k }; R1 = { x: r1.x - t.x * k, y: r1.y - t.y * k }; }
      const V = (p, z) => new THREE.Vector3(p.x, z, -p.y), sl = Math.hypot(half, rise);
      const plane = (a, b, c, dd) => { const g = quadG(V(a, Hr), V(b, Hr), V(c, H + rise), V(dd, H + rise), Math.hypot(b.x - a.x, b.y - a.y), sl); roofAdd(rm, g); };
      plane(A[0], A[1], R1, R0); plane(A[2], A[3], R0, R1);
      if (kind === 'hip') { roofAdd(rm, triG(V(A[1], Hr), V(A[2], Hr), V(R1, H + rise), half * 2, sl)); roofAdd(rm, triG(V(A[3], Hr), V(A[0], Hr), V(R0, H + rise), half * 2, sl)); }
      else {
        // gable-end walls (in wall material) on the two short sides
        const ends = along ? [[pts[0], pts[1]], [pts[2], pts[3]]] : [[pts[1], pts[2]], [pts[3], pts[0]]];
        ends.forEach(([a, b2], idx) => {
          const e = edges([a, b2])[0], w = e.L, sh = new THREE.Shape();
          if (kind === 'stepgable' && idx === 0) { // Dutch stepped gable on the street side
            const steps = 4, sw = w / 2 / (steps + 0.5);
            sh.moveTo(0, 0); for (let k = 0; k < steps; k++) { sh.lineTo(k * sw, (k + 1) * (rise + 1.2) / (steps + 1)); sh.lineTo((k + 1) * sw, (k + 1) * (rise + 1.2) / (steps + 1)); }
            sh.lineTo(w - steps * sw, rise + 1.2); sh.lineTo(w - steps * sw, rise + 1.2);
            for (let k = steps - 1; k >= 0; k--) { sh.lineTo(w - k * sw - sw + sw, (k + 1) * (rise + 1.2) / (steps + 1)); sh.lineTo(w - k * sw, (k + 1) * (rise + 1.2) / (steps + 1)); }
            sh.lineTo(w, 0); sh.lineTo(0, 0);
            for (let k = 0; k < steps; k++) { const y = (k + 1) * (rise + 1.2) / (steps + 1); vcAdd(box(k * sw - 0.05, (k + 1) * sw + 0.05, y - 0.05, y + 0.1, -0.05, 0.12), st.trim, frame(a, e.t, e.n, 0, H)); vcAdd(box(w - (k + 1) * sw - 0.05, w - k * sw + 0.05, y - 0.05, y + 0.1, -0.05, 0.12), st.trim, frame(a, e.t, e.n, 0, H)); }
            if (d.hoist) vcAdd(box(w / 2 - 0.1, w / 2 + 0.1, rise + 0.2, rise + 0.45, 0, 0.9), '#3a2a20', frame(a, e.t, e.n, 0, H));
            winAdd(sk, st, frame(a, e.t, e.n, w / 2, H + 0.4), glassTints[0]);
          } else { sh.moveTo(0, 0); sh.lineTo(w, 0); sh.lineTo(w / 2, rise); sh.lineTo(0, 0); }
          const g = shapeGeo(sh, 0, 0); g.translate(0, H, 0);
          const endMat = d.upper === 'fishscale' || sk === 'queenanne' ? 'fishscale' : upperMat;
          wallAdd(endMat, colorize(g.applyMatrix4(frame(a, e.t, e.n)), endMat === upperMat ? upperTint : new THREE.Color(st.walls[(Math.floor(r('col') * st.walls.length) + 1) % st.walls.length])));
          if (along && idx === 0 && kind === 'frontgable') winAdd(sk, st, frame(a, e.t, e.n, w / 2, H + 0.3), glassTints[0]); // attic window
        });
        // rafter tails and knee braces (Craftsman)
        if (d.rafters) for (const [a, b2] of [[A[0], A[1]], [A[2], A[3]]]) { const e = edges([a, b2])[0]; for (let x = 0.2; x < e.L; x += 0.6) vcAdd(box(x - 0.04, x + 0.04, -0.12, 0.04, -0.05, 0.25), '#5a4632', frame(a, e.t, e.n, 0, Hr)); }
      }
      // dormers on the street-facing slope
      if (d.dormers && !along && front.L > 6) {
        const n = Math.max(1, Math.floor(front.L / 4.5));
        for (let k = 0; k < n; k++) {
          const u = ((k + 0.5) * front.L) / n, inward = 1.4, z0 = Hr + (inward + ov) * Math.tan(pitch) - 0.2, m = frame(front.a, front.t, front.n, u, z0, -inward);
          vcAdd(box(-0.75, 0.75, 0, 1.7, -1.6, 0), st.trim, m.clone());
          const s3 = new THREE.Shape(); s3.moveTo(-0.95, 0); s3.lineTo(0.95, 0); s3.lineTo(0, 0.75); s3.lineTo(-0.95, 0);
          vcAdd(prism(s3, 1.9).translate(0, 1.7, -1.8), st.roofColor || '#3f444b', m.clone());
          winAdd(sk, st, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.25, 0.01)).multiply(new THREE.Matrix4().makeScale(0.75, 0.62, 1)), glassTints[0]);
        }
      }
      if (r('chim') < 0.45 && kind !== 'stepgable') { const c = centroid(pts); vcAdd(box(-0.45, 0.45, 0, rise + 1.3, -0.35, 0.35).translate(c.x + 1.2, H, -c.y), st.d3.wall.startsWith('brick') ? '#8a4a38' : mix(tintBase, '#000', 0.2)); }
    }
    function mansard() {
      const c = centroid(pts), top = offsetPoly(pts, -1.3), hM = 3.0, rm = d.roofMat || 'zinc';
      const TE = edges(top);
      E.forEach((e, i) => {
        const a = e.a, b2 = e.b, ta = top[i], tb = top[(i + 1) % top.length];
        roofAdd(rm, quadG(new THREE.Vector3(a.x, H + parapet, -a.y), new THREE.Vector3(b2.x, H + parapet, -b2.y), new THREE.Vector3(tb.x, H + hM, -tb.y), new THREE.Vector3(ta.x, H + hM, -ta.y), e.L, 3.3));
        if (party[i]) return;
        const bays = Math.max(1, Math.floor(e.L / d.bay));
        for (let k = 0; k < bays; k++) { // dormers
          const u = ((k + 0.5) * e.L) / bays, m = frame(e.a, e.t, e.n, u, H + parapet + 0.35, -0.65);
          vcAdd(box(-0.65, 0.65, 0, 1.9, -0.9, 0.05), st.trim, m.clone());
          vcAdd(new THREE.CylinderGeometry(0.72, 0.72, 0.95, 12, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, 1.9, -0.42), mix(st.roofColor || '#5c6670', '#000', 0.1), m.clone());
          winAdd(sk, st, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.1, 0.06)).multiply(new THREE.Matrix4().makeScale(0.8, 0.6, 1)), glassTints[Math.floor(r('dg', i, k) * 4)]);
        }
      });
      roofAdd(rm, flat(top, H + hM));
      if (r('chim') < 0.7) for (const k of [0, 1]) { const p = top[k * 2]; vcAdd(box(-0.6, 0.6, 0, 1.6, -0.3, 0.3).translate(p.x * 0.8 + c.x * 0.2, H + hM, -(p.y * 0.8 + c.y * 0.2)), mix(tintBase, '#000', 0.1)); }
    }

    // ----- joke styles -----
    if (d.joke === 'saucer') {
      const c = centroid(pts), Rr = Math.min(6, Math.max(2.5, Math.sqrt(Math.abs(area(pts))) / 2.5));
      const discs = 1 + Math.floor(r('nd') * 3);
      for (let k = 0; k < discs; k++) {
        const e = E[Math.floor(r('de', k) * E.length)], u = e.L * (0.25 + r('du', k) * 0.5), z = g0 + r('dz', k) * Math.max(1, H - g0 - 1), Rd = 2.2 + r('dr', k) * 2.5;
        const p = { x: e.a.x + e.t.x * u + e.n.x * Rd * 0.55, y: e.a.y + e.t.y * u + e.n.y * Rd * 0.55 };
        metalAdd(new THREE.SphereGeometry(Rd, 28, 10).scale(1, 0.16, 1).translate(p.x, z, -p.y), '#c9d1da');
        metalAdd(new THREE.SphereGeometry(Rd * 0.42, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).translate(p.x, z + Rd * 0.1, -p.y), '#9fd8ff');
        for (let q = 0; q < 12; q++) { const a = (q / 12) * Math.PI * 2; glow.push(colorize(new THREE.SphereGeometry(0.12, 6, 4).translate(p.x + Math.cos(a) * Rd * 0.98, z, -(p.y + Math.sin(a) * Rd * 0.98)), q % 2 ? '#7ef9ff' : '#ff9a3c')); }
      }
      const needles = r('tw') < 0.35 ? 2 : 1;
      for (let k = 0; k < needles; k++) {
        const hN = 14 + r('nh', k) * 26, off = needles > 1 ? (k ? 1 : -1) * Rr * 0.5 : 0, px = c.x + front.t.x * off, py = c.y + front.t.y * off;
        metalAdd(new THREE.ConeGeometry(Rr * 0.45, hN, 16).translate(px, H + hN / 2, -py), '#e8ecf0');
        const pts3 = []; for (let q = 0; q <= 80; q++) { const t = q / 80, a = t * Math.PI * 9, rr = Rr * 0.65 * (1 - t) + 0.15; pts3.push(new THREE.Vector3(px + Math.cos(a) * rr, H + t * hN, -py + Math.sin(a) * rr)); }
        metalAdd(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts3), 160, 0.12, 6, false).toNonIndexed(), '#ff5a36');
        glow.push(colorize(new THREE.SphereGeometry(0.5, 12, 8).translate(px, H + hN + 0.3, -py), '#7ef9ff'));
        metalAdd(new THREE.TorusGeometry(Rr * 0.9, 0.1, 6, 32).rotateX(Math.PI / 2 + 0.2).translate(px, H + hN * 0.55, -py), '#c9d1da');
      }
      metalAdd(new THREE.SphereGeometry(Rr, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 1).translate(c.x, H + parapet, -c.y), '#dfe4ea');
    }
    if (d.joke === 'blob') {
      const c = centroid(pts), pods = 2 + Math.floor(r('np') * 4), pastel = ['#9be3c5', '#c7a6f2', '#f2a6d4', '#a6d8f2', '#f7e08a'];
      for (let k = 0; k < pods; k++) {
        const e = E[Math.floor(r('pe', k) * E.length)], u = e.L * (0.2 + r('pu', k) * 0.6), z = 2 + r('pz', k) * (H + 2), R2 = 1.4 + r('pr', k) * 2.2;
        const p = { x: e.a.x + e.t.x * u + e.n.x * R2 * 0.5, y: e.a.y + e.t.y * u + e.n.y * R2 * 0.5 };
        metalAdd(new THREE.SphereGeometry(R2, 24, 16).scale(1, 0.8 + r('ps', k) * 0.5, 1).translate(p.x, z, -p.y), pastel[k % 5]);
        glow.push(colorize(new THREE.CircleGeometry(R2 * 0.35, 20).translate(0, 0, R2 + 0.01).applyMatrix4(frame(p, e.t, e.n, 0, z)), '#fff6c9'));
        const pts3 = [new THREE.Vector3(p.x, z - R2 * 0.7, -p.y), new THREE.Vector3(p.x + e.n.x * 1.5, z * 0.5, -(p.y + e.n.y * 1.5)), new THREE.Vector3(p.x + e.n.x * 0.5 + e.t.x * 1.2, 0.3, -(p.y + e.n.y * 0.5 + e.t.y * 1.2))];
        metalAdd(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts3), 30, 0.22, 8, false).toNonIndexed(), pastel[(k + 2) % 5]);
      }
      const Rd = Math.max(2.5, Math.sqrt(Math.abs(area(pts))) / 2);
      metalAdd(new THREE.SphereGeometry(Rd, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.9, 1).translate(c.x, H + parapet, -c.y), pastel[Math.floor(r('dc') * 5)]);
      const eye = { x: c.x + front.n.x * Rd * 0.6, y: c.y + front.n.y * Rd * 0.6 }; // a large, curious eye
      metalAdd(new THREE.SphereGeometry(Rd * 0.38, 20, 14).translate(eye.x, H + parapet + Rd * 0.55, -eye.y), '#ffffff');
      metalAdd(new THREE.SphereGeometry(Rd * 0.2, 16, 10).translate(eye.x + front.n.x * Rd * 0.22, H + parapet + Rd * 0.55, -(eye.y + front.n.y * Rd * 0.22)), '#1b1030');
    }
  }

  // ---------- assemble ----------
  const matCache = new Map();
  const wallMat = (kind, metallic) => {
    const k = kind + (metallic ? ':m' : '');
    if (!matCache.has(k)) { const t = pbr(kind, 7); matCache.set(k, new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, vertexColors: true, metalness: metallic ? 0.7 : 0, roughness: 1, side: THREE.DoubleSide })); }
    return matCache.get(k);
  };
  const metalWall = (kind) => (kind === 'metal' ? wallMat(kind, true) : wallMat(kind));
  for (const [kind, list] of wallLists) { const m = new THREE.Mesh(mergeList(list), metalWall(kind)); m.castShadow = m.receiveShadow = true; group.add(m); }
  for (const [kind, list] of roofLists) {
    const t = pbr(kind, 9), mat = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, roughness: 1, metalness: kind === 'zinc' || kind === 'copper' ? 0.45 : 0, side: THREE.DoubleSide });
    if (t.photo && kind === 'copper') mat.color.set(0x8cc4ae); // no patina photo: tint the metal green
    const m = new THREE.Mesh(mergeList(list.map(stripColor)), mat); m.castShadow = m.receiveShadow = true; group.add(m);
  }
  const vcMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  if (vc.length) { const m = new THREE.Mesh(mergeList(vc.map(stripUV)), vcMat); m.castShadow = m.receiveShadow = true; group.add(m); }
  if (metal.length) { const m = new THREE.Mesh(mergeList(metal.map(stripUV)), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.22, envMapIntensity: 1.3 })); m.castShadow = m.receiveShadow = true; group.add(m); }
  if (glow.length) group.add(new THREE.Mesh(mergeList(glow.map(stripUV)), new THREE.MeshBasicMaterial({ vertexColors: true })));
  if (shopFloors.length) { const m = new THREE.Mesh(mergeList(shopFloors.map(stripUV)), vcMat); m.receiveShadow = true; group.add(m); }
  for (const [kind, list] of Object.entries(railLists)) {
    if (!list.length) continue;
    const mat = kind === 'glass' ? new THREE.MeshStandardMaterial({ color: 0xbfd6dd, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false })
      : new THREE.MeshStandardMaterial({ map: railingTex(kind), color: kind === 'iron' ? 0x1c1d20 : 0xe9e2d2, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, transparent: false });
    if (kind !== 'glass') mat.alphaMap = mat.map;
    const m = new THREE.Mesh(mergeList(list.map(stripColor)), mat); m.castShadow = kind !== 'glass'; if (kind === 'glass') m.renderOrder = 20; group.add(m);
  }
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: windowAtlas(), roughness: 0.06, metalness: 0.3, envMapIntensity: 1.4 });
  glassMat.onBeforeCompile = (sh) => { // one of four interiors per window, chosen from where the window is
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
    #if defined(USE_MAP) && defined(USE_INSTANCING)
      vMapUv.x = (clamp(vMapUv.x, 0.0, 1.0) * 0.96 + 0.02 + floor(fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453) * 4.0)) * 0.25;
    #endif`);
  };
  glassMat.customProgramCacheKey = () => 'wn-window-glass';
  const lift = new THREE.Color('#ffffff');
  const frameMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
  for (const [, w] of winInst) {
    const f = new THREE.InstancedMesh(stripUV(w.model.frame), frameMat, w.mats.length), g = new THREE.InstancedMesh(w.model.glass, glassMat, w.mats.length);
    w.mats.forEach((m, i) => { f.setMatrixAt(i, m); g.setMatrixAt(i, m); g.setColorAt(i, w.colors[i].clone().lerp(lift, 0.72)); }); // tint, lightened: the texture carries the darkness
    f.castShadow = true; f.receiveShadow = true; g.receiveShadow = true;
    // level of detail: a window is ~600 triangles of frame, muntins and sill. Past ~60 m it reads as a pane of
    // glass, so far away the frame is dropped and the glass becomes a plain box (12 triangles).
    f.userData.lod = 'hide'; g.userData.lod = boxOf(g.geometry); f.userData.kind = 'windowFrame'; g.userData.kind = 'windowGlass';
    f.computeBoundingSphere(); g.computeBoundingSphere(); group.add(f, g);
  }
  if (interiors.length) group.add(new THREE.Mesh(mergeList(interiors), new THREE.MeshBasicMaterial({ map: interiorAtlas(), color: 0xa8a29a, side: THREE.DoubleSide })));
  if (shopGlass.length) { const m = new THREE.Mesh(mergeList(shopGlass), new THREE.MeshStandardMaterial({ color: 0xdde8ee, transparent: true, opacity: 0.22, roughness: 0.03, metalness: 0.3, envMapIntensity: 1.5, depthWrite: false })); m.renderOrder = 20; group.add(m); }
  if (signs.length) { const m = new THREE.Mesh(mergeList(signs), new THREE.MeshStandardMaterial({ map: signAtlas(), transparent: true, alphaTest: 0.2, roughness: 0.5 })); group.add(m); }
  if (awnings.length) {
    const tex = awningAtlas(awnColors); tex.wrapS = THREE.ClampToEdgeWrapping;
    const geos = awnings.map(({ g, ci, rep }) => { // map uv u (0..rep stripes) into the atlas column
      const uv = g.attributes.uv, n = awnColors.length;
      for (let q = 0; q < uv.count; q++) { const f = (uv.getX(q) / Math.max(rep, 0.001)) % 1; uv.setX(q, (ci + 0.02 + f * 0.96) / n); }
      return stripColor(g);
    });
    const m = new THREE.Mesh(mergeList(geos), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 })); m.castShadow = m.receiveShadow = true; group.add(m);
  }
  group.userData.windows = [...winInst.values()].reduce((s, w) => s + w.mats.length, 0);
  return group;
}

function paneUV(geo) { // uv 0..1 across the whole pane (arched shapes come with shape-space uvs)
  geo.computeBoundingBox(); const b = geo.boundingBox, p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  const sx = Math.max(1e-3, b.max.x - b.min.x), sy = Math.max(1e-3, b.max.y - b.min.y);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getX(i) - b.min.x) / sx; uv[i * 2 + 1] = (p.getY(i) - b.min.y) / sy; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
}
function boxOf(geo) { // a box filling the geometry's bounding box (same local frame)
  if (!geo.boundingBox) geo.computeBoundingBox();
  const b = geo.boundingBox, sz = new THREE.Vector3(), c = new THREE.Vector3(); b.getSize(sz); b.getCenter(c);
  return new THREE.BoxGeometry(Math.max(0.01, sz.x), Math.max(0.01, sz.y), Math.max(0.01, sz.z)).translate(c.x, c.y, c.z);
}
export { boxOf };
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q.x * r.y - r.x * q.y; } return a / 2; }
function flat(pts, z) {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)));
  const g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2); g.translate(0, z, 0);
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i); uv[i * 2 + 1] = -p.getZ(i); }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g.toNonIndexed();
}
function quadG(A, B, C, D, uw, vh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([A, B, C, A, C, D].flatMap((v) => [v.x, v.y, v.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, uw, 0, uw, vh, 0, 0, uw, vh, 0, vh], 2));
  g.computeVertexNormals(); return g;
}
function triG(A, B, C, uw, vh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([A, B, C].flatMap((v) => [v.x, v.y, v.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, uw, 0, uw / 2, vh], 2));
  g.computeVertexNormals(); return g;
}
function setUV(g, u0, v0, u1, v1) { const uv = g.attributes.uv; const vals = [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]]; vals.forEach(([u, v], i) => uv.setXY(i, u, v)); }
function scaleUV(g, su, sv, du = 0) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + du) * su, uv.getY(i) * sv); }
function stripColor(g) { if (g.attributes.color) g.deleteAttribute('color'); if (!g.attributes.normal) g.computeVertexNormals(); return g.index ? g.toNonIndexed() : g; }
function stripUV(g) { if (g.index) g = g.toNonIndexed(); if (g.attributes.uv) g.deleteAttribute('uv'); if (g.attributes.uv1) g.deleteAttribute('uv1'); if (!g.attributes.normal) g.computeVertexNormals(); return g; }


// ---------- towers (city densities) ----------
// The floors above a podium, drawn as one textured shaft per tower: a facade texture carries the windows, so a
// 60-story tower costs a handful of triangles instead of thousands of window instances. Five facade families:
// glass curtain wall, concrete grid, brick high-rise, white ribbon bands, and Hong Kong style tiled slabs with
// small windows and air-conditioner boxes. All towers of one family share a material (one draw call).
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
const TOWER_FLOOR = 3.2, TEX_BAYS = 4, TEX_FLOORS = 4, BAY_W = 3;
function towerTexture(kind) {
  const S = 512, c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d'), r = rng(31 + kind.length * 7);
  const bw = S / TEX_BAYS, fh = S / TEX_FLOORS;
  const pane = (x, y, w, h, base) => { // glass with a room behind: curtains, blinds or a lit room, plus sky reflection
    const v = r(); g.fillStyle = base; g.fillRect(x, y, w, h);
    if (v < 0.25) { g.fillStyle = 'rgba(235,230,220,0.55)'; g.fillRect(x, y, w * 0.25, h); g.fillRect(x + w * 0.75, y, w * 0.25, h); }
    else if (v < 0.45) { g.fillStyle = 'rgba(220,214,200,0.5)'; g.fillRect(x, y, w, h * 0.4); }
    else if (v < 0.55) { g.fillStyle = 'rgba(255,214,150,0.45)'; g.fillRect(x, y, w, h); }
    const sky = g.createLinearGradient(0, y, 0, y + h); sky.addColorStop(0, 'rgba(210,228,242,0.45)'); sky.addColorStop(1, 'rgba(160,180,200,0.08)');
    g.fillStyle = sky; g.fillRect(x, y, w, h);
  };
  if (kind === 'glass') {
    for (let f = 0; f < TEX_FLOORS; f++) for (let k = 0; k < TEX_BAYS * 2; k++) pane(k * bw / 2, f * fh, bw / 2, fh * 0.8, ['#2c4152', '#30485a', '#26394a', '#355062'][Math.floor(r() * 4)]);
    for (let f = 0; f < TEX_FLOORS; f++) { g.fillStyle = '#3d4f5c'; g.fillRect(0, f * fh + fh * 0.8, S, fh * 0.2); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, f * fh + fh * 0.8, S, 3); }
    g.fillStyle = '#8c99a3'; for (let k = 0; k <= TEX_BAYS * 2; k++) g.fillRect(k * bw / 2 - 2, 0, 4, S);
  } else if (kind === 'concrete' || kind === 'brick' || kind === 'hk') {
    const wall = kind === 'concrete' ? '#c9c5bc' : kind === 'brick' ? '#8e4f3c' : '#e2d6c2';
    g.fillStyle = wall; g.fillRect(0, 0, S, S);
    if (kind === 'brick') for (let y = 0; y < S; y += 6) { g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(0, y, S, 1); for (let x = (y / 6) % 2 ? 0 : 9; x < S; x += 18) g.fillRect(x, y, 1, 6); }
    if (kind === 'hk') for (let y = 0; y < S; y += 8) for (let x = 0; x < S; x += 8) { g.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.05})`; g.fillRect(x, y, 7, 7); }
    for (let f = 0; f < TEX_FLOORS; f++) for (let k = 0; k < TEX_BAYS; k++) {
      const n = kind === 'hk' ? 2 : 1, ww = kind === 'hk' ? bw * 0.3 : bw * 0.56;
      for (let q = 0; q < n; q++) {
        const x = k * bw + (n === 1 ? (bw - ww) / 2 : bw * 0.12 + q * bw * 0.46), y = f * fh + fh * (kind === 'hk' ? 0.3 : 0.18), h = fh * (kind === 'hk' ? 0.42 : 0.6);
        pane(x, y, ww, h, '#2a2f33'); g.strokeStyle = kind === 'brick' ? '#e8e2d4' : 'rgba(80,80,80,0.6)'; g.lineWidth = 3; g.strokeRect(x, y, ww, h);
        if (kind === 'brick') { g.fillStyle = '#e8e2d4'; g.fillRect(x - 4, y + h, ww + 8, 6); }
        if (kind === 'hk' && r() < 0.6) { g.fillStyle = '#d8d8d4'; g.fillRect(x + ww * 0.1, y + h + 6, ww * 0.8, fh * 0.16); g.fillStyle = '#9a9a96'; g.fillRect(x + ww * 0.2, y + h + 10, ww * 0.25, fh * 0.1); } // AC unit
        if (kind === 'hk' && r() < 0.25) { g.fillStyle = ['#c0392b', '#2f6f9f', '#e3a72f', '#f2f2f2'][Math.floor(r() * 4)]; for (let l = 0; l < 4; l++) g.fillRect(x + l * ww / 4, y + h * 0.9, ww / 6, fh * 0.12); } // laundry
      }
      if (kind === 'concrete') { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, f * fh + fh - 4, S, 4); }
    }
  } else if (kind === 'deco') { // Art Deco: pale stone piers running the full height, dark recessed windows, ornamented spandrels
    g.fillStyle = '#d9cdb4'; g.fillRect(0, 0, S, S);
    for (let k = 0; k < TEX_BAYS * 2; k++) {
      const x = k * bw / 2 + bw * 0.11, w = bw * 0.28;
      g.fillStyle = '#4a4438'; g.fillRect(x - 3, 0, w + 6, S); // recessed slot
      for (let f = 0; f < TEX_FLOORS; f++) {
        pane(x, f * fh + fh * 0.12, w, fh * 0.62, '#2a2c2e');
        g.fillStyle = '#6b5b45'; g.fillRect(x, f * fh + fh * 0.74, w, fh * 0.26); // spandrel
        g.fillStyle = '#a8916a'; for (let q = 0; q < 3; q++) g.fillRect(x + w * (0.2 + q * 0.25), f * fh + fh * 0.8, w * 0.1, fh * 0.14); // chevrons
      }
    }
    for (let k = 0; k <= TEX_BAYS * 2; k++) { g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(k * bw / 2 - 2, 0, 2, S); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(k * bw / 2 + 4, 0, 2, S); }
  } else if (kind === 'stone') { // pre-war limestone: punched double-hung windows with sills and lintels, rusticated joints
    g.fillStyle = '#cfc6b3'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 16) { g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(0, y, S, 2); for (let x = (y / 16) % 2 ? 0 : 24; x < S; x += 48) g.fillRect(x, y, 2, 16); }
    for (let f = 0; f < TEX_FLOORS; f++) for (let k = 0; k < TEX_BAYS; k++) {
      const ww = bw * 0.42, x = k * bw + (bw - ww) / 2, y = f * fh + fh * 0.2, h = fh * 0.58;
      pane(x, y, ww, h, '#2b2d2f'); g.fillStyle = '#efeadf'; g.fillRect(x, y + h * 0.48, ww, 4); g.strokeStyle = '#efeadf'; g.lineWidth = 4; g.strokeRect(x, y, ww, h);
      g.fillStyle = '#e4dccb'; g.fillRect(x - 8, y - 12, ww + 16, 10); g.fillRect(x - 6, y + h, ww + 12, 7);
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x - 6, y + h + 7, ww + 12, 3);
    }
  } else { // white ribbon bands
    for (let f = 0; f < TEX_FLOORS; f++) {
      g.fillStyle = '#ecebe6'; g.fillRect(0, f * fh, S, fh * 0.42);
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, f * fh + fh * 0.42 - 3, S, 3);
      for (let k = 0; k < TEX_BAYS * 3; k++) pane(k * bw / 3, f * fh + fh * 0.42, bw / 3, fh * 0.58, '#25323c');
      g.fillStyle = '#5e6870'; for (let k = 0; k <= TEX_BAYS * 3; k++) g.fillRect(k * bw / 3 - 1, f * fh + fh * 0.42, 2, fh * 0.58);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  t.repeat.set(1 / (TEX_BAYS * BAY_W), 1 / (TEX_FLOORS * TOWER_FLOOR)); return t;
}
const TOWER_KINDS = ['glass', 'concrete', 'brick', 'bands', 'hk', 'deco', 'stone'];
const TOWER_MAT = { glass: { roughness: 0.12, metalness: 0.55 }, concrete: { roughness: 0.85, metalness: 0 }, brick: { roughness: 0.9, metalness: 0 }, bands: { roughness: 0.5, metalness: 0.15 }, hk: { roughness: 0.8, metalness: 0 }, deco: { roughness: 0.75, metalness: 0 }, stone: { roughness: 0.85, metalness: 0 } };
// The street style of a tower's ground-floor shops, matched to the tower so a building reads as one design
const TOWER_GROUND = { glass: 'modern', concrete: 'modern', bands: 'modern', hk: 'modern', brick: 'mainstreet', deco: 'artdeco', stone: 'parisian' };
const TOWER_TRIM = { glass: '#55616b', concrete: '#b9b4aa', brick: '#d9d1c1', bands: '#d6d4cd', hk: '#c9bfae', deco: '#c8b896', stone: '#e0d8c6' };
/** One style per tower, the same every render (seeded). Sets b.tower.kind. */
export function assignTowerKinds(blds, { seed, rnd, density }) {
  const weights = density >= 9 ? { glass: 3, concrete: 2, brick: 0.6, bands: 2, hk: 4, deco: 1, stone: 0.6 } : { glass: 3, concrete: 1.5, brick: 1.6, bands: 1.5, hk: 0.3, deco: 1.6, stone: 1.6 };
  const tot = TOWER_KINDS.reduce((a, k) => a + weights[k], 0);
  for (const b of blds) {
    if (!b.tower) continue;
    let v = rnd(b.id, seed, 'tower', 'k') * tot; b.tower.kind = 'glass';
    for (const k of TOWER_KINDS) { v -= weights[k]; if (v <= 0) { b.tower.kind = k; break; } }
  }
}
/** The ground floor of each tower, for buildBuildings: shops in a style that matches the tower above. */
export function towerGroundFloors(blds) { return blds.map((b) => (b.tower ? Object.assign({}, b, { stories: 1 }) : b)); }
/** blds with b.tower = {stories, flush, kind}; b.stories is the podium. Draws everything above the ground floor
 *  (podium and shaft) in the tower's own facade, so no building is half one style and half another. */
export function buildTowers(blds, opts) {
  const { seed, rnd, density } = opts, group = new THREE.Group(), walls = new Map(), roofs = [], mech = [];
  if (blds.some((b) => b.tower && !b.tower.kind)) assignTowerKinds(blds, { seed, rnd, density });
  const wall = (kind, P, z0, z1, tint) => { let s0 = 0; for (const e of edges(P)) { const g = fquad(0, e.L, z0, z1, 0, s0, 0).applyMatrix4(frame(e.a, e.t, e.n)); s0 += e.L; if (!walls.has(kind)) walls.set(kind, []); walls.get(kind).push(colorize(g, tint)); } };
  const band = (P, z0, z1, out, col) => { for (const e of edges(P)) mech.push(colorize(box(0, e.L, z0, z1, -0.15, out).applyMatrix4(frame(e.a, e.t, e.n)), col)); };
  for (const b of blds) {
    if (!b.tower || !b.pts || b.pts.length < 3) continue;
    const r = (...k) => rnd(b.id, seed, 'tower', ...k), kind = b.tower.kind, trim = TOWER_TRIM[kind];
    const g0 = b.kind === 'mixed_use' ? GROUND_H : FLOOR_H; // the ground floor is drawn by buildBuildings
    const base = (b.kind === 'mixed_use' ? GROUND_H + (b.stories - 1) * FLOOR_H : b.stories * FLOOR_H) + 0.25;
    const H = base + Math.max(1, b.tower.stories - b.stories) * TOWER_FLOOR;
    const tint = new THREE.Color().setScalar(0.88 + r('t') * 0.16);
    const foot = offsetPoly(b.pts, 0.06); // just proud of the shop floor's parapet
    // slender shaft set back from the podium edge (front 3 m, sides 2.5 m); flush blocks keep the street wall
    let pts = b.tower.flush ? foot : offsetPoly(b.pts, -2.6);
    if (!b.tower.flush) { const e0 = edges(pts)[0]; pts[0] = { x: pts[0].x - e0.n.x * 0.8, y: pts[0].y - e0.n.y * 0.8 }; pts[1] = { x: pts[1].x - e0.n.x * 0.8, y: pts[1].y - e0.n.y * 0.8 }; }
    if (Math.abs(area(pts)) < 60) continue;
    // podium: the same facade as the shaft, from the 2nd floor up, with a cornice where the shaft steps back
    if (!b.tower.flush) {
      wall(kind, foot, g0, base, tint); roofs.push(colorize(flat(foot, base + 0.02), '#8d8a84'));
      band(foot, base - 0.5, base + 0.45, kind === 'stone' || kind === 'deco' ? 0.45 : 0.12, trim);
    }
    band(foot, g0 - 0.05, g0 + 0.35, kind === 'glass' ? 0.08 : 0.25, trim); // belt course over the shops
    const z0 = b.tower.flush ? g0 : base, span = H - z0;
    // tiers: Art Deco steps back two or three times into a crown; other tall towers once near the top
    let tiers;
    if (kind === 'deco' && span > 30) {
      const n = span > 90 ? 3 : 2, cuts = n === 3 ? [0.62, 0.8, 0.92] : [0.7, 0.88];
      tiers = []; let P = pts, a = z0;
      for (const c of cuts) { const z = z0 + span * c; tiers.push([P, a, z]); P = offsetPoly(P, -Math.min(2.4, Math.sqrt(Math.abs(area(P))) * 0.12)); a = z; if (Math.abs(area(P)) < 40) break; }
      tiers.push([P, a, H]);
    } else tiers = span > 90 && kind !== 'hk' ? [[pts, z0, z0 + span * 0.72], [offsetPoly(pts, -1.8), z0 + span * 0.72, H]] : [[pts, z0, H]];
    for (const [P, a, z1] of tiers) {
      wall(kind, P, a, z1, tint);
      roofs.push(colorize(flat(P, z1 + 0.02), '#8d8a84'));
      if (kind === 'stone') band(P, z1 - 0.9, z1 + 0.3, 0.7, trim); // deep cornice
      else band(P, z1 - 0.6, z1 + 0.5, kind === 'deco' ? 0.3 : 0.08, trim);
    }
    const top = tiers[tiers.length - 1][0], c = centroid(top), topH = tiers[tiers.length - 1][2];
    if (kind === 'deco') { // stepped crown and spire
      const s = Math.sqrt(Math.abs(area(top))) * 0.5, h = Math.min(18, s * 1.1);
      mech.push(colorize(new THREE.CylinderGeometry(0.05, s * 0.75, h, 4, 1).rotateY(Math.PI / 4).translate(c.x, topH + h / 2, -c.y), '#b9a780'));
      if (b.tower.stories >= 40) mech.push(colorize(new THREE.CylinderGeometry(0.12, 0.5, 16, 8).translate(c.x, topH + h + 7, -c.y), '#c9ccd0'));
      continue;
    }
    const mp = offsetPoly(top, -Math.min(4, Math.sqrt(Math.abs(area(top))) * 0.22));
    mech.push(...edges(mp).map((e) => colorize(fquad(0, e.L, H, H + 4.5, 0).applyMatrix4(frame(e.a, e.t, e.n)), kind === 'brick' || kind === 'stone' ? '#a49c8e' : '#9a978f')));
    roofs.push(colorize(flat(mp, H + 4.52), '#77746e'));
    if (kind === 'stone' || kind === 'brick') { if (r('wt') < 0.6) mech.push(colorize(new THREE.CylinderGeometry(1.6, 1.6, 3.2, 10).translate(c.x + 2, H + 4.5 + 2.4, -c.y), '#7a5a3e'), colorize(new THREE.ConeGeometry(1.75, 1.2, 10).translate(c.x + 2, H + 4.5 + 4.6, -c.y), '#4a4038')); } // water tower
    else if (b.tower.stories >= 50 && r('spire') < 0.5) mech.push(colorize(new THREE.CylinderGeometry(0.15, 0.6, 22, 8).translate(c.x, H + 4.5 + 11, -c.y), '#c9ccd0'));
  }
  for (const [kind, list] of walls) {
    const m = new THREE.Mesh(mergeList(list), new THREE.MeshStandardMaterial(Object.assign({ map: towerTexture(kind), vertexColors: true, envMapIntensity: 1.2 }, TOWER_MAT[kind])));
    m.castShadow = m.receiveShadow = true; m.userData.kind = 'tower'; group.add(m);
  }
  if (roofs.length) { const m = new THREE.Mesh(mergeList(roofs.map(stripUV)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })); m.receiveShadow = true; group.add(m); }
  if (mech.length) { const m = new THREE.Mesh(mergeList(mech.map(stripUV)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })); m.castShadow = m.receiveShadow = true; group.add(m); }
  return group;
}
