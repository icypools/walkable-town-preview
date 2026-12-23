// Grows the street trees with ez-tree (MIT) and writes three detail levels of each into public/trees/trees.glb.
// Run: node tools/trees.mjs
import { build } from 'esbuild';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';

const LIB = 'node_modules/@dgreenheck/ez-tree/src/lib';
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, set src(v) {} }) };
await build({
  entryPoints: [LIB + '/index.js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: 'node_modules/.cache/eztree.mjs',
  loader: { '.jpg': 'empty', '.png': 'empty' },
  external: ['three'],
  logLevel: 'error',
});
const { Tree } = await import('../node_modules/.cache/eztree.mjs');
const preset = (n) => JSON.parse(fs.readFileSync(`${LIB}/presets/${n}.json`));

// name, preset, seed, height (m), height of the lowest branches as a share of the trunk, extra settings
const TREES = [
  ['oak_a', 'oak_medium', 101, 11, 0.42],
  ['oak_b', 'oak_medium', 2077, 9.5, 0.45],
  ['ash_a', 'ash_medium', 36330, 11.5, 0.4],
  ['ash_b', 'ash_medium', 911, 9, 0.42],
  ['aspen_a', 'aspen_medium', 5, 10, 0.38],
  ['pine_a', 'pine_medium', 40, 13, 0.15],
  ['bush_a', 'bush_1', 3, 1.5, null],
  ['bush_b', 'bush_2', 8, 1.2, null],
];
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const doc = new Document(),
  buf = doc.createBuffer(),
  scene = doc.createScene();
const mats = {};
const mat = (n) => (mats[n] ||= doc.createMaterial(n).setAlphaMode(n.startsWith('leaf') ? 'MASK' : 'OPAQUE'));
const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
const rnd = (
  (s) => () =>
    ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0) >>> 0) / 2 ** 32
)(7);

for (const [name, pre, seed, height, start] of TREES) {
  const t = new Tree(),
    o = preset(pre);
  o.seed = seed;
  if (start != null && o.branch.start) o.branch.start['1'] = Math.max(o.branch.start['1'], start);
  o.leaves.billboard = 'double';
  t.loadFromJson(o);
  const bg = t.branchesMesh.geometry,
    lg = t.leavesMesh.geometry;
  bg.computeBoundingBox();
  lg.computeBoundingBox();
  const top = Math.max(bg.boundingBox.max.y, lg.boundingBox.max.y),
    k = height / top;
  const bp = Float32Array.from(bg.attributes.position.array, (v) => v * k),
    bn = Float32Array.from(bg.attributes.normal.array),
    bu = Float32Array.from(bg.attributes.uv.array),
    bi = Uint32Array.from(bg.index.array);
  const lp = lg.attributes.position.array,
    lu = lg.attributes.uv.array,
    nq = lp.length / 12;
  // Crown centre and size, for soft "round crown" normals and darker inner leaves.
  let c = [0, 0, 0];
  for (let i = 0; i < lp.length; i += 3) for (let a = 0; a < 3; a++) c[a] += lp[i + a] * k;
  c = c.map((v) => v / (lp.length / 3));
  let R = 0;
  for (let i = 0; i < lp.length; i += 3) R += Math.hypot(lp[i] * k - c[0], lp[i + 1] * k - c[1], lp[i + 2] * k - c[2]);
  R = (R / (lp.length / 3)) * 1.45;
  for (let lod = 0; lod < 3; lod++) {
    const mesh = doc.createMesh(`${name}_l${lod}`);
    // branches
    let idx = bi;
    if (lod)
      idx = MeshoptSimplifier.simplifySloppy
        ? MeshoptSimplifier.simplify(bi, bp, 3, Math.floor((bi.length * [1, 0.22, 0.05][lod]) / 3) * 3, [0, 0.02, 0.12][lod], ['Prune'])[0]
        : bi;
    const map = new Map(),
      P = [],
      N = [],
      U = [],
      I = [];
    for (const i of idx) {
      let j = map.get(i);
      if (j === undefined) {
        j = map.size;
        map.set(i, j);
        P.push(bp[i * 3], bp[i * 3 + 1], bp[i * 3 + 2]);
        N.push(bn[i * 3], bn[i * 3 + 1], bn[i * 3 + 2]);
        U.push(bu[i * 2], bu[i * 2 + 1]);
      }
      I.push(j);
    }
    if (I.length)
      mesh.addPrimitive(
        doc
          .createPrimitive()
          .setMaterial(mat('bark_' + o.bark.type))
          .setIndices(acc(Uint32Array.from(I), 'SCALAR'))
          .setAttribute('POSITION', acc(Float32Array.from(P), 'VEC3'))
          .setAttribute('NORMAL', acc(Float32Array.from(N), 'VEC3'))
          .setAttribute('TEXCOORD_0', acc(Float32Array.from(U), 'VEC2')),
      );
    // leaf cards: fewer and larger with distance (cards come in crossed pairs)
    const keep = [1, 0.36, 0.2][lod],
      grow = [1.08, 1.75, 2.7][lod];
    const LP = [],
      LN = [],
      LU = [],
      LC = [],
      LI = [];
    for (let q = 0; q < nq; q++) {
      const pair = q >> 1;
      if (((pair * 2654435761) >>> 0) / 2 ** 32 > keep || (lod === 2 && q & 1)) continue;
      const m = [0, 0, 0];
      for (let v = 0; v < 4; v++) for (let a = 0; a < 3; a++) m[a] += (lp[(q * 4 + v) * 3 + a] * k) / 4;
      const b = LP.length / 3,
        sh = 0.82 + rnd() * 0.36,
        d = Math.min(1, Math.hypot(m[0] - c[0], m[1] - c[1], m[2] - c[2]) / R);
      for (let v = 0; v < 4; v++) {
        const p = [0, 1, 2].map((a) => m[a] + (lp[(q * 4 + v) * 3 + a] * k - m[a]) * grow);
        let n = [p[0] - c[0], (p[1] - c[1]) * 1.1 + R * 0.25, p[2] - c[2]];
        const L = Math.hypot(...n) || 1;
        LP.push(...p);
        LN.push(...n.map((x) => x / L));
        LU.push(lu[(q * 4 + v) * 2], 1 - lu[(q * 4 + v) * 2 + 1]);
        const ao = (0.42 + 0.58 * d * d) * (0.8 + 0.2 * Math.min(1, Math.max(0, ((p[1] - c[1]) / R) * 0.5 + 0.5)));
        LC.push(ao * sh, ao, ao * (1.9 - sh), 1);
      }
      LI.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setMaterial(mat('leaf_' + o.leaves.type))
        .setIndices(acc(Uint32Array.from(LI), 'SCALAR'))
        .setAttribute('POSITION', acc(Float32Array.from(LP), 'VEC3'))
        .setAttribute('NORMAL', acc(Float32Array.from(LN), 'VEC3'))
        .setAttribute('TEXCOORD_0', acc(Float32Array.from(LU), 'VEC2'))
        .setAttribute('COLOR_0', acc(Float32Array.from(LC), 'VEC4')),
    );
    scene.addChild(doc.createNode(mesh.getName()).setMesh(mesh));
    console.log(
      mesh.getName(),
      'bark',
      I.length / 3,
      'leaves',
      LI.length / 3,
      'crown r',
      R.toFixed(1),
      'leaf quad order',
      Array.from(lg.index.array.slice(0, 6)).join(),
    );
  }
}
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await io.write('public/trees/trees.glb', doc);
for (const n of ['ash', 'oak', 'aspen', 'pine'])
  await sharp(`${LIB}/assets/leaves/${n}_color.png`).resize(512).webp({ quality: 88, alphaQuality: 95 }).toFile(`public/trees/leaf_${n}.webp`);
for (const n of ['oak', 'birch', 'pine']) {
  await sharp(`${LIB}/assets/bark/${n}_color_1k.jpg`).resize(512).webp({ quality: 85 }).toFile(`public/trees/bark_${n}.webp`);
  await sharp(`${LIB}/assets/bark/${n}_normal_1k.jpg`).resize(512).webp({ quality: 85 }).toFile(`public/trees/bark_${n}_n.webp`);
}
