// Free (CC0) low-poly cars, buses and people from models/, when that folder is present (it is downloaded on the
// person's Mac, like textures/). Each model is baked into a few static geometries in the same frame as the
// procedural models: cars and buses face +X with the curb side +Z, people face +Z, feet / wheels at y = 0,
// centred, scaled to real size. Rigged characters are posed on the first frame of an idle/walk clip and baked.
// Until the files arrive (or if any is missing or broken) the procedural models in models.js are used.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const GLB = { car: [], bus: [], person: [] };
export const GLB_ERRORS = []; // file: reason, for diagnosis // kind -> [{ name, type, pose, parts: [[geometry, material]], size }]
let base = null, loading = null;
const TARGET = { car: 4.5, bus: 12, person: 1.72 }; // length (car, bus) or height (person) in metres, when the manifest gives no scale

export function setModelBase(url) { base = url.endsWith('/') ? url : url + '/'; }
function defaultBase() {
  try { if (globalThis.chrome && chrome.runtime && chrome.runtime.getURL) return chrome.runtime.getURL('models/'); } catch (e) { /* not an extension */ }
  return globalThis.WN_MODEL_BASE || null;
}
async function bytesOf(url) {
  try { const r = await fetch(url); if (r.ok) return await r.arrayBuffer(); } catch (e) { /* file:// pages can't fetch */ }
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'arraybuffer';
    x.onload = () => (x.status === 0 || x.status === 200) && x.response ? resolve(x.response) : reject(new Error('missing ' + url));
    x.onerror = () => reject(new Error('missing ' + url)); x.send();
  });
}

const AXES = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
/** Rotation taking the model's (up, forward) to ours: up +Y, forward +X (vehicles) or +Z (people). */
export function axisMatrix(up = '+y', forward = '+z', kind = 'car') {
  const u = new THREE.Vector3(...(AXES[String(up).toLowerCase()] || AXES['+y']));
  const f = new THREE.Vector3(...(AXES[String(forward).toLowerCase()] || AXES['+z']));
  if (Math.abs(u.dot(f)) > 0.5) f.set(...(Math.abs(u.z) > 0.5 ? AXES['+x'] : AXES['+z']));
  const r = new THREE.Vector3().crossVectors(u, f); // model's own third axis
  const src = new THREE.Matrix4().makeBasis(r, u, f); // columns: model right, up, forward (in model space)
  const want = kind === 'person' ? [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
    : [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)]; // forward +X; right = forward x up = -Z
  const dst = new THREE.Matrix4().makeBasis(...want);
  return dst.multiply(src.clone().transpose()); // orthonormal: inverse = transpose
}

/** A plain float, non-indexed geometry with position, normal and uv (meshopt/quantized data expanded). */
function plain(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone(), out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'color']) {
    const a = g.attributes[k]; if (!a) continue;
    const n = a.count, s = a.itemSize, arr = new Float32Array(n * s);
    for (let i = 0; i < n; i++) for (let j = 0; j < s; j++) arr[i * s + j] = a.getComponent(i, j);
    out.setAttribute(k, new THREE.BufferAttribute(arr, s));
  }
  return out;
}

function pickClip(clips, kind) {
  if (!clips || !clips.length || kind !== 'person') return null;
  const by = (re) => clips.find((c) => re.test(c.name));
  return by(/idle|stand/i) || by(/walk/i) || clips[0];
}

/** Bakes a loaded glTF scene into [[geometry, material]] in our frame. */
export function bake(gltf, info) {
  const kind = info.kind, root = gltf.scene;
  const clip = pickClip(gltf.animations, kind);
  if (clip) { const mixer = new THREE.AnimationMixer(root); mixer.clipAction(clip).play(); mixer.update(Math.min(clip.duration * 0.25, 0.3)); }
  root.updateMatrixWorld(true);
  const A = axisMatrix(info.up, info.forward, kind), byMat = new Map(), v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    let g;
    if (o.isSkinnedMesh) { // pose it: skin every vertex (in the mesh's own indexing), then into world space
      o.skeleton.update();
      const src = o.geometry.attributes.position, arr = new Float32Array(src.count * 3);
      for (let i = 0; i < src.count; i++) { v.fromBufferAttribute(src, i); o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld); arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z; }
      const posed = new THREE.BufferGeometry(); posed.setIndex(o.geometry.index);
      posed.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      if (o.geometry.attributes.uv) posed.setAttribute('uv', o.geometry.attributes.uv);
      if (o.geometry.attributes.color) posed.setAttribute('color', o.geometry.attributes.color);
      posed.groups = o.geometry.groups;
      g = plain(posed); g.computeVertexNormals();
    } else { g = plain(o.geometry); g.applyMatrix4(o.matrixWorld); }
    g.applyMatrix4(A);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.length > 1 && o.geometry.groups.length) { // split multi-material meshes by group (non-indexed: same ranges x1)
      for (const gr of o.geometry.groups) {
        const sub = new THREE.BufferGeometry();
        for (const k in g.attributes) { const a = g.attributes[k]; sub.setAttribute(k, new THREE.BufferAttribute(a.array.slice(gr.start * a.itemSize, (gr.start + gr.count) * a.itemSize), a.itemSize)); }
        add(byMat, mats[gr.materialIndex] || mats[0], sub);
      }
    } else add(byMat, mats[0], g);
  });
  if (!byMat.size) return null;
  // size and place: centred, on the ground, scaled to the manifest's scale or a typical size for the kind
  const box = new THREE.Box3(); for (const { geos } of byMat.values()) for (const g of geos) { g.computeBoundingBox(); box.union(g.boundingBox); }
  const sz = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const own = kind === 'person' ? sz.y : sz.x;
  const s = info.scale > 0 ? info.scale : own > 0 ? (info.length || info.height || TARGET[kind] || 1) / own : 1;
  const M = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
  const parts = [];
  for (const { mat, geos } of byMat.values()) {
    const g = merge(geos); g.applyMatrix4(M); g.computeBoundingSphere(); g.computeBoundingBox();
    parts.push([g, material(mat, kind), mat]);
  }
  // Cars get a paint colour per car (like the built-in ones), or every street is the pack's one colour. Taxis stay.
  if (kind === 'car' && !/taxi|police|cab/i.test((info.type || '') + info.file)) {
    const body = pickPaint(parts.map(([g, , m]) => ({ name: (m && m.name) || '', count: g.attributes.position.count, color: m && m.color, map: !!(m && m.map), transparent: !!(m && m.transparent) })), info.paint);
    if (body >= 0) {
      const paint = parts[body][1].clone();
      paint.color = new THREE.Color(1, 1, 1); paint.userData = Object.assign({}, paint.userData, { tint: true });
      paint.roughness = Math.min(paint.roughness, 0.35); paint.metalness = Math.max(paint.metalness || 0, 0.15);
      parts[body][1] = paint;
    }
  }
  for (const p of parts) { p.length = 2; p[0].userData.lo = far(p[0], kind); }
  return { name: info.file, type: info.type || '', pose: info.pose || '', weight: info.weight > 0 ? +info.weight : 1, parts, size: [sz.x * s, sz.y * s, sz.z * s] };
}
// Which material of a car is its paint: the manifest's "paint" (a material name, or false for none), else one named
// like a body, else the biggest that isn't glass, lights, tyres or trim (packs share a grey wheel/bumper material
// that can outsize the body), preferring colour-named ones. A textured material is a palette atlas covering the
// whole car (windows and tyres too), so it is never painted. Returns the index or -1. parts: {name, count, color, map, transparent}
export function pickPaint(parts, paint) {
  if (paint === false) return -1;
  let i = typeof paint === 'string' ? parts.findIndex((p) => p.name === paint) : -1;
  if (i < 0) {
    const NOT = /glass|window|windshield|(head|tail|brake|fog|rear|front|signal)_?lights?|\blights?\b|lamp|tire|tyre|wheel|rim|hub|black|grey|gray|silver|chrome|metal|steel|trim|bumper|interior|plate|grill|mirror|atlas/i;
    const COL = /red|blue|white|yellow|green|orange|purple|pink|beige|brown|cream|paint|body/i;
    const lum = (c) => (c ? c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722 : 0.5);
    i = parts.findIndex((p) => /body|paint|main|car_?colou?r|exterior/i.test(p.name));
    if (i < 0) {
      const ok = parts.map((p, k) => k).filter((k) => !NOT.test(parts[k].name) && !parts[k].transparent && lum(parts[k].color) >= 0.06);
      ok.sort((a, b) => (COL.test(parts[b].name) - COL.test(parts[a].name)) || parts[b].count - parts[a].count);
      i = ok.length ? ok[0] : -1;
    }
  }
  return i >= 0 && !parts[i].map ? i : -1;
}
function add(byMat, mat, g) {
  const k = mat ? mat.uuid : 'none';
  if (!byMat.has(k)) byMat.set(k, { mat, geos: [] });
  byMat.get(k).geos.push(g);
}
function merge(geos) {
  if (geos.length === 1) return geos[0];
  const keys = Object.keys(geos[0].attributes).filter((k) => geos.every((g) => g.attributes[k]));
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const k of keys) {
    const s = geos[0].attributes[k].itemSize, arr = new Float32Array(n * s);
    let o = 0; for (const g of geos) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
    out.setAttribute(k, new THREE.BufferAttribute(arr, s));
  }
  return out;
}
const matCache = new Map();
function material(m, kind) {
  if (!m) return new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.8 });
  if (matCache.has(m.uuid)) return matCache.get(m.uuid);
  const out = m.isMeshStandardMaterial ? m : new THREE.MeshStandardMaterial({ color: m.color || 0x888888, map: m.map || null, roughness: 0.7 });
  out.side = THREE.FrontSide; out.vertexColors = false;
  if (out.map) out.map.anisotropy = 8;
  if (kind !== 'person' && out.metalness < 0.05) out.roughness = Math.min(out.roughness, 0.45); // a bit of paint gloss
  out.envMapIntensity = kind === 'person' ? 0.6 : 1.1;
  matCache.set(m.uuid, out);
  return out;
}

// A far-away version of a part (past ~70 m a scanned person is a few dozen pixels tall): the same vertices, so the
// texture and colours stay put and nothing visibly changes at the switch, with ~1/10 of the triangles.
function far(g, kind) {
  try {
    if (!MeshoptSimplifier.supported) return null;
    const w = mergeVertices(g.clone().deleteAttribute('normal'), 1e-4); w.computeVertexNormals();
    const idx = new Uint32Array(w.index.array), pos = w.attributes.position.array;
    const tris = idx.length / 3; if (tris < 300) return null;
    const want = Math.max(150, Math.round(tris * (kind === 'person' ? 0.08 : 0.12))) * 3;
    let [out] = MeshoptSimplifier.simplify(idx, pos, 3, want, 0.02, []);
    if (out.length > want * 2) [out] = [MeshoptSimplifier.simplifySloppy(idx, pos, 3, null, want, 0.05)[0]];
    if (!out.length || out.length >= idx.length * 0.7) return null;
    w.setIndex(new THREE.BufferAttribute(out, 1)); w.computeBoundingSphere(); w.computeBoundingBox();
    return w;
  } catch (e) { return null; }
}

/** Loads every model listed in models/manifest.json. Resolves to the number loaded (0 if none). */
export function loadModels() {
  if (loading) return loading;
  const b = base || defaultBase();
  if (!b) return (loading = Promise.resolve(0));
  loading = (async () => {
    let man;
    try { man = JSON.parse(new TextDecoder().decode(await bytesOf(b + 'manifest.json'))); } catch (e) { return 0; }
    const list = Array.isArray(man) ? man : man.models || [];
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    try { await MeshoptSimplifier.ready; } catch (_) { /* far versions are optional */ }
    await Promise.all(list.filter((m) => m && m.file && GLB[m.kind]).map(async (info) => {
      try {
        const gltf = await loader.parseAsync(await bytesOf(b + info.file), b);
        const model = bake(gltf, info);
        if (model) GLB[info.kind].push(model);
      } catch (e) { GLB_ERRORS.push(info.file + ': ' + (e && e.message || e)); /* keep the procedural ones */ }
    }));
    for (const k in GLB) GLB[k].sort((p, q) => (p.name < q.name ? -1 : 1)); // same order every time, whatever loads first
    return GLB.car.length + GLB.bus.length + GLB.person.length;
  })();
  return loading;
}
