/* Fetches OpenStreetMap data from Overpass for the content script, with caching and mirror fallback. */
// Public Overpass servers. Any of them can be down, rate-limit, or answer with an HTML error page,
// so the extension tries them all, starting with the one that worked last.
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const RADIUS = 1000; // default meters of data around the chosen point
const MAX_RADIUS = 1900;
const clampR = (r) => Math.max(300, Math.min(MAX_RADIUS, Math.round(+r || RADIUS)));
const CACHE_DAYS = 7;

function buildQuery(lat, lon, R = RADIUS) {
  const a = `(around:${R},${lat},${lon})`;
  return `[out:json][timeout:90];
(
  nw["shop"]${a};
  nw["amenity"~"^(parking|restaurant|cafe|bar|pub|fast_food|ice_cream|bank|pharmacy|library|post_office|townhall|courthouse|place_of_worship|school|kindergarten|theatre|cinema|marketplace|community_centre|arts_centre|clinic|doctors|dentist|bicycle_rental|food_court|biergarten|nightclub|childcare|college|veterinary|hospital|fire_station|police|university)$"]${a};
  nw["office"]${a};
  nw["craft"]${a};
  nw["tourism"~"^(hotel|museum|gallery)$"]${a};
  way["building"]${a};
  way["leisure"~"^(park|playground|pitch|garden)$"]${a};
  way["landuse"~"^(grass|cemetery)$"]${a};
  way["highway"~"^(footway|path|cycleway|steps)$"]["footway"!~"^(sidewalk|crossing)$"]${a};
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|residential|unclassified|living_street|pedestrian)$"]${a};
);
out geom qt;
node["place"~"^(city|town|village|hamlet|suburb|quarter|neighbourhood)$"](around:4000,${lat},${lon});
out qt;
is_in(${lat},${lon})->.a;
area.a["admin_level"="2"];
out tags qt;`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEDGE_MS = 6000;   // if a server hasn't started answering by then, ask the next one too
const MAX_WAIT = 75000;  // per server
const REUSE_M = 350;     // reuse data fetched this close by, when its radius still covers the new circle

function distM(a, b) {
  const k = 111320, x = (b.lon - a.lon) * k * Math.cos((a.lat * Math.PI) / 180), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y);
}

/** Small index of cached areas, so the full payloads don't have to be read to find one nearby. */
async function cacheIndex() { return (await chrome.storage.local.get('wn:index'))['wn:index'] || []; }

async function fromCache(lat, lon, R = RADIUS) {
  const idx = (await cacheIndex()).filter((e) => Date.now() - e.t < CACHE_DAYS * 86400e3);
  let best = null;
  for (const e of idx) { const d = distM(e, { lat, lon }); if (d + R <= (e.r || RADIUS) + 30 && d < REUSE_M + Math.max(0, (e.r || RADIUS) - R) && (!best || d < best.d)) best = Object.assign({ d }, e); }
  if (!best) return null;
  const v = (await chrome.storage.local.get(best.k))[best.k];
  return v ? v.data : null;
}

async function toCache(lat, lon, data, R = RADIUS) {
  const k = `wn:v4:${lat.toFixed(4)},${lon.toFixed(4)},${R}`;
  let idx = (await cacheIndex()).filter((e) => e.k !== k && Date.now() - e.t < CACHE_DAYS * 86400e3);
  idx.push({ k, lat, lon, r: R, t: Date.now() });
  const drop = idx.length > 20 ? idx.slice(0, idx.length - 20) : [];
  idx = idx.slice(drop.length);
  const keys = chrome.storage.local.getKeys ? await chrome.storage.local.getKeys().catch(() => []) : drop.map((e) => e.k);
  const old = keys.filter((x) => /^wn:v\d:/.test(x) && !idx.some((e) => e.k === x));
  if (old.length) await chrome.storage.local.remove(old).catch(() => {});
  await chrome.storage.local.set({ [k]: { t: Date.now(), data }, 'wn:index': idx }).catch(() => {});
}

/** One request to one server; reports downloaded bytes as they arrive. */
async function ask(url, body, signal, onBytes) {
  const res = await fetch(url, { method: 'POST', body, signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!res.ok) throw new Error(`map data server busy (${res.status})`);
  const reader = res.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  const text = new TextDecoder().decode(all);
  if (text.trimStart()[0] !== '{') throw new Error('map data servers are busy or down');
  const data = JSON.parse(text);
  if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark) && !(data.elements || []).length) throw new Error('map data server timed out');
  return data;
}

/**
 * Asks the last server that worked first; if it hasn't started sending within a few seconds, asks the next one
 * as well, and so on. The first good answer wins and the other requests are cancelled.
 */
async function fetchOverpass(lat, lon, progress = () => {}, radius) {
  const R = clampR(radius);
  const cached = await fromCache(lat, lon, R);
  if (cached) { progress({ stage: 'cache' }); return cached; }

  const body = 'data=' + encodeURIComponent(buildQuery(lat, lon, R));
  const good = (await chrome.storage.local.get('wn:goodEndpoint'))['wn:goodEndpoint'];
  const order = good && ENDPOINTS.includes(good) ? [good, ...ENDPOINTS.filter((u) => u !== good)] : ENDPOINTS;
  const t0 = Date.now();
  for (let round = 0; round < 2; round++) {
    const ctls = [], errors = [];
    let receiving = false, bytes = 0, asked = 0;
    const tick = setInterval(() => progress({ stage: receiving ? 'download' : 'wait', bytes, servers: asked, seconds: Math.round((Date.now() - t0) / 1000) }), 400);
    try {
      const data = await new Promise((resolve, reject) => {
        let pending = 0, next = 0, hedge = null, settled = false;
        const launch = () => {
          if (settled || next >= order.length) return;
          const url = order[next++], ctl = new AbortController(); ctls.push(ctl); pending++; asked++;
          const kill = setTimeout(() => ctl.abort(), MAX_WAIT);
          ask(url, body, ctl.signal, (n) => { receiving = true; bytes = Math.max(bytes, n); clearTimeout(hedge); })
            .then((d) => { settled = true; clearTimeout(hedge); chrome.storage.local.set({ 'wn:goodEndpoint': url }).catch(() => {}); resolve(d); },
              (e) => { if (settled) return; errors.push(e); pending--; if (next < order.length) launch(); else if (pending <= 0) { settled = true; clearTimeout(hedge); reject(errors[0]); } })
            .finally(() => clearTimeout(kill));
          clearTimeout(hedge);
          hedge = setTimeout(() => { if (!receiving) launch(); }, HEDGE_MS);
        };
        launch();
      });
      ctls.forEach((c) => c.abort());
      clearInterval(tick);
      progress({ stage: 'saving' });
      await toCache(lat, lon, data, R);
      return data;
    } catch (e) {
      ctls.forEach((c) => c.abort()); clearInterval(tick);
      if (round === 0) { progress({ stage: 'retry', seconds: Math.round((Date.now() - t0) / 1000) }); await sleep(5000); }
      else throw e;
    }
  }
}

// ---------- terrain ----------
// Ground height from the open AWS Terrain Tiles (Terrarium PNGs, elevation = R*256 + G + B/256 - 32768 m).
// Without it the drawn street is flat, and on a hill today's road shows above it in the distance.
const TERRAIN_Z = 14;
const worldPx = (lat, lon, z) => {
  const size = 256 * 2 ** z, s = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
};
async function terrainTile(z, x, y) {
  const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
  if (!res.ok) throw new Error('terrain tile ' + res.status);
  const bmp = await createImageBitmap(await res.blob());
  const c = new OffscreenCanvas(256, 256), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, 256, 256).data, out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return out;
}
/** Heights on a regular grid of world pixels (zoom TERRAIN_Z, every `step` px) covering the circle. */
async function fetchTerrain(lat, lon, radius) {
  const z = TERRAIN_Z, mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z, c = worldPx(lat, lon, z);
  const half = radius / mpp, x0 = Math.floor(c.x - half), y0 = Math.floor(c.y - half), x1 = Math.ceil(c.x + half), y1 = Math.ceil(c.y + half);
  const tiles = new Map();
  for (let ty = Math.floor(y0 / 256); ty <= Math.floor(y1 / 256); ty++) for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) tiles.set(tx + ',' + ty, terrainTile(z, tx, ty));
  for (const [k, p] of tiles) tiles.set(k, await p);
  const step = Math.max(1, Math.ceil((x1 - x0) / 220)), nx = Math.floor((x1 - x0) / step) + 1, ny = Math.floor((y1 - y0) / step) + 1, h = new Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const px = x0 + i * step, py = y0 + j * step, t = tiles.get(Math.floor(px / 256) + ',' + Math.floor(py / 256));
    h[j * nx + i] = Math.round(t[(py & 255) * 256 + (px & 255)] * 10) / 10;
  }
  return { z, x0, y0, step, nx, ny, h };
}

// Long-lived connection so the panel can show what is happening while the data loads.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'wn-fetch') return;
  let open = true; port.onDisconnect.addListener(() => { open = false; });
  port.onMessage.addListener((msg) => {
    const send = (m) => { if (open) port.postMessage(m); };
    if (msg.kind === 'terrain') {
      fetchTerrain(msg.lat, msg.lon, clampR(msg.radius)).then((data) => send({ type: 'done', data }), (e) => send({ type: 'error', error: String(e.message || e) }));
      return;
    }
    fetchOverpass(msg.lat, msg.lon, (p) => send({ type: 'progress', p }), msg.radius)
      .then((data) => send({ type: 'done', data }), (e) => send({ type: 'error', error: String(e.message || e) }));
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === 'wn-fetch') {
    fetchOverpass(msg.lat, msg.lon, undefined, msg.radius).then((data) => reply({ ok: true, data }), (e) => reply({ ok: false, error: String(e.message || e) }));
    return true; // async reply
  }
});
