"""Ray-traced studio shots of the race car for the Grand Prix film.

    python blender/car_film.py OUT_DIR --shot NAME [--frames A B] [--scale PERCENT] [--samples N] [--decals PNG]
    python blender/car_film.py OUT_DIR --still NAME

`cage` shows the control mesh turning into the subdivided body. The others use car.glb.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import G, Part  # noqa: E402

args = sys.argv[1:]
opt = lambda name, n, default: [float(x) for x in args[args.index(name) + 1:args.index(name) + 1 + n]] if name in args else default
OUT = os.path.abspath(args[0])
NAME = args[args.index('--shot') + 1] if '--shot' in args else args[args.index('--still') + 1]
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = int(opt('--samples', 1, [12])[0])
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.use_persistent_data = True
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.resolution_percentage = int(opt('--scale', 1, [60])[0])
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 94

world = bpy.data.worlds.new('W')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.02, 0.018, 0.024, 1)


def strip(at, size, color, power, target=(0, 0.4, 0)):
    light = bpy.data.lights.new('Strip', 'AREA')
    light.shape = 'RECTANGLE'
    light.size, light.size_y = size
    light.color, light.energy = color, power
    o = bpy.data.objects.new('Strip', light)
    scene.collection.objects.link(o)
    def move(p):
        o.location = G(p)
        o.rotation_euler = (G(target) - o.location).to_track_quat('-Z', 'Y').to_euler()
    move(at)
    return move


strip((-5.5, 3.6, -4), (0.8, 9), (1.0, 0.72, 0.45), 620)
strip((5.5, 3.0, 3), (1.0, 9), (1.0, 0.5, 0.25), 520)
top = strip((0, 5.2, 0), (0.7, 8), (0.9, 0.95, 1.0), 420)
strip((6, 1.4, -6), (0.6, 5), (0.35, 0.6, 1.0), 260)

floor = bpy.data.meshes.new('Floor')
floor.from_pydata([G((x, 0, z)) for x, z in ((-300, -300), (300, -300), (300, 300), (-300, 300))], [], [(0, 1, 2, 3)])
mat = bpy.data.materials.new('Floor')
mat.use_nodes = True
p = mat.node_tree.nodes['Principled BSDF']
p.inputs['Base Color'].default_value = (0.02, 0.019, 0.022, 1)
p.inputs['Roughness'].default_value = 0.22
floor.materials.append(mat)
scene.collection.objects.link(bpy.data.objects.new('Floor', floor))

cam = bpy.data.cameras.new('Cam')
eye = bpy.data.objects.new('Cam', cam)
scene.collection.objects.link(eye)
scene.camera = eye
cam.dof.use_dof = '--shot' in args
cam.dof.aperture_fstop = 2.8


def aim(at, look, lens):
    eye.location = G(at)
    eye.rotation_euler = (G(look) - eye.location).to_track_quat('-Z', 'Y').to_euler()
    cam.lens = lens
    cam.dof.focus_distance = (G(look) - eye.location).length


# --- The finished car, put together from car.glb as the game does it ---

def livery(material):
    """The papaya colour split from carMaterials.ts, in shader nodes."""
    t = material.node_tree
    def node(kind, **props):
        n = t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n
    def feed(v, s):
        if hasattr(v, 'links'):
            t.links.new(v, s)
        else:
            s.default_value = v
    def m(op, a, b=0.0):
        n = node('ShaderNodeMath', operation=op)
        feed(a, n.inputs[0])
        feed(b, n.inputs[1])
        return n.outputs[0]
    def step(v, lo, hi):
        n = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
        feed(v, n.inputs[0])
        n.inputs[1].default_value, n.inputs[2].default_value = lo, hi
        return n.outputs[0]
    def pick(f, a, b):
        return m('ADD', m('MULTIPLY', a, m('SUBTRACT', 1.0, f)), m('MULTIPLY', b, f))
    sep = node('ShaderNodeSeparateXYZ')
    t.links.new(node('ShaderNodeNewGeometry').outputs['Position'], sep.inputs[0])
    x, y, z = m('ABSOLUTE', sep.outputs[0]), sep.outputs[2], m('MULTIPLY', sep.outputs[1], -1.0)
    d = m('SUBTRACT', y, m('ADD', m('ADD', 0.17, m('MULTIPLY', step(z, -0.5, 1.9), 0.33)), m('MULTIPLY', m('SINE', m('MULTIPLY', z, 3.0)), 0.05)))
    tips = m('MULTIPLY', m('MULTIPLY', m('LESS_THAN', z, -2.15), m('LESS_THAN', y, 0.345)), m('GREATER_THAN', x, 0.15))
    d = pick(tips, d, m('SUBTRACT', 0.70, x))
    d = pick(m('MULTIPLY', m('GREATER_THAN', z, 2.12), m('GREATER_THAN', y, 0.4)), d, m('SUBTRACT', 0.468, x))
    def mix(f, a, b, blend='MIX'):
        n = node('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        feed(f, n.inputs[0])
        feed(a, n.inputs[6])
        feed(b, n.inputs[7])
        return n.outputs[2]
    main, accent, trim = (1.0, 0.171, 0.0, 1), (0.0075, 0.0086, 0.011, 1), (0.041, 0.565, 0.905, 1)
    paint = mix(step(d, -0.001, 0.001), accent, main)
    paint = mix(m('LESS_THAN', m('ABSOLUTE', m('SUBTRACT', d, 0.013)), 0.013), paint, trim)
    b = t.nodes['Principled BSDF']
    baked = b.inputs['Base Color'].links[0].from_socket
    t.links.new(mix(1.0, baked, paint, 'MULTIPLY'), b.inputs['Base Color'])
    b.inputs['Coat Weight'].default_value = 1
    b.inputs['Coat Roughness'].default_value = 0.03


def assemble():
    bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'src', 'assets', 'models', 'car.glb'))
    objs = bpy.data.objects
    for o in list(objs):
        if o.name.startswith('Lo_') or o.name == 'Ground' or o.name.startswith('Hi_Face'):
            objs.remove(o)
    def put(o, matrix):
        c = o.copy()
        scene.collection.objects.link(c)
        c.matrix_world = matrix
    for axle, z, track in (('F', -1.75, 0.8), ('R', 1.75, 0.76)):
        for side in (-1, 1):
            at = Matrix.Translation(G((side * track, 0.36, z)))
            turn = Matrix.Rotation(math.pi, 4, 'Z') if side > 0 else Matrix()
            for name in ('Tyre', 'Disc'):
                put(objs[f'Hi_{name}_{axle}'], at @ turn)
            put(objs[f'Hi_Upright_{axle}'], at @ Matrix.Diagonal((-side, 1, 1, 1)))
            for i in range(6):
                a = objs[f'In_{axle}{i}'].location * 1
                b = objs[f'Out_{axle}{i}'].location * 1
                a.x, b.x = a.x * -side, b.x * -side
                b += G((side * track, 0.36, z))
                d = b - a
                f = d.normalized()
                u = f.cross(Vector((0, 0, 1))).normalized()
                put(objs['Hi_Arm'], Matrix.Translation(a) @ Matrix((u, f, u.cross(f))).transposed().to_4x4() @ Matrix.Diagonal((1, d.length, 1, 1)))
    for o in list(objs):
        if o.name in ('Hi_Arm', *(f'Hi_{n}_{a}' for n in ('Tyre', 'Disc', 'Upright') for a in 'FR')):
            o.hide_render = True
    objs['Hi_Flap'].rotation_mode = 'XYZ'
    objs['Hi_Flap'].rotation_euler.x = -0.62
    livery(bpy.data.materials['Paint'])
    b = bpy.data.materials['Helmet'].node_tree.nodes['Principled BSDF'].inputs
    b['Base Color'].default_value, b['Coat Weight'].default_value = (1, 0.75, 0.07, 1), 1
    skin = bpy.data.materials['CarAtlas'].node_tree.nodes['Principled BSDF'].inputs
    skin['Coat Weight'].default_value, skin['Coat Roughness'].default_value = 0.6, 0.12
    bpy.data.materials['Ember'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0.5
    if '--decals' in args:
        t = bpy.data.materials['Decal'].node_tree
        n = t.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(os.path.abspath(args[args.index('--decals') + 1]))
        b = t.nodes['Principled BSDF'].inputs
        t.links.new(n.outputs[0], b['Base Color'])
        t.links.new(n.outputs[1], b['Alpha'])
        b['Coat Weight'].default_value = 1
    else:
        objs['Hi_Decals'].hide_render = True


# --- Clay: control cage, then one and two levels of subdivision ---

def clay_cage():
    import car
    clay = bpy.data.materials.new('Clay')
    clay.use_nodes = True
    clay.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.42, 0.36, 0.32, 1)
    clay.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.45
    line = bpy.data.materials.new('Line')
    line.use_nodes = True
    b = line.node_tree.nodes['Principled BSDF'].inputs
    b['Base Color'].default_value = (1, 0.2, 0.0, 1)
    b['Emission Color'].default_value, b['Emission Strength'].default_value = (1, 0.2, 0.0, 1), 2.5
    stages = [[], [], []]
    def keep(obj, level=0, *_, **__):
        if not level:
            return obj
        for k in range(3):
            c = obj.copy()
            c.data = obj.data.copy()
            scene.collection.objects.link(c)
            for i in range(len(c.data.materials)):
                c.data.materials[i] = clay
            if k:
                s = c.modifiers.new('S', 'SUBSURF')
                s.levels = s.render_levels = k
            else:
                for poly in c.data.polygons:
                    poly.use_smooth = False
            stages[k].append(c)
            w = c.copy()
            w.data = c.data.copy()
            scene.collection.objects.link(w)
            w.data.materials.append(line)
            f = w.modifiers.new('W', 'WIREFRAME')
            f.thickness, f.use_replace, f.material_offset = (0.007, 0.0045, 0.0022)[k], True, 0
            for i in range(len(w.data.materials)):
                w.data.materials[i] = line
            stages[k].append(w)
        return obj
    real = car.shape
    car.shape = keep
    mats = car.finishes()
    before = set(scene.objects)
    try:
        car.build_smooth(mats)
    finally:
        car.shape = real
    kept = {o for s in stages for o in s}
    for o in set(scene.objects) - before - kept:
        o.hide_render = True
    return stages


lerp3 = lambda a, b, t: tuple(p + (q - p) * t for p, q in zip(a, b))
# name: (from, to, look from, look to, lens from, lens to, frames)
SHOTS = {
    'cage': ((-5.2, 2.6, -4.6), (-4.0, 2.3, -5.2), (0, 0.42, -0.2), (0, 0.42, -0.2), 44, 46, 48),
    'bevel': ((1.9, 1.35, 4.3), (1.55, 1.25, 4.5), (0.45, 0.72, 2.45), (0.4, 0.72, 2.45), 62, 66, 36),
    'pbr': ((-2.3, 0.62, -3.3), (-2.0, 0.75, -2.9), (-0.72, 0.36, -1.75), (-0.66, 0.40, -1.5), 60, 62, 36),
    'coat': ((-3.6, 1.35, -1.4), (-3.4, 1.4, -0.6), (-0.3, 0.55, 0.2), (-0.3, 0.55, 0.5), 50, 50, 36),
    'hero': ((-4.6, 0.95, -5.6), (-3.2, 1.25, -6.3), (0, 0.42, -0.5), (0, 0.42, -0.6), 54, 52, 48),
}
a, b, la, lb, fa, fb, count = SHOTS[NAME]
stages = None
if NAME == 'cage':
    sys.argv = sys.argv[:1]
    stages = clay_cage()
else:
    assemble()
first, last = (int(v) for v in opt('--frames', 2, [0, count - 1]))
if '--still' in args:
    first = last = count // 2 if '--frames' not in args else first
for i in range(first, last + 1):
    t = i / (count - 1)
    t = 0.5 * t + 0.5 * t * t * (3 - 2 * t)
    aim(lerp3(a, b, t), lerp3(la, lb, t), fa + (fb - fa) * t)
    if stages:
        for k, group in enumerate(stages):
            for o in group:
                o.hide_render = k != min(2, i // 14)
    if NAME == 'coat':
        # A light sweeps along the car, so the lacquer shows a moving mirror line.
        top((-2.2, 3.0, -5 + 9 * i / (count - 1)))
    scene.render.filepath = os.path.join(OUT, f'{NAME}.jpg' if '--still' in args else f'{i:03d}.jpg')
    bpy.ops.render.render(write_still=True)
