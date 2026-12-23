// Repacks the CC0 Poly Haven textures for the web: <name>.webp (colour) and <name>_n.webp (normal xy + roughness in blue).
import sharp from 'sharp';
import fs from 'node:fs';
const [src, out] = process.argv.slice(2),
  man = JSON.parse(fs.readFileSync(src + '/manifest.json')),
  res = {};
for (const n of Object.keys(man)) {
  if (!fs.existsSync(`${src}/${n}_diff.jpg`)) continue;
  const S = 1024;
  await sharp(`${src}/${n}_diff.jpg`).resize(S, S).webp({ quality: 82 }).toFile(`${out}/${n}.webp`);
  const nor = await sharp(`${src}/${n}_nor.jpg`).resize(S, S).removeAlpha().raw().toBuffer(),
    ro = await sharp(`${src}/${n}_rough.jpg`).resize(S, S).greyscale().raw().toBuffer();
  for (let i = 0; i < S * S; i++) nor[i * 3 + 2] = ro[i];
  await sharp(nor, { raw: { width: S, height: S, channels: 3 } })
    .webp({ quality: 86 })
    .toFile(`${out}/${n}_n.webp`);
  const st = await sharp(`${src}/${n}_diff.jpg`).stats(); // mean colour, so tints can be relative
  res[n] = { size: man[n].size, mean: st.channels.slice(0, 3).map((c) => Math.round(c.mean)) };
}
fs.writeFileSync(out + '/manifest.json', JSON.stringify(res, null, 1));
console.log(Object.keys(res).length, JSON.stringify(res));
