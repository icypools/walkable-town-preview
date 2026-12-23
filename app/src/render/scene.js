// The 3D view: sky, sun, shadows, reflections, camera and the two worlds (today and the walkable plan).
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { N8AOPass } from 'n8ao';
import { loadSurface, U, L, hex } from './materials.js';
import { Kit } from './kit.js';
import { Surfaces } from './surface.js';
import { buildGround } from './ground.js';
import { buildBuildings, signCanvas, SIGNS } from './buildings.js';
import { rng, inPoly, Grid, centroid, signedArea, dist, lineDist, minRect, rectPts } from '../data/geo.js';
import { cornerSigns } from './names.js';
import * as K from '../plan/clip.js';
import { walkLine } from '../plan/plan.js';

export const TIMES = {
  morning: { name: 'Morning', el: 24, az: 105, sun: 5, col: '#ffdcb0', amb: 0.44, exp: 0.8, day: 1, night: 0, haze: 1.2 },
  noon: { name: 'Afternoon', el: 47, az: 215, sun: 5.6, col: '#ffeed6', amb: 0.42, exp: 0.74, day: 1, night: 0, haze: 1 },
  golden: { name: 'Golden hour', el: 10, az: 262, sun: 6.4, col: '#ffb066', amb: 0.78, exp: 0.98, day: 0.7, night: 0.1, haze: 1.7 },
  dusk: { name: 'Blue hour', el: -3.2, az: 282, sun: 0.16, col: '#8fa6d8', amb: 0.62, exp: 1.65, day: 0.05, night: 0.62, haze: 1.4 },
};
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/** Clear yellow boxes around the buildings that stay, for telling old from new at a glance. */
function stayMarks(list) {
  const p = [],
    n = [],
    ix = [];
  for (const b of list) {
    if (!b.kept || !b.H || Math.abs(signedArea(b.pts)) < 45) continue;
    const q = b.pts,
      k = q.length,
      N = q.map((a, i) => {
        const e = q[(i + 1) % k],
          l = dist(a, e) || 1;
        return { x: (e.y - a.y) / l, y: -(e.x - a.x) / l };
      }),
      // corners pushed out a little so the box clears the walls
      o = q.map((a, i) => {
        const u = N[(i + k - 1) % k],
          v = N[i],
          d = Math.max(0.35, 1 + u.x * v.x + u.y * v.y);
        return new THREE.Vector2(a.x + ((u.x + v.x) / d) * 0.5, a.y + ((u.y + v.y) / d) * 0.5);
      }),
      y0 = b.low - 0.5,
      y1 = b.tip || b.H + (b.use === 'house' ? 3.6 : b.roof && b.roof !== 'flat' ? 5 : 1.1);
    for (let i = 0; i < k; i++) {
      const a = o[i],
        e = o[(i + 1) % k],
        s = p.length / 3;
      p.push(a.x, y0, -a.y, e.x, y0, -e.y, e.x, y1, -e.y, a.x, y1, -a.y);
      for (let z = 0; z < 4; z++) n.push(N[i].x, 0, -N[i].y);
      ix.push(s, s + 1, s + 2, s, s + 2, s + 3);
    }
    const s = p.length / 3;
    for (const a of o) {
      p.push(a.x, y1, -a.y);
      n.push(0, 1, 0);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(o, [])) ix.push(s + t[0], s + t[1], s + t[2]);
  }
  if (!ix.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setIndex(ix);
  const mat = new THREE.MeshBasicMaterial({ color: '#ffb000', transparent: true, opacity: 0.5, depthWrite: false }),
    m = new THREE.Mesh(g, mat);
  m.visible = false;
  m.renderOrder = 5;
  m.userData.free = () => mat.dispose();
  return m;
}

export class CityView {
  constructor(canvas, base = './') {
    this.base = base;
    const r = (this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.AgXToneMapping;
    r.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(50, 1, 0.25, 6000);
    this.cam.position.set(0, 160, 240);
    this.ctl = new MapControls(this.cam, canvas);
    Object.assign(this.ctl, { enableDamping: true, dampingFactor: 0.08, maxPolarAngle: 1.5, minDistance: 8, maxDistance: 1500, zoomToCursor: true });
    this.sky = new Sky();
    {
      const m = this.sky.material;
      m.fragmentShader = m.fragmentShader.replace(/gl_FragColor = vec4\( (\w+), 1\.0 \);/, 'gl_FragColor = vec4( min( $1, vec3( 2.6 ) ), 1.0 );');
    }
    this.sky.scale.setScalar(5000);
    this.scene.add(this.sky);
    this.sun = new SunLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.far = 420;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.radius = 1.6;
    this.scene.add(this.sun);
    // the daylight model goes black after sunset, so blue hour has its own sky
    this.dusk = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { d: U.uSunDir },
        vertexShader: 'varying vec3 v; void main(){ v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position.z=gl_Position.w; }',
        fragmentShader: `uniform vec3 d; varying vec3 v; float h(vec2 p){ return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ vec3 p=normalize(v); float y=max(p.y,0.), s=max(0.,dot(normalize(p.xz+1e-4),normalize(d.xz)))*.5+.5; vec3 c=mix(vec3(.20,.25,.42),vec3(.018,.035,.115),pow(y,.45)); c+=vec3(.75,.30,.10)*exp(-y*9.)*pow(s,3.)*.75; c+=vec3(.35,.16,.24)*exp(-y*4.)*s*.28; vec2 q=p.xz/(y+.18)*1.6; float cl=smoothstep(.5,.85,n(q)*.6+n(q*2.3)*.3+n(q*5.)*.12)*smoothstep(.02,.2,y); c=mix(c,vec3(.22,.17,.24)+vec3(.35,.14,.05)*pow(s,4.)*exp(-y*3.),cl*.55); gl_FragColor=vec4(c,1.); }`,
      }),
    );
    this.dusk.scale.setScalar(5000);
    this.dusk.visible = false;
    this.dusk.frustumCulled = false;
    this.dusk.renderOrder = -1;
    this.scene.add(this.dusk);
    this.pm = new THREE.PMREMGenerator(r);
    this.scene.fog = new THREE.FogExp2(0xbfd0de, 0.00035);
    this.lampPool = Array.from({ length: 5 }, () => {
      const l = new THREE.PointLight(0xffbe7a, 0, 20, 1.7);
      l.visible = false;
      this.scene.add(l);
      return l;
    });
    this.worlds = {};
    this.mode = 'plan';
    this.keys = new Set();
    this.walk = null;
    this.clock = performance.now();
    this.quality = 'high';
    this.time = 'noon';
    this.setupPost();
    this.bindInput(canvas);
  }
  async load(progress) {
    const S = this.r.capabilities.maxTextureSize >= 8192 && !this.lowMem ? 1024 : 512;
    let a = 0,
      b = 0;
    const kit = new Kit(),
      tell = () => progress((a + b) / 2);
    [this.surf] = await Promise.all([
      loadSurface(this.base, this.r, this.texSize || S, (v) => {
        a = v;
        tell();
      }),
      kit.load(this.base, (v) => {
        b = v;
        tell();
      }),
    ]);
    this.kit = kit;
    this.mark = this.surf.clone();
    this.mark.onBeforeCompile = this.surf.onBeforeCompile;
    this.mark.polygonOffset = true;
    this.mark.polygonOffsetFactor = -2;
    this.mark.polygonOffsetUnits = -6;
    const t = new THREE.CanvasTexture(signCanvas());
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    this.signMat = new THREE.MeshStandardMaterial({
      map: t,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.05,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.signMat.onBeforeCompile = (s) => {
      s.uniforms.uNight = U.uNight;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*uNight*1.6;');
    };
  }
  setupPost() {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.comp = new EffectComposer(this.r, rt);
    this.ao = new N8AOPass(this.scene, this.cam, 4, 4);
    Object.assign(this.ao.configuration, {
      aoRadius: 2.6,
      distanceFalloff: 1,
      intensity: 2.6,
      aoSamples: 12,
      denoiseSamples: 6,
      denoiseRadius: 9,
      gammaCorrection: false,
      halfRes: true,
      depthAwareUpsampling: true,
      color: new THREE.Color(0.02, 0.025, 0.04),
    });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.12, 0.55, 1);
    this.smaa = new SMAAPass();
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uWarm: { value: 0 }, uA: { value: 1 } },
      vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uWarm,uA; varying vec2 v; float h(vec2 p){ return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5); }
      void main(){ vec3 c=texture2D(tDiffuse,v).rgb; float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,.97); c=mix(c,c*c*(3.-2.*c),.62); c*=mix(vec3(.985,1.,1.025),vec3(1.03,1.,.965),smoothstep(.15,.8,l)*.7+uWarm*.3); vec2 q=(v-.5)*vec2(uA>1.?1.:uA,1.); c*=1.-dot(q,q)*.42; c+=(h(gl_FragCoord.xy)-.5)*.012; gl_FragColor=vec4(c,1.); }`,
    });
    for (const p of [this.ao, this.bloom, new OutputPass(), this.smaa, this.grade]) this.comp.addPass(p);
  }
  setQuality(q) {
    this.quality = q;
    const hi = q === 'high',
      md = q === 'medium';
    this.ao.enabled = true;
    this.ao.configuration.intensity = q === 'low' ? 0 : 2.6;
    this.sun.shadow.mapSize.setScalar(hi ? 2048 : md ? 2048 : 1024);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.detail = hi ? 1 : md ? 0.8 : 0.55;
    this.dpr = hi ? 1.5 : md ? 1.1 : 0.8;
    this.smaa.enabled = q !== 'low';
    this.resize();
    this.dirty(true);
  }
  resize(w = innerWidth, h = innerHeight) {
    this.w = w;
    this.h = h;
    const d = this.fixedDpr || Math.min(devicePixelRatio || 1, this.dpr || 1.5);
    this.r.setPixelRatio(d);
    this.r.setSize(w, h, false);
    this.comp.setPixelRatio(d);
    this.comp.setSize(w, h);
    this.cam.aspect = w / h;
    this.cam.fov = this.walk ? (w > h ? 62 : 74) : 42;
    this.cam.updateProjectionMatrix();
    this.grade.uniforms.uA.value = w / h;
    this.dirty();
  }
  dirty(shadow) {
    this.need = 4;
    if (shadow) this.r.shadowMap.needsUpdate = true;
  }

  setTime(k) {
    this.time = k;
    const t = TIMES[k],
      phi = THREE.MathUtils.degToRad(90 - t.el),
      th = THREE.MathUtils.degToRad(180 - t.az),
      d = new THREE.Vector3().setFromSphericalCoords(1, phi, th),
      s = this.sky.material.uniforms;
    s.rayleigh.value = k === 'dusk' ? 2.6 : k === 'golden' ? 2 : 1.15;
    s.mieCoefficient.value = 0.004 * t.haze;
    s.mieDirectionalG.value = 0.8;
    s.sunPosition.value.copy(d);
    if (s.cloudCoverage) {
      s.cloudCoverage.value = k === 'dusk' ? 0.3 : 0.38;
      s.cloudDensity.value = 0.45;
      s.time.value = 40;
    }
    this.sky.visible = k !== 'dusk';
    this.dusk.visible = k === 'dusk';
    U.uSunDir.value.copy(d);
    const el = Math.max(t.el, 12);
    this.sun.position.setFromSphericalCoords(100, THREE.MathUtils.degToRad(90 - (k === 'dusk' ? 38 : el)), th);
    this.sun.color.set(t.col);
    this.sun.intensity = t.sun;
    U.uSunCol.value.set(t.col).multiplyScalar(k === 'dusk' ? 0.05 : 1);
    this.r.toneMappingExposure = t.exp;
    U.uDay.value = t.day;
    U.uNight.value = t.night;
    U.uWet.value = k === 'dusk' ? 0.8 : 0;
    this.scene.environmentIntensity = t.amb;
    this.bloom.strength = k === 'dusk' ? 0.42 : k === 'golden' ? 0.07 : 0.1;
    this.bloom.threshold = k === 'dusk' ? 1 : k === 'golden' ? 2.2 : 2.7;
    this.grade.uniforms.uWarm.value = k === 'golden' ? 1 : k === 'dusk' ? -0.4 : 0;
    this.envDirty = true;
    this.dirty(true);
  }
  /** Lights the scene from the sky, then lets the windows mirror the real street. */
  makeEnv() {
    this.envDirty = false;
    const s = new THREE.Scene(),
      night = this.time === 'dusk',
      sky = night ? this.dusk : this.sky,
      sd = this.sky.material.uniforms.showSunDisc;
    sd.value = 0;
    const sc = sky.scale.x;
    sky.scale.setScalar(900);
    s.add(sky);
    const g = new THREE.Mesh(
      new THREE.CircleGeometry(800, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: night ? new THREE.Color(0.05, 0.042, 0.04) : this.time === 'golden' ? new THREE.Color(0.3, 0.23, 0.17) : new THREE.Color(0.46, 0.42, 0.35),
      }),
    );
    g.position.y = -6;
    s.add(g);
    const rt = this.pm.fromScene(s, 0, 0.1, 2000);
    this.scene.add(sky);
    sky.scale.setScalar(sc);
    sd.value = 1;
    this.env?.dispose();
    this.env = rt;
    this.scene.environment = rt.texture;
    const px = new Uint16Array(4); // horizon colour for the haze
    const c = new THREE.WebGLCubeRenderTarget(16, { type: THREE.HalfFloatType }),
      cc = new THREE.CubeCamera(0.1, 6000, c),
      vis = [];
    for (const o of this.scene.children)
      if (o !== sky && o.visible) {
        vis.push(o);
        o.visible = false;
      }
    const f = this.scene.fog;
    this.scene.fog = null;
    const tm = this.r.toneMapping;
    this.r.toneMapping = THREE.NoToneMapping;
    cc.position.set(0, 2, 0);
    cc.update(this.r, this.scene);
    const col = new THREE.Color(0, 0, 0);
    for (const face of [0, 1, 4, 5]) {
      this.r.readRenderTargetPixels(c, 8, 8, 1, 1, px, face);
      col.r += THREE.DataUtils.fromHalfFloat(px[0]) / 4;
      col.g += THREE.DataUtils.fromHalfFloat(px[1]) / 4;
      col.b += THREE.DataUtils.fromHalfFloat(px[2]) / 4;
    }
    f.color.copy(col);
    this.scene.fog = f;
    for (const o of vis) o.visible = true;
    c.dispose();
    this.r.toneMapping = tm;
    f.density = this.time === 'golden' ? 0.0005 : this.time === 'dusk' ? 0.0004 : 0.0002;
    this.reflect();
  }
  reflect() {
    const w = this.worlds[this.mode];
    if (!w) return;
    const p = w.look,
      rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false }),
      cc = new THREE.CubeCamera(1, 5000, rt);
    cc.position.set(p.x, w.terrain.at(p.x, p.y) + 7, -p.y);
    const gl = this.kit.glass,
      tm = this.r.toneMapping,
      old = gl.envMap;
    gl.envMap = null;
    this.r.toneMapping = THREE.NoToneMapping;
    const cam = { position: cc.position, fov: 170, aspect: 1, getWorldDirection: (v) => v.set(0, 0, -1) };
    w.kit.update(cam, 0.45, true);
    w.kit.group.visible = w.group.visible = true;
    const cap = 1;
    void cap;
    cc.update(this.r, this.scene);
    this.r.toneMapping = tm;
    const e = this.pm.fromCubemap(rt.texture);
    rt.dispose();
    old?.dispose?.();
    gl.envMap = e.texture;
    gl.needsUpdate = true;
    w.kit.last = null;
  }

  async build(place, plans, terrain, progress = () => {}) {
    this.disposeWorlds();
    this.terrain = terrain;
    this.plans = plans;
    {
      let b = 1e9;
      plans.dir = 0;
      for (const s of (plans.plan || plans.today).streets)
        if (s.kind === 'main' || s.kind === 'avenue')
          for (const q of walkLine(s.pts, 10)) {
            const d = dist(q, plans.c);
            if (d < b) {
              b = d;
              plans.dir = Math.atan2(q.u.y, q.u.x);
            }
          }
    }
    const far = await this.buildFar(place, plans, terrain);
    await nextFrame();
    let k = 0;
    for (const m of ['plan', 'today']) {
      if (!plans[m]) continue;
      progress(k++ / 2, m);
      await nextFrame();
      this.worlds[m] = await this.buildWorld(plans[m], plans, terrain);
    }
    this.far = far;
    this.scene.add(far);
    this.setMode(this.mode === 'today' || !plans.plan ? 'today' : 'plan');
    progress(1);
  }
  showStay() {
    if (this.stay) this.stay.visible = !!this.marked;
    this.dirty?.();
  }
  disposeWorlds() {
    for (const w of Object.values(this.worlds)) {
      this.scene.remove(w.group);
      w.kit.clear();
      w.group.traverse((o) => {
        if (o.isMesh && !o.isInstancedMesh) o.geometry.dispose();
        o.userData.free?.();
      });
    }
    this.worlds = {};
    this.stay = null;
    if (this.far) {
      this.scene.remove(this.far);
      this.far.traverse((o) => o.geometry?.dispose());
      this.far = null;
    }
  }
  async buildWorld(P, plans, terrain) {
    const c = plans.c,
      group = new THREE.Group(),
      kit = this.kit.fork(),
      S = new Surfaces(),
      signs = [],
      h = terrain.at,
      r = rng('w');
    S.rot = -(plans.dir || 0);
    kit.begin();
    buildGround(P, c, plans.world, terrain, S);
    await nextFrame();
    buildBuildings(P.buildings, P.streets, terrain, S, kit, signs);
    await nextFrame();
    const today = P.mode === 'today',
      region = P.region || '',
      dry = /TX|AZ|NM|NV/.test(region),
      kinds = ['oak_a', 'ash_a', 'oak_b', 'ash_b', 'aspen_a'],
      nom = { oak_a: 11, oak_b: 9.5, ash_a: 11.5, ash_b: 9, aspen_a: 10, pine_a: 13 };
    for (const t of P.trees) {
      const y = h(t.x, t.y) + (t.street ? 0.12 : 0.1),
        v = r(),
        tint = [0.86 + r() * 0.28, 0.88 + r() * 0.22, 0.8 + r() * 0.3];
      if (t.bush) {
        kit.put(v < 0.5 ? 'bush_a' : 'bush_b', t.x, t.y, y, r() * 6.28, { s: t.h * 1.1, tint });
        continue;
      }
      const k =
          t.yard && v < 0.12 && !dry
            ? 'pine_a'
            : kinds[Math.floor(((t.street ? ((Math.floor((t.x + t.y) / 160) * 0.37) % 1) + v * 0.3 + 1 : v) % 1) * kinds.length)],
        H = 11.5 * t.h;
      kit.put(k, t.x, t.y, y - 0.08, r() * 6.28, { s: H / nom[k], tint });
      if (t.grate) kit.put('tree_grate', t.x, t.y, h(t.x, t.y) + 0.155, 0);
      else if (t.yard && r() < 0.3) kit.put('bush_b', t.x + 2, t.y + 1, y, r() * 6, { s: 0.8 + r() * 0.5, tint });
    }
    const fab = ['#e9e2d0', '#b9402f', '#2f5a4a', '#d8a13a', '#34506e'].map(hex),
      stone = hex('#c9bfac'),
      dark = [0.05, 0.05, 0.055];
    for (const p of P.props) {
      const raise = 0.145,
        y = h(p.x, p.y) + (p.k === 'bus_shelter' || true ? raise : 0),
        hue = fab[Math.floor((((((p.hue ?? p.x) * 7.3) % 1) + 1) % 1) * fab.length)];
      kit.put(p.k, p.x, p.y, y, p.a, { stone, paint: p.k === 'stall' ? hue : dark, seed: r() });
      if (p.k === 'planter' || p.k === 'cafe') {
        if (p.umbrella) kit.put('umbrella', p.x, p.y, y, p.a, { paint: hue });
        if (p.k === 'planter')
          for (const o of [-0.35, 0.3]) kit.put('bush_b', p.x + Math.cos(p.a) * o, p.y + Math.sin(p.a) * o, y + 0.45, r() * 6, { s: 0.62 });
      }
    }
    const paints = ['#e8e8e6', '#c9ccce', '#1b1c1e', '#53575b', '#7f1d1a', '#1f3350', '#2f4a3c', '#8a8f93', '#b7a98d', '#3b3f45', '#f1efe9'].map(hex),
      cars = this.kit.cars;
    for (const q of P.cars) {
      if (dist(q, c) > plans.world - 6) continue;
      const a = q.a,
        l = 1.4,
        u = [Math.cos(a), Math.sin(a)],
        y = (h(q.x + u[0] * l, q.y + u[1] * l) + h(q.x - u[0] * l, q.y - u[1] * l)) / 2;
      if (q.bus) kit.put('bus-city-1', q.x, q.y, y, a, {});
      else if (cars.length) kit.put(cars[Math.floor(q.r * 997) % cars.length], q.x, q.y, y, a, { paint: paints[Math.floor(q.r * 7919) % paints.length] });
    }
    for (const q of P.people)
      if (this.kit.people.length)
        kit.put(this.kit.people[Math.floor(q.r * 991) % this.kit.people.length], q.x, q.y, h(q.x, q.y) + 0.145, q.a + Math.PI / 2, { s: 0.95 + q.r * 0.09 });
    const plates = cornerSigns(P.corners, terrain, kit);
    if (plates) group.add(plates);
    for (const m of S.meshes(this.surf, this.mark)) group.add(m);
    kit.end();
    group.add(kit.group);
    const fake = signs.filter((s) => !s.text),
      real = signs.filter((s) => s.text);
    if (fake.length) group.add(this.signMesh(fake));
    if (real.length) group.add(this.realSigns(real));
    if (!today) {
      const m = stayMarks(P.buildings);
      if (m) group.add(m);
      this.stay = m;
      this.showStay();
    }
    const bg = new Grid(20),
      hit = (x, y) => {
        for (const b of bg.near({ x, y }, 1)) if (inPoly({ x, y }, b.pts)) return true;
        return false;
      };
    const roof = (x, y) => {
      let top = -1e9;
      for (const b of bg.near({ x, y }, 1)) if (b.H > top && inPoly({ x, y }, b.pts)) top = b.H + (b.roof === 'flat' ? 0 : 3);
      return top;
    };
    for (const b of P.buildings) bg.add(b, b.c, 25);
    // where to look first: the main street near the centre
    let look = c,
      dir = 0,
      best = 1e9;
    const ped = P.streets.filter((s) => (s.kind === 'main' || s.kind === 'ped' || (today && /primary|secondary|tertiary/.test(s.cls))) && s.len > 40);
    const cross = (q, s) => P.streets.some((o) => o !== s && o.cls !== 'service' && lineDist(q, o.pts) < o.half + 9);
    for (const s of ped)
      for (const q of walkLine(s.pts, 6)) {
        const d =
          dist(q, c) + (s.kind === 'ped' ? 25 : 0) + (today || [...bg.near(q, 14)].filter((b) => b.use === 'mixed' && dist(b.c, q) < 32).length > 2 ? 0 : 90);
        if (d >= best || cross(q, s)) continue;
        for (const e of [1, -1]) {
          const sd = s.kind === 'ped' ? 0 : (s.half - 1.7) * e,
            x = q.x + q.u.y * sd,
            y = q.y - q.u.x * sd;
          let open = true;
          for (let t = 0; t < 22 && open; t += 2) for (const w of [-2.6, 0, 2.6]) if (hit(x + q.u.x * t - q.u.y * w, y + q.u.y * t + q.u.x * w)) open = false;
          if (!open) continue;
          best = d;
          look = { x, y };
          dir = Math.atan2(q.u.y, q.u.x);
          break;
        }
      }
    group.visible = false;
    this.scene.add(group);
    return { group, kit, terrain, look, dir, lamps: P.props.filter((p) => /^lamp/.test(p.k)), solid: hit, roof };
  }
  /** Names of the shops that are there today, lettered onto one texture. */
  realSigns(signs) {
    const names = [...new Set(signs.map((s) => s.text))].slice(0, 128),
      rows = Math.ceil(names.length / 2);
    const t = new THREE.CanvasTexture(signCanvas(names, rows));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const mat = this.signMat.clone();
    mat.map = t;
    mat.onBeforeCompile = this.signMat.onBeforeCompile;
    const m = this.signMesh(
      signs.filter((s) => names.includes(s.text)).map((s) => ({ ...s, name: names.indexOf(s.text) })),
      rows,
      mat,
    );
    m.userData.free = () => {
      t.dispose();
      mat.dispose();
    };
    return m;
  }
  signMesh(signs, rows = 16, mat = this.signMat) {
    const p = [],
      n = [],
      uv = [],
      col = [],
      ix = [];
    for (const s of signs) {
      const b = p.length / 3,
        cx = (s.name % 2) * 0.5,
        cy = 1 - Math.floor(s.name / 2) / rows;
      for (const [x, y, u, v] of [
        [-1, -0.5, 0, 1],
        [1, -0.5, 1, 1],
        [1, 0.5, 1, 0],
        [-1, 0.5, 0, 0],
      ]) {
        const q = s.P(x * s.hw, y * Math.min(s.h, s.hw / 2));
        p.push(q[0], q[1], -q[2]);
        n.push(s.n.x, 0, -s.n.y);
        uv.push(cx + u * 0.5, cy - v / rows);
        col.push(...s.ink);
      }
      ix.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(ix);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  }
  /** Simple surroundings out to the haze, shared by both versions, so the place never ends at a cliff. */
  async buildFar(place, plans, terrain) {
    const S = new Surfaces(),
      c = plans.c,
      W = plans.world,
      F = Math.min(place.R, 930),
      h = terrain.at,
      g = new THREE.Group(),
      wall = ['#d5cec0', '#bfb09a', '#a78672', '#cfc8bd', '#9d9a94', '#e2dccf'].map(hex),
      roofT = ['#77716a', '#8d877f', '#5f5e5e', '#8a6a5a'].map(hex);
    for (const b of place.buildings) {
      const d = dist(b.c, c);
      if (d < W - 8 || d > F + 80 || b.area < 40) continue;
      const r = rng(b.id),
        m = minRect(b.pts),
        q = m && m.fill > 0.8 ? rectPts(m) : signedArea(b.pts) > 0 ? b.pts : b.pts.slice().reverse(),
        ch = S.chunk(b.c.x * 0.4, b.c.y * 0.4, 'far'),
        y0 = h(b.c.x, b.c.y) - 2,
        H = y0 + 2 + (b.height || (b.area < 300 ? 6 : 5)),
        T = [...wall[Math.floor(r() * 6)], 0.85],
        R = [...roofT[Math.floor(r() * 4)], 0.9],
        n = q.length;
      for (let i = 0; i < n; i++) {
        const a = q[i],
          e = q[(i + 1) % n],
          l = dist(a, e);
        if (l < 0.1) continue;
        S.quad(
          ch,
          [
            [a.x, y0, a.y],
            [e.x, y0, e.y],
            [e.x, H, e.y],
            [a.x, H, a.y],
          ],
          [(e.y - a.y) / l, 0, -(e.x - a.x) / l],
          [
            [0, 0],
            [l, 0],
            [l, H - y0],
            [0, H - y0],
          ],
          L.stucco,
          T,
        );
      }
      if (n === 4 && b.area < 330) {
        const i0 = dist(q[0], q[1]) < dist(q[1], q[2]) ? 1 : 0,
          [A, B, C, D] = [0, 1, 2, 3].map((i) => q[(i0 + i) % 4]),
          R0 = [(A.x + D.x) / 2, H + 2.2, (A.y + D.y) / 2],
          R1 = [(B.x + C.x) / 2, H + 2.2, (B.y + C.y) / 2],
          z = [
            [0, 0],
            [8, 0],
            [8, 5],
            [0, 5],
          ],
          nn = (P, M) => {
            const x = P.x - M[0],
              y = P.y - M[2],
              k = Math.hypot(x, y, 4);
            return [((x * 0.5) / k) * 2, 0.85, ((y * 0.5) / k) * 2];
          };
        S.quad(ch, [[A.x, H, A.y], [B.x, H, B.y], R1, R0], nn(A, R0), z, L.shingle, R);
        S.quad(ch, [[C.x, H, C.y], [D.x, H, D.y], R0, R1], nn(D, R0), z, L.shingle, R);
        S.tri(ch, [[D.x, H, D.y], [A.x, H, A.y], R0], [0, 0.3, 0], z, L.stucco, T);
        S.tri(ch, [[B.x, H, B.y], [C.x, H, C.y], R1], [0, 0.3, 0], z, L.stucco, T);
      } else S.flat(ch, q, [], H, L.gravel, R);
    }
    await nextFrame();
    const roads = place.streets
        .filter((s) => /motorway|trunk|primary|secondary|tertiary|residential|unclassified/.test(s.cls))
        .map((s) => ({ pts: s.pts, d: { motorway: 9, trunk: 9, primary: 9, secondary: 8, tertiary: 6 }[s.cls] || 4.6 })),
      ring = K.op('diff', K.toC([K.disk(c, F + 60, 48)]), K.toC([K.disk(c, W)])),
      road = K.op('and', K.bufferLines(roads), ring),
      lawn = K.op('diff', ring, road),
      cell = 60;
    for (const [paths, layer, t] of [
      [road, L.asphalt, [...hex('#74736f'), 0.85]],
      [lawn, L.lawn, [1, 1, 1, 0]],
    ])
      for (let i = Math.floor((c.x - F - 60) / cell); i <= (c.x + F + 60) / cell; i++) {
        const col = K.op(
          'and',
          paths,
          K.toC([
            [
              { x: i * cell, y: c.y - F - 90 },
              { x: (i + 1) * cell, y: c.y - F - 90 },
              { x: (i + 1) * cell, y: c.y + F + 90 },
              { x: i * cell, y: c.y + F + 90 },
            ],
          ]),
        );
        if (col.length)
          for (let j = Math.floor((c.y - F - 60) / cell); j <= (c.y + F + 60) / cell; j++) {
            const q = K.op(
              'and',
              col,
              K.toC([
                [
                  { x: i * cell, y: j * cell },
                  { x: (i + 1) * cell, y: j * cell },
                  { x: (i + 1) * cell, y: (j + 1) * cell },
                  { x: i * cell, y: (j + 1) * cell },
                ],
              ]),
            );
            for (const p of K.groups(q)) S.flat(S.chunk(i * cell * 0.4, j * cell * 0.4, 'g'), p.outer, p.holes, (x, y) => h(x, y) - 0.02, layer, t);
          }
      }
    // haze ring to the horizon
    const O = 5200,
      N = 48;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * 2 * Math.PI,
        a1 = ((i + 1) / N) * 2 * Math.PI,
        p = (a, r) => {
          const x = c.x + Math.cos(a) * r,
            y = c.y + Math.sin(a) * r;
          return [x, h(x, y) - (r > F + 70 ? 3 : 0.1), y];
        };
      S.quad(
        S.chunk(0, 0, 'g'),
        [p(a0, F + 55), p(a0, O), p(a1, O), p(a1, F + 55)],
        [0, 1, 0],
        [
          [0, 0],
          [900, 0],
          [900, 90],
          [0, 90],
        ],
        L.lawn,
        [0.8, 0.9, 0.8, 0],
      );
    }
    for (const m of S.meshes(this.surf)) {
      m.castShadow = false;
      g.add(m);
    }
    const kit = this.kit.fork(),
      r = rng('far');
    kit.begin();
    for (const b of place.buildings) {
      const d = dist(b.c, c);
      if (d < W + 6 || d > F || b.area > 400 || r() < 0.35) continue;
      const a = r() * 6.28,
        q = { x: b.c.x + Math.cos(a) * 13, y: b.c.y + Math.sin(a) * 13 };
      kit.put(['oak_a', 'ash_a', 'oak_b'][Math.floor(r() * 3)], q.x, q.y, h(q.x, q.y), a, { s: 0.6 + r() * 0.5 });
    }
    kit.end();
    g.add(kit.group);
    this.farKit = kit;
    return g;
  }

  setMode(m) {
    this.mode = m;
    for (const [k, w] of Object.entries(this.worlds)) w.group.visible = k === m;
    const w = this.worlds[m];
    if (w) {
      w.kit.last = null;
      if (this.walk) this.stepOut(w);
    }
    this.envDirty = true;
    this.dirty(true);
  }
  /** After switching versions a building may stand where you were: move to the nearest street, looking along it. */
  stepOut(w) {
    const p = this.walk,
      near = (d) => w.solid(p.x + Math.cos(p.yaw) * d, p.y + Math.sin(p.yaw) * d);
    if (![0, 1, 2.5, 4, 6].some(near)) return;
    let best = 1e9,
      to = null;
    for (const s of this.plans[this.mode].streets)
      if (s.cls !== 'service' && lineDist(p, s.pts) < best + 6)
        for (const q of walkLine(s.pts, 3)) {
          const d = dist(q, p);
          if (d < best && !w.solid(q.x, q.y)) {
            best = d;
            to = q;
          }
        }
    if (!to) return;
    p.x = to.x;
    p.y = to.y;
    const a = Math.atan2(to.u.y, to.u.x);
    p.yaw = Math.cos(a - p.yaw) >= 0 ? a : a + Math.PI;
  }
  lookingAt() {
    const p = this.walk ? { x: this.walk.x, y: this.walk.y } : { x: this.ctl.target.x, y: -this.ctl.target.z };
    return p;
  }
  picture() {
    this.draw();
    return this.r.domElement.toDataURL('image/jpeg', 0.93);
  }
  /** Camera presets */
  aerial() {
    const w = this.worlds.plan || this.worlds.today;
    this.leaveWalk();
    const p = w.look,
      R = this.plans.R,
      a = w.dir + 0.6,
      y = this.terrain.at(p.x, p.y);
    this.ctl.target.set(p.x, y + 4, -p.y);
    this.cam.position.set(p.x + Math.cos(a) * R * 0.62, y + R * 0.42, -(p.y + Math.sin(a) * R * 0.62));
    this.ctl.update();
    this.resize(this.w, this.h);
    this.dirty(true);
  }
  enterWalk(x, y, yaw) {
    if (x === undefined) {
      const w = this.worlds[this.mode];
      x = w.look.x;
      y = w.look.y;
      yaw = w.dir;
    }
    this.walk = { x, y, yaw: yaw ?? this.camYaw(), pitch: 0.03, eye: 1.68, vx: 0, vy: 0 };
    this.ctl.enabled = false;
    this.resize(this.w, this.h);
    this.onwalk?.(true);
    this.placeWalk();
    this.dirty(true);
  }
  leaveWalk() {
    if (!this.walk) return;
    this.walk = null;
    this.ctl.enabled = true;
    this.onwalk?.(false);
    this.resize(this.w, this.h);
  }
  camYaw() {
    const d = this.cam.getWorldDirection(new THREE.Vector3());
    return Math.atan2(-d.z, d.x);
  }
  placeWalk() {
    const w = this.walk;
    const y = this.terrain.at(w.x, w.y) + 0.13 + w.eye;
    this.cam.position.set(w.x, y, -w.y);
    this.cam.lookAt(w.x + Math.cos(w.yaw) * Math.cos(w.pitch), y + Math.sin(w.pitch), -(w.y + Math.sin(w.yaw) * Math.cos(w.pitch)));
  }
  pick(cx, cy) {
    const n = new THREE.Vector2((cx / this.w) * 2 - 1, 1 - (cy / this.h) * 2),
      rc = new THREE.Raycaster();
    rc.setFromCamera(n, this.cam);
    const o = rc.ray.origin,
      d = rc.ray.direction;
    let t = 0;
    for (let i = 0; i < 400; i++) {
      const x = o.x + d.x * t,
        y = o.y + d.y * t,
        z = o.z + d.z * t,
        g = this.terrain.at(x, -z);
      if (y < g + 0.1) return { x, y: -z };
      t += Math.max(0.4, (y - g) * 0.5);
      if (t > 2500) break;
    }
    return null;
  }
  bindInput(cv) {
    let drag = null;
    const typing = (e) =>
      document.activeElement?.matches(e.key.startsWith('Arrow') ? 'input, select, textarea' : 'input:not([type=radio], [type=checkbox]), select, textarea');
    addEventListener('keydown', (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') return this.walk && this.aerialFromWalk();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        this.keys.add(k);
        this.tour = null;
        if (this.walk) e.preventDefault();
        this.dirty();
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
    cv.addEventListener('pointerdown', (e) => {
      cv.focus({ preventScroll: true });
      this.tour = null;
      if (this.walk) {
        drag = [e.clientX, e.clientY];
        cv.setPointerCapture(e.pointerId);
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (drag && this.walk) {
        const k = (this.cam.fov * Math.PI) / 180 / this.h;
        this.walk.yaw += (e.clientX - drag[0]) * k;
        this.walk.pitch = Math.max(-1.1, Math.min(1.1, this.walk.pitch + (e.clientY - drag[1]) * k));
        drag = [e.clientX, e.clientY];
        this.dirty();
      }
    });
    for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => (drag = null));
    cv.addEventListener('dblclick', (e) => {
      const p = this.pick(e.clientX - cv.getBoundingClientRect().left, e.clientY - cv.getBoundingClientRect().top);
      const w = this.worlds[this.mode];
      if (p && w && !w.solid(p.x, p.y) && dist(p, this.plans.c) < this.plans.world) this.enterWalk(p.x, p.y);
    });
    cv.addEventListener(
      'wheel',
      (e) => {
        if (this.walk) {
          e.preventDefault();
          this.step(-e.deltaY * 0.01);
        }
        this.dirty();
      },
      { passive: false },
    );
    this.ctl.addEventListener('change', () => this.dirty());
  }
  aerialFromWalk() {
    const { x, y, yaw } = this.walk;
    this.leaveWalk();
    const g = this.terrain.at(x, y);
    this.ctl.target.set(x, g, -y);
    this.cam.position.set(x - Math.cos(yaw) * 70, g + 60, -(y - Math.sin(yaw) * 70));
    this.ctl.update();
    this.dirty(true);
  }
  step(f, side = 0) {
    const w = this.walk,
      world = this.worlds[this.mode],
      nx = w.x + Math.cos(w.yaw) * f + Math.sin(w.yaw) * side,
      ny = w.y + Math.sin(w.yaw) * f - Math.cos(w.yaw) * side,
      ok = (x, y) => !world.solid(x + Math.sign(x - w.x) * 0.4, y + Math.sign(y - w.y) * 0.4) && dist({ x, y }, this.plans.c) < this.plans.world - 12;
    if (ok(nx, w.y)) w.x = nx;
    if (ok(w.x, ny)) w.y = ny;
  }
  startTour() {
    const P = this.plans[this.mode],
      pool = P.streets.filter((s) => (s.kind === 'main' || s.kind === 'ped' || this.mode === 'today') && s.len > 70 && s.cls !== 'service');
    const s = pool.sort((a, b) => lineDist(this.plans.c, a.pts) - lineDist(this.plans.c, b.pts))[0];
    if (!s) return;
    const L = walkLine(s.pts, 1.5),
      sd = s.kind === 'ped' ? 0 : s.half - 1.6;
    this.enterWalk(L[0].x, L[0].y, 0);
    this.tour = { L, sd, t: 4 };
  }
  frame(now = performance.now()) {
    const dt = Math.min(0.08, (now - this.clock) / 1000);
    this.clock = now;
    if (!this.worlds[this.mode]) return false;
    const k = this.keys;
    if (this.walk) {
      const w = this.walk;
      if (this.tour) {
        const T = this.tour;
        T.t += dt * 1.9;
        const i = T.t / 1.5,
          a = T.L[Math.floor(i)],
          b = T.L[Math.min(T.L.length - 1, Math.floor(i) + 1)];
        if (!b || i > T.L.length - 6) this.tour = null;
        else {
          const f = i % 1,
            ox = (p) => p.x + p.u.y * T.sd,
            oy = (p) => p.y - p.u.x * T.sd;
          w.x = ox(a) * (1 - f) + ox(b) * f;
          w.y = oy(a) * (1 - f) + oy(b) * f;
          const want = Math.atan2(b.u.y, b.u.x) + Math.sin(T.t * 0.16) * 0.45,
            d = Math.atan2(Math.sin(want - w.yaw), Math.cos(want - w.yaw));
          w.yaw += d * Math.min(1, dt * 1.5);
          w.pitch = 0.05;
        }
        this.dirty();
      }
      const sp = (k.has('shift') ? 9 : 3.4) * dt,
        f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0),
        s = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0),
        t = (k.has('arrowleft') || k.has('q') ? 1 : 0) - (k.has('arrowright') || k.has('e') ? 1 : 0);
      if (f || s) {
        this.step(f * sp, s * sp);
        this.dirty();
      }
      if (t) {
        w.yaw += t * dt * 1.4;
        this.dirty();
      }
      this.placeWalk();
    } else {
      this.ctl.update();
      const p = this.cam.position,
        g = this.terrain.at(p.x, -p.z) + 2;
      if (p.y < g) p.y = g;
    }
    U.uTime.value = now / 1000;
    // From above nothing moves, so rest. On foot the leaves keep swaying.
    if (this.need <= 0 && (!this.walk || now - (this.lastDraw || 0) < 66)) return false;
    if (this.need > 0) this.need--;
    this.lastDraw = now;
    this.draw();
    return true;
  }
  draw() {
    const w = this.worlds[this.mode];
    if (!w) return;
    this.r.info.reset();
    if (this.envDirty) this.makeEnv();
    const p = this.cam.position;
    this.cam.near = this.walk ? 0.15 : Math.max(0.5, Math.min(6, (p.y - this.terrain.at(p.x, -p.z)) * 0.03));
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld();
    w.kit.update(this.cam, this.detail || 1);
    this.farKit?.update(this.cam, 0.5);
    const s = this.shadowAt,
      d = this.cam.getWorldDirection(new THREE.Vector3());
    if (!s || s.p.distanceTo(p) > (this.walk ? 0.01 : 0.01) || s.d.dot(d) < 0.99999) {
      this.shadowTick = (this.shadowTick || 0) + 1;
      const far = !s || s.p.distanceTo(p) > 4 || s.d.dot(d) < 0.985;
      if (far || this.shadowTick % 3 === 0 || this.need <= 1) {
        this.shadowAt = { p: p.clone(), d };
        this.r.shadowMap.needsUpdate = true;
      }
    }
    this.sun.shadow.camera.far = this.walk ? 210 : Math.max(260, Math.min(1100, p.y * 3.2 + 150));
    const on = U.uNight.value > 0.2;
    if (on) {
      const l = w.lamps.map((q) => ({ q, d: Math.hypot(q.x - p.x, -q.y - p.z) })).sort((a, b) => a.d - b.d);
      this.lampPool.forEach((q, i) => {
        const o = l[i];
        q.visible = true;
        q.intensity = 0;
        if (o && o.d < 80) {
          q.intensity = 22;
          q.position.set(o.q.x, this.terrain.at(o.q.x, o.q.y) + 3.7, -o.q.y);
        }
      });
    } else for (const q of this.lampPool) q.visible = false;
    this.comp.render();
    this.labels?.update(this);
  }
}
