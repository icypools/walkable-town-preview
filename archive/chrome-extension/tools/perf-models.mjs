// Superseded: test/perf.js now waits for the models itself. This runs it the same way as before (models and photo
// textures loaded first). Usage: GPU=1 QUALITY=high node tools/perf-models.mjs [fixture]
import { execFileSync } from 'child_process';
console.log(execFileSync('node', ['test/perf.js', ...process.argv.slice(2)], { env: Object.assign({}, process.env, { MODELS: 'models', TEX: 'textures' }) }).toString().trim());
