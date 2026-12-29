"""Renders shots of the finished GLB models with Cycles, for the film.

    python blender/film.py OUT_DIR [--still NAME] [--frames A B] [--scale PERCENT] [--samples N]
"""
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import G  # noqa: E402

args = sys.argv[1:]
opt = lambda name, n, default: [float(x) for x in args[args.index(name) + 1:args.index(name) + 1 + n]] if name in args else default
OUT = os.path.abspath(args[0])
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = int(opt('--samples', 1, [40])[0])
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.use_persistent_data = True
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.resolution_percentage = int(opt('--scale', 1, [100])[0])
scene.render.fps = 24
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'

model = 'raider' if '--raider' in args else 'jet'
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'public', 'models', f'{model}.glb'))
jet = bpy.data.objects.new('Rig', None)
scene.collection.objects.link(jet)
for o in list(scene.objects):
    if o.parent is None and o is not jet:
        o.parent = jet
    if o.name == 'Missile':
        o.hide_render = True
glass = bpy.data.materials.get('Glass')
if glass:
    b = glass.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.62, 0.34, 0.1, 1)
    b.inputs['Transmission Weight'].default_value = 0.85
    b.inputs['Coat Weight'].default_value = 1

burner = bpy.data.materials.get('Burner')
if burner:
    burner.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 26

# A dark hangar floor with long warm light strips, so every panel catches a moving highlight.
world = bpy.data.worlds.new('W')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.022, 0.016, 0.02, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 1.0


def strip(at, size, color, power, target=(0, 0, 0)):
    light = bpy.data.lights.new('Strip', 'AREA')
    light.shape = 'RECTANGLE'
    light.size, light.size_y = size
    light.color = color
    light.energy = power
    o = bpy.data.objects.new('Strip', light)
    o.location = G(at)
    o.rotation_euler = (G(target) - o.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)


strip((-14, 9, -12), (2.5, 26), (1.0, 0.56, 0.27), 9500)
strip((13, 7, 9), (3, 24), (1.0, 0.36, 0.16), 7600)
strip((0, 14, 0), (3, 22), (0.75, 0.82, 1.0), 3600)
strip((16, 4, -14), (2, 12), (0.35, 0.55, 1.0), 3200)
floor = bpy.data.meshes.new('Floor')
floor.from_pydata([G((x, -2.7, z)) for x, z in ((-900, -900), (900, -900), (900, 900), (-900, 900))], [], [(0, 1, 2, 3)])
ground = bpy.data.objects.new('Floor', floor)
scene.collection.objects.link(ground)
mat = bpy.data.materials.new('Floor')
mat.use_nodes = True
p = mat.node_tree.nodes['Principled BSDF']
p.inputs['Base Color'].default_value = (0.022, 0.018, 0.02, 1)
noise = mat.node_tree.nodes.new('ShaderNodeTexNoise')
noise.inputs['Scale'].default_value = 60
ramp = mat.node_tree.nodes.new('ShaderNodeMapRange')
ramp.inputs[3].default_value, ramp.inputs[4].default_value = 0.12, 0.42
mat.node_tree.links.new(noise.outputs[0], ramp.inputs[0])
mat.node_tree.links.new(ramp.outputs[0], p.inputs['Roughness'])
floor.materials.append(mat)

cam = bpy.data.cameras.new('Cam')
eye = bpy.data.objects.new('Cam', cam)
scene.collection.objects.link(eye)
scene.camera = eye
cam.dof.use_dof = True
cam.dof.aperture_fstop = 1.6


def aim(at, look, lens):
    eye.location = G(at)
    eye.rotation_euler = (G(look) - eye.location).to_track_quat('-Z', 'Y').to_euler()
    cam.lens = lens
    cam.dof.focus_distance = (G(look) - eye.location).length


lerp3 = lambda a, b, t: tuple(p + (q - p) * t for p, q in zip(a, b))
# name: (from, to, look from, look to, lens from, lens to, frames)
SHOTS = {
    'nose': ((-3.4, 0.2, -13.2), (-1.0, 1.2, -13.8), (0, 0.2, -6.5), (0, 0.3, -5.5), 48, 42, 52),
    'tail': ((4.4, 1.9, 13.4), (1.2, 1.1, 12.6), (0.7, 0.2, 5.5), (0.1, 0.1, 5.5), 40, 38, 48),
    'hero': ((-13.5, 5.6, -12.5), (-10.0, 6.8, -15.5), (0.2, 0.1, -0.6), (0.2, 0, -0.6), 38, 38, 60),
}
STILLS = {
    'front': ((-12, 5.2, -14), (0.2, 0, -0.5), 40),
    'back': ((9, 6.5, 17), (0, 0, 0.8), 42),
    'top': ((0.01, 26, 0.5), (0, 0, 0), 40),
    'pit': ((-3.4, 3.0, -7.2), (0, 0.7, -3.4), 50),
    'side': ((-17, 1.4, 1), (0, 0.2, -0.4), 40),
}
if '--still' in args:
    for name in args[args.index('--still') + 1].split(','):
        aim(*STILLS[name])
        cam.dof.use_dof = False
        scene.render.filepath = os.path.join(OUT, f'{model}_{name}.png')
        bpy.ops.render.render(write_still=True)
else:
    name = args[args.index('--shot') + 1]
    a, b, la, lb, fa, fb, count = SHOTS[name]
    first, last = (int(v) for v in opt('--frames', 2, [0, count - 1]))
    step = int(opt('--step', 1, [1])[0])
    for i in range(first, last + 1, step):
        t = i / (count - 1)
        t = 0.5 * t + 0.5 * t * t * (3 - 2 * t)
        aim(lerp3(a, b, t), lerp3(la, lb, t), fa + (fb - fa) * t)
        scene.render.image_settings.file_format = 'JPEG'
        scene.render.image_settings.quality = 94
        scene.render.filepath = os.path.join(OUT, f'{name}_{i:03d}.jpg')
        bpy.ops.render.render(write_still=True)
