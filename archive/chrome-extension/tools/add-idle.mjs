// Adds a short "Idle" clip to a rigged person standing in a T or A pose: each upper arm is turned (in world space,
// about its shoulder joint) to hang down along the body, slightly out from the hips. The loader then bakes the
// person standing naturally. Reports where the hands end up.
// Usage: node tools/add-idle.mjs in.glb out.glb [degreesOut=8]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
const [inp, outp, OUT = '8'] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp), nodes = doc.getRoot().listNodes();
const W = (n) => new THREE.Matrix4().fromArray(n.getWorldMatrix());
const pos = (n) => new THREE.Vector3().setFromMatrixPosition(W(n));
const rotW = (n) => { const q = new THREE.Quaternion(); W(n).decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };
const find = (re) => nodes.find((n) => re.test(n.getName()));
const sideOf = (s) => ({ up: find(new RegExp(`^upperarm_${s}(_\\d+)?$`, 'i')), low: find(new RegExp(`^lowerarm_${s}(_\\d+)?$`, 'i')), hand: find(new RegExp(`^hand_${s}(_\\d+)?$`, 'i')) });
const hips = pos(find(/^(hip|pelvis)/i)), head = pos(find(/^head/i));
const anim = doc.createAnimation('Idle'), buf = doc.getRoot().listBuffers()[0];
const plan = [];
for (const s of ['l', 'r']) {
  const { up, low, hand } = sideOf(s); if (!up || !low) { console.log('no arm', s); continue; }
  const a = pos(up), dir = pos(low).sub(a).normalize(), out = Math.sign(dir.x) || (s === 'l' ? 1 : -1);
  const t = (OUT * Math.PI) / 180, target = new THREE.Vector3(out * Math.sin(t), -Math.cos(t), 0).normalize();
  const qw = new THREE.Quaternion().setFromUnitVectors(dir, target);
  const parent = up.getParentNode(), pq = parent ? rotW(parent) : new THREE.Quaternion();
  const newWorld = qw.clone().multiply(rotW(up)), local = pq.clone().invert().multiply(newWorld);
  plan.push([up, local.toArray()]);
  // the hand, after: its offset from the shoulder turned by qw
  const h = pos(hand || low).sub(a).applyQuaternion(qw).add(a);
  console.log(s, 'arm was', dir.toArray().map((v) => v.toFixed(2)).join(','), 'hand ends at height', ((h.y - 0) / (head.y)).toFixed(2), 'of head height; hips at', (hips.y / head.y).toFixed(2));
}
for (const [node, q] of plan) {
  const times = doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buf);
  const vals = doc.createAccessor().setType('VEC4').setArray(new Float32Array([...q, ...q])).setBuffer(buf);
  const smp = doc.createAnimationSampler().setInput(times).setOutput(vals).setInterpolation('LINEAR');
  anim.addSampler(smp).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(smp));
}
await io.write(outp, doc);
