// Collects walls, roofs and ground into chunked meshes. World axes: X east, Y up, Z south (= -y of the plan).
import * as THREE from 'three';
const CHUNK = 110;
export class Surfaces {
  constructor() {
    this.m = new Map();
  }
  chunk(x, y, tag = '') {
    const k = tag + Math.floor(x / CHUNK) + ',' + Math.floor(y / CHUNK);
    let c = this.m.get(k);
    if (!c) this.m.set(k, (c = { p: [], n: [], u: [], l: [], t: [], i: [], tag }));
    return c;
  }
  /** Corners in order (counter-clockwise from outside), each [x, height, y] in plan axes, with uv in meters. */
  quad(c, P, n, uv, layer, tint) {
    const b = c.p.length / 3;
    for (let k = 0; k < 4; k++) {
      c.p.push(P[k][0], P[k][1], -P[k][2]);
      c.n.push(n[0], n[1], -n[2]);
      c.u.push(uv[k][0], uv[k][1]);
      c.l.push(layer);
      c.t.push(tint[0], tint[1], tint[2], tint[3]);
    }
    c.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  tri(c, P, n, uv, layer, tint) {
    const b = c.p.length / 3;
    for (let k = 0; k < 3; k++) {
      c.p.push(P[k][0], P[k][1], -P[k][2]);
      c.n.push(n[0], n[1], -n[2]);
      c.u.push(uv[k][0], uv[k][1]);
      c.l.push(layer);
      c.t.push(tint[0], tint[1], tint[2], tint[3]);
    }
    c.i.push(b, b + 1, b + 2);
  }
  /** A polygon lying flat (or draped with height(x, y)). */
  flat(c, ring, holes, height, layer, tint) {
    const v = (r) => r.map((q) => new THREE.Vector2(q.x, q.y)),
      tris = THREE.ShapeUtils.triangulateShape(v(ring), holes.map(v)),
      all = [...ring, ...holes.flat()],
      b = c.p.length / 3,
      cr = Math.cos(this.rot || 0),
      sr = Math.sin(this.rot || 0);
    for (const q of all) {
      c.p.push(q.x, typeof height === 'number' ? height : height(q.x, q.y), -q.y);
      c.n.push(0, 1, 0);
      c.u.push(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
      c.l.push(layer);
      c.t.push(...tint);
    }
    for (const t of tris) {
      const [A, B, C] = t.map((k) => all[k]),
        ccw = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y) > 0;
      c.i.push(b + t[0], b + (ccw ? t[1] : t[2]), b + (ccw ? t[2] : t[1]));
    }
  }
  meshes(mat, mark = mat) {
    const out = [];
    for (const c of this.m.values()) {
      if (!c.i.length) continue;
      const g = new THREE.BufferGeometry(),
        a = (n, d, s) => g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(d), s));
      a('position', c.p, 3);
      a('suv', c.u, 2);
      g.setAttribute(
        'normal',
        new THREE.BufferAttribute(
          Int8Array.from(c.n, (v) => Math.round(v * 127)),
          3,
          true,
        ),
      );
      a('layer', c.l, 1);
      g.setAttribute(
        'tint',
        new THREE.BufferAttribute(
          Uint16Array.from(c.t, (v) => Math.max(0, Math.min(65535, v * 65535))),
          4,
          true,
        ),
      );
      g.setIndex(c.p.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(c.i), 1) : new THREE.BufferAttribute(new Uint16Array(c.i), 1));
      const m = new THREE.Mesh(g, c.tag === 'm' ? mark : mat);
      m.receiveShadow = true;
      m.castShadow = c.tag !== 'g' && c.tag !== 'm';
      m.matrixAutoUpdate = false;
      out.push(m);
    }
    this.m.clear();
    return out;
  }
}
