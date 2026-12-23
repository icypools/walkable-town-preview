// Procedural textures drawn on canvases at runtime: no image assets to license or download.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}
function hex(c) { return '#' + c.toString(16).padStart(6, '0'); }
function shade(col, k) {
  const c = new THREE.Color(col); c.multiplyScalar(k);
  return '#' + c.getHexString();
}
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function noise(g, w, h, amt, r, size = 2) {
  for (let i = 0; i < (w * h) / (size * size * 3); i++) {
    const v = Math.floor((r() - 0.5) * amt);
    g.fillStyle = v > 0 ? `rgba(255,255,255,${v / 255})` : `rgba(0,0,0,${-v / 255})`;
    g.fillRect(r() * w, r() * h, size, size);
  }
}

// ---------- wall materials (fill a region of a canvas) ----------
const WALL = {
  brick(g, x, y, w, h, col, r) {
    g.fillStyle = '#cfc6b8'; g.fillRect(x, y, w, h); // mortar
    const bh = 7, bw = 22;
    for (let yy = y, row = 0; yy < y + h; yy += bh, row++) {
      for (let xx = x - (row % 2 ? bw / 2 : 0); xx < x + w; xx += bw) {
        g.fillStyle = shade(col, 0.82 + r() * 0.3);
        g.fillRect(xx + 1, yy + 1, bw - 2, bh - 2);
      }
    }
  },
  stucco(g, x, y, w, h, col, r) { g.fillStyle = col; g.fillRect(x, y, w, h); noise(g, w, h, 26, r, 3); },
  stone(g, x, y, w, h, col, r) {
    g.fillStyle = col; g.fillRect(x, y, w, h); noise(g, w, h, 18, r, 2);
    g.strokeStyle = shade(col, 0.78); g.lineWidth = 1.5;
    for (let yy = y; yy < y + h; yy += 21) { g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke(); }
    for (let yy = y, row = 0; yy < y + h; yy += 21, row++) for (let xx = x + (row % 2) * 30; xx < x + w; xx += 60) { g.beginPath(); g.moveTo(xx, yy); g.lineTo(xx, yy + 21); g.stroke(); }
  },
  siding(g, x, y, w, h, col, r) {
    for (let yy = y; yy < y + h; yy += 9) {
      g.fillStyle = shade(col, 0.95 + r() * 0.06); g.fillRect(x, yy, w, 9);
      g.fillStyle = shade(col, 0.7); g.fillRect(x, yy + 8, w, 1.5);
    }
  },
  panel(g, x, y, w, h, col, r) {
    g.fillStyle = col; g.fillRect(x, y, w, h); noise(g, w, h, 10, r, 4);
    g.strokeStyle = shade(col, 0.8); g.lineWidth = 1.2;
    for (let xx = x; xx <= x + w; xx += w / 2) { g.beginPath(); g.moveTo(xx, y); g.lineTo(xx, y + h); g.stroke(); }
  },
};

/** Window glass with sky reflection, frame and sometimes curtains or a lit room. */
function drawWindow(g, x, y, w, h, st, r, arched) {
  g.save();
  g.beginPath();
  if (arched) { g.moveTo(x, y + h); g.lineTo(x, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.closePath(); }
  else g.rect(x, y, w, h);
  g.fillStyle = st.trim; g.fill();
  g.clip();
  const m = Math.max(3, w * 0.08);
  const gr = g.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, '#c9d6e0'); gr.addColorStop(0.45, '#6f8494'); gr.addColorStop(1, '#2d3a44');
  g.fillStyle = gr; g.fillRect(x + m, y + m, w - 2 * m, h - 2 * m);
  // diagonal reflection streak
  g.fillStyle = 'rgba(255,255,255,0.10)';
  g.beginPath(); g.moveTo(x + m, y + h * 0.7); g.lineTo(x + w * 0.6, y + m); g.lineTo(x + w * 0.8, y + m); g.lineTo(x + m, y + h * 0.95); g.fill();
  const v = r();
  if (v < 0.35) { g.fillStyle = 'rgba(236,226,206,0.85)'; g.fillRect(x + m, y + m, (w - 2 * m) * 0.3, h - 2 * m); g.fillRect(x + w - m - (w - 2 * m) * 0.3, y + m, (w - 2 * m) * 0.3, h - 2 * m); }
  else if (v < 0.45) { g.fillStyle = 'rgba(255,214,150,0.55)'; g.fillRect(x + m, y + m, w - 2 * m, h - 2 * m); }
  else if (v < 0.6) { g.fillStyle = 'rgba(245,240,230,0.8)'; g.fillRect(x + m, y + m, w - 2 * m, (h - 2 * m) * 0.35); }
  // mullions
  g.fillStyle = st.trim;
  g.fillRect(x + w / 2 - m * 0.35, y, m * 0.7, h);
  if (!st.modern) g.fillRect(x, y + h * 0.45, w, m * 0.6);
  g.restore();
  // inner shadow at the top (recess)
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + m, y + m, w - 2 * m, Math.max(2, h * 0.05));
}

/**
 * One tile = one window bay x one floor. Rendered with UV repeat so windows line up per floor.
 * st: style; col: wall color; kind: 'upper' | 'shop' | 'house'
 */
export function facadeTile(st, col, kind, seed) {
  const W = 256, H = kind === 'shop' ? 384 : 256; // ground floors are taller
  const [c, g] = canvas(W, H);
  const r = rng(seed);
  WALL[st.material](g, 0, 0, W, H, col, r);
  if (kind === 'shop') {
    // sign band, storefront glass, kickplate
    const signCols = st.signs;
    g.fillStyle = signCols[Math.floor(r() * signCols.length)]; g.fillRect(14, 22, W - 28, 52);
    g.fillStyle = 'rgba(255,255,255,0.92)'; g.font = 'bold 26px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const names = ['CAFÉ', 'BAKERY', 'BOOKS', 'DELI', 'FLOWERS', 'TACOS', 'BIKES', 'WINE', 'GROCER', 'PHARMACY', 'NOODLES', 'GELATO', 'FRAMES', 'YOGA', 'HARDWARE', 'TEA'];
    g.fillText(names[Math.floor(r() * names.length)], W / 2, 49);
    g.fillStyle = st.trim; g.fillRect(14, 86, W - 28, H - 100);
    const gr = g.createLinearGradient(0, 96, 0, H - 30);
    gr.addColorStop(0, '#b6c4cc'); gr.addColorStop(0.5, '#56636c'); gr.addColorStop(1, '#2b3237');
    g.fillStyle = gr; g.fillRect(22, 94, W - 44, H - 140);
    // interior hints: shelves / warm light
    g.fillStyle = 'rgba(255,210,150,0.25)'; g.fillRect(22, 94 + (H - 140) * 0.45, W - 44, (H - 140) * 0.55);
    for (let i = 0; i < 4; i++) { g.fillStyle = `rgba(${120 + r() * 100},${90 + r() * 60},${60 + r() * 60},0.55)`; g.fillRect(30 + r() * (W - 80), 94 + (H - 140) * (0.55 + r() * 0.3), 18 + r() * 30, 10 + r() * 20); }
    g.fillStyle = st.trim; g.fillRect(W / 2 - 3, 94, 6, H - 140);
    g.fillStyle = shade(st.trim, 0.75); g.fillRect(14, H - 46, W - 28, 32);
  } else {
    const ww = W * st.winW, wh = H * st.winH, x = (W - ww) / 2, y = H * 0.2;
    if (st.lintel) { g.fillStyle = shade(st.trim, 0.95); g.fillRect(x - 8, y - 14, ww + 16, 12); }
    drawWindow(g, x, y, ww, wh, st, r, st.arched);
    g.fillStyle = shade(st.trim, 0.9); g.fillRect(x - 6, y + wh, ww + 12, 7); // sill
    if (st.ironwork) { g.strokeStyle = '#1e1f22'; g.lineWidth = 2; g.strokeRect(x - 4, y + wh * 0.62, ww + 8, wh * 0.38); for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo(x - 4 + i * (ww + 8) / 8, y + wh * 0.62); g.lineTo(x - 4 + i * (ww + 8) / 8, y + wh); g.stroke(); } }
    if (st.shutters) { g.fillStyle = st.shutters; g.fillRect(x - ww * 0.32, y, ww * 0.28, wh); g.fillRect(x + ww * 1.04, y, ww * 0.28, wh); }
  }
  // weathering
  const wg = g.createLinearGradient(0, 0, 0, H); wg.addColorStop(0, 'rgba(0,0,0,0)'); wg.addColorStop(1, 'rgba(0,0,0,0.08)');
  g.fillStyle = wg; g.fillRect(0, 0, W, H);
  return tex(c);
}

export function groundTex(kind, seed = 7) {
  const S = 512, [c, g] = canvas(S, S), r = rng(seed);
  if (kind === 'asphalt') {
    g.fillStyle = '#4a4c4f'; g.fillRect(0, 0, S, S); noise(g, S, S, 40, r, 2); noise(g, S, S, 20, r, 5);
  } else if (kind === 'pavers') { // 0.5 m square concrete pavers, texture = 4 m
    g.fillStyle = '#b9b2a6'; g.fillRect(0, 0, S, S);
    const n = 8, s = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.fillStyle = shade('#c8c1b4', 0.9 + r() * 0.15); g.fillRect(i * s + 1.5, j * s + 1.5, s - 3, s - 3); }
    noise(g, S, S, 14, r, 2);
  } else if (kind === 'brickpave') { // herringbone-ish red pavers for car-free streets
    g.fillStyle = '#8d6b5a'; g.fillRect(0, 0, S, S);
    const bw = 32, bh = 16;
    for (let y = 0; y < S; y += bh) for (let x = (y / bh) % 2 ? -bw / 2 : 0; x < S; x += bw) { g.fillStyle = shade('#a5674f', 0.85 + r() * 0.3); g.fillRect(x + 1, y + 1, bw - 2, bh - 2); }
    noise(g, S, S, 16, r, 2);
  } else if (kind === 'grass') {
    g.fillStyle = '#5f7d3a'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) { g.fillStyle = shade('#6d8c42', 0.75 + r() * 0.5); g.fillRect(r() * S, r() * S, 1.5, 3); }
  } else if (kind === 'rubber') {
    g.fillStyle = '#c4553d'; g.fillRect(0, 0, S, S); noise(g, S, S, 30, r, 2);
  } else if (kind === 'greenlane') {
    g.fillStyle = '#3f8f55'; g.fillRect(0, 0, S, S); noise(g, S, S, 22, r, 2);
  }
  return tex(c);
}

/** Bicycle symbol + arrow, painted in white on transparent. */
export function bikeDecal() {
  const [c, g] = canvas(128, 256);
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 7; g.lineCap = 'round';
  g.beginPath(); g.arc(36, 150, 24, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(92, 150, 24, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(36, 150); g.lineTo(58, 112); g.lineTo(92, 150); g.moveTo(58, 112); g.lineTo(84, 112); g.lineTo(92, 150); g.moveTo(52, 102); g.lineTo(66, 102); g.moveTo(84, 112); g.lineTo(80, 98); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.beginPath(); g.moveTo(64, 20); g.lineTo(90, 60); g.lineTo(72, 60); g.lineTo(72, 84); g.lineTo(56, 84); g.lineTo(56, 60); g.lineTo(38, 60); g.closePath(); g.fill();
  const t = tex(c, false); return t;
}

export function awningTex(col, seed) {
  const [c, g] = canvas(128, 64), r = rng(seed);
  for (let x = 0; x < 128; x += 16) { g.fillStyle = (x / 16) % 2 ? '#f3efe6' : col; g.fillRect(x, 0, 16, 64); }
  noise(g, 128, 64, 12, r, 2);
  return tex(c);
}

export function roofTex(kind, col, seed) {
  const S = 256, [c, g] = canvas(S, S), r = rng(seed);
  g.fillStyle = col; g.fillRect(0, 0, S, S);
  if (kind === 'tile') {
    for (let y = 0; y < S; y += 16) for (let x = (y / 16) % 2 ? -8 : 0; x < S; x += 16) { g.fillStyle = shade(col, 0.8 + r() * 0.35); g.beginPath(); g.arc(x + 8, y + 12, 8, Math.PI, 0); g.fill(); }
  } else {
    for (let y = 0; y < S; y += 12) for (let x = (y / 12) % 2 ? -10 : 0; x < S; x += 20) { g.fillStyle = shade(col, 0.85 + r() * 0.25); g.fillRect(x + 1, y + 1, 18, 10); }
  }
  return tex(c);
}

export function skyEnv(renderer) {
  const [c, g] = canvas(512, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#9fb8d0'); gr.addColorStop(0.5, '#e4e9ee'); gr.addColorStop(0.52, '#8b8477'); gr.addColorStop(1, '#5d574e');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(t).texture; pm.dispose();
  return env;
}

export { shade, rng, hex };
