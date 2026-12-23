// Shrinks a realistic (photo-textured) source GLB for models/: keeps one idle/walk clip, simplifies the meshes to
// about <tris> triangles (meshopt simplifier, keeping the silhouette), resizes textures to <px> at most and stores
// them as WebP, then welds, quantizes and meshopt-compresses.
// Usage: node tools/shrink-real.mjs in.glb out.glb <tris> <px>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, meshopt, resample, simplify, textureCompress, flatten, join } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
const [inp, outp, T = '8000', PX = '512', LOOSE] = process.argv.slice(2), target = +T, px = +PX;
await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp), root = doc.getRoot();
const clips = root.listAnimations(), keep = clips.find((a) => /idle/i.test(a.getName())) || clips.find((a) => /walk/i.test(a.getName())) || clips[0];
for (const a of clips) if (a !== keep) a.dispose();
const count = () => { let t = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3; return t; };
await doc.transform(prune(), dedup(), weld());
const before = count();
if (before > target) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: target / before, error: LOOSE ? 0.01 : 0.004, lockBorder: !LOOSE }));
await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [px, px], quality: 85 }));
await doc.transform(resample(), prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(outp, doc);
console.log(JSON.stringify({ out: outp.split('/').pop(), before, triangles: count(), anims: root.listAnimations().map((a) => a.getName()), textures: root.listTextures().map((t) => t.getMimeType() + ' ' + t.getSize()) }));
