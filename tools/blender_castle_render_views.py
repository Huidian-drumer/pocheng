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


OUTPUT_DIR = Path(cli_value("--output", "_audit-work/blender-core-castle/views")).resolve()
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
ISOLATE_NAMES = {
    name for name in cli_value(
        "--objects", "Mondstadt_CityWall.003,Mondstadt_CityWall.001"
    ).split(",") if name
}

for source_object in bpy.data.objects:
    if source_object.type == "MESH":
        source_object.hide_render = source_object.name not in ISOLATE_NAMES


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


scene = bpy.context.scene
scene.render.engine = "BLENDER_WORKBENCH"
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.display.shading.light = "STUDIO"
scene.display.shading.studio_light = "basic.sl"
scene.display.shading.color_type = "TEXTURE"
scene.display.shading.show_shadows = True
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = "WORLD"
scene.display.shading.curvature_ridge_factor = 1.5
scene.display.shading.curvature_valley_factor = 1.25
scene.display.shading.background_type = "VIEWPORT"
scene.display.shading.background_color = (0.08, 0.11, 0.15)

camera_data = bpy.data.cameras.new("CASTLE_AUDIT_CAMERA_DATA")
camera = bpy.data.objects.new("CASTLE_AUDIT_CAMERA", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
camera_data.type = "ORTHO"
camera_data.lens = 50
camera_data.clip_start = 0.1
camera_data.clip_end = 2000

views = [
    {
        "name": "overview_south",
        "location": (-90.0, -440.0, 260.0),
        "target": (-85.0, -5.0, 22.0),
        "ortho": 345.0,
    },
    {
        "name": "wall_south",
        "location": (-135.0, -260.0, 125.0),
        "target": (-135.0, -82.0, 10.0),
        "ortho": 165.0,
    },
    {
        "name": "wall_oblique_west",
        "location": (-330.0, -265.0, 155.0),
        "target": (-135.0, -70.0, 12.0),
        "ortho": 190.0,
    },
    {
        "name": "overview_top",
        "location": (-85.0, -20.0, 520.0),
        "target": (-85.0, -20.0, 0.0),
        "ortho": 450.0,
    },
]

for view in views:
    camera.location = view["location"]
    camera_data.ortho_scale = view["ortho"]
    look_at(camera, view["target"])
    scene.render.filepath = str(OUTPUT_DIR / f"{view['name']}.png")
    bpy.ops.render.render(write_still=True)
    print("CASTLE_VIEW=" + scene.render.filepath)
