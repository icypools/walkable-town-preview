import { NodeIO, getBounds } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer'; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const f of process.argv.slice(2)) {
  try {
    const d = await io.read(f), r = d.getRoot(), b = getBounds(r.listScenes()[0]);
    let t = 0; for (const m of r.listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
    const s = b.max.map((v, i) => v - b.min[i]);
    console.log(f.split('/').pop().padEnd(16), 'size', s.map((v) => v.toFixed(2)).join(' x '), 'min', b.min.map((v) => v.toFixed(2)).join(','), 'tris', t, 'mats', r.listMaterials().length, 'tex', r.listTextures().length, 'skins', r.listSkins().length, 'anims', r.listAnimations().map((a) => a.getName()).join('|').slice(0, 120));
  } catch (e) { console.log(f, 'ERR', e.message); }
}
