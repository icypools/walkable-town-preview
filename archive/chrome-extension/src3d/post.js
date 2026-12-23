// Picture quality on top of the plain render: ambient occlusion (soft contact shading where walls meet the ground,
// in corners, under cars and trees; N8AO, which reads the depth buffer, so no second geometry pass) and a gentle
// photographic grade so the drawing sits in Google's photo instead of looking pasted on (slightly lower
// saturation, lifted blacks, fine static grain).
//
// Quality levels: 'high' (AO + grade), 'balanced' (grade only), 'light' (plain render, lower resolution, no
// shadows). 'auto' starts on balanced and moves up or down from measured frame times (see Auto in scene.js).
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { N8AOPass } from 'n8ao';

const Grade = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 0.9 }, lift: { value: 0.012 }, grain: { value: 0.012 }, res: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  // linear HDR in, linear out (tone mapping and sRGB come after, in OutputPass)
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat, lift, grain; uniform vec2 res; varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, sat);
      c.rgb = c.rgb * (1.0 - lift) + lift * vec3(0.55, 0.58, 0.62);         // cameras never reach true black, and shadows read a little blue
      c.rgb *= 1.0 + (h(floor(vUv * res)) - 0.5) * grain * 2.0;            // fixed grain: the same pattern every frame, so no shimmer
      gl_FragColor = c;
    }`,
};

export function makePost(renderer, scene, camera) {
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  const rt = new THREE.WebGLRenderTarget(size.x || 2, size.y || 2, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  const ao = new N8AOPass(scene, camera, size.x || 2, size.y || 2);
  Object.assign(ao.configuration, {
    aoRadius: 5, distanceFalloff: 1, intensity: 6, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 10,
    halfRes: true, depthAwareUpsampling: true, gammaCorrection: false, transparencyAware: false,
    color: new THREE.Color(0x10141a), // occlusion tinted toward the sky's shadow colour, not pure black
  });
  ao.autoDetectTransparency = false;
  if (globalThis.WN_AO_DEBUG) ao.configuration.renderMode = 1; // AO only, for checking (render3d AODEBUG=1)
  if (ao.beautyRenderTarget && renderer.capabilities.isWebGL2) ao.beautyRenderTarget.samples = 4; // keep the edges antialiased
  const plain = new RenderPass(scene, camera);
  const grade = new ShaderPass(Grade);
  const out = new OutputPass();
  let mode = null;
  function setMode(m) {
    if (m === mode) return;
    mode = m;
    while (composer.passes.length) composer.removePass(composer.passes[0]);
    if (m === 'high') composer.addPass(ao); else composer.addPass(plain);
    composer.addPass(grade); composer.addPass(out);
  }
  return {
    setMode,
    get mode() { return mode; },
    ao,
    render() {
      renderer.getDrawingBufferSize(size);
      if (rt.width !== size.x || rt.height !== size.y) { composer.setPixelRatio(1); composer.setSize(size.x, size.y); ao.setSize(size.x, size.y); }
      grade.uniforms.res.value.set(size.x, size.y);
      composer.render();
    },
    dispose() { composer.dispose(); rt.dispose(); },
  };
}
