/*
 * Turns raw OpenStreetMap (Overpass) data around a map location into:
 *   1. a verdict: is there a real town / suburban center here, or is it rural?
 *   2. a proposal: which lots become 3–6 story mixed-use, which streets get calmer.
 *
 * Everything here is a heuristic. Thresholds marked GUESS are first-pass values
 * that should be tuned against real places.
 */
(function (root) {
  const isNodeEnv = typeof module !== 'undefined' && module.exports;
  const geo = isNodeEnv ? require('./geo.js') : root.WN.geo;

  // Places people walk to. Parking, benches, waste baskets, etc. don't count.
  const DEST_AMENITY = new Set([
    'restaurant', 'cafe', 'bar', 'pub', 'fast_food', 'ice_cream', 'bank', 'pharmacy', 'library',
    'post_office', 'townhall', 'courthouse', 'place_of_worship', 'school', 'kindergarten', 'theatre',
    'cinema', 'marketplace', 'community_centre', 'arts_centre', 'clinic', 'doctors', 'dentist',
    'bicycle_rental', 'food_court', 'biergarten', 'nightclub', 'childcare', 'college', 'veterinary',
  ]);
  // Buildings we never propose to replace.
  const PROTECTED_AMENITY = new Set([
    'place_of_worship', 'townhall', 'courthouse', 'school', 'library', 'hospital', 'fire_station',
    'police', 'college', 'university', 'theatre', 'community_centre', 'post_office',
  ]);
  const PROTECTED_BUILDING = new Set([
    'church', 'cathedral', 'chapel', 'mosque', 'synagogue', 'temple', 'school', 'civic', 'public',
    'government', 'hospital', 'university', 'college', 'train_station', 'transportation', 'fire_station',
  ]);
  const BIG_BOX_BUILDING = new Set(['retail', 'commercial', 'supermarket', 'warehouse', 'office', 'yes', 'industrial']);
  const HOUSE_BUILDING = new Set(['house', 'detached', 'residential', 'semidetached_house', 'bungalow', 'yes', 'terrace', 'duplex']);
  const STREET_CLASS = {
    motorway: 'keep', motorway_link: 'keep', trunk: 'keep', trunk_link: 'keep',
    primary: 'complete', secondary: 'complete', primary_link: 'keep', secondary_link: 'keep',
    tertiary: 'slow', residential: 'slow', unclassified: 'slow', living_street: 'slow',
  };
  const WALKABLE_HIGHWAY = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified',
    'living_street', 'pedestrian', 'service', 'trunk']);
  const CENTER_PLACES = { city: 3, town: 3, village: 2, suburb: 2, quarter: 1, neighbourhood: 1, hamlet: 0 };

  const isDestination = (t) => !!(t.shop && t.shop !== 'vacant') || DEST_AMENITY.has(t.amenity) ||
    ['hotel', 'museum', 'gallery'].includes(t.tourism) || !!t.office || !!t.craft;

  // Open or temporary structures (solar carports, canopies, sheds) that don't hide what's behind them in a photo.
  const OPEN_STRUCTURE = new Set(['roof', 'carport', 'canopy', 'shed', 'construction', 'ruins', 'demolished', 'kiosk', 'container', 'shelter', 'hut', 'bunker', 'tent', 'cabin']);

  function levelsOf(t) {
    const v = parseFloat(t['building:levels']);
    if (!isNaN(v)) return v;
    const h = parseFloat(t.height);
    return isNaN(h) ? null : Math.max(1, Math.round(h / 3.2));
  }

  /** Splits Overpass elements into typed lists in local meter coordinates. */
  function collect(elements, local) {
    const out = { pois: [], buildings: [], parking: [], streets: [], places: [], countries: [], parks: [], parkKinds: [], paths: [] };
    for (const el of elements) {
      const t = el.tags || {};
      if (el.type === 'area') { if (t['ISO3166-1']) out.countries.push(t['ISO3166-1']); continue; }
      if (el.type === 'node' && t.place) {
        out.places.push({ name: t.name || '', place: t.place, population: parseInt(t.population, 10) || null,
          pt: local.toXY(el.lat, el.lon) });
        continue;
      }
      let pts;
      if (el.type === 'node') pts = [local.toXY(el.lat, el.lon)];
      else if (el.geometry && el.geometry.length) pts = el.geometry.map((g) => local.toXY(g.lat, g.lon));
      else if (el.center) pts = [local.toXY(el.center.lat, el.center.lon)];
      else continue;

      if (isDestination(t)) out.pois.push({ pt: geo.centroid(pts), tags: t });
      if (el.type !== 'way' || !el.geometry) continue;

      const closed = pts.length > 3 && geo.dist2(pts[0], pts[pts.length - 1]) < 1;
      const ring = closed ? pts.slice(0, -1) : pts;
      if (closed && (['park', 'playground', 'pitch', 'garden'].includes(t.leisure) || t.landuse === 'grass' || t.amenity === 'grave_yard' || t.landuse === 'cemetery')) {
        out.parks.push(ring);
        out.parkKinds.push(t.leisure || (t.landuse === 'cemetery' || t.amenity === 'grave_yard' ? 'cemetery' : 'grass'));
        if (!t.building) continue;
      }
      if (t.building && closed) {
        out.buildings.push({ id: el.id, pts: ring, area: geo.polygonArea(ring), c: geo.centroid(ring),
          levels: levelsOf(t), tags: t });
      } else if (t.amenity === 'parking' && closed &&
          !['multi-storey', 'underground', 'rooftop'].includes(t.parking)) {
        out.parking.push({ id: el.id, pts: ring, area: geo.polygonArea(ring), c: geo.centroid(ring), tags: t });
      } else if (t.highway && /^(footway|path|cycleway|steps)$/.test(t.highway)) {
        out.paths.push({ kind: t.highway, pts });
      } else if (t.highway && el.nodes) {
        out.streets.push({ id: el.id, pts, nodes: el.nodes, highway: t.highway, name: t.name || '', oneway: /^(yes|1|true|-1)$/.test(t.oneway || '') ? (t.oneway === '-1' ? -1 : 1) : 0, lanes: +t.lanes || 0 });
      }
    }
    return out;
  }

  /** Finds the peak of shop/amenity density near the map center (Gaussian kernel, 50 m grid). */
  function findActivityCenter(data, searchRadius) {
    const SIGMA = 150, STEP = 50; // GUESS: 150 m ≈ a two-block main street
    let best = { x: 0, y: 0, score: 0 };
    const towns = data.places.filter((p) => (CENTER_PLACES[p.place] || 0) >= 2);
    for (let x = -searchRadius; x <= searchRadius; x += STEP) {
      for (let y = -searchRadius; y <= searchRadius; y += STEP) {
        if (x * x + y * y > searchRadius * searchRadius) continue;
        let s = 0;
        for (const p of data.pois) s += Math.exp(-((p.pt.x - x) ** 2 + (p.pt.y - y) ** 2) / (2 * SIGMA * SIGMA));
        // A mapped town/village node is a strong hint where "downtown" is.
        for (const t of towns) s += 3 * Math.exp(-((t.pt.x - x) ** 2 + (t.pt.y - y) ** 2) / (2 * 250 * 250));
        // Mild preference for what the person is looking at.
        s *= Math.exp(-(x * x + y * y) / (2 * 1200 * 1200));
        if (s > best.score) best = { x, y, score: s };
      }
    }
    return best;
  }

  function walkshedMetrics(data, c, r) {
    const r2 = r * r, inR = (p) => geo.dist2(p, c) <= r2;
    const pois = data.pois.filter((p) => inR(p.pt));
    const blds = data.buildings.filter((b) => inR(b.c));
    const coverage = blds.reduce((s, b) => s + b.area, 0) / (Math.PI * r2);
    const lv = blds.map((b) => b.levels).filter((v) => v != null);
    const avgLevels = lv.length >= 10 ? lv.reduce((a, b) => a + b, 0) / lv.length : null;

    // Intersections: OSM nodes shared by two or more walkable street ways.
    const seen = new Map();
    for (const s of data.streets) {
      if (!WALKABLE_HIGHWAY.has(s.highway)) continue;
      const uniq = new Set();
      s.nodes.forEach((id, i) => { if (!uniq.has(id) && s.pts[i]) { uniq.add(id); const e = seen.get(id) || { n: 0, p: s.pts[i] }; e.n++; seen.set(id, e); } });
    }
    let intersections = 0;
    for (const e of seen.values()) if (e.n >= 2 && inR(e.p)) intersections++;

    let place = null;
    for (const p of data.places) {
      const d = Math.sqrt(geo.dist2(p.pt, c));
      if ((CENTER_PLACES[p.place] || 0) >= 1 && d < 2500 && (!place || d < place.dist)) place = Object.assign({ dist: d }, p);
    }
    return { pois: pois.length, buildings: blds.length, coverage, avgLevels, intersections, place };
  }

  function score(m) {
    const parts = {
      shops: Math.min(1, m.pois / 40) * 45,          // GUESS: 40 destinations in a 5-min walk = clearly a center
      buildings: Math.min(1, m.buildings / 250) * 20,
      streets: Math.min(1, m.intersections / 40) * 20,
      town: m.place && m.place.dist < 900 ? (CENTER_PLACES[m.place.place] >= 2 ? 15 : 8) : 0,
    };
    return { total: Math.round(parts.shops + parts.buildings + parts.streets + parts.town), parts };
  }

  /** Small towns stay small: Mason, TX gets 3–4 stories; Cupertino can go to 6. */
  function sizeTier(m) {
    const pop = m.place && m.place.population;
    if (m.pois < 20 || (pop && pop < 10000) || (m.place && m.place.place === 'village' && m.place.dist < 900))
      return { tier: 'small', label: 'Small-town main street', maxStories: 4, radius: 275 };
    if (m.pois < 60) return { tier: 'medium', label: 'Town center', maxStories: 5, radius: 400 };
    return { tier: 'large', label: 'Suburban core', maxStories: 6, radius: 550 };
  }

  function isProtected(b) {
    const t = b.tags;
    return !!(t.historic || t.heritage || PROTECTED_AMENITY.has(t.amenity) || PROTECTED_BUILDING.has(t.building) ||
      t.tourism === 'museum' || (b.levels != null && b.levels >= PROTECT_LEVELS));
  }

  /** Clips a polyline to a circle, returning the inside pieces (handles long segments that cross it). */
  function clipToCircle(pts, c, r) {
    const runs = []; let cur = [];
    const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.x, fy = a.y - c.y;
      const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
      const disc = B * B - 4 * A * C;
      if (A === 0 || disc <= 0) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
      const sq = Math.sqrt(disc);
      const t0 = Math.max(0, (-B - sq) / (2 * A)), t1 = Math.min(1, (-B + sq) / (2 * A));
      if (t0 >= t1) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
      if (!cur.length || t0 > 0) { if (cur.length > 1) runs.push(cur); cur = [lerp(a, b, t0)]; }
      cur.push(lerp(a, b, t1));
      if (t1 < 1) { runs.push(cur); cur = []; }
    }
    if (cur.length > 1) runs.push(cur);
    return runs;
  }

  function segDist2(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
  }

  /**
   * Main-street infill: along the main street (and big streets near the center), fill gaps where no
   * building stands with a continuous row of mixed-use buildings ("street wall").
   * GUESS: OSM has no parcels, so a "gap" is just "no mapped building, landmark or street within reach".
   */
  function frontageInfill(data, streets, c, R, storiesAt) { // eslint-disable-line no-unused-vars
    const STEP = 12, DEPTH = 18;
    const setback = (s) => ({ primary: 12.5, trunk: 13, secondary: 11 }[s.highway] || 9); // GUESS: half road width + sidewalk
    const roads = data.streets.filter((s) => STREET_CLASS[s.highway] || s.highway === 'pedestrian' || s.highway === 'service');
    const nearRoad = (p, own) => roads.some((s) => s !== own && s.pts.some((q, i) => i > 0 && segDist2(p, s.pts[i - 1], q) < 11 * 11));
    const blocked = (p) => data.buildings.some((b) => geo.dist2(b.c, p) < 18 * 18 || (b.area > 1500 && geo.dist2(b.c, p) < b.area / 2)) ||
      data.parking.some((k) => geo.dist2(k.c, p) < Math.max(20 * 20, k.area / 2)) || // parking already redeveloped
      landmarks.some((b) => geo.dist2(b.c, p) < 40 * 40);                                // keep squares around civic buildings open
    const landmarks = data.buildings.filter(isProtected);
    const out = [];
    for (const { s, maxF } of streets) {
      const SET = setback(s);
      for (const side of [1, -1]) {
        let run = [];
        const flush = () => { if (run.length >= 2) out.push(run); run = []; };
        for (let i = 1; i < s.pts.length; i++) {
          const a = s.pts[i - 1], b = s.pts[i];
          const len = Math.sqrt(geo.dist2(a, b));
          if (len < 1) continue;
          const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, nx = -uy * side, ny = ux * side;
          for (let d = 0; d < len; d += STEP) {
            const base = { x: a.x + ux * d, y: a.y + uy * d };
            const mid = { x: base.x + nx * (SET + DEPTH / 2), y: base.y + ny * (SET + DEPTH / 2) };
            const ok = Math.sqrt(geo.dist2(mid, c)) < R * maxF && !nearRoad(mid, s) && !blocked(mid) &&
              !nearRoad({ x: base.x + nx * (SET + DEPTH), y: base.y + ny * (SET + DEPTH) }, s);
            if (!ok) { flush(); continue; }
            run.push({ base, nx, ny, SET });
          }
        }
        flush();
      }
    }
    return out.map((run) => {
      const front = run.map((r) => ({ x: r.base.x + r.nx * r.SET, y: r.base.y + r.ny * r.SET }));
      const back = run.map((r) => ({ x: r.base.x + r.nx * (r.SET + DEPTH), y: r.base.y + r.ny * (r.SET + DEPTH) })).reverse();
      const pts = front.concat(back);
      const mid = geo.centroid(pts);
      return { pts, area: geo.polygonArea(pts), stories: storiesAt(mid) };
    });
  }

  /** Deterministic 0..1 random per (id, seed) so the same town always looks the same until you reshuffle. */
  function rand(id, seed, salt) {
    let h = 2166136261 ^ seed;
    const str = id + ':' + salt;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }

  /**
   * Housing mix for an existing house lot. Not every house changes: closer to the center and to main roads,
   * more lots turn into townhomes and small apartment buildings; farther out most stay single-family.
   * GUESS weights, tuned by eye.
   */
  const HOUSING = {
    single_family: { stories: 2, homes: 0, label: 'Single-family (kept)' },
    duplex: { stories: 2, homes: 1, label: 'Duplex' },
    triplex: { stories: 3, homes: 2, label: 'Triplex' },
    townhomes: { stories: 3, homes: 3, label: 'Townhomes' },
    apartment: { stories: 4, homes: 8, label: 'Small apartment building' },
  };
  // Building density chosen in the panel, 1..10, spread so each step adds roughly 1.6-2x the floor space of the
  // one before: 1 Gentle (today's suburb with light infill, 2 stories), 2 Light (3), 3 Moderate (4), 4 Medium (5,
  // the default), 5 Dense (6), then city levels 6 Mid-rise (8), 7 Big-city blocks (12), 8 High-rise (~30),
  // 9 Hong Kong (~60), 10 Extreme (100+). Heights no longer depend on the town's size, so a level means the same
  // thing everywhere.
  let DENSITY = 4;
  const DENSITY_W = { // multipliers for [single_family, duplex, triplex, townhomes, apartment]
    1: [7, 2.2, 0.5, 0.15, 0], 2: [4.2, 2.2, 0.9, 0.4, 0], 3: [2.2, 1.5, 1.1, 0.7, 0.3], 4: [1, 1, 1, 1, 1], 5: [0.25, 0.5, 0.9, 1.4, 3],
    // city levels: almost every lot becomes apartments
    6: [0.05, 0.15, 0.5, 1.5, 6], 7: [0.03, 0.1, 0.3, 1.2, 8], 8: [0.01, 0.03, 0.1, 0.8, 14], 9: [0, 0.01, 0.05, 0.4, 20], 10: [0, 0, 0.02, 0.2, 25],
  };
  // Tallest building per level, and the existing height that stays (lower buildings may be replaced at city levels).
  const MAX_BY_DENSITY = { 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 8, 7: 12, 8: 32, 9: 60, 10: 110 };
  const KEEP_LEVELS = { 6: 5, 7: 6, 8: 9, 9: 14, 10: 20 };
  const CITY_LABELS = { 6: 'Mid-rise city', 7: 'Big-city blocks', 8: 'High-rise city', 9: 'Hong Kong density', 10: 'Extreme density' };
  let PROTECT_LEVELS = 3;
  function pickHousing(f, nearMain, r, maxStories) {
    // weights: [single_family, duplex, triplex, townhomes, apartment]
    let w = f < 0.45 ? [15, 10, 20, 25, 30] : f < 0.8 ? [35, 20, 20, 15, 10] : [55, 20, 12, 10, 3];
    w = w.map((x, i) => x * DENSITY_W[DENSITY][i]);
    if (maxStories != null && maxStories < 4) w[4] = 0; // no apartment blocks when the limit is 3 stories
    if (nearMain) w = [w[0] * 0.4, w[1] * 0.6, w[2], w[3] * 1.2, w[4] * 2.5];
    const total = w.reduce((a, b) => a + b, 0);
    let x = r * total;
    const keys = Object.keys(HOUSING);
    for (let i = 0; i < keys.length; i++) { x -= w[i]; if (x <= 0) return keys[i]; }
    return 'single_family';
  }

  function bufferPolyline(pts, half) {
    // One quad per segment; overlapping quads at joints are fine for drawing.
    const quads = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.sqrt(geo.dist2(a, b));
      if (L < 0.5) continue;
      const nx = -(b.y - a.y) / L * half, ny = (b.x - a.x) / L * half;
      quads.push([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]);
    }
    return quads;
  }

  function buildProposal(data, c, tier, local, seed) {
    const R = tier.radius, max = tier.maxStories;
    const storiesAt = (p) => {
      const f = Math.sqrt(geo.dist2(p, c)) / R;
      return Math.max(Math.min(3, max), f < 0.45 ? max : f < 0.8 ? max - 1 : max - 2); // taper toward the edge
    };
    const ll = (pts) => pts.map((p) => local.toLatLon(p.x, p.y));
    const inCore = (p) => geo.dist2(p, c) <= R * R;
    const lots = [], streets = [], plazas = [], approaches = [];
    const replaced = new Set();
    let newHomes = 0, newShops = 0, parkingRemoved = 0, mixedUseLots = 0;
    const housingCount = {};

    // Main street = the through street with the most shops/amenities along it inside the core.
    let main = null, mainN = 0;
    for (const s of data.streets) {
      if (!STREET_CLASS[s.highway] || STREET_CLASS[s.highway] === 'keep') continue;
      let n = 0;
      for (const p of data.pois) if (inCore(p.pt) && s.pts.some((q) => geo.dist2(p.pt, q) < 45 * 45)) n++;
      n *= { primary: 1.5, secondary: 1.5, tertiary: 1.2 }[s.highway] || 1; // GUESS: favor the town's through street
      if (n > mainN) { main = s; mainN = n; }
    }
    const mainName = main && main.name;
    const isMain = (s) => main && (s === main || (mainName && s.name === mainName));
    const bigRoads = data.streets.filter((s) => isMain(s) || STREET_CLASS[s.highway] === 'complete');
    const nearBigRoad = (p) => bigRoads.some((s) => s.pts.some((q) => geo.dist2(p, q) < 50 * 50));

    // Town square: the biggest parking lot near the center becomes a tree-lined plaza instead of buildings.
    const squareLot = data.parking
      .filter((p) => p.area >= 1500 && Math.sqrt(geo.dist2(p.c, c)) < R * 0.6)
      .sort((a, b) => b.area - a.area)[0];
    if (squareLot) {
      plazas.push({ kind: 'square', name: 'New town square', latlon: ll(squareLot.pts), area: squareLot.area });
      replaced.add(squareLot.id); parkingRemoved += squareLot.area;
    }

    for (const p of data.parking) {
      if (p === squareLot || !inCore(p.c) || p.area < 400) continue;
      const st = storiesAt(p.c);
      const floor = p.area * 0.7; // GUESS: 70% lot coverage, rest becomes courtyards / sidewalks
      lots.push({ id: p.id, kind: 'mixed_use', from: 'parking lot', stories: st, area: p.area, latlon: ll(p.pts),
        note: p.area > 8000 ? 'Big lot: split into 2–4 blocks with a new walkable street' : null });
      replaced.add(p.id);
      newHomes += (floor * (st - 1)) / 90; newShops += floor / 250; parkingRemoved += p.area; mixedUseLots++;
    }
    for (const b of data.buildings) {
      if (!inCore(b.c) || isProtected(b)) continue;
      const t = b.tags, st = storiesAt(b.c), low = b.levels == null || b.levels <= 2;
      const commercial = BIG_BOX_BUILDING.has(t.building) && (t.building !== 'yes' || t.shop || t.amenity || b.area > 2500);
      if (commercial && low && b.area >= 1200) {
        lots.push({ id: b.id, kind: 'mixed_use', from: 'single-story commercial', stories: st, area: b.area, latlon: ll(b.pts) });
        replaced.add(b.id);
        newHomes += (b.area * (st - 1)) / 90; newShops += b.area / 250; mixedUseLots++;
      } else if (HOUSE_BUILDING.has(t.building) && !t.shop && !t.amenity && b.area < 350 && low &&
          Math.sqrt(geo.dist2(b.c, c)) > R * 0.2) {
        const f = Math.sqrt(geo.dist2(b.c, c)) / R;
        const type = pickHousing(f, nearBigRoad(b.c), rand(b.id, seed, 'h'), max);
        housingCount[type] = (housingCount[type] || 0) + 1;
        if (type === 'single_family') continue; // stays as it is: the photo shows through
        let stories = HOUSING[type].stories;
        if (type === 'apartment') stories = Math.min(max, f < 0.45 ? 5 : 4);
        // Townhomes and apartments use more of the lot than the old house did.
        const grow = type === 'apartment' ? 1.5 : type === 'townhomes' ? 1.35 : 1.1;
        const pts = b.pts.map((q) => ({ x: b.c.x + (q.x - b.c.x) * grow, y: b.c.y + (q.y - b.c.y) * grow }));
        lots.push({ id: b.id, kind: 'housing', type, from: 'house', stories, area: b.area * grow * grow, latlon: ll(pts) });
        replaced.add(b.id);
        newHomes += type === 'apartment' ? (b.area * grow * grow * stories) / 90 - 1 : HOUSING[type].homes;
      } else if (!low || (t.shop || t.amenity)) {
        lots.push({ id: b.id, kind: 'keep', from: t.shop || t.amenity || t.building, stories: b.levels || 1, area: b.area, latlon: ll(b.pts) });
      }
    }
    for (const b of data.buildings) {
      if (inCore(b.c) && isProtected(b))
        lots.push({ id: b.id, kind: 'keep', from: b.tags.name || b.tags.amenity || b.tags.building, stories: b.levels || 1, area: b.area, latlon: ll(b.pts), landmark: true });
    }

    const frontStreets = bigRoads.map((s) => ({ s, maxF: isMain(s) ? 1 : 0.6 }));
    for (const f of frontageInfill(data, frontStreets, c, R, storiesAt, squareLot)) {
      lots.push({ id: 'infill' + lots.length, kind: 'mixed_use', from: 'main-street infill', stories: f.stories, area: f.area, latlon: ll(f.pts) });
      newHomes += (f.area * (f.stories - 1)) / 90; newShops += f.area / 150; mixedUseLots++;
    }

    // Car-free main street: the stretch of main street closest to the center (about 2 blocks).
    const PED_R = Math.min(160, R * 0.4);
    for (const s of data.streets) {
      const cls = STREET_CLASS[s.highway];
      if (!cls) continue;
      let kind = cls === 'keep' ? 'keep_road' : cls === 'complete' ? 'complete_street' : 'slow_street';
      if (isMain(s)) kind = 'main_street';
      for (const run of clipToCircle(s.pts, c, R * 1.05)) streets.push({ kind, id: s.id, name: s.name, highway: s.highway, oneway: s.oneway, lanes: s.lanes, latlon: ll(run) });
      for (const run of clipToCircle(s.pts, c, R + 290)) approaches.push({ kind, id: s.id, name: s.name, highway: s.highway, oneway: s.oneway, lanes: s.lanes, latlon: ll(run) });
      if (isMain(s) && s.highway !== 'primary') {
        for (const run of clipToCircle(s.pts, c, PED_R)) {
          streets.push({ kind: 'pedestrian', name: s.name, highway: s.highway, latlon: ll(run) });
          for (const q of bufferPolyline(run, 8)) plazas.push({ kind: 'street', name: s.name, latlon: ll(q) });
        }
      }
    }

    // Full build-out of every block in the core, used for Street View and the plan.
    const CITY = isNodeEnv ? require('./city.js') : root.WN.city;
    let city = null;
    if (CITY) {
      city = CITY.generateCity(data, c, tier, seed, {
        rand, pickHousing, isProtected, storiesAt, isMain,
        squarePts: squareLot ? squareLot.pts : null,
      });
      for (const id of city.replacedIds) replaced.add(id);
    }

    const order = { keep: 0, housing: 1, mixed_use: 2 };
    lots.sort((a, b) => order[a.kind] - order[b.kind]);
    return {
      lots, streets, approaches, plazas, city, mainStreet: mainName || null, replaced: [...replaced],
      pedestrianStreet: plazas.some((p) => p.kind === 'street') ? mainName : null,
      stats: {
        newHomes: city ? city.homes : Math.round(newHomes / 10) * 10, newShops: city ? city.shops : Math.round(newShops),
        parkingAcres: +(parkingRemoved / 4047).toFixed(1), mixedUseLots, housing: city ? Object.assign({}, city.counts) : housingCount,
        townSquare: !!squareLot,
        towers: city ? city.buildings.filter((b) => b.tower && !b.tower.flush).length : 0,
        tallest: city ? city.buildings.reduce((m, b) => Math.max(m, b.tower ? b.tower.stories : b.stories || 0), 0) : 0,
        transit: tier.density >= 6,
      },
    };
  }

  /**
   * Main entry. `osm` is Overpass JSON ({elements: [...]}), `view` is {lat, lon} of the map center.
   * Returns a verdict plus (when appropriate) a proposal in lat/lon coordinates.
   */
  function analyze(osm, view, opts = {}) {
    const local = geo.makeLocal(view.lat, view.lon);
    const data = collect(osm.elements || [], local);
    const country = data.countries.includes('US') ? 'US' : data.countries.includes('CA') ? 'CA'
      : data.countries[0] || approxCountry(view);
    const inScope = country === 'US' || country === 'CA' || country === 'unknown'; // be lenient when unsure
    const base = { country, inScope, view };

    if (!inScope && !opts.ignoreScope) {
      return Object.assign(base, { verdict: 'out_of_scope',
        headline: 'Outside the US and Canada',
        reason: 'Most towns here already have walkable cores, so the tool is US/Canada-first.' });
    }

    // A circle the person placed on the map: analyze exactly that area. Otherwise look for the busiest spot nearby.
    const area = opts.area && opts.area.radius ? opts.area : null;
    const peak = area ? { x: 0, y: 0 } : findActivityCenter(data, opts.searchRadius || 900);
    const c = { x: peak.x, y: peak.y };
    const m = walkshedMetrics(data, c, area ? Math.min(400, area.radius) : 400);
    const s = score(m);
    const centerLL = local.toLatLon(c.x, c.y);
    Object.assign(base, { metrics: m, score: s, center: centerLL, distFromView: Math.round(Math.sqrt(c.x ** 2 + c.y ** 2)) });

    if (((m.pois < 4 && m.buildings < 40) || s.total < 30) && !opts.force) {        // GUESS thresholds
      return Object.assign(base, { verdict: 'rural', headline: 'No town center nearby',
        reason: `Only ${m.pois} shops or services and ${m.buildings} buildings within a 5-minute walk. ` +
          'Dense mixed-use building only works where there is already a center to grow from.' });
    }
    // Already dense and walkable (e.g. Brooklyn): say so, then show what it could become at a city density.
    const alreadyDense = m.coverage > 0.35 && m.avgLevels != null && m.avgLevels >= 3.5;
    if (alreadyDense) base.alreadyDense = { avgLevels: +m.avgLevels.toFixed(1), coverage: Math.round(m.coverage * 100) };
    const tier = Object.assign({}, sizeTier(m));
    if (area) { // the person's circle sets the size; bigger circles get the taller limit
      tier.radius = Math.round(area.radius);
      tier.maxStories = Math.max(tier.maxStories, area.radius >= 500 ? 6 : area.radius >= 350 ? 5 : 4);
    }
    DENSITY = opts.density ? Math.max(1, Math.min(10, Math.round(opts.density))) : ({ small: 3, medium: 4, large: 4 }[tier.tier] || 4); // no choice yet: start where the town's size suggests
    if (alreadyDense && DENSITY < 7) DENSITY = 7; // gentler levels would be less than what stands there today
    tier.maxStories = MAX_BY_DENSITY[DENSITY];
    tier.density = DENSITY;
    PROTECT_LEVELS = KEEP_LEVELS[DENSITY] || 3;
    if (CITY_LABELS[DENSITY]) tier.label = CITY_LABELS[DENSITY];
    const proposal = buildProposal(data, c, tier, local, opts.seed || 1);
    // Buildings that stay, for hiding new buildings behind them in Street View.
    const rep = new Set(proposal.replaced);
    proposal.existing = data.buildings.filter((b) => !rep.has(b.id) && !OPEN_STRUCTURE.has(b.tags.building) && b.area > 12 && geo.dist2(b.c, c) < (tier.radius + 320) ** 2)
      .map((b) => ({ id: b.id, levels: b.levels, latlon: b.pts.map((p) => local.toLatLon(p.x, p.y)) }));
    const where = m.place && m.place.dist < 1200 && m.place.name ? m.place.name : (proposal.mainStreet || 'this area');
    proposal.origin = { lat: view.lat, lon: view.lon }; // local-meter frame of proposal.city
    // Parks, playgrounds, sports fields and footpaths that exist today, drawn in 3D so you can look (and walk) into them.
    const near = (R) => (q) => geo.dist2(q, c) < R * R;
    proposal.parks = (data.parks || []).map((ring, i) => ({ kind: (data.parkKinds || [])[i] || 'park', ring }))
      .filter((pk) => pk.ring.length > 2 && geo.polygonArea(pk.ring) > 150 && pk.ring.some(near(tier.radius + 320)))
      .map((pk) => ({ kind: pk.kind, area: Math.round(geo.polygonArea(pk.ring)), latlon: pk.ring.map((p) => local.toLatLon(p.x, p.y)) }));
    proposal.paths = (data.paths || []).filter((pa) => pa.pts.some(near(tier.radius + 300)))
      .map((pa) => ({ kind: pa.kind, latlon: pa.pts.map((p) => local.toLatLon(p.x, p.y)) }));
    const res = Object.assign(base, { verdict: 'candidate', tier, proposal,
      headline: `${tier.label}: ${where}`,
      reason: `${m.pois} shops and services, ${m.intersections} street intersections and ${m.buildings} buildings ` +
        `within a 5-minute walk. Proposal kept to a ${tier.radius} m radius, ${tier.maxStories} stories at most.` });
    if (alreadyDense) {
      res.headline = `Already dense and walkable: ${where}`;
      res.reason = `This neighborhood already works: buildings average ${base.alreadyDense.avgLevels} stories and cover ${base.alreadyDense.coverage}% of the land. ` +
        `This is what it could become at ${/^Hong/.test(tier.label) ? tier.label : tier.label.toLowerCase()} (up to ${tier.maxStories} stories); buildings ${PROTECT_LEVELS}+ stories stay.`;
    }
    PROTECT_LEVELS = 3;
    return res;
  }

  /** Fallback when Overpass doesn't return a country: rough boxes. GUESS; border areas come back 'unknown'. */
  function approxCountry({ lat, lon }) {
    if (lat > 18.5 && lat < 22.5 && lon < -154 && lon > -161) return 'US';          // Hawaii
    if (lat > 51 && lon < -141 && lon > -170) return 'US';                           // Alaska
    if (lat > 49.1 && lat < 84 && lon > -141 && lon < -52) return 'CA';
    if (lat < 32.8 && lon < -97) return 'unknown';                                   // US–Mexico border zone
    if (lat > 24.5 && lat < 48.9 && lon > -125 && lon < -67) return 'US';
    return 'unknown';
  }

  const api = { analyze, HOUSING, rand, collect, findActivityCenter, walkshedMetrics, score, sizeTier, approxCountry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { analyze: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
