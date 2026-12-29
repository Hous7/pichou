"""Builds the game's aircraft in Blender and exports them as GLB files.

    pip install bpy            # Blender 5.3 as a Python module
    python blender/build.py    # writes src/assets/models/*.glb

Pass --quick for small textures, and --blend PATH to keep an editable .blend file.
"""
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import Part, between, round_loop, smooth_stations, wing  # noqa: E402
from surface import Finish, atlas, bake, decal, export, panels, plain, wear  # noqa: E402

QUICK = '--quick' in sys.argv
OUT = os.path.join(HERE, '..', 'src', 'assets', 'models')
WORK = os.environ.get('KEF_WORK', os.path.join(HERE, 'work'))
os.makedirs(OUT, exist_ok=True)
os.makedirs(WORK, exist_ok=True)
SIDES = ((-1, 'L'), (1, 'R'))


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    world = bpy.data.worlds.new('World')
    bpy.context.scene.world = world


def skin(name, base, second, accent=(0.42, 0.012, 0.022, 1), edge=(0.30, 0.29, 0.275, 1), marks=None, size=(0.95, 1.7)):
    """Radar-absorbent paint: two-tone splinter pattern, panel lines, taped edges, dirt and chips."""
    f = Finish(name)
    line, tint = panels(f, size)
    cells = f.node('ShaderNodeTexVoronoi', feature='F1', distance='CHEBYCHEV')
    m = f.node('ShaderNodeMapping')
    m.inputs['Rotation'].default_value = (0, 0, 0.62)
    m.inputs['Scale'].default_value = (0.34, 0.2, 0.05)
    f.link(f.position(), m.inputs[0])
    f.link(m.outputs[0], cells.inputs['Vector'])
    cells.inputs['Scale'].default_value = 1.0
    pick = f.node('ShaderNodeSeparateXYZ')
    f.link(cells.outputs['Color'], pick.inputs[0])
    color = f.mix(f.math('GREATER_THAN', pick.outputs[0], 0.5), base, second)
    dark = tuple(c * 0.72 for c in base[:3]) + (1,)
    color = f.mix(f.math('MULTIPLY', tint, 0.35), color, dark)
    # Streaks run back along the airflow.
    grime = f.math('MULTIPLY', f.ramp(f.noise(2.2, 6, (5, 0.5, 5)), 0.48, 0.75), 0.4)
    color = f.mix(grime, color, tuple(c * 0.45 for c in base[:3]) + (1,))
    attr = f.node('ShaderNodeVertexColor', layer_name='mask')
    mask = f.node('ShaderNodeSeparateColor')
    f.link(attr.outputs[0], mask.inputs[0])
    color = f.mix(f.math('GREATER_THAN', mask.outputs[0], 0.5), color, edge)
    color = f.mix(f.math('GREATER_THAN', mask.outputs[1], 0.5), color, accent)
    for args in marks or []:
        c, a = decal(f, *args)
        color = f.mix(a, color, c)
    color = f.mix(f.math('MULTIPLY', line, 0.75), color, (0.012, 0.012, 0.014, 1))
    chips = wear(f, 0.55)
    color = f.mix(chips, color, (0.42, 0.40, 0.37, 1))
    rough = f.math('ADD', 0.36, f.math('MULTIPLY', f.noise(5.0, 5), 0.24))
    rough = f.math('ADD', rough, f.math('MULTIPLY', line, 0.25), clamp=True)
    metal = f.math('ADD', 0.35, f.math('MULTIPLY', chips, 0.6), clamp=True)
    height = f.math('SUBTRACT', f.math('MULTIPLY', f.noise(38, 2), 0.05), line)
    return f.finish(color, rough, metal, height)


def steel(name):
    """Heat-stained nozzle metal, bluer and darker toward the exit."""
    f = Finish(name)
    n = f.noise(3.0, 5, (6, 0.7, 6))
    sep = f.node('ShaderNodeSeparateXYZ')
    f.link(f.position(), sep.inputs[0])
    hot = f.ramp(f.math('MULTIPLY', sep.outputs[1], -1.0), 6.6, 7.5)
    color = f.mix(n, (0.20, 0.155, 0.12, 1), (0.34, 0.29, 0.25, 1))
    color = f.mix(f.math('MULTIPLY', hot, 0.7), color, (0.10, 0.105, 0.17, 1))
    return f.finish(color, f.math('ADD', 0.24, f.math('MULTIPLY', n, 0.3)), 0.95, n)


def matte(name, color, rough=0.7):
    f = Finish(name)
    n = f.noise(14, 3)
    return f.finish(f.mix(n, tuple(c * 0.7 for c in color) + (1,), tuple(c * 1.25 for c in color) + (1,)), rough, 0.1, n)


# --- Jet ---

ENGINE = (0.98, -0.12)
TAIL_CANT = 0.47
#        span  height  lead z chord thick
WING = [(1.55, 0.09, -2.25, 7.35, 0.05), (4.0, 0.05, 0.62, 4.1, 0.045), (6.15, 0.02, 3.12, 1.32, 0.042), (6.48, 0.02, 3.72, 0.5, 0.035)]
FIN = [(0.0, 0.0, 2.75, 3.75, 0.052), (2.15, 0.0, 4.4, 2.2, 0.046), (2.72, 0.0, 4.95, 1.35, 0.04)]
STAB = [(0.0, 0.0, -1.2, 2.85, 0.05), (2.55, 0.0, 0.75, 1.15, 0.042), (2.82, 0.0, 1.22, 0.42, 0.035)]


def build_jet():
    reset()
    sheet = bpy.data.images.load(os.path.join(WORK, 'decals.png'))
    half = (0.5, 0.5)
    cells = {'roundel': (0.25, 0.75), 'number': (0.75, 0.75), 'name': (0.25, 0.25), 'stencil': (0.75, 0.25)}
    # (sheet, cell, cell size, box, axes, facing, flip). Blender axes: x right, y forward, z up.
    marks = [
        (sheet, cells['roundel'], half, (-4.15, -2.6, 1.35, 1.35), (0, 1), (2, 1)),
        (sheet, cells['number'], half, (4.15, -2.6, 1.7, 1.7), (0, 1), (2, 1)),
        (sheet, cells['roundel'], half, (4.15, -2.6, 1.35, 1.35), (0, 1), (2, -1)),
        # The sheet reads left to right from each side of the aircraft.
        (sheet, cells['name'], half, (-4.95, 1.25, 1.5, 1.5), (1, 2), (0, 1), 1),
        (sheet, cells['name'], half, (-4.95, 1.25, 1.5, 1.5), (1, 2), (0, -1), -1),
        (sheet, cells['number'], half, (5.75, 0.2, 0.66, 0.66), (1, 2), (0, 1), 1),
        (sheet, cells['number'], half, (5.75, 0.2, 0.66, 0.66), (1, 2), (0, -1), -1),
        (sheet, cells['stencil'], half, (1.55, -0.2, 0.75, 0.75), (1, 2), (0, 1), 1),
        (sheet, cells['stencil'], half, (1.55, -0.2, 0.75, 0.75), (1, 2), (0, -1), -1),
    ]
    paint = skin('Paint', (0.125, 0.135, 0.15, 1), (0.20, 0.205, 0.215, 1), marks=marks)
    metal = steel('Steel')
    dark = matte('Dark', (0.018, 0.018, 0.021))
    cloth = matte('Cloth', (0.10, 0.115, 0.07), 0.9)
    finishes = [paint, metal, dark, cloth]
    P, S, D, C = (f.material for f in finishes)
    glass = plain('Glass', (0.05, 0.028, 0.008), 0.03)
    screen = plain('Screen', (0.1, 0.75, 0.55), 0.4, emit=2.0)
    strip = plain('Strip', (0.55, 1.0, 0.35), 0.4, emit=2.2)
    red = plain('LampRed', (1.0, 0.03, 0.02), 0.4, emit=12)
    green = plain('LampGreen', (0.02, 1.0, 0.15), 0.4, emit=12)
    white = plain('LampWhite', (1.0, 0.95, 0.85), 0.4, emit=8)
    hot = plain('Burner', (1.0, 0.30, 0.06), 0.5, emit=5)

    hull = Part('Airframe')
    # z, half width, chine height, top, bottom
    keys = [
        [-9.0, 0.02, -0.07, -0.05, -0.09], [-8.5, 0.17, -0.06, 0.06, -0.16], [-7.6, 0.42, -0.03, 0.24, -0.28], [-6.6, 0.68, 0.0, 0.42, -0.42],
        [-5.2, 0.98, 0.04, 0.58, -0.58], [-3.6, 1.24, 0.07, 0.68, -0.72], [-1.8, 1.45, 0.08, 0.98, -0.82], [0.0, 1.55, 0.08, 1.0, -0.86],
        [2.0, 1.55, 0.08, 0.86, -0.86], [4.0, 1.42, 0.05, 0.66, -0.76], [5.8, 0.95, 0.02, 0.42, -0.5], [7.0, 0.42, -0.02, 0.18, -0.24], [7.9, 0.1, -0.04, 0.02, -0.1],
    ]
    rows = smooth_stations(keys, 7)
    ring = 20

    def hull_ring(z, w, cy, top, bottom):
        pts = []
        for i in range(ring * 2):
            a = i / ring * math.pi
            c, s = math.cos(a), math.sin(a)
            # A crisp chine: concave above, flat-bellied below.
            y = cy + (top - cy) * s ** 1.55 if s >= 0 else cy - (cy - bottom) * abs(s) ** 0.8
            x = math.copysign(abs(c) ** (0.86 if s >= 0 else 0.72), c) * w
            pts.append((x, y, z))
        return pts

    hull.loft([hull_ring(*r) for r in rows], P)
    # Air data probe, sensor window and blade aerials.
    hull.lathe((0, -0.07, -9.0), [(0.022, 0.1), (0.014, -0.35), (0.002, -0.8)], S, 8)
    for z, y, s in ((-0.7, 1.0, 1), (1.4, 0.92, 1), (-2.4, -0.8, -1), (2.8, -0.84, -1)):
        hull.loft([[(-0.018, y, z), (0.018, y, z), (0.018, y, z + 0.34), (-0.018, y, z + 0.34)], [(-0.006, y + 0.24 * s, z + 0.16), (0.006, y + 0.24 * s, z + 0.16), (0.006, y + 0.24 * s, z + 0.32), (-0.006, y + 0.24 * s, z + 0.32)]], D)
    # Refuelling door and spine fairing.
    hull.loft([hull_ring(z, w, h - 0.12, h, h - 0.2) for z, w, h in [(-1.0, 0.05, 0.98), (-0.4, 0.2, 1.1), (1.2, 0.24, 1.08), (3.4, 0.18, 0.86), (5.0, 0.05, 0.6)]], P)

    # Cockpit.
    hull.box((0, 0.56, -4.0), (0.78, 0.3, 2.5), D)
    hull.box((0, 0.62, -5.0), (0.5, 0.26, 0.36), D)
    hull.box((0, 0.84, -3.32), (0.42, 0.7, 0.14), D, lambda x, y, z: (x, y, z + y * 0.28))
    hull.box((0, 1.14, -3.27), (0.26, 0.18, 0.12), D)
    hull.ball((0, 0.78, -3.72), (0.25, 0.3, 0.17), C)
    for s in (-1, 1):
        hull.ball((0.22 * s, 0.74, -3.86), (0.08, 0.15, 0.2), C, 12)
        hull.box((0.36 * s, 0.76, -4.0), (0.12, 0.12, 1.5), D)
    hull.ball((0, 1.1, -3.76), (0.165, 0.185, 0.185), P)
    hull.ball((0, 1.09, -3.835), (0.145, 0.10, 0.13), D)

    for side, tag in SIDES:
        # Engine housing: raked intake lip, duct with a compressor face, then a round tail.
        def section(z, outer, top, bottom, rake, inset=0.0, roundness=2, circle=0.0):
            loop = [(0.72 + inset, top - inset), (outer - 0.26 - inset, top - 0.08 - inset), (outer - inset, 0.05), (outer - 0.42 - inset, bottom + inset), (0.72 + inset, bottom + inset)]
            pts = round_loop(loop, 44, roundness)
            r = 0.70 - inset
            out = []
            for i, (x, y) in enumerate(pts):
                a = math.atan2(y - ENGINE[1], x - 1.32)
                cx, cy = ENGINE[0] + r * math.cos(a), ENGINE[1] + r * math.sin(a)
                x, y = x + (cx - x) * circle, y + (cy - y) * circle
                lean = rake * (0.62 * (0.05 - y) - 0.42 * (outer - x) * 0.5)
                out.append((x * side, y, z + lean))
            return out

        outside = [section(*a) for a in [(-2.75, 2.02, 0.44, -0.84, 1), (-2.3, 2.06, 0.47, -0.86, 0.8), (-1.2, 2.14, 0.52, -0.9, 0.3), (0.2, 2.14, 0.55, -0.92, 0.05), (1.6, 2.12, 0.56, -0.92, 0), (3.2, 2.06, 0.56, -0.88, 0, 0, 3, 0.1), (4.6, 1.98, 0.54, -0.82, 0, 0, 4, 0.4), (5.7, 1.82, 0.52, -0.76, 0, 0, 6, 0.8), (6.45, 1.68, 0.5, -0.74, 0, 0, 6, 1)]]
        inside = [section(*a) for a in [(1.2, 2.0, 0.4, -0.76, 0, 0.22, 8, 0.7), (-0.6, 2.04, 0.44, -0.82, 0.2, 0.14, 4, 0.2), (-2.4, 2.02, 0.44, -0.84, 0.9, 0.075), (-2.74, 2.02, 0.44, -0.84, 1, 0.03)]]
        hull.loft(inside, D, caps=False)
        hull.loft([inside[-1], outside[0]], P, caps=False, masks=lambda a, b: (1, 0))
        hull.loft(outside, P, caps=False, masks=lambda a, b: (1.0 if a == 0 else 0.0, 0))
        hull.lathe((ENGINE[0] * side + 0.24 * side, ENGINE[1], 1.1), [(0.06, -0.3), (0.2, 0.0), (0.7, 0.05)], S, 24)
        for k in range(18):
            a = k / 18 * math.tau
            c, s = math.cos(a), math.sin(a)
            hull.box((ENGINE[0] * side + 0.24 * side + c * 0.38, ENGINE[1] + s * 0.38, 1.02), (0.34, 0.09, 0.02), S, lambda x, y, z, c=c, s=s: (x * c - y * s, x * s + y * c, z + y * 0.7))
        # Splitter plate beside the intake.
        hull.loft([[(1.3 * side, 0.4, z), (1.34 * side, 0.4, z), (1.42 * side, -0.72, z + d), (1.38 * side, -0.72, z + d)] for z, d in ((-3.0, 0.6), (-1.6, 0.2))], P)

        place = lambda s, y, z, side=side: (s * side, y, z)
        # Leading edge extension, then the wing with a cut-out for the flaperon.
        wing(hull, [(0.9, 0.1, -5.6, 7.5, 0.012), (1.3, 0.1, -4.2, 6.6, 0.018), (1.75, 0.09, -2.0, 5.5, 0.032)], P, place, band=0.02)
        wing(hull, between(WING, 1.55, 2.35), P, place)
        wing(hull, between(WING, 2.35, 5.35), P, place, f1=0.8)
        wing(hull, between(WING, 5.35, 6.48), P, place, accent=6.1)
        # Actuator fairings.
        for x in (2.9, 4.6):
            hull.ball((x * side, -0.07, 3.75), (0.07, 0.1, 0.75), P, 12)
        hull.ball((6.46 * side, 0.02, 4.0), (0.05, 0.05, 0.42), P, 10)

        def tilt(s, t, z, side=side):
            c, k = math.cos(TAIL_CANT), math.sin(TAIL_CANT)
            return ((1.58 + s * k) * side + t * c, 0.28 + s * c - t * k * side, z)
        wing(hull, between(FIN, 0.0, 0.22), P, tilt)
        wing(hull, between(FIN, 0.22, 2.1), P, tilt, f1=0.72)
        wing(hull, between(FIN, 2.1, 2.72), P, tilt, accent=2.05)

    parts = [hull.finish()]

    for side, tag in SIDES:
        place = lambda s, y, z, side=side: (s * side, y, z)
        def hinge(stations, f):
            s, h, z, chord, _ = stations[len(stations) // 2]
            return s, h, z + chord * f
        cut = between(WING, 2.37, 5.33)
        s, h, z = hinge(cut, 0.805)
        flap = Part(f'Flaperon_{tag}', (s * side, h, z))
        wing(flap, cut, P, place, f0=0.805, band=0.03)
        parts.append(flap.finish())

        def tilt(s, t, z, side=side):
            c, k = math.cos(TAIL_CANT), math.sin(TAIL_CANT)
            return ((1.58 + s * k) * side + t * c, 0.28 + s * c - t * k * side, z)
        cut = between(FIN, 0.24, 2.08)
        s, _, z = hinge(cut, 0.725)
        rudder = Part(f'Rudder_{tag}', tilt(s, 0, z))
        wing(rudder, cut, P, tilt, f0=0.725, band=0.03)
        parts.append(rudder.finish())

        stab = Part(f'Stabilator_{tag}', (1.7 * side, -0.08, 6.1))
        wing(stab, between(STAB, 0, 2.82), P, lambda s, y, z, side=side: ((1.72 + s) * side, y - 0.08, z + 6.1))
        parts.append(stab.finish())

        ex, ey = ENGINE[0] * side, ENGINE[1]
        nozzle = Part(f'Nozzle_{tag}', (ex, ey, 6.35))
        nozzle.lathe((ex, ey, 0), [(0.70, 6.3), (0.715, 6.42), (0.69, 6.52)], S, 40)
        nozzle.lathe((ex, ey, 0), [(0.50, 7.36), (0.545, 6.95), (0.60, 6.4), (0.60, 5.9)], D, 40)
        petals = 15
        for k in range(petals):
            sections = []
            for z, r, w in ((6.46, 0.685, 0.96), (6.7, 0.685, 0.95), (6.98, 0.645, 0.93), (7.2, 0.59, 0.9), (7.38, 0.545, 0.62), (7.52, 0.51, 0.05)):
                a0 = (k + 0.5) / petals * math.tau
                span = math.pi / petals * w
                arc = [a0 - span + 2 * span * i / 4 for i in range(5)]
                sections.append([(ex + math.cos(a) * r, ey + math.sin(a) * r, z) for a in arc] + [(ex + math.cos(a) * (r - 0.035), ey + math.sin(a) * (r - 0.035), z) for a in reversed(arc)])
            nozzle.loft(sections, S)
        # Flame holder.
        nozzle.lathe((ex, ey, 0), [(0.05, 6.35), (0.16, 6.15), (0.6, 6.05)], S, 24)
        for r in (0.22, 0.4):
            nozzle.lathe((ex, ey, 6.32), [(r, 0), (r + 0.03, -0.04), (r + 0.06, 0), (r + 0.03, 0.02), (r, 0)], S, 28)
        parts.append(nozzle.finish())

    atlas(parts)
    bake(parts, finishes, 512 if QUICK else 2048, 'Jet', WORK, 16 if QUICK else 20)

    # Untextured extras: glass and lights.
    canopy = Part('Canopy')
    domes = smooth_stations([[-6.15, 0.07, 0.04, 0.42], [-5.6, 0.33, 0.30, 0.46], [-4.8, 0.47, 0.64, 0.48], [-3.8, 0.51, 0.92, 0.5], [-2.8, 0.46, 0.80, 0.52], [-1.9, 0.33, 0.54, 0.56], [-1.1, 0.12, 0.34, 0.62]], 6)
    canopy.loft([[(math.cos(i / 36 * math.tau) * w, y + math.sin(i / 36 * math.tau) * h, z) for i in range(36)] for z, w, h, y in domes], glass)
    canopy.loft([[(math.cos(a) * r, -0.46 + math.sin(a) * r * 0.45, -6.3 + z) for a in [i / 8 * math.tau for i in range(8)]] for z, r in ((-0.55, 0.02), (-0.1, 0.27), (0.5, 0.02))], glass)
    lights = Part('Lights')
    for x in (-0.17, 0.02):
        lights.loft([[(x, 0.73, -4.815), (x + 0.15, 0.73, -4.815)], [(x, 0.62, -4.815), (x + 0.15, 0.62, -4.815)]], screen, closed=False)
    for side, tag in SIDES:
        lights.box((6.36 * side, 0.02, 3.62), (0.1, 0.05, 0.3), green if side > 0 else red)
        # Formation strips on the nose and engine housings.
        lights.loft([[(side * 1.015, 0.16, -5.0), (side * 1.015, 0.23, -5.0)], [(side * 1.16, 0.18, -4.1), (side * 1.16, 0.25, -4.1)]], strip, closed=False)
        lights.loft([[(side * 2.055, 0.2, 2.2), (side * 2.0, 0.28, 2.2)], [(side * 2.02, 0.2, 3.3), (side * 1.965, 0.28, 3.3)]], strip, closed=False)
        lights.lathe((ENGINE[0] * side, ENGINE[1], 6.4), [(0.005, 0), (0.58, 0)], hot, 28)
    lights.ball((0, 1.12, 0.9), (0.05, 0.05, 0.09), white, 10)
    parts += [canopy.finish(), lights.finish()]
    for m in (strip, screen, glass):
        m.use_backface_culling = False
    export(parts, os.path.join(OUT, 'jet.glb'))
    if '--blend' in sys.argv:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(sys.argv[sys.argv.index('--blend') + 1]))


# --- Raider drone and missile ---

def build_raider():
    reset()
    paint = skin('RaiderPaint', (0.045, 0.045, 0.05, 1), (0.085, 0.075, 0.07, 1), accent=(0.5, 0.05, 0.01, 1), edge=(0.13, 0.12, 0.115, 1), size=(0.8, 1.3))
    metal = steel('RaiderSteel')
    dark = matte('RaiderDark', (0.012, 0.012, 0.014))
    white = Finish('Missile').finish((0.62, 0.61, 0.58, 1), 0.4, 0.1)
    band = Finish('Band').finish((0.55, 0.10, 0.02, 1), 0.4, 0.1)
    finishes = [paint, metal, dark, white, band]
    P, S, D, W, B = (f.material for f in finishes)
    eye = plain('Eye', (1.0, 0.06, 0.015), 0.4, emit=14)
    hot = plain('Burner', (1.0, 0.34, 0.08), 0.5, emit=7)

    body = Part('Raider')
    span = [(0.0, 0.0, -3.6, 7.0, 0.16), (0.9, 0.0, -2.35, 5.7, 0.13), (2.2, 0.0, -0.75, 3.1, 0.09), (4.6, 0.04, 1.75, 1.75, 0.06), (5.6, 0.06, 2.95, 0.75, 0.05)]
    for side, _ in SIDES:
        place = lambda s, y, z, side=side: (s * side, y, z)
        wing(body, between(span, 0, 5.6, 12), P, place, accent=5.05, band=0.04)
        # Small canted fins.
        tilt = lambda s, t, z, side=side: ((2.3 + s * 0.55) * side + t, 0.06 + s * 0.83, z)
        wing(body, [(0, 0, 0.7, 1.6, 0.06), (1.05, 0, 1.6, 0.75, 0.05)], P, tilt, accent=0.9)
    hump = smooth_stations([[-2.5, 0.06, 0.18, 0.1], [-1.7, 0.42, 0.42, 0.25], [-0.4, 0.62, 0.62, 0.32], [1.2, 0.56, 0.52, 0.32], [2.6, 0.46, 0.34, 0.3], [3.3, 0.42, 0.26, 0.24]], 5)
    body.loft([[(math.cos(i / 26 * math.tau) * w, 0.16 + math.sin(i / 26 * math.tau) * (h if i < 13 else k), z) for i in range(26)] for z, w, h, k in hump], P)
    body.loft([[(x * 0.46, y, z) for x, y in ((-1, 0.38), (1, 0.38), (0.8, 0.64), (-0.8, 0.64))] for z in (-1.52, -1.0)], D)
    body.lathe((0, 0.2, 3.2), [(0.36, -0.3), (0.36, 0.1), (0.28, 0.42), (0.25, 0.42), (0.3, -0.2)], S, 28)
    raider = body.finish()

    tube = Part('Missile')
    tube.lathe((0, 0, 0), [(0.004, -1.75), (0.05, -1.62), (0.085, -1.4), (0.1, -1.15), (0.1, 1.5), (0.085, 1.62)], W, 20, closed_ends=True)
    tube.lathe((0, 0, 0), [(0.102, -0.95), (0.102, -0.85)], B, 20, closed_ends=True)
    tube.lathe((0, 0, 0), [(0.102, 0.35), (0.102, 0.42)], B, 20, closed_ends=True)
    tube.lathe((0, 0, 0), [(0.07, 1.63), (0.06, 1.5), (0.004, 1.5)], D, 16)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        spin = lambda s, t, z, a=a: (math.cos(a) * s - math.sin(a) * t, math.sin(a) * s + math.cos(a) * t, z)
        wing(tube, [(0.08, 0, 1.0, 0.6, 0.05), (0.34, 0, 1.25, 0.34, 0.05)], W, spin, band=0)
        wing(tube, [(0.08, 0, -0.75, 0.4, 0.05), (0.26, 0, -0.55, 0.16, 0.05)], W, spin, band=0)
    missile = tube.finish()
    missile.location.x += 40
    bpy.context.view_layer.update()

    parts = [raider, missile]
    atlas(parts)
    bake(parts, finishes, 256 if QUICK else 1024, 'RaiderAtlas', WORK, 16 if QUICK else 20)
    missile.location.x -= 40

    glow = Part('RaiderLights')
    glow.ball((0, 0.02, -3.36), (0.1, 0.07, 0.2), eye, 12)
    for side, _ in SIDES:
        glow.loft([[(side * 0.75, 0.33, -1.55), (side * 0.78, 0.30, -1.5)], [(side * 1.5, 0.2, 0.2), (side * 1.53, 0.17, 0.25)]], eye, closed=False)
    glow.lathe((0, 0.2, 3.3), [(0.005, 0), (0.27, 0)], hot, 20)
    parts.append(glow.finish())
    eye.use_backface_culling = False
    export(parts, os.path.join(OUT, 'raider.glb'))


if '--only' not in sys.argv or 'jet' in sys.argv:
    build_jet()
if '--only' not in sys.argv or 'raider' in sys.argv:
    build_raider()
