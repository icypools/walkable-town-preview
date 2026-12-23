// Ground heights from the public AWS "Terrarium" elevation tiles, smoothed so streets stay drivable.
export async function fetchTerrain(local, R) {
  const N = 64,
    S = R * 2.4,
    h = new Float32Array((N + 1) * (N + 1));
  try {
    const z = 14,
      n = 2 ** z,
      tiles = new Map();
    const tx = (lon) => ((lon + 180) / 360) * n,
      ty = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    const load = (x, y) => {
      const k = x + '/' + y;
      if (!tiles.has(k))
        tiles.set(
          k,
          (async () => {
            const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
            const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
            const c = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true });
            c.drawImage(b, 0, 0);
            return c.getImageData(0, 0, 256, 256).data;
          })(),
        );
      return tiles.get(k);
    };
    const pts = [];
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const q = local.toLatLon((i / N - 0.5) * S, (j / N - 0.5) * S);
        pts.push([tx(q.lon), ty(q.lat)]);
      }
    await Promise.all([...new Set(pts.map(([x, y]) => Math.floor(x) + '/' + Math.floor(y)))].map((k) => load(...k.split('/').map(Number))));
    for (let k = 0; k < pts.length; k++) {
      const [x, y] = pts[k],
        d = await load(Math.floor(x), Math.floor(y)),
        i = (Math.min(255, Math.floor((y % 1) * 256)) * 256 + Math.min(255, Math.floor((x % 1) * 256))) * 4;
      h[k] = d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
    }
  } catch (e) {
    console.warn('No terrain, using flat ground', e);
  }
  return makeTerrain(smooth(h, N, 3), N, S);
}
function smooth(h, N, passes) {
  for (let p = 0; p < passes; p++) {
    const o = h.slice();
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        let s = 0,
          w = 0;
        for (let b = -1; b <= 1; b++)
          for (let a = -1; a <= 1; a++) {
            const x = i + a,
              y = j + b;
            if (x < 0 || y < 0 || x > N || y > N) continue;
            const k = (2 - Math.abs(a)) * (2 - Math.abs(b));
            s += o[y * (N + 1) + x] * k;
            w += k;
          }
        h[j * (N + 1) + i] = s / w;
      }
  }
  return h;
}
export function makeTerrain(h, N, S) {
  const mid = h[(N / 2) * (N + 1) + N / 2] || 0;
  const at = (x, y) => {
    const u = Math.max(0, Math.min(N - 1e-3, (x / S + 0.5) * N)),
      v = Math.max(0, Math.min(N - 1e-3, (y / S + 0.5) * N)),
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      k = j * (N + 1) + i;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + N + 1] * (1 - a) + h[k + N + 2] * a) * b - mid;
  };
  return { at, h: Array.from(h, (v) => Math.round(v * 100) / 100), N, S };
}
export const flatTerrain = () => makeTerrain(new Float32Array(65 * 65), 64, 2000);
