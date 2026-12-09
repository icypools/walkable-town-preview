// Photo-scanned PBR materials (CC0, Poly Haven) bundled in textures/. Loaded once; until they arrive (or if they
// are missing) the procedural materials in pbr.js are used instead.
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export const PHOTO = new Map();   // material kind -> { map, normalMap, roughnessMap, size }
export let skyHDR = null;         // equirect DataTexture, if the HDRI loaded
let base = null, loading = null;

/** Where textures/ lives: the extension, or a folder next to the test page. */
export function setTextureBase(url) { base = url.endsWith('/') ? url : url + '/'; }
function defaultBase() {
  try { if (globalThis.chrome && chrome.runtime && chrome.runtime.getURL) return chrome.runtime.getURL('textures/'); } catch (e) { /* not an extension */ }
  return globalThis.WN_TEXTURE_BASE || null;
}

async function blobOf(url) {
  try { const r = await fetch(url); if (r.ok) return await r.blob(); } catch (e) { /* file:// pages can't fetch */ }
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'blob';
    x.onload = () => (x.status === 0 || x.status === 200) && x.response ? resolve(x.response) : reject(new Error('missing ' + url));
    x.onerror = () => reject(new Error('missing ' + url)); x.send();
  });
}
async function bitmap(url) {
  const u = URL.createObjectURL(await blobOf(url)), img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('bad image ' + url)); img.src = u; });
  URL.revokeObjectURL(u);
  return img;
}

/**
 * Walls that take a per-building colour (stucco, clapboard...) need a near-white albedo: keep the photo's light and
 * shade but drop its own colour, normalised to a bright mean, so the vertex colour decides the paint.
 */
function whiten(bmp, target = 0.86) {
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d');
  g.drawImage(bmp, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  let sum = 0; const n = d.length / 4, L = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255; sum += L[i]; }
  const mean = sum / n || 0.5;
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, target + (L[i] - mean) * 1.1) * 255; // keep the photo's contrast around a bright mean
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}

const ROT90 = new Set(['clapboard']); // source photo has vertical boards
function tex(src, size, srgb, rot) {
  const t = new THREE.Texture(src);
  if (rot) { t.rotation = Math.PI / 2; size = [size[1], size[0]]; }
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; // keeps paving crisp at grazing angles
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(1 / size[0], 1 / size[1]); t.needsUpdate = true;
  return t;
}

/** Loads every material listed in textures/manifest.json. Resolves to the number loaded (0 if none). */
export function loadPhotos(tinted) {
  if (loading) return loading;
  const b = base || defaultBase();
  if (!b) return (loading = Promise.resolve(0));
  loading = (async () => {
    let man;
    try { man = JSON.parse(await (await blobOf(b + 'manifest.json')).text()); } catch (e) { return 0; }
    const jobs = Object.entries(man).filter(([k]) => k !== 'sky').map(async ([kind, info]) => {
      try {
        const size = info.size && info.size[0] > 0 ? info.size : [2, 2];
        const [d, nm, r] = await Promise.all(['diff', 'nor', 'rough'].map((m) => bitmap(`${b}${kind}_${m}.jpg`)));
        const rot = info.rotate === 90 || (info.rotate == null && ROT90.has(kind));
        PHOTO.set(kind, { map: tex(tinted.has(kind) ? whiten(d) : d, size, true, rot), normalMap: tex(nm, size, false, rot), roughnessMap: tex(r, size, false, rot), size, photo: true });
      } catch (e) { /* keep the procedural one */ }
    });
    if (man.sky) jobs.push(new Promise((res) => new RGBELoader().load(b + 'sky_1k.hdr', (t) => { skyHDR = t; res(); }, undefined, () => res())));
    await Promise.all(jobs);
    return PHOTO.size;
  })();
  return loading;
}
