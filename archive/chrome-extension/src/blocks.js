/*
 * Turns the street network into city blocks and fills every block in the walkable core with a
 * continuous, varied set of buildings (street wall, mixed housing, courtyards, playgrounds).
 * Pure geometry in local meters (x east, y north); used by the 3D scene and the plan overlay.
 */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const geo = isNode ? require('./geo.js') : root.WN.geo;

  // Half of the full street right-of-way (road + sidewalk) by OSM class, in meters. GUESS.
  const HALF_ROW = { motorway: 18, trunk: 14, primary: 12, secondary: 10.5, tertiary: 9, residential: 8,
    unclassified: 8, living_street: 6, pedestrian: 6, motorway_link: 9, trunk_link: 8, primary_link: 8, secondary_link: 8 };
  const DRIVE = new Set(Object.keys(HALF_ROW));

  function streetGraph(streets) {
    const nodes = new Map();
    const get = (id, p) => { let n = nodes.get(id); if (!n) { n = { id, x: p.x, y: p.y, adj: new Map() }; nodes.set(id, n); } return n; };
    for (const s of streets) {
      if (!DRIVE.has(s.highway)) continue;
      for (let i = 1; i < s.nodes.length; i++) {
        if (!s.pts[i] || !s.pts[i - 1] || s.nodes[i] === s.nodes[i - 1]) continue;
        const a = get(s.nodes[i - 1], s.pts[i - 1]), b = get(s.nodes[i], s.pts[i]);
        a.adj.set(b.id, s); b.adj.set(a.id, s);
      }
    }
    return nodes;
  }

  /** Faces of the planar street graph, each as a CCW ring of {x, y, street} (street = the edge leaving that vertex). */
  function blockFaces(nodes, maxArea = 250000) {
    const sorted = new Map();
    for (const n of nodes.values()) {
      sorted.set(n.id, [...n.adj.keys()].sort((p, q) => {
        const a = nodes.get(p), b = nodes.get(q);
        return Math.atan2(a.y - n.y, a.x - n.x) - Math.atan2(b.y - n.y, b.x - n.x);
      }));
    }
    const used = new Set(), faces = [];
    for (const n of nodes.values()) {
      for (const m of n.adj.keys()) {
        const k0 = n.id + '>' + m;
        if (used.has(k0)) continue;
        const ring = [];
        let u = n.id, v = m, guard = 0;
        while (guard++ < 2000) {
          const key = u + '>' + v;
          if (used.has(key)) break;
          used.add(key);
          const U = nodes.get(u);
          ring.push({ x: U.x, y: U.y, street: U.adj.get(v) });
          // Next edge: at v, turn as far right as possible -> traces faces counter-clockwise.
          const list = sorted.get(v), i = list.indexOf(u);
          const w = list[(i - 1 + list.length) % list.length];
          u = v; v = w;
        }
        if (ring.length < 3) continue;
        const area = signedArea(ring);
        if (area > 200 && area < maxArea) faces.push(cleanRing(ring));
      }
    }
    return faces.filter((f) => f.length >= 3);
  }

  function signedArea(r) {
    let s = 0;
    for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a.x * b.y - b.x * a.y; }
    return s / 2;
  }

  /** Removes spikes (dead ends walked out and back) and near-collinear points. */
  function cleanRing(ring) {
    let r = ring.slice();
    for (let pass = 0; pass < 4; pass++) {
      const out = [];
      for (let i = 0; i < r.length; i++) {
        const p = r[(i - 1 + r.length) % r.length], c = r[i], n = r[(i + 1) % r.length];
        if (Math.hypot(n.x - p.x, n.y - p.y) < 0.5) { i++; continue; } // spike: p -> c -> back to p
        const ax = c.x - p.x, ay = c.y - p.y, bx = n.x - c.x, by = n.y - c.y;
        const cross = ax * by - ay * bx, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        if (la < 2 || (Math.abs(cross) / (la * lb + 1e-9) < 0.06 && ax * bx + ay * by > 0)) {
          if (la < 2 && out.length) continue; // merge very short edge
          if (la >= 2) { out.push(Object.assign({}, c, { street: c.street })); continue; }
        }
        out.push(c);
      }
      if (out.length === r.length) break;
      r = out;
    }
    // Drop near-collinear vertices.
    return r.filter((c, i) => {
      const p = r[(i - 1 + r.length) % r.length], n = r[(i + 1) % r.length];
      const ax = c.x - p.x, ay = c.y - p.y, bx = n.x - c.x, by = n.y - c.y;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      return Math.abs(ax * by - ay * bx) / (la * lb + 1e-9) > 0.05 || ax * bx + ay * by < 0;
    });
  }

  /** Insets a CCW ring by a per-edge distance (edge i = ring[i] -> ring[i+1]). */
  function inset(ring, dist) {
    const n = ring.length, lines = [];
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, nn = { x: -t.y, y: t.x }; // inward for CCW
      const d = dist(i);
      lines.push({ p: { x: a.x + nn.x * d, y: a.y + nn.y * d }, t });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const l0 = lines[(i - 1 + n) % n], l1 = lines[i];
      const den = l0.t.x * l1.t.y - l0.t.y * l1.t.x;
      if (Math.abs(den) < 1e-6) { out.push({ x: l1.p.x, y: l1.p.y, street: ring[i].street }); continue; }
      const dx = l1.p.x - l0.p.x, dy = l1.p.y - l0.p.y;
      const s = (dx * l1.t.y - dy * l1.t.x) / den;
      out.push({ x: l0.p.x + l0.t.x * s, y: l0.p.y + l0.t.y * s, street: ring[i].street });
    }
    // Reject if the inset flipped or blew up (concave blocks that are too thin).
    const a0 = signedArea(ring), a1 = signedArea(out);
    if (a1 <= 30 || a1 >= a0) return null;
    for (let i = 0; i < n; i++) {
      const e0 = { x: ring[(i + 1) % n].x - ring[i].x, y: ring[(i + 1) % n].y - ring[i].y };
      const e1 = { x: out[(i + 1) % n].x - out[i].x, y: out[(i + 1) % n].y - out[i].y };
      if (e0.x * e1.x + e0.y * e1.y < 0) return null; // an edge reversed: self-intersection
    }
    return out;
  }

  function pointInPoly(p, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  }

  const api = { streetGraph, blockFaces, inset, signedArea, pointInPoly, HALF_ROW, cleanRing };
  if (isNode) module.exports = api;
  else root.WN = Object.assign(root.WN || {}, { blocks: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
