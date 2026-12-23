"""Models the building and street parts in Blender and exports them as one GLB.

Run:  python tools/kit.py public/kit/kit.glb     (needs `pip install bpy`)

Axes while modeling: x = along the wall, -y = out of the wall, z = up (meters). In the app this becomes
x right, y up, +z out of the wall. Every part is one object; the app reads materials by name:
  paint  = tinted per building (window frames, doors, shopfronts)     stone = tinted with the trim colour
  glass  = window shader with rooms behind it                          others keep the colour below
"""
import bpy, bmesh, math, random, sys
from mathutils import Vector, Matrix

MATS = {  # base colour (linear-ish), roughness, metallic
    'paint': ((1, 1, 1), .5, 0), 'stone': ((1, 1, 1), .82, 0), 'glass': ((.05, .06, .07), .05, 0),
    'iron': ((.018, .018, .02), .45, .6), 'steel': ((.42, .43, .45), .38, .9), 'wood': ((.23, .12, .055), .6, 0),
    'woodgrey': ((.27, .23, .19), .75, 0), 'fabric': ((1, 1, 1), .92, 0), 'concrete': ((.46, .45, .43), .88, 0),
    'red': ((.42, .025, .02), .4, 0), 'yellow': ((.75, .42, .03), .45, 0), 'green': ((.03, .12, .06), .5, 0),
    'leaf': ((.055, .13, .03), .8, 0), 'soil': ((.05, .032, .02), .95, 0), 'lamp': ((1, .82, .55), .4, 0),
    'rubber': ((.02, .02, .02), .85, 0), 'white': ((.78, .78, .76), .5, 0), 'dark': ((.05, .05, .055), .7, 0),
    'water': ((.05, .12, .14), .04, 0), 'solar': ((.01, .016, .05), .12, .3), 'brick': ((.24, .085, .05), .88, 0),
    'blue': ((.04, .16, .36), .45, 0), 'terracotta': ((.42, .15, .07), .8, 0),
    'tin': ((.33, .33, .32), .55, .15), 'slate': ((.085, .095, .11), .7, 0), 'pale': ((.36, .43, .45), .12, .1),
    'signgreen': ((.004, .10, .045), .45, 0),
    'siglow_r': ((.9, .03, .02), .4, 0), 'siglow_g': ((.03, .7, .25), .4, 0),
}
ORDER = list(MATS)


class Part:
    def __init__(self, name):
        self.name, self.bm = name, bmesh.new()

    def _mat(self, faces, mat, smooth=False):
        i = ORDER.index(mat)
        for f in faces:
            f.material_index, f.smooth = i, smooth

    def box(self, x0, x1, y0, y1, z0, z1, mat, bevel=0, seg=1):
        m = Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal((abs(x1 - x0), abs(y1 - y0), abs(z1 - z0), 1))
        r = bmesh.ops.create_cube(self.bm, size=1, matrix=m)
        fs = {f for v in r['verts'] for f in v.link_faces}
        self._mat(fs, mat)
        if bevel:
            es = list({e for v in r['verts'] for e in v.link_edges})
            b = bmesh.ops.bevel(self.bm, geom=es, offset=bevel, segments=seg, affect='EDGES', profile=.5, clamp_overlap=True)
            self._mat(b['faces'], mat, seg > 1)
        return self

    def prof(self, pts, x0, x1, mat, cap=True):
        """Extrudes a (y, z) outline along x."""
        a = [self.bm.verts.new((x0, y, z)) for y, z in pts]
        b = [self.bm.verts.new((x1, y, z)) for y, z in pts]
        n, fs = len(pts), []
        for i in range(n):
            j = (i + 1) % n
            fs.append(self.bm.faces.new((a[i], a[j], b[j], b[i])))
        if cap:
            fs += [self.bm.faces.new(a[::-1]), self.bm.faces.new(b)]
        self._mat(fs, mat)
        bmesh.ops.recalc_face_normals(self.bm, faces=fs)
        return self

    def poly(self, pts, y0, y1, mat):
        """Extrudes an (x, z) outline in depth (y)."""
        a = [self.bm.verts.new((x, y0, z)) for x, z in pts]
        b = [self.bm.verts.new((x, y1, z)) for x, z in pts]
        n = len(pts)
        fs = [self.bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i])) for i in range(n)]
        fs += [self.bm.faces.new(a[::-1]), self.bm.faces.new(b)]
        self._mat(fs, mat)
        bmesh.ops.recalc_face_normals(self.bm, faces=fs)
        return self

    def lathe(self, prof, mat, x=0, y=0, seg=16, smooth=True):
        """Spins an (r, z) outline around a vertical axis."""
        rings = []
        for r, z in prof:
            rings.append([self.bm.verts.new((x + max(r, 1e-4) * math.cos(2 * math.pi * k / seg), y + max(r, 1e-4) * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)])
        fs = []
        for a, b in zip(rings, rings[1:]):
            for k in range(seg):
                fs.append(self.bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k])))
        self._mat(fs, mat, smooth)
        bmesh.ops.recalc_face_normals(self.bm, faces=fs)
        return self

    def tube(self, path, r, mat, seg=6, closed=False):
        P = [Vector(p) for p in path]
        n, rings = len(P), []
        for i, p in enumerate(P):
            a, b = P[(i - 1) % n] if closed or i else p, P[(i + 1) % n] if closed or i < n - 1 else p
            t = (b - a).normalized()
            up = Vector((0, 0, 1)) if abs(t.z) < .95 else Vector((1, 0, 0))
            u = t.cross(up).normalized()
            v = t.cross(u)
            rings.append([self.bm.verts.new(p + (u * math.cos(2 * math.pi * k / seg) + v * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)])
        fs = []
        for i in range(n if closed else n - 1):
            a, b = rings[i], rings[(i + 1) % n]
            for k in range(seg):
                fs.append(self.bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k])))
        if not closed:
            fs += [self.bm.faces.new(rings[0][::-1]), self.bm.faces.new(rings[-1])]
        self._mat(fs, mat, seg > 4)
        bmesh.ops.recalc_face_normals(self.bm, faces=fs)
        return self

    def pane(self, x0, x1, z0, z1, y, mat='glass'):
        """A flat rectangle facing out (-y)."""
        v = [self.bm.verts.new(p) for p in ((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))]
        f = self.bm.faces.new(v)
        self._mat([f], mat)
        return self

    def sphere(self, c, r, mat, sub=2, squash=1, noise=0, rnd=random):
        res = bmesh.ops.create_icosphere(self.bm, subdivisions=sub, radius=r)
        for v in res['verts']:
            k = 1 + (rnd.random() - .5) * noise
            v.co = Vector((v.co.x * k + c[0], v.co.y * k + c[1], v.co.z * k * squash + c[2]))
        self._mat({f for v in res['verts'] for f in v.link_faces}, mat, True)
        return self

    def frame(self, x0, x1, z0, z1, y0, y1, t, mat, bevel=0, bottom=True):
        self.box(x0, x0 + t, y0, y1, z0, z1, mat, bevel).box(x1 - t, x1, y0, y1, z0, z1, mat, bevel)
        self.box(x0 + t, x1 - t, y0, y1, z1 - t, z1, mat, bevel)
        if bottom:
            self.box(x0 + t, x1 - t, y0, y1, z0, z0 + t, mat, bevel)
        return self

    def done(self):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for n in ORDER:
            me.materials.append(bpy.data.materials[n])
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for n, (c, r, m) in MATS.items():
        mt = bpy.data.materials.new(n)
        mt.use_nodes = True
        b = next(x for x in mt.node_tree.nodes if x.type == 'BSDF_PRINCIPLED')
        b.inputs['Base Color'].default_value = (*c, 1)
        b.inputs['Roughness'].default_value, b.inputs['Metallic'].default_value = r, m


# ---------------------------------------------------------------- windows (origin: bottom centre of the opening)
def sash(p, x0, x1, z0, z1, y, mat='paint', cols=1, rows=1, t=.05, d=.045, bar=.02):
    p.frame(x0, x1, z0, z1, y - d, y, t, mat)
    for c in range(1, cols):
        x = x0 + t + (x1 - x0 - 2 * t) * c / cols
        p.box(x - bar / 2, x + bar / 2, y - d + .008, y - .004, z0 + t, z1 - t, mat)
    for r in range(1, rows):
        z = z0 + t + (z1 - z0 - 2 * t) * r / rows
        p.box(x0 + t, x1 - t, y - d + .009, y - .005, z - bar / 2, z + bar / 2, mat)
    p.pane(x0 + t * .5, x1 - t * .5, z0 + t * .5, z1 - t * .5, y - .012)


def sill(p, w, d=.08, h=.11, over=.09, mat='stone'):
    p.prof([(.16, 0), (-d, -.025), (-d, -h + .02), (-d + .025, -h), (.02, -h), (.02, -h)][:5] + [(.16, -h)], -w / 2 - over, w / 2 + over, mat)


def lintel(p, w, H, h=.2, d=.025, over=.12, key=False):
    p.box(-w / 2 - over, w / 2 + over, -d, .1, H, H + h, 'stone', .008)
    if key:
        p.poly([(-.08, H - .01), (.08, H - .01), (.12, H + h + .06), (-.12, H + h + .06)], -d - .035, .05, 'stone')


def double_hung(p, w, H, y=.14, cols=1, rows=1, mat='paint'):
    m = H * .5
    p.frame(-w / 2, w / 2, 0, H, y - .055, y + .05, .055, mat)
    sash(p, -w / 2 + .05, w / 2 - .05, m - .025, H - .05, y - .012, mat, cols, rows, .042)
    sash(p, -w / 2 + .05, w / 2 - .05, .05, m + .025, y + .034, mat, cols, rows, .042)


def windows():
    W, H = 1.05, 1.75
    p = Part('win_hung'); double_hung(p, W, H); sill(p, W); lintel(p, W, H); p.done()
    p = Part('win_six'); double_hung(p, W, H, cols=3, rows=2); sill(p, W); lintel(p, W, H, .22, .03, .1, True); p.done()

    p = Part('win_hood'); double_hung(p, W, H + .1); sill(p, W, .11, .13, .13)
    # arched hood moulding on two brackets
    n, pts, inn = 12, [], []
    for k in range(n + 1):
        a = math.pi * k / n
        pts.append(((W / 2 + .2) * math.cos(a), H + .12 + .34 * math.sin(a)))
        inn.append(((W / 2 + .04) * math.cos(a), H + .1 + .2 * math.sin(a)))
    p.poly(pts + inn[::-1], -.13, .02, 'stone')
    p.poly([(W / 2 + .04, H + .1), *[(x, z) for x, z in inn[1:-1]], (-W / 2 - .04, H + .1)], -.03, .05, 'stone')
    p.box(-W / 2 - .2, -W / 2 - .02, -.11, .02, H - .12, H + .12, 'stone', .015).box(W / 2 + .02, W / 2 + .2, -.11, .02, H - .12, H + .12, 'stone', .015)
    p.poly([(-.09, H + .22), (.09, H + .22), (.13, H + .54), (-.13, H + .54)], -.18, .02, 'stone')
    p.done()

    # Parisian casement behind an iron balconet
    w, h = 1.15, 2.35
    p = Part('win_french')
    p.frame(-w / 2, w / 2, 0, h, .1, .2, .06, 'paint')
    sash(p, -w / 2 + .05, -.005, .05, h - .05, .15, 'paint', 1, 4, .06)
    sash(p, .005, w / 2 - .05, .05, h - .05, .15, 'paint', 1, 4, .06)
    for s in (-1, 1):
        x = s * (w / 2 + .11)
        p.box(x - .11, x + .11, -.05, .06, 0, h + .02, 'stone', .012)
    p.box(-w / 2 - .22, w / 2 + .22, -.07, .06, h + .02, h + .24, 'stone', .012)
    p.prof([(.05, h + .24), (-.1, h + .24), (-.2, h + .32), (-.22, h + .37), (.05, h + .4)], -w / 2 - .3, w / 2 + .3, 'stone')
    p.box(-w / 2 - .2, w / 2 + .2, -.2, .16, -.12, 0, 'stone', .015)
    for z in (.1, .86, .98):
        p.box(-w / 2 - .12, w / 2 + .12, -.17, -.145, z, z + .022, 'iron')
    N = 9
    for k in range(N + 1):
        x = -w / 2 - .1 + (w + .2) * k / N
        p.box(x - .007, x + .007, -.164, -.15, 0, .98, 'iron')
        if k < N:
            cx, r = x + (w + .2) / N / 2, .055
            p.tube([(cx + r * math.cos(a), -.157, .48 + 2.6 * r * math.sin(a)) for a in [2 * math.pi * q / 10 for q in range(10)]], .006, 'iron', 4, True)
    p.done()

    # Chicago window: fixed centre, two sashes
    w, h = 2.7, 1.8
    p = Part('win_chicago')
    p.frame(-w / 2, w / 2, 0, h, .1, .2, .06, 'paint')
    for x in (-.72, .72):
        p.box(x - .05, x + .05, .08, .2, .06, h - .06, 'paint', .008)
    sash(p, -.67, .67, .05, h - .05, .15)
    for a, b in ((-w / 2 + .05, -.77), (.77, w / 2 - .05)):
        sash(p, a, b, .05, h / 2 + .02, .175); sash(p, a, b, h / 2 - .02, h - .05, .13)
    sill(p, w); lintel(p, w, h, .24, .03, .14); p.done()

    p = Part('win_modern'); w, h = 2.0, 1.95
    p.frame(-w / 2, w / 2, 0, h, .06, .2, .05, 'paint')
    p.box(-.38, -.33, .07, .2, .05, h - .05, 'paint')
    sash(p, -w / 2 + .04, -.37, .04, h - .04, .15, t=.045); sash(p, -.34, w / 2 - .04, .55, h - .04, .16, t=.03); sash(p, -.34, w / 2 - .04, .04, .56, .16, t=.03)
    p.box(-w / 2 - .02, w / 2 + .02, -.05, .1, -.04, 0, 'paint'); p.done()

    p = Part('win_tall'); w, h = 1.0, 2.3
    p.frame(-w / 2, w / 2, 0, h, .06, .2, .05, 'paint')
    sash(p, -w / 2 + .04, w / 2 - .04, .6, h - .04, .15, t=.035); sash(p, -w / 2 + .04, w / 2 - .04, .04, .61, .15, t=.035)
    p.box(-w / 2 - .02, w / 2 + .02, -.05, .1, -.04, 0, 'paint'); p.done()

    p = Part('win_loft'); w, h = 2.4, 2.25
    p.frame(-w / 2, w / 2, 0, h, .12, .2, .045, 'paint')
    sash(p, -w / 2 + .03, w / 2 - .03, .03, h - .03, .17, 'paint', 5, 4, .04, .05, .03)
    for x in (-w / 2 + .5, w / 2 - .5):
        p.box(x - .02, x + .02, .11, .16, .05, h - .05, 'paint')
    sill(p, w, .07, .12); lintel(p, w, h, .26, .02, .16); p.done()

    p = Part('win_shutter'); double_hung(p, W, H, cols=2, rows=2, mat='stone'); sill(p, W)
    for s in (-1, 1):
        cx = s * (W / 2 + .27)
        p.frame(cx - .24, cx + .24, 0, H, -.045, -.005, .045, 'paint')
        p.box(cx - .2, cx + .2, -.04, -.006, H / 2 - .03, H / 2 + .03, 'paint')
        for z0, z1 in ((.05, H / 2 - .03), (H / 2 + .03, H - .05)):
            k = int((z1 - z0) / .085)
            for q in range(k):
                z = z0 + (z1 - z0) * (q + .5) / k
                p.prof([(-.036, z - .035), (-.01, z + .03), (-.004, z + .03), (-.03, z - .035)], cx - .2, cx + .2, 'paint', False)
    p.done()

    # modern balcony: glass door, slab and picket railing
    p = Part('win_balcony'); w, h = 2.5, 2.4
    p.frame(-w / 2, w / 2, 0, h, .06, .2, .05, 'paint')
    sash(p, -w / 2 + .04, .02, .03, h - .04, .13, t=.06); sash(p, -.02, w / 2 - .04, .03, h - .04, .17, t=.06)
    D, bw = 1.35, 3.2
    p.box(-bw / 2, bw / 2, -D, .05, -.2, -.02, 'concrete', .012)
    p.box(-bw / 2, bw / 2, -D + .02, -D + .06, 1.02, 1.06, 'iron').box(-bw / 2, bw / 2, -D + .025, -D + .055, .06, .09, 'iron')
    for s in (-1, 1):
        p.box(s * bw / 2 - .04 * (s > 0), s * bw / 2 + .04 * (s < 0), -D + .03, 0, 1.02, 1.06, 'iron').box(s * bw / 2 - .03 * (s > 0), s * bw / 2 + .03 * (s < 0), -D + .03, 0, .06, .09, 'iron')
        for k in range(10):
            y = -D + .06 + k * .13
            p.box(s * (bw / 2 - .02) - .007, s * (bw / 2 - .02) + .007, y, y + .014, .08, 1.03, 'iron')
    for k in range(26):
        x = -bw / 2 + .03 + (bw - .06) * k / 25
        p.box(x - .007, x + .007, -D + .033, -D + .047, .08, 1.03, 'iron')
    p.box(-1.35, -.95, -.95, -.55, .38, .42, 'wood', .008)  # little chair and plant so balconies look lived in
    p.box(-1.35, -.95, -.56, -.52, .42, .82, 'wood', .008)
    for a, b in ((-1.33, -.92), (-1.0, -.92), (-1.33, -.58), (-1.0, -.58)):
        p.box(a, a + .03, b, b + .03, -.02, .38, 'wood')
    p.lathe([(.0, -.02), (.13, -.02), (.18, .3), (.15, .3), (.14, .27), (0, .27)], 'terracotta', 1.2, -.9, 10)
    rnd = random.Random(3)
    for k in range(5):
        p.sphere((1.2 + rnd.uniform(-.1, .1), -.9 + rnd.uniform(-.1, .1), .42 + rnd.uniform(0, .35)), .15, 'leaf', 1, 1, .5, rnd)
    p.done()

    # small attic / basement and dormer
    p = Part('win_small'); w, h = .9, .75
    p.frame(-w / 2, w / 2, 0, h, .08, .18, .05, 'paint'); sash(p, -w / 2 + .04, w / 2 - .04, .04, h - .04, .15, 'paint', 2, 1); sill(p, w, .05, .08); p.done()

    p = Part('dormer'); w, h = 1.0, 1.55   # origin: bottom centre, projects back 1.6 m into the roof
    p.box(-w / 2 - .16, -w / 2, -.02, 1.6, 0, h, 'stone', .01).box(w / 2, w / 2 + .16, -.02, 1.6, 0, h, 'stone', .01)
    p.box(-w / 2, w / 2, .15, 1.6, 0, .05, 'stone')
    sash(p, -w / 2, -.004, .05, h, .1, 'paint', 1, 3, .05); sash(p, .004, w / 2, .05, h, .1, 'paint', 1, 3, .05)
    n = 8
    arc = [((w / 2 + .24) * math.cos(math.pi * k / n), h + .32 * math.sin(math.pi * k / n)) for k in range(n + 1)]
    p.poly(arc + [(-w / 2 - .24, h - .08), (w / 2 + .24, h - .08)], -.12, 1.7, 'dark')
    p.poly([(x * .84, z * 1 if k in (0, n) else h + (z - h) * .72) for k, (x, z) in enumerate(arc)], -.14, -.05, 'stone')
    p.done()


# ---------------------------------------------------------------- shopfronts (3.2 m bay, 3.9 m high)
def shops():
    B, H = 3.2, 3.9
    def base(p, door=False):
        w = B / 2
        for s in (-1, 1):   # panelled pilasters with plinth and capital
            x = s * (w - .14)
            p.box(x - .14, x + .14, -.1, .15, 0, 3.05, 'paint', .01)
            p.box(x - .165, x + .165, -.14, .1, 0, .28, 'paint', .015)
            p.box(x - .085, x + .085, -.115, -.09, .42, 2.75, 'paint', .01)
            p.prof([(.1, 2.95), (-.12, 2.95), (-.18, 3.07), (-.18, 3.12), (.1, 3.12)], x - .18, x + .18, 'paint')
        p.box(-w, w, -.09, .15, 3.12, 3.68, 'paint', .01)            # sign band
        p.prof([(.12, 3.66), (-.1, 3.66), (-.15, 3.72), (-.3, 3.78), (-.34, 3.84), (-.34, 3.89), (.12, 3.93)], -w, w, 'paint')
    p = Part('shop_window'); base(p); w = B / 2 - .28
    p.box(-w, w, -.05, .15, 0, .12, 'stone').box(-w, w, -.02, .15, .12, .62, 'paint')
    for a, b in ((-w + .08, -.05), (.05, w - .08)):
        p.frame(a, b, .18, .56, -.045, -.01, .045, 'paint', .008)
    p.prof([(.15, .62), (-.06, .62), (-.08, .66), (-.02, .7), (.15, .7)], -w, w, 'paint')
    p.frame(-w, w, .69, 3.1, .0, .1, .055, 'paint', .006)
    p.box(-w, w, -.02, .1, 2.42, 2.5, 'paint', .006)
    p.box(-.02, .02, .02, .08, .74, 2.42, 'paint')
    for k in (-1, 0, 1):
        p.box(k * w * .5 - .015, k * w * .5 + .015, .02, .08, 2.5, 3.05, 'paint')
    p.pane(-w, w, .7, 3.08, .06); p.done()

    p = Part('shop_door'); base(p); d = .75  # recessed entrance
    p.box(-w, w, -.02, d, -.02, .03, 'stone')
    for s in (-1, 1):
        a, b = s * w, s * .56
        # splayed side window
        for z0, z1, m in ((.0, .6, 'paint'), (2.42, 2.5, 'paint')):
            vs = [(a, .02), (b, d - .05), (b, d + .02), (a, .1)]
            lo = [p.bm.verts.new((x, y, z0)) for x, y in vs]; hi = [p.bm.verts.new((x, y, z1)) for x, y in vs]
            fs = [p.bm.faces.new((lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i])) for i in range(4)] + [p.bm.faces.new(lo[::-1]), p.bm.faces.new(hi)]
            p._mat(fs, m); bmesh.ops.recalc_face_normals(p.bm, faces=fs)
        q = [(a, .06, .6), (b, d - .02, .6), (b, d - .02, 2.42), (a, .06, 2.42)]
        f = p.bm.faces.new([p.bm.verts.new(v) for v in (q if s < 0 else q[::-1])]); p._mat([f], 'glass')
        p.box(b - .03, b + .03, d - .06, d + .04, 0, 2.5, 'paint')
    p.box(-w, w, .0, d + .1, 2.5, 2.56, 'paint')
    p.frame(-w, w, 2.5, 3.1, .0, .1, .05, 'paint'); p.pane(-w, w, 2.5, 3.1, .06)
    p.frame(-.53, .53, 0, 2.42, d - .04, d + .02, .11, 'paint', .01); p.box(-.42, .42, d - .035, d + .01, .11, .5, 'paint', .01)
    p.pane(-.45, .45, .5, 2.35, d - .012); p.tube([(.36, d - .05, .95), (.36, d - .1, .97), (.36, d - .1, 1.33), (.36, d - .05, 1.35)], .012, 'steel', 6)
    p.box(-.5, .5, d - .5, d - .05, .03, .036, 'rubber'); p.done()

    p = Part('shop_modern'); w = B / 2
    p.frame(-w + .03, w - .03, 0, 3.55, .02, .14, .06, 'paint'); p.box(-w, w, -.02, .14, 0, .14, 'stone')
    p.box(-w + .03, w - .03, .0, .12, 2.75, 2.81, 'paint'); p.box(-.025, .025, .0, .12, .14, 3.5, 'paint'); p.pane(-w + .05, w - .05, .1, 3.5, .08)
    p.box(-w, w, -.04, .14, 3.55, 3.9, 'paint', .008); p.done()

    p = Part('shop_moddoor'); p.frame(-w + .03, w - .03, 0, 3.55, .02, .14, .06, 'paint', bottom=False); p.box(-w + .03, w - .03, .0, .12, 2.55, 2.61, 'paint')
    p.box(-w, w, -.04, .14, 3.55, 3.9, 'paint', .008); p.pane(-w + .05, w - .05, .02, 3.5, .08)
    for x in (-.95, .95):
        p.box(x - .03, x + .03, .0, .12, 0, 3.5, 'paint')
    for s in (-1, 1):
        p.frame(s * .47 - .45, s * .47 + .45, .02, 2.54, .02, .07, .07, 'paint'); p.tube([(s * .1, .0, .8), (s * .1, -.05, .82), (s * .1, -.05, 1.6), (s * .1, .0, 1.62)], .014, 'steel', 6)
    p.box(-1.3, 1.3, -1.1, .05, 2.62, 2.72, 'paint', .01); p.done()   # slim canopy

    p = Part('awning'); w = 1.5   # fabric awning with scalloped valance and arms
    nseg = 12
    for k in range(nseg):
        a, b = -w + 2 * w * k / nseg, -w + 2 * w * (k + 1) / nseg
        m = 'fabric' if k % 2 == 0 else 'white'
        v = [p.bm.verts.new(q) for q in ((a, -1.15, 2.55), (b, -1.15, 2.55), (b, -.02, 3.1), (a, -.02, 3.1))]
        fs = [p.bm.faces.new(v)]
        mid = (a + b) / 2
        v2 = [p.bm.verts.new(q) for q in ((a, -1.15, 2.55), (a, -1.16, 2.38), ((a + mid) / 2, -1.16, 2.33), (mid, -1.16, 2.315), ((b + mid) / 2, -1.16, 2.33), (b, -1.16, 2.38), (b, -1.15, 2.55))]
        fs.append(p.bm.faces.new(v2)); p._mat(fs, m)
        for f in fs:
            f.normal_update()
    for s in (-1, 1):
        v = [p.bm.verts.new(q) for q in ((s * w, -1.15, 2.55), (s * w, -1.16, 2.38), (s * w, -.02, 2.75), (s * w, -.02, 3.1))]
        p._mat([p.bm.faces.new(v)], 'fabric'); p.tube([(s * w, -1.14, 2.5), (s * w, -.02, 2.7)], .012, 'steel', 5)
    p.done()

    p = Part('awning_flat'); p.box(-1.5, 1.5, -1.3, .0, 2.78, 2.9, 'paint', .01)   # steel canopy on rods
    for x in (-1.3, 1.3):
        p.tube([(x, -1.15, 2.9), (x, 0, 3.5)], .012, 'iron', 5)
    p.done()

    p = Part('blade_sign'); p.tube([(0, 0, .62), (0, -.95, .62)], .015, 'iron', 6); p.tube([(0, 0, .95), (0, -.8, .63)], .008, 'iron', 5)
    p.box(-.03, .03, -.9, -.2, 0, .55, 'paint', .01).box(-.04, .04, -.86, -.24, .04, .51, 'stone', .006); p.done()
    p = Part('goose_lamp'); p.tube([(0, 0, 0), (0, -.12, .1), (0, -.3, .13), (0, -.45, .08), (0, -.5, 0)], .012, 'iron', 6); p.lathe([(.02, 0), (.05, -.02), (.13, -.12), (.125, -.12), (.03, -.03)], 'iron', 0, -.5, 12); p.lathe([(0, -.05), (.05, -.08), (0, -.12)], 'lamp', 0, -.5, 8); p.done()


# ---------------------------------------------------------------- doors, stoops, porches, bays
def doors():
    def leaf(p, w, h, y, glass=True):
        p.frame(-w / 2, w / 2, 0, h, y - .02, y + .03, .11, 'paint', .006)
        p.box(-w / 2 + .1, w / 2 - .1, y, y + .02, .1, h - .1, 'paint')
        for z0, z1 in ((.18, .85), (1.0, h - .16)):
            if glass and z0 > .5:
                p.pane(-w / 2 + .11, w / 2 - .11, z0 - .05, z1, y - .004)
            else:
                p.box(-w / 2 + .16, w / 2 - .16, y - .015, y + .01, z0, z1, 'paint', .012)
        p.box(-w / 2 + .1, w / 2 - .1, y - .018, y + .02, .88, .97, 'paint')
        p.sphere((w / 2 - .07, y - .06, 1.0), .03, 'steel', 1)
    p = Part('door_plain'); w, h = 1.1, 2.15
    p.frame(-w / 2, w / 2, 0, 2.55, .04, .16, .06, 'paint', bottom=False); leaf(p, w - .12, h, .1); p.box(-w / 2, w / 2, .04, .14, h, h + .06, 'paint'); p.pane(-w / 2 + .06, w / 2 - .06, h + .06, 2.5, .1)
    p.box(-w / 2 - .1, w / 2 + .1, -.35, .12, -.15, 0, 'stone', .012); lintel(p, w, 2.55, .24, .04, .16, True); p.done()

    p = Part('door_grand')   # columns and entablature
    p.frame(-.62, .62, 0, 2.7, .04, .16, .06, 'paint', bottom=False); leaf(p, 1.1, 2.2, .1); p.box(-.6, .6, .04, .14, 2.2, 2.27, 'paint'); p.pane(-.56, .56, 2.27, 2.65, .1)
    for s in (-1, 1):
        p.box(s * .82 - .16, s * .82 + .16, -.34, 0, 0, .16, 'stone', .012)
        p.lathe([(.13, .16), (.14, .2), (.115, .26), (.115, 1.2), (.1, 2.45), (.12, 2.5), (.14, 2.56)], 'stone', s * .82, -.17, 14)
        p.box(s * .82 - .16, s * .82 + .16, -.34, .0, 2.56, 2.64, 'stone', .008)
    p.box(-1.02, 1.02, -.34, .05, 2.64, 2.95, 'stone', .01); p.prof([(.05, 2.95), (-.36, 2.95), (-.46, 3.04), (-.48, 3.1), (.05, 3.14)], -1.12, 1.12, 'stone')
    p.poly([(-1.1, 3.1), (1.1, 3.1), (0, 3.55)], -.4, .05, 'stone'); p.done()

    p = Part('stoop'); N, r, t = 7, .17, .29   # 1.19 m up; origin at the wall, ground level
    for k in range(N):
        d = (N - k) * t + .95
        p.box(-.85, .85, -d, 0, k * r, (k + 1) * r - .035, 'stone'); p.box(-.88, .88, -d - .03, 0, (k + 1) * r - .035, (k + 1) * r, 'stone', .01)
    for s in (-1, 1):
        x = s * .94
        top = [(-.02, 0), (-.02, N * r + .25), (-.95, N * r + .25), (-.95 - N * t, .42), (-.95 - N * t - .25, .42), (-.95 - N * t - .25, 0)]
        p.prof([(y, z) for y, z in top], x - .1, x + .1, 'stone')
        P0, P1, P2 = (x, -.05, N * r + 1.0), (x, -.95, N * r + 1.0), (x, -.95 - N * t, 1.15)
        p.tube([P0, P1, P2], .022, 'iron', 6)
        for q in range(15):
            y = -.08 - (.87 + N * t) * q / 14
            zt = N * r + 1.0 if y > -.95 else N * r + 1.0 + (y + .95) / (N * t) * (N * r + 1.0 - 1.15)
            zb = N * r + .25 if y > -.95 else N * r + .25 + (y + .95) / (N * t) * (N * r + .25 - .42)
            p.box(x - .008, x + .008, y - .008, y + .008, zb, zt, 'iron')
        p.lathe([(.07, .42), (.07, .5), (.045, .56), (.045, 1.2), (.075, 1.26), (.0, 1.4)], 'iron', x, -.95 - N * t - .12, 10)
    p.done()

    p = Part('porch')   # 1 m wide slice is wrong for porches, so this is a full 4 m porch, 0.6 m floor
    w, D = 2.0, 2.0
    p.box(-w, w, -D, 0, .42, .6, 'woodgrey', .01).box(-w + .05, w - .05, -D + .06, 0, 0, .42, 'stone')
    for k in range(3):
        p.box(-.7, .7, -D - .3 * (3 - k), -D, k * .15, (k + 1) * .15, 'stone', .01)
    for x in (-w + .12, -.8, .8, w - .12):
        p.box(x - .11, x + .11, -D + .03, -D + .25, .6, .8, 'paint', .01); p.box(x - .08, x + .08, -D + .06, -D + .22, .8, 2.85, 'paint', .012); p.box(x - .12, x + .12, -D + .02, -D + .26, 2.85, 2.97, 'paint', .01)
    for a, b in ((-w + .2, -.88), (.88, w - .2)):
        p.box(a, b, -D + .1, -D + .17, 1.4, 1.46, 'paint').box(a, b, -D + .11, -D + .16, .72, .77, 'paint')
        n = int((b - a) / .11)
        for k in range(n):
            x = a + (b - a) * (k + .5) / n
            p.box(x - .016, x + .016, -D + .12, -D + .15, .76, 1.41, 'paint')
    p.box(-w - .05, w + .05, -D - .02, -D + .3, 2.97, 3.2, 'paint', .01)
    p.prof([(-D - .3, 3.2), (-D - .3, 3.28), (0, 3.95), (0, 3.2)], -w - .25, w + .25, 'dark'); p.done()

    p = Part('bay')    # one storey of a three-sided bay window, 3.3 m high; stack them
    w, d, H = 1.25, .8, 3.3
    out = [(-w, 0), (-w + .5, -d), (w - .5, -d), (w, 0)]
    for (xa, ya), (xb, yb) in zip(out, out[1:]):
        L = math.hypot(xb - xa, yb - ya); a = math.atan2(yb - ya, xb - xa)
        q = Part('tmp'); hw = L / 2
        q.box(-hw, hw, 0, .12, 0, .8, 'paint').box(-hw, hw, 0, .12, 2.65, H, 'paint'); q.box(-hw, -hw + .14, 0, .12, .8, 2.65, 'paint').box(hw - .14, hw, 0, .12, .8, 2.65, 'paint')
        q.frame(-hw + .18, hw - .18, .14, .66, -.02, .01, .04, 'paint', .006)
        n0 = Part('t2'); double_hung(n0, L - .28, 1.85, .08)
        me = bpy.data.meshes.new('t'); n0.bm.to_mesh(me); n0.bm.free()
        bmesh.ops.translate(q.bm, verts=[], vec=(0, 0, 0)); k = len(q.bm.verts); q.bm.from_mesh(me); q.bm.verts.ensure_lookup_table()
        for v in q.bm.verts[k:]:
            v.co.z += .8
        M = Matrix.Translation(((xa + xb) / 2, (ya + yb) / 2, 0)) @ Matrix.Rotation(a, 4, 'Z')
        q.bm.transform(M); me2 = bpy.data.meshes.new('t'); q.bm.to_mesh(me2); q.bm.free(); p.bm.from_mesh(me2)
    for z0, z1, e in ((.7, .8, .05), (2.65, 2.78, .05), (H - .22, H, .1), (0, .1, .06)):
        lo = [p.bm.verts.new((x * (1 + e / w), y * (1 + e / d), z0)) for x, y in out]; hi = [p.bm.verts.new((x * (1 + e / w), y * (1 + e / d), z1)) for x, y in out]
        fs = [p.bm.faces.new((lo[i], lo[i + 1], hi[i + 1], hi[i])) for i in range(3)] + [p.bm.faces.new(hi), p.bm.faces.new(lo[::-1])]
        p._mat(fs, 'paint'); bmesh.ops.recalc_face_normals(p.bm, faces=fs)
    p.done()

    p = Part('fire_escape'); w, D, H = 2.6, .95, 3.3    # one storey
    for y in (-D, -D * .66, -D * .33, -.05):
        p.box(-w / 2, w / 2, y, y + .05, 0, .05, 'iron')
    for k in range(27):
        x = -w / 2 + w * k / 26
        if not -.95 < x < -.2:
            p.box(x - .01, x + .01, -D, 0, .05, .065, 'iron')
    for z in (.5, .95):
        p.box(-w / 2, w / 2, -D, -D + .025, z, z + .025, 'iron')
        for s in (-1, 1):
            p.box(s * w / 2 - .012, s * w / 2 + .012, -D, 0, z, z + .025, 'iron')
    for k in range(14):
        x = -w / 2 + w * k / 13
        p.box(x - .008, x + .008, -D + .004, -D + .02, .05, .95, 'iron')
    for s in (-1, 1):
        a = (s * .32, -.32 * 1 - .1)
        p.tube([(-.9 if s < 0 else -.9, a[1] + (.0 if s > 0 else -.34), H), (.95, a[1] + (.0 if s > 0 else -.34), .05)], .018, 'iron', 4)
        p.tube([(s * w / 2 * .92, 0, -.55), (s * w / 2 * .92, -D, 0)], .018, 'iron', 4)
    for k in range(11):
        t = (k + .5) / 11
        p.box(-.9 + 1.85 * t - .09, -.9 + 1.85 * t + .09, -.76, -.42, H - (H - .05) * t - .01, H - (H - .05) * t + .01, 'iron')
    p.done()


# ---------------------------------------------------------------- cornices and edges (1 m long, origin at the wall top)
def cornices():
    p = Part('cor_bracket')   # Italianate, pressed-metal
    p.box(-.5, .5, -.06, .1, -.95, -.86, 'stone'); p.box(-.5, .5, -.04, .1, -.86, -.3, 'stone')
    p.prof([(.1, -.3), (-.1, -.3), (-.14, -.24), (-.5, -.2), (-.56, -.1), (-.62, -.06), (-.62, 0), (.1, .06)], -.5, .5, 'stone', False)
    p.prof([(0, -.86), (-.1, -.84), (-.13, -.7), (-.2, -.55), (-.4, -.42), (-.48, -.3), (-.48, -.21), (0, -.21)], -.09, .09, 'stone')
    p.box(-.4, -.17, -.06, -.03, -.76, -.4, 'stone', .012).box(.17, .4, -.06, -.03, -.76, -.4, 'stone', .012)
    for k in range(6):
        x = -.5 + (k + .5) / 6
        p.box(x - .04, x + .04, -.2, -.05, -.3, -.22, 'stone')
    p.done()
    p = Part('cor_dentil')
    p.box(-.5, .5, -.05, .1, -.75, -.68, 'stone'); p.box(-.5, .5, -.03, .1, -.68, -.36, 'stone')
    for k in range(5):
        x = -.5 + (k + .5) / 5
        p.box(x - .055, x + .055, -.13, 0, -.36, -.23, 'stone')
    p.prof([(.1, -.36), (-.05, -.36), (-.05, -.22), (-.18, -.2), (-.38, -.18), (-.4, -.1), (-.46, -.04), (-.48, 0), (.1, .05)], -.5, .5, 'stone', False); p.done()
    p = Part('cor_cap'); p.prof([(.36, .0), (-.06, .0), (-.08, .03), (-.08, .1), (.15, .14), (.38, .1), (.38, .03)], -.5, .5, 'stone', False); p.done()
    p = Part('cor_corbel')    # brick corbelling with stone cap
    p.prof([(.36, 0), (-.16, 0), (-.18, .03), (-.18, .12), (.15, .16), (.38, .12), (.38, .03)], -.5, .5, 'stone', False)
    for z0, z1, d in ((-.12, 0, .12), (-.5, -.42, .05), (-.22, -.12, .08)):
        p.box(-.5, .5, -d, .05, z0, z1, 'brick')
    for k in range(4):
        x = -.5 + (k + .5) / 4
        p.box(x - .06, x + .06, -.08, .02, -.42, -.22, 'brick')
    p.done()
    p = Part('cor_modern'); p.prof([(.3, 0), (-.04, 0), (-.04, .22), (.3, .22)], -.5, .5, 'dark', False); p.done()
    p = Part('cor_eave')      # deep eave with rafter tails (Spanish, Prairie, houses)
    p.prof([(.1, -.02), (-.6, -.22), (-.62, -.14), (.1, .06)], -.5, .5, 'wood', False); p.box(-.5, .5, -.66, -.56, -.3, -.12, 'paint')
    for x in (-.25, .25):
        p.prof([(0, -.2), (-.55, -.33), (-.55, -.22), (0, -.05)], x - .045, x + .045, 'wood')
    p.done()
    p = Part('roof_tile')     # 1 m of barrel-tile ridge used along Spanish eaves
    for k in range(5):
        x = -.5 + (k + .5) / 5
        p.tube([(x, -.68, -.13), (x, -.3, -.02)], .075, 'terracotta', 8)
    p.done()


def roofs():
    p = Part('ac'); p.box(-.9, .9, -.6, .6, .12, 1.15, 'steel', .02)
    for x in (-.45, .45):
        p.lathe([(.36, 1.15), (.38, 1.24), (.34, 1.24), (.33, 1.17), (0, 1.17)], 'dark', x, 0, 16)
    for k in range(8):
        p.box(-.8, .8, -.615, -.6, .25 + k * .1, .3 + k * .1, 'dark')
    p.box(-.8, .8, -.5, -.4, 0, .12, 'dark').box(-.8, .8, .4, .5, 0, .12, 'dark'); p.done()
    p = Part('bulkhead'); p.box(-1.3, 1.3, -1.8, 1.8, 0, 2.7, 'stone', .01).box(-1.4, 1.4, -1.9, 1.9, 2.7, 2.82, 'dark').box(-.45, .45, -1.84, -1.78, .05, 2.1, 'iron', .01); p.done()
    p = Part('water_tank')
    for x in (-1.1, 1.1):
        for y in (-1.1, 1.1):
            p.box(x - .07, x + .07, y - .07, y + .07, 0, 2.6, 'iron')
        p.tube([(x, -1.1, .3), (x, 1.1, 2.4)], .03, 'iron', 4); p.tube([(-1.1, x, 2.4), (1.1, x, .3)], .03, 'iron', 4)
    p.box(-1.4, 1.4, -1.4, 1.4, 2.6, 2.78, 'woodgrey'); p.lathe([(0, 2.78), (1.5, 2.78), (1.42, 5.9), (0, 5.9)], 'woodgrey', seg=28)
    for z in (3.0, 3.35, 3.75, 4.25, 4.8, 5.4):
        p.lathe([(1.5 - (z - 2.78) * .026, z), (1.53 - (z - 2.78) * .026, z + .02), (1.5 - (z - 2.78) * .026, z + .05)], 'iron', seg=28)
    p.lathe([(1.62, 5.85), (1.62, 5.92), (0, 7.1)], 'dark', seg=28); p.done()
    p = Part('chimney'); p.box(-.45, .45, -.3, .3, -1.5, 1.5, 'brick').box(-.52, .52, -.37, .37, 1.35, 1.5, 'stone', .01)
    for x in (-.2, .2):
        p.lathe([(.11, 1.5), (.1, 1.85), (.13, 1.88), (.09, 1.88), (.08, 1.5)], 'terracotta', x, 0, 10)
    p.done()
    p = Part('solar')
    for k in range(4):
        x = -2.1 + k * 1.05
        p.prof([(-.8, .15), (.8, .75), (.8, .79), (-.8, .19)], x, x + 1.0, 'steel'); p.prof([(-.76, .198), (.76, .768), (.76, .774), (-.76, .204)], x + .04, x + .96, 'solar')
    p.box(-2.1, 2.1, .7, .75, 0, .74, 'steel'); p.done()
    p = Part('skylight'); p.box(-.8, .8, -1.2, 1.2, 0, .3, 'dark', .02); p.box(-.74, .74, -1.14, 1.14, .3, .34, 'glass'); p.done()
    p = Part('roof_garden'); rnd = random.Random(5)
    p.box(-2, 2, -1.5, 1.5, 0, .1, 'woodgrey')
    for x0, x1, y0, y1 in ((-2, 2, 1.1, 1.5), (-2, -1.6, -1.5, 1.1)):
        p.box(x0, x1, y0, y1, 0, .55, 'wood', .01)
        for k in range(14):
            p.sphere((rnd.uniform(x0, x1), rnd.uniform(y0, y1), .7), rnd.uniform(.2, .34), 'leaf', 1, 1, .5, rnd)
    p.box(-.6, .7, -.4, .4, .7, .75, 'wood', .01); p.box(-.5, -.42, -.05, .05, .1, .7, 'wood').box(.5, .58, -.05, .05, .1, .7, 'wood')
    for y in (-.75, .75):
        p.box(-.6, .7, y - .15, y + .15, .42, .46, 'wood', .01).box(-.5, .6, y - .04, y + .04, .1, .42, 'wood')
    p.done()


# ---------------------------------------------------------------- street furniture (origin on the ground)
def street():
    rnd = random.Random(11)
    p = Part('lamp_acorn')
    p.lathe([(.22, 0), (.22, .1), (.17, .16), (.15, .55), (.1, .65), (.075, .75), (.06, 1.2), (.05, 3.2), (.08, 3.25), (.05, 3.32), (.12, 3.5), (.14, 3.55)], 'iron', seg=14)
    p.lathe([(.12, 3.55), (.2, 3.72), (.22, 3.95), (.17, 4.12)], 'lamp', seg=14); p.lathe([(.23, 4.1), (.2, 4.17), (.08, 4.28), (.03, 4.3), (.03, 4.42), (0, 4.46)], 'iron', seg=14)
    p.box(-.45, .45, -.012, .012, 2.75, 2.78, 'iron'); p.done()
    p = Part('lamp_modern'); p.lathe([(.11, 0), (.1, .5), (.055, 6.4), (0, 6.42)], 'dark', seg=10); p.tube([(0, 0, 6.3), (0, -.5, 6.62), (0, -1.3, 6.7)], .035, 'dark', 6); p.box(-.12, .12, -1.85, -1.2, 6.66, 6.74, 'dark', .015); p.box(-.09, .09, -1.8, -1.3, 6.645, 6.66, 'lamp'); p.done()
    p = Part('bench')
    for x in (-.75, .75):
        p.tube([(x, -.3, 0), (x, -.26, .4), (x, .2, .42), (x, .32, .85)], .022, 'iron', 6); p.tube([(x, .26, 0), (x, .16, .42)], .022, 'iron', 6); p.tube([(x, -.26, .4), (x, -.24, .64), (x, .24, .66)], .018, 'iron', 6)
    for k in range(5):
        p.box(-.95, .95, -.27 + k * .1, -.19 + k * .1, .43, .465, 'wood', .008)
    for k in range(4):
        z = .54 + k * .095; p.box(-.95, .95, .2 + k * .028, .23 + k * .028, z, z + .075, 'wood', .008)
    p.done()
    p = Part('bike_rack'); p.tube([(-.4, 0, 0), (-.4, 0, .6), (-.36, 0, .76), (-.25, 0, .84), (.25, 0, .84), (.36, 0, .76), (.4, 0, .6), (.4, 0, 0)], .025, 'steel', 8); p.done()
    for nm, col in (('bike_a', 'red'), ('bike_b', 'blue'), ('bike_c', 'dark')):
        p = Part(nm)
        for x in (-.52, .52):
            p.tube([(x + .33 * math.cos(a), 0, .345 + .33 * math.sin(a)) for a in [2 * math.pi * q / 20 for q in range(20)]], .017, 'rubber', 5, True)
            for q in range(7):
                a = math.pi * q / 7; p.tube([(x + .31 * math.cos(a), 0, .345 + .31 * math.sin(a)), (x - .31 * math.cos(a), 0, .345 - .31 * math.sin(a))], .002, 'steel', 3)
        bb, st, hd, ra, fa = (-.08, 0, .32), (-.2, 0, .82), (.36, 0, .82), (-.52, 0, .345), (.52, 0, .345)
        for a, b in ((bb, st), (st, hd), (bb, (.385, 0, .7)), (st, ra), (bb, ra), (hd, fa)):
            p.tube([a, b], .016, col, 6)
        p.tube([st, (-.23, 0, .95)], .012, 'steel', 6); p.box(-.35, -.1, -.06, .06, .95, .99, 'rubber', .015); p.tube([hd, (.34, 0, .98)], .012, 'steel', 6); p.tube([(.25, -.28, 1.0), (.34, -.1, .99), (.34, .1, .99), (.25, .28, 1.0)], .012, 'dark', 6)
        p.lathe([(0, 0), (.09, 0), (.09, .01), (0, .01)], 'steel', seg=12); p.done()
    p = Part('bin'); p.lathe([(.26, .02), (.27, .1), (.27, .95), (.29, .98), (.2, 1.08), (.2, 1.0), (0, .95)], 'dark', seg=16)
    for k in range(16):
        a = 2 * math.pi * k / 16; p.box(.28 * math.cos(a) - .012, .28 * math.cos(a) + .012, .28 * math.sin(a) - .012, .28 * math.sin(a) + .012, .08, .95, 'dark')
    p.done()
    p = Part('hydrant'); p.lathe([(.15, 0), (.15, .04), (.1, .06), (.1, .5), (.13, .52), (.13, .55), (.1, .57), (.09, .66), (.03, .72), (.03, .77), (0, .77)], 'red', seg=14)
    for s in (-1, 1):
        p.tube([(0, 0, .42), (s * .16, 0, .42)], .045, 'red', 8)
    p.tube([(0, 0, .4), (0, -.17, .4)], .06, 'red', 8); p.done()
    p = Part('planter'); p.box(-.75, .75, -.32, .32, 0, .55, 'concrete', .02).box(-.68, .68, -.25, .25, .5, .56, 'soil')
    for k in range(20):
        p.sphere((rnd.uniform(-.6, .6), rnd.uniform(-.2, .2), .62 + rnd.random() * .3), rnd.uniform(.12, .22), 'leaf', 1, 1, .6, rnd)
    for k in range(16):
        p.sphere((rnd.uniform(-.65, .65), rnd.uniform(-.27, .27), .75 + rnd.random() * .3), .045, rnd.choice(['red', 'yellow', 'white']), 1, 1, .3, rnd)
    p.done()
    p = Part('cafe'); p.lathe([(.22, 0), (.22, .02), (.025, .05), (.025, .7), (.33, .71), (.35, .725), (.33, .74), (0, .74)], 'iron', seg=16)
    for a in (.3, 3.4):
        ca, sa = math.cos(a), math.sin(a)
        def T(x, y, z):
            return (ca * (x + .62) - sa * y, sa * (x + .62) + ca * y, z)
        for x, y in ((-.18, -.18), (-.18, .18), (.18, -.18), (.18, .18)):
            p.tube([T(x, y, 0), T(x * .9, y * .9, .44)], .011, 'iron', 5)
        n = 12; ring = [T(.21 * math.cos(2 * math.pi * k / n), .21 * math.sin(2 * math.pi * k / n), .45) for k in range(n)]
        up = [p.bm.verts.new((x, y, z + .025)) for x, y, z in ring]; lo = [p.bm.verts.new(v) for v in ring]
        fs = [p.bm.faces.new(up), p.bm.faces.new(lo[::-1])] + [p.bm.faces.new((lo[k], lo[(k + 1) % n], up[(k + 1) % n], up[k])) for k in range(n)]; p._mat(fs, 'wood')
        p.tube([T(.17, -.17, .45), T(.23, -.17, .85), T(.26, 0, .9), T(.23, .17, .85), T(.17, .17, .45)], .012, 'iron', 6); p.tube([T(.19, -.17, .65), T(.24, 0, .68), T(.19, .17, .65)], .01, 'iron', 5)
    p.done()
    p = Part('umbrella'); p.lathe([(.24, 0), (.24, .06), (.03, .1), (.022, 2.45), (0, 2.5)], 'iron', seg=10); n = 8; R = 1.35
    apex = (0, 0, 2.5); rim = [(R * math.cos(2 * math.pi * k / n), R * math.sin(2 * math.pi * k / n), 2.08) for k in range(n)]
    for k in range(n):
        a, b = rim[k], rim[(k + 1) % n]
        fs = [p.bm.faces.new([p.bm.verts.new(v) for v in (a, b, apex)]), p.bm.faces.new([p.bm.verts.new(v) for v in (a, (a[0], a[1], 1.92), (b[0], b[1], 1.92), b)])]
        p._mat(fs, 'fabric'); p.tube([a, apex], .008, 'steel', 4)
    p.done()
    p = Part('bollard'); p.lathe([(.09, 0), (.09, .85), (.1, .87), (.1, .92), (.06, 1.0), (0, 1.02)], 'iron', seg=12); p.done()
    p = Part('bus_shelter')
    for x in (-1.9, 1.9):
        for y in (-.6, .6):
            p.box(x - .04, x + .04, y - .04, y + .04, 0, 2.5, 'dark')
    p.box(-2.1, 2.1, -.95, .75, 2.5, 2.6, 'dark', .02); p.box(-1.86, 1.86, .57, .59, .25, 2.3, 'glass').box(1.89, 1.91, -.55, .55, .25, 2.3, 'glass'); p.box(-1.5, .9, .1, .45, .43, .47, 'wood', .01)
    for x in (-1.2, .6):
        p.box(x - .03, x + .03, .15, .4, 0, .43, 'dark')
    p.box(-1.95, -1.85, -.55, .55, .3, 2.25, 'white', .01); p.done()
    p = Part('signal'); p.lathe([(.16, 0), (.14, .3), (.08, .4), (.065, 5.6), (0, 5.65)], 'dark', seg=10); p.tube([(0, 0, 5.3), (0, -1, 5.55), (0, -4.6, 5.7)], .045, 'dark', 6)
    for y in (-4.4, -2.6):
        p.box(-.17, .17, y - .17, y + .17, 5.0, 6.05, 'dark', .02)
        for q, m in ((5.85, 'dark'), (5.52, 'dark'), (5.2, 'siglow_g')):
            p.tube([(-.17, y, q), (-.2, y, q)], .11, m, 10)
    p.box(-.14, .14, -.22, -.08, 2.4, 2.8, 'dark', .02); p.done()
    p = Part('stop_sign'); p.box(-.025, .025, -.025, .025, 0, 2.6, 'steel'); n = 8
    for r, y, m in ((.38, -.03, 'white'), (.35, -.036, 'red')):
        p.poly([(r * math.cos(math.pi / 8 + 2 * math.pi * k / n), 2.35 + r * math.sin(math.pi / 8 + 2 * math.pi * k / n)) for k in range(n)], y - .004, y, m)
    p.done()
    p = Part('tree_grate'); p.frame(-.75, .75, 0, 0, -.75, .75, .01, 'iron') if False else None
    for k in range(13):
        q = -.72 + k * .12
        p.box(q - .025, q + .025, -.75, -.2, .0, .012, 'iron').box(q - .025, q + .025, .2, .75, .0, .012, 'iron')
        if abs(q) > .2:
            p.box(q - .025, q + .025, -.2, .2, .0, .012, 'iron')
    p.box(-.75, .75, -.77, -.73, 0, .013, 'iron').box(-.75, .75, .73, .77, 0, .013, 'iron').box(-.75, .75, -.75, .75, -.02, .004, 'soil'); p.done()
    p = Part('fountain'); p.lathe([(3.2, 0), (3.2, .5), (3.28, .55), (3.28, .62), (2.95, .62), (2.9, .5), (2.9, .2)], 'stone', seg=40); p.lathe([(2.92, .42), (0, .42)], 'water', seg=40)
    p.lathe([(.55, .2), (.5, .6), (.28, .8), (.22, 1.4), (.35, 1.55), (1.25, 1.85), (1.3, 1.95), (1.2, 1.93), (.3, 1.7)], 'stone', seg=28); p.lathe([(1.18, 1.88), (0, 1.88)], 'water', seg=28)
    p.lathe([(.2, 1.7), (.14, 2.3), (.2, 2.4), (.62, 2.6), (.65, 2.68), (.12, 2.6), (.1, 2.9), (0, 3.05)], 'stone', seg=20)
    for k in range(8):
        a = 2 * math.pi * k / 8; c, s = math.cos(a), math.sin(a)
        p.tube([(1.28 * c, 1.28 * s, 1.92), (1.42 * c, 1.42 * s, 1.8), (1.52 * c, 1.52 * s, 1.3), (1.58 * c, 1.58 * s, .43)], .018, 'white', 4)
    p.done()
    p = Part('playground')
    for x in (-1, 1):
        for y in (-1, 1):
            p.box(x - .06, x + .06, y - .06, y + .06, 0, 3.0, 'blue', .01)
    p.box(-1, 1, -1, 1, 1.35, 1.43, 'woodgrey'); p.prof([(-1.3, 2.9), (0, 3.7), (1.3, 2.9), (1.25, 2.85), (0, 3.6), (-1.25, 2.85)], -1.2, 1.2, 'red')
    p.prof([(-1, 1.4), (-1.3, 1.4), (-3.3, .35), (-3.9, .28), (-3.9, .22), (-3.3, .28), (-1.3, 1.3), (-1, 1.3)], -.35, .35, 'yellow')
    for s in (-1, 1):
        p.prof([(-1, 1.65), (-1.3, 1.65), (-3.3, .58), (-3.9, .42), (-3.9, .24), (-3.3, .3), (-1.3, 1.32), (-1, 1.32)], s * .38 - .03, s * .38 + .03, 'yellow'); p.tube([(1.0, s * .4, 1.4), (2.0, s * .4, 0)], .03, 'blue', 6)
    for k in range(5):
        p.tube([(1.1 + k * .19, -.4, 1.25 - k * .27), (1.1 + k * .19, .4, 1.25 - k * .27)], .022, 'steel', 6)
    for x in (4, 7.4):
        p.tube([(x, -1.1, 0), (x, 0, 2.5)], .045, 'green', 6); p.tube([(x, 1.1, 0), (x, 0, 2.5)], .045, 'green', 6)
    p.tube([(4, 0, 2.5), (7.4, 0, 2.5)], .045, 'green', 6)
    for x in (5, 6.4):
        for d in (-.22, .22):
            p.tube([(x + d, 0, 2.5), (x + d, 0, .5)], .008, 'steel', 4)
        p.box(x - .24, x + .24, -.1, .1, .47, .5, 'rubber', .01)
    p.done()
    p = Part('picnic'); p.box(-.9, .9, -.38, .38, .72, .77, 'wood', .008)
    for y in (-.72, .72):
        p.box(-.9, .9, y - .14, y + .14, .42, .46, 'wood', .008)
    for x in (-.6, .6):
        p.box(x - .04, x + .04, -.75, .75, .36, .42, 'wood'); p.tube([(x, -.6, 0), (x, -.25, .72)], .035, 'wood', 4); p.tube([(x, .6, 0), (x, .25, .72)], .035, 'wood', 4)
    p.done()
    p = Part('fence_iron')  # 2 m of front-garden railing
    for z in (.12, .82):
        p.box(-1, 1, -.012, .012, z, z + .025, 'iron')
    for k in range(16):
        x = -1 + (k + .5) / 8; p.box(x - .008, x + .008, -.008, .008, 0, .92, 'iron')
        p.lathe([(.016, .92), (0, 1.0)], 'iron', x, 0, 4)
    p.box(-1, 1, -.1, .1, 0, .08, 'stone'); p.done()
    p = Part('hedge')   # 2 m clipped hedge
    for k in range(34):
        p.sphere((rnd.uniform(-.92, .92), rnd.uniform(-.18, .18), rnd.uniform(.2, .75)), rnd.uniform(.18, .27), 'leaf', 1, 1, .45, rnd)
    p.done()
    p = Part('stall')   # market stall
    for x in (-1.3, 1.3):
        p.box(x - .03, x + .03, -.9, -.84, 0, 2.2, 'wood').box(x - .03, x + .03, .84, .9, 0, 2.6, 'wood')
    n = 10
    for k in range(n):
        a, b = -1.5 + 3 * k / n, -1.5 + 3 * (k + 1) / n
        p._mat([p.bm.faces.new([p.bm.verts.new(v) for v in ((a, -1.2, 2.1), (b, -1.2, 2.1), (b, 1.0, 2.7), (a, 1.0, 2.7))]), p.bm.faces.new([p.bm.verts.new(v) for v in ((a, -1.2, 1.9), (b, -1.2, 1.9), (b, -1.2, 2.1), (a, -1.2, 2.1))])], 'fabric' if k % 2 else 'white')
    p.box(-1.3, 1.3, -.8, .1, .75, .82, 'wood')
    for k in range(6):
        x = -1.25 + k * .42; p.box(x, x + .38, -.75, .0, .82, .95, 'woodgrey')
        for q in range(9):
            p.sphere((x + rnd.uniform(.06, .32), rnd.uniform(-.68, -.08), .97), .065, ['red', 'yellow', 'leaf', 'terracotta', 'green', 'yellow'][k], 1)
    p.done()


# ---------------------------------------------------------------- parts that belong to one architecture style
def arch_fill(p, w, z0, r, y0, y1, mat, top, n=4):
    """Fills the corners between a round arch (springing at z0) and a flat top, in narrow slices."""
    for s in (-1, 1):
        for k in range(n):
            a, b = r * math.cos(math.pi / 2 * k / n), r * math.cos(math.pi / 2 * (k + 1) / n)
            za, zb = z0 + r * math.sin(math.pi / 2 * k / n), z0 + r * math.sin(math.pi / 2 * (k + 1) / n)
            p.poly([(s * a, za), (s * b, zb), (s * b, top), (s * a, top)], y0, y1, mat)


def ring(p, r0, r1, z0, y0, y1, mat, n=14):
    out = [(r1 * math.cos(math.pi * k / n), z0 + r1 * math.sin(math.pi * k / n)) for k in range(n + 1)]
    inn = [(r0 * math.cos(math.pi * k / n), z0 + r0 * math.sin(math.pi * k / n)) for k in range(n + 1)]
    for k in range(n):
        p.poly([out[k], out[k + 1], inn[k + 1], inn[k]], y0, y1, mat)


def angled(p, out, H, glazed, mat='paint'):
    """Wall panels with sash windows along a many-sided outline (bays and corner turrets)."""
    for i, ((xa, ya), (xb, yb)) in enumerate(zip(out, out[1:])):
        L = math.hypot(xb - xa, yb - ya); a = math.atan2(yb - ya, xb - xa); hw = L / 2; q = Part('tmp')
        if i in glazed:
            q.box(-hw, hw, 0, .12, 0, .8, mat).box(-hw, hw, 0, .12, 2.65, H, mat).box(-hw, -hw + .14, 0, .12, .8, 2.65, mat).box(hw - .14, hw, 0, .12, .8, 2.65, mat)
            q.frame(-hw + .18, hw - .18, .14, .66, -.02, .01, .04, mat, .006)
            t = Part('t2'); double_hung(t, L - .28, 1.85, .08); me = bpy.data.meshes.new('t'); t.bm.to_mesh(me); t.bm.free()
            k = len(q.bm.verts); q.bm.from_mesh(me); q.bm.verts.ensure_lookup_table()
            for v in q.bm.verts[k:]:
                v.co.z += .8
        else:
            q.box(-hw, hw, 0, .12, 0, H, mat)
        q.bm.transform(Matrix.Translation(((xa + xb) / 2, (ya + yb) / 2, 0)) @ Matrix.Rotation(a, 4, 'Z'))
        me = bpy.data.meshes.new('t'); q.bm.to_mesh(me); q.bm.free(); p.bm.from_mesh(me)


def styled():
    # round-headed window: 'stone' takes the wall colour, so the arch reads as cut into the wall
    W, H = 1.1, 2.1; R = W / 2; Z = H - R
    def arched(name, surround, cols):
        p = Part(name); arch_fill(p, W, Z, R, 0, .2, 'stone', H + .02)
        sash(p, -R, -.004, .04, Z, .17, 'paint', 1, cols, .05); sash(p, .004, R, .04, Z, .17, 'paint', 1, cols, .05)
        p.box(-R, R, .1, .18, Z - .03, Z + .04, 'paint'); p.pane(-R, R, Z, H, .165)
        ring(p, R - .055, R, Z, .1, .18, 'paint'); p.box(-.02, .02, .11, .17, Z, H - .02, 'paint')
        surround(p); p.done()
    def plain(p):
        sill(p, W, .1, .1, .1, 'wood')
    def stonework(p):
        ring(p, R + .02, R + .24, Z, -.07, .03, 'stone', 9); p.poly([(-.09, H - .02), (.09, H - .02), (.14, H + .34), (-.14, H + .34)], -.12, .03, 'stone')
        for s in (-1, 1):
            p.box(s * (R + .13) - .13, s * (R + .13) + .13, -.09, .03, Z - .14, Z, 'stone', .01)
        sill(p, W, .12, .16, .16)
    arched('win_arch', plain, 3); arched('win_archstone', stonework, 1)

    # wrought-iron juliet balcony with a tiled hood over an arched door (Spanish)
    p = Part('win_juliet'); w, h = 1.2, 2.35
    sash(p, -w / 2, -.004, .02, h, .17, 'paint', 1, 4, .07); sash(p, .004, w / 2, .02, h, .17, 'paint', 1, 4, .07)
    p.box(-1.0, 1.0, -.62, .03, -.14, -.02, 'stone', .015)
    for x in (-.75, .75):
        p.prof([(0, -.6), (-.12, -.55), (-.5, -.22), (-.5, -.14), (0, -.14)], x - .06, x + .06, 'wood')
    for z in (.06, .95):
        p.box(-.98, .98, -.6, -.575, z, z + .025, 'iron')
        for s in (-1, 1):
            p.box(s * .98 - .012, s * .98 + .012, -.6, 0, z, z + .025, 'iron')
    for k in range(18):
        x = -.96 + 1.92 * k / 17; p.box(x - .008, x + .008, -.596, -.58, .06, .95, 'iron')
    for k in range(4):
        p.lathe([(0, 0), (.09, 0), (.12, .16), (0, .16)], 'terracotta', -.72 + k * .48, -.45, 8); p.sphere((-.72 + k * .48, -.45, .26), .14, 'leaf', 1, 1, .5, random.Random(k))
    p.done()

    B = 3.2; w = B / 2
    # ---- arcade: thick plaster arches with the glass set far back (Spanish)
    for name, door in (('shop_arch', 0), ('shop_archdoor', 1)):
        p = Part(name); R, Z, D = 1.22, 1.95, .62
        for s in (-1, 1):
            p.box(min(s * R, s * w), max(s * R, s * w), 0, D, 0, 3.9, 'stone')
            p.box(min(s * (R - .05), s * w), max(s * (R - .05), s * w), -.05, D, Z - .16, Z, 'stone', .015)
        p.box(-R, R, 0, D, Z + R, 3.9, 'stone'); arch_fill(p, w, Z, R, 0, D, 'stone', Z + R + .01, 5)
        p.pane(-R, R, .05, Z + R, D - .06); p.frame(-R, R, 0, Z + .05, D - .16, D - .04, .08, 'paint', bottom=not door)
        ring(p, R - .08, R, Z, D - .16, D - .04, 'paint', 12)
        for a in (.25, .5, .75):
            x, z = math.cos(math.pi * a), math.sin(math.pi * a); p.tube([(0, D - .1, Z + .04), (x * (R - .04), D - .1, Z + z * (R - .04))], .022, 'paint', 4)
        if door:
            for s in (-1, 1):
                p.frame(s * .46 - .45, s * .46 + .45, .02, Z, D - .18, D - .05, .1, 'paint'); p.box(s * .46 - .36, s * .46 + .36, D - .15, D - .05, .12, .75, 'paint', .015)
        else:
            p.box(-R + .08, R - .08, D - .2, D - .04, .05, .62, 'terracotta')
            for x in (-.4, .4):
                p.box(x - .025, x + .025, D - .15, D - .05, .6, Z, 'paint')
        p.done()

    # ---- stone piers, big glass and a prism transom (Chicago)
    for name, door in (('shop_pier', 0), ('shop_pierdoor', 1)):
        p = Part(name)
        for s in (-1, 1):
            x = s * (w - .17); p.box(x - .17, x + .17, -.12, .2, 0, 3.12, 'stone', .015).box(x - .2, x + .2, -.16, .15, 0, .5, 'stone', .015).box(x - .2, x + .2, -.17, .15, 2.86, 3.12, 'stone', .015)
            p.box(x - .09, x + .09, -.14, -.1, .7, 2.7, 'stone', .015)
        p.box(-w, w, -.1, .2, 3.12, 3.7, 'stone'); p.prof([(.12, 3.7), (-.12, 3.7), (-.2, 3.78), (-.2, 3.9), (.12, 3.9)], -w, w, 'stone')
        a = w - .34; p.pane(-a, a, .04 if door else .5, 3.1, .08); p.frame(-a, a, 0, 3.12, .0, .12, .06, 'paint', bottom=not door)
        p.box(-a, a, -.02, .12, 2.3, 2.4, 'paint', .006)
        for k in range(1, 10):
            x = -a + 2 * a * k / 10; p.box(x - .012, x + .012, .03, .09, 2.4, 3.06, 'paint')
        for z in (2.62, 2.84):
            p.box(-a, a, .03, .09, z - .01, z + .01, 'paint')
        if door:
            for x in (-.5, .5):
                p.box(x - .04, x + .04, -.01, .12, 0, 2.3, 'paint')
            p.frame(-.46, .46, .02, 2.28, .01, .09, .1, 'paint'); p.tube([(.32, .0, .9), (.32, -.06, .92), (.32, -.06, 1.3), (.32, .0, 1.32)], .012, 'steel', 6)
        else:
            p.box(-a, a, -.04, .14, 0, .5, 'stone')
        p.done()

    # ---- small-paned bow window and panelled white front (New England)
    for name, door in (('shop_pane', 0), ('shop_panedoor', 1)):
        p = Part(name)
        for s in (-1, 1):
            x = s * (w - .11); p.box(x - .11, x + .11, -.06, .15, 0, 3.2, 'paint', .01)
        p.box(-w, w, -.05, .15, 3.1, 3.66, 'paint'); p.prof([(.1, 3.66), (-.08, 3.66), (-.22, 3.76), (-.26, 3.86), (.1, 3.9)], -w, w, 'paint')
        if door:
            p.box(-w + .22, w - .22, .02, .15, 0, 3.1, 'paint'); p.frame(-.56, .56, 0, 2.3, -.02, .06, .1, 'paint'); p.box(-.46, .46, -.01, .05, .1, .8, 'paint', .02)
            sash(p, -.46, .46, .8, 2.2, .03, 'paint', 3, 4, .05); sash(p, -.56, .56, 2.4, 2.85, .02, 'paint', 5, 1, .05)
            for s in (-1, 1):
                sash(p, s * .92 - .3, s * .92 + .3, .85, 2.85, .02, 'paint', 2, 5, .05); p.frame(s * .92 - .3, s * .92 + .3, .12, .72, -.0, .03, .05, 'paint')
        else:
            out = [(-w + .24, 0), (-.82, -.38), (.82, -.38), (w - .24, 0)]
            for z0, z1, e in ((.0, .72, 0), (2.86, 3.0, .03), (.72, .8, .05)):
                p.poly([(-w + .24, z0), (w - .24, z0), (w - .24, z1), (-w + .24, z1)], 0, .15, 'paint')
                lo = [p.bm.verts.new((x * (1 + e), y - e, z0)) for x, y in out]; hi = [p.bm.verts.new((x * (1 + e), y - e, z1)) for x, y in out]
                fs = [p.bm.faces.new((lo[i], lo[i + 1], hi[i + 1], hi[i])) for i in range(3)] + [p.bm.faces.new(hi), p.bm.faces.new(lo[::-1])]
                p._mat(fs, 'paint'); bmesh.ops.recalc_face_normals(p.bm, faces=fs)
            for (xa, ya), (xb, yb) in zip(out, out[1:]):
                L = math.hypot(xb - xa, yb - ya); q = Part('tmp'); sash(q, -L / 2, L / 2, .8, 2.86, .05, 'paint', max(2, round(L / .34)), 5, .05)
                q.bm.transform(Matrix.Translation(((xa + xb) / 2, (ya + yb) / 2, 0)) @ Matrix.Rotation(math.atan2(yb - ya, xb - xa), 4, 'Z'))
                me = bpy.data.meshes.new('t'); q.bm.to_mesh(me); q.bm.free(); p.bm.from_mesh(me)
        p.done()

    # ---- steel grid between brick piers (lofts); 'stone' takes the wall colour
    for name, door in (('shop_grid', 0), ('shop_griddoor', 1)):
        p = Part(name); a = w - .26
        for s in (-1, 1):
            p.box(min(s * a, s * w), max(s * a, s * w), -.1, .25, 0, 3.9, 'stone')
        p.box(-a, a, -.02, .22, 3.46, 3.9, 'iron')
        for k in range(9):
            p.sphere((-a + .15 + (2 * a - .3) * k / 8, -.03, 3.83), .022, 'iron', 1); p.sphere((-a + .15 + (2 * a - .3) * k / 8, -.03, 3.53), .022, 'iron', 1)
        if door:
            sash(p, -a, -.98, .02, 3.46, .16, 'paint', 1, 6, .05); sash(p, .98, a, .02, 3.46, .16, 'paint', 1, 6, .05); sash(p, -.98, .98, 2.5, 3.46, .16, 'paint', 4, 2, .05)
            for s in (-1, 1):
                sash(p, s * .49 - .48, s * .49 + .48, .02, 2.48, .14, 'paint', 2, 4, .08); p.box(s * .1 - .012, s * .1 + .012, .02, .05, .8, 1.5, 'steel')
        else:
            p.box(-a, a, -.02, .22, 0, .55, 'stone'); sash(p, -a, a, .55, 3.46, .16, 'paint', 6, 5, .06, .06, .035)
        p.done()

    # ---- slim cast-iron columns and tall glass (Texas main street)
    for name, door in (('shop_iron', 0), ('shop_irondoor', 1)):
        p = Part(name)
        for s in (-1, 1):
            p.lathe([(.12, 0), (.12, .25), (.075, .32), (.065, 2.7), (.09, 2.76), (.14, 2.95), (.14, 3.02)], 'paint', s * (w - .13), -.02, 10)
        p.box(-w, w, -.12, .2, 3.02, 3.42, 'paint', .01).box(-w, w, -.02, .2, 3.42, 3.9, 'stone')
        for k in range(5):
            x = -w + .32 + (B - .64) * k / 4; p.sphere((x, -.12, 3.22), .05, 'paint', 1)
        d = .55 if door else .12
        if door:
            p.box(-w + .2, w - .2, 0, d, 2.98, 3.02, 'paint'); p.box(-w + .2, w - .2, 0, d, -.02, .03, 'stone')
            for s in (-1, 1):
                p.box(s * (w - .2) - .02, s * (w - .2) + .02, 0, d, 0, 3.0, 'paint')
        p.box(-w + .2, w - .2, d - .06, d + .06, 0, .6 if not door else .06, 'paint'); p.pane(-w + .2, w - .2, .06, 3.0, d)
        p.box(-w + .2, w - .2, d - .07, d + .05, 2.36, 2.45, 'paint')
        for x in ((-.5, .5) if door else (-.45, .45)):
            p.box(x - .035, x + .035, d - .06, d + .05, 0, 3.0, 'paint')
        if door:
            p.frame(-.47, .47, .02, 2.36, d - .05, d + .02, .11, 'paint'); p.box(-.38, .38, d - .04, d + .02, .1, .8, 'paint', .02)
        p.done()

    p = Part('gallery')   # wooden sidewalk gallery with posts and a tin roof, one 3.2 m bay
    D = 2.15
    for s in (-1, 1):
        x = s * w; p.box(x - .07, x + .07, -D, -D + .14, 0, 3.0, 'paint', .015); p.box(x - .1, x + .1, -D - .03, -D + .17, 0, .3, 'paint', .01)
        p.tube([(x, -D + .07, 2.45), (x - s * .5, -D + .07, 2.98)], .035, 'paint', 4)
    p.box(-w, w, -D - .02, -D + .16, 2.98, 3.2, 'paint')
    for k in range(6):
        x = -w + (k + .5) * B / 6; p.box(x - .035, x + .035, -D, 0, 3.0, 3.12, 'wood')
    p.prof([(-D - .22, 3.2), (-D - .22, 3.24), (0, 3.62), (0, 3.56)], -w, w, 'tin', False)
    for k in range(16):
        x = -w + (k + .5) * .2; p.prof([(-D - .22, 3.23), (-D - .22, 3.265), (0, 3.645), (0, 3.6)], x - .02, x + .02, 'tin')
    p.done()
    p = Part('gallery_rail')   # railing that turns the gallery roof into an upstairs porch, one 3.2 m bay
    p.box(-w, w, -D, 0, -.1, .02, 'wood')
    for s in (-1, 1):
        p.box(s * w - .06, s * w + .06, -D, -D + .12, 0, 2.7, 'paint', .012)
    p.box(-w, w, -D, -D + .12, 2.6, 2.78, 'paint'); p.prof([(-D - .2, 2.78), (-D - .2, 2.82), (0, 3.2), (0, 3.14)], -w, w, 'tin', False)
    p.box(-w, w, -D + .03, -D + .09, .92, .98, 'paint').box(-w, w, -D + .04, -D + .08, .12, .16, 'paint')
    for k in range(24):
        x = -w + (k + .5) * B / 24; p.box(x - .016, x + .016, -D + .045, -D + .075, .16, .92, 'paint')
    p.done()

    p = Part('awning_plain')   # one solid colour, straight valance, wide (Paris, New York)
    v = lambda *q: p._mat([p.bm.faces.new([p.bm.verts.new(a) for a in q])], 'fabric')
    a = 1.55; v((-a, -1.35, 2.5), (a, -1.35, 2.5), (a, -.02, 3.12), (-a, -.02, 3.12)); v((-a, -1.36, 2.2), (a, -1.36, 2.2), (a, -1.35, 2.5), (-a, -1.35, 2.5))
    for s in (-1, 1):
        v((s * a, -1.35, 2.5), (s * a, -1.36, 2.2), (s * a, -1.3, 2.2), (s * a, -.02, 3.12)); p.tube([(s * a * .97, -1.34, 2.45), (s * a * .97, -.02, 2.6)], .012, 'steel', 5)
    p.done()

    p = Part('balcony_run')   # 1 m of continuous iron balcony on stone brackets (Paris)
    D = .72; p.box(-.5, .5, -D, .05, -.16, 0, 'stone'); p.prof([(0, -.62), (-.1, -.58), (-.2, -.36), (-.52, -.26), (-.55, -.16), (0, -.16)], -.09, .09, 'stone')
    for z in (.08, .2, .84, .98):
        p.box(-.5, .5, -D + .03, -D + .055, z, z + .024, 'iron')
    for k in range(8):
        x = -.5 + (k + .5) / 8; p.box(x - .008, x + .008, -D + .035, -D + .05, 0, .98, 'iron')
    for k in range(4):
        x = -.375 + k * .25; p.tube([(x + .1 * math.cos(q * math.pi / 5), -D + .042, .52 + .26 * math.sin(q * math.pi / 5)) for q in range(10)], .009, 'iron', 4, True)
    p.done()

    # ---- corner turret, one 3.3 m storey: origin at the building corner, -y points away from it
    R, H = 1.95, 3.3
    O = [(R * math.cos(math.radians(a)), R * math.sin(math.radians(a))) for a in (157.5, 202.5, 247.5, 292.5, 337.5, 382.5)]
    p = Part('turret'); angled(p, O, H, (0, 1, 2, 3, 4))
    for z0, z1, e in ((.7, .8, .04), (2.65, 2.78, .04), (H - .2, H, .09), (0, .1, .05)):
        k = 1 + e / R; n = 8; vs = [(R * k * math.cos(math.radians(22.5 + 45 * i)), R * k * math.sin(math.radians(22.5 + 45 * i))) for i in range(n)]
        lo = [p.bm.verts.new((x, y, z0)) for x, y in vs]; hi = [p.bm.verts.new((x, y, z1)) for x, y in vs]
        fs = [p.bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i])) for i in range(n)] + [p.bm.faces.new(hi), p.bm.faces.new(lo[::-1])]
        p._mat(fs, 'stone'); bmesh.ops.recalc_face_normals(p.bm, faces=fs)
    p.done()
    p = Part('turret_foot'); p.lathe([(.12, -1.5), (.3, -1.42), (.5, -1.1), (1.1, -.5), (1.85, -.08), (2.0, 0), (0, 0)], 'stone', seg=8, smooth=False); p.done()
    p = Part('turret_cone')
    p.lathe([(2.12, -.02), (2.3, .1), (2.3, .22), (0, .22)], 'stone', seg=16); p.lathe([(2.42, .16), (2.1, .55), (1.1, 2.6), (.08, 4.9), (0, 4.9)], 'slate', seg=16)
    p.lathe([(.08, 4.85), (.13, 5.0), (.04, 5.12), (.03, 5.6), (0, 5.75)], 'iron', seg=8); p.done()
    p = Part('turret_crown'); p.lathe([(2.02, 0), (2.02, .5), (2.2, .62), (2.35, .7), (2.35, .86), (2.05, .92), (2.05, 1.5), (2.16, 1.54), (2.16, 1.68), (1.9, 1.7), (0, 1.7)], 'stone', seg=8, smooth=False); p.done()

    # ---- roof pieces
    p = Part('dormer_gable'); W, h = 1.0, 1.35   # white pitched dormer (New England, Victorian)
    p.box(-W / 2 - .13, -W / 2, 0, 2.6, 0, h, 'paint').box(W / 2, W / 2 + .13, 0, 2.6, 0, h, 'paint').box(-W / 2, W / 2, .05, 2.6, 0, .06, 'paint')
    double_hung(p, W, h, .09, 3, 2); p.poly([(-W / 2 - .13, h), (W / 2 + .13, h), (0, h + .5)], .02, 2.8, 'paint')
    for s in (-1, 1):
        p.poly([(s * (W / 2 + .3), h - .14), (0, h + .5), (0, h + .6), (s * (W / 2 + .3), h - .04)], -.18, 3.0, 'slate')
    p.done()
    p = Part('attic'); W, h = .8, 1.35   # attic window mounted on a gable, with its own surround
    p.pane(-W / 2, W / 2, 0, h, -.03); p.frame(-W / 2 - .1, W / 2 + .1, -.1, h + .1, -.1, .02, .12, 'paint'); p.box(-W / 2, W / 2, -.07, -.02, h / 2 - .025, h / 2 + .025, 'paint'); p.box(-W / 2 - .18, W / 2 + .18, -.16, .02, h + .1, h + .2, 'paint', .01); p.box(-.012, .012, -.06, -.02, 0, h, 'paint'); p.done()
    p = Part('gable_truss')   # stick-work in the peak of a steep gable: origin at the peak
    for s in (-1, 1):
        p.tube([(0, -.3, -.12), (s * 1.25, -.3, -1.5)], .06, 'paint', 4)
    p.box(-.85, .85, -.34, -.26, -1.1, -1.0, 'paint').box(-.05, .05, -.35, -.25, -1.5, .55, 'paint')
    for x in (-.42, .42):
        p.box(x - .025, x + .025, -.32, -.28, -1.05, -.55, 'paint')
    p.lathe([(0, .85), (.07, .7), (.03, .6), (.06, .5), (0, .45)], 'paint', 0, -.3, 6); p.done()
    p = Part('monitor'); L = 3.2   # raised roof light of an old factory
    p.box(-L, L, -1.5, 1.5, 0, .5, 'steel'); p.prof([(-1.75, 1.75), (0, 2.35), (1.75, 1.75), (1.75, 1.85), (0, 2.47), (-1.75, 1.85)], -L - .15, L + .15, 'dark')
    for s in (-1, 1):
        p.box(s * L - .06, s * L + .06, -1.5, 1.5, .5, 1.8, 'steel')
    for k in range(9):
        x = -L + 2 * L * k / 8
        for y in (-1.48, 1.48):
            p.box(x - .03, x + .03, y - .03, y + .03, .5, 1.78, 'iron')
    p.pane(-L, L, .5, 1.78, -1.47)
    v = [p.bm.verts.new(q) for q in ((L, 1.47, .5), (-L, 1.47, .5), (-L, 1.47, 1.78), (L, 1.47, 1.78))]; p._mat([p.bm.faces.new(v)], 'glass'); p.done()
    p = Part('balustrade')   # 1 m of white roof balustrade (New England)
    p.box(-.5, .5, -.08, .08, 0, .12, 'stone').box(-.5, .5, -.09, .09, .78, .88, 'stone')
    for k in range(5):
        p.lathe([(.05, .12), (.03, .2), (.055, .42), (.03, .68), (.05, .78)], 'stone', -.4 + k * .2, 0, 6)
    p.done()
    p = Part('sign_post'); p.lathe([(.05, 0), (.05, .06), (.032, .08), (.032, 3.32), (0, 3.36)], 'steel', seg=10); p.done()   # street name signs: post and one blade
    p = Part('sign_blade'); p.box(-.5, .5, -.012, .012, 0, .24, 'white', .004).box(-.49, .49, -.014, .014, .012, .228, 'signgreen'); p.done()
    p = Part('balcony_glass'); bw, D = 3.0, 1.3   # deep balcony with glass sides (contemporary); origin at floor level
    p.box(-bw / 2, bw / 2, -D, .05, -.22, -.02, 'stone', .01); p.pane(-bw / 2 + .03, bw / 2 - .03, .02, 1.05, -D + .05, 'pale')
    for s in (-1, 1):
        p.box(s * (bw / 2 - .035) - .006, s * (bw / 2 - .035) + .006, -D + .05, 0, .02, 1.05, 'pale')
    p.box(-bw / 2, bw / 2, -D + .03, -D + .07, 1.05, 1.09, 'steel'); p.box(.6, 1.1, -.9, -.45, .36, .42, 'wood', .008).box(.6, 1.1, -.5, -.45, .42, .85, 'wood', .008); p.done()


setup(); windows(); shops(); doors(); cornices(); roofs(); street(); styled()
for ob in bpy.data.objects:
    me = ob.data
    used = sorted({f.material_index for f in me.polygons})   # drop unused material slots
    remap = {o: i for i, o in enumerate(used)}; idx = [remap[f.material_index] for f in me.polygons]; names = [ORDER[i] for i in used]
    me.materials.clear()
    for n in names:
        me.materials.append(bpy.data.materials[n])
    me.polygons.foreach_set('material_index', idx); me.update(); me.calc_loop_triangles()
    print(f'{ob.name:14s} {len(me.loop_triangles):6d} tris')
bpy.ops.export_scene.gltf(filepath=sys.argv[-1], export_format='GLB', export_yup=True, export_texcoords=False, export_apply=True)
