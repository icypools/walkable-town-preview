// Low-poly but detailed street life: trees, people, cyclists, benches, lamps, café sets, playgrounds.
// Each model is a single BufferGeometry with vertex colors so thousands can be drawn as InstancedMeshes.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './textures.js';

export function paint(geo, color) {
  const c = new THREE.Color(color), n = geo.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) return paint(g, color);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}
const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => { geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz); geo.translate(x, y, z); return geo; };
const merge = (parts) => mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);

/** Organic canopy: jittered icosahedron blobs. */
function blob(r, detail, seed, squash = 1) {
  const base = new THREE.IcosahedronGeometry(r, detail);
  base.deleteAttribute('normal'); base.deleteAttribute('uv');
  const g = mergeVertices(base), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { // smooth lumpy canopy: low-frequency wobble, same for shared vertices
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.13 * Math.sin(x * 2.1 + seed) * Math.cos(z * 1.7 + seed * 0.7) + 0.07 * Math.sin(y * 3.3 + seed * 1.3);
    p.setXYZ(i, x * k, y * k * squash, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Leaf-cluster texture (transparent): many small leaves with light/dark variation. */
export function leafTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d'), r = rng(42);
  for (let i = 0; i < 520; i++) {
    const x = S / 2 + (r() - 0.5) * S * 0.9 * Math.sqrt(r()), y = S / 2 + (r() - 0.5) * S * 0.9 * Math.sqrt(r());
    if (Math.hypot(x - S / 2, y - S / 2) > S * 0.46) continue;
    const l = 30 + r() * 45, hue = 85 + r() * 30, sat = 35 + r() * 25;
    g.save(); g.translate(x, y); g.rotate(r() * Math.PI * 2);
    g.fillStyle = `hsl(${hue},${sat}%,${l * 0.62}%)`; g.beginPath(); g.ellipse(0, 0, 9 + r() * 6, 4 + r() * 2.5, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = `hsla(${hue},${sat}%,${l * 0.4}%,0.6)`; g.lineWidth = 1; g.beginPath(); g.moveTo(-9, 0); g.lineTo(9, 0); g.stroke();
    g.restore();
  }
  for (let i = 0; i < 12; i++) { g.strokeStyle = 'rgba(70,55,40,0.9)'; g.lineWidth = 2; g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 + (r() - 0.5) * S * 0.7, S / 2 + (r() - 0.5) * S * 0.7); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/** Street trees: bark trunk and branches (vertex colors) + canopy of leaf cards whose normals point out
 *  from the crown center, so the crown shades like a volume. Returns [{ wood, leaves }]. */
export function treeModels() {
  const out = [];
  const tints = ['#c9e0a8', '#b6d494', '#d8e6b0', '#a9c98a', '#c2d99a'];
  for (let v = 0; v < 6; v++) {
    const r = rng(100 + v), wood = [], cards = [];
    const columnar = v === 4, conifer = v === 5;
    const H = 8 + r() * 4, trunkH = conifer ? 1.2 : H * 0.48, crownR = columnar ? 1.6 : conifer ? 2.4 : 2.6 + r() * 0.9;
    const cy = conifer ? H * 0.5 : trunkH + (H - trunkH) / 2, ry = conifer ? H * 0.5 : (H - trunkH) / 2 + 0.6;
    wood.push(paint(at(new THREE.CylinderGeometry(0.09, 0.16, conifer ? H * 0.8 : trunkH + 1.2, 8), 0, (conifer ? H * 0.8 : trunkH + 1.2) / 2, 0), '#4f463d'));
    if (!conifer) for (let k = 0; k < 6; k++) { // branches from the top of the trunk toward the crown
      const a = (k / 6) * Math.PI * 2 + r(), len = crownR * 0.9, tilt = 0.6 + r() * 0.4;
      const g = new THREE.CylinderGeometry(0.035, 0.08, len, 5); g.translate(0, len / 2, 0); g.rotateZ(-tilt); g.rotateY(a);
      g.translate(0, trunkH + 0.3 + r() * 0.8, 0); wood.push(paint(g, '#4f463d'));
    }
    const n = conifer ? 90 : columnar ? 70 : 110;
    for (let k = 0; k < n; k++) {
      // point in the crown volume, biased toward the surface
      let x, y, z, d;
      do { x = r() * 2 - 1; y = r() * 2 - 1; z = r() * 2 - 1; d = x * x + y * y + z * z; } while (d > 1 || d < 0.25);
      if (conifer) { const t = (y + 1) / 2, w = 1 - t; x *= w; z *= w; }
      const px = x * crownR, py = cy + y * ry, pz = z * crownR, size = (conifer ? 1.3 : 1.6) + r() * 0.8;
      const g = new THREE.PlaneGeometry(size, size); g.rotateX(r() * Math.PI); g.rotateY(r() * Math.PI); g.rotateZ(r() * Math.PI); g.translate(px, py, pz);
      const nrm = new THREE.Vector3(x, y * 0.7 + 0.3, z).normalize(), na = new Float32Array(18 / 3 * 3);
      const gg = g.toNonIndexed(); const nn = new Float32Array(gg.attributes.position.count * 3);
      for (let q = 0; q < gg.attributes.position.count; q++) { nn[q * 3] = nrm.x; nn[q * 3 + 1] = nrm.y; nn[q * 3 + 2] = nrm.z; }
      gg.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      // darker inside the crown, lighter at the sunny top
      const shadeK = 0.65 + 0.35 * Math.min(1, Math.sqrt(d)) + 0.12 * y, c = new THREE.Color(tints[(v + k) % tints.length]).multiplyScalar(shadeK);
      const col = new Float32Array(gg.attributes.position.count * 3); for (let q = 0; q < col.length; q += 3) { col[q] = c.r; col[q + 1] = c.g; col[q + 2] = c.b; }
      gg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      cards.push(gg);
    }
    out.push({ wood: merge(wood), leaves: mergeGeometries(cards, false) });
  }
  return out;
}

/** People: varied clothing, walking/standing/sitting. Height ~1.55–1.9 m. */
// People: proportioned bodies (lathe-turned torso with chest, waist and hips; tapered limbs bent at knees and
// elbows; shaped head with a nose; hair styles; shoes), dressed in everyday outfits: T-shirts with bare forearms,
// jackets, dresses and skirts, shorts. Poses: mid-stride walking (some with a dog), standing (some on a phone),
// sitting at a café table. Facing +Z, feet at y = 0. One merged, vertex-coloured geometry per variant.
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function limb(a, b, r1, r2, col, seg = 8) { // tapered tube from a (radius r1) to b (radius r2), with a ball joint at a
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(r2, r1, len, seg, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return [paint(g, col), paint(new THREE.SphereGeometry(r1, seg, 6).translate(a.x, a.y, a.z), col)];
}
function lathe(profile, depth, col, y0 = 0, seg = 12) { // profile [[r, y]...] turned around Y, squashed front-to-back
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y + y0)), seg);
  g.scale(1, 1, depth);
  return paint(g, col);
}
function ell(rx, ry, rz, x, y, z, col, w = 10, h = 8) { return paint(new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z), col); }
const shade = (g) => { // a touch of ambient occlusion: darker toward the ground and under the chin
  const p = g.attributes.position, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 0.72 + 0.28 * Math.min(1, y / 0.9); c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); }
  return g;
};
function dogGeo(col) {
  const parts = [ell(0.13, 0.12, 0.28, 0, 0.36, 0, col), ell(0.08, 0.08, 0.1, 0, 0.5, 0.3, col), ell(0.04, 0.04, 0.06, 0, 0.48, 0.4, '#2a211c'),
    ell(0.03, 0.06, 0.02, 0.06, 0.56, 0.27, col), ell(0.03, 0.06, 0.02, -0.06, 0.56, 0.27, col)];
  for (const [x, z, sw] of [[0.07, 0.17, 0.2], [-0.07, 0.17, -0.2], [0.07, -0.17, -0.2], [-0.07, -0.17, 0.2]]) parts.push(...limb(V3(x, 0.32, z), V3(x, 0.02, z + sw * 0.4), 0.035, 0.03, col, 6));
  parts.push(...limb(V3(0, 0.42, -0.26), V3(0, 0.55, -0.4), 0.025, 0.015, col, 5));
  return parts;
}
export function peopleModels() {
  const skins = ['#f1c9a5', '#d9a77c', '#a8714a', '#7a4e2e', '#e8b896', '#5b3a24', '#c68e63', '#f5d5b8'];
  const tops = ['#2f5d8a', '#b23a3a', '#f0e6d2', '#3c6e47', '#e3a72f', '#6b4c8a', '#2a2a2c', '#e86f4f', '#4fa3c7', '#e9e9e6', '#8a9a5b', '#c97c8a', '#5c6f80', '#d8c3a5'];
  const jackets = ['#2b3a4a', '#6b4a32', '#3a3f35', '#1d1f22', '#7a2f2f', '#8f8f86', '#b58b55'];
  const bottoms = ['#2b3442', '#3a3a3a', '#6b5a45', '#1f2a44', '#8a7d6a', '#4a4a52', '#41536b', '#c9bda4'];
  const hairs = ['#2a1d14', '#4a3222', '#8a6a3a', '#c9b089', '#111111', '#8a8a8a', '#6b3a1e', '#d6cfc4'];
  const shoesC = ['#222222', '#efefef', '#5a3c26', '#2b2b38', '#9a8f80'];
  const out = [];
  for (let v = 0; v < 24; v++) {
    const r = rng(500 + v), pick = (a) => a[Math.floor(r() * a.length)];
    const pose = v % 4 === 3 ? 'sit' : v % 4 === 2 ? 'stand' : 'walk';
    const fem = r() < 0.5, s = (fem ? 0.93 : 1.0) + (r() - 0.5) * 0.1, skin = skins[v % skins.length];
    const outfit = fem && r() < 0.35 ? (r() < 0.5 ? 'dress' : 'skirt') : r() < 0.3 ? 'jacket' : r() < 0.25 ? 'shorts' : 'tee';
    const top = pick(tops), bot = pick(bottoms), jacket = pick(jackets), hairC = v % 11 === 5 ? '#9a9a9a' : pick(hairs), shoe = pick(shoesC);
    const longSleeve = outfit === 'jacket' || r() < 0.35, sleeve = outfit === 'jacket' ? jacket : top;
    const P = [];
    // skeleton (standing proportions, metres, then scaled)
    const shW = (fem ? 0.165 : 0.195), hipW = fem ? 0.095 : 0.09;
    const hipY = pose === 'sit' ? 0.47 / s : 0.93, lean = pose === 'walk' ? 0.03 : 0;
    const chestZ = lean;
    // legs
    const legs = [];
    for (const k of [-1, 1]) {
      const hp = V3(k * hipW, hipY, 0);
      let kn, an, toe;
      if (pose === 'sit') { kn = V3(k * (hipW + 0.02), hipY + 0.01, 0.44); an = V3(k * (hipW + 0.03), 0.09 / s, 0.47); toe = V3(k * (hipW + 0.03), 0.04 / s, 0.6); }
      else if (pose === 'walk') {
        const fwd = k === 1, th = fwd ? 0.42 : -0.3, kb = fwd ? 0.08 : 0.5;
        kn = V3(k * hipW, hipY - 0.44 * Math.cos(th), 0.44 * Math.sin(th));
        an = V3(k * hipW, kn.y - 0.42 * Math.cos(th - kb), kn.z + 0.42 * Math.sin(th - kb));
        toe = fwd ? V3(an.x, Math.max(0.03, an.y - 0.05), an.z + 0.15) : V3(an.x, an.y - 0.04, an.z + 0.1);
      } else { const sp = k * (v % 8 === 2 ? 0.05 : 0.02); kn = V3(k * hipW + sp * 0.5, 0.5, 0.01); an = V3(k * hipW + sp, 0.09, 0); toe = V3(k * hipW + sp * 1.4, 0.04, 0.15); }
      legs.push({ hp, kn, an, toe });
    }
    const shortsLen = outfit === 'shorts' ? 0.55 : outfit === 'skirt' || outfit === 'dress' ? 0 : 1;
    for (const { hp, kn, an, toe } of legs) {
      // thigh in trousers/shorts; shin covered by trousers, or bare
      P.push(...limb(hp, kn, 0.082, 0.062, outfit === 'dress' || outfit === 'skirt' ? skin : bot));
      const shinCol = shortsLen === 1 ? bot : skin;
      P.push(...limb(kn, an, 0.058, 0.042, shinCol));
      if (shortsLen < 1 && outfit === 'shorts') P.push(...limb(hp, hp.clone().lerp(kn, 0.62), 0.09, 0.075, bot));
      // shoe: rounded, longer than wide, sole slightly darker
      const d = toe.clone().sub(an); d.y = 0; const ang = Math.atan2(d.x, d.z);
      P.push(paint(new THREE.SphereGeometry(1, 10, 6).scale(0.052, 0.045, 0.13).rotateY(ang).translate((an.x + toe.x) / 2, Math.max(0.045, (an.y + toe.y) / 2 - 0.02), (an.z + toe.z) / 2 + 0.01), shoe));
    }
    // pelvis + torso: one lathe-turned profile (hips, waist, chest, shoulders, neck)
    const prof = fem
      ? [[0.001, -0.06], [0.15, -0.04], [0.175, 0.04], [0.14, 0.16], [0.16, 0.3], [0.165, 0.42], [0.15, 0.5], [0.06, 0.56], [0.001, 0.57]]
      : [[0.001, -0.06], [0.15, -0.04], [0.16, 0.04], [0.15, 0.16], [0.175, 0.32], [0.19, 0.44], [0.17, 0.51], [0.065, 0.57], [0.001, 0.58]];
    const torsoCol = outfit === 'dress' ? top : outfit === 'jacket' ? jacket : top;
    const torso = lathe(prof, 0.62, torsoCol, 0, 14); torso.rotateX(-lean).translate(0, hipY, chestZ * 0.3);
    P.push(torso);
    P.push(lathe([[0.001, -0.06], [0.148, -0.05], [0.158, 0.04], [0.15, 0.1], [0.001, 0.105]], 0.62, outfit === 'dress' ? top : bot, hipY, 14)); // hips/seat
    if (outfit === 'jacket') P.push(paint(new THREE.PlaneGeometry(0.07, 0.3).translate(0, hipY + 0.36, 0.118), top)); // shirt showing in the open jacket
    if (outfit === 'dress' || outfit === 'skirt') {
      const len = pose === 'sit' ? 0.3 : outfit === 'dress' ? 0.5 : 0.42, flare = pose === 'walk' ? 0.27 : 0.23;
      const sk = lathe([[0.15, 0.08], [flare, 0.08 - len], [0.001, 0.08 - len]], pose === 'sit' ? 1.5 : 0.82, outfit === 'dress' ? top : bot, hipY, 14);
      if (pose === 'sit') { sk.rotateX(0); sk.translate(0, 0.02, 0.12); }
      P.push(sk);
    }
    // neck and head (slightly egg-shaped, jaw forward), nose, ears
    const neckY = hipY + 0.56, hc = V3(0, neckY + 0.15, chestZ + 0.01);
    P.push(...limb(V3(0, neckY - 0.02, chestZ * 0.8), V3(0, neckY + 0.08, chestZ), 0.052, 0.048, skin));
    { // head: egg-shaped, narrower at the jaw, chin a little forward
      const h = new THREE.SphereGeometry(1, 16, 12), p = h.attributes.position;
      for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i), lo = Math.max(0, -y);
        p.setXYZ(i, p.getX(i) * (1 - 0.28 * lo), y, z * (1 - 0.1 * lo) + (z > 0 ? 0.25 * lo * z : 0)); }
      h.scale(0.088, 0.115, 0.1); h.translate(hc.x, hc.y, hc.z); P.push(paint(h, skin));
    }
    P.push(ell(0.014, 0.024, 0.02, 0, hc.y - 0.005, hc.z + 0.1, skin, 6, 4)); // nose
    for (const k of [-1, 1]) P.push(ell(0.012, 0.025, 0.018, k * 0.088, hc.y, hc.z - 0.005, skin, 6, 4));
    for (const k of [-1, 1]) { // eyes and brows: just a hint, enough to read a face at a few metres
      P.push(ell(0.013, 0.007, 0.006, k * 0.031, hc.y + 0.012, hc.z + 0.088, '#2a211c', 6, 4));
      P.push(ell(0.018, 0.004, 0.006, k * 0.032, hc.y + 0.032, hc.z + 0.087, hairC, 6, 4));
    }
    // hair
    const hs = v % 5;
    // hair: a cap tilted back, so the hairline sits high on the forehead and low at the nape (kept clear of the face)
    P.push(paint(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * (hs === 4 && !fem ? 0.4 : 0.52)).scale(0.1, 0.124, 0.112).rotateX(-0.55).translate(hc.x, hc.y + 0.012, hc.z - 0.01), hairC));
    if (fem && hs !== 4) {
      if (hs % 2 === 0) P.push(lathe([[0.09, 0.02], [0.1, -0.1], [0.075, -0.2], [0.001, -0.2]], 0.7, hairC, hc.y, 10).translate(0, 0, hc.z - 0.05)); // long hair down the back
      else P.push(ell(0.05, 0.05, 0.05, 0, hc.y + 0.07, hc.z - 0.09, hairC)); // bun
    }
    if (v % 9 === 4) P.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 12).translate(hc.x, hc.y + 0.08, hc.z), pick(['#1f2a44', '#b23a3a', '#d8c3a5'])), paint(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 12, 1, false, -0.9, 1.8).scale(1, 1, 1.6).translate(hc.x, hc.y + 0.06, hc.z + 0.05), '#1f2a44')); // cap
    // arms: shoulder, elbow, wrist, hand
    for (const k of [-1, 1]) {
      const sh = V3(k * shW, neckY - 0.08, chestZ * 0.9);
      let el, wr;
      if (pose === 'walk') { const sw = -k * 0.38; el = V3(k * (shW + 0.02), sh.y - 0.28 * Math.cos(sw), sh.z + 0.28 * Math.sin(sw)); wr = V3(k * (shW + 0.02), el.y - 0.25 * Math.cos(sw + 0.3), el.z + 0.25 * Math.sin(sw + 0.3)); }
      else if (pose === 'sit') { el = V3(k * (shW + 0.02), sh.y - 0.27, sh.z + 0.08); wr = V3(k * (shW - 0.04), el.y + 0.02, el.z + 0.25); }
      else if (v % 8 === 6 && k === 1) { el = V3(k * (shW + 0.03), sh.y - 0.27, sh.z + 0.04); wr = V3(k * 0.08, el.y + 0.15, el.z + 0.18); } // on the phone
      else { el = V3(k * (shW + 0.035), sh.y - 0.28, sh.z - 0.01); wr = V3(k * (shW + 0.045), el.y - 0.26, el.z + 0.03); }
      P.push(...limb(sh, el, 0.055, 0.045, sleeve));
      P.push(...limb(el, wr, 0.043, 0.034, longSleeve ? sleeve : skin));
      P.push(ell(0.032, 0.05, 0.022, wr.x, wr.y - 0.035, wr.z, skin, 8, 6));
      if (pose === 'stand' && v % 8 === 6 && k === 1) P.push(paint(new THREE.BoxGeometry(0.07, 0.14, 0.01).translate(wr.x, wr.y + 0.04, wr.z + 0.03), '#111111'));
    }
    // bags
    if (pose !== 'sit' && v % 6 === 1) P.push(paint(new THREE.BoxGeometry(0.28, 0.36, 0.13).translate(0, hipY + 0.32, -0.17), pick(['#3b2d25', '#556b2f', '#1f2a44', '#8a3324'])));
    if (pose !== 'sit' && v % 6 === 4) P.push(paint(new THREE.BoxGeometry(0.06, 0.3, 0.26).translate(-(shW + 0.08), hipY + 0.05, 0.02), pick(['#c9a27c', '#2a2a2a', '#7a2f2f'])));
    // a dog on a lead for some walkers
    if (pose === 'walk' && v % 8 === 4) {
      const dog = dogGeo(pick(['#c9a27c', '#3a2d24', '#efe9df', '#8a6a4a']));
      dog.forEach((g) => g.translate(0.45, 0, 0.75)); P.push(...dog);
      P.push(...limb(V3(shW + 0.02, hipY - 0.05, 0.1), V3(0.45, 0.5, 1.05), 0.006, 0.006, '#c0392b', 4));
    }
    const geo = shade(merge(P.map((g) => { if (s !== 1) g.scale(s, s, s); return g; })));
    // far away (past ~70 m a person is a few pixels tall): same colours and pose, ~120 triangles instead of ~2,000
    const lo = [paint(new THREE.CylinderGeometry(0.15, 0.13, 0.58, 6).translate(0, hipY + 0.3, 0), torsoCol),
      paint(new THREE.SphereGeometry(0.1, 6, 4).translate(0, neckY + 0.15, 0), skin)];
    if (pose === 'sit') lo.push(paint(new THREE.BoxGeometry(0.3, 0.14, 0.46).translate(0, hipY, 0.2), bot), paint(new THREE.BoxGeometry(0.28, 0.42, 0.12).translate(0, 0.23, 0.45), shortsLen === 1 ? bot : skin));
    else lo.push(paint(new THREE.CylinderGeometry(0.13, 0.09, hipY, 6).translate(0, hipY / 2, 0), outfit === 'dress' || outfit === 'skirt' ? skin : bot));
    out.push({ geo, lo: shade(merge(lo.map((g) => { if (s !== 1) g.scale(s, s, s); return g; }))), pose });
  }
  return out;
}

export function cyclistModels() {
  const out = [];
  const frames = ['#c0392b', '#2c3e50', '#16a085', '#f1c40f', '#7f8c8d', '#e67e22'];
  for (let v = 0; v < 6; v++) {
    const r = rng(900 + v), parts = [];
    for (const z of [-0.52, 0.52]) parts.push(paint(at(new THREE.TorusGeometry(0.34, 0.025, 6, 20), 0, 0.36, z, 0, Math.PI / 2), '#222'));
    const fr = frames[v];
    parts.push(paint(at(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 5), 0, 0.62, -0.05, Math.PI / 2.6), fr));
    parts.push(paint(at(new THREE.CylinderGeometry(0.022, 0.022, 0.6, 5), 0, 0.55, 0.22, -Math.PI / 5), fr));
    parts.push(paint(at(new THREE.CylinderGeometry(0.022, 0.022, 0.55, 5), 0, 0.6, -0.33, Math.PI / 6), fr));
    parts.push(paint(at(new THREE.BoxGeometry(0.5, 0.03, 0.03), 0, 1.02, 0.45), '#333'));
    // rider
    const top = ['#e3a72f', '#2f5d8a', '#b23a3a', '#eee', '#3c6e47', '#222'][Math.floor(r() * 6)];
    parts.push(paint(at(new THREE.CapsuleGeometry(0.16, 0.42, 4, 8), 0, 1.32, 0.08, -0.45), top));
    parts.push(paint(at(new THREE.SphereGeometry(0.11, 10, 8), 0, 1.72, 0.22), ['#f1c9a5', '#a8714a', '#d9a77c'][v % 3]));
    parts.push(paint(at(new THREE.SphereGeometry(0.125, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, 1.76, 0.22), r() < 0.6 ? '#f7f7f7' : '#c0392b')); // helmet
    for (const k of [-1, 1]) {
      parts.push(paint(at(new THREE.CapsuleGeometry(0.07, 0.4, 3, 6), k * 0.1, 0.78, -0.08, 0.5 * k), '#2b3442'));
      parts.push(paint(at(new THREE.CapsuleGeometry(0.05, 0.45, 3, 6), k * 0.2, 1.3, 0.3, -1.0), top));
    }
    out.push(merge(parts));
  }
  return out;
}

// Bistro chair at angle a around a café table (radius 0.65), facing the table: round seat, four splayed legs,
// a curved back on the outer side.
function bistroChair(a) {
  const c = Math.cos(a), sn = Math.sin(a), cx = c * 0.65, cz = sn * 0.65, parts = [];
  parts.push(paint(at(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 16), cx, 0.45, cz), '#5b4636'));
  for (let k = 0; k < 4; k++) { const b = a + Math.PI / 4 + (k * Math.PI) / 2, lx = cx + Math.cos(b) * 0.15, lz = cz + Math.sin(b) * 0.15;
    const g = new THREE.CylinderGeometry(0.012, 0.012, 0.46, 5); g.rotateZ(Math.cos(b) * 0.08); g.rotateX(-Math.sin(b) * 0.08); parts.push(paint(at(g, lx, 0.22, lz), '#2b2d2f')); }
  const back = new THREE.CylinderGeometry(0.19, 0.19, 0.12, 14, 1, true, 0, Math.PI * 0.9); // curved band
  back.rotateY(Math.PI / 2 - a - Math.PI * 0.45); parts.push(paint(at(back, cx, 0.78, cz), '#2b2d2f'));
  for (const d of [-0.5, 0.5]) { const b = a + d; parts.push(paint(at(new THREE.CylinderGeometry(0.011, 0.011, 0.36, 5), cx + Math.cos(b) * 0.18, 0.64, cz + Math.sin(b) * 0.18), '#2b2d2f')); }
  return parts;
}
export function furnitureModels() {
  const bench = merge([
    paint(at(new THREE.BoxGeometry(1.8, 0.06, 0.45), 0, 0.45, 0), '#8a6a45'),
    paint(at(new THREE.BoxGeometry(1.8, 0.4, 0.05), 0, 0.68, -0.22, -0.15), '#8a6a45'),
    ...[-0.8, 0.8].map((x) => paint(at(new THREE.BoxGeometry(0.06, 0.45, 0.45), x, 0.22, 0), '#2d2d2d')),
  ]);
  const lamp = merge([
    paint(at(new THREE.CylinderGeometry(0.06, 0.1, 4.5, 8), 0, 2.25, 0), '#2d3136'),
    paint(at(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), 0.4, 4.45, 0, 0, 0, Math.PI / 2), '#2d3136'),
    paint(at(new THREE.CylinderGeometry(0.12, 0.28, 0.35, 10), 0.85, 4.3, 0), '#2d3136'),
    paint(at(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 10), 0.85, 4.12, 0), '#fff4d6'),
  ]);
  const cafe = (col) => merge([
    paint(at(new THREE.CylinderGeometry(0.35, 0.35, 0.03, 14), 0, 0.74, 0), '#e9e4da'),
    paint(at(new THREE.CylinderGeometry(0.03, 0.03, 0.74, 6), 0, 0.37, 0), '#333'),
    paint(at(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 6), 0, 1.2, 0), '#ddd'),
    paint(at(new THREE.ConeGeometry(1.4, 0.45, 8, 1, true), 0, 2.35, 0), col),
    ...[0, 1, 2].flatMap((k) => bistroChair(k * 2.1)),
  ]);
  const planter = merge([
    paint(at(new THREE.BoxGeometry(1.2, 0.5, 1.2), 0, 0.25, 0), '#8f8a80'),
    paint(at(blob(0.6, 1, 77, 0.7), 0, 0.75, 0), '#5d8a3b'),
  ]);
  const bikeRack = merge([0, 0.8, 1.6].map((x) => paint(at(new THREE.TorusGeometry(0.35, 0.03, 6, 12, Math.PI), x, 0.35, 0), '#555')));
  const fountain = merge([
    paint(at(new THREE.CylinderGeometry(3, 3.2, 0.5, 24), 0, 0.25, 0), '#b9b2a6'),
    paint(at(new THREE.CylinderGeometry(2.7, 2.7, 0.05, 24), 0, 0.46, 0), '#7fa6b8'),
    paint(at(new THREE.CylinderGeometry(0.3, 0.5, 1.6, 12), 0, 1.1, 0), '#b9b2a6'),
    paint(at(new THREE.CylinderGeometry(1, 0.6, 0.3, 16), 0, 1.9, 0), '#b9b2a6'),
  ]);
  // ---- street furniture added for realism ----
  const can = (col, lid) => merge([
    paint(at(new THREE.CylinderGeometry(0.3, 0.27, 0.9, 14), 0, 0.45, 0), col),
    paint(at(new THREE.CylinderGeometry(0.33, 0.33, 0.06, 14), 0, 0.93, 0), lid),
    paint(at(new THREE.CylinderGeometry(0.2, 0.33, 0.12, 14), 0, 1.0, 0), lid),
    paint(at(new THREE.BoxGeometry(0.16, 0.05, 0.02), 0, 0.98, 0.21), '#111'),
  ]);
  const trashcan = merge([
    paint(at(new THREE.BoxGeometry(1.25, 0.06, 0.06), 0, 0.85, -0.32), '#2b2f2e'),
    ...[-0.62, 0.62].map((x) => paint(at(new THREE.BoxGeometry(0.06, 0.9, 0.06), x, 0.45, -0.32), '#2b2f2e')),
    at(can('#2d3a33', '#1f2824'), -0.34, 0, 0), at(can('#1f4f8a', '#173d6b'), 0.34, 0, 0), // trash + recycling
  ]);
  const hydrant = merge([
    paint(at(new THREE.CylinderGeometry(0.13, 0.15, 0.55, 12), 0, 0.3, 0), '#c8312a'),
    paint(at(new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.57, 0), '#e0b22e'),
    paint(at(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 8), 0, 0.42, 0, 0, 0, Math.PI / 2), '#c8312a'),
    paint(at(new THREE.CylinderGeometry(0.07, 0.07, 0.1, 8), 0, 0.42, 0.13, Math.PI / 2), '#c8312a'),
    paint(at(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12), 0, 0.03, 0), '#8f8a82'),
  ]);
  const payStation = merge([
    paint(at(new THREE.BoxGeometry(0.35, 1.45, 0.28), 0, 0.73, 0), '#2a3442'),
    paint(at(new THREE.BoxGeometry(0.25, 0.18, 0.02), 0, 1.2, 0.15), '#9fd3e6'),
    paint(at(new THREE.BoxGeometry(0.37, 0.08, 0.3), 0, 1.49, 0), '#e4b42c'),
  ]);
  const shelter = merge([
    ...[[-1.8, -0.7], [1.8, -0.7], [-1.8, 0.7], [1.8, 0.7]].map(([x, z]) => paint(at(new THREE.BoxGeometry(0.07, 2.4, 0.07), x, 1.2, z), '#3b4148')),
    paint(at(new THREE.BoxGeometry(3.9, 0.1, 1.7), 0, 2.45, 0), '#3b4148'),
    paint(at(new THREE.BoxGeometry(3.6, 1.9, 0.03), 0, 1.25, -0.7), '#a9c2cc'),
    paint(at(new THREE.BoxGeometry(0.03, 1.9, 1.3), 1.8, 1.25, 0), '#a9c2cc'),
    paint(at(new THREE.BoxGeometry(1.2, 1.7, 0.06), 1.15, 1.2, -0.66), '#e6dccb'), // ad panel
    paint(at(new THREE.BoxGeometry(2.2, 0.06, 0.4), -0.5, 0.48, -0.45), '#8a6a45'),
  ]);
  const stopSign = merge([
    paint(at(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), 0, 1.2, 0), '#8c9196'),
    paint(at(new THREE.CylinderGeometry(0.38, 0.38, 0.03, 8), 0.03, 2.3, 0, 0, Math.PI / 8, Math.PI / 2), '#e8e8e8'),
    paint(at(new THREE.CylinderGeometry(0.35, 0.35, 0.035, 8), 0.035, 2.3, 0, 0, Math.PI / 8, Math.PI / 2), '#b3201d'),
    paint(at(new THREE.BoxGeometry(0.01, 0.1, 0.42), 0.055, 2.3, 0), '#f5f5f5'),
  ]);
  const post = merge([paint(at(new THREE.CylinderGeometry(0.04, 0.05, 0.95, 8), 0, 0.48, 0), '#f2f2f2'), paint(at(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 8), 0, 0.82, 0), '#c9cdd1'), paint(at(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 8), 0, 0.02, 0), '#2b2b2b')]);
  const bollard = merge([paint(at(new THREE.CylinderGeometry(0.1, 0.11, 0.95, 10), 0, 0.48, 0), '#3a3d40'), paint(at(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 10), 0, 0.8, 0), '#c9c9c9')]);
  const picnic = merge([
    paint(at(new THREE.BoxGeometry(1.9, 0.05, 0.8), 0, 0.75, 0), '#8d6b47'),
    ...[-0.6, 0.6].map((z) => paint(at(new THREE.BoxGeometry(1.9, 0.05, 0.28), 0, 0.45, z), '#8d6b47')),
    ...[-0.75, 0.75].map((x) => paint(at(new THREE.BoxGeometry(0.06, 0.75, 1.5), x, 0.37, 0), '#6f5236')),
  ]);
  const gazebo = (() => {
    const parts = [paint(at(new THREE.CylinderGeometry(3.6, 3.7, 0.3, 8), 0, 0.15, 0), '#c9c2b4')];
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + Math.PI / 8; parts.push(paint(at(new THREE.CylinderGeometry(0.1, 0.12, 2.7, 8), Math.cos(a) * 3.2, 1.65, Math.sin(a) * 3.2), '#f4f1ea')); }
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; parts.push(paint(at(new THREE.BoxGeometry(2.4, 0.08, 0.08), Math.cos(a) * 3.0, 0.95, Math.sin(a) * 3.0, 0, -a + Math.PI / 2), '#f4f1ea')); }
    parts.push(paint(at(new THREE.CylinderGeometry(3.6, 3.6, 0.2, 8), 0, 3.05, 0, 0, Math.PI / 8), '#f4f1ea'));
    parts.push(paint(at(new THREE.ConeGeometry(4.0, 1.9, 8), 0, 4.1, 0, 0, Math.PI / 8), '#4b5a55'));
    parts.push(paint(at(new THREE.SphereGeometry(0.18, 8, 6), 0, 5.1, 0), '#c9a44a'));
    return merge(parts);
  })();
  const flowerbed = (cols) => {
    const r = rng(cols.length * 13 + cols[0].length * 7 + cols[0].charCodeAt(1)), parts = [];
    parts.push(paint(at(blob(1, 1, 3, 0.28), 0, 0.12, 0).scale(1.7, 1, 0.95), '#46693a')); // low foliage mound
    for (let k = 0; k < 90; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.95, x = Math.cos(a) * d * 1.65, z = Math.sin(a) * d * 0.9;
      const h = 0.3 * (1 - d * d) + 0.12;
      parts.push(paint(at(new THREE.IcosahedronGeometry(0.06 + r() * 0.05, 0), x, h + r() * 0.08, z), cols[Math.floor(r() * cols.length)]));
    }
    return merge(parts);
  };
  // Subway entrance: a sidewalk stairwell with railings, a glass canopy and two green globe lamps (a generic
  // transit look, no real logos). The stairs are fake-depth stripes, since the ground can't be cut open.
  // Local frame: stairs run along +X (going down toward +X), 1.9 m wide, 6 m long.
  const subway = (() => {
    const L = 6, W = 1.9, parts = [paint(at(new THREE.BoxGeometry(L, 0.03, W), L / 2, 0.015, 0), '#15181b')];
    for (let k = 0; k < 9; k++) { const x = 0.25 + k * 0.62, sh = 1 - k / 10; parts.push(paint(at(new THREE.BoxGeometry(0.3, 0.012, W - 0.12), x, 0.036, 0), new THREE.Color(0.42 * sh + 0.06, 0.42 * sh + 0.06, 0.4 * sh + 0.06))); }
    for (const z of [-W / 2 - 0.12, W / 2 + 0.12]) { // low walls with a rail on top along both sides
      parts.push(paint(at(new THREE.BoxGeometry(L, 0.75, 0.22), L / 2, 0.37, z), '#7f8388'));
      parts.push(paint(at(new THREE.BoxGeometry(L, 0.05, 0.08), L / 2, 1.05, z), '#2f5d3a'));
      for (let k = 0; k <= 6; k++) parts.push(paint(at(new THREE.BoxGeometry(0.04, 0.32, 0.04), k * L / 6, 0.9, z), '#2f5d3a'));
    }
    parts.push(paint(at(new THREE.BoxGeometry(0.22, 0.75, W + 0.46), L, 0.37, 0), '#7f8388')); // far end wall
    parts.push(paint(at(new THREE.BoxGeometry(0.05, 0.05, W + 0.24), L, 1.05, 0), '#2f5d3a'));
    for (const z of [-W / 2 - 0.12, W / 2 + 0.12]) { // globe lamps at the open end
      parts.push(paint(at(new THREE.CylinderGeometry(0.05, 0.07, 2.4, 8), -0.05, 1.2, z), '#2f5d3a'));
      parts.push(paint(at(new THREE.SphereGeometry(0.2, 12, 8), -0.05, 2.55, z), '#7fd38a'));
    }
    // sign panel on a post: dark plate with a white roundel and a coloured route stripe
    parts.push(paint(at(new THREE.CylinderGeometry(0.05, 0.05, 3.1, 8), L + 0.3, 1.55, W / 2 + 0.25), '#2b2e31'));
    parts.push(paint(at(new THREE.BoxGeometry(0.06, 0.55, 1.3), L + 0.3, 2.9, W / 2 + 0.25), '#1d2125'));
    for (const sx of [1, -1]) {
      parts.push(paint(at(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 16), L + 0.3 + sx * 0.035, 2.9, W / 2 - 0.15, 0, 0, Math.PI / 2), '#f2f2f2'));
      [['#e2502f', 0.15], ['#2f7fd0', 0.45], ['#f2b632', 0.75]].forEach(([c, z]) => parts.push(paint(at(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 14), L + 0.3 + sx * 0.035, 2.9, W / 2 + z, 0, 0, Math.PI / 2), c)));
    }
    return merge(parts);
  })();
  // City bus, 12 m, faces +X like the cars. Low floor, big side windows, destination display, wheels.
  const bus = (() => {
    const L = 12, W = 2.55, Hh = 3.05, parts = [];
    const body = new THREE.BoxGeometry(L - 0.3, Hh - 0.45, W, 1, 1, 1); parts.push(paint(at(body, 0, 0.45 + (Hh - 0.45) / 2, 0), '#e9e6df'));
    parts.push(paint(at(new THREE.BoxGeometry(L - 0.3, 0.55, W + 0.01), 0, 0.72, 0), '#1f6fb2')); // livery band
    parts.push(paint(at(new THREE.BoxGeometry(L - 0.5, 0.06, W + 0.02), 0, 1.03, 0), '#c43c2a'));
    for (const z of [W / 2 + 0.01, -W / 2 - 0.01]) for (let k = 0; k < 6; k++) parts.push(paint(at(new THREE.BoxGeometry(1.55, 1.05, 0.01), -4.6 + k * 1.75, 1.95, z), '#20303a'));
    parts.push(paint(at(new THREE.BoxGeometry(0.02, 1.6, W - 0.25), L / 2 - 0.14, 1.75, 0), '#1c2a33')); // windscreen
    parts.push(paint(at(new THREE.BoxGeometry(0.02, 0.22, 1.5), L / 2 - 0.13, 2.75, 0), '#f2a531')); // destination display
    parts.push(paint(at(new THREE.BoxGeometry(0.02, 1.2, W - 0.4), -L / 2 + 0.14, 2.0, 0), '#1c2a33'));
    parts.push(paint(at(new THREE.BoxGeometry(0.9, 1.9, 0.02), 4.2, 1.4, W / 2 + 0.02), '#2b3a44')); // doors (curb side +Z)
    parts.push(paint(at(new THREE.BoxGeometry(0.9, 1.9, 0.02), -0.3, 1.4, W / 2 + 0.02), '#2b3a44'));
    parts.push(paint(at(new THREE.BoxGeometry(L - 1.2, 0.25, W - 0.3), -0.3, Hh + 0.12, 0), '#d6d3cb')); // roof pods
    for (const x of [3.9, -3.2]) for (const z of [W / 2 - 0.15, -W / 2 + 0.15]) parts.push(paint(at(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 16), x, 0.5, z, Math.PI / 2), '#1b1b1b'));
    for (const z of [0.85, -0.85]) parts.push(paint(at(new THREE.BoxGeometry(0.03, 0.14, 0.3), L / 2 - 0.13, 0.75, z), '#fff6d8'));
    parts.push(paint(at(new THREE.BoxGeometry(L - 0.6, 0.02, W + 0.6), 0, 0.01, 0), '#3a3a3a'));
    return merge(parts);
  })();
  return { bench, lamp, cafe: ['#f3efe6', '#7a1f2b', '#2f5d50', '#c48a2c'].map(cafe), planter, bikeRack, fountain,
    trashcan, hydrant, payStation, shelter, subway, bus, stopSign, bollard, post, picnic, gazebo,
    flowers: [['#d6455d', '#f2c14e', '#f7f3ea'], ['#8b5fbf', '#e88ab8', '#f7f3ea'], ['#f08a24', '#f2c14e', '#c93a3a']].map(flowerbed) };
}

/** Parked cars: a few body shapes (side profile extruded, bevelled) in everyday paint colours. Model faces +X. */
// Parked cars. Five body types (sedan, hatchback, SUV, pickup, minivan), each split into parts so the scene can give
// them proper materials: glossy clear-coated paint (tinted per car), dark reflective glass and lamps, rubber and
// plastic trim, and metal wheels. Profiles are side views with the rear at x = 0 and the front at x = L.
const CAR_TYPES = [
  { name: 'sedan', L: 4.7, W: 1.82, wr: 0.33, wx: [1.05, 3.8], cpl: 0.3, posts: [1.86],
    low: [[0, 0.32], [0, 0.66], [0.08, 0.88], [0.3, 0.99], [0.9, 1.03], [3.1, 1.02], [3.45, 0.98], [4.25, 0.88], [4.6, 0.78], [4.7, 0.6], [4.7, 0.32]],
    gh: [[0.78, 1.02], [1.35, 1.42], [2.38, 1.45], [3.18, 1.02]] },
  { name: 'hatchback', L: 4.2, W: 1.78, wr: 0.32, wx: [0.78, 3.4], cpl: 0.22, posts: [1.5],
    low: [[0, 0.32], [0, 0.72], [0.04, 0.94], [0.2, 1.02], [2.75, 1.02], [3.05, 0.97], [3.75, 0.88], [4.1, 0.78], [4.2, 0.6], [4.2, 0.32]],
    gh: [[0.14, 1.02], [0.36, 1.47], [2.0, 1.5], [2.8, 1.02]] },
  { name: 'suv', L: 4.75, W: 1.92, wr: 0.38, wx: [1.0, 3.85], cpl: 0.06, posts: [1.02, 2.2],
    low: [[0, 0.4], [0, 0.86], [0.05, 1.05], [0.2, 1.12], [3.3, 1.12], [3.6, 1.08], [4.45, 1.0], [4.72, 0.9], [4.75, 0.7], [4.75, 0.4]],
    gh: [[0.12, 1.12], [0.3, 1.74], [3.0, 1.77], [3.58, 1.12]] },
  { name: 'pickup', L: 5.6, W: 1.98, wr: 0.4, wx: [1.05, 4.5], cpl: 0.05, posts: [2.92], bed: [0.06, 1.92],
    low: [[0, 0.45], [0, 1.1], [0.05, 1.15], [3.6, 1.15], [3.9, 1.14], [5.2, 1.08], [5.55, 0.98], [5.6, 0.75], [5.6, 0.45]],
    gh: [[2.0, 1.15], [2.1, 1.85], [3.3, 1.87], [3.98, 1.15]] },
  { name: 'minivan', L: 5.1, W: 1.98, wr: 0.35, wx: [1.0, 4.1], cpl: 0.05, posts: [1.25, 2.65],
    low: [[0, 0.38], [0, 0.95], [0.05, 1.05], [0.15, 1.1], [3.7, 1.1], [4.3, 1.0], [4.95, 0.9], [5.1, 0.72], [5.1, 0.38]],
    gh: [[0.1, 1.1], [0.2, 1.78], [3.4, 1.8], [4.35, 1.1]] },
];
// share of each body type on the street, and realistic paint colours with how common they are
export const CAR_MIX = [0.3, 0.15, 0.3, 0.12, 0.13];
export const CAR_COLORS = [['#ecebe7', 24], ['#141517', 19], ['#5a5f66', 16], ['#b9bdc1', 14], ['#1e3252', 7], ['#2f5f8f', 4], ['#8c1b1b', 8], ['#3a4a3e', 3], ['#cfc6b2', 3], ['#7a2a3a', 2]];

function clipPoly(poly, a, b, c) { // keep a*x + b*y + c >= 0
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = a * p[0] + b * p[1] + c, fq = a * q[0] + b * q[1] + c;
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
function insetPoly(poly, d) { // convex polygon, counter-clockwise
  let out = poly;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], ex = q[0] - p[0], ey = q[1] - p[1], L = Math.hypot(ex, ey);
    const nx = -ey / L, ny = ex / L; // inward for CCW
    out = clipPoly(out, nx, ny, -(nx * p[0] + ny * p[1]) - d);
    if (out.length < 3) return [];
  }
  return out;
}
const ccwPoly = (poly) => { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a < 0 ? poly.slice().reverse() : poly; };
function polyGeo(pts, toXYZ) { // flat polygon in profile coords, mapped onto the car surface
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) { const v = toXYZ(pos.getX(i), pos.getY(i)); pos.setXYZ(i, v[0], v[1], v[2]); }
  g.computeVertexNormals();
  return g;
}
function quadGeo(a, b, c, d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.computeVertexNormals();
  return g;
}
function smooth(g) {
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4); m.computeVertexNormals(); return m;
}

export function carModels() {
  return CAR_TYPES.map((T) => {
    const { L, W } = T, paintP = [], gloss = [], trim = [], metal = [];
    const hb = T.gh[0][1], top = T.gh[1][1];
    const hw = (y) => W / 2 - 0.07 - Math.max(0, y - hb) * 0.36; // half width of the cabin (tumblehome)
    // lower body: side profile with rounded edges, pinched in at the nose and tail
    const bottom = T.low[0][1], B = 0.1;
    const P = T.low.map(([x, y]) => new THREE.Vector2(B + (x * (L - 2 * B)) / L, y === bottom ? y + B : y - B));
    const shape = new THREE.Shape(); shape.moveTo(P[0].x, P[0].y); shape.splineThru(P.slice(1, -1)); shape.lineTo(P[P.length - 1].x, P[P.length - 1].y); shape.lineTo(P[0].x, P[0].y);
    let body = new THREE.ExtrudeGeometry(shape, { depth: W - 2 * B, bevelEnabled: true, bevelThickness: B, bevelSize: B, bevelSegments: 4, curveSegments: 14, steps: 1 });
    body.translate(0, 0, -(W - 2 * B) / 2);
    { const pos = body.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), e = Math.max(0, 0.7 - Math.min(x, L - x)) / 0.7;
        pos.setZ(i, pos.getZ(i) * (1 - 0.14 * e * e) * (y < bottom + 0.08 ? 0.97 : 1));
      } }
    paintP.push(smooth(body));
    // cabin: straight-sided greenhouse leaning inward, painted; the glass sits on it
    const gh = ccwPoly(T.gh);
    // Rounded: the outline is bevelled (pillars and roof edges curve over like pressed steel, not a box), then
    // stretched to the cabin's width at each height. The bevel grows the outline, so start from an inset one.
    const CB = 0.06, ghIn = insetPoly(gh, CB);
    let cab = new THREE.ExtrudeGeometry(new THREE.Shape(ghIn.map(([x, y]) => new THREE.Vector2(x, y))), { depth: 1, bevelEnabled: true, bevelThickness: 0.06, bevelSize: CB, bevelSegments: 3, curveSegments: 4 });
    { const pos = cab.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, ((pos.getZ(i) + 0.06) / 1.12 - 0.5) * 2 * hw(pos.getY(i))); }
    paintP.push(smooth(cab));
    // side windows: the cabin side inset, cut by the pillars
    let dlo = insetPoly(gh, 0.065);
    dlo = clipPoly(dlo, 0, 1, -(hb + 0.05));
    dlo = clipPoly(dlo, 1, 0, -(T.gh[0][0] + T.cpl));
    const cuts = [-Infinity, ...T.posts, Infinity];
    for (let k = 0; k + 1 < cuts.length; k++) {
      let piece = dlo;
      if (cuts[k] > -Infinity) piece = clipPoly(piece, 1, 0, -(cuts[k] + 0.06));
      if (cuts[k + 1] < Infinity) piece = clipPoly(piece, -1, 0, cuts[k + 1] - 0.06);
      if (piece.length < 3) continue;
      for (const s of [1, -1]) gloss.push(polyGeo(piece, (x, y) => [x, y, s * (hw(y) + 0.004)]));
      // window trim line
    }
    // windshield and rear window: quads on the sloped faces, inset from the pillars
    const face = (p, q, inset) => {
      const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
      let nx = uy, ny = -ux; const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, cx = gh.reduce((s, v) => s + v[0], 0) / gh.length, cy = gh.reduce((s, v) => s + v[1], 0) / gh.length;
      if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
      const a = [p[0] + ux * 0.05 + nx * 0.005, p[1] + uy * 0.05 + ny * 0.005], b = [q[0] - ux * 0.05 + nx * 0.005, q[1] - uy * 0.05 + ny * 0.005];
      const wa = hw(a[1]) - inset, wb = hw(b[1]) - inset;
      gloss.push(quadGeo([a[0], a[1], -wa], [b[0], b[1], -wb], [b[0], b[1], wb], [a[0], a[1], wa]));
    };
    face(T.gh[0], T.gh[1], 0.07); // rear window
    face(T.gh[3], T.gh[2], 0.06); // windshield
    // pickup bed: a dark open tub behind the cab
    if (T.bed) {
      const yb = T.low[3][1] + 0.002;
      trim.push(quadGeo([T.bed[0], yb, -W / 2 + 0.12], [T.bed[1], yb, -W / 2 + 0.12], [T.bed[1], yb, W / 2 - 0.12], [T.bed[0], yb, W / 2 - 0.12]));
    }
    // wheels: tyre, dark wheel arch, alloy rim with spokes and a centre cap
    for (const x of T.wx) for (const s of [1, -1]) {
      const r = T.wr, zf = s * (W / 2 + 0.02);
      trim.push(at(new THREE.CircleGeometry(r + 0.08, 24, 0, Math.PI), x, r, s * (W / 2 + 0.003), 0, s > 0 ? 0 : Math.PI));
      trim.push(at(new THREE.CylinderGeometry(r, r, 0.24, 24), x, r, zf - s * 0.12, Math.PI / 2));
      trim.push(at(new THREE.TorusGeometry(r - 0.03, 0.035, 6, 24), x, r, zf, 0, 0));
      metal.push(at(new THREE.CircleGeometry(r * 0.66, 24), x, r, zf + s * 0.004, 0, s > 0 ? 0 : Math.PI));
      trim.push(at(new THREE.RingGeometry(r * 0.2, r * 0.5, 20), x, r, zf + s * 0.007, 0, s > 0 ? 0 : Math.PI));
      for (let k = 0; k < 5; k++) metal.push(at(new THREE.BoxGeometry(0.045, r * 0.42, 0.01).translate(0, r * 0.33, 0), x, r, zf + s * 0.01, 0, 0, (k / 5) * Math.PI * 2 + x));
      metal.push(at(new THREE.CircleGeometry(r * 0.16, 12), x, r, zf + s * 0.012, 0, s > 0 ? 0 : Math.PI));
    }
    // door shut lines and handles, rocker panel
    const doorX = [T.gh[T.gh.length - 1][0] - 0.05, ...T.posts.slice(-1), T.posts.length > 1 ? T.posts[0] + 0.15 : T.gh[0][0] + T.cpl + 0.12];
    for (const s of [1, -1]) {
      for (const x of doorX) trim.push(at(new THREE.PlaneGeometry(0.014, hb - bottom - 0.2), x, (hb + bottom) / 2 + 0.02, s * (W / 2 + 0.002), 0, s > 0 ? 0 : Math.PI));
      for (const x of doorX.slice(1)) metal.push(at(new THREE.BoxGeometry(0.2, 0.035, 0.03), x + 0.22, hb - 0.16, s * (W / 2 + 0.005)));
      trim.push(at(new THREE.BoxGeometry(T.wx[1] - T.wx[0] - 2 * T.wr - 0.2, 0.1, 0.03), (T.wx[0] + T.wx[1]) / 2, bottom + 0.05, s * (W / 2 - 0.03)));
      // side mirror on an arm
      const mx = T.gh[3][0] - 0.12;
      paintP.push(at(new THREE.BoxGeometry(0.12, 0.13, 0.2).translate(0, 0, s * 0.1), mx, hb + 0.07, s * (W / 2 - 0.02)));
      gloss.push(at(new THREE.PlaneGeometry(0.1, 0.11), mx - 0.061, hb + 0.07, s * (W / 2 + 0.08), 0, -Math.PI / 2));
    }
    // front: grille, headlights, plate; rear: tail lights, plate
    const yF = T.low[T.low.length - 2][1], yR = T.low[2][1] - 0.05;
    trim.push(at(new THREE.BoxGeometry(0.06, 0.15, W * 0.42), L - 0.01, yF - 0.07, 0));
    for (const s of [1, -1]) { // dark lamp housings, so the lenses read on any paint colour
      trim.push(at(new THREE.BoxGeometry(0.06, 0.16, 0.5), L - 0.04, yF + 0.1, s * (W / 2 - 0.33)));
      trim.push(at(new THREE.BoxGeometry(0.06, 0.17, 0.52), 0.04, yR, s * (W / 2 - 0.32)));
    }
    trim.push(at(new THREE.BoxGeometry(0.08, 0.12, W * 0.86), L - 0.02, bottom + 0.06, 0));
    trim.push(at(new THREE.BoxGeometry(0.08, 0.12, W * 0.86), 0.02, bottom + 0.06, 0));
    for (const s of [1, -1]) {
      gloss.push(at(new THREE.BoxGeometry(0.06, 0.1, 0.42), L - 0.025, yF + 0.1, s * (W / 2 - 0.35)));
      gloss.push(at(new THREE.BoxGeometry(0.06, 0.12, 0.46), 0.025, yR, s * (W / 2 - 0.33)));
    }
    gloss.push(at(new THREE.BoxGeometry(0.03, 0.12, 0.5), L + 0.025, bottom + 0.2, 0));
    gloss.push(at(new THREE.BoxGeometry(0.03, 0.12, 0.5), -0.025, yR - 0.24, 0));
    // colours for the fixed parts: glass, lamps, plates
    const glossC = gloss.map((g, i) => paint(g, '#0b1015'));
    let gi = glossC.length - 6; // last six: 2 headlights, 2 tail lights x side pairs, plates
    const lampCols = ['#f2f5f7', '#b3161a', '#f2f5f7', '#b3161a', '#e9e7dc', '#e9e7dc'];
    for (let k = 0; k < 6; k++) glossC[gi + k] = paint(gloss[gi + k], lampCols[k]);
    const shift = (g) => { g.translate(-L / 2, 0, 0); return g; };
    // soft shadow on the road underneath
    const sh = new THREE.PlaneGeometry(L + 0.5, W + 0.5).rotateX(-Math.PI / 2).translate(0, 0.012, 0);
    return {
      name: T.name, L,
      paint: shift(merge(paintP.map((g) => paint(g, '#ffffff')))),
      gloss: shift(merge(glossC)),
      trim: shift(merge(trim.map((g) => paint(g, '#151618')))),
      metal: shift(merge(metal.map((g) => paint(g, '#b8bcc0')))),
      shadow: sh,
    };
  });
}

export function playgroundModel() {
  const parts = [];
  const bar = (x1, y1, z1, x2, y2, z2, col, r = 0.05) => {
    const a = new THREE.Vector3(x1, y1, z1), b = new THREE.Vector3(x2, y2, z2), L = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r, r, L, 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    parts.push(paint(g, col));
  };
  // swing set
  bar(-4, 0, -1, -3.2, 2.4, 0, '#c0392b'); bar(-4, 0, 1, -3.2, 2.4, 0, '#c0392b');
  bar(0.4, 0, -1, -0.4, 2.4, 0, '#c0392b'); bar(0.4, 0, 1, -0.4, 2.4, 0, '#c0392b');
  bar(-3.2, 2.4, 0, -0.4, 2.4, 0, '#c0392b', 0.06);
  for (const x of [-2.6, -1.2]) { bar(x - 0.2, 2.4, 0, x - 0.2, 0.55, 0, '#555', 0.015); bar(x + 0.2, 2.4, 0, x + 0.2, 0.55, 0, '#555', 0.015); parts.push(paint(at(new THREE.BoxGeometry(0.5, 0.05, 0.25), x, 0.53, 0), '#2c3e50')); }
  // tower + slide
  parts.push(paint(at(new THREE.BoxGeometry(1.6, 0.1, 1.6), 3, 1.4, 0), '#e3a72f'));
  for (const [dx, dz] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]]) bar(3 + dx, 0, dz, 3 + dx, 2.6, dz, '#2c7a4b', 0.07);
  parts.push(paint(at(new THREE.ConeGeometry(1.3, 1, 4), 3, 3.1, 0, 0, Math.PI / 4), '#c0392b'));
  const slide = new THREE.BoxGeometry(0.7, 0.06, 3.2); slide.rotateX(0.45); slide.translate(3, 0.75, 2.2);
  parts.push(paint(slide, '#2f86c9'));
  // climbing dome
  const dome = new THREE.IcosahedronGeometry(1.4, 1);
  const pos = dome.attributes.position;
  for (let i = 0; i < pos.count; i += 3) {
    const v = [0, 1, 2].map((k) => new THREE.Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)));
    for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; if (a.y < -0.1 || b.y < -0.1) continue; bar(a.x - 1, a.y, a.z + 4, b.x - 1, b.y, b.z + 4, '#8e44ad', 0.03); }
  }
  // sandbox
  parts.push(paint(at(new THREE.BoxGeometry(3, 0.25, 3), -3, 0.12, 4), '#9a7b55'));
  parts.push(paint(at(new THREE.BoxGeometry(2.7, 0.05, 2.7), -3, 0.24, 4), '#e2cf9a'));
  return merge(parts);
}
