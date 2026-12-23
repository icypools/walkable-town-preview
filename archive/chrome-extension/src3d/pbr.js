// Procedural PBR materials: color, relief (normal map from a height field) and roughness, generated at
// runtime so the extension ships no image files. All textures tile seamlessly; UVs are in meters.
import * as THREE from 'three';
import { PHOTO } from './photo.js';

// ---------- seamless noise ----------
function hash2(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
function vnoise(x, y, period, s) { // value noise on a lattice that wraps every `period` cells
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const w = (v) => ((v % period) + period) % period;
  const a = hash2(w(xi), w(yi), s), b = hash2(w(xi + 1), w(yi), s), c = hash2(w(xi), w(yi + 1), s), d = hash2(w(xi + 1), w(yi + 1), s);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** fbm over a unit square tile: u,v in [0,1). */
function fbm(u, v, base, oct, s) {
  let f = 0, amp = 0.5, p = base;
  for (let o = 0; o < oct; o++) { f += amp * vnoise(u * p, v * p, p, s + o * 17); amp *= 0.5; p *= 2; }
  return f;
}
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
const hexRGB = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

/**
 * Generic texture builder. fn(u, v, px, py) returns [r,g,b, height, roughness] (0..1, color in sRGB).
 * Returns {map, normalMap, roughnessMap, size} where size = meters covered by one tile [w, h].
 */
function build(res, sizeM, strength, fn, resY = res) {
  const n = res * resY, col = new Uint8Array(n * 4), hgt = new Float32Array(n), rough = new Uint8Array(n * 4);
  for (let y = 0; y < resY; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x, o = fn(x / res, y / resY, x, y);
    col[i * 4] = clamp(o[0]) * 255; col[i * 4 + 1] = clamp(o[1]) * 255; col[i * 4 + 2] = clamp(o[2]) * 255; col[i * 4 + 3] = 255;
    hgt[i] = o[3]; rough[i * 4 + 1] = clamp(o[4]) * 255; rough[i * 4 + 3] = 255;
  }
  const nrm = new Uint8Array(n * 4), k = strength * res / 256;
  for (let y = 0; y < resY; y++) for (let x = 0; x < res; x++) {
    const H = (xx, yy) => hgt[((yy + resY) % resY) * res + ((xx + res) % res)];
    let nx = (H(x - 1, y) - H(x + 1, y)) * k, ny = (H(x, y + 1) - H(x, y - 1)) * k, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * res + x) * 4;
    nrm[i] = (nx * 0.5 + 0.5) * 255; nrm[i + 1] = (ny * 0.5 + 0.5) * 255; nrm[i + 2] = (nz * 0.5 + 0.5) * 255; nrm[i + 3] = 255;
  }
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, res, resY, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8; t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(1 / sizeM[0], 1 / sizeM[1]); t.needsUpdate = true; return t;
  };
  return { map: tex(col, true), normalMap: tex(nrm), roughnessMap: tex(rough), size: sizeM };
}

// ---------- walls ----------
const BRICK = {
  red: ['#8f3d2c', '#9c4632', '#a24f36', '#7f3527', '#b05a3e', '#8a4a38'],
  brown: ['#6e4535', '#7a4c3a', '#5f3b2e', '#86563f', '#6b4a3c'],
  stock: ['#c9b27f', '#bfa676', '#d1bc8c', '#a99267', '#b8a07a', '#8f7d5c'], // London stock: yellow-grey
  dark: ['#4a3029', '#5a3a30', '#3f2a24', '#62443a'],
  orange: ['#b86a45', '#c47750', '#a95e3e', '#cf8458'],
  white: ['#e9e5dc', '#efebe2', '#e2ddd2'], // painted brick
};
/** bond: 'running' | 'flemish' | 'stack' */
function brick(palette, bond, seed, mortar = '#c9c2b4') {
  const W = 1.72, Hm = 1.2, bw = 0.215, bh = 0.065, mj = 0.01, ch = bh + mj; // meters
  const pal = BRICK[palette].map(hexRGB), mc = hexRGB(mortar), r = rng(seed);
  const cache = new Map();
  const brickCol = (row, idx) => { const k = row * 97 + idx; if (!cache.has(k)) { const c = pal[Math.floor(r() * pal.length)], j = 0.88 + r() * 0.22; cache.set(k, [c[0] * j, c[1] * j, c[2] * j, r()]); } return cache.get(k); };
  return build(512, [W, Hm], 3.2, (u, v) => {
    const x = u * W, y = v * Hm, row = Math.floor(y / ch), yy = y - row * ch;
    let idx, xx, len;
    if (bond === 'flemish') { // alternate stretcher (0.215) and header (0.1025)
      const unit = bw + 0.1025 + 2 * mj, off = row % 2 ? unit / 2 : 0, p = ((x + off) % W + W) % W, k = Math.floor(p / unit), q = p - k * unit;
      if (q < bw + mj) { idx = k * 2; xx = q; len = bw; } else { idx = k * 2 + 1; xx = q - bw - mj; len = 0.1025; }
    } else {
      const off = bond === 'stack' ? 0 : row % 2 ? (bw + mj) / 2 : 0, p = ((x + off) % W + W) % W; idx = Math.floor(p / (bw + mj)); xx = p - idx * (bw + mj); len = bw;
    }
    const n = fbm(u, v, 32, 3, seed) - 0.5, fine = fbm(u, v, 128, 2, seed + 5) - 0.5;
    const inMortar = yy > bh || xx > len;
    if (inMortar) { const g = 0.95 + n * 0.2 + fine * 0.15; return [mc[0] * g, mc[1] * g, mc[2] * g, 0.15 + fine * 0.1, 0.95]; }
    const c = brickCol(row, idx), header = bond === 'flemish' && idx % 2 === 1 ? 0.78 : 1;
    const edge = Math.min(xx, len - xx, yy, bh - yy), bevel = clamp(edge / 0.008);
    const g = (1 + n * 0.25 + fine * 0.2) * header;
    const chip = fine > 0.33 ? -0.25 : 0;
    return [c[0] * g, c[1] * g, c[2] * g, 0.55 + bevel * 0.4 + n * 0.15 + chip, 0.78 + c[3] * 0.15];
  });
}
function stucco(seed, rough = 1) {
  return build(512, [3, 3], 1.4 * rough, (u, v) => {
    const n = fbm(u, v, 8, 5, seed), f = fbm(u, v, 96, 2, seed + 3);
    const g = 0.9 + (n - 0.5) * 0.12 + (f - 0.5) * 0.06 * rough;
    return [g, g, g * 0.985, n * 0.6 + f * 0.4 * rough, 0.92];
  });
}
function adobe(seed) {
  return build(512, [4, 4], 3.5, (u, v) => {
    const n = fbm(u, v, 5, 5, seed), f = fbm(u, v, 64, 3, seed + 9), straw = hash2(Math.floor(u * 400), Math.floor(v * 800), seed) > 0.985 ? 0.08 : 0;
    const g = 0.88 + (n - 0.5) * 0.18 + (f - 0.5) * 0.1 + straw;
    return [g, g * 0.97, g * 0.93, n * 0.8 + f * 0.5, 0.95];
  });
}
/** Dressed stone: ashlar blocks (bw x bh meters), joints, per-block tone; `rustic` adds deep V grooves. */
function stone(seed, bw = 0.9, bh = 0.45, rustic = false) {
  const W = bw * 4, Hm = bh * 4, r = rng(seed), tones = Array.from({ length: 64 }, () => 0.9 + r() * 0.14);
  return build(512, [W, Hm], rustic ? 5 : 1.6, (u, v) => {
    const x = u * W, y = v * Hm, row = Math.floor(y / bh), off = row % 2 ? bw / 2 : 0, p = ((x + off) % W + W) % W, col = Math.floor(p / bw);
    const xx = p - col * bw, yy = y - row * bh;
    const n = fbm(u, v, 16, 4, seed), f = fbm(u, v, 128, 2, seed + 1);
    let h, g = tones[(row * 7 + col) % 64] * (0.95 + (n - 0.5) * 0.12 + (f - 0.5) * 0.08);
    if (rustic) { const ey = Math.min(yy, bh - yy), ex = Math.min(xx, bw - xx); h = clamp(ey / 0.05) * (row % 2 || true ? clamp(ex / 0.03 + 0.4) : 1); if (ey < 0.012) g *= 0.7; }
    else { const e = Math.min(yy, bh - yy, xx, bw - xx); h = e < 0.006 ? 0.2 : 0.6; if (e < 0.006) g *= 0.82; }
    return [g, g * 0.985, g * 0.95, h + n * 0.2 + f * 0.1, 0.85];
  });
}
function clapboard(seed, exposure = 0.12) {
  return build(512, [2, exposure * 10], 4, (u, v) => {
    const y = v * exposure * 10, t = (y % exposure) / exposure, grain = fbm(u * 0.2, v, 64, 3, seed) - 0.5;
    const shadow = t > 0.93 ? 0.55 : 1, g = (0.93 + grain * 0.06) * shadow;
    return [g, g, g * 0.98, t * 0.8 + grain * 0.05, 0.7];
  });
}
function fishscale(seed) { // Queen Anne decorative shingles
  const sw = 0.15, sh = 0.13;
  return build(512, [sw * 8, sh * 8], 4, (u, v) => {
    const x = u * sw * 8, y = v * sh * 8, row = Math.floor(y / sh), off = row % 2 ? sw / 2 : 0, p = ((x + off) % (sw * 8)), col = Math.floor(p / sw);
    const lx = (p - col * sw) / sw - 0.5, ly = (y - row * sh) / sh; // ly 0 top -> 1 bottom
    const inside = lx * lx + Math.max(0, ly - 0.45) ** 2 * 3 < 0.25;
    const g = (inside ? 0.92 : 0.6) * (0.95 + hash2(row, col, seed) * 0.1);
    return [g, g, g, inside ? ly * 0.7 : 0, 0.8];
  });
}
function cedar(seed) { // cedar shakes: wide, long, with strong vertical grain and soft shadow lines
  const r = rng(seed), rows = 6, exp = 0.2, widths = [];
  for (let i = 0; i < rows; i++) { const ws = []; let x = 0; while (x < 1) { const w = 0.12 + r() * 0.2; ws.push([x, Math.min(1, x + w), 0.85 + r() * 0.3, r() * 100]); x += w; } widths.push(ws); }
  return build(512, [1.2, exp * rows], 3, (u, v) => {
    const row = Math.floor(v * rows), t = v * rows - row, sh = widths[row].find((q) => u >= q[0] && u < q[1]) || widths[row][0];
    const gap = Math.min(u - sh[0], sh[1] - u) < 0.003, grain = Math.sin((u * 900 + sh[3]) + fbm(u, v, 16, 3, seed) * 20) * 0.5 + 0.5;
    const g = (gap ? 0.45 : sh[2] * (0.88 + grain * 0.14)) * (t > 0.9 ? 0.72 : 1);
    return [g * 0.86, g * 0.8, g * 0.72, gap ? 0 : t * 0.5 + grain * 0.08, 0.9];
  });
}
function halfTimber(seed) { // one floor tall (3.3 m), 2.4 m wide; tint applies to the infill only via vertex color, so keep timber dark
  return build(512, [2.4, 3.3], 3, (u, v) => {
    const x = u * 2.4, y = v * 3.3, n = fbm(u, v, 8, 4, seed), f = fbm(u * 0.3, v, 48, 3, seed + 2);
    const post = (x % 0.8) < 0.16, rail = y < 0.18 || y > 3.12 || Math.abs(y - 1.0) < 0.08;
    const lx = (x % 0.8) / 0.8, brace = Math.floor(x / 0.8) % 3 === 1 && Math.abs(lx - clamp((y - 1.08) / 2.04)) < 0.09 && y > 1.08 && y < 3.12;
    if (post || rail || brace) { const g = 0.2 + f * 0.12; return [g * 1.1, g * 0.85, g * 0.65, 0.85 + f * 0.2, 0.85]; }
    const g = 0.93 + (n - 0.5) * 0.1; return [g, g, g * 0.96, 0.3 + n * 0.3, 0.95];
  });
}
function panel(seed, pw = 1.2, ph = 2.4) {
  return build(512, [pw * 2, ph], 2.2, (u, v) => {
    const x = u * pw * 2, y = v * ph, j = Math.min(x % pw, pw - (x % pw), y, ph - y) < 0.012;
    const n = fbm(u, v, 8, 3, seed), g = j ? 0.55 : 0.9 + (n - 0.5) * 0.06 + (hash2(Math.floor(x / pw), 0, seed) - 0.5) * 0.04;
    return [g, g, g, j ? 0 : 0.5, 0.55];
  });
}
function terracotta(seed) { // Art Deco glazed blocks
  return build(512, [2.4, 1.2], 1.5, (u, v) => {
    const x = u * 2.4, y = v * 1.2, j = (y % 0.3) < 0.008 || (x % 0.6) < 0.008, n = fbm(u, v, 16, 3, seed);
    const g = j ? 0.7 : 0.93 + (n - 0.5) * 0.06; return [g, g * 0.98, g * 0.94, j ? 0.1 : 0.6, 0.45];
  });
}

// ---------- roofs ----------
function slate(seed, color = '#4c535b') {
  const c = hexRGB(color), r = rng(seed), tones = Array.from({ length: 128 }, () => 0.8 + r() * 0.35);
  return build(512, [1.8, 1.2], 4, (u, v) => {
    const x = u * 1.8, y = v * 1.2, row = Math.floor(y / 0.2), t = (y % 0.2) / 0.2, off = row % 2 ? 0.15 : 0, col = Math.floor(((x + off) % 1.8) / 0.3);
    const gap = (((x + off) % 1.8) % 0.3) < 0.006, g = gap ? 0.4 : tones[(row * 7 + col) % 128] * (0.95 + (fbm(u, v, 64, 2, seed) - 0.5) * 0.15);
    return [c[0] * g, c[1] * g, c[2] * g, gap ? 0 : t * 0.9, 0.55];
  });
}
function clayTile(seed, color = '#b5532f') {
  const c = hexRGB(color), r = rng(seed), tones = Array.from({ length: 128 }, () => 0.8 + r() * 0.35);
  return build(512, [1.32, 1.2], 6, (u, v) => {
    const x = u * 1.32, y = v * 1.2, row = Math.floor(y / 0.3), col = Math.floor(x / 0.22), lx = (x % 0.22) / 0.22, t = (y % 0.3) / 0.3;
    const curve = Math.sin(lx * Math.PI), over = col % 2 ? 1 : 0.55;
    const g = tones[(row * 11 + col) % 128] * (0.75 + curve * 0.3) * (t > 0.9 ? 0.6 : 1) * (0.95 + (fbm(u, v, 32, 3, seed) - 0.5) * 0.2);
    return [c[0] * g, c[1] * g, c[2] * g, curve * over + t * 0.3, 0.75];
  });
}
function asphaltShingle(seed, color = '#5b5650') {
  const c = hexRGB(color);
  return build(512, [1.32, 0.84], 3, (u, v) => {
    const x = u * 1.32, y = v * 0.84, row = Math.floor(y / 0.14), t = (y % 0.14) / 0.14, off = row % 2 ? 0.165 : 0;
    const slot = (((x + off) % 0.33) < 0.008) && t > 0.45, grit = hash2(Math.floor(u * 512), Math.floor(v * 512), seed);
    const g = (slot ? 0.4 : 0.85 + grit * 0.3) * (t > 0.92 ? 0.65 : 1) * (0.9 + hash2(row, Math.floor((x + off) / 0.33), seed) * 0.2);
    return [c[0] * g, c[1] * g, c[2] * g, slot ? 0 : t * 0.7 + grit * 0.1, 0.95];
  });
}
function zinc(seed, color = '#7d8790') {
  const c = hexRGB(color);
  return build(512, [1.8, 1.8], 4, (u, v) => {
    const x = (u * 1.8) % 0.45, seam = x < 0.03 ? 1 - Math.abs(x - 0.015) / 0.015 : 0, n = fbm(u, v, 8, 3, seed);
    const g = 0.95 + (n - 0.5) * 0.12; return [c[0] * g, c[1] * g, c[2] * g, seam, 0.45];
  });
}
function gravel(seed) {
  return build(256, [3, 3], 2, (u, v) => {
    const s = hash2(Math.floor(u * 256), Math.floor(v * 256), seed), n = fbm(u, v, 8, 3, seed);
    const g = 0.42 + s * 0.18 + (n - 0.5) * 0.1; return [g, g, g * 0.98, s * 0.5, 0.95];
  });
}

// ---------- ground ----------
function asphalt(seed, tint = [1, 1, 1]) {
  return build(1024, [6, 6], 1.8, (u, v) => {
    const s = hash2(Math.floor(u * 1024), Math.floor(v * 1024), seed), n = fbm(u, v, 6, 5, seed), stone = s > 0.93 ? 0.18 : s < 0.05 ? -0.08 : 0;
    const crack = Math.abs(fbm(u, v, 3, 4, seed + 7) - 0.5) < 0.0025 && n > 0.55 ? -0.05 : 0;
    const g = 0.27 + (n - 0.5) * 0.09 + stone + crack + s * 0.04;
    return [g * tint[0], g * tint[1], g * tint[2], 0.5 + s * 0.4 + crack * 2, 0.88];
  });
}
function greenPaint(seed) { // thermoplastic green bike-lane paint, worn where wheels run
  return build(1024, [6, 6], 1.2, (u, v) => {
    const s = hash2(Math.floor(u * 1024), Math.floor(v * 1024), seed), n = fbm(u, v, 6, 5, seed + 4), wear = fbm(u, v, 24, 3, seed + 9);
    if (wear > 0.68 && s > 0.4) { const g = 0.28 + s * 0.05; return [g, g, g, 0.5 + s * 0.3, 0.9]; }
    const k = 0.92 + (n - 0.5) * 0.14 + (s - 0.5) * 0.06; return [0.2 * k, 0.48 * k, 0.29 * k, 0.6 + s * 0.15, 0.6];
  });
}
function concreteSlabs(seed) {
  return build(1024, [6, 6], 2, (u, v) => {
    const x = u * 6, y = v * 6, j = (x % 1.5) < 0.012 || (y % 1.5) < 0.012, n = fbm(u, v, 8, 5, seed), s = hash2(Math.floor(u * 1024), Math.floor(v * 1024), seed);
    const tone = 0.95 + (hash2(Math.floor(x / 1.5), Math.floor(y / 1.5), seed) - 0.5) * 0.08;
    const g = j ? 0.5 : (0.72 + (n - 0.5) * 0.1 + (s - 0.5) * 0.05) * tone;
    return [g, g * 0.985, g * 0.96, j ? 0 : 0.6 + s * 0.15, 0.9];
  });
}
function brickPavers(seed) { // herringbone, 0.2 x 0.1 m
  const pal = ['#9a5a43', '#a8644a', '#8c4f3b', '#b2715a', '#7f4a39'].map(hexRGB);
  return build(1024, [3.2, 3.2], 3, (u, v) => {
    const x = u * 3.2 / 0.1, y = v * 3.2 / 0.1, k = Math.floor((x + y) / 2), m = ((x - y) % 4 + 4) % 4;
    const vertical = Math.floor(m) < 2, a = vertical ? Math.floor(x) : Math.floor(y), b = vertical ? (y + (Math.floor(x) % 2)) : (x + (Math.floor(y) % 2));
    const fx = vertical ? x % 1 : y % 1, fy = ((b % 2) + 2) % 2 / 2;
    const edge = Math.min(fx, 1 - fx, fy * 2, 2 - fy * 2) < 0.08;
    const c = pal[Math.floor(hash2(a, Math.floor(b / 2), seed + k) * pal.length)], n = fbm(u, v, 64, 2, seed) - 0.5, g = edge ? 0.55 : 0.95 + n * 0.2;
    return [c[0] * g, c[1] * g, c[2] * g, edge ? 0 : 0.7 + n * 0.2, 0.85];
  });
}
function setts(seed) { // granite cobbles for squares
  return build(1024, [3, 3], 4, (u, v) => {
    const x = u * 3 / 0.12, y = v * 3 / 0.1, row = Math.floor(y), off = row % 2 ? 0.5 : 0, col = Math.floor(x + off);
    const fx = x + off - col, fy = y - row, e = Math.min(fx, 1 - fx, fy, 1 - fy);
    const t = 0.75 + hash2(col, row, seed) * 0.3, n = fbm(u, v, 128, 2, seed) - 0.5, g = e < 0.07 ? 0.35 : t * (0.62 + n * 0.12);
    return [g, g * 0.98, g * 0.95, clamp(e / 0.15) * 0.8 + n * 0.1, 0.75];
  });
}
function grass(seed) {
  return build(1024, [4, 4], 2.5, (u, v) => {
    const s = hash2(Math.floor(u * 1024), Math.floor(v * 1024), seed), n = fbm(u, v, 6, 5, seed), f = fbm(u, v, 48, 2, seed + 3);
    const g = 0.75 + s * 0.35;
    return [(0.25 + (n - 0.5) * 0.12 + f * 0.05) * g, (0.42 + (n - 0.5) * 0.1 + f * 0.06) * g, (0.16 + (n - 0.5) * 0.05) * g, s, 0.95];
  });
}
function rubber(seed) { return build(512, [3, 3], 1, (u, v) => { const s = hash2(Math.floor(u * 512), Math.floor(v * 512), seed); const g = 0.85 + s * 0.2; return [0.72 * g, 0.3 * g, 0.22 * g, s, 0.95]; }); }

// ---------- environment (reflections in glass) ----------
export function skyEnv(renderer) {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, H / 2);
  gr.addColorStop(0, '#5f8fc4'); gr.addColorStop(0.7, '#a9c4de'); gr.addColorStop(1, '#e8eef2');
  g.fillStyle = gr; g.fillRect(0, 0, W, H / 2);
  const img = g.getImageData(0, 0, W, H / 2);
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) { // soft clouds
    const n = fbm(x / W, y / H, 6, 5, 3), a = clamp((n - 0.52) * 4) * (y / (H / 2)) * 0.8, i = (y * W + x) * 4;
    img.data[i] += (255 - img.data[i]) * a; img.data[i + 1] += (255 - img.data[i + 1]) * a; img.data[i + 2] += (255 - img.data[i + 2]) * a;
  }
  g.putImageData(img, 0, 0);
  const sun = g.createRadialGradient(W * 0.62, H * 0.18, 2, W * 0.62, H * 0.18, 60); sun.addColorStop(0, 'rgba(255,250,235,1)'); sun.addColorStop(1, 'rgba(255,250,235,0)');
  g.fillStyle = sun; g.fillRect(0, 0, W, H / 2);
  // a band of buildings and trees on the horizon so windows reflect a street, not a void
  const r = rng(11);
  for (let x = 0; x < W;) {
    const w = 10 + r() * 30, h = 8 + r() * 40, tone = 90 + r() * 80;
    g.fillStyle = `rgb(${tone},${tone * 0.95},${tone * 0.9})`; g.fillRect(x, H / 2 - h, w, h);
    g.fillStyle = 'rgba(40,50,60,0.5)'; for (let yy = H / 2 - h + 3; yy < H / 2 - 3; yy += 5) for (let xx = x + 2; xx < x + w - 2; xx += 4) g.fillRect(xx, yy, 2, 3);
    if (r() < 0.4) { g.fillStyle = `rgb(60,${90 + r() * 30},55)`; g.beginPath(); g.arc(x + w, H / 2 - 6, 8 + r() * 6, 0, Math.PI * 2); g.fill(); }
    x += w;
  }
  const gg = g.createLinearGradient(0, H / 2, 0, H); gg.addColorStop(0, '#77736b'); gg.addColorStop(1, '#4b4843');
  g.fillStyle = gg; g.fillRect(0, H / 2, W, H / 2);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(t).texture; pm.dispose(); t.dispose();
  return env;
}

// ---------- atlases: shop signs, awnings, shop interiors ----------
const SHOPS = ['CAFÉ', 'BAKERY', 'BOOKS', 'DELI', 'FLOWERS', 'TAQUERIA', 'BIKES', 'WINE BAR', 'GROCER', 'PHARMACY', 'NOODLES', 'GELATO', 'HARDWARE', 'YOGA', 'RECORDS', 'TEA HOUSE'];
export function signAtlas() {
  const S = 1024, c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d');
  const fonts = ['bold 52px Georgia, serif', 'bold 50px "Helvetica Neue", Arial, sans-serif', 'italic bold 52px Georgia, serif', '600 48px "Futura", "Century Gothic", sans-serif'];
  SHOPS.forEach((name, i) => {
    const x = (i % 4) * 256, y = Math.floor(i / 4) * 256;
    g.font = fonts[i % 4]; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = 1; const w = g.measureText(name).width; if (w > 230) size = 230 / w;
    g.save(); g.translate(x + 128, y + 128); g.scale(size, 1);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillText(name, 2, 3);
    g.fillStyle = i % 3 === 0 ? '#f3d27a' : '#fbf8f0'; g.fillText(name, 0, 0); g.restore();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export const SIGN_COUNT = SHOPS.length;
export function awningAtlas(colors) { // one 128px-wide column per color: stripes with white
  const c = document.createElement('canvas'); c.width = 128 * colors.length; c.height = 128; const g = c.getContext('2d');
  colors.forEach((col, i) => {
    for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#f2eee4' : col; g.fillRect(i * 128 + k * 16, 0, 16, 128); }
    if (i % 2) { g.fillStyle = col; g.fillRect(i * 128, 0, 128, 128); }
    for (let k = 0; k < 600; k++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.06})`; g.fillRect(i * 128 + Math.random() * 128, Math.random() * 128, 2, 2); }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** 4 shop interiors (512x256 each, stacked): back wall with shelves/counter, warm light. */
export function interiorAtlas() {
  // Four shop interiors stacked (café, boutique, grocer, bookshop), drawn at 1024 x 512 each with lit back walls,
  // shelving, goods with highlights and shadows, pendant lights and a counter, so a shop window shows a real room.
  const Wd = 1024, Hs = 512, c = document.createElement('canvas'); c.width = Wd; c.height = Hs * 4; const g = c.getContext('2d'), r = rng(5);
  const walls = ['#e8d8bd', '#e6e1da', '#efe6d8', '#cdb79a'];
  const hsl = (h, s, l) => `hsl(${h},${s}%,${l}%)`;
  for (let i = 0; i < 4; i++) {
    const y0 = i * Hs;
    g.fillStyle = walls[i]; g.fillRect(0, y0, Wd, Hs);
    if (i === 0 || i === 3) for (let x = 0; x < Wd; x += 64) { g.fillStyle = i === 0 ? 'rgba(120,80,50,0.10)' : 'rgba(80,50,30,0.12)'; g.fillRect(x, y0, 2, Hs); } // panelling
    const lg = g.createRadialGradient(Wd / 2, y0 + 60, 20, Wd / 2, y0 + 160, 620); lg.addColorStop(0, 'rgba(255,228,180,0.5)'); lg.addColorStop(1, 'rgba(50,35,20,0.45)');
    g.fillStyle = lg; g.fillRect(0, y0, Wd, Hs);
    const shelf = (sy) => { g.fillStyle = '#5e4129'; g.fillRect(30, sy, Wd - 60, 10); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(30, sy + 10, Wd - 60, 8); };
    if (i === 0) { // café: menu board, shelves of jars and cups, espresso machine on the counter
      g.fillStyle = '#23272a'; g.fillRect(380, y0 + 70, 260, 150); g.fillStyle = 'rgba(240,240,230,0.85)';
      for (let k = 0; k < 7; k++) g.fillRect(400, y0 + 95 + k * 17, 120 + r() * 90, 5);
      for (const sy of [y0 + 150, y0 + 240]) { shelf(sy); for (let x = 50; x < 340; x += 34) { g.fillStyle = hsl(30, 20, 85); g.fillRect(x, sy - 30, 26, 30); g.fillStyle = hsl(25, 50, 30 + r() * 20); g.fillRect(x + 3, sy - 22, 20, 20); }
        for (let x = 680; x < 980; x += 30) { g.fillStyle = '#f3f0ea'; g.beginPath(); g.ellipse(x + 12, sy - 12, 12, 12, 0, 0, Math.PI * 2); g.fill(); } }
      g.fillStyle = '#b9bcbf'; g.fillRect(600, y0 + 330, 140, 80); g.fillStyle = '#3a3d40'; g.fillRect(615, y0 + 350, 110, 20);
    } else if (i === 1) { // boutique: rails of clothes, folded stacks
      for (const [x0, x1] of [[40, 460], [560, 980]]) { g.fillStyle = '#8b8f93'; g.fillRect(x0, y0 + 110, x1 - x0, 6);
        for (let x = x0 + 10; x < x1 - 20; x += 22 + r() * 8) { g.fillStyle = hsl(r() * 360, 25 + r() * 35, 30 + r() * 45); g.beginPath(); g.moveTo(x, y0 + 118); g.lineTo(x + 26, y0 + 118); g.lineTo(x + 30, y0 + 120 + 150 + r() * 70); g.lineTo(x - 4, y0 + 120 + 150 + r() * 70); g.fill(); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x + 20, y0 + 120, 6, 200); } }
    } else if (i === 2) { // grocer: crates of produce, bottles on shelves
      for (const sy of [y0 + 120, y0 + 200]) { shelf(sy); for (let x = 50; x < Wd - 60; x += 18) { const h = 40 + r() * 20; g.fillStyle = hsl([120, 30, 0, 200, 45][Math.floor(r() * 5)], 50, 25 + r() * 30); g.fillRect(x, sy - h, 13, h); g.fillRect(x + 4, sy - h - 10, 5, 10); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 2, sy - h + 4, 2, h - 8); } }
      for (let x = 40; x < Wd - 100; x += 150) { g.fillStyle = '#8a6440'; g.fillRect(x, y0 + 300, 130, 70); const col = [[0, 70, 45], [30, 80, 50], [55, 80, 55], [100, 50, 35], [20, 75, 40]][Math.floor(r() * 5)];
        for (let k = 0; k < 40; k++) { g.fillStyle = hsl(col[0] + r() * 10, col[1], col[2] + r() * 12); g.beginPath(); g.arc(x + 10 + r() * 110, y0 + 300 + r() * 14, 9, 0, Math.PI * 2); g.fill(); } }
    } else { // bookshop: tall shelves of spines
      for (let sy = y0 + 90; sy < y0 + 420; sy += 75) { shelf(sy); for (let x = 36; x < Wd - 40;) { const w = 8 + r() * 12, h = 42 + r() * 20; g.fillStyle = hsl(r() * 360, 30 + r() * 30, 22 + r() * 35); g.fillRect(x, sy - h, w, h); g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x + 2, sy - h + 8, w - 4, 2); x += w + 1; } }
    }
    g.fillStyle = '#4a3324'; g.fillRect(80, y0 + 410, Wd - 160, 102); g.fillStyle = '#6b4a33'; g.fillRect(80, y0 + 410, Wd - 160, 12); // counter
    for (let k = 0; k < 4; k++) { const x = 140 + k * 250; g.strokeStyle = '#222'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + 30); g.stroke();
      const pg = g.createRadialGradient(x, y0 + 40, 2, x, y0 + 40, 60); pg.addColorStop(0, 'rgba(255,240,200,0.95)'); pg.addColorStop(1, 'rgba(255,240,200,0)'); g.fillStyle = pg; g.fillRect(x - 60, y0, 120, 100);
      g.fillStyle = '#2b2b2b'; g.beginPath(); g.moveTo(x - 22, y0 + 44); g.lineTo(x + 22, y0 + 44); g.lineTo(x + 10, y0 + 28); g.lineTo(x - 10, y0 + 28); g.fill(); }
    g.fillStyle = '#d8d0c2'; g.fillRect(0, y0, Wd, 14); // plain ceiling strip (the ceiling samples it)
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// Window glass: four looks side by side (each a quarter of the width): sheer curtains, half-lowered blinds, a dim
// room with a lamp, drawn curtains. All with a sky reflection fading down the pane and a diagonal sheen, so
// windows read as glass with rooms behind them rather than black holes. The variant is picked per window in
// the shader (from its position), so it costs no extra draw calls.
export function windowAtlas() {
  const W = 128, H = 256, c = document.createElement('canvas'); c.width = W * 4; c.height = H; const g = c.getContext('2d'), r = rng(17);
  for (let v = 0; v < 4; v++) {
    const x0 = v * W;
    const room = g.createLinearGradient(0, 0, 0, H); room.addColorStop(0, '#3b3a38'); room.addColorStop(0.6, '#2a2927'); room.addColorStop(1, '#1d1c1b');
    g.fillStyle = room; g.fillRect(x0, 0, W, H);
    if (v === 2) { const lg = g.createRadialGradient(x0 + W * 0.7, H * 0.45, 4, x0 + W * 0.7, H * 0.45, 70); lg.addColorStop(0, 'rgba(255,214,150,0.85)'); lg.addColorStop(1, 'rgba(255,214,150,0)'); g.fillStyle = lg; g.fillRect(x0, 0, W, H);
      g.fillStyle = '#1a1816'; g.fillRect(x0 + 10, H * 0.62, W * 0.5, H * 0.38); } // furniture silhouette
    if (v === 0 || v === 3) { // curtains: soft vertical folds
      const cover = v === 0 ? 0.26 : 0.46, col = v === 0 ? [238, 234, 226] : [[150, 60, 50], [70, 90, 110], [190, 170, 130]][Math.floor(r() * 3)];
      for (const side of [0, 1]) for (let x = 0; x < W * cover; x++) {
        const fold = 0.78 + 0.22 * Math.sin(x * 0.55), k = side ? W - 1 - x : x;
        g.fillStyle = `rgba(${col[0] * fold | 0},${col[1] * fold | 0},${col[2] * fold | 0},${v === 0 ? 0.85 : 0.95})`; g.fillRect(x0 + k, 0, 1, H);
      }
    }
    if (v === 1) for (let y = 0; y < H * 0.42; y += 5) { g.fillStyle = '#d9d2c3'; g.fillRect(x0, y, W, 4); g.fillStyle = '#a39b8c'; g.fillRect(x0, y + 4, W, 1); } // blinds
    const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, 'rgba(205,222,238,0.55)'); sky.addColorStop(0.45, 'rgba(180,200,220,0.18)'); sky.addColorStop(1, 'rgba(150,165,180,0.05)');
    g.fillStyle = sky; g.fillRect(x0, 0, W, H);
    g.save(); g.beginPath(); g.rect(x0, 0, W, H); g.clip(); g.fillStyle = 'rgba(255,255,255,0.10)';
    g.beginPath(); g.moveTo(x0 + W * 0.15, H); g.lineTo(x0 + W * 0.55, H); g.lineTo(x0 + W * 1.1, 0); g.lineTo(x0 + W * 0.7, 0); g.fill(); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---------- registry ----------
const MAKERS = {
  brick_red: (s) => brick('red', 'running', s), brick_flemish: (s) => brick('red', 'flemish', s, '#d8d1c3'),
  brick_brown: (s) => brick('brown', 'running', s), brick_stock: (s) => brick('stock', 'running', s, '#d6cfbf'),
  brick_dark: (s) => brick('dark', 'running', s, '#b9b2a5'), brick_orange: (s) => brick('orange', 'running', s),
  brick_white: (s) => brick('white', 'running', s, '#d9d4ca'),
  stucco: (s) => stucco(s, 1), stucco_smooth: (s) => stucco(s, 0.4), adobe, limestone: (s) => stone(s, 0.9, 0.45),
  brownstone: (s) => stone(s, 1.2, 0.6), rustic: (s) => stone(s, 1.2, 0.45, true),
  clapboard: (s) => clapboard(s, 0.12), siding_wide: (s) => clapboard(s, 0.2), fishscale, cedar, timber: halfTimber,
  panel: (s) => panel(s), metal: (s) => panel(s, 0.6, 3), terracotta,
  slate: (s) => slate(s), slate_dark: (s) => slate(s, '#3a3f46'), clay: (s) => clayTile(s), clay_dark: (s) => clayTile(s, '#8f4a2f'),
  shingle: (s) => asphaltShingle(s), shingle_red: (s) => asphaltShingle(s, '#6e3b33'), zinc: (s) => zinc(s), copper: (s) => zinc(s, '#6c9c88'),
  gravel, path_gravel: (s) => gravel(s + 3), mulch: (s) => gravel(s + 5), plaza_stone: concreteSlabs, asphalt: (s) => asphalt(s), greenlane: greenPaint, concrete: concreteSlabs, brickpave: brickPavers, setts, grass, rubber,
};
// Base albedo of tintable wall materials is near-white; per-building color comes from vertex colors.
export const TINTED = new Set(['stucco', 'stucco_smooth', 'adobe', 'limestone', 'rustic', 'clapboard', 'siding_wide', 'fishscale', 'panel', 'metal', 'terracotta', 'brownstone']);
const cache = new Map();
export function pbr(kind, seed = 7) {
  if (PHOTO.has(kind)) return PHOTO.get(kind);
  const k = kind + ':' + seed;
  if (!cache.has(k)) { if (!MAKERS[kind]) throw new Error('unknown material ' + kind); cache.set(k, MAKERS[kind](seed)); }
  return cache.get(k);
}
export function disposeAll() { for (const t of cache.values()) { t.map.dispose(); t.normalMap.dispose(); t.roughnessMap.dispose(); } cache.clear(); }
export { fbm, hash2, rng };
