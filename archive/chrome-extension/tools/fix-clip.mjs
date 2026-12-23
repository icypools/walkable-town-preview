// Freezes a rigged person's clip at one moment (a fraction of its length, e.g. mid-stride) and renames it, so the
// loader (which samples min(duration * 0.25, 0.3) s into an "Idle"/"Walk" clip) bakes exactly that pose.
// Usage: node tools/fix-clip.mjs in.glb out.glb <fraction> [Name=Walk]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [inp, outp, F = '0.25', NAME = 'Walk'] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp), a = doc.getRoot().listAnimations()[0], buf = doc.getRoot().listBuffers()[0];
let dur = 0; for (const s of a.listSamplers()) dur = Math.max(dur, s.getInput().getMax([])[0]);
const t = dur * +F;
for (const s of a.listSamplers()) {
  const ti = s.getInput().getArray(), out = s.getOutput(), n = out.getElementSize(), v = out.getArray();
  let k = 0; while (k < ti.length - 2 && ti[k + 1] < t) k++;
  const u = ti.length > 1 ? Math.min(1, Math.max(0, (t - ti[k]) / (ti[k + 1] - ti[k] || 1))) : 0, step = s.getInterpolation() === 'STEP';
  const cubic = s.getInterpolation() === 'CUBICSPLINE', at = (i, j) => v[(cubic ? i * 3 + 1 : i) * n + j];
  const val = []; for (let j = 0; j < n; j++) val.push(ti.length > 1 && !step ? at(k, j) * (1 - u) + at(k + 1, j) * u : at(k, j));
  if (n === 4) { const L = Math.hypot(...val); for (let j = 0; j < 4; j++) val[j] /= L; }
  s.setInterpolation('LINEAR').setInput(doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, 1])).setBuffer(buf))
    .setOutput(doc.createAccessor().setType(out.getType()).setArray(new Float32Array([...val, ...val])).setBuffer(buf));
}
a.setName(NAME);
await io.write(outp, doc);
console.log(outp.split('/').pop(), 'clip', dur.toFixed(2), 's, frozen at', t.toFixed(2), 's as', NAME);
