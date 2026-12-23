import { create } from './scene.js';
import { GLB, GLB_ERRORS, pickPaint } from './gltf.js';
globalThis.WN = Object.assign(globalThis.WN || {}, { scene3d: { create, GLB, GLB_ERRORS, pickPaint } });
