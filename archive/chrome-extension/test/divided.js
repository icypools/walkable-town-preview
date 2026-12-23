// Divided roads: a boulevard mapped as two one-way carriageways (like Stevens Creek Blvd) must be drawn as one
// boulevard with a grass median and one-way halves, not as two two-way roads side by side.
const { execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
const shots = [{ x: -30, y: 0, heading: 90, pitch: -30, fov: 100, style: 'mixed' }];
const log = execFileSync('node', [path.join(__dirname, 'render3d.js'), 'boulevard', JSON.stringify(shots)], { encoding: 'utf8', timeout: 600000 });
const m = /"divided":(\d+)/.exec(log);
if (!m || +m[1] < 2) { console.log('FAIL divided roads not paired:', log.slice(0, 300)); process.exit(1); }
const png = path.join(__dirname, 'out', 'boulevard-0.png');
console.log(`ok divided road: ${m[1]} carriageways paired into one boulevard (see ${path.relative(process.cwd(), png)})`);
