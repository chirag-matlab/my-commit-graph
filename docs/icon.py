"""Draws media/icon.png: a commit graph inlaid in a dark tile. Your branch is the orange one, and every commit has its own row.
Needs Python 3.11 with: bpy 4.5, shapely, pillow (bpy is on https://download.blender.org/pypi/).
  python docs/icon.py media/icon.png
"""
import math
import os
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image, ImageFilter
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

CHARCOAL, CORAL, IVORY, CHAMPAGNE = '#32302e', '#ff6d40', '#f5f3ef', '#ecd3a8'
LINE, WELL, STONE = .105, .272, .232
LEFT, RIGHT = -.38, .4
NEWEST, OLDEST, YOURS = (LEFT, .52), (LEFT, -.52), (RIGHT, .1)


def linear(color):
    parts = (int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in parts] + [1]


def material(color, **values):
    made = bpy.data.materials.new('material')
    made.use_nodes = True
    inputs = made.node_tree.nodes['Principled BSDF'].inputs
    inputs['Base Color'].default_value = inputs['Emission Color'].default_value = linear(color)
    inputs['Subsurface Radius'].default_value = (.12, .07, .05)
    for name, value in values.items():
        inputs[name.replace('_', ' ')].default_value = value
    return made


def plate(shape, bottom, top, bevel, look):
    """A plate cut from a flat shape, with rounded edges."""
    for part in getattr(shape, 'geoms', [shape]):
        curve = bpy.data.curves.new('plate', 'CURVE')
        curve.dimensions, curve.fill_mode = '2D', 'BOTH'
        curve.extrude, curve.bevel_depth, curve.offset, curve.bevel_resolution = max(0, (top - bottom) / 2 - bevel), bevel, -bevel, 8
        for ring in [part.exterior, *part.interiors]:
            points = np.array(ring.coords)[:-1]
            spline = curve.splines.new('POLY')
            spline.points.add(len(points) - 1)
            spline.points.foreach_set('co', np.c_[points, np.zeros(len(points)), np.ones(len(points))].ravel())
            spline.use_cyclic_u = True
        source = bpy.data.objects.new('plate', curve)
        source.data.materials.append(look)
        bpy.context.scene.collection.objects.link(source)
        mesh = bpy.data.meshes.new_from_object(source.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(source)
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=math.radians(38))
        made = bpy.data.objects.new('plate', mesh)
        made.location.z = (bottom + top) / 2
        bpy.context.scene.collection.objects.link(made)


def stone(place, look):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=STONE, location=(*place, 0))
    made = bpy.context.object
    made.scale.z = .72
    made.data.shade_smooth()
    made.data.materials.append(look)


def tile_shape(half, power=4.6):
    angle = np.linspace(0, 2 * np.pi, 480, endpoint=False)
    x, y = np.cos(angle), np.sin(angle)
    return Polygon(np.c_[np.sign(x) * abs(x) ** (2 / power) * half, np.sign(y) * abs(y) ** (2 / power) * half])


def curve_between(a, b, c, d):
    t = np.linspace(0, 1, 90)[:, None]
    a, b, c, d = map(np.array, (a, b, c, d))
    return (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d


def build():
    main = LineString([OLDEST, NEWEST])
    branch = LineString([*curve_between((LEFT, -.4), (LEFT, -.06), (RIGHT, -.36), (RIGHT, -.04)), YOURS])
    wells = [Point(*place).buffer(WELL, 64) for place in (NEWEST, OLDEST, YOURS)]
    holes, tile, face = unary_union(wells), tile_shape(1), tile_shape(.958)
    metal = material(CHAMPAGNE, Metallic=1, Roughness=.22)
    enamel = material(CORAL, Metallic=.3, Roughness=.22, Coat_Weight=.6)
    plate(tile, -.32, -.08, .05, material('#101010', Roughness=.5))
    plate(tile.difference(tile_shape(.962)), -.2, .035, .016, metal)
    lines = unary_union([main.buffer(LINE, 48), branch.buffer(LINE, 48)]).buffer(.006)
    plate(face.difference(unary_union([lines, holes])), -.12, .02, .014, material(CHARCOAL, Metallic=.25, Roughness=.4, Coat_Weight=.3, Coat_Roughness=.25))
    plate(main.buffer(LINE, 48).difference(holes), -.1, .026, .008, metal)
    plate(branch.buffer(LINE, 48).difference(unary_union([holes, main.buffer(LINE + .008, 48)])), -.1, .026, .008, enamel)
    for place, well in zip((NEWEST, OLDEST, YOURS), wells):
        plate(well.buffer(-.004).difference(Point(*place).buffer(STONE, 64)), -.1, .065, .018, metal)
    ivory = material(IVORY, Roughness=.1, Coat_Weight=1, Subsurface_Weight=.2)
    stone(NEWEST, ivory)
    stone(OLDEST, ivory)
    stone(YOURS, material(CORAL, Roughness=.03, Coat_Weight=1, Subsurface_Weight=.5, Emission_Strength=.35))


def aim(made, target):
    made.rotation_euler = (Vector(target) - made.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(made)


def light(place, width, height, power, color):
    data = bpy.data.lights.new('light', 'AREA')
    data.shape, data.size, data.size_y, data.energy, data.color = 'RECTANGLE', width, height, power, color
    made = bpy.data.objects.new('light', data)
    made.location = place
    aim(made, (0, 0, 0))


def photograph(path):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples, scene.cycles.use_denoising = 128, True
    scene.cycles.caustics_reflective = scene.cycles.caustics_refractive = False
    scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = 'RGBA'
    scene.view_settings.view_transform = 'Khronos PBR Neutral'
    scene.world = bpy.data.worlds.new('world')
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes['Background'].inputs
    sky[0].default_value, sky[1].default_value = (.95, .93, .9, 1), .38
    light((-2.4, 3, 3.6), 1.7, 1.7, 185, (1, .97, .93))
    light((3.4, .6, 2.4), .5, 3, 38, (1, .95, .9))
    light((0, -3.6, 2.6), 3, 3, 34, (1, 1, 1))
    lens = bpy.data.cameras.new('camera')
    lens.lens = 200
    scene.camera = bpy.data.objects.new('camera', lens)
    scene.camera.location = (0, -2.9, 12.2)
    aim(scene.camera, (0, 0, -.1))
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def save_icon(render, target, size=256):
    image = Image.open(render).convert('RGBA')
    image = image.crop(image.getbbox())
    side = max(image.size)
    square = Image.new('RGBA', (side, side))
    square.paste(image, ((side - image.width) // 2, (side - image.height) // 2))
    icon = square.resize((size, size), Image.LANCZOS)
    sharp = icon.convert('RGB').filter(ImageFilter.UnsharpMask(size / 80, 110, 0))  # the editor shows it at 42 px, which blurs the edges
    sharp.putalpha(icon.getchannel('A'))
    sharp.save(target, optimize=True)


if __name__ == '__main__':
    target = os.path.abspath(sys.argv[1])
    with tempfile.TemporaryDirectory() as folder:
        render = os.path.join(folder, 'icon.png')
        bpy.ops.wm.read_factory_settings(use_empty=True)
        build()
        photograph(render)
        save_icon(render, target)
        if len(sys.argv) > 2:  # a large copy too
            save_icon(render, os.path.abspath(sys.argv[2]), 1024)
