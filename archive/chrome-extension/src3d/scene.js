// Street-level 3D scene of the proposal, drawn over Google Street View with a transparent background.
// Everything lives in one world frame (meters from the analysis point), so turning around or stepping
// forward keeps what was already built in place.
import * as THREE from 'three';
import { bikeDecal } from './textures.js';
import { pbr, skyEnv, TINTED } from './pbr.js';
import { loadPhotos, skyHDR } from './photo.js';
import { loadModels, GLB } from './gltf.js';
import { makePost } from './post.js';
import { buildBuildings, buildTowers, assignTowerKinds, towerGroundFloors, boxOf } from './building.js';
import { treeModels, peopleModels, cyclistModels, furnitureModels, playgroundModel, carModels, CAR_MIX, CAR_COLORS, paint, leafTexture } from './models.js';

/** Soft rounded-rectangle shadow (white = dark) laid under parked cars. */
function blobTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 64);
  g.filter = 'blur(7px)'; g.fillStyle = '#fff'; g.beginPath();
  if (g.roundRect) g.roundRect(16, 14, 96, 36, 14); else g.rect(16, 14, 96, 36);
  g.fill();
  return new THREE.CanvasTexture(c);
}

const CAM_H = 2.5;          // GUESS: Street View camera height (m)
const GROUND_H = 5.0;       // shop floor, floor to floor
const FLOOR_H = 3.3;        // upper / house floor, floor to floor
const DEG = Math.PI / 180;

const WN = () => globalThis.WN;
const v3 = (x, y, z) => new THREE.Vector3(x, z, -y); // local (x east, y north, z up) -> three

function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const rnd = (...k) => (hash(k.join('|')) % 100000) / 100000;

function signedArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q.x * r.y - r.x * q.y; } return a / 2; }
const ccw = (p) => (signedArea(p) < 0 ? p.slice().reverse() : p);
function inPoly(pt, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function centroid(p) { let x = 0, y = 0; for (const q of p) { x += q.x; y += q.y; } return { x: x / p.length, y: y / p.length }; }
function segDist2(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
}

/** Spatial hash of polygons for "is this point inside a building" checks. */
function polyGrid(polys, cell = 25) {
  const m = new Map();
  for (const p of polys) {
    const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
    for (let i = Math.floor(Math.min(...xs) / cell); i <= Math.floor(Math.max(...xs) / cell); i++)
      for (let j = Math.floor(Math.min(...ys) / cell); j <= Math.floor(Math.max(...ys) / cell); j++) {
        const k = i + ',' + j; if (!m.has(k)) m.set(k, []); m.get(k).push(p);
      }
  }
  return (pt, pad = 0) => {
    for (const dx of pad ? [-pad, 0, pad] : [0]) for (const dy of pad ? [-pad, 0, pad] : [0]) {
      const list = m.get(Math.floor((pt.x + dx) / cell) + ',' + Math.floor((pt.y + dy) / cell));
      if (list && list.some((p) => inPoly({ x: pt.x + dx, y: pt.y + dy }, p))) return true;
    }
    return false;
  };
}

// ---------- geometry helpers ----------
function quad(A, B, C, D, uv) { // A,B,C,D: THREE.Vector3, CCW seen from the front
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([A, B, C, A, C, D].flatMap((v) => [v.x, v.y, v.z]), 3));
  const [u0, v0, u1, v1] = uv || [0, 0, 1, 1];
  g.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1], 2));
  g.computeVertexNormals();
  return g;
}
function tri(A, B, C) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([A, B, C].flatMap((v) => [v.x, v.y, v.z]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
  g.computeVertexNormals();
  return g;
}
/** Flat polygon (local pts) at height z, with world-scaled UVs (ts meters per texture). */
function flatPoly(pts, z, ts) {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2); g.translate(0, z, 0);
  worldUV(g, ts);
  return g.toNonIndexed();
}
function worldUV(g, ts) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) / ts; uv[i * 2 + 1] = -p.getZ(i) / ts; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
/** Oriented box along edge a->b (local), centered `off` meters out from the edge (outward normal = right of a->b). */
function obox(a, b, off, depth, z0, z1, len) {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  const g = new THREE.BoxGeometry(len || L, z1 - z0, depth);
  g.rotateY(Math.atan2(dy, dx));
  const n = { x: dy / L, y: -dx / L }, m = { x: (a.x + b.x) / 2 + n.x * off, y: (a.y + b.y) / 2 + n.y * off };
  g.translate(m.x, (z0 + z1) / 2, -m.y);
  return g;
}
function mergeList(list) {
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  // keep only shared attributes
  const keys = Object.keys(geos[0].attributes).filter((k) => geos.every((g) => g.attributes[k]));
  for (const g of geos) for (const k of Object.keys(g.attributes)) if (!keys.includes(k)) g.deleteAttribute(k);
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const k of keys) {
    const size = geos[0].attributes[k].itemSize, arr = new Float32Array(n * size);
    let o = 0; for (const g of geos) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
    out.setAttribute(k, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

/** Polyline ribbon between lateral offsets o0..o1 (meters, + = right of travel). */
function ribbon(line, o0, o1, z, ts) {
  { // short segments, so the ribbon can follow the ground's slope
    const d = [line[0]];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6);
      for (let k = 1; k <= n; k++) d.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
    line = d;
  }
  const pos = [], uv = [];
  let s = 0;
  const normals = line.map((p, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
    return { x: dy / L, y: -dx / L };
  });
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], na = normals[i - 1], nb = normals[i], L = Math.hypot(b.x - a.x, b.y - a.y);
    const P = (p, n, o) => [p.x + n.x * o, z, -(p.y + n.y * o)];
    const A0 = P(a, na, o0), A1 = P(a, na, o1), B0 = P(b, nb, o0), B1 = P(b, nb, o1);
    pos.push(...A0, ...B1, ...B0, ...A0, ...A1, ...B1);
    const s1 = s + L;
    uv.push(o0 / ts, s / ts, o1 / ts, s1 / ts, o0 / ts, s1 / ts, o0 / ts, s / ts, o1 / ts, s / ts, o1 / ts, s1 / ts);
    s = s1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}
/** Walks a polyline, calling fn(point, tangent, normal, s) every `step` meters starting at `start`. */
function along(line, step, start, fn) {
  let s = 0, next = start;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.01) continue;
    const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: t.y, y: -t.x };
    while (next <= s + L) { const u = next - s; fn({ x: a.x + t.x * u, y: a.y + t.y * u }, t, n, next); next += step; }
    s += L;
  }
  return s;
}

// Divided roads: OpenStreetMap draws each direction of a boulevard as its own one-way street, and drawn as two
// ordinary streets they looked like two two-way roads side by side. Pair them up: each carriageway becomes the
// outer half of one boulevard centred between the two, one-way, with a grass median down the middle.
// Sets s.half (the side of the moved line the carriageway is on), s.gap (how far the line moved) and s.mate.
function pairCarriageways(list) {
  const ow = list.filter((s) => s.oneway && s.kind !== 'pedestrian' && s.line.length > 1);
  const found = [];
  for (const s of ow) {
    const mates = ow.filter((o) => o !== s && o.id !== s.id && (s.name ? o.name === s.name : !o.name && o.highway === s.highway));
    if (!mates.length) continue;
    let n = 0; const hits = [];
    along(s.line, 8, 4, (p, t, nn) => {
      n++;
      let best = null;
      for (const o of mates) for (let i = 1; i < o.line.length; i++) {
        const a = o.line[i - 1], b = o.line[i], d2 = segDist2(p, a, b);
        if (!best || d2 < best.d2) best = { d2, a, b, o };
      }
      if (!best) return;
      const d = Math.sqrt(best.d2); if (d < 5 || d > 45) return;
      const L = Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y) || 1;
      const dot = ((best.b.x - best.a.x) * t.x + (best.b.y - best.a.y) * t.y) / L * s.oneway * best.o.oneway;
      if (dot > -0.7) return; // a partner runs the other way
      const mx = (best.a.x + best.b.x) / 2 - p.x, my = (best.a.y + best.b.y) / 2 - p.y;
      hits.push({ d, side: Math.sign(mx * nn.x + my * nn.y) || 1, mate: best.o });
    });
    if (!n || hits.length < Math.max(1, n * 0.5)) continue;
    const ds = hits.map((h) => h.d).sort((a, b) => a - b), side = Math.sign(hits.reduce((a, h) => a + h.side, 0)) || 1;
    found.push([s, ds[ds.length >> 1] / 2, side, hits[0].mate]);
  }
  for (const [s, gap, side, mate] of found) {
    s.gap = gap; s.half = -side; s.mate = mate.id;
    s.line = s.line.map((p, i) => { // move the line toward the partner by half the distance between them
      const a = s.line[Math.max(0, i - 1)], b = s.line[Math.min(s.line.length - 1, i + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: p.x + (b.y - a.y) / L * gap * side, y: p.y - (b.x - a.x) / L * gap * side };
    });
  }
  return found.length;
}

// Street cross-sections after the redesign: half width of the paved carriageway, and whether it gets
// painted bike lanes. GUESS numbers from NACTO-style narrow lanes (3.0-3.1 m) with 2 m bike lanes.
function section(kind, hw, halfRow, r = 0.5) {
  if (kind === 'pedestrian') return { cart: 0, bike: false, center: 'none', parkSides: [] };
  if (kind === 'keep_road') return { cart: Math.max(3.5, halfRow - 3.5), bike: false, center: 'double', lanes: hw === 'motorway' || hw === 'trunk' ? 2 : 1, lane: 3.4, t0: 0.12, parkSides: [] };
  // Several designs per street type, picked per street; each falls back to a narrower one if the right-of-way is tight.
  // Offsets are from the centre line outward: [turn lane] travel lanes, parking, buffer, curbside bike lane.
  let opts;
  if (kind === 'boulevard_half') opts = [{ center: 'double', lanes: r, park: 2.3, bike: 1.8, buffer: 0.9 }, { center: 'double', lanes: r, bike: 1.8, buffer: 0.6 }]; // r = lanes here
  else if (kind === 'complete_street') opts = r < 0.4
    ? [{ turn: 1.65, lanes: 1, park: 2.3 }, { center: 'double', lanes: 1, park: 2.3 }]                                   // road diet: centre turn lane + parking
    : r < 0.75 ? [{ center: 'double', lanes: 1, park: 2.3, bike: 1.8, buffer: 0.9 }, { center: 'double', lanes: 1, bike: 1.8, buffer: 0.6 }] // parking-protected bike lanes
      : [{ center: 'double', lanes: 2, park: 2.3 }, { center: 'double', lanes: 2 }];                                     // busy arterial, 2 lanes + parking
  else if (kind === 'main_street') opts = r < 0.6
    ? [{ center: 'dash', lanes: 1, lane: 3.1, park: 2.3 }]
    : [{ center: 'dash', lanes: 1, lane: 3.1, park: 2.2, bike: 1.6, buffer: 0.5 }, { center: 'dash', lanes: 1, lane: 3.1, park: 2.2 }];
  else opts = r < 0.5 ? [{ center: 'none', lanes: 1, lane: 2.6, park: 2.1, sharrow: r < 0.2 }]                           // yield street, parking both sides
    : r < 0.8 ? [{ center: 'none', lanes: 1, lane: 2.9, park: 2.1, oneSide: true }]
      : [{ center: 'none', lanes: 1, lane: 2.9, sharrow: true }];
  opts.push({ center: kind === 'slow_street' ? 'none' : 'double', lanes: 1, lane: kind === 'slow_street' ? 2.9 : 3.2 });
  for (const o of opts) {
    const lane = o.lane || 3.2, t0 = o.turn || (o.center === 'double' ? 0.12 : 0), travel = t0 + lane * o.lanes;
    const pk1 = travel + (o.park || 0), bike0 = pk1 + (o.bike ? o.buffer : 0), cart = o.bike ? bike0 + o.bike : pk1;
    if (cart > halfRow - 2.2 && o !== opts[opts.length - 1]) continue;
    return { cart: Math.min(cart, halfRow - 1.5), lane, lanes: o.lanes, t0, travel, turn: !!o.turn, center: o.turn ? 'turn' : o.center,
      park: o.park || 0, pk0: travel, pk1, parkSides: o.park ? (o.oneSide ? [r < 0.65 ? 1 : -1] : [1, -1]) : [],
      bike: !!o.bike, bikeW: o.bike || 0, bike0, buffer: o.buffer || 0, sharrow: !!o.sharrow };
  }
}

// ---------- picture quality ----------
/** Chooses the quality level. A fixed choice is kept; 'auto' watches how long frames take while the view moves
 *  (frames that follow each other closely: a turn, a glide, walking) and steps down when they run slow, or up to
 *  'high' (soft shading always on) when there is plenty of room. The level it settles on is remembered. */
export function autoQuality(store = globalThis.localStorage) {
  // The level never changes while the person is looking: a switch changes resolution and shading, which reads as a
  // flicker. Auto measures once per page (45 back-to-back frames) and saves the verdict for the next page; only a
  // clearly struggling machine (median over 40 ms) steps down right away, once.
  const ORDER = ['light', 'balanced', 'high'], KEY = 'wn:quality';
  let choice = 'auto', auto = 'balanced', gaps = [], decided = false, triedHigh = false;
  try { const v = store && store.getItem(KEY); if (ORDER.includes(v)) auto = v; if (store && store.getItem(KEY + ':noHigh')) triedHigh = true; } catch (_) {}
  const shown = { level: auto };
  const save = (v) => { try { if (store) store.setItem(KEY, v); } catch (_) {} };
  return {
    set(q) { choice = ORDER.includes(q) ? q : 'auto'; gaps = []; },
    level() { return choice === 'auto' ? shown.level : choice; },
    get auto() { return shown.level; },
    sample(gap) {
      if (choice !== 'auto' || decided || !(gap > 4 && gap < 80)) return; // only back-to-back frames count
      gaps.push(gap); if (gaps.length < 45) return;
      const m = gaps.slice().sort((x, y) => x - y)[22]; gaps = []; decided = true;
      const i = ORDER.indexOf(auto);
      if (m > 30 && i > 0) { if (auto === 'high') { try { store && store.setItem(KEY + ':noHigh', '1'); } catch (_) {} } save(ORDER[i - 1]); if (m > 40) shown.level = ORDER[i - 1]; }
      else if (m < 16 && auto === 'balanced' && !triedHigh) save('high');
      else if (m < 12 && auto === 'light') save('balanced');
    },
  };
}

// ---------- the scene ----------
export function create(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  // (no logarithmic depth buffer: it turns off the GPU's early depth test, so every hidden wall was shaded anyway)
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // the sun follows the camera's position only: no need to redo shadows while turning

  const scene = new THREE.Scene();
  scene.environment = skyEnv(renderer);
  scene.environmentIntensity = 0.7;
  const HAZE = 0xdfe5ea;
  scene.fog = new THREE.Fog(HAZE, 160, 760);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 950); // past ~760 m everything is haze (fog) anyway
  // Backdrop: an opaque sky dome that follows the camera, so nothing of today's photo shows through the gaps in the
  // new neighborhood (sky above a rooftop, the street beyond the redesigned area, a road climbing a hill).
  const dome = (() => {
    const DR = 900, g = new THREE.SphereGeometry(DR, 48, 24), p = g.attributes.position, col = new Float32Array(p.count * 3);
    const hz = new THREE.Color(HAZE), zen = new THREE.Color(0x86a9cf), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { const t = Math.max(0, p.getY(i) / DR); c.copy(hz).lerp(zen, Math.pow(t, 0.55)); col.set([c.r, c.g, c.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    m.renderOrder = -5; m.frustumCulled = false; return m;
  })();
  scene.add(dome);
  camera.rotation.order = 'YXZ';

  scene.add(new THREE.HemisphereLight(0xdfe9f5, 0x8a7f6c, 1.1));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.43).normalize(); // from the south-southwest, ~50° up
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, near: 10, far: 600 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  let world = null, key = '', local = null, visible = true, lastArgs = null, walking = false;
  // ----- picture quality -----
  const AO_INTENSITY = 6;
  let post = null, lastRenderAt = 0, aoAmt = 0;
  const quality = autoQuality();
  // Photo textures and the sky HDRI load in the background; when they arrive, rebuild with them.
  const photosReady = loadPhotos(TINTED).then((n) => {
    if (skyHDR) { skyHDR.mapping = THREE.EquirectangularReflectionMapping; const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(skyHDR).texture; pm.dispose(); scene.environmentIntensity = 0.55; }
    if (n && lastArgs) { key = ''; api.setProposal(...lastArgs); if (api.onchange) api.onchange(); }
    return n;
  });
  // Free low-poly cars, buses and people (models/), when present: rebuild with them once they arrive.
  const modelsReady = loadModels().then((n) => {
    if (n && lastArgs) { key = ''; api.setProposal(...lastArgs); if (api.onchange) api.onchange(); }
    return n;
  });
  const shared = {};
  function models() {
    if (!shared.trees) {
      shared.trees = treeModels(); shared.people = peopleModels(); shared.cyclists = cyclistModels();
      shared.furn = furnitureModels(); shared.play = playgroundModel(); shared.cars = carModels();
      // car materials: clear-coated paint tinted per car, glossy glass and lamps, rubber/plastic trim, alloy
      shared.carPaint = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 });
      shared.carPaint.userData.tint = true;
      shared.carGloss = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.05, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6, side: THREE.DoubleSide });
      shared.carTrim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide });
      shared.carMetal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 1, side: THREE.DoubleSide });
      shared.carShadow = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: blobTexture(), transparent: true, opacity: 0.6, depthWrite: false });
      Object.assign(shared.carShadow.userData, { order: 9, noShadow: true });
      shared.vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
      shared.leaf = new THREE.MeshStandardMaterial({ map: leafTexture(), vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
    }
    return shared;
  }

  // ---------- build ----------
  function build(result, opts) {
    const P = result.proposal, city = P.city, origin = P.origin || result.view;
    const geo = WN().geo, HALF_ROW = (WN().blocks && WN().blocks.HALF_ROW) || {};
    local = geo.makeLocal(origin.lat, origin.lon);
    const toXY = (ll) => ll.map((p) => local.toXY(p.lat, p.lon));
    const C = local.toXY(result.center.lat, result.center.lon), R = result.tier.radius, DEN = result.tier.density || 3;
    // ground height (m, relative to the proposal origin) from the terrain grid, 0 when there is none
    let H = () => 0;
    const T = opts.terrain;
    if (T && T.h && T.nx) {
      const raw = (x, y) => {
        const ll = local.toLatLon(x, y), w = geo.worldPx(ll.lat, ll.lon, T.z);
        const gx = Math.max(0, Math.min(T.nx - 1.001, (w.x - T.x0) / T.step)), gy = Math.max(0, Math.min(T.ny - 1.001, (w.y - T.y0) / T.step));
        const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, h = T.h, n = T.nx;
        return (h[j * n + i] * (1 - fx) + h[j * n + i + 1] * fx) * (1 - fy) + (h[(j + 1) * n + i] * (1 - fx) + h[(j + 1) * n + i + 1] * fx) * fy;
      };
      const h0 = raw(0, 0);
      H = (x, y) => raw(x, y) - h0;
    }
    const seed = opts.seed || 1, styleKey = opts.style || 'mixed';
    const { STYLES, ORDER } = WN().styles;
    const styleNames = ORDER.filter((k) => k !== 'mixed');
    const M = models();

    const root = new THREE.Group();
    const mats = new Map();               // key -> { mat, geos: [] }
    const add = (k, makeMat, g) => { if (!mats.has(k)) { const m = makeMat(); m.userData.own = true; mats.set(k, { mat: m, geos: [] }); } mats.get(k).geos.push(g); };
    const colored = [];                    // vertex-colored details (cornices, balconies, awnings...)
    const col = (g, c) => colored.push(paint(g, c));
    const cullables = [];
    const inst = new Map();                // model key -> [{x,y,rot,s}]
    let lastO = null;
    const ang2 = (t) => Math.atan2(t.y, t.x), transit = { stations: 0 };
    const put = (k, x, y, rot = 0, s = 1) => { if (!inst.has(k)) inst.set(k, []); inst.get(k).push(lastO = { x, y, rot, s }); };
    const lastPut = () => lastO;
    const pickW = (w, u) => { const tot = w.reduce((a, b) => a + b, 0); let acc = 0; for (let i = 0; i < w.length; i++) { acc += w[i] / tot; if (u < acc) return i; } return w.length - 1; };

    // Fade the repainted ground out at the edge of the core so it meets the photo softly.
    const fadeTex = (() => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 1; const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 256, 0); gr.addColorStop(0, '#fff'); gr.addColorStop(0.82, '#fff'); gr.addColorStop(1, '#000');
      g.fillStyle = gr; g.fillRect(0, 0, 256, 1); const t = new THREE.CanvasTexture(c); t.channel = 1; t.userData.own = true; return t;
    })();
    const FADE_R = R + 45;
    let fadeR = FADE_R;
    const fadeUV = (g) => {
      const p = g.attributes.position, uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) { uv[i * 2] = Math.min(1, Math.hypot(p.getX(i) - C.x, -p.getZ(i) - C.y) / fadeR); uv[i * 2 + 1] = 0.5; }
      g.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
      return g;
    };
    const groundMat = (kind, order, extra = {}) => () => {
      const t = pbr(kind, 3);
      const m = new THREE.MeshStandardMaterial(Object.assign({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, roughness: 1, alphaMap: fadeTex, transparent: true, depthWrite: false }, extra));
      if (!t.photo && kind === 'mulch') m.color.set(0x7a5a40);
      if (!t.photo && kind === 'path_gravel') m.color.set(0xd8c8a8);
      m.userData.order = order; return m;
    };
    const ground = (kind, order, g) => add('g:' + kind, groundMat(kind, order), fadeUV(g));
    const paintMat = (order) => () => { const m = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.7, alphaMap: fadeTex, transparent: true, depthWrite: false }); m.userData.order = order; return m; };
    const yellowMat = () => { const m = new THREE.MeshStandardMaterial({ color: 0xe0b43a, roughness: 0.7, alphaMap: fadeTex, transparent: true, depthWrite: false }); m.userData.order = 7; return m; };

    // ----- ground: lawn base, sidewalks, roads, bike lanes, markings -----
    { const nG = Math.min(200, Math.ceil((2 * FADE_R) / 8)); // a grid rather than a fan, so it can follow the terrain
      ground('grass', 1, new THREE.PlaneGeometry(2 * FADE_R, 2 * FADE_R, nG, nG).rotateX(-Math.PI / 2).translate(C.x, 0, -C.y).toNonIndexed()); }
    { const g = mats.get('g:grass').geos[0]; worldUV(g, 1); fadeUV(g); }
    // Opaque ground out to the horizon under everything, fading into the haze (see the sky dome).
    {
      const g = new THREE.PlaneGeometry(2800, 2800, 160, 160).rotateX(-Math.PI / 2).translate(C.x, -0.3, -C.y); worldUV(g, 1); // a grid, so it can follow the terrain
      // No depth writes: its 17 m grid can't follow a hill as closely as the street layers, and where it bulged
      // above them it hid sidewalks and parking lanes in ragged patches. Everything else draws over it.
      const t = pbr('grass', 3), m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughness: 1, color: 0xb9c4a2, depthWrite: false });
      const mesh = new THREE.Mesh(g, m); mesh.renderOrder = -6; mesh.receiveShadow = true; root.add(mesh);
    }

    const streets = P.streets.map((s) => Object.assign({}, s, { line: toXY(s.latlon) }));
    const divided = pairCarriageways(streets);
    const rowOf = (s) => (HALF_ROW[s.highway] || 8) + (s.gap || 0);
    const pedLines = streets.filter((s) => s.kind === 'pedestrian').map((s) => s.line);
    const nearPed = (p) => pedLines.some((l) => l.some((q, i) => i && segDist2(p, l[i - 1], q) < 9));
    // intersections: OSM nodes shared by several streets
    const nodeCount = new Map();
    for (const s of streets) if (s.kind !== 'pedestrian') s.latlon.forEach((q, i) => { const k = q.lat.toFixed(7) + ',' + q.lon.toFixed(7); nodeCount.set(k, (nodeCount.get(k) || 0) + (i === 0 || i === s.latlon.length - 1 ? 1 : 2)); });
    const inters = [];
    for (const [k, n] of nodeCount) if (n >= 3) { const [la, lo] = k.split(',').map(Number); inters.push(local.toXY(la, lo)); }
    // a divided road's line was moved to the middle of the boulevard: its crossings move with it
    for (const s of streets) if (s.gap) s.latlon.forEach((q, i) => { if ((nodeCount.get(q.lat.toFixed(7) + ',' + q.lon.toFixed(7)) || 0) >= 3) inters.push(s.line[i]); });
    const nearInter = (p, d) => inters.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < d * d);
    // Junctions: crossing points within 24 m of each other are one junction (OSM maps a crossing of two
    // boulevards, or a crossing with turn lanes, as several nodes). Inside a junction no lane paint, bike-lane
    // paint, median or crosswalk is drawn; crosswalks and stop bars go once on each approach, just outside it.
    const junctions = [];
    { const left = inters.slice();
      while (left.length) {
        const grp = [left.pop()];
        for (let k = 0; k < grp.length; k++) for (let i = left.length - 1; i >= 0; i--) if (Math.hypot(left[i].x - grp[k].x, left[i].y - grp[k].y) < 24) grp.push(left.splice(i, 1)[0]);
        const c = { x: grp.reduce((a, q) => a + q.x, 0) / grp.length, y: grp.reduce((a, q) => a + q.y, 0) / grp.length };
        const spread = Math.max(...grp.map((q) => Math.hypot(q.x - c.x, q.y - c.y)));
        junctions.push({ x: c.x, y: c.y, r: grp.length > 1 ? spread + 5 : 0 }); // r for one node: set per street below
      } }
    const inJunction = (p, pad = 0) => junctions.some((j) => (j.x - p.x) ** 2 + (j.y - p.y) ** 2 < (j.r + pad) ** 2);
    // splits a line into the pieces outside every junction (resampled every 1.5 m so the cut is clean)
    const outsideJunctions = (line) => {
      const out = []; let cur = [];
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.5));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) {
          const q = { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n };
          if (inJunction(q)) { if (cur.length > 1) out.push(cur); cur = []; } else cur.push(q);
        }
      }
      if (cur.length > 1) out.push(cur);
      return out;
    };
    const inCore = (p, pad = 0) => (p.x - C.x) ** 2 + (p.y - C.y) ** 2 < (R + pad) ** 2;

    const blds = (city ? city.buildings : []);
    const existing = (P.existing || []).map((e) => Object.assign({}, e, { pts: ccw(toXY(e.latlon)) }));
    const insideBuilding = polyGrid([...blds.map((b) => b.pts), ...existing.map((e) => e.pts)]);

    const decal = new THREE.MeshStandardMaterial({ map: bikeDecal(), transparent: true, depthWrite: false, roughness: 0.7 }); decal.userData.order = 8; decal.userData.own = true; decal.map.userData.own = true;
    const decals = [];

    const secMemo = new Map();
    const secOf = (s) => {
      if (secMemo.has(s)) return secMemo.get(s);
      const r = rnd(s.name || s.id || (s.line[0].x | 0) + ',' + (s.line[0].y | 0), s.highway, 'design', seed);
      let sec;
      if (!s.gap) sec = section(s.kind, s.highway, HALF_ROW[s.highway] || 8, r);
      else { // one half of a divided road: grass median out to m, then the travel lanes (all one way), parking, bike lane
        // The outer curb stays where today's curb is (so the sidewalk and the Street View camera, which drives in
        // today's lanes, stay on the same ground); fewer lanes after the redesign widen the grass median instead.
        // today's lanes (capped: pieces next to a crossing count their turn lanes, which made the curb jump)
        const lanes = Math.min(4, s.lanes || (/^(primary|trunk|motorway|secondary)/.test(s.highway) ? 2 : 1));
        const curb = s.gap + lanes * 1.7 + 0.3;
        // a busy boulevard keeps 2 lanes each way (1 when it has 2 or fewer today), plus parking and a protected bike lane
        sec = Object.assign({}, s.kind === 'keep_road' ? section('keep_road', s.highway, rowOf(s) - 0.9, r) : section('boulevard_half', s.highway, rowOf(s) - 0.9, lanes >= 3 ? 2 : 1));
        const W = sec.cart - sec.t0, m = Math.min(Math.max(0.9, curb - W), rowOf(s) - 2.5 - W);
        const dm = m - sec.t0;
        for (const k of ['t0', 'travel', 'pk0', 'pk1', 'bike0', 'cart']) if (typeof sec[k] === 'number') sec[k] += dm;
        Object.assign(sec, { center: 'median', turn: false, median: m });
      }
      secMemo.set(s, sec); return sec;
    };
    for (const j of junctions) { // a junction reaches past the curbs of the streets that meet in it
      let cart = 0;
      for (const st of streets) if (st.kind !== 'pedestrian' && st.line.some((q, i) => i && segDist2(j, st.line[i - 1], q) < (j.r + 1) ** 2)) cart = Math.max(cart, secOf(st).cart);
      j.r = Math.max(j.r, cart + 1.5, 6);
    }
    const drawStreets = (list, zone) => { for (const s of list) {
      const hr = rowOf(s), sec = secOf(s);
      // a divided road's carriageway draws only its own half; the other half is its partner's
      const SIDES = s.half ? [s.half] : [1, -1], sideOr = (v) => s.half || v;
      const band = (ln, a, b) => (!s.half ? ribbon(ln, -b, b, 0, 1) : s.half > 0 ? ribbon(ln, a, b, 0, 1) : ribbon(ln, -b, -a, 0, 1));
      // split the line where it runs inside the car-free stretch (drawn with the pedestrian street instead)
      const runs = [];
      if (s.kind === 'pedestrian') runs.push(s.line);
      else {
        let cur = [s.line[0]];
        for (let i = 1; i < s.line.length; i++) {
          const a = s.line[i - 1], b = s.line[i];
          if (nearPed({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) { if (cur.length > 1) runs.push(cur); cur = [b]; } else cur.push(b);
        }
        if (cur.length > 1) runs.push(cur);
      }
      for (const line of runs) {
        if (s.kind === 'pedestrian') { ground('brickpave', 3, ribbon(line, -hr, hr, 0, 1)); continue; }
        const curbMat = () => { const m = new THREE.MeshStandardMaterial({ color: 0xbdb7ab, roughness: 0.8, alphaMap: fadeTex, transparent: true, depthWrite: false }); m.userData.order = 5; return m; };
        if (s.half) { // the median: grass inside a curb (cross streets drawn over it make the breaks)
          for (const ml of outsideJunctions(line)) {
            const g = band(ml, 0, sec.t0 - 0.25); worldUV(g, 1); add('g:medgrass', groundMat('grass', 1.5), fadeUV(g));
            add('curb', curbMat, fadeUV(band(ml, sec.t0 - 0.25, sec.t0)));
          }
        }
        ground('concrete', 2, band(line, sec.median || 0, hr));                     // sidewalks + planting strip
        ground('asphalt', 4, band(line, sec.median || 0, sec.cart));               // narrowed carriageway
        // curb
        const mruns = outsideJunctions(line); // lane paint, curbs and the median stop at junctions
        for (const ml of mruns) for (const side of SIDES) add('curb', curbMat, fadeUV(side > 0 ? ribbon(ml, sec.cart, sec.cart + 0.25, 0, 1) : ribbon(ml, -sec.cart - 0.25, -sec.cart, 0, 1)));
        const line2 = (o, w, dash, gap, mat = 'paint', mk = paintMat(6)) => { // a painted line at lateral offset o
          if (!dash) { for (const ml of mruns) add(mat, mk, fadeUV(ribbon(ml, o - w / 2, o + w / 2, 0, 1))); return; }
          along(line, dash + gap, 0, (p, t) => {
            if (nearInter(p, 11) || inJunction({ x: p.x + t.y * o, y: p.y - t.x * o }, 0.5)) return;
            const g = new THREE.PlaneGeometry(w, dash).rotateX(-Math.PI / 2).rotateY(Math.atan2(t.y, t.x) - Math.PI / 2).translate(p.x + t.y * o, 0, -(p.y - t.x * o));
            add(mat, mk, fadeUV(g.toNonIndexed()));
          });
        };
        const ang = (t) => Math.atan2(t.y, t.x);
        if (sec.bike) {
          for (const ml of mruns) for (const side of SIDES) ground('greenlane', 5, side > 0 ? ribbon(ml, sec.bike0, sec.cart - 0.05, 0, 1) : ribbon(ml, -sec.cart + 0.05, -sec.bike0, 0, 1));
          for (const side of SIDES) { line2(side * (sec.bike0 - 0.08), 0.15); if (sec.buffer > 0.3) line2(side * (sec.pk1 + 0.08), 0.12); }
          if (sec.buffer > 0.4) along(line, 3, 1, (p, t, n) => { // diagonal hatching in the buffer
            if (inJunction(p, 2) || nearInter(p, 12)) return;
            for (const side of SIDES) {
              const c0 = sec.pk1 + sec.buffer / 2, cx = p.x + n.x * c0 * side, cy = p.y + n.y * c0 * side;
              const g = new THREE.PlaneGeometry(0.15, sec.buffer * 1.3).rotateX(-Math.PI / 2).rotateY(ang(t) + 0.6).translate(cx, 0, -cy);
              add('paint', null, fadeUV(g.toNonIndexed()));
            }
          });
          along(line, 28, 8, (p, t, n) => {
            if (inJunction(p, 2) || nearInter(p, 10) || !zone(p, 30)) return;
            for (const side of SIDES) {
              const off = (sec.cart - sec.bikeW / 2) * side, x = p.x + n.x * off, y = p.y + n.y * off;
              decals.push({ x, y, rot: Math.atan2(-t.x * side, t.y * side) });
            }
          });
          if (sec.park) along(line, 9, 4, (p, t, n) => { // flexible delineator posts between parking and the bike lane
            if (inJunction(p, 2) || nearInter(p, 12) || !zone(p, 10)) return;
            for (const side of SIDES) { const o = (sec.pk1 + sec.buffer / 2) * side; put('post', p.x + n.x * o, p.y + n.y * o, 0); }
          });
        }
        if (sec.sharrow) along(line, 30, 12, (p, t, n) => {
          if (inJunction(p, 2) || nearInter(p, 10) || !zone(p, 20)) return;
          const o = sec.t0 + sec.lane * 0.55;
          for (const side of SIDES) decals.push({ x: p.x + n.x * o * side, y: p.y + n.y * o * side, rot: Math.atan2(-t.x * side, t.y * side) });
        });
        // lane lines: centre line (double yellow, dashed yellow or a two-way turn lane), white lane dividers
        if (sec.center === 'double') for (const o of [-0.12, 0.12]) line2(o, 0.11, 0, 0, 'yellow', yellowMat);
        if (sec.center === 'dash') line2(0, 0.11, 3, 6, 'yellow', yellowMat);
        if (sec.center === 'median') for (const side of SIDES) line2(side * (sec.t0 + 0.2), 0.11, 2.9, 0.1, 'yellow', yellowMat); // solid, but stops at crossings
        if (s.half && s.id < s.mate && sec.t0 >= 1.3) along(line, 11, 5 + rnd(s.name, 'mt') * 5, (p, t, n) => { // trees down the median
          if (!zone(p, 10) || nearInter(p, 16)) return;
          put('tree' + Math.floor(rnd(p.x | 0, p.y | 0, 'mv') * 5), p.x, p.y, rnd(p.x, p.y) * 6.28, Math.min(1, 0.6 + sec.t0 * 0.12));
        });
        if (sec.center === 'turn') for (const side of SIDES) { line2(side * sec.t0, 0.11, 0, 0, 'yellow', yellowMat); line2(side * (sec.t0 - 0.25), 0.11, 3, 6, 'yellow', yellowMat); }
        if (sec.lanes > 1) for (const side of SIDES) for (let k = 1; k < sec.lanes; k++) line2(side * (sec.t0 + sec.lane * k), 0.11, 3, 9);
        // on-street parking: edge line, stall ticks, parked cars, pay stations
        for (const side of sec.parkSides.filter((q) => SIDES.includes(q))) {
          line2(side * (sec.pk0 + 0.06), 0.1);
          along(line, 6.4, 3, (p, t, n, d) => {
            if (inJunction(p, 2) || nearInter(p, 13) || !zone(p, 5)) return;
            const o0 = sec.pk0 * side, o1 = sec.pk1 * side;
            const g = new THREE.PlaneGeometry(0.1, Math.abs(o1 - o0) * 0.45).rotateX(-Math.PI / 2).rotateY(ang(t)).translate(p.x + n.x * (o0 + (o1 - o0) * 0.22), 0, -(p.y + n.y * (o0 + (o1 - o0) * 0.22)));
            add('paint', paintMat(6), fadeUV(g.toNonIndexed()));
            if (rnd(d, side, s.name, 'car', seed) < 0.68) {
              const c = (sec.pk0 + sec.pk1) / 2 * side, j = 3.2 + (rnd(d, 'cj') - 0.5) * 0.8;
              put('car' + pickW(CAR_MIX, rnd(d, side, 'cv', seed)), p.x + n.x * c + t.x * j, p.y + n.y * c + t.y * j, ang(t) + (side > 0 ? 0 : Math.PI));
              lastPut().c = CAR_COLORS[pickW(CAR_COLORS.map((q) => q[1]), rnd(d, side, 'cc', seed))][0];
            }
          });
          along(line, 48, 20 + rnd(s.name, 'ps') * 20, (p, t, n) => {
            if (inJunction(p, 2) || nearInter(p, 12) || !zone(p, 10)) return;
            const o = (sec.cart + 0.55) * side, x = p.x + n.x * o, y = p.y + n.y * o;
            if (!insideBuilding({ x, y })) put('payStation', x, y, ang(t) + (side > 0 ? -Math.PI / 2 : Math.PI / 2));
          });
        }
        // curbside furniture: hydrants, trash and recycling, bus shelters on the bigger streets
        along(line, 85, 30 + rnd(s.name, 'hy') * 30, (p, t, n, d) => {
          if (inJunction(p, 2) || nearInter(p, 8) || !zone(p, 10)) return;
          const side = sideOr(rnd(d, 'hs') < 0.5 ? 1 : -1), o = (sec.cart + 0.5) * side, x = p.x + n.x * o, y = p.y + n.y * o;
          if (!insideBuilding({ x, y })) put('hydrant', x, y, ang(t));
        });
        along(line, s.kind === 'slow_street' ? 90 : 42, 15 + rnd(s.name, 'tc') * 12, (p, t, n, d) => {
          if (!zone(p, 10)) return;
          const side = sideOr(Math.round(d / 42) % 2 ? 1 : -1), o = (sec.cart + 0.7) * side, x = p.x + n.x * o, y = p.y + n.y * o;
          if (!insideBuilding({ x, y }, 1)) put('trashcan', x, y, ang(t) + (side > 0 ? Math.PI : 0));
        });
        if (s.kind === 'complete_street' && hr - sec.cart > (DEN >= 6 ? 2.6 : 3.2)) along(line, DEN >= 6 ? 200 : 260, 60 + rnd(s.name, 'bus') * 80, (p, t, n, d) => {
          if (inJunction(p, 2) || nearInter(p, 15) || !zone(p, 10)) return;
          const side = sideOr(rnd(d, 'bs') < 0.5 ? 1 : -1), o = (sec.cart + Math.min(1.8, hr - sec.cart - 0.9)) * side, x = p.x + n.x * o, y = p.y + n.y * o;
          if (insideBuilding({ x, y }, 2)) return;
          put('shelter', x, y, ang(t) + (side > 0 ? Math.PI : 0));
          // city densities: a bus pulled in at about half the stops, and more people waiting
          if (DEN >= 6 && rnd(d, 'busAt', seed) < 0.55) {
            const bx = x - n.x * 3.1 * side - t.x * 1.5, by = y - n.y * 3.1 * side - t.y * 1.5;
            for (const [k, list] of inst) if (k.startsWith('car')) { // the stop is kept clear of parked cars
              const keep = list.filter((o) => Math.abs((o.x - bx) * t.x + (o.y - by) * t.y) > 10 || Math.abs((o.x - bx) * n.x + (o.y - by) * n.y) > 2.6);
              if (keep.length !== list.length) inst.set(k, keep);
            }
            put('bus', bx, by, ang(t) + (side > 0 ? 0 : Math.PI));
          }
          for (let k = 0; k < (DEN >= 6 ? 5 : 3); k++) if (rnd(d, k, 'wait') < 0.6) put('person' + Math.floor(rnd(d, k, 'wv') * 6) * 4, x + t.x * (k - 1) * 1.3 - n.x * 0.6 * side, y + t.y * (k - 1) * 1.3 - n.y * 0.6 * side, ang(t) + Math.PI / 2 * side);
        });
        // trees, lamps, bike racks and people on the sidewalks
        const strip = Math.min(hr - 1.2, sec.cart + 1.5);
        along(line, 9, 4 + rnd(s.name, seed) * 4, (p, t, n, d) => {
          if (!zone(p, 10) || nearInter(p, 13)) return;
          for (const side of SIDES) {
            const x = p.x + n.x * strip * side, y = p.y + n.y * strip * side;
            if (insideBuilding({ x, y }) || hr - sec.cart < 2.2) continue;
            put('tree' + Math.floor(rnd(x | 0, y | 0, 'tv') * 5), x, y, rnd(x, y) * 6.28, 0.8 + rnd(y, x) * 0.35);
            const pit = new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2).rotateY(Math.atan2(t.y, t.x)).translate(x, 0, -y); worldUV(pit, 1);
            ground('mulch', 3, pit.toNonIndexed());
          }
        });
        along(line, 26, 13, (p, t, n, d) => {
          if (!zone(p, 10) || nearInter(p, 6)) return;
          const side = sideOr(Math.round(d / 26) % 2 ? 1 : -1), off = (sec.cart + 0.6) * side;
          const x = p.x + n.x * off, y = p.y + n.y * off;
          if (!insideBuilding({ x, y })) put('lamp', x, y, Math.atan2(-n.y * side, -n.x * side));
        });
        const busy = s.kind === 'main_street' ? 16 : s.kind === 'complete_street' ? 9 : 3.5;
        along(line, 100 / busy, rnd(s.name, 'p0', seed) * 6, (p, t, n, d) => {
          if (!zone(p, -5)) return;
          const side = sideOr(rnd(d, s.name, 'ps') < 0.5 ? 1 : -1);
          const off = (sec.cart + 1.2 + rnd(d, 'po', seed) * Math.max(0.3, hr - sec.cart - 2)) * side;
          const x = p.x + n.x * off + t.x * rnd(d, 'pj') * 4, y = p.y + n.y * off + t.y * rnd(d, 'pj') * 4;
          if (insideBuilding({ x, y })) return;
          const v = Math.floor(rnd(x, y, seed, 'pv') * 24); if (v % 4 === 3) return; // no sitting on the sidewalk
          const dir = rnd(d, 'pd') < 0.5 ? 1 : -1;
          put('person' + v, x, y, Math.atan2(t.x * dir, -t.y * dir), 1);
        });
        if (sec.bike || sec.sharrow) along(line, sec.bike ? 55 : 140, 20 + rnd(s.name, 'cy') * 30, (p, t, n, d) => {
          if (!zone(p, -10) || nearInter(p, 8)) return;
          const side = sideOr(rnd(d, 'cs') < 0.5 ? 1 : -1), off = (sec.bike ? sec.cart - sec.bikeW / 2 : 1.4) * side;
          put('cyclist' + Math.floor(rnd(d, 'cv') * 6), p.x + n.x * off, p.y + n.y * off, Math.atan2(t.x * side, -t.y * side));
        });
        if (s.kind === 'main_street' || s.kind === 'complete_street') along(line, 31, 17, (p, t, n, d) => {
          if (!zone(p, -10) || nearInter(p, 12)) return;
          const side = sideOr(Math.round(d / 31) % 2 ? -1 : 1), off = (hr - 1.4) * side, x = p.x + n.x * off, y = p.y + n.y * off;
          if (!insideBuilding({ x, y })) put(rnd(d, 'bk') < 0.5 ? 'bikeRack' : 'bench', x, y, Math.atan2(t.y, t.x));
        });
      }
      // car-free street: café tables along the shop fronts, benches and planters in the middle, crowds
      if (s.kind === 'pedestrian') {
        along(s.line, 7, 3, (p, t, n, d) => {
          for (const side of [1, -1]) {
            const x = p.x + n.x * (hr - 2.8) * side, y = p.y + n.y * (hr - 2.8) * side;
            if (insideBuilding({ x, y }) || rnd(d, side, 'cafe', seed) > 0.65) continue;
            put('cafe' + Math.floor(rnd(d, side, 'cc') * 4), x, y, rnd(d, side) * 6);
            for (let k = 0; k < 3; k++) if (rnd(d, side, k, 'sit') < 0.55) { const a = rnd(d, side) * 6 + k * 2.1; put('person' + (3 + 4 * Math.floor(rnd(d, k, 'sv') * 6)), x + Math.cos(a) * 0.65, y - Math.sin(a) * 0.65, -a - Math.PI / 2 + Math.PI); }
          }
        });
        along(s.line, 18, 9, (p, t) => { put(rnd(p.x, 'pl') < 0.5 ? 'planter' : 'bench', p.x, p.y, Math.atan2(t.y, t.x)); });
        along(s.line, 11, 5, (p, t, n) => { for (const side of [1, -1]) { const x = p.x + n.x * 4 * side, y = p.y + n.y * 4 * side; if (!insideBuilding({ x, y })) put('tree' + Math.floor(rnd(x | 0, 'tp') * 5), x, y, rnd(y, 'r') * 6, 0.85); } });
        along(s.line, 2.2, 1, (p, t, n, d) => {
          const off = (rnd(d, 'pp', seed) * 2 - 1) * (hr - 3.5), x = p.x + n.x * off, y = p.y + n.y * off;
          if (rnd(d, 'pk', seed) > 0.55 || insideBuilding({ x, y })) return;
          const v = Math.floor(rnd(d, 'pv') * 24); if (v % 4 === 3) return;
          put('person' + v, x, y, rnd(d, 'pr') * 6.28);
        });
      }
    } };
    drawStreets(streets, inCore);
    // Subway: at city densities (6+) a line runs under the main streets, with a station about every 300 m (every
    // 220 m at Hong Kong density). Each station gets stairwell entrances on two corners of a main intersection.
    if (DEN >= 6) {
      const bigs = streets.filter((s) => s.kind !== 'pedestrian' && (s.kind === 'complete_street' || /^(primary|secondary|tertiary|trunk)/.test(s.highway || '')));
      const gap = DEN >= 9 ? 220 : 300, stations = [];
      const sorted = inters.filter((q) => inCore(q, -15)).sort((a, b) => ((a.x - C.x) ** 2 + (a.y - C.y) ** 2) - ((b.x - C.x) ** 2 + (b.y - C.y) ** 2));
      for (const q of sorted) {
        if (stations.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < gap)) continue;
        let best = null;
        for (const s of bigs) for (let i = 1; i < s.line.length; i++) { const d2 = segDist2(q, s.line[i - 1], s.line[i]); if (d2 < 4 && (!best || d2 < best.d2)) best = { s, a: s.line[i - 1], b: s.line[i], d2 }; }
        if (!best) continue;
        const hr = rowOf(best.s), sec = secOf(best.s), walk = hr - sec.cart;
        if (walk < 2.8) continue;
        const L = Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y) || 1, t = { x: (best.b.x - best.a.x) / L, y: (best.b.y - best.a.y) / L }, n = { x: t.y, y: -t.x };
        let placed = 0;
        for (const [dir, side] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          if (placed >= 2) break;
          if (best.s.half && side !== best.s.half) continue;
          const o = sec.cart + Math.min(walk - 1.3, Math.max(1.6, walk * 0.45)), along = 13 * dir;
          const x = q.x + t.x * along + n.x * o * side, y = q.y + t.y * along + n.y * o * side;
          // stairs run along the street, away from the corner, so they don't block the crosswalk
          const ok = [0, 3, 6].every((u) => !insideBuilding({ x: x + t.x * u * dir, y: y + t.y * u * dir }, 1));
          if (!ok) continue;
          put('subway', x, y, ang2(t) + (dir > 0 ? 0 : Math.PI)); placed++;
          // clear trees, bins and the like out of the stairwell
          for (const [k, list] of inst) if (/^(tree|trashcan|hydrant|payStation|bikeRack|bench|lamp|planter|person|cafe)/.test(k)) {
            const keep = list.filter((o) => { const dx = o.x - x, dy = o.y - y, u = (dx * t.x + dy * t.y) * dir, v = dx * n.x + dy * n.y; return !(u > -1.2 && u < 7 && Math.abs(v) < 1.9); });
            if (keep.length !== list.length) inst.set(k, keep);
          }
          for (let k = 0; k < 3; k++) if (rnd(x | 0, k, 'sw', seed) < 0.7) put('person' + (Math.floor(rnd(y | 0, k, 'swv', seed) * 12) * 2), x - t.x * dir * (1.2 + k * 0.9) + n.x * side * (k - 1) * 0.8, y - t.y * dir * (1.2 + k * 0.9) + n.y * side * (k - 1) * 0.8, ang2(t) + (dir > 0 ? Math.PI / 2 : -Math.PI / 2));
        }
        if (placed) stations.push(q);
      }
      transit.stations = stations.length;
    }
    // Approaches: the same street design continues past the core along every street, so looking down a long
    // road you don't see today's road (and its cars) in the distance. Buildings out there stay as they are.
    {
      const APPR = R + 290, d0 = R * 1.03;
      const outside = (p) => Math.hypot(p.x - C.x, p.y - C.y) > d0;
      const appr = [];
      for (const a of (P.approaches || [])) {
        const L = toXY(a.latlon); let cur = [];
        for (let i = 0; i < L.length; i++) {
          if (i && outside({ x: (L[i - 1].x + L[i].x) / 2, y: (L[i - 1].y + L[i].y) / 2 })) { if (!cur.length) cur.push(L[i - 1]); cur.push(L[i]); }
          else { if (cur.length > 1) appr.push(Object.assign({}, a, { line: cur })); cur = []; }
        }
        if (cur.length > 1) appr.push(Object.assign({}, a, { line: cur }));
      }
      pairCarriageways(appr);
      fadeR = APPR;
      drawStreets(appr, (p, pad = 0) => { const d = Math.hypot(p.x - C.x, p.y - C.y); return d > d0 && d < APPR - 50 + Math.min(0, pad); });
      fadeR = FADE_R;
    }
    const inOtherRoad = (p, own) => streets.some((st) => st !== own && st.kind !== 'pedestrian' && !(own.mate && st.id === own.mate) && st.line.some((q, i) => {
      if (!i) return false; const a = st.line[i - 1], sc = secOf(st), d2 = segDist2(p, a, q);
      if (d2 > (sc.cart - 0.5) ** 2 || d2 < (sc.median || 0) ** 2) return false;
      return !st.half || Math.sign((p.x - a.x) * (q.y - a.y) - (p.y - a.y) * (q.x - a.x)) === st.half;
    }));
    // crosswalks: one on each street where it leaves a junction, just outside it, with a stop bar behind it
    for (const j of junctions) {
      if (!inCore(j, 10)) continue;
      for (const s of streets) {
        if (s.kind === 'pedestrian') continue;
        const sec = secOf(s), L = s.line, R = j.r + 1.6;
        for (let i = 1; i < L.length; i++) {
          let a = L[i - 1], b = L[i];
          const da = Math.hypot(a.x - j.x, a.y - j.y), db = Math.hypot(b.x - j.x, b.y - j.y);
          if ((da < R) === (db < R)) continue; // the segment doesn't cross the junction's edge
          if (da > db) [a, b] = [b, a]; // a inside, b outside: t points away from the junction
          const d = Math.hypot(b.x - a.x, b.y - a.y), t = { x: (b.x - a.x) / d, y: (b.y - a.y) / d }, n = { x: t.y, y: -t.x };
          // where the segment meets the circle of radius R
          const fx = a.x - j.x, fy = a.y - j.y, B = fx * t.x + fy * t.y, u = -B + Math.sqrt(Math.max(0, B * B - (fx * fx + fy * fy - R * R)));
          const c = { x: a.x + t.x * u, y: a.y + t.y * u };
          if (u > d + 0.01 || nearPed(c) || inOtherRoad(c, s) || inJunction(c, -0.5)) continue;
          for (let o = s.half ? sec.t0 + 0.4 : -sec.cart + 0.4; o < sec.cart - 0.3; o += 1.1) {
            const g = new THREE.PlaneGeometry(0.55, 3).rotateX(-Math.PI / 2).rotateY(Math.atan2(t.y, t.x) - Math.PI / 2).translate(c.x + n.x * o * (s.half || 1), 0, -(c.y + n.y * o * (s.half || 1)));
            add('paint', paintMat(6), fadeUV(g.toNonIndexed()));
          }
          if (s.half > 0) continue; // a one-way half: traffic only leaves the junction on this side
          const b0 = s.half ? sec.t0 : 0, g = new THREE.PlaneGeometry(0.4, sec.cart - b0).rotateX(-Math.PI / 2).rotateY(Math.atan2(t.y, t.x)).translate(c.x + t.x * 2.6 - n.x * (sec.cart + b0) / 2, 0, -(c.y + t.y * 2.6 - n.y * (sec.cart + b0) / 2));
          add('paint', paintMat(6), fadeUV(g.toNonIndexed())); // stop bar for traffic arriving on this side
          if (s.kind === 'slow_street') { // all-way stop on the quiet streets: sign on the right of arriving traffic
            const x = c.x + t.x * 2.2 - n.x * (sec.cart + 0.7), y = c.y + t.y * 2.2 - n.y * (sec.cart + 0.7);
            if (!insideBuilding({ x, y })) put('stopSign', x, y, Math.atan2(t.y, t.x));
          }
        }
      }
    }

    // ----- squares and pedestrian plazas -----
    for (const pl of P.plazas || []) {
      if (pl.kind !== 'square') continue;
      const pts = ccw(toXY(pl.latlon)), c = centroid(pts);
      ground('setts', 3, flatPoly(pts, 0, 1));
      put('fountain', c.x, c.y, 0);
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      for (let x = Math.min(...xs) + 4; x < Math.max(...xs); x += 7) for (let y = Math.min(...ys) + 4; y < Math.max(...ys); y += 7) {
        const p = { x, y }; if (!inPoly(p, pts) || Math.hypot(x - c.x, y - c.y) < 7) continue;
        const r0 = rnd(x | 0, y | 0, seed, 'sq');
        if (r0 < 0.3) put('tree' + Math.floor(r0 * 16), x, y, r0 * 20, 0.95);
        else if (r0 < 0.42) put('cafe' + Math.floor(r0 * 40) % 4, x, y, r0 * 9);
        else if (r0 < 0.5) put('bench', x, y, r0 * 30);
      }
      for (let k = 0; k < Math.min(90, pl.area / 45); k++) {
        const x = c.x + (rnd(k, 'sx', seed) - 0.5) * (Math.max(...xs) - Math.min(...xs)), y = c.y + (rnd(k, 'sy', seed) - 0.5) * (Math.max(...ys) - Math.min(...ys));
        if (!inPoly({ x, y }, pts) || Math.hypot(x - c.x, y - c.y) < 3.6) continue;
        put('person' + Math.floor(rnd(k, 'sv') * 24), x, y, rnd(k, 'sr') * 6.28);
      }
    }

    // ----- gardens and parks: looping paths, benches, lamps, bins, flower beds, picnic tables, a gazebo or fountain -----
    const parkPolys = [];
    // Real parks, playgrounds, sports fields and footpaths from OpenStreetMap (they stay as they are), drawn out as far
    // as the approach streets so the 3D ground never shows a blank field where today there is a park.
    const realPaths = (P.paths || []).map((pa) => ({ kind: pa.kind, line: toXY(pa.latlon) }));
    const realParks = (P.parks || []).map((pk) => {
      const pts = toXY(pk.latlon);
      const own = realPaths.filter((pa) => pa.line.some((q, i) => i && inPoly({ x: (pa.line[i - 1].x + q.x) / 2, y: (pa.line[i - 1].y + q.y) / 2 }, pts)));
      return { pts, area: pk.area, kind: pk.kind, real: true, own, playground: pk.kind === 'playground' };
    }).filter((pk) => !(city && city.gardens || []).some((g) => inPoly(centroid(pk.pts), g.pts)));
    fadeR = R + 290;
    // Footways mapped along a street are sidewalks the street redesign already draws (straight, at the curb);
    // drawing the OSM line too gave a second, wobbly strip across the parking lane. Keep only the parts away from streets.
    const inRow = (q) => streets.some((st) => st.kind !== 'pedestrian' && st.line.some((p2, i) => i && segDist2(q, st.line[i - 1], p2) < (rowOf(st) + 1.5) ** 2));
    for (const pa of realPaths) {
      const mid = pa.line[Math.floor(pa.line.length / 2)];
      const inPark = realParks.some((pk) => inPoly(mid, pk.pts));
      const hw = pa.kind === 'cycleway' ? 1.4 : pa.kind === 'steps' ? 0.9 : inPark ? 1.1 : 0.9;
      const fine = [];
      for (let i = 1; i < pa.line.length; i++) { const a = pa.line[i - 1], b = pa.line[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) fine.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }); }
      let run = [];
      const flush = () => { if (run.length > 1) ground(inPark ? 'path_gravel' : 'concrete', 3, ribbon(run, -hw, hw, 0, 1)); run = []; };
      for (const q of fine) { if (inRow(q)) flush(); else run.push(q); }
      flush();
    }
    const greens = [...((city && city.gardens) || []), ...realParks];
    for (const gd of greens) {
      fadeR = gd.real ? R + 290 : FADE_R;
      const pts = ccw(gd.pts), c = centroid(gd.pts), xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      const rAvg = pts.reduce((m, q) => m + Math.hypot(q.x - c.x, q.y - c.y), 0) / pts.length;
      const paths = [];                       // polylines, for keeping trees and beds off the paths
      const nearPath = (q, d) => paths.some((l) => l.some((p2, i) => i && segDist2(q, l[i - 1], p2) < d * d));
      const free = (q, d = 2.5) => inPoly(q, pts) && !insideBuilding(q, 2) && !nearPath(q, d);
      const park = gd.area >= 650 && rAvg > 11 && (!gd.real || gd.kind === 'park' || gd.kind === 'garden');
      if (gd.real && gd.kind === 'pitch') { // sports field: white boundary, half-way line and centre circle, no trees
        parkPolys.push(pts);
        const k = 1 - 2 / Math.max(3, rAvg), line = pts.map((q) => ({ x: c.x + (q.x - c.x) * k, y: c.y + (q.y - c.y) * k }));
        add('paint', paintMat(6), fadeUV(ribbon([...line, line[0]], -0.06, 0.06, 0, 1)));
        if (rAvg > 15) add('paint', paintMat(6), fadeUV(new THREE.RingGeometry(Math.min(9, rAvg * 0.25) - 0.06, Math.min(9, rAvg * 0.25) + 0.06, 40).rotateX(-Math.PI / 2).translate(c.x, 0, -c.y).toNonIndexed()));
        continue;
      }
      if (gd.real && gd.own.length && park) { // a park with its own mapped paths: furnish those instead of inventing a loop
        parkPolys.push(pts);
        for (const pa of gd.own) {
          paths.push(pa.line);
          along(pa.line, 22, 8, (p, t, n, d) => {
            const side = Math.round(d / 22) % 2 ? 1 : -1, b = { x: p.x + n.x * 2.0 * side, y: p.y + n.y * 2.0 * side };
            if (!inPoly(b, pts)) return;
            put('bench', b.x, b.y, Math.atan2(-n.x * side, n.y * side));
            if (Math.round(d / 22) % 3 === 0) put('trashcan', b.x + t.x * 1.6, b.y + t.y * 1.6, Math.atan2(-n.x * side, n.y * side));
            if (rnd(d, c.x | 0, 'pw', seed) < 0.4) put('person' + Math.floor(rnd(d, 'pv') * 6) * 4, p.x, p.y, Math.atan2(t.x, -t.y) + (rnd(d, 'dir') < 0.5 ? Math.PI : 0));
          });
          along(pa.line, 30, 15, (p, t, n) => { const x = p.x - n.x * 1.6, y = p.y - n.y * 1.6; if (inPoly({ x, y }, pts)) put('lamp', x, y, Math.atan2(n.y, n.x)); });
        }
      } else if (park) {
        parkPolys.push(pts);
        const k = 1 - 4.5 / rAvg, loop = pts.map((q) => ({ x: c.x + (q.x - c.x) * k, y: c.y + (q.y - c.y) * k }));
        const ring = [...loop, loop[0]];
        paths.push(ring); ground('path_gravel', 3, ribbon(ring, -1.0, 1.0, 0, 1));
        const nSpokes = gd.area > 2500 ? 4 : 2, step = loop.length / nSpokes;
        const hub = gd.playground ? 9 : 4.5;
        for (let i = 0; i < nSpokes; i++) {
          const q = loop[Math.floor(i * step + rnd(c.x | 0, i, 'sp') * Math.min(2, step - 1)) % loop.length], L = Math.hypot(q.x - c.x, q.y - c.y);
          if (L < hub + 2) continue;
          const st = { x: c.x + (q.x - c.x) * hub / L, y: c.y + (q.y - c.y) * hub / L }, sp = [st, q];
          paths.push(sp); ground('path_gravel', 3, ribbon(sp, -0.9, 0.9, 0, 1));
        }
        const centre = gd.playground ? 'play' : gd.area > 2600 && rnd(c.x | 0, c.y | 0, 'gz', seed) < 0.5 ? 'gazebo' : rnd(c.y | 0, 'fn', seed) < 0.5 ? 'fountain' : 'flowers';
        if (centre !== 'play') {
          const disk = new THREE.CircleGeometry(centre === 'gazebo' ? 5.5 : 5, 40).rotateX(-Math.PI / 2).translate(c.x, 0, -c.y).toNonIndexed(); worldUV(disk, 1);
          ground('plaza_stone', 3, disk);
          if (centre === 'flowers') { const bed = new THREE.CircleGeometry(2.6, 32).rotateX(-Math.PI / 2).translate(c.x, 0, -c.y).toNonIndexed(); worldUV(bed, 1); ground('mulch', 4, bed); put('flowers' + Math.floor(rnd(c.x | 0, 'fl') * 3), c.x, c.y, 0); }
          else put(centre, c.x, c.y, rnd(c.x | 0, 'gr') * 6);
          paths.push([{ x: c.x - 5, y: c.y }, { x: c.x + 5, y: c.y }], [{ x: c.x, y: c.y - 5 }, { x: c.x, y: c.y + 5 }]);
        }
        // benches facing in, a bin by every other one, lamps on the outer edge, people strolling
        along(ring, 15, 5, (p, t, n, d) => {
          const f = { x: -n.x, y: -n.y }; // inward (loop runs counter-clockwise, so the right-hand normal points out)
          const b = { x: p.x + f.x * 1.7, y: p.y + f.y * 1.7 };
          if (!inPoly(b, pts)) return;
          put('bench', b.x, b.y, Math.atan2(f.x, -f.y));
          if (Math.round(d / 15) % 2) put('trashcan', b.x + t.x * 1.6, b.y + t.y * 1.6, Math.atan2(f.x, -f.y));
          if (rnd(d, c.x | 0, 'pw', seed) < 0.45) put('person' + Math.floor(rnd(d, 'pv') * 6) * 4, p.x + t.x * 5, p.y + t.y * 5, Math.atan2(t.x, -t.y) + (rnd(d, 'dir') < 0.5 ? Math.PI : 0));
        });
        along(ring, 24, 12, (p, t, n) => { const x = p.x + n.x * 1.4, y = p.y + n.y * 1.4; if (inPoly({ x, y }, pts)) put('lamp', x, y, Math.atan2(n.y, n.x) + Math.PI); });
        // flower beds and picnic tables on the lawns
        const W = Math.max(...xs) - Math.min(...xs), H = Math.max(...ys) - Math.min(...ys);
        let beds = 0, tables = 0;
        for (let k = 0; k < 40 && (beds < Math.min(5, gd.area / 700) || tables < Math.min(4, gd.area / 900)); k++) {
          const q = { x: Math.min(...xs) + rnd(k, c.x, 'bx', seed) * W, y: Math.min(...ys) + rnd(k, c.y, 'by', seed) * H };
          if (!free(q, 3.5) || Math.hypot(q.x - c.x, q.y - c.y) < 8 || (gd.playground && Math.hypot(q.x - c.x, q.y - c.y) < 12)) continue;
          if (beds <= tables) {
            const bed = new THREE.CircleGeometry(1, 24).scale(1.9, 1.1, 1).rotateZ(rnd(k, 'br') * 3).rotateX(-Math.PI / 2).translate(q.x, 0, -q.y).toNonIndexed(); worldUV(bed, 1);
            ground('mulch', 4, bed); put('flowers' + Math.floor(rnd(k, 'fv') * 3), q.x, q.y, rnd(k, 'fr') * 6); beds++;
          } else { put('picnic', q.x, q.y, rnd(k, 'pr') * 6); tables++; }
          paths.push([{ x: q.x - 1.5, y: q.y }, { x: q.x + 1.5, y: q.y }]);
        }
      }
      if (gd.playground) {
        const g = new THREE.CircleGeometry(8, 32).rotateX(-Math.PI / 2).translate(c.x, 0, -c.y).toNonIndexed(); worldUV(g, 1);
        ground('rubber', 3, g);
        put('playground', c.x, c.y, rnd(c.x | 0, 'pg') * 6);
        for (let k = 0; k < 6; k++) { const a = rnd(c.x, k) * 6.28, d = 3 + rnd(k, c.y) * 4; put('person' + Math.floor(rnd(k, c.x, 'kv') * 24), c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, a, k < 4 ? 0.62 : 1); }
        if (!park) for (let k = 0; k < 2; k++) { const a = rnd(c.x, k, 'b') * 6.28; put('bench', c.x + Math.cos(a) * 9.5, c.y + Math.sin(a) * 9.5, -a + Math.PI / 2); }
      }
      const n = gd.real ? Math.min(gd.kind === 'cemetery' ? 120 : 400, Math.floor(gd.area / (gd.kind === 'playground' ? 260 : 170)))
        : Math.min(park ? 24 : 14, Math.floor(gd.area / (park ? 100 : 140)));
      for (let k = 0; k < n * 2; k++) {
        const x = Math.min(...xs) + rnd(k, c.x, 'gx') * (Math.max(...xs) - Math.min(...xs)), y = Math.min(...ys) + rnd(k, c.y, 'gy') * (Math.max(...ys) - Math.min(...ys));
        if (!free({ x, y }, 3) || (gd.playground && Math.hypot(x - c.x, y - c.y) < 10) || (park && Math.hypot(x - c.x, y - c.y) < 7)) continue;
        put('tree' + Math.floor(rnd(k, x, 'gt') * 6), x, y, rnd(k) * 6, 0.85 + rnd(k, y) * 0.4);
        if (k >= n) break;
      }
    }

    fadeR = FADE_R;
    // ----- open lawns: scatter shade trees (and the odd bench) where a big lot or courtyard would otherwise be bare grass -----
    {
      const segs = new Map(), CELL = 25;
      for (const st of streets) { const hr = rowOf(st) + 4; for (let i = 1; i < st.line.length; i++) {
        const a = st.line[i - 1], b = st.line[i];
        for (let gx = Math.floor((Math.min(a.x, b.x) - hr) / CELL); gx <= Math.floor((Math.max(a.x, b.x) + hr) / CELL); gx++)
          for (let gy = Math.floor((Math.min(a.y, b.y) - hr) / CELL); gy <= Math.floor((Math.max(a.y, b.y) + hr) / CELL); gy++) {
            const k = gx + ',' + gy; if (!segs.has(k)) segs.set(k, []); segs.get(k).push([a, b, hr]);
          }
      } }
      const nearStreet = (q) => (segs.get(Math.floor(q.x / CELL) + ',' + Math.floor(q.y / CELL)) || []).some(([a, b, hr]) => segDist2(q, a, b) < hr * hr);
      const STEP = 12;
      for (let gx = C.x - R; gx <= C.x + R; gx += STEP) for (let gy = C.y - R; gy <= C.y + R; gy += STEP) {
        const x = gx + (rnd(gx, gy, 'lx') - 0.5) * STEP * 1.6, y = gy + (rnd(gx, gy, 'ly') - 0.5) * STEP * 1.6, q = { x, y };
        if (!inCore(q, -15) || nearStreet(q) || insideBuilding(q, 5) || parkPolys.some((pp) => inPoly(q, pp))) continue;
        const r0 = rnd(gx, gy, 'lt', seed), grove = 0.08 + 0.5 * rnd(Math.floor(x / 70), Math.floor(y / 70), 'grove', seed) ** 2; // groves and open meadows
        if (r0 < grove) put('tree' + Math.floor(rnd(gx, gy, 'lk') * 5), x, y, r0 * 40, 0.9 + rnd(gy, gx) * 0.45);
        else if (r0 > 0.97) put('bench', x, y, r0 * 70);
      }
    }

    // ----- buildings: new ones, plus every building that stays, drawn in 3D in the same style -----
    // (Earlier versions cut kept buildings out of the scene so the real photo showed through. That photo also held
    // whatever stood in front of them, trees, cars, other houses, and never lined up exactly: it read as the scene
    // being see-through. Now nothing of the photo is ever shown; hold Before to see today.)
    const nearestStreetDir = (q) => { let best = null, bd = 1e18; for (const st of streets) for (let i = 1; i < st.line.length; i++) { const d = segDist2(q, st.line[i - 1], st.line[i]); if (d < bd) { bd = d; best = [st.line[i - 1], st.line[i]]; } } return best; };
    const keptBlds = [];
    for (const e of existing) {
      const pts = e.pts; if (pts.length < 3) continue;
      const A = Math.abs(signedArea(pts)); if (A < 12) continue;
      // oriented bounding rectangle: try every edge direction, keep the smallest
      let bestR = null;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 0.5) continue;
        const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
        let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
        for (const q of pts) { const u = q.x * ux + q.y * uy, w = -q.x * uy + q.y * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
        const ar = (u1 - u0) * (w1 - w0);
        if (!bestR || ar < bestR.ar) bestR = { ar, ux, uy, u0, u1, w0, w1 };
      }
      if (!bestR) continue;
      const { ux, uy, u0, u1, w0, w1 } = bestR, P2 = (u, w) => ({ x: u * ux - w * uy, y: u * uy + w * ux });
      let quadPts = [P2(u0, w0), P2(u1, w0), P2(u1, w1), P2(u0, w1)]; // CCW
      // the edge facing the nearest street goes first (that's where the door and shop windows go)
      const c0 = centroid(quadPts), sd = nearestStreetDir(c0);
      if (sd) {
        const q = (() => { const a = sd[0], b = sd[1], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((c0.x - a.x) * dx + (c0.y - a.y) * dy) / l)) : 0; return { x: a.x + t * dx, y: a.y + t * dy }; })();
        let k = 0, kd = 1e18;
        for (let i = 0; i < 4; i++) { const m = { x: (quadPts[i].x + quadPts[(i + 1) % 4].x) / 2, y: (quadPts[i].y + quadPts[(i + 1) % 4].y) / 2 }, d = (m.x - q.x) ** 2 + (m.y - q.y) ** 2; if (d < kd) { kd = d; k = i; } }
        quadPts = [0, 1, 2, 3].map((i) => quadPts[(i + k) % 4]);
      }
      const lv = e.levels ? Math.max(1, Math.min(14, Math.round(e.levels))) : (A > 900 ? 2 : A > 160 ? 2 : 1);
      const big = A > 350 || lv >= 3;
      keptBlds.push({ id: 'k' + e.id, kind: 'housing', type: big ? 'apartment' : 'single_family', stories: lv, pts: quadPts, kept: true });
    }
    if (blds.some((b) => b.tower)) assignTowerKinds(blds, { seed, rnd, density: result.tier.density || 5 });
    const bGroup = buildBuildings([...towerGroundFloors(blds), ...keptBlds], STYLES, WN().styles.MIX, { styleKey, seed, rnd, isBuildingAt: (pt) => insideBuilding(pt) });
    root.add(bGroup);
    if (blds.some((b) => b.tower)) { const tg = buildTowers(blds, { seed, rnd, density: result.tier.density || 5 }); tg.children.forEach((m) => m.updateMatrix()); root.add(tg); }

    // ----- assemble -----
    for (const [, { mat, geos }] of mats) {
      if (!geos.length) continue;
      const mesh = new THREE.Mesh(mergeList(geos), mat);
      if (mat.userData.order != null) { mesh.renderOrder = mat.userData.order; mesh.receiveShadow = true; }
      else { mesh.castShadow = true; mesh.receiveShadow = true; }
      root.add(mesh);
    }
    if (colored.length) { const m = new THREE.Mesh(mergeList(colored), M.vc); m.castShadow = m.receiveShadow = true; root.add(m); }
    if (decals.length) {
      const g = mergeList(decals.map((d) => { const p = new THREE.PlaneGeometry(1.1, 2.2).rotateX(-Math.PI / 2).rotateY(d.rot).translate(d.x, 0, -d.y); return p.toNonIndexed(); }));
      const m = new THREE.Mesh(g, decal); m.renderOrder = 8; m.receiveShadow = true; root.add(m);
    }
    const modelGeo = (k) => {
      if (k.startsWith('tree')) { const t = M.trees[+k.slice(4) % M.trees.length]; return [[t.wood, M.vc], [t.leaves, M.leaf]]; }
      if (k.startsWith('person')) return [M.people[+k.slice(6) % M.people.length].geo, M.vc];
      if (k.startsWith('cyclist')) return [M.cyclists[+k.slice(7) % M.cyclists.length], M.vc];
      if (k.startsWith('cafe')) return [M.furn.cafe[+k.slice(4) % 4], M.vc];
      if (k.startsWith('car')) { const c = M.cars[+k.slice(3) % M.cars.length]; return [[c.paint, M.carPaint], [c.gloss, M.carGloss], [c.trim, M.carTrim], [c.metal, M.carMetal], [c.shadow, M.carShadow]]; }
      if (k.startsWith('flowers')) return [M.furn.flowers[+k.slice(7) % M.furn.flowers.length], M.vc];
      if (k === 'playground') return [M.play, M.vc];
      const gl = /^gl(car|bus|person)(\d+)$/.exec(k); if (gl) return GLB[gl[1]][+gl[2]].parts;
      return [M.furn[k], M.vc];
    };
    // Safety net: nothing that belongs on a sidewalk, lawn or plaza may stand in a carriageway (where cars drive or park).
    const inRoad = (() => {
      const CELL = 30, grid = new Map();
      for (const st of streets) { if (st.kind === 'pedestrian') continue; const sc = secOf(st), w = sc.cart + 0.4, wt = (sc.travel || sc.cart) * 0.9, m0 = sc.median ? sc.median - 0.3 : 0, hf = st.half || 0; for (let i = 1; i < st.line.length; i++) {
        const a = st.line[i - 1], b = st.line[i];
        for (let gx = Math.floor((Math.min(a.x, b.x) - w) / CELL); gx <= Math.floor((Math.max(a.x, b.x) + w) / CELL); gx++)
          for (let gy = Math.floor((Math.min(a.y, b.y) - w) / CELL); gy <= Math.floor((Math.max(a.y, b.y) + w) / CELL); gy++) {
            const k = gx + ',' + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push([a, b, w, wt, m0, hf]);
          }
      } }
      return (q, lanes) => (grid.get(Math.floor(q.x / CELL) + ',' + Math.floor(q.y / CELL)) || []).some(([a, b, w, wt, m0, hf]) => { const d2 = segDist2(q, a, b); if (!(d2 < (lanes ? wt * wt : w * w) && d2 >= m0 * m0)) return false;
        return !hf || Math.sign((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) === hf; }); // a divided road's half covers only its own side
    })();
    const roadDrops = {};
    for (const [k, list] of inst) if (/^(tree|bench|planter|cafe|flowers|fountain|picnic|gazebo|playground|lamp|bikeRack|hydrant|trashcan|payStation|shelter|subway|car)/.test(k)) {
      const lanes = k.startsWith('car'); // a parked car belongs in its parking lane, but never in the travel lanes of a crossing street
      const keep = list.filter((o) => !inRoad(o, lanes));
      if (keep.length !== list.length) { roadDrops[k.replace(/\d+$/, '')] = (roadDrops[k.replace(/\d+$/, '')] || 0) + list.length - keep.length; inst.set(k, keep); }
    }
    // Swap in the downloaded models where there are any: each car, bus or standing/walking person picks one by
    // its position (stable between rebuilds). Seated people keep the procedural figures (posed for chairs).
    const hashXY = (o) => { const h = Math.sin(o.x * 12.9898 + o.y * 78.233) * 43758.5453; return h - Math.floor(h); };
    const regroup = (k, models, pref) => {
      const list = inst.get(k); if (!list || !models.length) return;
      // every model can fill every spot (one model per type would make every SUV spot the same SUV); the spot's own
      // type counts double, and the manifest "weight" says how often a model is picked
      const SPECIAL = /taxi|police|cab/i, all = models.map((m, i) => [m, i]), own = all.filter(([m]) => m.type === pref);
      const pool = pref && SPECIAL.test(pref) && own.length ? own : all.filter(([m]) => !SPECIAL.test(m.type || '')), wt = (m) => (m.weight || 1) * (pref && m.type === pref ? 2 : 1);
      if (!pool.length) pool.push(...all);
      const tot = pool.reduce((t, [m]) => t + wt(m), 0);
      const pick = (u) => { let a = u * tot; for (const [m, i] of pool) { a -= wt(m); if (a < 0) return i; } return pool[pool.length - 1][1]; };
      for (const o of list) { const j = pick(hashXY(o)), nk = 'gl' + k.replace(/\d+$/, '') + j; if (!inst.has(nk)) inst.set(nk, []); inst.get(nk).push(o); }
      inst.delete(k);
    };
    for (const k of [...inst.keys()]) {
      if (/^car\d+$/.test(k)) regroup(k, GLB.car, (M.cars[+k.slice(3) % M.cars.length] || {}).name);
      else if (k === 'bus') regroup(k, GLB.bus);
      else if (/^person\d+$/.test(k) && M.people[+k.slice(6) % M.people.length].pose !== 'sit') regroup(k, GLB.person.filter((m) => m.pose !== 'sit'));
    }
    const dummy = new THREE.Object3D();
    for (const [k, list] of inst) {
      let parts = modelGeo(k); if (!parts || !parts[0]) continue;
      if (!Array.isArray(parts[0])) parts = [parts];
      for (const [g, mat] of parts) {
        const im = new THREE.InstancedMesh(g, mat, list.length);
        list.forEach((o, i) => { if (o.z == null) o.z = H(o.x, o.y); dummy.position.set(o.x, o.z, -o.y); dummy.rotation.set(0, o.rot, 0); dummy.scale.setScalar(o.s); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
        if (mat.userData.tint) { const cc = new THREE.Color(); list.forEach((o, i) => im.setColorAt(i, cc.set(o.c || '#888888'))); }
        im.userData.near = im.userData.near || list; im.userData.kind = k; // placed on the ground here
        im.castShadow = !mat.userData.noShadow; im.receiveShadow = !mat.userData.noShadow;
        if (mat.userData.order != null) im.renderOrder = mat.userData.order;
        // people, cyclists and small furniture right on top of the camera look giant: hide them when too close
        if (/^(person|cyclist|bench|bikeRack|cafe|lamp|planter)/.test(k)) { im.userData.near = list; cullables.push(im); }
        if (k.startsWith('person')) im.userData.lod = M.people[+k.slice(6) % M.people.length].lo; // simple figure far away
        if (/^gl(car|bus)/.test(k)) { im.userData.near = list; im.userData.nearR = 4.5; cullables.push(im); }
        if (k.startsWith('glperson')) { im.userData.near = list; cullables.push(im); }
        if (k.startsWith('gl') && g.userData.lo) im.userData.lod = g.userData.lo; // far away: the same model, ~1/10 the triangles
        if (k.startsWith('car')) { im.userData.near = list; im.userData.nearR = 4.5; cullables.push(im); // a car right beside the camera
          im.userData.lod = mat === M.carPaint ? boxOf(g) : 'hide'; } // far away a car is a painted box (2,900 triangles -> 12)
        im.computeBoundingSphere();
        root.add(im);
      }
    }
    root.userData.cullables = cullables;
    root.userData.stats = { roadDrops, divided, towers: blds.filter((b) => b.tower).length, stations: transit.stations, buses: (inst.get('bus') || []).length, shelters: (inst.get('shelter') || []).length, subwayEntrances: (inst.get('subway') || []).length, buildings: blds.length, kept: keptBlds.length, glb: ['car', 'bus', 'person'].reduce((o, t) => { o[t] = [...inst].filter(([k]) => k.startsWith('gl' + t)).reduce((n, [, l]) => n + l.length, 0); return o; }, {}), meshes: root.children.length, instances: [...inst.values()].reduce((s, l) => s + l.length, 0) };
    // lay everything on the ground: merged meshes vertex by vertex, instances by their base point
    const done = new Set(), I4 = new THREE.Matrix4(), mm = new THREE.Matrix4();
    let nm = 0, ni = 0, skipped = 0;
    root.updateMatrixWorld(true);
    if (opts.terrain) root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.matrixWorld.equals(I4)) { skipped++; return; } // only geometry already in world coordinates
      if (o.isInstancedMesh) { // windows and the like placed by building.js: move each copy up to the ground
        if (o.userData.near) return; // street life: already placed on the ground above
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, mm); const e = mm.elements;
          e[13] += H(e[12], -e[14]); o.setMatrixAt(i, mm);
        }
        o.instanceMatrix.needsUpdate = true; o.computeBoundingSphere(); ni++;
        return;
      }
      if (done.has(o.geometry)) return;
      done.add(o.geometry);
      const pos = o.geometry.attributes.position; if (!pos) return;
      for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + H(pos.getX(i), -pos.getZ(i)));
      pos.needsUpdate = true; o.geometry.computeBoundingSphere(); o.geometry.computeBoundingBox(); nm++;
    });
    root.userData.stats.terrain = opts.terrain ? { meshes: nm, instanced: ni, skipped } : null;
    root.userData.H = H;
    { // triangle budget by kind, for profiling (stats.heavy)
      const tally = new Map();
      root.traverse((o) => { if (!o.isMesh || !o.geometry) return; const g = o.geometry, t = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
        const k = (o.isInstancedMesh ? 'I:' : '') + (o.userData.kind || (o.material && o.material.name) || o.material.type) + (o.isInstancedMesh ? '/' + Math.round(t / Math.max(1, o.count)) + 'tri' : ''); tally.set(k, (tally.get(k) || 0) + t); });
      root.userData.stats.heavy = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => k + ' ' + Math.round(v / 1000) + 'k');
    }
    root.userData.stats.chunks = chunkWorld(root);
    root.userData.lods = []; root.traverse((o) => { if (o.isMesh && o.userData.lod) { o.userData.hi = o.geometry; root.userData.lods.push(o); } });
    return root;
  }

  // Everything was merged into one mesh per material spanning the whole town, so the GPU drew all of it in every
  // frame, even what was behind the camera. Split big meshes (and big instanced sets) into 120 m tiles: three.js
  // then skips the tiles outside the view, which while turning is most of them.
  function chunkWorld(root) {
    const TILE = 160, key = (x, z) => Math.floor(x / TILE) + ',' + Math.floor(z / TILE), I4 = new THREE.Matrix4();
    const swaps = [];
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.matrixWorld.equals(I4)) return;
      if (o.isInstancedMesh) {
        if (o.count < (o.userData.lod ? 6 : 64)) return; // far versions switch per tile, so models with any far version are split too
        const groups = new Map(), m = new THREE.Matrix4();
        for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); const k = key(m.elements[12], m.elements[14]); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
        if (groups.size < 2) return;
        const parts = [];
        for (const idx of groups.values()) {
          const im = new THREE.InstancedMesh(o.geometry, o.material, idx.length);
          idx.forEach((i, j) => { o.getMatrixAt(i, m); im.setMatrixAt(j, m); if (o.instanceColor) { const c = new THREE.Color(); o.getColorAt(i, c); im.setColorAt(j, c); } });
          Object.assign(im, { castShadow: o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder }); im.userData = Object.assign({}, o.userData);
          if (o.userData.near) { im.userData.near = idx.map((i) => o.userData.near[i]); delete im.userData.hid; } // street life: keep the list in step
          im.computeBoundingSphere(); parts.push(im);
        }
        swaps.push([o, parts]);
        return;
      }
      const g = o.geometry, pos = g.attributes.position;
      if (g.index || !pos || pos.count < 6000 || g.groups.length > 1) return;
      const tris = new Map();
      for (let t = 0; t < pos.count; t += 3) {
        const k = key((pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3, (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3);
        if (!tris.has(k)) tris.set(k, []); tris.get(k).push(t);
      }
      if (tris.size < 2) return;
      const parts = [];
      for (const list of tris.values()) {
        const ng = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(g.attributes)) {
          const n = a.itemSize, arr = new a.array.constructor(list.length * 3 * n);
          let w = 0; for (const t of list) for (let v = t; v < t + 3; v++) for (let c = 0; c < n; c++) arr[w++] = a.array[v * n + c];
          ng.setAttribute(name, new THREE.BufferAttribute(arr, n, a.normalized));
        }
        ng.computeBoundingSphere();
        const mesh = new THREE.Mesh(ng, o.material);
        Object.assign(mesh, { castShadow: o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder }); mesh.userData = Object.assign({}, o.userData);
        parts.push(mesh);
      }
      swaps.push([o, parts]);
    });
    const cull = root.userData.cullables || [];
    for (const [o, parts] of swaps) {
      const p = o.parent; p.remove(o); parts.forEach((q) => p.add(q)); if (!o.isInstancedMesh) o.geometry.dispose();
      const ci = cull.indexOf(o); if (ci >= 0) cull.splice(ci, 1, ...parts);
    }
    return swaps.length;
  }

  // Frees a world completely before the next one is built. Freeing only the GPU copies left the old world's
  // vertex arrays alive (the level-of-detail and near-camera caches still pointed at it), so after a High-rise
  // build and a few restyles the next build ran out of memory and the view froze on the old scene.
  function dispose(obj) {
    const shared = new Set(); // model geometry (cars, people, furniture) is reused by every build: keep it
    const scan = (v, depth) => {
      if (!v || typeof v !== 'object' || depth > 4) return;
      if (v.isBufferGeometry) { shared.add(v); if (v.userData.lo) shared.add(v.userData.lo); return; }
      if (v.isMaterial || v.isTexture || v.isObject3D) return;
      for (const x of Array.isArray(v) ? v : Object.values(v)) scan(x, depth + 1);
    };
    scan(GLB, 0); scan(models(), 0);
    const geos = new Set(), mats = new Set();
    obj.traverse((o) => {
      if (o.isInstancedMesh) o.dispose(); // its per-copy matrix and colour buffers
      if (!o.isMesh) return;
      if (!o.isInstancedMesh) for (const g of [o.geometry, o.userData.hi, o.userData.lod]) if (g && g.isBufferGeometry) geos.add(g);
      if (o.isInstancedMesh && o.userData.lod && o.userData.lod.isBufferGeometry) geos.add(o.userData.lod); // per-build far boxes (shared ones are skipped below)
      for (const m of [].concat(o.material || [])) if (m.userData.own) mats.add(m);
    });
    for (const g of geos) {
      if (shared.has(g)) continue;
      g.dispose();
      for (const k of Object.keys(g.attributes)) g.deleteAttribute(k); // let go of the vertex arrays too
      g.setIndex(null);
    }
    for (const m of mats) { for (const t of [m.map, m.alphaMap]) if (t && t.userData && t.userData.own) t.dispose(); m.dispose(); }
    obj.clear();
    obj.userData = {};
  }

  const NEAR_HIDE = 7; // meters
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0), dmy = new THREE.Object3D();
  let lastCull = null, lastShadowAt = null;
  // Detailed windows and cars only near the camera (per 120 m tile, see chunkWorld).
  const LOD_NEAR = 70;
  let lastLod = null;
  function updateLod(p) {
    if (!world || (lastLod && lastLod.w === world && Math.hypot(lastLod.x - p.x, lastLod.y - p.y) < 8)) return;
    lastLod = { w: world, x: p.x, y: p.y };
    for (const o of world.userData.lods || []) {
      if (!o.boundingSphere) o.computeBoundingSphere();
      const bs = o.boundingSphere, near = Math.hypot(bs.center.x - p.x, -bs.center.z - p.y) - bs.radius < LOD_NEAR;
      if (o.userData.lod === 'hide') o.visible = near;
      else o.geometry = near ? o.userData.hi : o.userData.lod;
    }
  }
  function cullNear(p) {
    if (!world || (lastCull && lastCull.w === world && Math.hypot(lastCull.x - p.x, lastCull.y - p.y) < 0.5)) return;
    lastCull = { w: world, x: p.x, y: p.y };
    for (const im of world.userData.cullables || []) {
      let dirty = false;
      const hid = im.userData.hid || (im.userData.hid = []); // per mesh: a car is several meshes sharing one list
      im.userData.near.forEach((o, i) => {
        const hide = Math.hypot(o.x - p.x, o.y - p.y) < (im.userData.nearR || NEAR_HIDE);
        if (hide === !!hid[i]) return;
        hid[i] = hide; dirty = true;
        if (hide) im.setMatrixAt(i, zeroM);
        else { dmy.position.set(o.x, o.z || 0, -o.y); dmy.rotation.set(0, o.rot, 0); dmy.scale.setScalar(o.s); dmy.updateMatrix(); im.setMatrixAt(i, dmy.matrix); }
      });
      if (dirty) im.instanceMatrix.needsUpdate = true;
    }
  }

  const api = {
    renderer, scene, camera,
    ready: Promise.all([photosReady, modelsReady]).then(([n]) => n),
    onchange: null,
    lastError: null, // 'memory' when the last build ran out of memory
    setProposal(result, opts = {}) {
      lastArgs = [result, opts];
      const k = result && result.verdict === 'candidate' ? JSON.stringify([result.center, result.tier.radius, result.tier.density, opts.style, opts.seed, result.proposal.city && result.proposal.city.buildings.length, opts.terrain ? [opts.terrain.x0, opts.terrain.y0, opts.terrain.nx] : 0]) : '';
      if (k === key) return world && world.userData.stats;
      key = k;
      if (world) { scene.remove(world); dispose(world); world = null; }
      lastLod = lastCull = null; renderer.renderLists.dispose(); // nothing may still point at the old world
      api.lastError = null;
      if (!k) return null;
      try { world = build(result, opts); }
      catch (e) { // out of memory (or a bug): show nothing rather than a frozen old scene, and say so in the panel
        world = null; api.lastError = /allocation|memory/i.test(String(e && e.message)) ? 'memory' : 'error';
        console.warn('[walkable] build failed', e);
        return null;
      }
      scene.add(world);
      // compile every material's shader now, not the first time it turns into view (that showed as a hitch mid-turn)
      try { renderer.compile(scene, camera); } catch (_) {}
      if (walking) api.setWalk(true);
      renderer.shadowMap.needsUpdate = true; lastShadowAt = null;
      return world.userData.stats;
    },
    /** view: {lat, lon, heading, pitch, fov (horizontal, degrees)} */
    setCamera(view, W, H, dpr = 1) {
      if (quality.level() === 'light') dpr *= 0.75; // fewer pixels to shade on a slow machine
      if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
      const sz = renderer.getSize(new THREE.Vector2());
      if (sz.x !== W || sz.y !== H) renderer.setSize(W, H, false);
      if (!local) return;
      const p = local.toXY(view.lat, view.lon);
      camera.position.set(p.x, CAM_H + (world && world.userData.H ? world.userData.H(p.x, p.y) : 0), -p.y);
      camera.rotation.set(view.pitch * DEG, -view.heading * DEG, 0);
      camera.aspect = W / H;
      camera.fov = (2 * Math.atan(Math.tan((view.fov * DEG) / 2) / camera.aspect)) / DEG;
      camera.updateProjectionMatrix();
      cullNear(p); updateLod(p);
      dome.position.copy(camera.position);
      if (!lastShadowAt || Math.hypot(lastShadowAt.x - p.x, lastShadowAt.y - p.y) > 0.3) { renderer.shadowMap.needsUpdate = true; lastShadowAt = p; }
      sun.target.position.copy(camera.position);
      sun.position.copy(camera.position).addScaledVector(SUN_DIR, 250);
    },
    /** Draws a frame. Returns when it wants the next one: 0 = next animation frame (a fade is running), a number of
     *  ms (the soft shading fades in once the view has been still that long), or -1 (nothing to do). */
    render() {
      dome.visible = !!(visible && world);
      if (!(visible && world)) { renderer.clear(); return -1; }
      const now = performance.now(), Q = quality.level();
      renderer.info.autoReset = false; renderer.info.reset(); // count the whole frame, every pass
      camera.updateMatrixWorld();
      // Every level goes through the same grade, so a level never changes the colours; only 'high' adds the soft
      // contact shading, and always (it used to fade in whenever the view stopped, which pulsed like a flicker).
      if (!post) post = makePost(renderer, scene, camera);
      post.setMode(Q === 'high' ? 'high' : 'balanced');
      if (Q === 'high') post.ao.configuration.intensity = AO_INTENSITY;
      post.render();
      aoAmt = Q === 'high' ? 1 : 0;
      const next = -1;
      quality.sample(now - (lastRenderAt || now));
      lastRenderAt = now;
      world.userData.stats.frame = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, quality: Q, ao: +aoAmt.toFixed(2) };
      return next;
    },
    /** 'auto' | 'high' | 'balanced' | 'light' */
    setQuality(q) { quality.set(q); },
    get quality() { return quality.level(); },
    setVisible(v) { visible = v; },
    /** Walk mode: there is no photo behind the scene, so buildings that stay are drawn as plain walls. */
    setWalk(on) {
      walking = !!on;
      const o = world && world.userData.occ; if (!o) return; // (no occluders any more: kept buildings are real 3D)
      if (!shared.solidMat) shared.solidMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.9, side: THREE.DoubleSide });
      o.mesh.material = walking ? shared.solidMat : o.hole; o.mesh.renderOrder = walking ? 0 : -10; o.mesh.receiveShadow = walking;
    },
    get stats() { return world && world.userData.stats; },
  };
  return api;
}
