// Shrinks a source GLB for models/: keeps one idle clip (the loader poses rigged people on it), resampled, prunes, dedups, welds, caps textures at
// 512 px (only if larger: needs no image library otherwise), then meshopt-compresses.
// Usage: node tools/shrink.mjs in.glb out.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, meshopt, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [inp, outp] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp), root = doc.getRoot();
const clips = root.listAnimations(), keep = clips.find((a) => /idle$/i.test(a.getName())) || clips.find((a) => /idle/i.test(a.getName())) || clips.find((a) => /walk/i.test(a.getName()));
for (const a of clips) if (a !== keep) a.dispose();
const big = root.listTextures().filter((t) => { const s = t.getSize(); return s && Math.max(...s) > 512; });
if (big.length) { const sharp = (await import('sharp').catch(() => null))?.default; if (!sharp) { console.error('texture over 512 px needs sharp:', big.map((t) => t.getSize()).join(' ')); process.exit(2); }
  const { textureCompress } = await import('@gltf-transform/functions'); await doc.transform(textureCompress({ encoder: sharp, resize: [512, 512] })); }
await doc.transform(resample(), prune(), dedup(), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(outp, doc);
let tris = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
console.log(JSON.stringify({ out: outp, triangles: tris, anims: root.listAnimations().map((a) => a.getName()), textures: root.listTextures().map((t) => t.getSize()) }));
