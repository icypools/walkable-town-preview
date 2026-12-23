// Contact sheet: each model seen from its +X side; a red ball marks its +Z side, lit, on a grid.
// Bundled by tools/sheet.mjs; a cell title says the file. For checking which way models face.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
(async () => { try {
  const files = window.FILES, cols = 4, cw = 360, ch = 260, rows = Math.ceil(files.length / cols);
  const cv = document.getElementById('c'); cv.width = cols * cw; cv.height = rows * ch;
  const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true }); r.setScissorTest(true);
  const L = new GLTFLoader(); L.setMeshoptDecoder(MeshoptDecoder);
  const lab = document.getElementById('l');
  for (let i = 0; i < files.length; i++) {
    const g = await L.loadAsync(files[i]), sc = new THREE.Scene(); sc.background = new THREE.Color(0xdde3ea);
    const clip = (g.animations || []).find((a) => /idle/i.test(a.name)); if (clip) { const mx = new THREE.AnimationMixer(g.scene); mx.clipAction(clip).play(); mx.update(0.3); }
    sc.add(g.scene, new THREE.HemisphereLight(0xffffff, 0x667788, 2), (() => { const d = new THREE.DirectionalLight(0xffffff, 2); d.position.set(3, 5, 2); return d; })());
    g.scene.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g.scene), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
    const span = Math.max(s.z, s.y * 1.4) * 0.62;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(Math.max(s.y, s.z) * 0.04), new THREE.MeshBasicMaterial({ color: 0xff0000 })); ball.position.set(c.x, c.y, b.max.z + Math.max(s.y, s.z) * 0.06); sc.add(ball); // red ball: the +Z side
    const cam = new THREE.OrthographicCamera(-span * cw / ch, span * cw / ch, span, -span, -5000, 5000);
    const side = window.SIDE || 'x'; if (side === 'x') cam.position.set(c.x + 10, c.y + 2, c.z); else cam.position.set(c.x, c.y + 2, c.z + (side === 'z' ? 1000 : -1000)); if (side !== 'x') { const sp = Math.max(s.x, s.y * 1.4) * 0.62; cam.left = -sp * cw / ch; cam.right = sp * cw / ch; cam.top = sp; cam.bottom = -sp; cam.updateProjectionMatrix(); } cam.up.set(0, 1, 0); cam.lookAt(c.x, c.y, c.z); // from +X: +Z is to the right
    const x = (i % cols) * cw, y = (rows - 1 - Math.floor(i / cols)) * ch; r.setViewport(x, y, cw, ch); r.setScissor(x, y, cw, ch); r.render(sc, cam);
    const d = document.createElement('div'); d.textContent = files[i].split('/').pop() + '  ' + [s.x, s.y, s.z].map((v) => v.toFixed(2)).join('x') + '  red=+Z';
    Object.assign(d.style, { position: 'absolute', left: (i % cols) * cw + 4 + 'px', top: Math.floor(i / cols) * ch + 2 + 'px', font: '12px sans-serif' }); lab.appendChild(d);
  }
  document.title = 'DONE';
} catch (e) { document.title = 'ERR ' + e.message; } })();
