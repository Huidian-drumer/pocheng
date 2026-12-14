import bpy
import math
import sys
from pathlib import Path

from mathutils import Vector


def cli_value(flag, default=None):
    if "--" not in sys.argv:
        return default
    args = sys.argv[sys.argv.index("--") + 1 :]
    if flag not in args:
        return default
    index = args.index(flag)
    return args[index + 1] if index + 1 < len(args) else default


OUTPUT_DIR = Path(cli_value("--output", "_audit-work/blender-core-castle/candidates")).resolve()
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def look_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE_NEXT"
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.resolution_percentage = 100
scene.render.pixel_aspect_x = 1
scene.render.pixel_aspect_y = 1
scene.render.engine = "BLENDER_EEVEE_NEXT"
scene.render.image_settings.compression = 15
scene.world.color = (0.06, 0.08, 0.12)
if scene.world.use_nodes and scene.world.node_tree:
    background = scene.world.node_tree.nodes.get("Background")
    if background:
        background.inputs["Color"].default_value = (0.055, 0.075, 0.11, 1.0)
        background.inputs["Strength"].default_value = 0.8
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    pass

camera_data = bpy.data.cameras.new("CANDIDATE_CAMERA_DATA")
camera = bpy.data.objects.new("CANDIDATE_CAMERA", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
camera_data.type = "ORTHO"
camera_data.clip_start = 0.1
camera_data.clip_end = 500

sun_data = bpy.data.lights.new("CANDIDATE_SUN_DATA", type="SUN")
sun_data.energy = 3.0
sun_data.angle = math.radians(10)
sun = bpy.data.objects.new("CANDIDATE_SUN", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (math.radians(38), math.radians(-25), math.radians(-35))

area_data = bpy.data.lights.new("CANDIDATE_FILL_DATA", type="AREA")
area_data.energy = 900
area_data.shape = "DISK"
area_data.size = 20
area = bpy.data.objects.new("CANDIDATE_FILL", area_data)
scene.collection.objects.link(area)
area.location = (-20, -30, 45)
look_at(area, (0, 0, 6))

settings = {
    "CORE_GATE": {"camera": (0, -75, 34), "target": (0, 0, 10), "scale": 39},
    "CORE_WALL": {"camera": (0, -62, 28), "target": (0, 0, 8), "scale": 31},
    "CORE_TOWER": {"camera": (18, -55, 32), "target": (0, 0, 12), "scale": 37},
    "CORE_BRIDGE": {"camera": (25, -38, 34), "target": (0, 0, 1), "scale": 31},
}

candidate_objects = [bpy.data.objects.get(name) for name in settings]
candidate_objects = [obj for obj in candidate_objects if obj]
for candidate in candidate_objects:
    for obj in candidate_objects:
        obj.hide_render = obj != candidate
    view = settings[candidate.name]
    camera.location = view["camera"]
    camera_data.ortho_scale = view["scale"]
    look_at(camera, view["target"])
    scene.render.filepath = str(OUTPUT_DIR / f"{candidate.name}.png")
    bpy.ops.render.render(write_still=True)
    print("CANDIDATE_RENDER=" + scene.render.filepath)
