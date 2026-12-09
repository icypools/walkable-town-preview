/*
 * Generates the full built-out core: every block inside the walkable radius gets a continuous street wall
 * of buildings whose type depends on the street it faces and the distance to the center. Houses that are
 * picked to stay single-family, civic buildings and anything already 3+ stories are left alone (the real
 * photo shows through them in Street View). Block interiors become gardens, some with playgrounds.
 */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const geo = isNode ? require('./geo.js') : root.WN.geo;
  const B = isNode ? require('./blocks.js') : root.WN.blocks;

  const WIDTHS = { mixed_use: [12, 26], apartment: [16, 28], townhomes: [18, 32], triplex: [9, 12], duplex: [9, 12], single_family: [12, 17] };
  const HOMES_PER_M2 = 1 / 85; // GUESS: average new home incl. circulation
  // Layout per density level (1 Gentle .. 10 Extreme): front setback for homes (m), side gap between home
  // buildings (m), gap between shop buildings (m), building depth and frontage multipliers, the share of home lots
  // left as open yard, and mix: how far out from the center (share of the radius) every lot gets shops below homes.
  const LAYOUT = {
    1: { sb: 6, gap: 4.5, gapM: 2.5, dm: 0.62, wm: 0.8, yard: 0.25, mix: 0.12, keepM: 0.25 },
    2: { sb: 5, gap: 3.5, gapM: 1.5, dm: 0.72, wm: 0.85, yard: 0.22, mix: 0.15, keepM: 0.15 },
    3: { sb: 3, gap: 2.2, gapM: 0.6, dm: 0.86, wm: 0.93, yard: 0.1, mix: 0.22 },
    4: { sb: 1.5, gap: 1.2, gapM: 0, dm: 1, wm: 1, yard: 0, mix: 0.3 },
    5: { sb: 0.3, gap: 0.2, gapM: 0, dm: 1.2, wm: 1.2, yard: 0, mix: 0.35 },
    6: { sb: 0, gap: 0, gapM: 0, dm: 1.32, wm: 1.3, yard: 0, mix: 0.4 },
    7: { sb: 0, gap: 0, gapM: 0, dm: 1.4, wm: 1.35, yard: 0, mix: 0.45 },
    8: { sb: 0, gap: 0, gapM: 0, dm: 1.55, wm: 1.45, yard: 0, mix: 0.5 },
    9: { sb: 0, gap: 0, gapM: 0, dm: 1.65, wm: 1.5, yard: 0, mix: 0.5 },
    10: { sb: 0, gap: 0, gapM: 0, dm: 1.7, wm: 1.55, yard: 0, mix: 0.5 },
  };
  // City levels (6+): mid-rise blocks, and from 8 up slender towers on 4-6 story podiums that keep the street wall.
  // podium: stories of the street-wall base; mid: height of the blocks between towers; space: min distance
  // between towers (m); share: chance a big enough lot gets a tower. GUESS, tuned by eye against Paris, Brooklyn,
  // Vancouver (podium-tower), Manhattan and Hong Kong (Mong Kok / Wan Chai) street views.
  const CITY_LEVELS = {
    6: { mid: [5, 8] },
    7: { mid: [7, 12] },
    8: { podium: 4, mid: [9, 13], space: 36, share: 0.7, minW: 17 },
    9: { podium: 5, mid: [10, 16], space: 26, share: 0.85, minW: 15 },
    10: { podium: 6, mid: [12, 20], space: 22, share: 0.95, minW: 14 },
  };

  function grid(items, key, cell = 40) {
    const g = new Map();
    for (const it of items) {
      const p = key(it), k = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell);
      (g.get(k) || g.set(k, []).get(k)).push(it);
    }
    return (p, r = 1) => {
      const out = [], cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { const l = g.get((cx + i) + ',' + (cy + j)); if (l) out.push(...l); }
      return out;
    };
  }


  function segDist2(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
  }
  /** Makes a quad CCW while keeping a street-facing edge as edge 0 (needed by the facade renderer). */
  function ccwFront(pts) {
    return B.signedArea(pts) > 0 ? pts : [pts[1], pts[0], pts[3], pts[2]];
  }

  /**
   * data: collected OSM (local meters), c: core center, tier, seed, helpers from analyze:
   *   { rand, pickHousing, isProtected, storiesAt, isMain(street), squarePts }
   */
  function generateCity(data, c, tier, seed, h) {
    const R = tier.radius, max = tier.maxStories;
    const LY = LAYOUT[tier.density || 4] || LAYOUT[4];
    const widthOf = (type, r) => { const [w0, w1] = WIDTHS[type], m = type === 'mixed_use' ? Math.sqrt(LY.wm) : LY.wm; return (w0 + (w1 - w0) * r) * m; };
    const minW = (type) => WIDTHS[type][0] * (type === 'mixed_use' ? Math.sqrt(LY.wm) : LY.wm);
    // Shrinks a parcel quad [front a, front b, back b, back a] to the building: setback from the front edge,
    // half the side gap on each side, depth limited to D.
    const footprint = (pts, w, kind, type, D) => {
      const sb = kind === 'mixed_use' ? 0 : Math.min(LY.sb, Math.max(0, D - 6));
      const g = Math.min(w * 0.3, kind === 'mixed_use' ? LY.gapM : type === 'townhomes' || type === 'apartment' ? LY.gap * 0.7 : LY.gap) / 2;
      const lerp = (A, Bp, t) => ({ x: A.x + (Bp.x - A.x) * t, y: A.y + (Bp.y - A.y) * t });
      const f0 = sb / D, f1 = 1, s0 = g / w, s1 = 1 - g / w;
      const a = lerp(pts[0], pts[3], f0), b = lerp(pts[1], pts[2], f0), bb = lerp(pts[1], pts[2], f1), ab = lerp(pts[0], pts[3], f1);
      return { pts: [lerp(a, b, s0), lerp(a, b, s1), lerp(ab, bb, s1), lerp(ab, bb, s0)], w: w - 2 * g };
    };
    const nodes = B.streetGraph(data.streets);
    const faces = B.blockFaces(nodes);
    const near = grid(data.buildings, (b) => b.c);
    const parks = (data.parks || []);
    const buildings = [], gardens = [], keepIds = new Set(), replacedIds = new Set();
    let homes = 0, shopFloor = 0;
    const counts = {};
    const placed = [], lots = [], towers = [];

    // Every street's right of way (carriageway, bike lanes, sidewalks) is off limits to buildings. Block faces
    // already leave it free, but a street that stops short of the next one in OpenStreetMap (or a frontage parcel
    // that reaches a side street) could put a house across a road.
    const rowSegs = new Map(), RC = 30;
    for (const s of data.streets) { const hr = B.HALF_ROW[s.highway]; if (!hr) continue;
      for (let i = 1; i < s.pts.length; i++) { const a = s.pts[i - 1], b = s.pts[i];
        for (let gx = Math.floor((Math.min(a.x, b.x) - hr) / RC); gx <= Math.floor((Math.max(a.x, b.x) + hr) / RC); gx++)
          for (let gy = Math.floor((Math.min(a.y, b.y) - hr) / RC); gy <= Math.floor((Math.max(a.y, b.y) + hr) / RC); gy++) {
            const k = gx + ',' + gy; if (!rowSegs.has(k)) rowSegs.set(k, []); rowSegs.get(k).push([a, b, hr - 0.5]);
          } } }
    const inRow = (q) => (rowSegs.get(Math.floor(q.x / RC) + ',' + Math.floor(q.y / RC)) || []).some(([a, b, r]) => segDist2(q, a, b) < r * r);
    const onStreet = (pts) => {
      if (inRow(geo.centroid(pts))) return true;
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.5));
        for (let k = 0; k < n; k++) if (inRow({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })) return true; }
      return false;
    };

    function placeParcel(pts, pid, street, kind, type, w) {
      const mid = geo.centroid(pts);
      if (geo.dist2(mid, c) > R * R) return false;                         // stay inside the core
      if (type !== 'yard' && type !== 'single_family' && onStreet(pts)) return false; // never on a street or sidewalk
      if (h.squarePts && B.pointInPoly(mid, h.squarePts)) return false;    // the new town square
      if (parks.some((pk) => B.pointInPoly(mid, pk))) return false;         // existing parks stay
      const f = Math.sqrt(geo.dist2(mid, c)) / R;
      const over = near(mid).filter((e) => B.pointInPoly(e.c, pts) || B.pointInPoly(mid, e.pts));
      if (over.some((e) => h.isProtected(e))) { over.forEach((e) => keepIds.add(e.id)); return false; }
      if (type === 'yard') { // open lawn (gentle density): whatever stands here today makes way for grass and trees
        over.forEach((e) => replacedIds.add(e.id));
        counts.yard = (counts.yard || 0) + 1;
        return false;
      }
      if (type === 'single_family') { // house (or yard) stays
        over.forEach((e) => keepIds.add(e.id));
        if (over.length) counts.single_family = (counts.single_family || 0) + 1;
        return false;
      }
      over.forEach((e) => replacedIds.add(e.id));
      let stories = kind === 'mixed_use' ? h.storiesAt(mid)
        : type === 'apartment' ? Math.min(max, f < 0.5 ? Math.max(5, max) : Math.max(4, max - 1)) : type === 'duplex' ? 2 : Math.min(3, Math.max(2, max));
      if (kind === 'mixed_use' && f > 0.75) stories = Math.max(Math.min(3, max), stories - 1);
      if (stories > 3 && h.rand(pid, seed, 'v') < 0.3) stories -= 1; // keep the skyline from looking extruded
      const CL = CITY_LEVELS[tier.density];
      let tower = null;
      if (CL) {
        const rv = h.rand(pid, seed, 'cv'), [m0, m1] = CL.mid;
        stories = Math.round(m1 - (m1 - m0) * f + (rv - 0.5) * 3);
        const depth = Math.hypot(pts[3].x - pts[0].x, pts[3].y - pts[0].y);
        if (CL.podium && w >= CL.minW && depth >= 13 && h.rand(pid, seed, 'tw') < CL.share && !towers.some((q) => geo.dist2(q, mid) < CL.space * CL.space)) {
          // taper toward the edge of the core, with a few landmark peaks near the center
          const peak = f < 0.35 && h.rand(pid, seed, 'pk') < 0.25 ? 1 : 0.62 + 0.3 * h.rand(pid, seed, 'th');
          tower = { stories: Math.max(CL.mid[1] + 4, Math.round(max * (1 - 0.5 * f) * peak)) };
          stories = CL.podium; towers.push(mid);
        }
        // tall mid blocks: the floors above the podium are drawn like a tower, but flush with the street wall
        else if (CL.podium && stories > 12) { tower = { stories, flush: true }; stories = CL.podium; }
      }
      const flArea = Math.abs(geo.polygonArea(pts));
      // Fine grain: split long frontages into separate narrow buildings with their own color and height.
      const unitW = type === 'townhomes' ? 6 : kind === 'mixed_use' ? 8 + 6 * h.rand(pid, seed, 'uw') : 1e9;
      const units = tower ? 1 : Math.max(1, Math.round(w / unitW));
      const lerp = (A, Bp, t) => ({ x: A.x + (Bp.x - A.x) * t, y: A.y + (Bp.y - A.y) * t });
      for (let q = 0; q < units; q++) {
        const s0 = q / units, s1 = (q + 1) / units;
        const up = [lerp(pts[0], pts[1], s0), lerp(pts[0], pts[1], s1), lerp(pts[3], pts[2], s1), lerp(pts[3], pts[2], s0)];
        let st = stories;
        if (units > 1) { const r = h.rand(pid + ':' + q, seed, 'dh'); st = Math.max(2, Math.min(max, stories + (r < 0.2 ? -1 : r > 0.85 ? 1 : 0))); }
        const b = { id: pid + ':' + q, kind, type, stories: st, pts: up, street: street.highway, main: h.isMain(street), unit: q, units };
        if (tower) b.tower = tower;
        buildings.push(b); placed.push(b);
      }
      counts[type] = (counts[type] || 0) + 1;
      if (tower) { homes += flArea * (tower.flush ? 0.85 : 0.45) * (tower.stories - stories) * HOMES_PER_M2; counts.tower = (counts.tower || 0) + 1; }
      if (kind === 'mixed_use') { homes += flArea * (stories - 1) * HOMES_PER_M2; shopFloor += flArea; }
      else homes += type === 'apartment' ? flArea * stories * HOMES_PER_M2 : { duplex: 2, triplex: 3, townhomes: Math.max(3, Math.round(w / 6)) }[type] || 2;
      return true;
    }

    for (const face of faces) {
      const fc = geo.centroid(face);
      if (geo.dist2(fc, c) > (R * 1.15) ** 2) continue;
      const half = (i) => B.HALF_ROW[face[i].street.highway] || 8;
      const lot = B.inset(face, half);
      if (!lot) continue;
      lots.push(lot);
      const area = B.signedArea(lot);
      let perim = 0;
      for (let i = 0; i < lot.length; i++) perim += Math.hypot(lot[(i + 1) % lot.length].x - lot[i].x, lot[(i + 1) % lot.length].y - lot[i].y);
      const inradius = (2 * area) / perim;
      const isMixedEdge = (i) => {
        const s = lot[i].street;
        return h.isMain(s) || s.highway === 'primary' || s.highway === 'secondary' || s.highway === 'trunk';
      };
      // depth from the sidewalk to the back of the building (includes a front yard for homes)
      const depthOf = (i) => Math.max(6, Math.min(isMixedEdge(i) ? 17 * Math.sqrt(LY.dm) : 12.5 * LY.dm + LY.sb, inradius * 0.85));
      const n = lot.length;
      for (let i = 0; i < n; i++) {
        const a = lot[i], b = lot[(i + 1) % n], L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 7) continue;
        const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, nn = { x: -t.y, y: t.x };
        const D = depthOf(i);
        // Corner: the previous edge's building already fills the corner square on convex corners.
        const p = lot[(i - 1 + n) % n], tp = { x: a.x - p.x, y: a.y - p.y };
        const convex = tp.x * t.y - tp.y * t.x > 0;
        let u = convex ? Math.min(depthOf((i - 1 + n) % n), L * 0.4) : 0;
        let k = 0;
        while (u < L - 4) {
          const pid = `${Math.round(a.x)}:${Math.round(a.y)}:${k++}`;
          const mid0 = { x: a.x + t.x * (u + 5) + nn.x * D / 2, y: a.y + t.y * (u + 5) + nn.y * D / 2 };
          const f = Math.sqrt(geo.dist2(mid0, c)) / R;
          let kind, type;
          if (isMixedEdge(i) || f < LY.mix) { kind = 'mixed_use'; type = 'mixed_use'; }
          else { kind = 'housing'; type = h.pickHousing(f, false, h.rand(pid, seed, 'h'), max); }
          let w = widthOf(type, h.rand(pid, seed, 'w'));
          if (L - (u + w) < minW(type) * 0.6) w = L - u; // absorb a short leftover
          const u1 = Math.min(L, u + w);
          const pts = [
            { x: a.x + t.x * u, y: a.y + t.y * u }, { x: a.x + t.x * u1, y: a.y + t.y * u1 },
            { x: a.x + t.x * u1 + nn.x * D, y: a.y + t.y * u1 + nn.y * D }, { x: a.x + t.x * u + nn.x * D, y: a.y + t.y * u + nn.y * D },
          ];
          u = u1;
          if (kind === 'housing' && type !== 'single_family' && h.rand(pid, seed, 'yd') < LY.yard) { placeParcel(pts, pid, lot[i].street, kind, 'yard', w); continue; }
          // gentle levels leave part of the shopping frontage as it is today (light infill, not a rebuilt main street)
          if (kind === 'mixed_use' && LY.keepM && h.rand(pid, seed, 'km') < LY.keepM) { placeParcel(pts, pid, lot[i].street, 'housing', 'single_family', w); continue; }
          const fp = footprint(pts, w, kind, type, D);
          placeParcel(fp.pts, pid, lot[i].street, kind, type, fp.w);
        }
      }
      // Courtyard / back gardens in the middle of the block.
      const inner = B.inset(lot, (i) => depthOf(i));
      const ring = inner || lot;
      const gc = geo.centroid(ring);
      if (geo.dist2(gc, c) < R * R) {
        const ga = B.signedArea(ring);
        const playground = ga > 500 && h.rand(Math.round(gc.x) + ':' + Math.round(gc.y), seed, 'pg') < 0.4;
        gardens.push({ pts: ring, area: ga, playground, courtyard: !!inner });
      }
    }

    // Streets that don't close into blocks (cul-de-sacs, arterials through parking lots): build along each side.
    const covered = (p) => lots.some((l) => B.pointInPoly(p, l)) ||
      placed.some((b) => geo.dist2(geo.centroid(b.pts), p) < 64 || B.pointInPoly(p, b.pts));
    const roads = data.streets.filter((s) => B.HALF_ROW[s.highway]);
    const nearOtherRoad = (p, own) => roads.some((s) => s !== own && s.pts.some((q, k) => k > 0 && segDist2(p, s.pts[k - 1], q) < (B.HALF_ROW[s.highway] + 1) ** 2));
    for (const s of roads) {
      if (/motorway|trunk|_link/.test(s.highway)) continue;
      const HR = B.HALF_ROW[s.highway];
      const mixedSt = h.isMain(s) || s.highway === 'primary' || s.highway === 'secondary';
      for (const side of [1, -1]) {
        for (let i = 1; i < s.pts.length; i++) {
          const a0 = s.pts[i - 1], b0 = s.pts[i], L = Math.hypot(b0.x - a0.x, b0.y - a0.y);
          if (L < 8) continue;
          const t = { x: (b0.x - a0.x) / L, y: (b0.y - a0.y) / L }, nn = { x: -t.y * side, y: t.x * side };
          let u = 2, k = 0;
          while (u < L - 6) {
            const pid = `f${s.id}:${side}:${i}:${k++}`;
            const probe = { x: a0.x + t.x * (u + 4) + nn.x * (HR + 6), y: a0.y + t.y * (u + 4) + nn.y * (HR + 6) };
            const f = Math.sqrt(geo.dist2(probe, c)) / R;
            const kind = mixedSt || f < LY.mix ? 'mixed_use' : 'housing';
            const type = kind === 'mixed_use' ? 'mixed_use' : h.pickHousing(f, false, h.rand(pid, seed, 'h'), max);
            const w = Math.min(L - u, widthOf(type, h.rand(pid, seed, 'w')));
            const sb = kind === 'mixed_use' ? 0 : LY.sb, D = kind === 'mixed_use' ? 16 * Math.sqrt(LY.dm) : 12 * LY.dm;
            const A = { x: a0.x + t.x * u + nn.x * (HR + sb), y: a0.y + t.y * u + nn.y * (HR + sb) };
            const Bq = { x: A.x + t.x * w, y: A.y + t.y * w };
            const Ab = { x: A.x + nn.x * D, y: A.y + nn.y * D }, Bb = { x: Bq.x + nn.x * D, y: Bq.y + nn.y * D };
            // CCW with the street-facing edge first.
            const pts = side > 0 ? [A, Bq, Bb, Ab] : [Bq, A, Ab, Bb];
            u += w + 1 + (kind === 'mixed_use' ? LY.gapM : LY.gap);
            const mid = geo.centroid(pts);
            if (kind === 'housing' && type !== 'single_family' && h.rand(pid, seed, 'yd') < LY.yard) continue;
            if (kind === 'mixed_use' && LY.keepM && h.rand(pid, seed, 'km') < LY.keepM) continue; // left as it is today
            if (w < 6 || geo.dist2(mid, c) > R * R || covered(mid) || nearOtherRoad(mid, s) || nearOtherRoad(pts[2], s) || nearOtherRoad(pts[3], s)) continue;
            placeParcel(ccwFront(pts), pid, s, kind, type, w);
          }
        }
      }
    }
    for (const id of replacedIds) keepIds.delete(id);
    return { buildings, gardens, keepIds: [...keepIds], replacedIds: [...replacedIds], counts,
      homes: Math.round(homes / 10) * 10, shops: Math.round(shopFloor / 150), blocks: faces.length };
  }

  const api = { generateCity };
  if (isNode) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { city: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
