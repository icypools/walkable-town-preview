// Writes small stand-in GLBs to test/out/models/ (the real CC0 ones live only on the Mac), in awkward frames on
// purpose: a Z-up car facing -Y with two materials (meshopt-compressed and quantized), a Y-up bus facing +Z, and a
// rigged person in T-pose whose "Idle" clip lowers the arms. test/models.js checks that each lands upright,
// facing the right way, at real size, and that the person is posed.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { quantize, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', 'models');
fs.mkdirSync(dir, { recursive: true });

function box(doc, buf, [x0, y0, z0], [x1, y1, z1], mat, extra) {
  const P = [], N = [], I = [];
  const faces = [[[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]], [[-1, 0, 0], [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]]],
    [[0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]], [[0, -1, 0], [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]], [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]]];
  for (const [n, q] of faces) { const b = P.length / 3; for (const v of q) { P.push(...v); N.push(...n); } I.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buf))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(I)).setBuffer(buf));
  if (extra) extra(prim, P.length / 3);
  return prim;
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptEncoder.ready;

{ // car: Z up, facing -Y, 2 long (Y), 0.8 wide (X), 0.6 tall, cabin toward the back (+Y), glass in its own material
  const doc = new Document(), buf = doc.createBuffer();
  const body = doc.createMaterial('body').setBaseColorFactor([0.7, 0.1, 0.1, 1]), glass = doc.createMaterial('glass').setBaseColorFactor([0.05, 0.08, 0.1, 1]).setRoughnessFactor(0.1);
  const mesh = doc.createMesh('car').addPrimitive(box(doc, buf, [-0.4, -1, 0.1], [0.4, 1, 0.35], body)).addPrimitive(box(doc, buf, [-0.35, 0, 0.35], [0.35, 0.7, 0.6], glass));
  doc.createScene().addChild(doc.createNode('car').setMesh(mesh).setTranslation([5, 5, 5])); // off-centre on purpose
  await doc.transform(quantize(), meshopt({ encoder: MeshoptEncoder }));
  await io.write(path.join(dir, 'car_test.glb'), doc);
}
{ // bus: Y up, facing +Z, 10 long, doors (a yellow box) on its right side, i.e. -X when facing +Z
  const doc = new Document(), buf = doc.createBuffer();
  const body = doc.createMaterial('body').setBaseColorFactor([0.2, 0.4, 0.8, 1]), door = doc.createMaterial('door').setBaseColorFactor([1, 0.85, 0, 1]);
  const mesh = doc.createMesh('bus').addPrimitive(box(doc, buf, [-1.25, 0.3, -5], [1.25, 3, 5], body)).addPrimitive(box(doc, buf, [-1.3, 0.3, 3], [-1.25, 2.4, 4], door));
  doc.createScene().addChild(doc.createNode('bus').setMesh(mesh));
  await io.write(path.join(dir, 'bus_test.glb'), doc);
}
{ // person: Y up, facing +Z, 1.0 tall in T-pose (arms out along X), rigged: root + two shoulder joints; "Idle" lowers the arms
  const doc = new Document(), buf = doc.createBuffer(), mat = doc.createMaterial('skin').setBaseColorFactor([0.8, 0.6, 0.5, 1]);
  const root = doc.createNode('root'), ls = doc.createNode('l_shoulder').setTranslation([0.1, 0.8, 0]), rs = doc.createNode('r_shoulder').setTranslation([-0.1, 0.8, 0]);
  root.addChild(ls).addChild(rs);
  const parts = [[[-0.1, 0, -0.05], [0.1, 0.9, 0.05], 0], [[0.1, 0.75, -0.03], [0.5, 0.85, 0.03], 1], [[-0.5, 0.75, -0.03], [-0.1, 0.85, 0.03], 2]];
  const mesh = doc.createMesh('person');
  { // a finely tessellated head (a UV sphere), so the far-away version has something to simplify
    const P = [], N = [], I = [], R = 0.09, cy = 0.95, S = 48;
    for (let i = 0; i <= S; i++) for (let j = 0; j <= S; j++) {
      const th = (i / S) * Math.PI, ph = (j / S) * 2 * Math.PI, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
      P.push(x * R, cy + y * R, z * R); N.push(x, y, z);
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + S + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
    const n = P.length / 3;
    mesh.addPrimitive(doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buf))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buf))
      .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(n * 4)).setBuffer(buf))
      .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0))).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(I)).setBuffer(buf)));
  }
  for (const [a, b, j] of parts) mesh.addPrimitive(box(doc, buf, a, b, mat, (prim, n) => {
    prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint8Array(n * 4).map((_, i) => (i % 4 === 0 ? j : 0))).setBuffer(buf));
    prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0))).setBuffer(buf));
  }));
  const ibm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.1, -0.8, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, -0.8, 0, 1]);
  const skin = doc.createSkin('rig').addJoint(root).addJoint(ls).addJoint(rs).setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buf));
  const body = doc.createNode('body').setMesh(mesh).setSkin(skin);
  doc.createScene().addChild(root).addChild(body);
  const s = Math.SQRT1_2, t = doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buf);
  const anim = doc.createAnimation('Idle');
  for (const [node, sign] of [[ls, -1], [rs, 1]]) { // rotate 90 deg about Z: arms down
    const out = doc.createAccessor().setType('VEC4').setArray(new Float32Array([0, 0, sign * s, s, 0, 0, sign * s, s])).setBuffer(buf);
    const smp = doc.createAnimationSampler().setInput(t).setOutput(out).setInterpolation('LINEAR');
    anim.addSampler(smp).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(smp));
  }
  await io.write(path.join(dir, 'person_test.glb'), doc);
}
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ models: [
  { file: 'car_test.glb', kind: 'car', type: 'sedan', up: '+z', forward: '-y', length: 4.6, license: 'CC0 (test)' },
  { file: 'bus_test.glb', kind: 'bus', up: '+y', forward: '+z', license: 'CC0 (test)' },
  { file: 'person_test.glb', kind: 'person', up: '+y', forward: '+z', license: 'CC0 (test)' },
] }, null, 1));
console.log('wrote', fs.readdirSync(dir).join(', '));
