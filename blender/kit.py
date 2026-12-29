"""Small modelling kit for Blender's Python API.

Everything is written in the game's axes: +X right, +Y up, -Z forward, metres.
`G` converts a point to Blender's axes, and the glTF exporter converts it back.
"""
import math

import bmesh
import bpy
from mathutils import Vector


def G(p):
    return Vector((p[0], -p[2], p[1]))


def catmull(points, t):
    """Smooth value along evenly keyed points. `t` runs 0..len-1."""
    i = min(int(t), len(points) - 2)
    f = t - i
    a, b, c, d = (points[max(0, min(len(points) - 1, i + k))] for k in (-1, 0, 1, 2))
    return [
        0.5 * (2 * q + (r - p) * f + (2 * p - 5 * q + 4 * r - s) * f * f + (3 * q - p - 3 * r + s) * f ** 3)
        for p, q, r, s in zip(a, b, c, d)
    ]


def smooth_stations(stations, per):
    n = (len(stations) - 1) * per
    return [catmull(stations, i / per) for i in range(n + 1)]


def resample(loop, n):
    """Even spacing by length around a closed 2D loop, starting at its first point."""
    pts = loop + [loop[0]]
    lengths = [0.0]
    for a, b in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    out, k = [], 0
    for i in range(n):
        want = lengths[-1] * i / n
        while lengths[k + 1] < want:
            k += 1
        f = (want - lengths[k]) / max(1e-9, lengths[k + 1] - lengths[k])
        out.append((pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f))
    return out


def round_loop(loop, n, passes):
    pts = resample(loop, n)
    for _ in range(passes):
        pts = [((pts[i - 1][0] + 2 * pts[i][0] + pts[(i + 1) % n][0]) / 4, (pts[i - 1][1] + 2 * pts[i][1] + pts[(i + 1) % n][1]) / 4) for i in range(n)]
    return pts


class Part:
    """Collects geometry, then becomes one Blender object."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name = name
        self.origin = origin
        self.bm = bmesh.new()
        self.mask = self.bm.verts.layers.float_color.new('mask')
        self.materials = []

    def slot(self, material):
        if material not in self.materials:
            self.materials.append(material)
        return self.materials.index(material)

    def loft(self, sections, material, closed=True, caps=True, masks=None):
        """Skins a list of point loops. `masks` gives (edge, accent) for each point."""
        slot = self.slot(material)
        rows = []
        for si, section in enumerate(sections):
            row = []
            for pi, p in enumerate(section):
                v = self.bm.verts.new(G(p))
                e, r = masks(si, pi) if masks else (0, 0)
                v[self.mask] = (e, r, 0, 1)
                row.append(v)
            rows.append(row)
        faces = []
        n = len(rows[0])
        for a, b in zip(rows, rows[1:]):
            for i in range(n if closed else n - 1):
                j = (i + 1) % n
                faces.append(self.bm.faces.new((a[i], a[j], b[j], b[i])))
        if caps and closed:
            faces += [self.bm.faces.new(rows[0][::-1]), self.bm.faces.new(rows[-1])]
        for f in faces:
            f.material_index = slot
        if closed:
            bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        return faces

    def box(self, center, size, material, rotate=None):
        hx, hy, hz = (s / 2 for s in size)
        def corner(x, y, z):
            if rotate:
                x, y, z = rotate(x, y, z)
            return (center[0] + x, center[1] + y, center[2] + z)
        self.loft(
            [[corner(-hx, -hy, z), corner(hx, -hy, z), corner(hx, hy, z), corner(-hx, hy, z)] for z in (-hz, hz)],
            material,
        )

    def lathe(self, center, profile, material, n=32, scale=(1, 1), closed_ends=False):
        """Spins (radius, z) pairs about the Z axis."""
        self.loft(
            [[(center[0] + r * math.cos(k / n * math.tau) * scale[0], center[1] + r * math.sin(k / n * math.tau) * scale[1], center[2] + z) for k in range(n)] for r, z in profile],
            material, caps=closed_ends,
        )

    def ball(self, center, radii, material, n=20):
        self.lathe(center, [(max(1e-3, math.sin(a / 12 * math.pi)) * 1.0, -math.cos(a / 12 * math.pi)) for a in range(13)], material, n)
        verts = {v for f in self.bm.faces[-1:] for v in f.verts}
        # The lathe made a unit ball at the centre: scale the last ring set in place.
        self.bm.verts.ensure_lookup_table()
        c = G(center)
        s = G(radii)
        for v in self.bm.verts[-13 * n:]:
            v.co = Vector((c.x + (v.co.x - c.x) * abs(s.x), c.y + (v.co.y - c.y) * abs(s.y), c.z + (v.co.z - c.z) * abs(s.z)))
        return verts

    def move(self, start, fn):
        """Transforms every vertex added since `start` with a function in game axes."""
        self.bm.verts.ensure_lookup_table()
        for v in self.bm.verts[start:]:
            v.co = G(fn(v.co.x, v.co.z, -v.co.y))

    @property
    def count(self):
        return len(self.bm.verts)

    def finish(self, sharp=32):
        limit = math.radians(sharp)
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        for f in self.bm.faces:
            f.smooth = True
        for e in self.bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > limit:
                e.smooth = False
        o = G(self.origin)
        for v in self.bm.verts:
            v.co -= o
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for m in self.materials:
            mesh.materials.append(m)
        obj = bpy.data.objects.new(self.name, mesh)
        obj.location = o
        bpy.context.scene.collection.objects.link(obj)
        return obj


def airfoil(chord, thick, f0=0.0, f1=1.0, n=12):
    """Closed (z, y) loop for part of a symmetric section, from chord fraction f0 to f1."""
    def half(t):
        # Sharp-nosed, thickest at 42% chord.
        return thick * chord * 0.5 * (math.sin(math.pi * t ** 0.8) ** 0.85 if 0 < t < 1 else 0) + 0.004
    ts = [f0 + (f1 - f0) * (0.5 - 0.5 * math.cos(math.pi * i / n)) for i in range(n + 1)]
    return [(t * chord, half(t), t) for t in ts] + [(t * chord, -half(t), t) for t in reversed(ts)]


def wing(part, stations, material, place, f0=0.0, f1=1.0, band=0.05, accent=None):
    """Lofts airfoils. A station is (span, height, leading edge z, chord, thickness)."""
    sections, info = [], []
    for s, h, z, chord, thick in stations:
        loop = airfoil(chord, thick, f0, f1)
        sections.append([place(s, h + y, z + dz) for dz, y, _ in loop])
        info.append([(t, chord, s) for _, _, t in loop])

    def masks(si, pi):
        t, chord, s = info[si][pi]
        width = band * 4 / max(chord, 0.6)
        return (1.0 if t < width or t > 1 - width * 0.7 else 0.0, 1.0 if accent and s >= accent else 0.0)

    part.loft(sections, material, masks=masks)


def between(stations, a, b, n=6):
    """Cuts a span range out of wing stations, with linear interpolation."""
    def at(s):
        for p, q in zip(stations, stations[1:]):
            if p[0] <= s <= q[0] + 1e-9:
                f = (s - p[0]) / (q[0] - p[0])
                return tuple(u + (v - u) * f for u, v in zip(p, q))
        return stations[-1]
    keys = sorted({a, b, *(s[0] for s in stations if a < s[0] < b), *(a + (b - a) * i / n for i in range(1, n))})
    return [at(s) for s in keys]
