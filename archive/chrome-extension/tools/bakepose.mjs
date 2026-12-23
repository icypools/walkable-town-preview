// Bakes a rigged character into a static GLB posed on its idle clip (the same moment src3d/gltf.js would pick:
// min(duration * 0.25, 0.3) s), one primitive per material. Rig, weights and clips go, which is most of the file.
// Usage: node tools/bakepose.mjs in.glb out.glb
import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Document, NodeIO } from '@gltf-transform/core';
const [inp, outp] = process.argv.slice(2);
const buf = fs.readFileSync(inp);
const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
const root = gltf.scene, clips = gltf.animations || [];
const clip = clips.find((c) => /idle$/i.test(c.name)) || clips.find((c) => /idle|stand/i.test(c.name)) || clips.find((c) => /walk/i.test(c.name));
if (clip) { const mx = new THREE.AnimationMixer(root); mx.clipAction(clip).play(); mx.update(Math.min(clip.duration * 0.25, 0.3)); }
root.updateMatrixWorld(true);
const doc = new Document(), b = doc.createBuffer(), byMat = new Map(), v = new THREE.Vector3();
root.traverse((o) => {
  if (!o.isMesh) return;
  const src = o.geometry, n = src.attributes.position.count, P = new Float32Array(n * 3);
  if (o.isSkinnedMesh) o.skeleton.update();
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(src.attributes.position, i); if (o.isSkinnedMesh) o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld); P.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); if (src.index) g.setIndex(src.index.clone());
  if (src.attributes.color) g.setAttribute('color', src.attributes.color.clone());
  if (g.index) g.computeVertexNormals(); const ng = g.index ? g.toNonIndexed() : g; if (!g.index) ng.computeVertexNormals(); // smooth, as the loader shades posed rigs
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  const groups = src.groups.length ? src.groups : [{ start: 0, count: src.index ? src.index.count : n, materialIndex: 0 }];
  for (const gr of groups) {
    const m = mats[gr.materialIndex] || mats[0], k = m.uuid;
    if (!byMat.has(k)) byMat.set(k, { m, P: [], N: [], C: [] });
    const e = byMat.get(k);
    e.P.push(ng.attributes.position.array.slice(gr.start * 3, (gr.start + gr.count) * 3)); e.N.push(ng.attributes.normal.array.slice(gr.start * 3, (gr.start + gr.count) * 3));
    if (ng.attributes.color) { const s = ng.attributes.color.itemSize, c = ng.attributes.color; const a = new Float32Array(gr.count * 4); for (let i = 0; i < gr.count; i++) { a[i * 4] = c.getX(gr.start + i); a[i * 4 + 1] = c.getY(gr.start + i); a[i * 4 + 2] = c.getZ(gr.start + i); a[i * 4 + 3] = s > 3 ? c.getW(gr.start + i) : 1; } e.C.push(a); }
  }
});
const cat = (list) => { const n = list.reduce((s, a) => s + a.length, 0), out = new Float32Array(n); let o = 0; for (const a of list) { out.set(a, o); o += a.length; } return out; };
const mesh = doc.createMesh('posed');
for (const { m, P, N, C } of byMat.values()) {
  const c = m.color || new THREE.Color(1, 1, 1);
  const mat = doc.createMaterial(m.name || 'mat').setBaseColorFactor([c.r, c.g, c.b, m.opacity ?? 1]).setRoughnessFactor(m.roughness ?? 0.8).setMetallicFactor(m.metalness ?? 0);
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(cat(P)).setBuffer(b))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(cat(N)).setBuffer(b));
  if (C.length === P.length && C.length) prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(cat(C)).setBuffer(b));
  mesh.addPrimitive(prim);
}
doc.createScene().addChild(doc.createNode('posed').setMesh(mesh));
await new NodeIO().write(outp, doc);
console.log('baked', outp, 'on', clip ? clip.name : '(no clip)', byMat.size, 'materials');
