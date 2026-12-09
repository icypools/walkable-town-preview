import * as THREE from 'three';
import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const sv = require('../src/streetview.js');
const W = 1280, H = 720, DEG = Math.PI / 180;
let worst = 0;
for (const v of [{ heading: 0, pitch: 0, fov: 75 }, { heading: 123, pitch: 8, fov: 90 }, { heading: 290, pitch: -12, fov: 60 }]) {
  const view = Object.assign({ lat: 30.7, lon: -99.2 }, v), old = sv.makeCamera(view, W, H);
  const cam = new THREE.PerspectiveCamera(60, W / H, 0.3, 1500); cam.rotation.order = 'YXZ';
  cam.position.set(0, 2.5, 0); cam.rotation.set(v.pitch * DEG, -v.heading * DEG, 0);
  cam.fov = 2 * Math.atan(Math.tan(v.fov * DEG / 2) / (W / H)) / DEG; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  for (const [x, y, z] of [[10, 30, 0], [-20, 40, 12], [5, -8, 3], [30, 5, 18]]) {
    const c = old.toCam(x, y, z); if (c.Z < 1) continue;
    const [px, py] = old.proj(c);
    const p = new THREE.Vector3(x, z, -y).project(cam);
    if (p.z > 1) continue;
    const qx = (p.x + 1) / 2 * W, qy = (1 - p.y) / 2 * H;
    worst = Math.max(worst, Math.hypot(px - qx, py - qy));
  }
}
if (worst > 0.5) { console.error('FAIL 3D camera differs from the calibrated 2D camera by', worst.toFixed(2), 'px'); process.exit(1); }
console.log('ok 3D camera matches the calibrated Street View camera');
