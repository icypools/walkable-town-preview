// Thin wrapper around Clipper: polygons are arrays of {x,y} meters, results carry holes.
import C from 'clipper-lib';
const S = 100,
  up = (p) => p.map((q) => ({ X: Math.round(q.x * S), Y: Math.round(q.y * S) })),
  down = (p) => p.map((q) => ({ x: q.X / S, y: q.Y / S }));
export const toC = (polys) => polys.map(up),
  fromC = (polys) => polys.map(down);
/** Buffer open lines ([{pts, d}]) and union them. Returns Clipper paths. */
export function bufferLines(items, join = C.JoinType.jtRound, end = C.EndType.etOpenRound) {
  const all = [];
  for (const { pts, d } of items) {
    const co = new C.ClipperOffset(3, 12),
      out = [];
    co.AddPath(up(pts), join, end);
    co.Execute(out, d * S);
    for (const p of out) all.push(p);
  }
  return union(all);
}
export function union(paths) {
  const c = new C.Clipper(),
    out = [];
  c.AddPaths(paths, C.PolyType.ptSubject, true);
  c.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return out;
}
export function op(kind, a, b) {
  const c = new C.Clipper(),
    out = [];
  if (a.length) c.AddPaths(a, C.PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, C.PolyType.ptClip, true);
  c.Execute(
    { diff: C.ClipType.ctDifference, and: C.ClipType.ctIntersection, or: C.ClipType.ctUnion }[kind],
    out,
    C.PolyFillType.pftNonZero,
    C.PolyFillType.pftNonZero,
  );
  return out;
}
export function offset(paths, d, round = true) {
  const co = new C.ClipperOffset(2, 12),
    out = [];
  co.AddPaths(paths, round ? C.JoinType.jtRound : C.JoinType.jtMiter, C.EndType.etClosedPolygon);
  co.Execute(out, d * S);
  return out;
}
export const fillet = (paths, r) => offset(offset(paths, r), -r); // rounds the inner corners of a street network
export const paint = union;
export const clean = (paths, d = 0.12) => C.Clipper.CleanPolygons(paths, d * S).filter((p) => p.length > 2);
/** Groups paths into {outer, holes} with outer rings counter-clockwise (in x-east, y-north). */
export function groups(paths) {
  const c = new C.Clipper(),
    tree = new C.PolyTree();
  c.AddPaths(paths, C.PolyType.ptSubject, true);
  c.Execute(C.ClipType.ctUnion, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  const out = [],
    walk = (n) => {
      for (const ch of n.Childs()) {
        if (!ch.IsHole()) out.push({ outer: down(ch.Contour()), holes: ch.Childs().map((h) => down(h.Contour())) });
        walk(ch);
      }
    };
  walk(tree);
  return out;
}
export function disk(c, r, n = 72) {
  return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((i / n) * 2 * Math.PI), y: c.y + r * Math.sin((i / n) * 2 * Math.PI) }));
}
