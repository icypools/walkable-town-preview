// Makes an unlit, normal-less scan (e.g. Renderpeople "Posed" Mei) shade like the others: adds smooth vertex
// normals and drops KHR_materials_unlit. Usage: node tools/lit.mjs in.glb out.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { normals, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [inp, outp] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_materials_unlit') e.dispose();
for (const m of doc.getRoot().listMaterials()) m.setRoughnessFactor(0.7).setMetallicFactor(0);
await doc.transform(normals({ overwrite: false }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(outp, doc);
console.log('ok', outp);
