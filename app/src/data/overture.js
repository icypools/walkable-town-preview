// Reads real buildings, streets, shops, parks and trees from Overture Maps' public vector tiles (PMTiles on S3).
// No server or key needed: the browser asks for just the byte ranges of the few tiles around the chosen spot.
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import * as PB from 'pbf';
import { makeLocal, tidy, area, dist, centroid } from './geo.js';

const Reader = PB.PbfReader;
const HOST = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/';
const FALLBACK = 'tiles/2026-12-16.0/';

let release;
/** Overture keeps each monthly release for 60 days, so ask the bucket which one is newest. */
async function latest() {
  if (release) return release;
  try {
    const xml = await (await fetch(HOST + '?list-type=2&prefix=tiles/&delimiter=/')).text();
    release =
      [...xml.matchAll(/<Prefix>(tiles\/\d{4}-\d\d-\d\d\.\d+\/)<\/Prefix>/g)]
        .map((m) => m[1])
        .sort()
        .pop() || FALLBACK;
  } catch {
    release = FALLBACK;
  }
  return release;
}
const archives = new Map();
async function archive(theme) {
  const k = (await latest()) + theme;
  if (!archives.has(k)) archives.set(k, new PMTiles(HOST + k + '.pmtiles'));
  return archives.get(k);
}

const tileX = (lon, n) => ((lon + 180) / 360) * n;
const tileY = (lat, n) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
const lonOf = (x, n) => (x / n) * 360 - 180;
const latOf = (y, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

async function features(theme, layers, lat, lon, R, onFeature) {
  const pm = await archive(theme),
    z = (await pm.getHeader()).maxZoom,
    n = 2 ** z,
    dLat = R / 111320,
    dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const jobs = [];
  for (let x = Math.floor(tileX(lon - dLon, n)); x <= Math.floor(tileX(lon + dLon, n)); x++)
    for (let y = Math.floor(tileY(lat + dLat, n)); y <= Math.floor(tileY(lat - dLat, n)); y++) jobs.push([x, y]);
  await Promise.all(
    jobs.map(async ([x, y]) => {
      let r;
      for (let k = 0; ; k++)
        try {
          r = await pm.getZxy(z, x, y);
          break;
        } catch (e) {
          if (k >= 2) throw e;
          await new Promise((f) => setTimeout(f, 500 * (k + 1)));
        }
      if (!r) return;
      const vt = new VectorTile(new Reader(new Uint8Array(r.data)));
      for (const l of layers) {
        const L = vt.layers[l];
        if (!L) continue;
        for (let i = 0; i < L.length; i++) {
          const f = L.feature(i),
            e = L.extent;
          onFeature(l, f.properties, f.type, () =>
            f.loadGeometry().map((ring) => ring.map((p) => ({ lat: latOf(y + p.y / e, n), lon: lonOf(x + p.x / e, n), tx: p.x / e, ty: p.y / e }))),
          );
        }
      }
    }),
  );
}
const json = (s) => {
  try {
    return typeof s === 'string' ? JSON.parse(s) : s || {};
  } catch {
    return {};
  }
};
const nameOf = (p) => p['@name'] || json(p.names).primary || '';

/** Joins the pieces of one street that tile borders cut apart. */
function stitch(parts) {
  const lines = parts.map((p) => p.slice());
  let again = true;
  while (again && lines.length > 1) {
    again = false;
    outer: for (let i = 0; i < lines.length; i++)
      for (let j = 0; j < lines.length; j++) {
        if (i === j) continue;
        if (dist(lines[i][lines[i].length - 1], lines[j][0]) < 1.6) {
          lines[i].push(...lines[j].slice(1));
          lines.splice(j, 1);
          again = true;
          break outer;
        }
      }
  }
  return lines;
}
const ROADS = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'unclassified',
  'living_street',
  'pedestrian',
  'service',
  'footway',
  'path',
  'cycleway',
]);

export async function fetchPlace(lat, lon, R = 900, progress = () => {}) {
  const local = makeLocal(lat, lon),
    xy = (g) => g.map((p) => local.toXY(p.lat, p.lon));
  const near = (pts, m = 0) => pts.some((p) => Math.hypot(p.x, p.y) < R + m);
  const out = { lat, lon, R, buildings: [], streets: [], pois: [], parks: [], parking: [], water: [], trees: [], place: null, release: await latest() };
  const B = new Map(),
    S = new Map();
  let done = 0;
  const step = (label) => (r) => {
    progress(++done / 5, label);
    return r;
  };
  const P0 = features('buildings', ['building'], lat, lon, R, (l, p, t, geom) => {
    if (p.is_underground === true || p.subtype === 'transportation') return;
    const g = geom();
    let ring = null,
      best = 0;
    for (const r of g) {
      const q = xy(r),
        a = area(q);
      if (a > best) {
        best = a;
        ring = q;
      }
    }
    if (!ring || !near(ring)) return;
    const old = B.get(p.id);
    if (old && old.area >= best) return;
    const pts = tidy(ring, 0.45);
    if (pts.length < 3) return;
    B.set(p.id, {
      id: p.id,
      pts,
      area: best,
      height: +p.height || (+p.num_floors ? +p.num_floors * 3.3 : null),
      floors: +p.num_floors || null,
      subtype: p.subtype || '',
      cls: p.class || '',
      name: nameOf(p),
      roof: p.roof_shape || '',
      ...(p.roof_color ? { roofColor: p.roof_color } : {}),
      ...(p.facade_color ? { color: p.facade_color } : {}),
      ...(p.facade_material ? { mat: p.facade_material } : {}),
    });
  }).then(step('Buildings'));
  const P1 = features('transportation', ['segment'], lat, lon, R, (l, p, t, geom) => {
    if (p.subtype !== 'road' || !ROADS.has(p.class) || t !== 2) return;
    const sub = p.subclass || '';
    if (/sidewalk|crosswalk|parking_aisle|driveway/.test(sub)) return;
    const flags = JSON.stringify(json(p.road_flags) || '');
    if (/is_tunnel/.test(flags)) return;
    const acc = JSON.stringify(json(p.access_restrictions) || '');
    const oneway =
      /"access_type":"denied"[^}]*"heading":"backward"|"heading":"backward"[^}]*"access_type":"denied"|"access_type":"denied","when":\{"heading":"backward"/.test(
        acc,
      );
    for (const raw of geom()) {
      // cut at the tile border (tiles carry a small overlap), then stitch by id
      let run = [];
      const flush = () => {
        if (run.length > 1) {
          const q = xy(run);
          if (near(q, 60)) {
            const e =
              S.get(p.id) ||
              S.set(p.id, {
                id: p.id,
                cls: p.class,
                link: /link/.test(sub) || /is_link/.test(flags),
                bridge: /is_bridge/.test(flags),
                name: nameOf(p),
                oneway,
                parts: [],
              }).get(p.id);
            e.parts.push(q);
          }
        }
        run = [];
      };
      const inside = (a) => a.tx >= 0 && a.tx <= 1 && a.ty >= 0 && a.ty <= 1;
      for (let i = 0; i < raw.length; i++) {
        const a = raw[i],
          b = raw[i + 1];
        if (inside(a)) run.push(a);
        if (!b) break;
        const ts = [];
        for (const [ka, v] of [
          ['tx', 0],
          ['tx', 1],
          ['ty', 0],
          ['ty', 1],
        ]) {
          const d = b[ka] - a[ka];
          if (Math.abs(d) > 1e-9) {
            const q = (v - a[ka]) / d;
            if (q > 1e-6 && q < 1 - 1e-6) ts.push(q);
          }
        }
        for (const q of ts.sort((m, w) => m - w)) {
          const c = {};
          for (const k of ['lat', 'lon', 'tx', 'ty']) c[k] = a[k] + (b[k] - a[k]) * q;
          if (c.tx < -1e-6 || c.tx > 1 + 1e-6 || c.ty < -1e-6 || c.ty > 1 + 1e-6) continue;
          if (run.length) {
            run.push(c);
            if (!inside(b) || ts.length > 1) flush();
          } else run.push(c);
        }
      }
      flush();
    }
  }).then(step('Streets'));
  const P2 = features('places', ['place'], lat, lon, R, (l, p, t, geom) => {
    const q = xy(geom()[0])[0];
    if (!near([q])) return;
    const cat = json(p.categories).primary || p['@category'] || p.basic_category || '';
    if (+p.confidence < 0.5) return;
    out.pois.push({ x: q.x, y: q.y, cat, name: nameOf(p) });
  }).then(step('Shops and places'));
  const areas = new Map();
  const P3 = features('base', ['land_use', 'infrastructure', 'land', 'water'], lat, lon, R, (l, p, t, geom) => {
    const c = p.class,
      s = p.subtype;
    if (l === 'land' && c === 'tree' && t === 1) {
      const q = xy(geom()[0])[0];
      if (near([q])) out.trees.push(q);
      return;
    }
    if (t !== 3) return;
    let kind = null;
    if (l === 'land_use')
      kind =
        s === 'park' || ['park', 'garden', 'dog_park', 'nature_reserve', 'recreation_ground', 'village_green'].includes(c)
          ? 'park'
          : c === 'pitch'
            ? 'pitch'
            : c === 'playground'
              ? 'playground'
              : c === 'cemetery' || c === 'grave_yard'
                ? 'cemetery'
                : s === 'education'
                  ? 'school'
                  : s === 'golf'
                    ? 'park'
                    : c === 'plaza'
                      ? 'plaza'
                      : null;
    else if (l === 'infrastructure') kind = c === 'parking' ? 'parking' : null;
    else if (l === 'land') kind = ['wood', 'forest'].includes(c) ? 'wood' : null;
    else if (l === 'water') kind = c === 'swimming_pool' ? 'pool' : ['stream', 'drain', 'ditch'].includes(c) ? null : 'water';
    if (!kind) return;
    for (const r of geom()) {
      const q = tidy(xy(r), 0.5);
      if (q.length < 3) continue;
      const a = area(q),
        k = p.id;
      if (!near(q, 100) || a < 30) continue;
      const o = areas.get(k);
      if (!o || o.area < a) areas.set(k, { kind, pts: q, area: a, name: nameOf(p) });
    }
  }).then(step('Parks, parking and trees'));
  const P4 = features('divisions', ['division'], lat, lon, 4000, (l, p, t, geom) => {
    if (t !== 1) return;
    const q = xy(geom()[0])[0],
      d = Math.hypot(q.x, q.y),
      w = { city: 3, town: 3, village: 2, borough: 2, suburb: 2 }[p.class] || (p.subtype === 'locality' ? 2 : p.subtype === 'neighborhood' ? 1 : 0);
    if (w && d < 5000 && (!out.place || d / w < out.place.k))
      out.place = { name: nameOf(p), cls: p.class || p.subtype, population: +p.population || null, d, k: d / w, region: p.region || '' };
  })
    .catch(() => {})
    .then(step('Town'));
  await Promise.all([P0, P1, P2, P3, P4]);
  out.buildings = [...B.values()];
  for (const b of out.buildings) b.c = centroid(b.pts);
  for (const s of S.values())
    stitch(s.parts).forEach((pts, i) => {
      const q = tidy(pts, 0.3, false);
      if (q.length > 1) out.streets.push({ id: s.id + (i ? '#' + i : ''), cls: s.cls, link: s.link, bridge: s.bridge, name: s.name, oneway: s.oneway, pts: q });
    });
  for (const a of areas.values()) (a.kind === 'parking' ? out.parking : a.kind === 'water' ? out.water : a.kind === 'pool' ? [] : out.parks).push(a);
  return out;
}
