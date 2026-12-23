// Loads the Blender parts, trees, cars and people, and draws thousands of copies with near / far detail levels.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { kitMaterial, glassMaterial, leafMaterial } from './materials.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
  CELL = 24;
// Read the pictures inside model files as plain images: stricter pages refuse to fetch() them.
loader.register((parser) => {
  parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
  return { name: 'plain-images' };
});
// rooms behind the glass: half width, floor level relative to the part's origin, depth, 1 = shop
const ROOMS = {
  shop_window: [4.2, 0.05, 7, 1],
  shop_door: [4.2, 0.05, 7, 1],
  shop_modern: [4.6, 0.05, 8, 1],
  shop_moddoor: [4.6, 0.05, 8, 1],
  shop_arch: [4.2, 0.05, 6, 1],
  shop_archdoor: [4.2, 0.05, 6, 1],
  shop_pier: [4.4, 0.05, 7, 1],
  shop_pierdoor: [4.4, 0.05, 7, 1],
  shop_pane: [4, 0.05, 6, 1],
  shop_panedoor: [4, 0.05, 6, 1],
  shop_grid: [4.8, 0.05, 9, 1],
  shop_griddoor: [4.8, 0.05, 9, 1],
  shop_iron: [4.2, 0.05, 7, 1],
  shop_irondoor: [4.2, 0.05, 7, 1],
  win_juliet: [2.1, 0.02, 4, 0],
  turret: [2.2, 0.1, 3, 0],
  monitor: [6, -4, 8, 0],
  win_french: [2.1, 0.02, 4, 0],
  win_balcony: [2.4, 0.02, 4.5, 0],
  win_tall: [2.1, -0.35, 4, 0],
  bay: [2.2, 0.1, 4, 0],
  door_plain: [1.2, 0, 5, 0],
  door_grand: [1.2, 0, 5, 0],
  win_loft: [2.8, -0.75, 6, 0],
  win_modern: [2.4, -0.7, 4.5, 0],
  win_chicago: [2.4, -0.8, 4.2, 0],
};
/** Compressed files store small integers; expand them so matrices can be applied safely. */
function floats(g) {
  const G = new THREE.BufferGeometry();
  for (const [n, a] of Object.entries(g.attributes)) {
    const o = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) o[i * a.itemSize + c] = a.getComponent(i, c);
    G.setAttribute(n, new THREE.BufferAttribute(o, a.itemSize));
  }
  if (g.index) G.setIndex(g.index.clone());
  return G;
}
const noI = (g) => (g.index ? g.toNonIndexed() : g);

/** Splits a mesh into its loose parts and keeps the biggest as plain boxes: a cheap far version. */
function boxed(g, keep, pane, bay) {
  const p = g.attributes.position,
    n = p.count / 3,
    id = new Int32Array(n).map((_, i) => i),
    find = (i) => {
      while (id[i] !== i) i = id[i] = id[id[i]];
      return i;
    },
    at = new Map();
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const v = t * 3 + k,
        key = Math.round(p.getX(v) * 2000) + ',' + Math.round(p.getY(v) * 2000) + ',' + Math.round(p.getZ(v) * 2000);
      if (at.has(key)) id[find(t)] = find(at.get(key));
      else at.set(key, t);
    }
  const parts = new Map();
  for (let t = 0; t < n; t++) {
    const r = find(t);
    let e = parts.get(r);
    if (!e) parts.set(r, (e = { b: new THREE.Box3(), v: t * 3 }));
    for (let k = 0; k < 3; k++) e.b.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, t * 3 + k));
  }
  const s = new THREE.Vector3(),
    list = [...parts.values()]
      .map((e) => ({ ...e, a: (e.b.getSize(s), s.x * s.y + s.x * s.z * 0.3) }))
      .sort((a, b) => b.a - a.a)
      .slice(0, keep),
    out = [];
  for (const e of list) {
    if (pane) {
      // a window frame's box would cover its own glass: set it back behind the pane
      const w = Math.min(e.b.max.x, pane.max.x) - Math.max(e.b.min.x, pane.min.x),
        h = Math.min(e.b.max.y, pane.max.y) - Math.max(e.b.min.y, pane.min.y);
      if (w > 0 && h > 0 && w * h > 0.35 * (pane.max.x - pane.min.x) * (pane.max.y - pane.min.y)) {
        e.b.max.z = Math.min(e.b.max.z, (bay ? pane.max.z : pane.min.z) - 0.015);
        e.b.min.z = Math.min(e.b.min.z, e.b.max.z);
      }
    }
    const { min: a, max: b } = e.b,
      q = (P, N) => {
        const G = new THREE.BufferGeometry(),
          O = [0, 1, 2, 0, 2, 3].flatMap((i) => P[i]);
        G.setAttribute('position', new THREE.Float32BufferAttribute(O, 3));
        G.setAttribute('normal', new THREE.Float32BufferAttribute(Array(6).fill(N).flat(), 3));
        for (const nme of ['kcol', 'kpbr']) {
          const src = g.attributes[nme],
            z = src.itemSize;
          G.setAttribute(
            nme,
            new THREE.Float32BufferAttribute(
              Array(6)
                .fill([...Array(z)].map((_, c) => src.getComponent(e.v, c)))
                .flat(),
              z,
            ),
          );
        }
        out.push(G);
      };
    q(
      [
        [a.x, a.y, b.z],
        [b.x, a.y, b.z],
        [b.x, b.y, b.z],
        [a.x, b.y, b.z],
      ],
      [0, 0, 1],
    );
    q(
      [
        [a.x, b.y, b.z],
        [b.x, b.y, b.z],
        [b.x, b.y, a.z],
        [a.x, b.y, a.z],
      ],
      [0, 1, 0],
    );
  }
  return out.length ? mergeGeometries(out) : null;
}

/** A lighter copy of a model for the distance. */
function simpler(g, ratio) {
  const i = g.index ? g.index.array : null;
  let G = g;
  if (!i) {
    G = mergeVertices(g, 1e-4);
  }
  const src = Uint32Array.from(G.index.array),
    pos = G.attributes.position.array,
    n = Math.max(60, Math.floor((src.length * ratio) / 3) * 3);
  if (src.length < 300) return g;
  const [out] = MeshoptSimplifier.simplify(src, Float32Array.from(pos), 3, n, 0.06, ['Permissive']);
  const R = new THREE.BufferGeometry();
  for (const k in G.attributes) R.setAttribute(k, G.attributes[k]);
  R.setIndex(new THREE.BufferAttribute(out, 1));
  return R;
}
/** Far trees: a third of the leaf cards, each drawn bigger, look the same from a distance. */
function thin(g, keep = 3, grow = 1.62) {
  if (!g.index) return g;
  const ix = g.index.array,
    n = g.attributes.position.count,
    id = new Int32Array(n).map((_, i) => i),
    find = (i) => {
      while (id[i] !== i) i = id[i] = id[id[i]];
      return i;
    };
  for (let t = 0; t < ix.length; t += 3) {
    id[find(ix[t + 1])] = find(ix[t]);
    id[find(ix[t + 2])] = find(ix[t]);
  }
  const p = g.attributes.position.array.slice(),
    sum = new Map(),
    order = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let e = sum.get(r);
    if (!e) {
      sum.set(r, (e = [0, 0, 0, 0]));
      order.set(r, order.size);
    }
    e[0] += p[i * 3];
    e[1] += p[i * 3 + 1];
    e[2] += p[i * 3 + 2];
    e[3]++;
  }
  if (order.size < 60) return g;
  const out = [];
  for (let i = 0; i < n; i++) {
    const e = sum.get(find(i));
    for (let c = 0; c < 3; c++) p[i * 3 + c] = e[c] / e[3] + (p[i * 3 + c] - e[c] / e[3]) * grow;
  }
  for (let t = 0; t < ix.length; t += 3) if (order.get(find(ix[t])) % keep === 0) out.push(ix[t], ix[t + 1], ix[t + 2]);
  const G = new THREE.BufferGeometry();
  for (const k in g.attributes) G.setAttribute(k, g.attributes[k]);
  G.setAttribute('position', new THREE.BufferAttribute(p, 3));
  G.setIndex(out);
  return G;
}
export class Kit {
  constructor() {
    this.ghosts = new Map();
    this.types = new Map();
    this.solid = kitMaterial();
    this.glass = glassMaterial();
    this.pools = [];
    this.group = new THREE.Group();
  }
  async load(base, progress = () => {}) {
    await MeshoptSimplifier.ready;
    const [kit, trees] = await Promise.all([loader.loadAsync(base + 'kit/kit.glb'), loader.loadAsync(base + 'trees/trees.glb')]);
    progress(0.4);
    kit.scene.updateMatrixWorld(true);
    for (const ob of kit.scene.children) {
      const solid = [],
        glass = [];
      ob.traverse((m) => {
        if (!m.isMesh) return;
        const g = noI(m.geometry.clone().applyMatrix4(m.matrixWorld)),
          n = g.attributes.position.count,
          mt = m.material,
          nm = mt.name;
        for (const a of Object.keys(g.attributes)) if (!['position', 'normal'].includes(a)) g.deleteAttribute(a);
        if (nm === 'glass') {
          glass.push(g);
          return;
        }
        const c = mt.color,
          sel = nm === 'paint' || nm === 'fabric' ? 1 : nm === 'stone' ? 2 : 0,
          glow = /lamp|siglow/.test(nm) ? 1 : 0;
        g.setAttribute(
          'kcol',
          new THREE.Float32BufferAttribute(
            new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]),
            3,
          ),
        );
        g.setAttribute(
          'kpbr',
          new THREE.Float32BufferAttribute(
            new Float32Array(n * 4).map((_, i) => [mt.roughness, mt.metalness, sel, glow][i % 4]),
            4,
          ),
        );
        solid.push(g);
      });
      const S = solid.length ? mergeGeometries(solid) : null,
        G = glass.length ? mergeGeometries(glass) : null,
        wall = /^(win|shop|door|bay|dormer|awning|cor|roof_tile|gallery|balcony|balustrade|attic)/.test(ob.name),
        whole = /^(turret|monitor|gable_truss)/.test(ob.name);
      if (G) {
        const r = ROOMS[ob.name] || [2.1, -0.85, 4, 0],
          n = G.attributes.position.count;
        G.setAttribute(
          'aRoom',
          new THREE.Float32BufferAttribute(
            new Float32Array(n * 4).map((_, i) => r[i % 4]),
            4,
          ),
        );
      }
      G && G.computeBoundingBox();
      const near = [],
        far = [];
      if (S) {
        near.push([S, this.solid]);
        if (wall) {
          const b = boxed(S, /^cor/.test(ob.name) ? 3 : /shop/.test(ob.name) ? 9 : 7, G?.boundingBox, ob.name === 'bay');
          b && far.push([b, this.solid]);
        }
      }
      if (G) {
        near.push([G, this.glass]);
        far.push([G, this.glass]);
      }
      const hw = G ? G.boundingBox.max.x : 1;
      this.types.set(ob.name, {
        name: ob.name,
        lods: wall
          ? [
              [near, 85],
              [far, 900],
            ]
          : [
              [
                near,
                whole ? 900 : /ac|bulkhead|water|chimney|solar|roof_garden|signal|shelter|stoop|porch|fire|fountain|playground|lamp/.test(ob.name) ? 330 : 150,
              ],
            ],
        hw,
        cast: !/^(tree_grate|goose|blade|attic|win_(?!balcony)|shop_|cor_cap|cor_modern|door_plain)/.test(ob.name),
      });
    }
    const tl = new THREE.TextureLoader(),
      tex = (u, srgb) => {
        const t = tl.load(base + 'trees/' + u);
        t.flipY = false;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 4;
        return t;
      },
      mats = {};
    const matOf = (n) =>
      (mats[n] ||= n.startsWith('leaf')
        ? leafMaterial(tex(n + '.webp', true))
        : new THREE.MeshStandardMaterial({ map: tex(n + '.webp', true), normalMap: tex(n + '_n.webp'), roughness: 0.95 }));
    const byTree = {};
    trees.scene.updateMatrixWorld(true);
    for (const ob of trees.scene.children) {
      const [, n, l] = /^(.*)_l(\d)$/.exec(ob.name),
        parts = [];
      ob.traverse((m) => {
        if (m.isMesh) parts.push([floats(m.geometry).applyMatrix4(m.matrixWorld), matOf(m.material.name)]);
      });
      (byTree[n] ||= [])[+l] = parts;
    }
    for (const [n, l] of Object.entries(byTree))
      this.types.set(n, {
        name: n,
        tree: true,
        cast: true,
        lods: [
          [l[0], n.startsWith('bush') ? 16 : 30],
          [l[1], n.startsWith('bush') ? 70 : 115],
          [l[2], n.startsWith('bush') ? 200 : 175],
          [
            l[2].filter(([, m]) => m.alphaTest || !n.startsWith('bush')).map(([g, m]) => [m.alphaTest ? thin(g) : simpler(g, 0.3), m]),
            n.startsWith('bush') ? 320 : 900,
          ],
        ],
      });
    progress(0.6);
    const man = await (await fetch(base + 'models/manifest.json')).json();
    let k = 0;
    this.cars = [];
    this.people = [];
    await Promise.all(
      man.models.map(async (d) => {
        try {
          this.addModel(d, await loader.loadAsync(base + 'models/' + d.file));
        } catch (e) {
          console.warn('model', d.file, e);
        }
        progress(0.6 + 0.4 * (++k / man.models.length));
      }),
    );
    this.cars.sort();
    this.people.sort();
  }
  addModel(d, gltf) {
    // normalise: cars point along +x, people face +z, feet and wheels on the ground, real size
    gltf.scene.updateMatrixWorld(true);
    const up = { '+y': [0, 1, 0], '+z': [0, 0, 1], '-y': [0, -1, 0], '-z': [0, 0, -1], '+x': [1, 0, 0], '-x': [-1, 0, 0] },
      Y = new THREE.Vector3(...up[d.up || '+y']),
      F = new THREE.Vector3(...up[d.forward || '+z']),
      Rr = new THREE.Vector3().crossVectors(Y, F),
      B = new THREE.Matrix4().makeBasis(Rr, Y, F).invert();
    if (d.kind !== 'person') B.premultiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    const clip = gltf.animations.find((a) => /idle/i.test(a.name)) || gltf.animations[0];
    if (clip) {
      const mx = new THREE.AnimationMixer(gltf.scene);
      mx.clipAction(clip).play();
      mx.setTime(clip.duration * 0.3);
      gltf.scene.updateMatrixWorld(true);
    }
    const parts = [];
    gltf.scene.traverse((m) => {
      if (!m.isMesh) return;
      let g = m.geometry;
      if (m.isSkinnedMesh) {
        g = floats(g);
        const p = g.attributes.position,
          v = new THREE.Vector3(),
          o = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
          m.getVertexPosition(i, v);
          v.applyMatrix4(m.matrixWorld).toArray(o, i * 3);
        }
        g.setAttribute('position', new THREE.BufferAttribute(o, 3));
        g.deleteAttribute('skinIndex');
        g.deleteAttribute('skinWeight');
        g.applyMatrix4(B);
        g.computeVertexNormals();
      } else g = floats(g).applyMatrix4(new THREE.Matrix4().multiplyMatrices(B, m.matrixWorld));
      parts.push([g, m.material]);
    });
    const bb = new THREE.Box3();
    for (const [g] of parts) {
      g.computeBoundingBox();
      bb.union(g.boundingBox);
    }
    const s = bb.getSize(new THREE.Vector3()),
      k = d.kind === 'person' ? (d.height || 1.74) / s.y : (d.length || 4.5) / s.x,
      c = bb.getCenter(new THREE.Vector3()),
      M = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -bb.min.y, -c.z));
    const seen = new Map();
    let big = 0,
      paint = null;
    for (const [g, m] of parts) {
      g.applyMatrix4(M);
      const n = (g.index || g.attributes.position).count;
      if (
        d.kind === 'car' &&
        !m.map &&
        !/wheel|tire|tyre|glass|window|light|grey|gray|trim|black|chrome|rubber|plastic|interior|plate|mirror/i.test(m.name) &&
        n > big
      ) {
        big = n;
        paint = m;
      }
    }
    if (typeof d.paint === 'string') {
      const pm = parts.find(([, m]) => m.name === d.paint);
      if (pm) paint = pm[1];
    }
    if (d.paint === false) paint = null;
    const out = parts.map(([g, m]) => {
      let q = seen.get(m);
      if (!q) {
        q = m.clone();
        q.envMapIntensity = 1;
        if (m === paint) {
          q.userData.paint = true;
          q.color.set(0xffffff);
          q.roughness = 0.32;
          q.metalness = 0.25;
        }
        if (d.kind === 'person')
          q.onBeforeCompile = (sh) => {
            sh.fragmentShader = sh.fragmentShader.replace(
              '#include <clipping_planes_fragment>',
              '#include <clipping_planes_fragment>\n float nr=length(vViewPosition); if(nr<2.1) discard;',
            );
          };
        if (q.transparent) {
          q.transparent = false;
          q.opacity = 1;
          q.color.multiplyScalar(0.18);
          q.roughness = 0.05;
        }
        seen.set(m, q);
      }
      return [g, q];
    });
    // merge by material so a car is a few draws, not forty
    const by = new Map();
    for (const [g, m] of out) {
      const key = m.uuid;
      if (!by.has(key)) by.set(key, { m, l: [] });
      by.get(key).l.push(noI(g));
    }
    const merged = [...by.values()].map(({ m, l }) => {
      const names = l.map((g) => Object.keys(g.attributes)).reduce((a, b) => a.filter((x) => b.includes(x)));
      for (const g of l) for (const a of Object.keys(g.attributes)) if (!names.includes(a)) g.deleteAttribute(a);
      return [l.length > 1 ? mergeGeometries(l) : l[0], m];
    });
    const name = d.file.replace('.glb', '');
    this.types.set(name, {
      name,
      lods:
        d.kind === 'person'
          ? [
              [merged, 14],
              [merged.map(([g, m]) => [simpler(g, 0.13), m]), 120],
            ]
          : [
              [merged, 32],
              [merged.map(([g, m]) => [simpler(g, 0.13), m]), 500],
            ],
      cast: true,
      model: d.kind,
    });
    (d.kind === 'person' ? this.people : d.kind === 'car' && d.type !== 'taxi' ? this.cars : []).push(name);
  }
  /** Another set of placements that shares the loaded parts and materials. */
  fork() {
    const k = Object.create(Kit.prototype);
    Object.assign(k, {
      types: this.types,
      solid: this.solid,
      glass: this.glass,
      cars: this.cars,
      people: this.people,
      ghosts: this.ghosts,
      pools: [],
      group: new THREE.Group(),
    });
    return k;
  }
  /** Casts a shadow but draws nothing: lets detailed trees use a lighter copy for their shadow. */
  ghost(m) {
    const g = this.ghosts;
    if (!g.has(m)) {
      const q = new THREE.MeshBasicMaterial({ map: m.map, alphaTest: m.alphaTest, side: THREE.DoubleSide, colorWrite: false, depthWrite: false });
      g.set(m, q);
    }
    return g.get(m);
  }
  begin() {
    this.add_ = new Map();
  }
  /** Place one copy. x,y in plan meters, h = height, a = rotation around the vertical axis. */
  put(type, x, y, h, a = 0, o = {}) {
    let l = this.add_.get(type);
    if (!l) this.add_.set(type, (l = []));
    const sx = o.sx ?? o.s ?? 1,
      sy = o.sy ?? o.s ?? 1,
      sz = o.sz ?? o.s ?? 1;
    l.push([x, h, -y, a, sx, sy, sz, o.paint || [1, 1, 1], o.stone || [1, 1, 1], o.seed ?? Math.random(), o.tint || [1, 1, 1]]);
  }
  end() {
    this.clear();
    const M = new THREE.Matrix4(),
      Q = new THREE.Quaternion(),
      Up = new THREE.Vector3(0, 1, 0),
      P = new THREE.Vector3(),
      Sc = new THREE.Vector3();
    for (const [type, list] of this.add_) {
      const T = this.types.get(type);
      if (!T) {
        console.warn('missing part', type);
        continue;
      }
      const cells = new Map();
      for (const it of list) {
        const k = Math.floor(it[0] / CELL) + ',' + Math.floor(it[2] / CELL);
        (cells.get(k) || cells.set(k, []).get(k)).push(it);
      }
      const n = list.length,
        mat = new Float32Array(n * 16),
        paint = new Float32Array(n * 3),
        stone = new Float32Array(n * 3),
        seed = new Float32Array(n * 2),
        tint = new Float32Array(n * 3),
        idx = [];
      let i = 0;
      for (const l of cells.values()) {
        const s = i;
        let cx = 0,
          cz = 0,
          cy = 0;
        for (const it of l) {
          M.compose(P.set(it[0], it[1], it[2]), Q.setFromAxisAngle(Up, it[3]), Sc.set(it[4], it[5], it[6])).toArray(mat, i * 16);
          paint.set(it[7], i * 3);
          stone.set(it[8], i * 3);
          seed[i * 2] = it[9];
          seed[i * 2 + 1] = T.hw * it[4];
          tint.set(it[10], i * 3);
          cx += it[0];
          cy += it[1];
          cz += it[2];
          i++;
        }
        idx.push({ s, n: l.length, x: cx / l.length, y: cy / l.length, z: cz / l.length });
      }
      const data = { mat, paint, stone, seed, tint },
        list2 = T.tree ? [...T.lods, [T.lods[1][0], 0, 0], [T.lods[2][0], 0, 1]] : T.lods,
        lods = list2.map(([parts, max, shadowFor], li) => {
          const at = (d, z) => {
              const a = new THREE.InstancedBufferAttribute(new Float32Array(d.length), z);
              a.setUsage(THREE.DynamicDrawUsage);
              return a;
            },
            A = { mat: at(mat, 16), paint: at(paint, 3), stone: at(stone, 3), seed: at(seed, 2), tint: at(tint, 3) },
            used = new Set(['mat']);
          const meshes = parts.map(([g, m]) => {
            const G = new THREE.BufferGeometry();
            for (const k in g.attributes) G.setAttribute(k, g.attributes[k]);
            if (g.index) G.setIndex(g.index);
            const im = new THREE.InstancedMesh(G, m, 0);
            im.instanceMatrix = A.mat;
            if (m === this.solid) {
              G.setAttribute('iPaint', A.paint);
              G.setAttribute('iStone', A.stone);
              used.add('paint').add('stone');
            }
            if (m === this.glass) {
              G.setAttribute('iSeed', A.seed);
              used.add('seed');
            }
            if (T.tree && m.alphaTest && shadowFor === undefined) {
              G.setAttribute('iTint', A.tint);
              used.add('tint');
            }
            if (m.userData.paint) {
              im.instanceColor = A.paint;
              used.add('paint');
            }
            im.frustumCulled = false;
            im.castShadow = T.cast && m !== this.glass && !(T.tree && li < 2) && !(T.model === 'person' && li);
            if (shadowFor !== undefined) im.material = this.ghost(m);
            im.receiveShadow = true;
            im.matrixAutoUpdate = false;
            this.group.add(im);
            return im;
          });
          return { meshes, max, A, used: [...used], key: '', shadowFor };
        });
      this.pools.push({ type, cells: idx, data, lods, tree: T.tree });
    }
    this.add_ = null;
    this.last = null;
  }
  clear() {
    for (const p of this.pools)
      for (const l of p.lods)
        for (const m of l.meshes) {
          m.dispose();
          m.geometry.dispose();
        }
    this.group.clear();
    this.pools = [];
  }
  /** Choose which copies draw at which detail for this camera. Cheap: whole cells are copied, only when needed. */
  update(cam, detail = 1, force) {
    const p = cam.position,
      f = cam.getWorldDirection(new THREE.Vector3());
    if (!force && this.last && this.last.p.distanceTo(p) < 3 && this.last.f.dot(f) > 0.97) return false;
    this.last = { p: p.clone(), f };
    const cosHalf = Math.cos(Math.min(1.45, Math.atan(Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, cam.aspect)) + 0.22));
    for (const pool of this.pools) {
      const pick = pool.lods.map(() => []),
        N = pool.lods.length - (pool.tree ? 2 : 0);
      for (const c of pool.cells) {
        const dx = c.x - p.x,
          dy = c.y - p.y,
          dz = c.z - p.z,
          d = Math.hypot(dx, dy, dz);
        const near = d < 60;
        if (!near && (dx * f.x + dy * f.y + dz * f.z) / d < cosHalf - 30 / d) {
          if (d > 130) continue;
        }
        for (let i = 0; i < N; i++)
          if (d < pool.lods[i].max * (i === N - 1 && i ? 1 : detail)) {
            pick[i].push(c);
            if (pool.tree && i < 2) pick[N + i].push(c);
            break;
          }
      }
      pool.lods.forEach((l, i) => {
        const key = pick[i].map((c) => c.s).join();
        if (key === l.key) return;
        l.key = key;
        let n = 0;
        for (const c of pick[i]) {
          for (const k of l.used) {
            const z = l.A[k].itemSize;
            l.A[k].array.set(pool.data[k].subarray(c.s * z, (c.s + c.n) * z), n * z);
          }
          n += c.n;
        }
        for (const k of l.used) {
          const a = l.A[k];
          a.clearUpdateRanges();
          a.addUpdateRange(0, n * a.itemSize);
          a.needsUpdate = true;
        }
        for (const m of l.meshes) {
          m.count = n;
          m.visible = n > 0;
        }
      });
    }
    return true;
  }
}
