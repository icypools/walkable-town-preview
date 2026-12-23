// Works out both versions of a place from the same open data: today's streets and buildings, and the walkable plan.
// Output is plain geometry (meters, x east / y north) that the 3D side turns into models.
import {
  dist,
  lerp,
  area,
  signedArea,
  centroid,
  inPoly,
  lineDist,
  lineLen,
  segDist,
  minRect,
  rectPts,
  convexOverlap,
  tidy,
  hash,
  rng,
  Grid,
} from '../data/geo.js';
import * as K from './clip.js';
import { pickStyle } from './styles.js';

const DRIVE = {
  motorway: [9, 13],
  trunk: [9, 13],
  primary: [9.5, 14],
  secondary: [8, 12.5],
  tertiary: [6, 10],
  residential: [4.8, 8.5],
  unclassified: [4.6, 8],
  living_street: [4, 7],
  pedestrian: [0, 5],
  service: [2.8, 2.8],
};
const BIG = new Set(['primary', 'secondary', 'trunk']);
/** Businesses worth naming on a sign. Small offices and home businesses are left out. */
export const SIGN =
  /restaurant|store|shop(?!ping_cart)|cafe|coffee|\bbar\b|_bar\b|pub\b|brewery|bakery|eatery|\bbank|credit_union|hotel|motel|gym|theat|cinema|museum|library|supermarket|grocery|pharmacy|gas_station|worship|church|school|town_hall|courthouse|post_office|fire_station|hospital|music_venue|landmark/;
/** People per home, from the 2020 US home survey (EIA RECS table HC9.1) by kind of building. */
export const PER = { flat: 1.9, row: 2.4, house: 2.6 };
const CIVIC = /civic|education|religious|medical|military/,
  CIVIC_POI = /worship|library|town_hall|courthouse|museum|school|fire_station|police|hospital|historic|post_office|theat|landmark|monument/;

/** Streets with a right of way that fits between the buildings that really stand there. */
function prepStreets(d, c, world) {
  const g = new Grid(40);
  for (const b of d.buildings) if (b.area > 40) for (const p of b.pts) g.add(p, p);
  const out = [];
  for (const s of d.streets) {
    const w = DRIVE[s.cls];
    if (!w || s.link || (s.bridge && s.cls === 'motorway') || lineDist(c, s.pts) > world + 40) continue;
    if (s.cls === 'service' && lineLen(s.pts) < 40) continue;
    let [car, half] = w;
    if (s.oneway && BIG.has(s.cls)) {
      car *= 0.62;
      half *= 0.75;
    }
    if (s.cls !== 'service') {
      // tenth-percentile distance to the building fronts, both sides
      const ds = [];
      for (let i = 1; i < s.pts.length; i++) {
        const a = s.pts[i - 1],
          b = s.pts[i],
          n = Math.max(1, Math.round(dist(a, b) / 12));
        for (let k = 0; k < n; k++) {
          const p = lerp(a, b, k / n);
          let m = 25;
          for (const q of g.near(p, 22)) m = Math.min(m, dist(p, q));
          ds.push(m);
        }
      }
      ds.sort((a, b) => a - b);
      const near = ds[Math.floor(ds.length * 0.12)] ?? 25;
      half = Math.max(5.2, Math.min(half * 1.12, near - 0.2));
      car = Math.min(car, half - 1.6);
    }
    clipLine(s.pts, c, world).forEach((pts, i) => out.push({ ...s, id: s.id + (i ? '~' + i : ''), pts, car, half, len: lineLen(pts) }));
  }
  // Two one-way halves of the same avenue: remember the partner so the gap becomes a green median.
  for (const s of out)
    if (s.oneway && s.name && !s.mate) {
      const m = s.pts[Math.floor(s.pts.length / 2)];
      let best = null;
      for (const t of out)
        if (t !== s && t.oneway && t.name === s.name) {
          const q = lineDist(m, t.pts);
          if (q > 6 && q < 32 && (!best || q < best.q)) best = { t, q };
        }
      if (best) {
        s.mate = best.t;
        s.gap = best.q;
      }
    }
  return out;
}
/** The other side of the same divided avenue. */
const twin = (s, t) => t !== s && s.oneway && t.oneway && s.name && t.name === s.name;
/**
 * Pairs every point along a one-way half of a divided avenue with the point straight across the median.
 * Map data cuts the two halves at different places, so this looks at all pieces of the other half together.
 */
function across(s, streets) {
  const others = streets.filter((t) => twin(s, t));
  return walkLine(s.pts, 3).map((p) => {
    let best = null;
    for (const t of others)
      for (let i = 1; i < t.pts.length; i++) {
        const a = t.pts[i - 1],
          b = t.pts[i],
          L = dist(a, b);
        if (L < 0.1 || ((b.x - a.x) * p.u.x + (b.y - a.y) * p.u.y) / L > -0.5) continue;
        const k = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (L * L))),
          q = lerp(a, b, k),
          d = dist(p, q);
        if (d < 6 || d > 32 || (best && d >= best.d) || Math.abs((q.x - p.x) * p.u.x + (q.y - p.y) * p.u.y) > d * 0.3) continue;
        best = { q, d, t };
      }
    return { p, ...best };
  });
}
/** Centre lines of the medians, with the clear width between the kerbs at every point. */
function medianLines(streets) {
  const out = [],
    done = new Grid(8);
  for (const s of streets.filter((x) => x.oneway && x.mate).sort((a, b) => b.len - a.len)) {
    let run = [];
    const mine = [],
      flush = () => {
        if (run.length > 4) out.push({ name: s.name, core: s.core && s.kind !== 'today', pts: run });
        run = [];
      };
    for (const { p, q, d, t } of across(s, streets)) {
      const m = q && { ...lerp(p, q, 0.5), u: p.u, s: p.s, w: d - s.car - t.car };
      if (!m || m.w < 1.5 || [...done.near(m, 4)].some((z) => dist(z, m) < 4)) {
        flush();
        continue;
      }
      run.push(m);
      mine.push(m);
    }
    flush();
    for (const m of mine) done.add(m, m);
  }
  return out;
}

/** Keeps the parts of a line inside the drawn circle. */
function clipLine(pts, c, r) {
  const out = [];
  let run = [];
  for (const p of walkLine(pts, 12)) {
    if (dist(p, c) < r - 1) run.push({ x: p.x, y: p.y });
    else {
      if (run.length > 1) out.push(tidy(run, 0.15, false));
      run = [];
    }
  }
  if (run.length > 1) out.push(tidy(run, 0.15, false));
  return out;
}
const dirAt = (pts, i) => {
  const a = pts[Math.max(0, i - 1)],
    b = pts[Math.min(pts.length - 1, i + 1)],
    L = dist(a, b) || 1;
  return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
};
/** Points every `step` meters with direction and distance along the line. */
export function walkLine(pts, step) {
  const out = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i],
      L = dist(a, b);
    if (L < 0.05) continue;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L },
      n = Math.max(1, Math.round(L / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push({ ...lerp(a, b, k / n), u, s: s + (L * k) / n });
    s += L;
  }
  // soften the direction at bends so strips stay connected
  return out.map((p, i) => {
    const a = out[Math.max(0, i - 1)],
      b = out[Math.min(out.length - 1, i + 1)],
      x = a.u.x + b.u.x,
      y = a.u.y + b.u.y,
      L = Math.hypot(x, y) || 1;
    return { ...p, u: { x: x / L, y: y / L } };
  });
}
const off = (p, d) => ({ x: p.x - p.u.y * d, y: p.y + p.u.x * d }); // d > 0 is the left side

function streetIndex(streets) {
  const g = new Grid(30);
  for (const s of streets)
    for (let i = 1; i < s.pts.length; i++) {
      const a = s.pts[i - 1],
        b = s.pts[i],
        n = Math.ceil(dist(a, b) / 25) || 1;
      for (let k = 0; k <= n; k++) g.add(s, lerp(a, b, k / n), 14);
    }
  return {
    near: (p, r) => g.near(p, r),
    /** Is p on another street's roadway? A street that simply continues this one doesn't count. */
    onOther(p, own, m) {
      for (const s of g.near(p, 4)) if (s !== own && s !== own.mate && !continues(own, s) && lineDist(p, s.pts) < Math.max(s.car, 1.5) + m) return s;
      return null;
    },
    nearest(p, max = 30) {
      let b = null,
        bd = max;
      for (const s of g.near(p, max)) {
        const q = lineDist(p, s.pts) - s.half;
        if (q < bd) {
          bd = q;
          b = s;
        }
      }
      return b;
    },
  };
}
const contCache = new Map();
function continues(a, b) {
  if (!a.pts.length || !b.pts.length) return false;
  const k = a.id + '|' + b.id;
  if (contCache.has(k)) return contCache.get(k);
  let r = false;
  for (const [p, ip] of [
    [a.pts[0], 0],
    [a.pts[a.pts.length - 1], a.pts.length - 1],
  ])
    for (const [q, iq] of [
      [b.pts[0], 0],
      [b.pts[b.pts.length - 1], b.pts.length - 1],
    ])
      if (dist(p, q) < 1.6) {
        const u = dirAt(a.pts, ip),
          v = dirAt(b.pts, iq);
        if (Math.abs(u.x * v.x + u.y * v.y) > 0.88) r = true;
      }
  contCache.set(k, r);
  return r;
}

/** Cross-sections, measured from the street's centre line outward. */
function design(s, kind, seed) {
  const h = s.half,
    r = hash(s.name || s.id, seed, 'sec');
  s.kind = kind;
  s.bands = [];
  if (kind === 'ped') {
    s.car = 0;
    s.surface = 'pavers';
    s.trees = h > 6 ? [1.4] : [];
    s.lampAt = h * 0.45;
    return s;
  }
  const one = s.oneway && s.mate;
  if (kind === 'avenue' && one && s.medBike) {
    // the bike path runs in the median, so the kerb side has room for parking
    s.car = 3.3;
    s.median = 0;
    s.pocket = h > 8.6 ? 2.35 : 0;
    const k = s.car + s.pocket;
    s.plant = [k + 0.3, Math.min(k + 1.8, h - 1.8)];
  } else if (kind === 'avenue') {
    s.car = one ? 3.3 : Math.min(6.6, h - 6);
    s.median = !one && h > 12.4 ? 1.5 : 0;
    s.bands.push({ kind: 'bike', a: s.car + 0.5, b: s.car + 2.3, raised: true });
    s.plant = [s.car + 2.5, s.car + 4];
  } else if (kind === 'main') {
    s.car = h > 9.5 ? 5.3 : 3.1;
    s.parkSide = h > 9.5 ? (r < 0.5 ? 1 : -1) : 0;
    if (h > 10.5) s.bands.push({ kind: 'bike', a: s.car + 0.4, b: s.car + 2, raised: true });
    s.plant = [s.car + (h > 10.5 ? 2.2 : 0.3), s.car + (h > 10.5 ? 3.7 : 1.7)];
  } else if (kind === 'lane') {
    s.car = 2.7;
    s.plant = [3, 4.4];
    s.surface = 'setts';
  } else {
    // residential: a mix, so not every street gets the same treatment
    const v = r < 0.4 ? 'parking' : r < 0.65 ? 'yield' : r < 0.85 ? 'bike' : 'plain';
    s.variant = v;
    s.car = v === 'parking' ? Math.min(4.3, h - 2.6) : v === 'bike' ? Math.min(4.4, h - 2.6) : v === 'yield' ? 2.6 : 2.9;
    if (v === 'parking') s.parkSide = r < 0.2 ? 1 : -1;
    if (v === 'bike') s.bands.push({ kind: 'bikepaint', a: s.car - 1.6, b: s.car - 0.1 });
    s.plant = [s.car + 0.3, Math.min(s.car + 2, h - 1.7)];
  }
  if (s.plant[1] - s.plant[0] < 0.9) s.plant = null;
  return s;
}

/** Parking bays cut into the sidewalk, broken up by tree islands and kept clear of corners. */
function makePockets(s, ix) {
  const sd = outerSide(s);
  let run = [];
  s.pockets = [];
  const flush = () => {
    if (run.length > 7) s.pockets.push({ P: run, sides: [sd] });
    run = [];
  };
  for (const p of walkLine(s.pts, 2)) {
    if (ix.onOther(p, s, 9)) flush();
    else if (run.length > 20) {
      flush();
      run.skip = 3;
    } else if (run.skip) run.skip--;
    else run.push(p);
  }
  flush();
}
const bandPoly = (P, a, b) => {
  const r = [...P.map((q) => off(q, a)), ...P.map((q) => off(q, b)).reverse()];
  return signedArea(r) > 0 ? r : r.reverse();
};

const footprint = (b) => {
  if (b.fp) return b.fp;
  const r = minRect(b.pts);
  return (b.fp = r && r.fill > 0.86 ? rectPts(r) : signedArea(b.pts) > 0 ? b.pts : b.pts.slice().reverse());
};
const floorsOf = (b) => b.floors || (b.height ? Math.max(1, Math.round((b.height - (b.area < 260 ? 2 : 0.6)) / 3.3)) : b.area > 700 || b.area < 60 ? 1 : 2);
const isHouse = (b) =>
  !b.store && b.area >= 45 && b.area < 330 && floorsOf(b) <= 3 && !/commercial|industrial/.test(b.subtype) && !/retail|office|commercial/.test(b.cls);

/** The name people know a building by: its own, or that of the one big business inside. */
const known = (b) => {
  const n = b.name || (b.names?.length === 1 && b.area > 350 ? b.names[0].n : '');
  return /^\d+[-\d]* .*(,|street|avenue|road)/i.test(n) ? '' : n;
};
function existing(b, seed, extra = {}) {
  const fl = floorsOf(b),
    house = isHouse(b),
    civic = CIVIC.test(b.subtype) || b.civic;
  return {
    id: b.id,
    pts: footprint(b),
    stories: fl,
    height: b.height,
    use: house ? 'house' : civic ? 'civic' : /commercial/.test(b.subtype) || b.area > 330 ? 'box' : 'house',
    existing: true,
    name: known(b),
    names: b.names || [],
    cls: b.cls,
    sub: b.subtype,
    shape: b.roof || '',
    color: b.color,
    mat: b.mat,
    roofColor: b.roofColor,
    area: b.area,
    region: b.region,
    seed: hash(b.id, 'b'),
    shop: !!b.shop,
    ...extra,
  };
}

export function buildPlans(d, verdict, opts = {}) {
  contCache.clear();
  const seed = opts.seed ?? 1,
    c = verdict.c,
    R = opts.R || verdict.R || 200,
    world = R + 210,
    density = opts.density ?? 2; // 1 gentle, 2 balanced, 3 full
  // Gentle fills gaps with small buildings, Balanced rebuilds the middle, Bold makes full city blocks.
  const maxSt = [0, 3, Math.max(4, Math.min(5, verdict.max)), 6][density];
  const inWorld = (p, m = 0) => dist(p, c) < world + m;
  const bl = d.buildings.filter((b) => b.area > 14 && inWorld(b.c, -8)),
    bgrid = new Grid(40);
  for (const b of bl) {
    b.shop = b.civic = b.store = false;
    b.names = [];
    b.region = (d.place?.region || '').slice(-2);
    bgrid.add(b, b.c, Math.sqrt(b.area));
  }
  for (const p of d.pois) {
    if (!inWorld(p)) continue;
    for (const b of bgrid.near(p, 4))
      if (inPoly(p, b.pts)) {
        if (p.name && p.name.length < 30 && !/\b(inc|llc|ltd|corp|co)\b\.?$/i.test(p.name) && SIGN.test(p.cat) && !b.names.some((o) => o.n === p.name))
          b.names.push({ n: p.name, x: p.x, y: p.y });
        if (CIVIC_POI.test(p.cat)) b.civic = true;
        else if (/restaurant|shop|store|cafe|bar|bakery|salon|beauty|gym|bank|eatery|retail/.test(p.cat)) b.shop = true;
        // a small building with a shop in it is a storefront, unless the map says it is a home
        if (b.shop && !/resid|house|detached|apart|garage/.test(b.cls + b.subtype)) b.store = true;
      }
  }
  const base = prepStreets(d, c, world),
    pisland = d.parks.filter((p) => inWorld(centroid(p.pts), 150));
  const today = makeToday(d, base, bl, pisland, c, world, seed);
  const plan = !verdict.ok ? null : makePlan(d, base, bl, bgrid, pisland, c, R, world, seed, maxSt, density, verdict, opts);
  return { today, plan, c, R, world };
}

// ------------------------------------------------------------------------------------------------ today
function makeToday(d, base, bl, parks, c, world, seed) {
  const W = K.toC([K.disk(c, world)]),
    streets = base.map((s) => ({ ...s, kind: 'today', bands: [], plant: s.half - s.car > 3 ? [s.car + 0.3, s.car + 1.5] : null }));
  streets.forEach((s) => {
    if (s.mate) s.mate = streets.find((t) => t.id === s.mate.id) || null;
  });
  const ix = streetIndex(streets),
    G = ground(streets, W, parks, d.water, d.parking, true);
  const buildings = bl.map((b) => existing(b, seed)),
    bg = new Grid(30);
  for (const b of buildings) bg.add(b, centroid(b.pts), 12);
  const free = (p, m) => {
    for (const b of bg.near(p, m)) if (inPoly(p, b.pts) || b.pts.some((q, i) => segDist(p, q, b.pts[(i + 1) % b.pts.length]) < m)) return false;
    return true;
  };
  const out = { mode: 'today', streets, ...G, buildings, trees: [], props: [], cars: [], people: [], marks: [], plaza: [] };
  markStreets(out, ix, seed, false);
  const r = rng('t' + seed);
  for (const p of d.trees) if (dist(p, c) < world - 5 && free(p, 1.2)) out.trees.push({ ...p, h: 0.75 + r() * 0.4 });
  yardTrees(out, bl, G, ix, free, r, c, world, d.trees.length > 600 ? 0.25 : 0.5);
  parkTrees(out, parks, free, ix, r, c, world);
  lawnTrees(out, G, free, r, () => false, 260);
  const busy = Math.min(1, buildings.length / 320); // quiet roads in the country, lively ones in town
  for (const s of streets) if (/residential|tertiary|unclassified/.test(s.cls)) alongParking(out, s, ix, r, [1, -1], s.car - 1.1, 0.42 * busy * busy);
  for (const p of d.parking) {
    if (!inPolyDisk(p, c, world)) continue;
    parkingLot(out, p, r, free);
  }
  lamps(out, streets, ix, r, 48, 'lamp_modern');
  traffic(out, streets, ix, r, 0.05 + 0.45 * busy);
  return out;
}
const inPolyDisk = (p, c, w) => dist(centroid(p.pts), c) < w - 20;
function parkingLot(out, p, r, free) {
  const m = minRect(p.pts);
  if (!m || p.area < 200) return;
  let n = 0;
  for (let t = -m.hd + 3, row = 0; t < m.hd - 2 && n < 160; t += row++ % 2 ? 11.5 : 5.4)
    for (let s = -m.hw + 2; s < m.hw - 1.5; s += 2.75) {
      const q = { x: m.c.x + m.u.x * s + m.v.x * t, y: m.c.y + m.u.y * s + m.v.y * t };
      if (!inPoly(q, p.pts) || !free(q, 2.8)) continue;
      out.marks.push({ k: 'bay', x: q.x - m.u.x * 1.37, y: q.y - m.u.y * 1.37, a: Math.atan2(m.v.y, m.v.x), l: 5, w: 0.1 });
      if (r() < 0.42) {
        out.cars.push({ x: q.x, y: q.y, a: Math.atan2(m.v.y, m.v.x) + (r() < 0.5 ? Math.PI : 0), r: r() });
        n++;
      }
    }
}

/** Road, sidewalk, block, park and water surfaces, with rounded street corners. */
function ground(streets, W, parks, water, parking, today) {
  const roadL = streets.filter((s) => s.car > 0 && s.surface !== 'setts'),
    setts = streets.filter((s) => s.surface === 'setts'),
    ped = streets.filter((s) => s.kind === 'ped' || (s.cls === 'pedestrian' && today));
  let row = K.op('and', K.bufferLines(streets.filter((s) => !(s.cls === 'service' && today)).map((s) => ({ pts: s.pts, d: s.half }))), W);
  row = K.fillet(row, 1.5);
  let road = K.op('and', K.fillet(K.bufferLines(roadL.map((s) => ({ pts: s.pts, d: s.car }))), today ? 6 : 3.5), W);
  const sett = setts.length ? K.op('and', K.op('diff', K.bufferLines(setts.map((s) => ({ pts: s.pts, d: s.car }))), road), W) : [];
  let pav = ped.length ? K.op('and', K.op('diff', K.bufferLines(ped.map((s) => ({ pts: s.pts, d: s.half }))), K.offset(road, 0.15)), W) : [];
  for (const s of streets)
    for (const k of s.pockets || []) road = K.op('or', road, K.toC([bandPoly(k.P, k.sides[0] * (s.car - 0.4), k.sides[0] * (s.car + s.pocket))]));
  // the strip between the two halves of a divided avenue
  const med = [];
  for (const s of streets)
    if (s.oneway && s.mate) {
      const A = across(s, streets);
      for (let i = 1; i < A.length; i++) {
        const a = A[i - 1],
          b = A[i];
        if (!a.q || !b.q || dist(a.q, b.q) > 9) continue;
        const r = [a.p, b.p, b.q, a.q].map(({ x, y }) => ({ x, y })),
          z = signedArea(r);
        if (Math.abs(z) > 0.5) med.push(z > 0 ? r : r.reverse());
      }
    }
  // a walking street stops at the kerb of a planted median
  if (med.length && pav.length) pav = K.op('diff', pav, K.offset(K.union(K.toC(med)), 0.3));
  const all = K.union([...road, ...sett, ...pav]);
  const median = med.length
    ? K.offset(
        K.offset(
          K.op(
            'diff',
            K.op('and', K.offset(K.offset(K.union(K.toC(med)), 0.3), -0.3), W),
            K.op('or', all, K.bufferLines(streets.filter((s) => !s.mate).map((s) => ({ pts: s.pts, d: Math.max(s.car, 1) + 1 })))),
          ),
          -0.8,
        ),
        0.7,
      )
    : [];
  let walk = K.op('diff', K.op('diff', row, all), median);
  const blocks = K.op('diff', W, K.op('or', row, all));
  // leftover islands in the middle of a junction are planted, not paved
  const isl = K.groups(K.offset(K.offset(walk, -0.7), 0.7)).filter(
    (g) =>
      area(g.outer) < 2500 &&
      !g.holes.length &&
      !K.op('and', K.offset(K.toC([g.outer]), 0.6), blocks).length &&
      !K.op('and', K.offset(K.toC([g.outer]), 0.6), pav).length,
  );
  if (isl.length && !today) {
    const p = K.toC(isl.map((g) => g.outer));
    walk = K.op('diff', walk, p);
    median.push(...p);
  }
  const wat = K.op('and', K.toC(water.map((p) => p.pts)), W);
  const pk = K.op(
    'diff',
    K.op(
      'and',
      K.toC(parks.filter((p) => !['school', 'plaza'].includes(p.kind)).map((p) => (signedArea(p.pts) > 0 ? p.pts : p.pts.slice().reverse()))),
      blocks,
    ),
    wat,
  );
  const lots = parking.length ? K.op('diff', K.op('and', K.toC(parking.map((p) => (signedArea(p.pts) > 0 ? p.pts : p.pts.slice().reverse()))), W), all) : [];
  return { road, setts: sett, pavers: pav, walk, median, blocks, water: wat, park: pk, lots };
}

/** Lane lines, crosswalks, bike paint, kerbside bands and street trees along every street. */
function markStreets(out, ix, seed, plan) {
  out.strips = [];
  out.corners = [];
  for (const s of out.streets) {
    if (s.cls === 'service' || s.kind === 'ped' || !s.car) continue;
    const L = walkLine(s.pts, 2),
      runs = [];
    let cur = null;
    for (const p of L) {
      const o = ix.onOther(p, s, 4.2);
      if (o) {
        if (cur) {
          cur.endAt = o;
          runs.push(cur);
          cur = null;
        }
        cur = null;
        p.o = o;
        continue;
      }
      if (!cur) {
        cur = { p: [], startAt: L[L.indexOf(p) - 1]?.o };
      }
      cur.p.push(p);
    }
    if (cur) runs.push(cur);
    for (const run of runs) {
      const P = run.p;
      if (P.length < 3) continue;
      const len = P[P.length - 1].s - P[0].s;
      for (const [q, o, dir] of [
        [P[0], run.startAt, 1],
        [P[P.length - 1], run.endAt, -1],
      ]) {
        if (!o || o.cls === 'service' || len < 14) continue;
        if (!plan && !(BIG.has(s.cls) || BIG.has(o.cls) || s.cls === 'tertiary')) continue;
        const a = Math.atan2(q.u.y, q.u.x);
        out.marks.push({ k: 'zebra', x: q.x - q.u.x * dir * 0.6, y: q.y - q.u.y * dir * 0.6, a, w: s.car * 2 - 0.7, l: 2.8 });
        const st = off({ x: q.x + q.u.x * dir * 2.6, y: q.y + q.u.y * dir * 2.6, u: q.u }, s.oneway ? 0 : (s.car / 2) * dir);
        out.marks.push({ k: 'line', x: st.x, y: st.y, a, l: 0.45, w: s.oneway ? s.car * 2 - 0.6 : s.car - 0.4 });
        if (s.name && o.name && s.name !== o.name && !/[0-9a-f]{8}-/.test(s.name + o.name)) {
          const sd = s.mate ? outerSide(s) : dir,
            e = off({ x: q.x + q.u.x * dir * 1.2, y: q.y + q.u.y * dir * 1.2, u: q.u }, sd * (s.car + 1.1)),
            k = [s.name, o.name].sort().join('|');
          let v = null,
            vd = 1e9;
          for (let i = 1; i < o.pts.length; i++) {
            const z = segDist(q, o.pts[i - 1], o.pts[i]);
            if (z < vd) {
              vd = z;
              v = Math.atan2(o.pts[i].y - o.pts[i - 1].y, o.pts[i].x - o.pts[i - 1].x);
            }
          }
          if (!out.corners.some((z) => z.k === k && dist(z, e) < 30))
            out.corners.push({
              k,
              x: e.x,
              y: e.y,
              blades: [
                { name: s.name, a },
                { name: o.name, a: v },
              ],
            });
        }
        if (o.kind !== 'ped' && (BIG.has(s.cls) || s.cls === 'tertiary') && (BIG.has(o.cls) || o.cls === 'tertiary')) {
          const sp = off({ x: q.x, y: q.y, u: q.u }, -(s.car + 0.8) * dir);
          out.props.push({ k: 'signal', x: sp.x, y: sp.y, a: Math.atan2(q.u.x * dir, -q.u.y * dir) });
        } else if (o.kind !== 'ped' && hash(q.x | 0, q.y | 0) < 0.7) {
          const sp = off({ x: q.x + q.u.x * dir * 2, y: q.y + q.u.y * dir * 2, u: q.u }, (s.car + 0.7) * dir);
          out.props.push({ k: 'stop_sign', x: sp.x, y: sp.y, a: a + (dir > 0 ? Math.PI : 0) + Math.PI / 2 });
        }
      }
      const inner = P.filter((q) => q.s > P[0].s + 3 && q.s < P[P.length - 1].s - 3);
      const strip = (a, b, kind, sides = [1, -1]) => {
        for (const sd of sides) if (inner.length > 2) out.strips.push({ kind, l: inner.map((q) => off(q, sd * a)), r: inner.map((q) => off(q, sd * b)) });
      };
      const sides = s.mate ? [outerSide(s)] : [1, -1];
      for (const b of s.bands) strip(b.a, b.b, b.kind, sides);
      for (const k of run === runs[0] ? s.pockets || [] : [])
        out.strips.push({ kind: 'edge', l: k.P.map((q) => off(q, k.sides[0] * (s.car - 0.05))), r: k.P.map((q) => off(q, k.sides[0] * (s.car + 0.07))) });
      if (s.median) strip(-s.median, s.median, 'medgrass', [1]);
      if (s.plant && (s.kind === 'today' || s.kind === 'street' || s.kind === 'avenue')) strip(s.plant[0], s.plant[1], 'verge', sides);
      if (s.car >= 4 && !s.oneway && !s.median && (s.kind !== 'street' || s.variant !== 'yield') && (s.kind !== 'today' || s.cls !== 'residential'))
        strip(-0.06, 0.06, s.kind === 'today' && BIG.has(s.cls) ? 'yellow' : 'dash', [1]);
      if (s.kind === 'today' && BIG.has(s.cls) && s.car > 6) strip(s.car / 2 - 0.06, s.car / 2 + 0.06, 'dash');
      if (s.kind === 'avenue' && s.car > 5) strip((s.car + (s.median || 0)) / 2 + 0.3, (s.car + (s.median || 0)) / 2 + 0.42, 'dash');
      s.runs = (s.runs || []).concat([{ P: inner, sides }]);
    }
  }
}
const outerSide = (s) => {
  const L = walkLine(s.pts, 8),
    m = L[Math.floor(L.length / 2)];
  return lineDist(off(m, 4), s.mate.pts) > lineDist(off(m, -4), s.mate.pts) ? 1 : -1;
};

function alongParking(out, s, ix, r, sides, d, fill, runs = s.runs) {
  for (const run of runs || [])
    for (const sd of sides) {
      let next = 5;
      const s0 = run.P[0]?.s || 0,
        e = run.P[run.P.length - 1]?.s || 0;
      for (const q of run.P) {
        if (q.s - s0 < (runs === s.pockets ? next - 2 : next) || q.s > e - (runs === s.pockets ? 2.4 : 5)) continue;
        next = q.s - s0 + 6.1 + r() * 0.8;
        if (r() > fill) continue;
        const p = off(q, sd * d);
        out.cars.push({ x: p.x, y: p.y, a: Math.atan2(q.u.y, q.u.x) + (sd > 0 ? Math.PI : 0), r: r() });
      }
    }
}
function traffic(out, streets, ix, r, rate) {
  for (const s of streets) {
    if (!s.car || s.kind === 'lane' || s.cls === 'service') continue;
    for (const run of s.runs || []) {
      let next = 8 + r() * 40;
      const s0 = run.P[0]?.s || 0;
      for (const q of run.P) {
        if (q.s - s0 < next) continue;
        next = q.s - s0 + ((BIG.has(s.cls) ? 24 : 70) / rate) * (0.4 + r() * 1.4);
        const sd = s.oneway ? 0 : r() < 0.5 ? 1 : -1,
          d = s.oneway ? (r() - 0.5) * s.car : s.car > 6 && s.kind !== 'today' ? (s.car + (s.median || 0)) / 2 : Math.min(s.car * 0.42, 2);
        const p = off(q, sd * d);
        out.cars.push({ x: p.x, y: p.y, a: Math.atan2(q.u.y, q.u.x) + (sd > 0 ? Math.PI : 0), r: r(), moving: true, bus: BIG.has(s.cls) && r() < 0.07 });
      }
    }
  }
}
function lamps(out, streets, ix, r, gap, kind) {
  for (const s of streets) {
    if (s.cls === 'service' || !s.runs) continue;
    const at = s.lampAt || (s.plant ? (s.plant[0] + s.plant[1]) / 2 : s.car + 0.6);
    let sd = 1;
    for (const run of s.runs) {
      let next = 7;
      const s0 = run.P[0]?.s || 0;
      for (const q of run.P) {
        if (q.s - s0 < next) continue;
        next = q.s - s0 + gap / 2;
        sd = run.sides.length > 1 ? -sd : run.sides[0];
        const p = off(q, sd * at);
        out.props.push({ k: kind, x: p.x, y: p.y, a: Math.atan2(q.u.y, q.u.x) + (sd > 0 ? 0 : Math.PI) });
      }
    }
  }
}
function yardTrees(out, bl, G, ix, free, r, c, world, rate) {
  for (const b of bl) {
    if (!isHouse(b)) continue;
    for (let k = 0; k < 2; k++) {
      if (r() > rate) continue;
      const a = r() * 6.28,
        d = Math.sqrt(b.area) * 0.6 + 3 + r() * 5,
        p = { x: b.c.x + Math.cos(a) * d, y: b.c.y + Math.sin(a) * d };
      if (dist(p, c) > world - 4 || !free(p, 2.2)) continue;
      const s = ix.nearest(p, 3);
      if (s && lineDist(p, s.pts) < s.half) continue;
      out.trees.push({ ...p, h: 0.55 + r() * 0.5, yard: true });
    }
  }
}
function parkTrees(out, parks, free, ix, r, c, world) {
  const g = new Grid(12);
  for (const t of out.trees) g.add(t, t);
  for (const pk of parks) {
    if (['pitch', 'school', 'plaza'].includes(pk.kind)) continue;
    const xs = pk.pts.map((q) => q.x),
      ys = pk.pts.map((q) => q.y),
      x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      h = Math.max(...ys) - y0,
      n = Math.min(260, pk.area / (pk.kind === 'wood' ? 55 : 170));
    for (let k = 0; k < n * 2.2; k++) {
      const p = { x: x0 + r() * w, y: y0 + r() * h };
      if (!inPoly(p, pk.pts) || dist(p, c) > world - 4 || !free(p, 4) || ix.nearest(p, 1)) continue;
      if ([...g.near(p, 6)].some((t) => dist(t, p) < 6)) continue;
      const t = { ...p, h: 0.7 + r() * 0.55 };
      g.add(t, t);
      out.trees.push(t);
    }
  }
}

// ------------------------------------------------------------------------------------------------ the walkable plan
function makePlan(d, base, bl, bgrid, parks, c, R, world, seed, maxSt, density, verdict, opts) {
  const W = K.toC([K.disk(c, world)]),
    H = (...k) => hash(...k, seed),
    inCore = (p, m = 0) => dist(p, c) < R + m;
  let streets = base
    .filter((s) => !(s.cls === 'service' && inCore(s.pts[Math.floor(s.pts.length / 2)], 10)))
    .map((s) => ({ ...s, mate: null, m0: s.mate && s.mate.id }));
  streets.forEach((s) => {
    s.mate = s.m0 ? streets.find((t) => t.id === s.m0) || null : null;
  });
  // Which street is the heart of the place? The one with the most shops along it.
  const count = new Map();
  for (const s of streets) {
    if (s.cls === 'service' || s.cls === 'motorway') continue;
    let n = 0;
    for (const p of d.pois) if (inCore(p) && lineDist(p, s.pts) < s.half + 22) n++;
    const k = s.name || s.id,
      e = count.get(k) || { n: 0, len: 0, big: false };
    e.n += n;
    e.len += s.len;
    e.big ||= BIG.has(s.cls);
    count.set(k, e);
  }
  const rank = [...count.entries()].filter(([, e]) => e.n > 2).sort((a, b) => b[1].n - a[1].n),
    mainName = rank[0]?.[0],
    pedNames = rank
      .filter(([k, e]) => k !== mainName && !e.big)
      .slice(0, density === 3 ? 2 : 1)
      .map(([k]) => k),
    pedName = pedNames[0];
  // Avenues with a wide median: the widest gets a bike path in it, and so do about half of the others.
  const wide = new Map();
  for (const s of streets)
    if (s.oneway && s.mate && BIG.has(s.cls) && s.pts.some((p) => inCore(p)))
      for (const { d } of across(s, streets)) if (d) (wide.get(s.name) || wide.set(s.name, []).get(s.name)).push(d - 6.6);
  const medBike = new Set(
    [...wide]
      .map(([n, w]) => ({ n, w: w.sort((a, b) => a - b)[Math.floor(w.length * 0.3)], len: w.length }))
      .filter((x) => x.w > 4.6 && x.len > 12)
      .sort((a, b) => b.w - a.w)
      .filter((x, i) => i === 0 || H(x.n, 'medbike') < 0.5)
      .map((x) => x.n),
  );
  for (const s of streets) {
    s.medBike = medBike.has(s.name);
    const near = s.pts.some((p) => inCore(p)) || inCore(lerp(s.pts[0], s.pts[s.pts.length - 1], 0.5)),
      k = s.name || s.id;
    s.core = near;
    if (!near || s.cls === 'motorway' || s.cls === 'service') {
      s.kind = 'today';
      s.bands = [];
      s.plant = s.half - s.car > 3 ? [s.car + 0.3, s.car + 1.5] : null;
      continue;
    }
    if (pedNames.includes(k) && lineDist(c, s.pts) < R * 0.55 && s.len < 260) design(s, 'ped', seed);
    else design(s, BIG.has(s.cls) && s.half > 9 ? 'avenue' : k === mainName || s.cls === 'tertiary' || BIG.has(s.cls) ? 'main' : 'street', seed);
  }
  // Keep civic and historic buildings, anything already dense, and a share of today's houses.
  const keep = new Set(),
    keptHouses = [0, 1.1, 0.3, 0.03][density];
  for (const b of bl) {
    if (!inCore(b.c)) {
      keep.add(b);
      continue;
    }
    const f = dist(b.c, c) / R;
    if (b.area < 40) continue;
    if (
      ((CIVIC.test(b.subtype) || b.civic) && b.area < 9000) ||
      (floorsOf(b) >= 4 && b.area > 200) ||
      (isHouse(b) && !b.shop && H(b.id, 'k') < keptHouses * (0.25 + f * 1.5)) ||
      (b.shop && b.area < 900 && floorsOf(b) >= 2 && H(b.id, 'k') < [0, 1, 0.6, 0.35][density]) ||
      (density === 1 && !isHouse(b) && b.area < 6000 && H(b.id, 'k') < 0.7)
    )
      keep.add(b);
  }
  const kg = new Grid(40);
  for (const b of keep) {
    const p = footprint(b);
    kg.add({ b, p }, b.c, Math.sqrt(b.area) + 8);
  }
  const hitsKeep = (poly, m) => {
    for (const k of kg.near(centroid(poly), 12)) if (convexOverlap(poly, k.p, m)) return true;
    return false;
  };
  const openLand = parks
    .filter((p) => ['park', 'cemetery', 'playground', 'pitch', 'wood', 'school'].includes(p.kind))
    .map((p) => p.pts)
    .concat(d.water.map((w) => w.pts));
  const onOpen = (p) => openLand.some((o) => inPoly(p, o));
  // Superblocks get new small streets so nobody walks around a mall-sized block.
  const rowOf = (list) => K.fillet(K.op('and', K.bufferLines(list.map((s) => ({ pts: s.pts, d: s.half }))), W), 1.5);
  let blocks = K.groups(K.op('diff', W, rowOf(streets))),
    added = 0;
  for (const b of blocks) {
    const m = minRect(b.outer),
      A = area(b.outer);
    if (!m || !inCore(m.c, 40) || A < [0, 26000, 13000, 9500][density]) continue;
    for (const [axis, h1, h2, ax] of [
      ['v', m.hw, m.hd, m.v],
      ['u', m.hd, m.hw, m.u],
    ]) {
      const cross = axis === 'v' ? m.u : m.v,
        n = Math.round((2 * h1) / [0, 130, 92, 78][density]) - 1;
      if (n < 1) continue;
      for (let k = 1; k <= n; k++) {
        const o = -h1 + (2 * h1 * k) / (n + 1);
        let run = [];
        const flush = () => {
          if (run.length > 11 && inCore(run[run.length >> 1])) {
            const a = run[0],
              z = run[run.length - 1],
              ped = H('n', o | 0, a.x | 0) < 0.42,
              s = { id: 'new' + added++, cls: 'new', name: '', half: ped ? 6 : 7, car: 2.7, isNew: true, core: true, pts: [a, z] };
            for (const e of [0, 1]) {
              const p = s.pts[e],
                q = s.pts[1 - e],
                L = dist(p, q),
                u = { x: (p.x - q.x) / L, y: (p.y - q.y) / L };
              for (let t = 0; t < 17; t += 1) {
                const w = { x: p.x + u.x * t, y: p.y + u.y * t };
                if (streets.some((x) => lineDist(w, x.pts) < 1.2)) {
                  s.pts[e] = w;
                  break;
                }
                if (t === 16) s.pts[e] = { x: p.x + u.x * 6, y: p.y + u.y * 6 };
              }
            }
            s.len = lineLen(s.pts);
            design(s, ped ? 'ped' : 'lane', seed);
            streets.push(s);
          }
          run = [];
        };
        for (let t = -h2 - 1; t <= h2 + 1; t += 4) {
          const p = { x: m.c.x + cross.x * o + ax.x * t, y: m.c.y + cross.y * o + ax.y * t },
            w = 7.5,
            box = [
              [-w, -2],
              [w, -2],
              [w, 2],
              [-w, 2],
            ].map(([i, j]) => ({ x: p.x + cross.x * i + ax.x * j, y: p.y + cross.y * i + ax.y * j }));
          if (inPoly(p, b.outer) && !b.holes.some((q) => inPoly(p, q)) && !onOpen(p) && !hitsKeep(signedArea(box) > 0 ? box : box.reverse(), 0)) run.push(p);
          else flush();
        }
        flush();
      }
    }
  }
  const outer = K.op('diff', W, K.toC([K.disk(c, R + 25)])),
    lotsOut = d.parking.filter((p) => !inCore(centroid(p.pts), 20)),
    ix = streetIndex(streets);
  for (const s of streets) if (s.pocket) makePockets(s, ix);
  const G = ground(streets, W, parks, d.water, lotsOut, false);
  G.lots = K.op('and', G.lots, outer);
  blocks = K.groups(G.blocks);
  const out = { mode: 'plan', streets, ...G, buildings: [], trees: [], props: [], cars: [], people: [], marks: [], plaza: [], courts: [], stats: null };
  markStreets(out, ix, seed, true);
  // A square: the most central mid-sized block (or part of one) stays open.
  const inner = blocks.map((b) => ({ b, m: minRect(b.outer), A: area(b.outer) })).filter((x) => x.m && inCore(x.m.c, -30) && x.A > 900);
  let square = inner
    .filter((x) => x.A < 6500 && x.m.hd > 13 && ![...keep].some((k) => dist(k.c, x.m.c) < 90 && k.area > 45 && inPoly(k.c, x.b.outer)) && !onOpen(x.m.c))
    .sort((a, b) => dist(a.m.c, c) - dist(b.m.c, c))[0];
  let sq = null;
  if (square && dist(square.m.c, c) < R * 0.55) {
    sq = square.b.outer;
    square.b.square = true;
  } else {
    // carve one out of the most central bigger block, open to its street
    for (const x of inner.sort((a, b) => dist(a.m.c, c) - dist(b.m.c, c)).slice(0, 8)) {
      const ring = tidy(x.b.outer, 0.5);
      let best = null;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length],
          L = dist(a, b);
        if (L < 40) continue;
        const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L },
          n = { x: -u.y, y: u.x },
          w = Math.min(46, L * 0.55),
          dp = Math.min(38, x.m.hd * 1.25),
          s = (L - w) / 2,
          q = [
            [s, 0],
            [s + w, 0],
            [s + w, dp],
            [s, dp],
          ].map(([p, t]) => ({ x: a.x + u.x * p + n.x * t, y: a.y + u.y * p + n.y * t }));
        if (hitsKeep(q, 1) || !q.every((p, j) => j < 2 || inPoly(p, ring)) || onOpen(centroid(q))) continue;
        const sc = -dist(centroid(q), c);
        if (!best || sc > best.sc) best = { sc, q };
      }
      if (best) {
        sq = best.q;
        break;
      }
    }
  }
  if (sq) {
    out.plaza.push(sq);
    makeSquare(out, sq, H, seed);
  }
  // Parcels along every block edge.
  const placed = new Grid(40),
    mixD = [0, 0.12, 0.36, 0.72][density];
  let homes = 0,
    people = 0,
    shops = 0,
    pid = 0;
  const counts = {};
  if (sq) placed.add({ p: sq }, centroid(sq), 32);
  const free = (poly, m) => {
    const ce = centroid(poly);
    for (const q of placed.near(ce, 14)) if (convexOverlap(poly, q.p, m)) return false;
    return true;
  };
  for (const bk of blocks) {
    const bc = centroid(bk.outer);
    if (dist(bc, c) > R + 160 || bk.square) continue;
    const A = area(bk.outer);
    if (A < 260) {
      if (inCore(bc)) out.plaza.push(bk.outer);
      continue;
    }
    for (const ring0 of [bk.outer, ...bk.holes]) {
      const ring = tidy(ring0, 0.7),
        n = ring.length;
      if (n < 3) continue;
      let per = 0;
      for (let i = 0; i < n; i++) per += dist(ring[i], ring[(i + 1) % n]);
      const thick = (2 * A) / per,
        L = ring.map((a, i) => dist(a, ring[(i + 1) % n]));
      const info = ring.map((a, i) => {
        const b = ring[(i + 1) % n],
          m = lerp(a, b, 0.5),
          s = L[i] > 5 ? ix.nearest(m, 6) : null,
          f = dist(m, c) / R;
        const mixed = s && s.cls !== 'motorway' && (s.kind === 'main' || s.kind === 'avenue' || s.kind === 'ped' || f < mixD);
        return { s, mixed, D: Math.min(mixed ? 17 : 13.5, Math.max(8, thick * 1.02)) };
      });
      const order = ring.map((_, i) => i).sort((a, b) => info[b].mixed - info[a].mixed || L[b] - L[a]);
      for (const i of order) {
        const a = ring[i],
          b = ring[(i + 1) % n],
          s = info[i].s;
        if (L[i] < 7 || !s) continue;
        const u = { x: (b.x - a.x) / L[i], y: (b.y - a.y) / L[i] },
          nn = { x: -u.y, y: u.x };
        let t = 0,
          k = 0;
        while (t < L[i] - 4.5) {
          const id = `${a.x | 0}:${a.y | 0}:${k++}`,
            probe = { x: a.x + u.x * (t + 6), y: a.y + u.y * (t + 6) },
            f = dist(probe, c) / R;
          if (f > 1) {
            t += 6;
            continue;
          }
          let mixed = info[i].mixed,
            type,
            w,
            D = info[i].D,
            sb = 0;
          const r = H(id, 't'),
            rw = H(id, 'w');
          if (mixed) {
            type = 'mixed';
            w = density === 3 ? 14 + rw * 18 : density === 1 ? 7.5 + rw * 9 : 9 + rw * 17;
            if (density === 1 && r < 0.3) {
              t += 7 + rw * 9; // a garden, a yard or today's gap stays
              continue;
            }
          } else {
            const e = 1 - f,
              w0 = [
                [1.5, 0.7, 0.4, 0.35, 0],
                [0.3, 0.28, 0.3, 1.1, 0.75 * (0.4 + e)],
                [0, 0, 0.12, 0.7, 2.6 * (0.4 + e)],
              ][density - 1],
              sum = w0.reduce((x, y) => x + y);
            let q = r * sum,
              j = 0;
            while (j < 4 && (q -= w0[j]) > 0) j++;
            type = ['yard', 'duplex', 'triplex', 'town', 'apart'][j];
            w = [9, 10 + rw * 2, 9.5 + rw * 2, 5.8 * (3 + Math.floor(rw * 4)), 16 + rw * 12][j];
            sb = [0, 3, 2.2, 2.4, 1.4][j];
            if (type === 'yard') {
              t += w * 0.5;
              continue;
            }
          }
          if (L[i] - t - w < 6) w = L[i] - t;
          w = Math.min(w, L[i] - t);
          const rect = (w1, D1, sb1) =>
            [
              [t, sb1],
              [t + w1, sb1],
              [t + w1, D1],
              [t, D1],
            ].map(([p, q]) => ({ x: a.x + u.x * p + nn.x * q, y: a.y + u.y * p + nn.y * q }));
          // shrink around neighbours, kept buildings and the block's shape until it fits
          let poly = null;
          for (const [kw, kd] of [
            [1, 1],
            [1, 0.8],
            [0.7, 1],
            [0.5, 0.85],
            [0.36, 0.8],
          ]) {
            const w1 = w * kw,
              D1 = sb + Math.max(7, (D - sb) * kd);
            if (w1 < 4.6) break;
            const q = rect(w1, D1, sb),
              m = centroid(q);
            if (!free(q, -0.05) || hitsKeep(q, 1.2) || onOpen(m) || q.some(onOpen)) continue;
            const cl = K.fromC(K.op('and', K.toC([q]), K.toC([bk.outer, ...bk.holes])))
              .map((z) => tidy(z, 0.15))
              .sort((x, y) => area(y) - area(x))[0];
            if (!cl || area(cl) < area(q) * 0.72 || area(cl) < 40) continue;
            poly = signedArea(cl) > 0 ? cl : cl.reverse();
            w = w1;
            break;
          }
          if (!poly) {
            t += 3;
            continue;
          }
          const id2 = pid++,
            m = centroid(poly);
          placed.add({ p: poly }, m, Math.sqrt(area(poly)) * 0.8);
          let st = {
            mixed: maxSt - Math.floor(f * f * 2.2),
            duplex: 2,
            triplex: 3,
            town: density === 1 ? 2 : 3,
            apart: Math.max(3, maxSt - 1 - Math.floor(f * 1.6)),
          }[type];
          if (density === 3) st = { mixed: 6 - Math.floor(f * f * 1.6), apart: 5 - Math.floor(f * f * 1.4), town: 4, triplex: 3 }[type] ?? st;
          const v = H(id, 'v');
          if ((type === 'mixed' || type === 'apart') && st > 2) st += v < (density === 1 ? 0.55 : 0.24) ? -1 : v > 0.9 && st < maxSt ? 1 : 0;
          if (s.kind === 'avenue' && type === 'mixed' && v > 0.4) st = Math.max(st, Math.min(maxSt, st + 1));
          st = Math.max(2, Math.min(6, st));
          const style = pickStyle(opts.style || 'mix', type, m, H(id, 's'), hash(Math.floor(m.x / 85), Math.floor(m.y / 85), seed), d.place?.region);
          const units = type === 'town' ? Math.max(1, Math.round(w / 5.8)) : 1;
          const front = { x: -nn.x, y: -nn.y };
          if (units > 1 && poly.length === 4)
            for (let q = 0; q < units; q++) {
              const P = (e0, e1, z) => lerp(poly[e0], poly[e1], z),
                up = [P(0, 1, q / units), P(0, 1, (q + 1) / units), P(3, 2, (q + 1) / units), P(3, 2, q / units)];
              out.buildings.push({ id: id2 + '.' + q, pts: up, stories: st, use: 'town', style, seed: H(id, 'u', q), front, row: id2, unit: q, units });
            }
          else out.buildings.push({ id: '' + id2, pts: poly, stories: st, use: type, style, seed: H(id, 'u'), front, street: s.kind });
          const fl = area(poly);
          const add =
            type === 'mixed' ? (fl * 0.82 * (st - 1)) / 88 : type === 'apart' ? (fl * 0.82 * st) / 88 : type === 'town' ? units : type === 'triplex' ? 3 : 2;
          homes += add;
          people += add * (type === 'mixed' || type === 'apart' ? PER.flat : PER.row);
          if (type === 'mixed') shops += Math.max(1, Math.round(w / 8));
          counts[type] = (counts[type] || 0) + 1;
          if (type === 'mixed' && s.half - s.car > 5 && H(id, 'cafe') < 0.5) out.cafes = (out.cafes || []).concat([{ a, u, nn, t: t + w * 0.5, w }]);
          t += w + (mixed || type === 'town' || type === 'apart' ? (H(id, 'g') < 0.16 ? 2.4 : 0) : 2.6);
        }
      }
    }
    if (inCore(bc)) out.courts.push(bk.outer);
  }
  for (const b of keep) out.buildings.push(existing(b, seed, { kept: inCore(b.c) }));
  // Street life.
  const bg = new Grid(30);
  for (const b of out.buildings) bg.add(b, centroid(b.pts), 12);
  const clear = (p, m) => {
    for (const b of bg.near(p, m)) if (inPoly(p, b.pts) || b.pts.some((q, i) => segDist(p, q, b.pts[(i + 1) % b.pts.length]) < m)) return false;
    return true;
  };
  const r = rng('p' + seed);
  plantMedians(out, ix, medBike, rng('med' + seed), clear);
  streetLife(out, ix, r, clear, c, R, d.place?.region);
  for (const p of d.trees) if (dist(p, c) < world - 5 && clear(p, 2) && !(inCore(p) && ix.nearest(p, 1))) out.trees.push({ ...p, h: 0.75 + r() * 0.4 });
  const keptList = [...keep];
  yardTrees(out, keptList, G, ix, clear, r, c, world, 0.5);
  parkTrees(out, parks, clear, ix, r, c, world);
  courtyards(out, blocks, clear, r, inCore, ix, sq, K.toC([K.disk(c, R)]));
  for (const p of lotsOut) if (inPolyDisk(p, c, world)) parkingLot(out, p, r, (q, m) => !inCore(q, 27) && clear(q, m));
  lawnTrees(out, G, clear, r, (p) => inCore(p), 230);
  for (const pk of parks)
    if (pk.kind === 'playground' || (pk.kind === 'park' && pk.area > 2500)) {
      const q = centroid(pk.pts);
      if (inPoly(q, pk.pts) && inCore(q, 100) && clear(q, 7)) out.props.push({ k: 'playground', x: q.x, y: q.y, a: r() * 6 });
    }
  const tally = (list) => {
    let h = 0,
      p = 0;
    for (const b of list) {
      if (!inCore(b.c)) continue;
      const n = isHouse(b) ? 1 : /apart|resid/.test(b.cls + b.subtype) ? (b.area * floorsOf(b)) / 110 : 0;
      h += n;
      p += n * (n === 1 ? PER.house : PER.flat);
    }
    return [h, p];
  };
  const [oldHomes, oldPeople] = tally(bl),
    [keptHomes, keptPeople] = tally(keptList);
  const round = (n) => Math.round(n / 10) * 10,
    park = d.parking.filter((p) => inCore(centroid(p.pts))).reduce((n, p) => n + p.area, 0);
  out.stats = {
    homesNow: round(oldHomes),
    homes: round(homes + keptHomes),
    peopleNow: round(oldPeople),
    people: round(people + keptPeople),
    shops: Math.round(shops),
    parking: Math.round(park / 25),
    kept: keptList.filter((b) => inCore(b.c) && b.area > 45).length,
    trees: out.trees.filter((t) => inCore(t)).length,
    newStreets: added,
    max: maxSt,
    counts,
    main: mainName && !/-/.test(mainName) ? mainName : '',
    ped: pedName && !/[0-9a-f]{8}-/.test(pedName) ? pedName : '',
    square: !!sq,
  };
  return out;
}

function makeSquare(out, sq, H, seed) {
  const m = minRect(sq),
    at = (s, t) => ({ x: m.c.x + m.u.x * s + m.v.x * t, y: m.c.y + m.u.y * s + m.v.y * t }),
    ang = Math.atan2(m.u.y, m.u.x),
    r = rng('sq' + seed);
  out.props.push({ k: 'fountain', ...at(0, 0), a: ang });
  out.squareC = m;
  // bigger squares get lawns with trees between the crossing paths
  const lawns = m.hd > 18 && m.hw > 20;
  out.beds = [];
  if (lawns)
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const q = [
          [6, 5],
          [m.hw - 7.5, 5],
          [m.hw - 7.5, m.hd - 7.5],
          [6, m.hd - 7.5],
        ].map(([s, t]) => at(s * i, t * j));
        if (!q.every((p) => inPoly(p, sq))) continue;
        out.beds.push(signedArea(q) > 0 ? q : q.reverse());
        for (let s = 9; s < m.hw - 9; s += 9)
          for (let t = 8; t < m.hd - 9; t += 9)
            if (r() < 0.7) out.trees.push({ ...at((s + r() * 2) * i, (t + r() * 2) * j), h: 0.75 + r() * 0.35, street: true });
      }
  for (const sd of [-1, 1])
    for (let s = -m.hw + 5; s < m.hw - 4; s += 7.5) {
      const p = at(s, sd * (m.hd - 4));
      if (!inPoly(p, sq)) continue;
      out.trees.push({ ...p, h: 0.85 + r() * 0.2, street: true, grate: true });
      if (r() < 0.75) {
        const q = at(s + 3.7, sd * (m.hd - 4.4));
        if (inPoly(q, sq)) out.props.push({ k: 'bench', ...q, a: ang + (sd > 0 ? Math.PI : 0) + Math.PI });
      }
    }
  if (m.hw > 16)
    for (const sd of [-1, 1])
      for (let k = 0; k < 3; k++) {
        const p = at(sd * (m.hw * 0.52) + (k - 1) * 3.6, lawns ? 0 : sd * m.hd * 0.28);
        if (inPoly(p, sq)) out.props.push(sd > 0 ? { k: 'stall', ...p, a: ang } : { k: 'cafe', ...p, a: r() * 6, umbrella: k !== 1 });
      }
  for (let k = 0; k < 26; k++) {
    const p = at((r() * 2 - 1) * (m.hw - 2), (r() * 2 - 1) * (m.hd - 2));
    if (inPoly(p, sq) && dist(p, m.c) > 4.5) out.people.push({ ...p, a: r() * 6.28, r: r() });
  }
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      const p = at(s * m.hw * 0.5, t * m.hd * 0.5);
      if (inPoly(p, sq)) out.props.push({ k: 'lamp_acorn', ...p, a: 0 });
    }
}

/** Medians are never just grass: rows of trees and low planting, and on some avenues a two-way bike path down the middle. */
function plantMedians(out, ix, bikeNames, r, clear) {
  const lines = medianLines(out.streets),
    crossing = (p, name, m) => {
      for (const s of ix.near(p, m + 8))
        if (!(s.oneway && s.mate && s.name === name) && s.cls !== 'motorway' && lineDist(p, s.pts) < Math.max(s.car, s.kind === 'ped' ? s.half - 1.5 : 1.5) + m)
          return true;
      return false;
    },
    tree = (p, h) => clear(p, 2.4) && out.trees.push({ ...p, h, street: true }),
    shrubs = (q, d) => {
      const p = off(q, d);
      if (clear(p, 1)) out.trees.push({ x: p.x, y: p.y, h: 0.55 + r() * 0.35, bush: true });
    };
  out.medians = lines;
  for (const l of lines) {
    if (!l.core) continue;
    const widths = l.pts.map((q) => q.w).sort((a, b) => a - b),
      bike = bikeNames.has(l.name) && widths[Math.floor(widths.length * 0.3)] > 4.6;
    l.bike = bike;
    if (bike) {
      let run = [];
      const lay = (kind, P, a, b) => P.length > 2 && out.strips.push({ kind, l: P.map((q) => off(q, a)), r: P.map((q) => off(q, b)) }),
        flush = () => {
          lay('medbike', run, -1.55, 1.55);
          lay('dashup', run, -0.06, 0.06);
          run = [];
        };
      let gap = [];
      for (const q of l.pts) {
        const on = !crossing(q, l.name, 1.2) && q.w > 3.6;
        if (on) {
          if (gap.length) {
            if (gap.length > 2 && gap.length < 14 && gap[0] !== l.pts[0]) lay('bikecross', gap, -1.4, 1.4);
            gap = [];
          }
          run.push(q);
        } else {
          if (run.length) {
            gap = [run[run.length - 1]];
            flush();
          }
          gap.push(q);
        }
      }
      flush();
    }
    let next = 4,
      side = 1;
    const s0 = l.pts[0].s;
    for (const q of l.pts) {
      if (crossing(q, l.name, 6)) {
        next = Math.max(next, q.s - s0 + 1);
        continue;
      }
      if (q.s - s0 < next) continue;
      const room = bike ? q.w / 2 - 1.75 : q.w / 2,
        d = bike ? 1.75 + room / 2 : q.w > 8 ? q.w / 4 : 0;
      next = q.s - s0 + (d ? 4.8 : 8.5) + r();
      side = -side;
      if (room < 1.1) continue;
      tree(off(q, d * side), 0.62 + r() * 0.24);
      shrubs(q, (d ? -d * side : Math.min(1.1, room - 0.7) * side) + (r() - 0.5) * 0.4);
    }
  }
  // narrow planted medians on two-way avenues
  for (const s of out.streets)
    if (s.median && s.core && s.kind === 'avenue')
      for (const run of s.runs || []) {
        let next = 5;
        for (const q of run.P) {
          const t = q.s - run.P[0].s;
          if (t < next) continue;
          next = t + 9 + r() * 2;
          tree(off(q, 0), 0.6 + r() * 0.18);
        }
      }
}

function streetLife(out, ix, r, clear, c, R) {
  const put = (k, p, a, o) => {
    if (clear(p, 0.5) && !ix.onOther(p, { pts: [], id: '' }, 0.2)) out.props.push({ k, x: p.x, y: p.y, a, ...o });
  };
  // pedestrian streets never went through the lane marking step, so give them runs here
  for (const s of out.streets)
    if (s.kind === 'ped') {
      const L = walkLine(s.pts, 2),
        P = L.filter((q) => !ix.onOther(q, s, 3.5));
      s.runs = [{ P, sides: [1, -1] }];
      let part = [];
      const lay = () => {
        if (part.length > 2)
          for (const [a, b] of [
            [-0.35, 0.35],
            [s.half - 1.7, s.half - 1.25],
            [1.25 - s.half, 1.7 - s.half],
          ])
            out.strips.push({ kind: 'sett', l: part.map((q) => off(q, a)), r: part.map((q) => off(q, b)) });
        part = [];
      };
      for (const q of L)
        if (P.includes(q)) part.push(q);
        else lay();
      lay();
      for (const e of [P[0], P[P.length - 1]]) if (e) for (const d of [-3.6, -1.8, 0, 1.8, 3.6]) if (Math.abs(d) < s.half - 1) put('bollard', off(e, d), 0);
    }
  for (const s of out.streets) {
    if (!s.runs) continue;
    const core = s.core && s.kind !== 'today';
    if (!core) {
      if (s.kind === 'today') {
        alongParking(out, s, ix, r, [1, -1], s.car - 1.1, /residential|tertiary/.test(s.cls) ? 0.4 : 0);
        if (s.plant)
          for (const run of s.runs)
            for (const sd of run.sides) {
              let nx = 6;
              for (const q of run.P) {
                if (q.s - run.P[0].s < nx) continue;
                nx = q.s - run.P[0].s + 13 + r() * 12;
                const p = off(q, sd * (s.plant[0] + 0.6));
                if (clear(p, 2)) out.trees.push({ ...p, h: 0.65 + r() * 0.4, street: true });
              }
            }
      }
      continue;
    }
    const busy = s.kind === 'main' || s.kind === 'avenue' || s.kind === 'ped';
    for (const run of s.runs) {
      const P = run.P;
      if (P.length < 4) continue;
      const s0 = P[0].s,
        end = P[P.length - 1].s;
      for (const sd of run.sides) {
        const mid = s.kind === 'ped' ? s.half * 0.45 : s.plant ? (s.plant[0] + s.plant[1]) / 2 : s.car + 0.7,
          face = (q) => Math.atan2(q.u.y, q.u.x) + (sd > 0 ? Math.PI : 0);
        let nt = 3 + r() * 3,
          nf = 6 + r() * 5,
          np = r() * 6;
        for (const q of P) {
          const t = q.s - s0;
          if (t >= nt) {
            const p = off(q, sd * mid);
            if (clear(p, 2.1)) out.trees.push({ ...p, h: 0.72 + r() * 0.34, street: true, grate: busy });
            nt = t + (busy ? 8.5 : 9.5) + r() * 2;
          } else if (t >= nf && nt - t > 2.4 && t > 2) {
            const p = off(q, sd * mid),
              k = r();
            if (busy) {
              if (k < 0.26) put('bench', p, face(q) + Math.PI * (s.kind === 'ped' ? 1 : 0));
              else if (k < 0.4) put('bin', p, 0);
              else if (k < 0.72) {
                put('bike_rack', p, face(q) + Math.PI / 2);
                if (r() < 0.8) put(['bike_a', 'bike_b', 'bike_c'][Math.floor(r() * 3)], off({ ...p, u: q.u }, 0.1), face(q) + Math.PI / 2 + 0.06);
              } else if (k < 0.92) put('planter', p, face(q));
              else put('hydrant', off(q, sd * (s.car + (s.pocket || 0) + 0.5)), 0);
            } else if (k < 0.1) put('hydrant', off(q, sd * (s.car + (s.pocket || 0) + 0.6)), 0);
            else if (k < 0.2) put('bench', p, face(q));
            nf = t + 7 + r() * 6;
          }
          if (t >= np) {
            const lo = s.kind === 'ped' ? 1 : s.plant ? s.plant[1] + 0.3 : s.car + 1.4,
              hi = s.half - 0.7;
            if (hi > lo) {
              const p = off(q, sd * (lo + r() * (hi - lo)));
              if (clear(p, 0.4)) out.people.push({ ...p, a: Math.atan2(q.u.y, q.u.x) + (r() < 0.5 ? Math.PI : 0) + (r() - 0.5) * 0.3, r: r() });
            }
            np = t + (busy ? 5 : 22) * (0.3 + r() * 1.5);
          }
        }
      }
      if (s.kind === 'avenue' && P.length > 24) {
        const q = P[Math.floor(P.length * 0.3)],
          p = off(q, run.sides[0] * (s.car + (s.half - s.car) * 0.62));
        if (r() < 0.6) put('bus_shelter', p, Math.atan2(q.u.y, q.u.x) + (run.sides[0] > 0 ? Math.PI : 0));
      }
    }
    if (s.pockets?.length) alongParking(out, s, ix, r, s.pockets[0].sides, s.car + 1.2, 0.8, s.pockets);
    if (s.parkSide) alongParking(out, s, ix, r, [s.parkSide], s.car - 1.05, 0.78);
  }
  for (const f of out.cafes || [])
    for (let k = -1; k <= 1; k++) {
      const s = f.t + k * 2.5;
      if (Math.abs(k * 2.5) > f.w / 2 - 1) continue;
      const p = { x: f.a.x + f.u.x * s - f.nn.x * 1.6, y: f.a.y + f.u.y * s - f.nn.y * 1.6 };
      if (r() < 0.85) out.props.push({ k: 'cafe', ...p, a: r() * 6, umbrella: r() < 0.55, hue: f.t });
      if (r() < 0.4) out.people.push({ x: p.x + f.u.x * 1.2, y: p.y + f.u.y * 1.2, a: r() * 6, r: r() });
    }
  lamps(
    out,
    out.streets.filter((s) => s.core && s.kind !== 'today'),
    ix,
    r,
    30,
    'lamp_acorn',
  );
  lamps(
    out,
    out.streets.filter((s) => s.kind === 'today'),
    ix,
    r,
    48,
    'lamp_modern',
  );
  traffic(
    out,
    out.streets.filter((s) => s.kind !== 'ped'),
    ix,
    r,
    0.55,
  );
  // nothing stands inside a tree
  const g = new Grid(4);
  for (const t of out.trees) g.add(t, t);
  out.props = out.props.filter((p) => !/lamp|bench|bin|planter|rack|bike|hydrant/.test(p.k) || ![...g.near(p, 1)].some((t) => dist(t, p) < 1));
}
/** Loose trees on open ground outside the core, the way real suburbs have them. */
function lawnTrees(out, G, clear, r, skip, per) {
  const g = new Grid(10);
  for (const t of out.trees) g.add(t, t);
  const lots = K.fromC(G.lots);
  for (const { outer, holes } of K.groups(K.op('diff', G.blocks, K.offset(K.op('or', G.lots, G.park), 1)))) {
    const A = area(outer);
    if (A < 150) continue;
    const xs = outer.map((q) => q.x),
      ys = outer.map((q) => q.y),
      x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      h = Math.max(...ys) - y0;
    for (let k = 0; k < Math.min(400, (w * h) / per); k++) {
      const p = { x: x0 + r() * w, y: y0 + r() * h };
      if (skip(p) || !inPoly(p, outer) || holes.some((q) => inPoly(p, q)) || !clear(p, 3) || [...g.near(p, 6)].some((t) => dist(t, p) < 6)) continue;
      const t = { ...p, h: 0.55 + r() * 0.55, yard: true };
      g.add(t, t);
      out.trees.push(t);
    }
  }
  for (const l of lots)
    if (area(l) > 900)
      for (let k = 0; k < area(l) / 420; k++) {
        const xs = l.map((q) => q.x),
          ys = l.map((q) => q.y),
          p = { x: Math.min(...xs) + r() * (Math.max(...xs) - Math.min(...xs)), y: Math.min(...ys) + r() * (Math.max(...ys) - Math.min(...ys)) };
        if (skip(p) || !inPoly(p, l) || !clear(p, 3) || out.cars.some((q) => Math.abs(q.x - p.x) < 2.6 && dist(q, p) < 2.8)) continue;
        out.trees.push({ ...p, h: 0.5 + r() * 0.2, street: true });
      }
}
/** Big leftover greens behind the buildings become shared gardens: a loop path, benches, lamps, sometimes a playground. */
function gardens(out, blocks, clear, r, core, sq) {
  const walls = K.offset(K.toC(out.buildings.map((b) => (signedArea(b.pts) > 0 ? b.pts : b.pts.slice().reverse()))), 5.5);
  let green = K.op(
    'diff',
    K.op('and', K.toC(blocks.filter((b) => !b.square).flatMap((b) => [b.outer, ...b.holes])), core),
    K.op('or', walls, sq ? K.toC([sq]) : []),
  );
  green = K.offset(K.offset(green, -11), 6);
  const rings = [];
  out.paths = [];
  for (const { outer, holes } of K.groups(green)) {
    const A = area(outer);
    if (A < 700) continue;
    const me = K.toC([outer, ...holes]);
    out.paths.push(...K.op('diff', me, K.offset(me, -2.3)));
    rings.push(outer);
    let d = 0,
      nb = 6,
      nl = 2;
    const L = walkLine([...outer, outer[0]], 1.5),
      cw = signedArea(outer) > 0 ? 1 : -1;
    for (const q of L) {
      d += 1.5;
      const n = { x: -q.u.y * cw, y: q.u.x * cw },
        a = Math.atan2(q.u.y, q.u.x),
        e = { x: q.x - n.x * 0.6, y: q.y - n.y * 0.6 };
      if (d > nb) {
        nb = d + 14 + r() * 12;
        if (clear(e, 1)) out.props.push({ k: 'bench', ...e, a: a + (cw > 0 ? 0 : Math.PI) + Math.PI });
      } else if (d > nl) {
        nl = d + 24;
        if (clear(e, 1)) out.props.push({ k: 'lamp_acorn', ...e, a: 0 });
      }
      if (r() < 0.05) out.people.push({ x: q.x + n.x * 1.1, y: q.y + n.y * 1.1, a: a + (r() < 0.5 ? Math.PI : 0), r: r() });
    }
    const m = centroid(outer);
    if (A > 1500 && inPoly(m, outer) && lineDist(m, [...outer, outer[0]]) > 9 && clear(m, 8))
      (out.props.push({ k: 'playground', ...m, a: r() * 6 }), rings.push(K.disk(m, 6, 12)));
  }
  return (p) => rings.some((l) => lineDist(p, [...l, l[0]]) < 3);
}
function courtyards(out, blocks, clear, r, inCore, ix, sq, core) {
  const onPath = gardens(out, blocks, clear, r, core, sq),
    g = new Grid(10);
  for (const t of out.trees) g.add(t, t);
  for (const b of blocks) {
    if (b.square || !b.outer.some((q) => inCore(q))) continue;
    const xs = b.outer.map((q) => q.x),
      ys = b.outer.map((q) => q.y),
      x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      h = Math.max(...ys) - y0;
    for (let k = 0; k < Math.min(500, (w * h) / 60); k++) {
      const p = { x: x0 + r() * w, y: y0 + r() * h };
      if (
        !inCore(p) ||
        onPath(p) ||
        !inPoly(p, b.outer) ||
        b.holes.some((q) => inPoly(p, q)) ||
        !clear(p, 2.6) ||
        (sq && inPoly(p, sq)) ||
        [...g.near(p, 5.5)].some((t) => dist(t, p) < 5.5)
      )
        continue;
      const u = r();
      if (u < 0.62) {
        const t = { ...p, h: 0.5 + r() * 0.45, yard: true };
        g.add(t, t);
        out.trees.push(t);
      } else if (u < 0.74) out.props.push({ k: 'picnic', ...p, a: r() * 6 });
      else out.trees.push({ ...p, h: 0.7 + r() * 0.5, bush: true });
    }
  }
}
