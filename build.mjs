import { build } from 'esbuild';
import path from 'path';
await build({
  entryPoints: ['src3d/index.js'], bundle: true, format: 'iife', minify: true, target: 'chrome110', outfile: 'dist/scene3d.js', legalComments: 'none',
  alias: { postprocessing: path.resolve('src3d/stubs/postprocessing.js') }, // n8ao's optional second pass type: unused
});
console.log('built dist/scene3d.js');
