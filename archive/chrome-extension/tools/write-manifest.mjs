// Writes models/manifest.json from the list below (sizes and triangle counts read from the files). Realistic CC-BY
// models from Sketchfab (see CREDITS.md); the CC0 Quaternius set is kept in ../walkable-models-src/quaternius-backup.
import fs from 'fs';
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const SF = (slug) => 'https://sketchfab.com/3d-models/' + slug, BY = 'CC-BY-4.0';
const PACK = ['Generic passenger car pack', 'Comrade1280', SF('generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5')];
const RP = (title, slug) => [title, 'Renderpeople', SF(slug)];
const L = [
  ['car-sedan-1.glb', 'car', { type: 'sedan', forward: '-z', length: 4.36 }, PACK],
  ['car-wagon-1.glb', 'car', { type: 'wagon', forward: '+z', length: 4.38 }, PACK],
  ['car-hatchback-1.glb', 'car', { type: 'hatchback', forward: '+z', length: 3.95 }, PACK],
  ['car-compact-1.glb', 'car', { type: 'compact', forward: '+z', length: 3.27 }, PACK],
  ['car-coupe-1.glb', 'car', { type: 'coupe', forward: '+z', length: 4.24 }, PACK],
  ['car-minivan-1.glb', 'car', { type: 'minivan', forward: '+z', length: 4.61 }, PACK],
  ['car-suv-1.glb', 'car', { type: 'suv', forward: '-z', length: 4.61, weight: 0.4 }, PACK],
  ['car-offroad-1.glb', 'car', { type: 'offroad', forward: '-z', length: 3.94, weight: 0.4 }, PACK],
  ['car-pickup-1.glb', 'car', { type: 'pickup', forward: '+z', length: 5.18 }, PACK],
  ['car-taxi.glb', 'car', { type: 'taxi', forward: '+z', length: 4.9, license: 'CC0' }, ['Taxi', 'Quaternius', 'https://poly.pizza/m/x43lOScTpN']],
  ['bus-city-1.glb', 'bus', { forward: '+x', length: 12 }, ['Generic Town Bus', 'own.guest', SF('generic-town-bus-14fe03d792914d51b6c6250b393c44fd')]],
  ['person-eric.glb', 'person', { forward: '+z', height: 1.84, pose: 'stand' }, RP('Eric Rigged 001 - Rigged 3D Business Man', 'eric-rigged-001-rigged-3d-business-man-a46bc9f67aaa415bb4f3241eef900e7f')],
  ['person-carla.glb', 'person', { forward: '+z', height: 1.72, pose: 'stand' }, RP('Carla Rigged 001 - Rigged 3D Business Women', 'acf520f450d14dd799f98a6fede3edf5')],
  ['person-claudia.glb', 'person', { forward: '+z', height: 1.74, pose: 'stand' }, RP('Claudia Rigged 002 - 3D Rigged Business Women', 'c659bd0accab47c6bbe390cf822a2b92')],
  ['person-dennis.glb', 'person', { forward: '+z', height: 1.84, pose: 'stand' }, RP('Dennis Posed 004 - Male Standing Business Model', 'e211ffd52a96416e89c0cc415a388d61')],
  ['person-mei.glb', 'person', { forward: '+x', height: 1.68, pose: 'walk' }, RP('Mei Posed 001 - Female Walking Business Model', '07f308b81bc045c8917104a72ce2ffe4')],
  ['person-nathan.glb', 'person', { forward: '+z', height: 1.82, pose: 'walk' }, RP('Nathan Animated 003 - Walking 3D Man', '143a2b1ea5eb4385ae90a73657aca3bc')],
  ['person-sophia.glb', 'person', { forward: '+z', height: 1.69, pose: 'stand' }, RP('Sophia Animated 003 - Animated 3D Woman', 'dc448c3be0e74f96a55fb475a13433cf')],
  ['person-fabienne-percy.glb', 'person', { forward: '+z', height: 1.71, pose: 'stand' }, RP('Fabienne & Percy 001 - Mother and Child', '8c9bfd4fb8a444b3a42a4fc31935a2fb')],
];
const models = [];
for (const [file, kind, o, [title, author, url]] of L) {
  const d = await io.read('models/' + file); let tris = 0;
  for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
  models.push(Object.assign({ file, kind }, o.type ? { type: o.type } : {}, { up: '+y', forward: o.forward }, o.length ? { length: o.length } : { height: o.height },
    o.pose ? { pose: o.pose } : {}, o.weight ? { weight: o.weight } : {}, { license: o.license || BY, title, author, source: author, url, triangles: tris, bytes: fs.statSync('models/' + file).size }));
}
fs.writeFileSync('models/manifest.json', JSON.stringify({ models }, null, 1) + '\n');
console.log(models.length, 'models,', models.reduce((s, m) => s + m.bytes, 0), 'bytes,', models.reduce((s, m) => s + m.triangles, 0), 'triangles');
for (const m of models) console.log(' ', m.file.padEnd(26), String(m.bytes).padStart(8), 'B', String(m.triangles).padStart(6), 'tris');
