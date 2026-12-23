// node tools/split-carpack.mjs <pack.glb> [<outdir> --map '{"Sedan Body":"car-sedan-1",...}']: splits the "Generic
// passenger car pack" (Comrade1280, CC-BY 4.0) into one GLB per car: each "<Type> Body" node plus the wheel nodes
// that sit inside its footprint. The pack lays its cars out at assorted angles; each is turned square to the axes
// (its length along X or Z) and moved to the origin. Without an outdir it only lists the cars.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, prune } from '@gltf-transform/functions';
import fs from 'fs'; import path from 'path';
const [src, out] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(src), all = doc.getRoot().listNodes();
const mul = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
function pts(node) { const P = []; node.traverse((n) => { const me = n.getMesh(); if (!me) return; const W = n.getWorldMatrix();
  for (const pr of me.listPrimitives()) { const a = pr.getAttribute('POSITION'), e = []; for (let i = 0; i < a.getCount(); i++) P.push(mul(W, a.getElement(i, e))); } }); return P; }
const tris = (n) => { let t = 0; n.traverse((m) => { const me = m.getMesh(); if (me) for (const p of me.listPrimitives()) t += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3; }); return t; };
const box = (P, a) => { const c = Math.cos(a), s = Math.sin(a), b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
  for (const [x, y, z] of P) { const u = c * x - s * z, w = s * x + c * z; b[0] = Math.min(b[0], u); b[3] = Math.max(b[3], u); b[1] = Math.min(b[1], y); b[4] = Math.max(b[4], y); b[2] = Math.min(b[2], w); b[5] = Math.max(b[5], w); } return b; };
const rootKids = all.filter((n) => /^RootNode$/.test(n.getName()))[0].listChildren();
const bodies = rootKids.filter((n) => /body/i.test(n.getName())), wheels = rootKids.filter((n) => !/body/i.test(n.getName()));
const wc = wheels.map((w) => { const P = pts(w); return P.length ? P.reduce((s, p) => s.map((v, k) => v + p[k] / P.length), [0, 0, 0]) : null; });
const cars = bodies.map((n) => {
  const P = pts(n); let best = [1e18, 0];
  for (let d = 0; d < 180; d += 0.25) { const a = (d * Math.PI) / 180, b = box(P, a), area = (b[3] - b[0]) * (b[5] - b[2]); if (area < best[0]) best = [area, a]; }
  let a = best[1]; { const t = box(P, a); if (t[3] - t[0] > t[5] - t[2]) a += Math.PI / 2; } // length along Z
  const b = box(P, a), c = Math.cos(a), s = Math.sin(a), keep = [n];
  wheels.forEach((w, i) => { const p = wc[i]; if (!p) return; const u = c * p[0] - s * p[2], v = s * p[0] + c * p[2];
    if (u > b[0] - 0.2 && u < b[3] + 0.2 && v > b[2] - 0.2 && v < b[5] + 0.2 && p[1] < b[4]) keep.push(w); });
  return { n, name: n.getName(), a, b, keep, size: [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map((v) => +v.toFixed(2)), tris: keep.reduce((t, k) => t + tris(k), 0) };
});
for (const c of cars) console.log(c.name.padEnd(16), 'turn', ((c.a * 180) / Math.PI).toFixed(1).padStart(6), 'size x,y,z', c.size.join(' x '), 'wheels', c.keep.length - 1, 'tris', c.tris);
if (!out) process.exit(0);
const MAP = JSON.parse(process.argv[process.argv.indexOf('--map') + 1]);
fs.mkdirSync(out, { recursive: true });
for (const c of cars) {
  const name = MAP[c.name]; if (!name) continue;
  const d = cloneDocument(doc), dn = d.getRoot().listNodes(), idx = (n) => all.indexOf(n);
  const keep = new Set(c.keep.map((k) => dn[idx(k)])), droot = dn[idx(rootKids[0].getParentNode())];
  for (const k of droot.listChildren()) if (!keep.has(k)) k.dispose();
  // a new top node: turn by the car's angle about +Y, centred on the origin, wheels on y = min
  const top = d.getRoot().listScenes()[0].listChildren()[0], wrap = d.createNode('car');
  d.getRoot().listScenes()[0].removeChild(top); d.getRoot().listScenes()[0].addChild(wrap); wrap.addChild(top);
  const cx = (c.b[0] + c.b[3]) / 2, cz = (c.b[2] + c.b[5]) / 2;
  wrap.setRotation([0, Math.sin(-c.a / 2), 0, Math.cos(-c.a / 2)]); // R_y(-a): (x, z) -> (c x - s z, s x + c z), the boxed frame
  wrap.setTranslation([0, 0, 0]);
  const w2 = d.createNode('centre'); d.getRoot().listScenes()[0].removeChild(wrap); d.getRoot().listScenes()[0].addChild(w2); w2.addChild(wrap);
  w2.setTranslation([-cx, -c.b[1], -cz]);
  await d.transform(prune());
  await io.write(path.join(out, name + '.glb'), d);
  console.log('wrote', name, fs.statSync(path.join(out, name + '.glb')).size);
}
