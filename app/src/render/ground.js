// Lays roads, kerbs, sidewalks, paving, lawns, lane paint and crosswalks over the terrain.
import * as K from '../plan/clip.js';
import { centroid, area, dist } from '../data/geo.js';
import { L, hex } from './materials.js';
const CELL = 22;
export function buildGround(P, c, world, terrain, S) {
  const h = terrain.at,
    flatWorld = (() => {
      let a = 1e9,
        b = -1e9;
      for (let i = 0; i < 40; i++) {
        const v = h(c.x + (Math.cos(i) * world * (i % 4)) / 4, c.y + (Math.sin(i) * world * (i % 4)) / 4);
        a = Math.min(a, v);
        b = Math.max(b, v);
      }
      return b - a < 0.6;
    })(),
    cell = flatWorld ? 55 : CELL;
  // Cut a surface into small tiles so it can follow the hills.
  const lay = (paths, dy, layer, tint) => {
    if (!paths.length) return;
    const gs = K.groups(K.clean(paths, 0.06));
    for (const { outer, holes } of gs) {
      const xs = outer.map((p) => p.x),
        ys = outer.map((p) => p.y),
        x0 = Math.floor(Math.min(...xs) / cell),
        x1 = Math.floor(Math.max(...xs) / cell),
        y0 = Math.floor(Math.min(...ys) / cell),
        y1 = Math.floor(Math.max(...ys) / cell),
        all = K.toC([outer, ...holes]);
      if (x0 === x1 && y0 === y1) {
        S.flat(S.chunk(outer[0].x, outer[0].y, 'g'), outer, holes, (x, y) => h(x, y) + dy, layer, tint);
        continue;
      }
      for (let i = x0; i <= x1; i++) {
        // column first, then cells: far fewer clips
        const col = K.op(
          'and',
          all,
          K.toC([
            [
              { x: i * cell, y: y0 * cell - 1 },
              { x: (i + 1) * cell, y: y0 * cell - 1 },
              { x: (i + 1) * cell, y: (y1 + 1) * cell + 1 },
              { x: i * cell, y: (y1 + 1) * cell + 1 },
            ],
          ]),
        );
        if (!col.length) continue;
        for (let j = y0; j <= y1; j++) {
          const q = K.op(
            'and',
            col,
            K.toC([
              [
                { x: i * cell, y: j * cell },
                { x: (i + 1) * cell, y: j * cell },
                { x: (i + 1) * cell, y: (j + 1) * cell },
                { x: i * cell, y: (j + 1) * cell },
              ],
            ]),
          );
          if (!q.length) continue;
          const ch = S.chunk((i + 0.5) * cell, (j + 0.5) * cell, 'g');
          for (const t of K.groups(q)) S.flat(ch, t.outer, t.holes, (x, y) => h(x, y) + dy, layer, tint);
        }
      }
    }
  };
  const Kb = 0.14,
    kerbT = [...hex('#b3aea3'), 0.7],
    today = P.mode === 'today';
  lay(P.road, 0, L.asphalt, [...hex(today ? '#74736f' : '#5c5c5b'), 0.85]);
  lay(P.lots, 0.02, L.asphalt, [...hex('#7f7d78'), 0.85]);
  lay(P.setts, 0.03, L.setts, [...hex('#a59c8d'), 0.55]);
  lay(P.pavers, Kb, L.brickpave, [...hex('#96705c'), 0.5]);
  const plaza = P.plaza.length ? K.toC(P.plaza.map((p) => p)) : [],
    core = P.mode === 'plan' && P.courts ? P.courts : [];
  lay(P.walk, Kb, L.concrete, [...hex('#b7b1a6'), 0.75]);
  if (plaza.length) lay(plaza, Kb + 0.03, L.plaza_stone, [...hex('#b9ab94'), 0.6]);
  if (P.beds?.length) lay(K.toC(P.beds), Kb + 0.06, L.lawn, [1, 1, 1, 0]);
  lay(P.median, Kb, L.lawn, [1, 1, 1, 0]);
  lay(K.op('diff', P.blocks, [...plaza, ...P.lots]), Kb - 0.01, L.lawn, [1, 1, 1, 0]);
  lay(P.park, Kb + 0.015, L.lawn, [0.95, 1, 0.9, 0]);
  lay(P.water, -0.35, L.plain, [0.035, 0.075, 0.085, 1]);
  if (P.paths?.length) lay(P.paths, Kb + 0.006, L.gravel, [...hex('#b8a27e'), 0.7]);
  // paved strips around the new buildings so walls meet paving, not grass
  if (core.length) {
    const near = K.op('and', K.offset(K.toC(P.buildings.filter((b) => !b.existing && ['mixed', 'apart'].includes(b.use)).map((b) => b.pts)), 1.5), P.blocks);
    lay(K.op('diff', near, plaza), Kb + 0.008, L.concrete, [...hex('#b0aa9f'), 0.75]);
  }
  // kerbs: a pale top edge and a vertical face where sidewalk meets road
  const kerb = (paths) => {
    for (const ring of K.fromC(K.clean(paths, 0.1)))
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length],
          len = dist(a, b);
        if (len < 0.1) continue;
        const n = Math.max(1, Math.ceil(len / 12)),
          nx = (b.y - a.y) / len,
          ny = -(b.x - a.x) / len;
        for (let k = 0; k < n; k++) {
          const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n },
            q = { x: a.x + ((b.x - a.x) * (k + 1)) / n, y: a.y + ((b.y - a.y) * (k + 1)) / n };
          if (Math.hypot(p.x - c.x, p.y - c.y) > world - 3) continue;
          const hp = h(p.x, p.y),
            hq = h(q.x, q.y),
            ch = S.chunk(p.x, p.y, 'g'),
            s = len / n,
            w = 0.17,
            P2 = { x: p.x + nx * w, y: p.y + ny * w },
            Q2 = { x: q.x + nx * w, y: q.y + ny * w };
          S.quad(
            ch,
            [
              [q.x, hq - 0.05, q.y],
              [p.x, hp - 0.05, p.y],
              [p.x, hp + Kb + 0.012, p.y],
              [q.x, hq + Kb + 0.012, q.y],
            ],
            [-nx, 0, -ny],
            [
              [0, 0],
              [s, 0],
              [s, 0.2],
              [0, 0.2],
            ],
            L.concrete,
            kerbT,
          );
          S.quad(
            ch,
            [
              [p.x, hp + Kb + 0.012, p.y],
              [P2.x, hp + Kb + 0.012, P2.y],
              [Q2.x, hq + Kb + 0.012, Q2.y],
              [q.x, hq + Kb + 0.012, q.y],
            ],
            [0, 1, 0],
            [
              [p.x, p.y],
              [P2.x, P2.y],
              [Q2.x, Q2.y],
              [q.x, q.y],
            ],
            L.concrete,
            kerbT,
          );
        }
      }
  };
  kerb(P.lots.length ? K.op('or', P.road, P.lots) : P.road);
  // bands along streets
  const white = [0.5, 0.5, 0.48, 0],
    look = {
      bike: [L.asphalt, [...hex('#58705f'), 0.95], Kb + 0.012],
      bikepaint: [L.asphalt, [...hex('#4a7259'), 0.95], 0.012],
      verge: [L.lawn, [1, 1, 1, 0], Kb + 0.02],
      medgrass: [L.lawn, [1, 1, 1, 0], 0.16],
      medbike: [L.asphalt, [...hex('#58705f'), 0.95], Kb + 0.022],
      dashup: [L.plain, white, Kb + 0.034],
      bikecross: [L.asphalt, [...hex('#4a7259'), 0.95], 0.013],
      edge: [L.plain, white, 0.014],
      yellow: [L.plain, [0.62, 0.4, 0.06, 0], 0.014],
      dash: [L.plain, white, 0.014],
      sett: [L.setts, [...hex('#a39a8a'), 0.6], Kb + 0.012],
    };
  for (const s of P.strips) {
    const [layer, tint, dy] = look[s.kind];
    for (let i = 1; i < s.l.length; i++) {
      if ((s.kind === 'dash' && i % 5 > 1) || (s.kind === 'dashup' && i % 3 > 0) || (s.kind === 'bikecross' && i % 2)) continue;
      const a = s.r[i - 1],
        b = s.r[i],
        d = s.l[i],
        e = s.l[i - 1],
        ccw = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x) > 0,
        V = (ccw ? [a, b, d, e] : [b, a, e, d]).map((p) => [p.x, h(p.x, p.y) + dy, p.y]);
      if (Math.hypot(a.x - c.x, a.y - c.y) > world - 4) continue;
      S.quad(
        S.chunk(a.x, a.y, 'm'),
        V,
        [0, 1, 0],
        V.map((p) => [p[0], p[2]]),
        layer,
        tint,
      );
      if (s.kind === 'medgrass')
        for (const [p, q, o] of [
          [e, d, 1],
          [b, a, 1],
        ]) {
          const hp = h(p.x, p.y),
            hq = h(q.x, q.y),
            ln = dist(p, q) || 1,
            nx = (-(q.y - p.y) / ln) * o,
            ny = ((q.x - p.x) / ln) * o;
          S.quad(
            S.chunk(a.x, a.y, 'g'),
            [
              [q.x, hq, q.y],
              [p.x, hp, p.y],
              [p.x, hp + 0.17, p.y],
              [q.x, hq + 0.17, q.y],
            ],
            [nx, 0, ny],
            [
              [0, 0],
              [ln, 0],
              [ln, 0.17],
              [0, 0.17],
            ],
            L.concrete,
            kerbT,
          );
        }
    }
  }
  const box = (x, y, a, l, w, dy, tint) => {
    const u = { x: Math.cos(a), y: Math.sin(a) },
      v = { x: -u.y, y: u.x },
      V = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([s, t]) => {
        const p = { x: x + (u.x * s * l) / 2 + (v.x * t * w) / 2, y: y + (u.y * s * l) / 2 + (v.y * t * w) / 2 };
        return [p.x, h(p.x, p.y) + dy, p.y];
      });
    S.quad(
      S.chunk(x, y, 'm'),
      V,
      [0, 1, 0],
      V.map((p) => [p[0], p[2]]),
      L.plain,
      tint,
    );
  };
  for (const m of P.marks) {
    if (Math.hypot(m.x - c.x, m.y - c.y) > world - 5) continue;
    if (m.k === 'zebra') {
      const n = Math.floor(m.w / 1.05);
      for (let i = 0; i < n; i++) {
        const o = (i - (n - 1) / 2) * 1.05;
        box(m.x - Math.sin(m.a) * o, m.y + Math.cos(m.a) * o, m.a, m.l, 0.5, 0.016, white);
      }
    } else box(m.x, m.y, m.a, m.l, m.w, 0.016 + (m.k === 'bay' ? 0.012 : 0), white);
  }
}
