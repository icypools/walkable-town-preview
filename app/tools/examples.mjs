// Saves the example places (data + terrain) into public/examples so they open offline.  node tools/examples.mjs
import fs from 'node:fs';
import sharp from 'sharp';
import { EXAMPLES } from '../src/examples.js';
import { fetchPlace } from '../src/data/overture.js';
import { fetchTerrain } from '../src/data/terrain.js';
import { makeLocal } from '../src/data/geo.js';
import { SIGN } from '../src/plan/plan.js';
globalThis.createImageBitmap = async (b) => ({
  raw: await sharp(Buffer.from(await b.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer(),
});
globalThis.OffscreenCanvas = class {
  getContext() {
    let d;
    return { drawImage: (b) => (d = b.raw), getImageData: () => ({ data: d }) };
  }
};
fs.mkdirSync('public/examples', { recursive: true });
for (const e of EXAMPLES) {
  const local = makeLocal(e.lat, e.lon),
    [d, t] = await Promise.all([fetchPlace(e.lat, e.lon, 950), fetchTerrain(local, 950)]);
  for (const b of d.buildings) {
    delete b.c;
    b.area = Math.round(b.area);
    if (!b.name) delete b.name;
  }
  for (const p of d.pois) if (!SIGN.test(p.cat)) delete p.name; // only shops, food, hotels and landmarks are shown by name
  d.terrain = { h: t.h.map((v) => +v.toFixed(1)), N: t.N, S: t.S };
  const s = JSON.stringify(d, (k, v) => (typeof v === 'number' && !['lat', 'lon'].includes(k) ? Math.round(v * 100) / 100 : v));
  fs.writeFileSync(`public/examples/${e.id}.json`, s);
  console.log(e.id, (s.length / 1e6).toFixed(2) + ' MB', d.buildings.length, 'relief', (Math.max(...t.h) - Math.min(...t.h)).toFixed(0) + ' m');
}
