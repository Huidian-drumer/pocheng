"""Render a representative full-scene evidence image from the read-only .blend copy.

The script is intended for Blender background mode.  It only edits the in-memory
scene: it creates an audit camera and a daylight rig, then renders a PNG.  It
never saves the .blend file.
"""

import math
import sys
import time
from pathlib import Path

import bpy
from mathutils import Vector


def cli_value(flag, default=None):
    if "--" not in sys.argv:
        return default
    args = sys.argv[sys.argv.index("--") + 1 :]
    if flag not in args:
        return default
    index = args.index(flag)
    return args[index + 1] if index + 1 < len(args) else default


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


output_path = Path(cli_value("--output", "05_ORIGINAL_BLEND_SCENE.png")).resolve()
output_path.parent.mkdir(parents=True, exist_ok=True)
width = int(cli_value("--width", "1600"))
height = int(cli_value("--height", "900"))
samples = int(cli_value("--samples", "32"))
draft = cli_value("--draft", "0") == "1"
view_name = cli_value("--view", "south")
hide_floor = cli_value("--hide-floor", "0") == "1"
ortho_override = cli_value("--ortho", None)
isolate_value = cli_value("--objects", None)
main_city = cli_value("--main-city", "0") == "1"

if isolate_value:
    isolate_names = {name for name in isolate_value.split(",") if name}
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.name not in isolate_names:
            obj.hide_render = True
elif main_city:
    for obj in bpy.data.objects:
        if obj.type == "MESH" and not obj.name.startswith(("Mondstadt_", "Monsdstadt_")):
            obj.hide_render = True

if hide_floor:
    floor = bpy.data.objects.get("Mondstadt_PlacesFloors")
    if floor:
        floor.hide_render = True

scene = bpy.context.scene
scene.frame_set(2)

# Determine the complete, render-visible city bounds directly from evaluated
# mesh object bounding boxes.  The source contains no linked-library geometry.
corners = []
for obj in scene.objects:
    if obj.type != "MESH" or obj.hide_render:
        continue
    for corner in obj.bound_box:
        corners.append(obj.matrix_world @ Vector(corner))

if not corners:
    raise RuntimeError("No render-visible mesh bounds found")

bounds_min = Vector((min(p.x for p in corners), min(p.y for p in corners), min(p.z for p in corners)))
bounds_max = Vector((max(p.x for p in corners), max(p.y for p in corners), max(p.z for p in corners)))
center = (bounds_min + bounds_max) * 0.5
extent = bounds_max - bounds_min
span = max(extent.x, extent.y, extent.z)

print("ORIGINAL_OVERVIEW_BOUNDS_MIN=" + ",".join(f"{v:.3f}" for v in bounds_min))
print("ORIGINAL_OVERVIEW_BOUNDS_MAX=" + ",".join(f"{v:.3f}" for v in bounds_max))
print("ORIGINAL_OVERVIEW_EXTENT=" + ",".join(f"{v:.3f}" for v in extent))

# Match the source preview's south-west oblique overview: the city wall and
# main gate remain foreground landmarks while the full urban mass is readable.
camera_data = bpy.data.cameras.new("CASTLE_ORIGINAL_OVERVIEW_CAMERA_DATA")
camera = bpy.data.objects.new("CASTLE_ORIGINAL_OVERVIEW_CAMERA", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
camera_data.type = "ORTHO"
camera_data.lens = 50
camera_data.clip_start = 0.1
camera_data.clip_end = max(5000.0, span * 12.0)
if view_name == "south":
    # Coordinates are derived from the verified wall-overview audit view.  The
    # city floor mesh has a strongly offset origin, so its aggregate bounding
    # box center is not a useful visual target.
    camera.location = Vector((-90.0, -440.0, 260.0))
    target = Vector((-85.0, -5.0, 22.0))
elif view_name == "high":
    camera.location = Vector((-310.0, -420.0, 520.0))
    target = Vector((-65.0, -5.0, 18.0))
else:
    camera.location = center + Vector((-1.05, -1.25, 0.82)) * span
    target = Vector((center.x, center.y, bounds_min.z + extent.z * 0.36))
look_at(camera, target)
bpy.context.view_layer.update()

# Fit the complete city to the chosen camera without relying on guessed source
# coordinates.  Orthographic scale is vertical world coverage; horizontal
# coverage is derived from the output aspect ratio.
inverse = camera.matrix_world.inverted()
camera_space = [inverse @ p for p in corners]
min_x = min(p.x for p in camera_space)
max_x = max(p.x for p in camera_space)
min_y = min(p.y for p in camera_space)
max_y = max(p.y for p in camera_space)
# Recenter on the projected bounds.  This is essential because the imported
# floor mesh has a heavily offset origin and the source camera target is not at
# the aggregate geometry center.
projected_center = Vector(((min_x + max_x) * 0.5, (min_y + max_y) * 0.5, 0.0))
camera.location += camera.matrix_world.to_3x3() @ projected_center
bpy.context.view_layer.update()
inverse = camera.matrix_world.inverted()
camera_space = [inverse @ p for p in corners]
min_x = min(p.x for p in camera_space)
max_x = max(p.x for p in camera_space)
min_y = min(p.y for p in camera_space)
max_y = max(p.y for p in camera_space)
aspect = width / height
required_vertical = max(max_y - min_y, (max_x - min_x) / aspect)
camera_data.ortho_scale = required_vertical * 1.08
if ortho_override is not None:
    camera_data.ortho_scale = float(ortho_override)

# Disable the many source-local practical lamps only for this audit render and
# establish one deterministic daylight key.  This avoids a night/interior look
# while preserving every source mesh, material and texture.
for obj in scene.objects:
    if obj.type == "LIGHT":
        obj.hide_render = True

sun_data = bpy.data.lights.new("CASTLE_AUDIT_DAYLIGHT", "SUN")
sun_data.energy = 1.35
sun_data.angle = math.radians(7.0)
sun = bpy.data.objects.new("CASTLE_AUDIT_DAYLIGHT", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = tuple(math.radians(value) for value in (34.0, -22.0, -38.0))

world = bpy.data.worlds.new("CASTLE_AUDIT_DAYLIGHT_WORLD")
world.use_nodes = True
nodes = world.node_tree.nodes
nodes.clear()
background = nodes.new("ShaderNodeBackground")
background.inputs["Color"].default_value = (0.075, 0.12, 0.20, 1.0)
background.inputs["Strength"].default_value = 0.55
output = nodes.new("ShaderNodeOutputWorld")
world.node_tree.links.new(background.outputs["Background"], output.inputs["Surface"])
scene.world = world

scene.render.resolution_x = width
scene.render.resolution_y = height
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.render.filepath = str(output_path)
scene.render.use_compositing = False

if draft:
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.studio_light = "paint.sl"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.shading.show_shadows = True
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = "WORLD"
    scene.display.shading.background_type = "WORLD"
else:
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.use_file_extension = True
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.image_settings.compression = 15
    scene.render.filepath = str(output_path)
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.fps = 30
    # The property is present in Blender 4.5; keep compatibility with future
    # Eevee versions that may rename it.
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = samples

try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    pass

started = time.perf_counter()
bpy.ops.render.render(write_still=True)
elapsed = time.perf_counter() - started
print(f"ORIGINAL_OVERVIEW_CAMERA={camera.location.x:.3f},{camera.location.y:.3f},{camera.location.z:.3f}")
print(f"ORIGINAL_OVERVIEW_TARGET={target.x:.3f},{target.y:.3f},{target.z:.3f}")
print(f"ORIGINAL_OVERVIEW_ORTHO_SCALE={camera_data.ortho_scale:.3f}")
print(f"ORIGINAL_OVERVIEW_RESOLUTION={width}x{height}")
print(f"ORIGINAL_OVERVIEW_RENDER_SECONDS={elapsed:.3f}")
print("ORIGINAL_OVERVIEW_OUTPUT=" + str(output_path))

