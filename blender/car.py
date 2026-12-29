"""Builds the race car and writes src/assets/models/car.glb.

    python blender/car.py [--quick] [--blend PATH]

Smooth bodywork is a low control cage under a Subdivision Surface modifier.
Hard parts get a Bevel modifier. Everything is then baked to one PBR atlas.
Axes are the game's: +X right, +Y up, -Z forward, metres, origin on the road.
"""
import math
import os
import sys

import bpy  # Must load before bmesh.
import bmesh
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import G, Part, smooth_stations  # noqa: E402
from surface import Finish, atlas, bake, plain, wear  # noqa: E402

QUICK = '--quick' in sys.argv
WORK = os.environ.get('KEF_WORK', os.path.join(HERE, 'work'))
OUT = os.path.join(HERE, '..', 'src', 'assets', 'models')
FRONT, REAR = -1.75, 1.75
RADIUS = 0.36
TRACK = {'F': 0.8, 'R': 0.76}
WIDTH = {'F': 0.32, 'R': 0.42}


# --- Modifiers ---

def shape(obj, subdivide=0, bevel=0.0, segments=2, wrap=None, decimate=None):
    """Adds modifiers in Blender's stack and applies them."""
    if subdivide:
        m = obj.modifiers.new('Subdivision', 'SUBSURF')
        m.levels = m.render_levels = subdivide
    if bevel:
        m = obj.modifiers.new('Bevel', 'BEVEL')
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, segments, 'ANGLE', math.radians(38)
        m.harden_normals = True
    if wrap:
        m = obj.modifiers.new('Shrinkwrap', 'SHRINKWRAP')
        m.target, m.offset, m.wrap_mode = wrap, 0.0035, 'ABOVE_SURFACE'
    if decimate:
        m = obj.modifiers.new('Decimate', 'DECIMATE')
        m.ratio = decimate
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
    obj.modifiers.clear()
    obj.data = mesh
    return obj


def join(name, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    objects[0].data.name = name
    return objects[0]


# --- Shapes ---

def ring(z, rx, ry, y, power, n=16, x=0.0):
    out = []
    for i in range(n):
        a = (i + 0.5) / n * math.tau
        c, s = math.cos(a), math.sin(a)
        out.append((x + math.copysign(abs(c) ** (2 / power), c) * rx, y + math.copysign(abs(s) ** (2 / power), s) * ry, z))
    return out


def pod_ring(side, z, inner, outer, bottom, top, undercut, n=16):
    cx, cy, hx, hy = (inner + outer) / 2, (bottom + top) / 2, (outer - inner) / 2, (top - bottom) / 2
    out = []
    for px, py, _ in ring(0, hx, hy, 0, 4.6, n):
        tuck = undercut * (-py / hy) ** 1.4 if px > 0 and py < 0 else 0
        out.append((side * (cx + px - tuck), cy + py, z))
    return out


def shrink(section, k, dz):
    cx = sum(p[0] for p in section) / len(section)
    cy = sum(p[1] for p in section) / len(section)
    return [(cx + (x - cx) * k[0], cy + (y - cy) * k[1], z + dz) for x, y, z in section]


def duct(part, sections, skin, inside, k=(0.86, 0.8), depth=0.16):
    """Closed at the tail, open at the first section, with a rolled lip into a dark throat."""
    front = sections[0]
    lip = shrink(front, tuple(0.5 + v / 2 for v in k), -0.012)
    mouth = shrink(front, k, 0.004)
    part.loft([lip, *sections], skin, caps=False)
    part.bm.verts.ensure_lookup_table()
    tail = part.bm.faces.new(part.bm.verts[-len(front):])
    tail.material_index = part.slot(skin)
    a = part.loft([lip, mouth], skin, caps=False)
    b = part.loft([mouth, shrink(front, k, depth * 0.3), shrink(front, tuple(v * 0.9 for v in k), depth)], inside, caps=False)
    part.bm.verts.ensure_lookup_table()
    n = len(front)
    end = part.bm.faces.new([part.bm.verts[-n + i] for i in range(n)])
    end.material_index = part.slot(inside)
    bmesh.ops.recalc_face_normals(part.bm, faces=a + b + [end])
    bmesh.ops.reverse_faces(part.bm, faces=a + b + [end])


def plate(part, outline, x, thick, material, bend=None):
    """A panel cut from a side-view outline of (z, y) points."""
    f = bend or (lambda z, y: 0)
    part.loft([[(x + dx + f(z, y), y, z) for z, y in outline] for dx in (-thick / 2, thick / 2)], material)


def strip(part, rows, thick, material, along='z'):
    """A panel that curves. Rows run along the car as (z, low y, high y, x), or up it as (y, front z, back z, x)."""
    h = thick / 2
    out = []
    for k, a, b, x in smooth_stations(rows, 3):
        ends = [(x + dx, (a, b)[e]) for dx, e in ((-h, 0), (h, 0), (h, 1), (-h, 1))]
        out.append([(px, q, k) if along == 'z' else (px, k, q) for px, q in ends])
    part.loft(out, material)


def bar(part, a, b, chord, thick, material, n=10):
    """Aerofoil-section strut from a to b. The chord follows the car's length."""
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    fore = (Vector((0, 0, 1)) - axis * axis.z)
    fore = fore.normalized() if fore.length > 0.1 else Vector((1, 0, 0))
    up = axis.cross(fore)
    loop = [(math.cos(i / n * math.tau) * chord / 2, math.sin(i / n * math.tau) * thick / 2) for i in range(n)]
    part.loft([[tuple(p + fore * u + up * v) for u, v in loop] for p in (a, b)], material)


def tube(part, points, width, height, material, n=10, per=4):
    pts = [Vector(p) for p in smooth_stations(points, per)]
    rows = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = t.cross(Vector((0, 1, 0))).normalized() if abs(t.y) < 0.97 else Vector((1, 0, 0))
        up = side.cross(t)
        w, h = (width(i / (len(pts) - 1)), height(i / (len(pts) - 1))) if callable(width) else (width, height)
        rows.append([tuple(p + side * math.cos(k / n * math.tau) * w + up * math.sin(k / n * math.tau) * h) for k in range(n)])
    part.loft(rows, material)


def foil(part, stations, material, n=9, camber=0.34, thick=0.10):
    """Inverted, cambered wing element. A station is (x, y, leading edge z, chord, angle)."""
    rows = []
    for x, y, z, chord, angle in smooth_stations(stations, 3):
        c, s = math.cos(angle), math.sin(angle)
        def at(t, side):
            up = -camber * t * (1 - t) * chord + side * (thick * chord * 1.9 * math.sqrt(t) * (1 - t) + 0.0022)
            return (x, y + t * chord * s + up * c, z + t * chord * c - up * s)
        ts = [0.5 - 0.5 * math.cos(math.pi * i / n) for i in range(n + 1)]
        rows.append([at(t, 1) for t in ts] + [at(t, -1) for t in reversed(ts)])
    part.loft(rows, material)


# --- Finishes. Colour here is for parts that every team shares. ---

def seams(f, cuts, width=0.0035):
    """Panel gaps at fixed stations along the car, plus one along the waist."""
    sep = f.node('ShaderNodeSeparateXYZ')
    f.link(f.position(), sep.inputs[0])
    lines = None
    for z in cuts:
        d = f.math('ABSOLUTE', f.math('ADD', sep.outputs[1], z))
        line = f.math('SUBTRACT', 1.0, f.ramp(d, width * 0.6, width * 1.6))
        lines = line if lines is None else f.math('MAXIMUM', lines, line)
    return lines


def finishes():
    paint = Finish('SkinPaint')
    gap = seams(paint, (-2.28, -1.12, 0.34, 1.02, 1.72))
    dust = paint.ramp(paint.noise(6.0), 0.48, 0.75)
    paint.finish(paint.mix(gap, (1, 1, 1, 1), (0.03, 0.03, 0.03, 1)), paint.math('ADD', paint.math('MULTIPLY', dust, 0.12), 0.26), 0.0, paint.math('MULTIPLY', gap, -0.5))

    carbon = Finish('SkinCarbon')
    tone = carbon.ramp(carbon.noise(3.0), 0.3, 0.7)
    chips = wear(carbon, 0.6)
    base = carbon.mix(tone, (0.012, 0.012, 0.014, 1), (0.022, 0.022, 0.025, 1))
    carbon.finish(carbon.mix(chips, base, (0.16, 0.15, 0.14, 1)), carbon.blend(tone, 0.34, 0.5), 0.25)

    dark = Finish('SkinDark')
    dark.finish((0.006, 0.006, 0.007, 1), 0.72, 0.0)

    suit = Finish('SkinSuit')
    fold = suit.noise(16.0, 3.0, (1, 0.4, 1))
    suit.finish(suit.mix(suit.ramp(fold, 0.3, 0.7), (0.035, 0.035, 0.04, 1), (0.07, 0.07, 0.08, 1)), 0.85, 0.0, suit.math('MULTIPLY', fold, 0.6))

    belt = Finish('SkinBelt')
    belt.finish((0.75, 0.2, 0.01, 1), 0.7, 0.0)

    steel = Finish('SkinSteel')
    steel.finish((0.32, 0.3, 0.28, 1), 0.3, 0.9)

    plank = Finish('SkinPlank')
    rub = plank.ramp(plank.noise(5.0, 4.0, (3, 0.3, 1)), 0.4, 0.7)
    plank.finish(plank.mix(rub, (0.05, 0.035, 0.02, 1), (0.13, 0.09, 0.05, 1)), 0.6, 0.0)
    return dict(paint=paint, carbon=carbon, dark=dark, suit=suit, belt=belt, steel=steel, plank=plank)


def tyre_finishes():
    """Rubber, painted sidewall band and rim, all by radius from the axle."""
    rubber = Finish('SkinTyre')
    sep = rubber.node('ShaderNodeSeparateXYZ')
    # Wheels are baked standing at the origin, so object space is wheel space.
    coord = rubber.node('ShaderNodeTexCoord')
    rubber.link(coord.outputs['Object'], sep.inputs[0])
    y, z = sep.outputs[1], sep.outputs[2]
    r = rubber.math('SQRT', rubber.math('ADD', rubber.math('MULTIPLY', y, y), rubber.math('MULTIPLY', z, z)))
    angle = rubber.math('ARCTAN2', y, z)
    arc = rubber.math('GREATER_THAN', rubber.math('ABSOLUTE', rubber.math('SINE', angle)), 0.42)
    band = rubber.math('MULTIPLY', rubber.math('MULTIPLY', rubber.math('GREATER_THAN', r, 0.287), rubber.math('LESS_THAN', r, 0.306)), arc)
    tread = rubber.ramp(r, 0.345, 0.352)
    grain = rubber.noise(60.0, 5.0)
    ink = rubber.mix(rubber.math('MULTIPLY', tread, rubber.ramp(grain, 0.35, 0.7)), (0.009, 0.009, 0.0095, 1), (0.03, 0.028, 0.027, 1))
    rubber.finish(rubber.mix(band, ink, (0.86, 0.5, 0.01, 1)), rubber.blend(tread, 0.62, 0.86), 0.0, rubber.math('MULTIPLY', rubber.math('MULTIPLY', grain, tread), 0.12))

    rim = Finish('SkinRim')
    rim.finish(rim.mix(wear(rim), (0.02, 0.021, 0.024, 1), (0.3, 0.3, 0.3, 1)), 0.27, 0.8)
    nut = Finish('SkinNut')
    nut.finish((0.95, 0.24, 0.0, 1), 0.3, 0.7)
    return dict(rubber=rubber, rim=rim, nut=nut)


# --- The car ---

def build_smooth(mat, level=2):
    """Nose, tub, airbox and sidepods: low cages that the Subdivision Surface modifier rounds off."""
    paint, dark = mat['paint'].material, mat['dark'].material

    # Cage: twelve rings from nose tip to gearbox.
    hull = Part('Hull')
    hull.loft([ring(*r) for r in (
        (-2.86, 0.05, 0.016, 0.192, 2.2), (-2.74, 0.115, 0.04, 0.208, 2.6), (-2.35, 0.145, 0.078, 0.268, 2.9),
        (-1.8, 0.182, 0.122, 0.36, 3.2), (-1.25, 0.24, 0.17, 0.43, 3.5), (-0.8, 0.30, 0.205, 0.45, 3.7),
        (-0.3, 0.355, 0.225, 0.445, 3.7), (0.3, 0.365, 0.235, 0.44, 3.4), (0.85, 0.33, 0.265, 0.43, 2.9),
        (1.45, 0.225, 0.24, 0.41, 2.5), (2.0, 0.125, 0.15, 0.37, 2.3), (2.36, 0.07, 0.085, 0.35, 2.1))], paint)
    hull = shape(hull.finish(180), level)
    # The cockpit is cut out with a boolean. Its walls keep the cutter's dark material.
    hull.data.materials.append(dark)
    cut = Part('Cutter')
    cut.loft([[(x * w, y, -0.24 + z * d) for x, z in [(math.copysign(abs(math.cos(a)) ** 0.7, math.cos(a)), math.copysign(abs(math.sin(a)) ** 0.8, math.sin(a))) for a in [k / 28 * math.tau for k in range(28)]]]
              for y, w, d in ((0.34, 0.2, 0.44), (0.56, 0.235, 0.52), (0.9, 0.25, 0.56))], dark)
    cutter = cut.finish(40)
    m = hull.modifiers.new('Cockpit', 'BOOLEAN')
    m.object, m.operation, m.solver, m.material_mode = cutter, 'DIFFERENCE', 'EXACT', 'TRANSFER'
    hull = shape(hull)
    bpy.data.objects.remove(cutter)

    air = Part('Airbox')
    duct(air, [ring(*r) for r in (
        (0.27, 0.13, 0.125, 0.862, 2.8), (0.42, 0.155, 0.15, 0.845, 2.8), (0.72, 0.17, 0.215, 0.76, 2.6),
        (1.2, 0.135, 0.235, 0.645, 2.3), (1.75, 0.078, 0.19, 0.53, 2.1), (2.2, 0.032, 0.115, 0.44, 2.0))], paint, dark, (0.84, 0.8), 0.2)
    pods = Part('Pods')
    for side in (-1, 1):
        duct(pods, [pod_ring(side, *r) for r in (
            (-0.5, 0.35, 0.79, 0.44, 0.6, 0.02), (-0.3, 0.28, 0.805, 0.37, 0.625, 0.1), (0.15, 0.2, 0.80, 0.18, 0.615, 0.27),
            (0.7, 0.14, 0.755, 0.1, 0.53, 0.3), (1.2, 0.08, 0.56, 0.08, 0.4, 0.16), (1.72, 0.03, 0.32, 0.08, 0.25, 0.06))], paint, dark, (0.9, 0.78), 0.18)
    return [hull, shape(air.finish(180), level), shape(pods.finish(180), level)]


def build_body(mat):
    paint, carbon, dark = mat['paint'].material, mat['carbon'].material, mat['dark'].material
    suit, belt, steel, plank = (mat[k].material for k in ('suit', 'belt', 'steel', 'plank'))
    smooth = build_smooth(mat)

    # Crisp painted panels: subdivision would melt them, so they get bevels.
    crisp = Part('Panels')
    plate(crisp, [(0.75, 0.93), (1.35, 0.865), (2.02, 0.80), (2.1, 0.5), (1.5, 0.58), (0.8, 0.78)], 0, 0.016, paint)
    for side in (-1, 1):
        strip(crisp, [(-2.98, 0.05, 0.105, side * 0.915), (-2.84, 0.048, 0.18, side * 0.925), (-2.6, 0.048, 0.285, side * 0.935), (-2.38, 0.055, 0.335, side * 0.95), (-2.22, 0.085, 0.335, side * 0.985)], 0.013, paint)
        strip(crisp, [(0.45, 2.24, 2.5, side * 0.44), (0.55, 2.16, 2.6, side * 0.485), (0.66, 2.13, 2.69, side * 0.503), (0.82, 2.13, 2.745, side * 0.506), (0.95, 2.18, 2.75, side * 0.506), (0.985, 2.26, 2.7, side * 0.506)], 0.014, paint, 'y')
        crisp.box((side * 0.62, 0.725, -0.42), (0.2, 0.062, 0.075), paint)
        crisp.box((side * 0.62, 0.785, -0.40), (0.23, 0.01, 0.1), paint)
    smooth.append(shape(crisp.finish(38), 0, 0.005, 2))

    wings = Part('Wings')
    # y, leading edge z, chord, angle, rise, inner end
    for y, z, chord, angle, rise, inner in ((0.082, -2.97, 0.3, 0.05, 0, 0), (0.122, -2.76, 0.19, 0.24, 0.03, 0.1), (0.172, -2.63, 0.17, 0.42, 0.04, 0.125), (0.232, -2.53, 0.15, 0.58, 0.04, 0.145)):
        for side in (-1, 1):
            spans = (inner, 0.24, 0.5, 0.74, 0.935)
            foil(wings, [(side * x, y + rise * (k / 4) ** 2, z + 0.15 * (k / 4) ** 2, chord * (1 - 0.2 * k / 4), angle * (0.5 + 0.5 * math.sin(math.pi * min(1, k / 4 + 0.15)))) for k, x in enumerate(spans)], paint)
    foil(wings, [(x, 0.80 + 0.035 * (abs(x) / 0.49) ** 2.4, 2.2, 0.3, 0.16) for x in (-0.505, -0.25, 0, 0.25, 0.505)], paint, 11)
    smooth.append(wings.finish(40))
    body = join('Paint', smooth)

    black = Part('Carbon')
    # Floor with a raised, curled edge, then plank and diffuser.
    outline = [(0.3, -1.02), (0.6, -0.92), (0.7, -0.72), (0.785, -0.2), (0.795, 0.6), (0.79, 1.28), (0.62, 1.42), (0.54, 1.5), (0.54, 2.02)]
    loop = [(x, z) for x, z in outline] + [(-x, z) for x, z in reversed(outline)]
    black.loft([[(x, y, z) for x, z in loop] for y in (0.048, 0.072)], carbon)
    black.box((0, 0.036, 0.1), (0.3, 0.02, 2.5), plank)
    black.loft([[(x, y + (0.055 + 0.17 * k ** 1.4), 2.0 + 0.5 * k) for x, y in ((-0.53, 0), (0.53, 0), (0.53, 0.018), (-0.53, 0.018))] for k in (0, 0.25, 0.5, 0.75, 1)], carbon)
    for x in (-0.52, -0.34, -0.17, 0.17, 0.34, 0.52):
        plate(black, [(1.8, 0.06), (2.46, 0.09), (2.5, 0.24), (2.2, 0.14), (1.95, 0.075)], x, 0.012, carbon)
    for side in (-1, 1):
        for i, (x, z, h) in enumerate(((0.38, -1.0, 0.2), (0.48, -0.97, 0.22), (0.58, -0.92, 0.23), (0.66, -0.84, 0.22))):
            plate(black, [(z, 0.05), (z + 0.5, 0.05), (z + 0.46, h), (z + 0.08, h - 0.03)], side * x, 0.009, carbon, lambda zz, y, s=side, z0=z: s * 0.1 * max(0, (zz - z0) / 0.5) ** 2)
        plate(black, [(0.55, 0.07), (1.4, 0.07), (1.32, 0.125), (0.7, 0.115)], side * 0.785, 0.01, carbon)
        black.box((side * 0.93, 0.05, -2.52), (0.09, 0.011, 0.4), carbon)
        bar(black, (side * 0.32, 0.63, -0.45), (side * 0.55, 0.715, -0.42), 0.045, 0.011, carbon)
        bar(black, (side * 0.5, 0.6, -0.2), (side * 0.6, 0.7, -0.4), 0.03, 0.009, carbon)
        # Exhaust-side winglets and mirror glass.
        for k in range(3):
            black.box((side * 0.145, 0.25 + 0.05 * k, 2.28), (0.12, 0.007, 0.07), carbon)
        black.box((side * 0.62, 0.725, -0.381), (0.175, 0.046, 0.004), steel)
        for i in range(7):
            black.box((side * (0.5 - i * 0.012), 0.632 - i * 0.017 - 0.0006 * i * i, 0.2 + i * 0.085), (0.2, 0.012, 0.03), dark, lambda x, y, z, a=0.3: (x, y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a)))
        for z0 in (0.0, 0.03):
            bar(black, (side * 0.055, 0.42, 2.16 + z0), (side * 0.055, 0.835, 2.36 + z0), 0.07, 0.012, carbon)
    for x in (-0.055, 0.055):
        bar(black, (x, 0.16, -2.75), (x, 0.11, -2.82), 0.14, 0.012, carbon)
    black.box((0, 0.35, 2.42), (0.15, 0.15, 0.12), carbon)
    black.lathe((0, 0.485, 2.3), [(0.05, -0.2), (0.058, 0.14), (0.05, 0.14), (0.046, -0.1)], steel, 20)
    black.box((0, 1.0, 0.5), (0.24, 0.026, 0.085), carbon)
    black.box((0, 0.985, 0.5), (0.035, 0.05, 0.06), carbon)
    black.lathe((0, 0.265, -2.45), [(0.012, -0.3), (0.012, -0.02)], carbon, 8)
    hard = shape(black.finish(38), 0, 0.0035, 2)
    beams = Part('Beams')
    for y, z, chord, angle in ((0.335, 2.24, 0.22, 0.34), (0.43, 2.33, 0.19, 0.5)):
        foil(beams, [(x, y + 0.02 * (abs(x) / 0.46) ** 2, z, chord, angle) for x in (-0.47, -0.24, 0, 0.24, 0.47)], carbon)
    halo = Part('Halo')
    tube(halo, [(-0.3, 0.665, 0.42), (-0.318, 0.80, 0.24), (-0.31, 0.875, -0.02), (-0.235, 0.905, -0.42), (0, 0.912, -0.63), (0.235, 0.905, -0.42), (0.31, 0.875, -0.02), (0.318, 0.80, 0.24), (0.3, 0.665, 0.42)], 0.034, 0.022, carbon, 10, 4)
    tube(halo, [(0, 0.905, -0.62), (0, 0.82, -0.69), (0, 0.70, -0.80), (0, 0.6, -0.92)], lambda t: 0.016 + 0.014 * t, lambda t: 0.03 + 0.02 * t, carbon, 8, 3)
    fairing = Part('Fairing')
    tube(fairing, [(-0.24, 0.936, -0.32), (-0.13, 0.94, -0.56), (0, 0.94, -0.645), (0.13, 0.94, -0.56), (0.24, 0.936, -0.32)], 0.03, 0.007, carbon, 8, 4)
    carbon_obj = join('Carbon', [hard, beams.finish(40), shape(halo.finish(180), 1), fairing.finish(60)])

    # Driver: shoulders, collar, belts, arms and wheel. Hidden for the cockpit camera.
    crew = Part('Driver')
    crew.loft([ring(z, rx, ry, y, 2.6, 14) for z, rx, ry, y in ((-0.3, 0.1, 0.05, 0.55), (-0.2, 0.18, 0.09, 0.565), (-0.04, 0.215, 0.105, 0.585), (0.14, 0.2, 0.12, 0.6), (0.24, 0.12, 0.07, 0.6))], suit)
    for side in (-1, 1):
        tube(crew, [(side * 0.17, 0.6, -0.1), (side * 0.205, 0.56, -0.28), (side * 0.165, 0.63, -0.44)], lambda t: 0.05 - 0.016 * t, lambda t: 0.05 - 0.016 * t, suit, 10, 4)
        crew.ball((side * 0.145, 0.665, -0.475), (0.036, 0.046, 0.036), suit, 12)
        tube(crew, [(side * 0.085, 0.705, 0.08), (side * 0.088, 0.70, -0.04), (side * 0.075, 0.648, -0.2)], 0.024, 0.006, belt, 8, 4)
    crew.loft([ring(z, rx, ry, y, 2.4, 14) for z, rx, ry, y in ((-0.14, 0.09, 0.02, 0.675), (-0.05, 0.13, 0.028, 0.69), (0.06, 0.12, 0.03, 0.695))], dark)
    crew = shape(crew.finish(180), 1)
    wheel = Part('Wheel')
    wheel.box((0, 0.69, -0.5), (0.24, 0.125, 0.018), carbon)
    for side in (-1, 1):
        wheel.box((side * 0.135, 0.69, -0.5), (0.03, 0.14, 0.034), dark)
    rest = Part('Rest')
    tube(rest, [(-0.2, 0.7, 0.02), (-0.165, 0.735, 0.17), (0, 0.745, 0.235), (0.165, 0.735, 0.17), (0.2, 0.7, 0.02)], 0.05, 0.075, dark, 10, 4)
    driver = join('Driver', [crew, shape(wheel.finish(38), 0, 0.006, 3), rest.finish(180)])

    flap = Part('Flap', (0, 0.885, 2.46))
    foil(flap, [(x, 0.885, 2.46, 0.19, 0) for x in (-0.49, -0.24, 0, 0.24, 0.49)], paint, 9)
    flap = flap.finish(40)
    return body, carbon_obj, driver, flap


def build_helmet():
    """Shell in the driver's colour, and a separate visor."""
    shell = plain('Helmet', (1, 1, 1), 0.3)
    glass = plain('Visor', (0.03, 0.035, 0.05), 0.06, 0.9)
    head = Part('Helmet', (0, 0.72, -0.02))
    rows = [ring(z, rx, ry, y, 2.3, 14) for z, rx, ry, y in ((-0.215, 0.06, 0.045, 0.765), (-0.175, 0.105, 0.09, 0.785), (-0.06, 0.135, 0.135, 0.80), (0.05, 0.128, 0.128, 0.80), (0.11, 0.08, 0.085, 0.79))]
    head.loft(rows, shell)
    # Spoiler lip and chin vent.
    tube(head, [(-0.09, 0.905, 0.06), (0, 0.925, 0.085), (0.09, 0.905, 0.06)], 0.02, 0.006, shell, 8, 3)
    head = shape(head.finish(180), 2)
    v = Part('Visor', (0, 0.72, -0.02))
    for y0, y1, mat, grow in ((0.772, 0.842, glass, 1.0),):
        rows = []
        for k in range(5):
            y = y0 + (y1 - y0) * k / 4
            fall = math.sqrt(max(0.05, 1 - ((y - 0.8) / 0.142) ** 2))
            rows.append([(math.sin(a) * 0.1395 * fall * grow, y, -0.055 - math.cos(a) * (0.158 * fall) * grow) for a in [(-0.5 + i / 18) * math.pi * 1.04 for i in range(19)]])
        v.loft(rows, mat, closed=False, caps=False)
    return head, v.finish(60)


def build_corner(axle, mats):
    """Upright, drum and wheel winglet. They steer with the wheel but do not spin."""
    carbon, steel = mats['carbon'].material, mats['steel'].material
    w = WIDTH[axle] / 2
    p = Part(f'Upright_{axle}')
    # Left side: the car is toward +X.
    rot = lambda x, y, z: (z, y, -x)
    p.lathe((0, 0, 0), [(0.21, 0), (0.214, 0.03), (0.214, w * 0.9), (0.19, w * 1.02), (0.05, w * 1.02)], carbon, 28)
    p.move(0, rot)
    p.box((w * 1.05, 0.02, -0.08), (0.05, 0.2, 0.09), carbon)
    p.box((w * 0.62, -0.02, 0.17), (0.07, 0.1, 0.06), steel)
    if axle == 'F':
        sweep = [(0.27, -0.1), (0.35, 0.0), (0.385, 0.1), (0.392, 0.19), (0.375, 0.28)]
        p.loft([[(x, y + dy, z) for x, dy in ((0.03, 0), (w * 1.12, 0), (w * 1.12, 0.007), (0.03, 0.007))] for y, z in sweep], carbon)
        plate(p, [(-0.12, 0.05), (0.12, 0.05), (0.16, 0.38), (0.06, 0.37), (-0.06, 0.29)], w * 1.12, 0.008, carbon)
    return shape(p.finish(38), 0, 0.004, 2)


def build_wheel(axle, mats):
    rubber, rim, nut = (mats[k].material for k in ('rubber', 'rim', 'nut'))
    w, R = WIDTH[axle] / 2, RADIUS
    rot = lambda x, y, z: (z, y, -x)
    t = Part(f'Tyre_{axle}')
    side = [(0.236, 0.90), (0.25, 0.97), (0.285, 1.0), (0.315, 0.985), (R - 0.018, 0.93), (R - 0.005, 0.84), (R, 0.7)]
    t.lathe((0, 0, 0), [(r, -w * k) for r, k in side] + [(R + 0.001, 0)] + [(r, w * k) for r, k in reversed(side)], rubber, 48)
    # The outer face of a left wheel points to -X, which is -Z before the turn.
    t.lathe((0, 0, 0), [(0.238, -w * 0.94), (0.232, -w * 0.95), (0.224, -w * 0.86), (0.222, w * 0.9), (0.238, w * 0.92)], rim, 48)
    t.lathe((0, 0, 0), [(0.224, -w * 0.88), (0.205, -w * 0.9), (0.198, -w * 0.84)], rim, 48)
    t.lathe((0, 0, 0), [(0.002, -w * 0.62), (0.055, -w * 0.62), (0.075, -w * 0.52), (0.08, -w * 0.3)], rim, 32)
    for k in range(9):
        a0 = k / 9 * math.tau
        rows = []
        for r, x, half, deep in ((0.05, 0.6, 0.022, 0.02), (0.1, 0.62, 0.012, 0.018), (0.16, 0.74, 0.011, 0.014), (0.212, 0.85, 0.02, 0.012)):
            a = a0 + (r - 0.05) * 1.5
            c, s = math.cos(a), math.sin(a)
            rows.append([(c * r - s * u, s * r + c * u, -w * x + d) for u, d in ((-half, 0), (half, 0), (half, deep), (-half, deep))])
        t.loft(rows, rim)
    t.lathe((0, 0, 0), [(0.002, -w * 0.72), (0.02, -w * 0.72), (0.026, -w * 0.68), (0.03, -w * 0.55)], nut, 6)
    t.move(0, rot)
    return shape(t.finish(34), 0, 0.0022, 2)


def rig_points():
    """Suspension pick-up points for the left side: on the chassis, and on the upright."""
    F = [((-0.17, 0.485, -1.46), (0.10, 0.12, 0.03)), ((-0.17, 0.475, -2.08), (0.10, 0.12, -0.03)),
         ((-0.13, 0.29, -1.42), (0.10, -0.12, 0.03)), ((-0.13, 0.27, -2.1), (0.10, -0.12, -0.03)),
         ((-0.19, 0.50, -1.74), (0.13, -0.09, 0.0)), ((-0.17, 0.40, -1.98), (0.12, 0.05, -0.11))]
    R = [((-0.16, 0.46, 1.36), (0.15, 0.11, -0.03)), ((-0.13, 0.45, 2.06), (0.15, 0.11, 0.03)),
         ((-0.12, 0.2, 1.3), (0.15, -0.13, -0.03)), ((-0.1, 0.2, 2.1), (0.15, -0.13, 0.03)),
         ((-0.05, 0.37, 1.75), (0.1, 0.0, 0.0)), ((-0.12, 0.34, 2.08), (0.14, -0.02, 0.13))]
    out = []
    for axle, pairs in (('F', F), ('R', R)):
        for i, (a, b) in enumerate(pairs):
            for kind, p in (('In', a), ('Out', b)):
                e = bpy.data.objects.new(f'{kind}_{axle}{i}', None)
                e.location = G(p)
                bpy.context.scene.collection.objects.link(e)
                out.append(e)
    return out


def build_arm(mats):
    """One metre of strut along -Z. The game stretches an instance between each pair of points."""
    a = Part('Arm')
    n = 12
    # (length, chord, thickness)
    a.loft([[(math.cos(i / n * math.tau) * c / 2, math.sin(i / n * math.tau) * t / 2, -z) for i in range(n)] for z, c, t in ((0, 0.066, 0.02), (0.12, 0.052, 0.015), (0.85, 0.05, 0.015), (1, 0.03, 0.022))], mats['carbon'].material)
    return a.finish(60)


def build_decals(target):
    """Flat grids with their own UVs, wrapped onto the finished bodywork."""
    made = []
    def grid(center, size, cell, axes, nx=14, ny=7):
        """`axes` gives the car-space directions of the text's right and up."""
        right, up = Vector(axes[0]).normalized(), Vector(axes[1]).normalized()
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UVMap')
        rows = [[bm.verts.new(G(Vector(center) + right * size[0] * (i / nx - 0.5) + up * size[1] * (j / ny - 0.5))) for i in range(nx + 1)] for j in range(ny + 1)]
        for j in range(ny):
            for i in range(nx):
                f = bm.faces.new((rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]))
                f.smooth = True
                for loop, (u, v) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
                    loop[uv].uv = (cell[0] + (cell[1] - cell[0]) * u / nx, v / ny)
        mesh = bpy.data.meshes.new('Decal')
        bm.to_mesh(mesh)
        o = bpy.data.objects.new('Decal', mesh)
        o.data.materials.append(bpy.data.materials.get('Decal') or plain('Decal', (1, 1, 1), 0.3))
        bpy.context.scene.collection.objects.link(o)
        m = o.modifiers.new('Shrinkwrap', 'SHRINKWRAP')
        m.target, m.offset = target, 0.0035
        m.wrap_method, m.use_negative_direction, m.use_positive_direction = 'NEAREST_SURFACEPOINT', True, True
        made.append(shape(o))
    # Sheet columns: number 0 to 0.25, name 0.25 to 0.75, small print 0.75 to 1.
    NUMBER, NAME, SMALL = (0, 0.25), (0.25, 0.75), (0.75, 1)
    # Read from the front, as on a real nose.
    grid((0, 0.50, -1.72), (0.26, 0.195), NUMBER, ((-1, 0, 0), (0, 0.22, -1)))
    for side in (-1, 1):
        back = (0, 0, -side)
        grid((side * 0.86, 0.455, 0.16), (0.82, 0.154), NAME, (back, (0, 1, 0)), 26, 8)
        grid((side * 0.03, 0.755, 1.62), (0.3, 0.225), NUMBER, (back, (0, 1, 0)))
        grid((side * 0.55, 0.80, 2.44), (0.4, 0.15), SMALL, (back, (0, 1, 0)))
        grid((side * 0.25, 0.37, -1.62), (0.42, 0.158), SMALL, (back, (0, 1, 0)))
    return join('Decals', made)


def build_lights():
    red, screen, ember = plain('Tail', (1, 0.02, 0.01), 0.4, 0, 8), plain('Screen', (0.1, 0.8, 1), 0.4, 0, 3), plain('Ember', (1, 0.2, 0.03), 0.6, 0, 6)
    p = Part('Tail')
    p.box((0, 0.35, 2.486), (0.075, 0.105, 0.012), red)
    for side in (-1, 1):
        p.box((side * 0.505, 0.74, 2.752), (0.012, 0.28, 0.008), red)
    tail = shape(p.finish(), 0, 0.003, 2)
    s = Part('Screen')
    s.box((0, 0.70, -0.4895), (0.105, 0.055, 0.003), screen)
    s.box((0, 0.985, 0.455), (0.02, 0.014, 0.004), screen)
    discs = []
    for axle in 'FR':
        d = Part(f'Disc_{axle}')
        w = WIDTH[axle] / 2
        d.lathe((0, 0, 0), [(0.125, -w * 0.42), (0.19, -w * 0.42), (0.19, -w * 0.3), (0.125, -w * 0.3)], ember, 36)
        d.move(0, lambda x, y, z: (z, y, -x))
        discs.append(d.finish(30))
    return [tail, s.finish(), *discs]


def build_face(image_material):
    """Thin cover that carries the photographed wheel. The game smears it round the axle at speed."""
    out = []
    for axle in 'FR':
        w = WIDTH[axle] / 2
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UVMap')
        n = 48
        rings = [(0.001, w * 0.9), (0.12, w * 0.92), (0.235, w * 0.985), (0.285, w * 1.012), (0.318, w * 1.0)]
        rows = [[bm.verts.new(G((-x, r * math.sin(k / n * math.tau), r * math.cos(k / n * math.tau)))) for k in range(n)] for r, x in rings]
        for a, b in zip(rows, rows[1:]):
            for k in range(n):
                bm.faces.new((a[k], b[k], b[(k + 1) % n], a[(k + 1) % n])).smooth = True
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for f in bm.faces:
            for loop in f.loops:
                p = loop.vert.co  # Blender axes: game z is -y, game y is z.
                loop[uv].uv = (0.5 + -p.y / 0.72, 0.5 + p.z / 0.72)
        mesh = bpy.data.meshes.new(f'Face_{axle}')
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(image_material)
        o = bpy.data.objects.new(f'Face_{axle}', mesh)
        bpy.context.scene.collection.objects.link(o)
        out.append(o)
    if any(p.normal.x > 0.2 for p in out[0].data.polygons):
        for o in out:
            o.data.flip_normals()
    return out


def photograph_wheel(wheel, path):
    """Ray-traced, square-on picture of the outer wheel face with a clear background."""
    scene = bpy.context.scene
    cam = bpy.data.objects.new('FaceCam', bpy.data.cameras.new('FaceCam'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', 0.72
    cam.location = G((-3, 0, 0))
    # Looking along +X with +Y up. Image right is +Z, which matches the face UVs.
    cam.rotation_euler = Vector((1, 0, 0)).to_track_quat('-Z', 'Z').to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam
    world = bpy.data.worlds.new('Flat')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
    scene.world = world
    hidden = [o for o in scene.objects if o is not wheel and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    size = 256 if QUICK else 512
    r = scene.render
    r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.film_transparent = 'CYCLES', size, size, 100, True
    scene.cycles.samples, scene.cycles.use_denoising = 32, False
    scene.view_settings.view_transform = 'Standard'
    r.image_settings.file_format, r.image_settings.color_mode = 'PNG', 'RGBA'
    r.filepath = path
    bpy.ops.render.render(write_still=True)
    for o in hidden:
        o.hide_render = False
    bpy.data.objects.remove(cam)
    r.film_transparent = False


def ground_shadow(path):
    """How much sky the road sees under and around the car, traced by Cycles onto a plane."""
    mesh = bpy.data.meshes.new('Ground')
    w, l = 1.8, 3.8
    mesh.from_pydata([G((x, 0, z)) for x, z in ((-w, l), (w, l), (w, -l), (-w, -l))], [], [(0, 1, 2, 3)])
    uv = mesh.uv_layers.new(name='UVMap')
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    o = bpy.data.objects.new('Ground', mesh)
    bpy.context.scene.collection.objects.link(o)
    m = plain('Ground', (1, 1, 1), 1.0)
    mesh.materials.append(m)
    image = bpy.data.images.new('ground', 128, 256)
    image.colorspace_settings.name = 'Non-Color'
    n = m.node_tree.nodes.new('ShaderNodeTexImage')
    n.image = image
    m.node_tree.nodes.active = n
    stand = []
    for a, z, t in (('F', FRONT, TRACK['F']), ('R', REAR, TRACK['R'])):
        for side in (-1, 1):
            c = bpy.data.objects[f'Tyre_{a}'].copy()
            bpy.context.scene.collection.objects.link(c)
            c.location = G((side * t, RADIUS, z))
            stand.append(c)
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.context.scene.cycles.samples = 32 if QUICK else 256
    bpy.ops.object.bake(type='AO')
    image.filepath_raw, image.file_format = path, 'PNG'
    image.save()
    for c in stand:
        bpy.data.objects.remove(c)
    b = m.node_tree.nodes['Principled BSDF']
    m.node_tree.links.new(n.outputs[0], b.inputs['Base Color'])
    return o


def face_material(path):
    m = bpy.data.materials.new('Face')
    m.use_nodes = True
    t, b = m.node_tree, m.node_tree.nodes['Principled BSDF']
    n = t.nodes.new('ShaderNodeTexImage')
    n.image = bpy.data.images.load(path)
    t.links.new(n.outputs[0], b.inputs['Base Color'])
    t.links.new(n.outputs[1], b.inputs['Alpha'])
    b.inputs['Roughness'].default_value = 0.45
    return m


def export(objects, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_image_format='WEBP', export_image_quality=90, export_tangents=False,
        export_vertex_color='NONE', export_attributes=False, export_animations=False,
    )
    for prefix in ('Hi', 'Lo'):
        print(prefix, sum(len(p.vertices) - 2 for o in objects if o.name.startswith(prefix) for p in o.data.polygons), 'triangles')
    print('exported', os.path.getsize(path) // 1024, 'KB', flush=True)


def main():
    os.makedirs(WORK, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats, rubber = finishes(), tyre_finishes()
    body, carbon, driver, flap = build_body(mats)
    uprights = [build_corner(a, mats) for a in 'FR']
    arm = build_arm(mats)
    chassis = [body, carbon, driver, flap, *uprights, arm]
    # Parts baked away from the car must not shade it.
    for i, o in enumerate([*uprights, arm]):
        o.location.x += 6 + 2 * i
    atlas(chassis)
    size = 1024 if QUICK else 2048
    skin = bake(chassis, list(mats.values()), size, 'CarAtlas', WORK, 8 if QUICK else 48)
    for o in [*uprights, arm]:
        o.location.x = 0
    # Stickers float over the paint, so they would shade it if they were there for the bake.
    decals = build_decals(body)
    painted = skin.copy()
    painted.name = 'Paint'
    for o in (body, flap):
        o.data.materials[0] = painted

    wheels = [build_wheel(a, rubber) for a in 'FR']
    wheels[1].location.x = 12
    atlas(wheels)
    bake(wheels, list(rubber.values()), 512 if QUICK else 1024, 'WheelAtlas', WORK, 8 if QUICK else 24)
    wheels[1].location.x = 0
    photo = os.path.join(WORK, 'wheel_face.png')
    photograph_wheel(wheels[0], photo)
    faces = build_face(face_material(photo))
    ground = ground_shadow(os.path.join(WORK, 'ground.png'))

    helmet, visor = build_helmet()
    lights = build_lights()
    everything = [*chassis, decals, *wheels, *faces, helmet, visor, *lights]
    ratios = {'Paint': 0.24, 'Carbon': 0.3, 'Driver': 0.25, 'Helmet': 0.3, 'Tyre_F': 0.3, 'Tyre_R': 0.3, 'Upright_F': 0.35, 'Upright_R': 0.35, 'Flap': 0.4}
    low = []
    for o in everything:
        name = o.name
        o.name = f'Hi_{name}'
        c = o.copy()
        c.data = o.data.copy()
        bpy.context.scene.collection.objects.link(c)
        c.name = f'Lo_{name}'
        if name in ratios:
            shape(c, decimate=ratios[name])
        low.append(c)
    export([*everything, *low, ground, *rig_points()], os.path.join(OUT, 'car.glb'))
    if '--blend' in sys.argv:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(sys.argv[sys.argv.index('--blend') + 1]))


if __name__ == '__main__':
    main()
