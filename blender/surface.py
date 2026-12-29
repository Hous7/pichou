"""Procedural aircraft finishes, and the bake that turns them into game textures."""
import os

import bpy
import numpy as np


class Finish:
    """A material whose colour, roughness, metalness and height come from nodes."""

    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.material.use_nodes = True
        self.tree = self.material.node_tree
        self.tree.nodes.clear()
        self.out = self.node('ShaderNodeOutputMaterial')
        self.bsdf = self.node('ShaderNodeBsdfPrincipled')
        self.link(self.bsdf.outputs[0], self.out.inputs[0])
        self.color = self.rough = self.metal = None

    def node(self, kind, **props):
        n = self.tree.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        self.tree.links.new(a, b)

    def feed(self, value, socket):
        if hasattr(value, 'links'):
            self.link(value, socket)
        else:
            socket.default_value = value

    def math(self, op, a, b=0.0, clamp=False):
        n = self.node('ShaderNodeMath', operation=op, use_clamp=clamp)
        self.feed(a, n.inputs[0])
        self.feed(b, n.inputs[1])
        return n.outputs[0]

    def mix(self, f, a, b):
        n = self.node('ShaderNodeMix', data_type='RGBA')
        self.feed(f, n.inputs[0])
        self.feed(a, n.inputs[6])
        self.feed(b, n.inputs[7])
        return n.outputs[2]

    def blend(self, f, a, b):
        n = self.node('ShaderNodeMix', data_type='FLOAT')
        self.feed(f, n.inputs[0])
        self.feed(a, n.inputs[2])
        self.feed(b, n.inputs[3])
        return n.outputs[0]

    def noise(self, scale, detail=4.0, stretch=(1, 1, 1)):
        m = self.node('ShaderNodeMapping')
        m.inputs['Scale'].default_value = stretch
        self.link(self.position(), m.inputs[0])
        n = self.node('ShaderNodeTexNoise')
        self.link(m.outputs[0], n.inputs['Vector'])
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = detail
        return n.outputs[0]

    def ramp(self, value, lo, hi):
        n = self.node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
        self.feed(value, n.inputs[0])
        n.inputs[1].default_value = lo
        n.inputs[2].default_value = hi
        return n.outputs[0]

    def position(self):
        return self.node('ShaderNodeNewGeometry').outputs['Position']

    def finish(self, color, rough, metal, height=None):
        self.color, self.rough, self.metal = color, rough, metal
        self.feed(color, self.bsdf.inputs['Base Color'])
        self.feed(rough, self.bsdf.inputs['Roughness'])
        self.feed(metal, self.bsdf.inputs['Metallic'])
        if height is not None:
            b = self.node('ShaderNodeBump')
            b.inputs['Strength'].default_value = 1.0
            b.inputs['Distance'].default_value = 0.012
            self.link(height, b.inputs['Height'])
            self.link(b.outputs[0], self.bsdf.inputs['Normal'])
        return self


def panels(f, size=(0.95, 1.7), line=0.011):
    """Panel lines and a per-panel tint, projected from above and from the side.

    Returns (line mask, tint 0..1).
    """
    geo = f.node('ShaderNodeNewGeometry')
    sep = f.node('ShaderNodeSeparateXYZ')
    f.link(geo.outputs['Position'], sep.inputs[0])
    nrm = f.node('ShaderNodeSeparateXYZ')
    f.link(geo.outputs['Normal'], nrm.inputs[0])
    across = f.math('ABSOLUTE', sep.outputs[0])
    masks, tints = [], []
    for u in (across, f.math('ADD', sep.outputs[2], 3.37)):
        v = f.node('ShaderNodeCombineXYZ')
        f.link(sep.outputs[1], v.inputs[0])
        f.link(u, v.inputs[1])
        b = f.node('ShaderNodeTexBrick', offset=0.37, squash=0.62, squash_frequency=3)
        f.link(v.outputs[0], b.inputs['Vector'])
        for key, value in {'Color1': (0, 0, 0, 1), 'Color2': (1, 1, 1, 1), 'Mortar': (0.5, 0.5, 0.5, 1), 'Scale': 1.0, 'Mortar Size': line, 'Mortar Smooth': 0.35, 'Bias': 0.0, 'Brick Width': size[1], 'Row Height': size[0]}.items():
            b.inputs[key].default_value = value
        masks.append(b.outputs['Fac'])
        tints.append(b.outputs['Color'])
    flat = f.ramp(f.math('ABSOLUTE', nrm.outputs[2]), 0.45, 0.6)
    return f.blend(flat, masks[1], masks[0]), f.blend(flat, tints[1], tints[0])


def wear(f, amount=1.0):
    """Bright chips along convex edges, broken up with noise."""
    point = f.node('ShaderNodeNewGeometry').outputs['Pointiness']
    edge = f.ramp(point, 0.52, 0.62)
    return f.math('MULTIPLY', f.math('MULTIPLY', edge, f.ramp(f.noise(9.0), 0.45, 0.62)), amount)


def decal(f, image, uv_center, uv_size, box, axes, facing, flip=1):
    """Projects one cell of the decal sheet. `box` is (centre u, centre v, width, height) in metres."""
    geo = f.node('ShaderNodeNewGeometry')
    p = f.node('ShaderNodeSeparateXYZ')
    f.link(geo.outputs['Position'], p.inputs[0])
    n = f.node('ShaderNodeSeparateXYZ')
    f.link(geo.outputs['Normal'], n.inputs[0])
    u = f.math('MULTIPLY', f.math('DIVIDE', f.math('SUBTRACT', p.outputs[axes[0]], box[0]), box[2]), flip)
    v = f.math('DIVIDE', f.math('SUBTRACT', p.outputs[axes[1]], box[1]), box[3])
    inside = f.math('MULTIPLY', f.math('LESS_THAN', f.math('ABSOLUTE', u), 0.5), f.math('LESS_THAN', f.math('ABSOLUTE', v), 0.5))
    axis, sign = facing
    inside = f.math('MULTIPLY', inside, f.math('GREATER_THAN', f.math('MULTIPLY', n.outputs[axis], sign), 0.35))
    vec = f.node('ShaderNodeCombineXYZ')
    f.link(f.math('ADD', f.math('MULTIPLY', u, uv_size[0]), uv_center[0]), vec.inputs[0])
    f.link(f.math('ADD', f.math('MULTIPLY', v, uv_size[1]), uv_center[1]), vec.inputs[1])
    tex = f.node('ShaderNodeTexImage', image=image, extension='CLIP')
    f.link(vec.outputs[0], tex.inputs[0])
    return tex.outputs[0], f.math('MULTIPLY', inside, tex.outputs[1])


def plain(name, color, rough=0.5, metal=0.0, emit=0.0):
    """A material that ships without textures."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*color, 1)
        b.inputs['Emission Strength'].default_value = emit
    return m


def atlas(objects):
    """One shared UV layout for every object."""
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.05, island_margin=0.003, area_weight=0.2, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=0.003, rotate=True)
    bpy.ops.object.mode_set(mode='OBJECT')


def bake(objects, finishes, size, name, folder, samples=48):
    """Bakes colour, normal and occlusion/roughness/metalness, then swaps in one textured material."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 8
    targets = {}

    def run(kind, label, count, wire=None):
        image = bpy.data.images.new(f'{name}_{label}', size, size, alpha=False, float_buffer=False)
        image.colorspace_settings.name = 'sRGB' if label == 'color' else 'Non-Color'
        for f in finishes:
            n = f.node('ShaderNodeTexImage', image=image)
            f.tree.nodes.active = n
            if wire:
                e = f.node('ShaderNodeEmission')
                wire(f, e)
                f.link(e.outputs[0], f.out.inputs[0])
        scene.cycles.samples = count
        bpy.ops.object.bake(type=kind)
        for f in finishes:
            f.link(f.bsdf.outputs[0], f.out.inputs[0])
        targets[label] = image
        print('baked', name, label, flush=True)

    def orm(f, e):
        c = f.node('ShaderNodeCombineXYZ')
        c.inputs[0].default_value = 1
        f.feed(f.rough, c.inputs[1])
        f.feed(f.metal, c.inputs[2])
        f.link(c.outputs[0], e.inputs[0])

    run('EMIT', 'color', 2, lambda f, e: f.feed(f.color, e.inputs[0]))
    run('EMIT', 'orm', 2, orm)
    run('NORMAL', 'normal', 2)
    run('AO', 'ao', samples)

    buf = np.empty(size * size * 4, np.float32)
    ao = np.empty_like(buf)
    targets['orm'].pixels.foreach_get(buf)
    targets['ao'].pixels.foreach_get(ao)
    buf[0::4] = ao[0::4]
    targets['orm'].pixels.foreach_set(buf)
    # A little occlusion in the colour keeps creases dark under direct sun.
    targets['color'].pixels.foreach_get(buf)
    shade = 0.45 + 0.55 * ao[0::4]
    for c in range(3):
        buf[c::4] *= shade
    targets['color'].pixels.foreach_set(buf)
    for label in ('color', 'orm', 'normal'):
        targets[label].filepath_raw = os.path.join(folder, f'{name}_{label}.png')
        targets[label].file_format = 'PNG'
        targets[label].save()

    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    b = t.nodes['Principled BSDF']
    def tex(label):
        n = t.nodes.new('ShaderNodeTexImage')
        n.image = targets[label]
        return n.outputs[0]
    t.links.new(tex('color'), b.inputs['Base Color'])
    s = t.nodes.new('ShaderNodeSeparateColor')
    t.links.new(tex('orm'), s.inputs[0])
    t.links.new(s.outputs[1], b.inputs['Roughness'])
    t.links.new(s.outputs[2], b.inputs['Metallic'])
    nm = t.nodes.new('ShaderNodeNormalMap')
    t.links.new(tex('normal'), nm.inputs['Color'])
    t.links.new(nm.outputs[0], b.inputs['Normal'])
    for o in objects:
        o.data.materials.clear()
        o.data.materials.append(m)
        for p in o.data.polygons:
            p.material_index = 0
    return m


def export(objects, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_image_format='WEBP', export_image_quality=88, export_tangents=False,
        export_vertex_color='NONE', export_attributes=False, export_animations=False,
    )
    tris = sum(len(p.vertices) - 2 for o in objects for p in o.data.polygons)
    print('exported', path, os.path.getsize(path) // 1024, 'KB', tris, 'triangles', flush=True)
