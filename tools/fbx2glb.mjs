// Converts a static FBX (e.g. Quaternius' CC0 Public Transport bus) to GLB with flat material colours.
// Usage: node tools/fbx2glb.mjs in.fbx out.glb ['{"MaterialName":[r,g,b,roughness],...}']
// The pack ships every material as plain white/grey, so colours can be given per material name (sRGB 0-1).
import fs from 'fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { Document, NodeIO } from '@gltf-transform/core';
const [inp, outp, colorsArg] = process.argv.slice(2);
const COLORS = colorsArg ? JSON.parse(colorsArg) : {};
const buf = fs.readFileSync(inp);
const root = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
root.updateMatrixWorld(true);
const doc = new Document(), b = doc.createBuffer(), mats = new Map(), mesh = doc.createMesh('model'), parts = new Map(); // one primitive per material
const matOf = (m) => {
  if (!mats.has(m.uuid)) {
    const want = COLORS[m.name], c = want ? new THREE.Color().setRGB(want[0], want[1], want[2], THREE.SRGBColorSpace) : (m.color || new THREE.Color(0.6, 0.6, 0.6)).clone();
    mats.set(m.uuid, doc.createMaterial(m.name || 'mat').setBaseColorFactor([c.r, c.g, c.b, 1]).setRoughnessFactor(want && want[3] != null ? want[3] : 0.6).setMetallicFactor(0));
  }
  return mats.get(m.uuid);
};
root.traverse((o) => {
  if (!o.isMesh) return;
  const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
  g.applyMatrix4(o.matrixWorld); g.computeVertexNormals();
  const list = Array.isArray(o.material) ? o.material : [o.material];
  const groups = g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
  for (const gr of groups) {
    const P = g.attributes.position.array.slice(gr.start * 3, (gr.start + gr.count) * 3), N = g.attributes.normal.array.slice(gr.start * 3, (gr.start + gr.count) * 3);
    if (!P.length) continue;
    const mt = matOf(list[gr.materialIndex] || list[0]);
    if (!parts.has(mt)) parts.set(mt, { P: [], N: [] });
    parts.get(mt).P.push(P); parts.get(mt).N.push(N);
  }
});
const cat = (l) => { const out = new Float32Array(l.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of l) { out.set(a, o); o += a.length; } return out; };
for (const [mt, { P, N }] of parts) mesh.addPrimitive(doc.createPrimitive().setMaterial(mt)
  .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(cat(P)).setBuffer(b))
  .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(cat(N)).setBuffer(b)));
doc.createScene().addChild(doc.createNode('model').setMesh(mesh));
await new NodeIO().write(outp, doc);
console.log('wrote', outp, [...mats.values()].map((m) => m.getName() + ':' + m.getBaseColorFactor().slice(0, 3).map((v) => v.toFixed(2)).join(',')).join(' '));
