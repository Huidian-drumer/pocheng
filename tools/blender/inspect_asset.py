"""Read-only Blender intake inspector for FBX/glTF assets.

Run with:
  blender --background --factory-startup --python inspect_asset.py -- --input file.fbx
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output")
    parser.add_argument("--compact", action="store_true")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def import_asset(path: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.suffix.lower() == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(path), use_anim=True)
    elif path.suffix.lower() in {".gltf", ".glb"}:
        bpy.ops.import_scene.gltf(filepath=str(path))
    else:
        raise ValueError(f"Unsupported asset: {path}")


def rounded(values) -> list[float]:
    return [round(float(value), 6) for value in values]


def main() -> None:
    args = parse_args()
    path = Path(args.input).resolve()
    import_asset(path)

    world_points: list[Vector] = []
    objects = []
    meshes = []
    armatures = []

    for obj in bpy.context.scene.objects:
        objects.append(
            {
                "name": obj.name,
                "type": obj.type,
                "parent": obj.parent.name if obj.parent else None,
                "location": rounded(obj.location),
                "rotation_euler_deg": rounded(math.degrees(v) for v in obj.rotation_euler),
                "scale": rounded(obj.scale),
                "dimensions": rounded(obj.dimensions),
            }
        )
        if obj.type == "MESH":
            depsgraph = bpy.context.evaluated_depsgraph_get()
            evaluated = obj.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            mesh.calc_loop_triangles()
            triangles = len(mesh.loop_triangles)
            evaluated.to_mesh_clear()
            for corner in obj.bound_box:
                world_points.append(obj.matrix_world @ Vector(corner))
            meshes.append(
                {
                    "name": obj.name,
                    "vertices": len(obj.data.vertices),
                    "polygons": len(obj.data.polygons),
                    "triangles": triangles,
                    "material_slots": [slot.material.name if slot.material else None for slot in obj.material_slots],
                    "vertex_groups": len(obj.vertex_groups),
                    "armature_modifiers": [mod.object.name for mod in obj.modifiers if mod.type == "ARMATURE" and mod.object],
                }
            )
        elif obj.type == "ARMATURE":
            roots = [bone.name for bone in obj.data.bones if bone.parent is None]
            armatures.append(
                {
                    "name": obj.name,
                    "bones": len(obj.data.bones),
                    "root_bones": roots,
                    "bone_names": [bone.name for bone in obj.data.bones],
                    "active_action": obj.animation_data.action.name if obj.animation_data and obj.animation_data.action else None,
                    "nla_strips": [
                        strip.name
                        for track in (obj.animation_data.nla_tracks if obj.animation_data else [])
                        for strip in track.strips
                    ],
                }
            )

    bounds = None
    if world_points:
        minimum = Vector((min(p.x for p in world_points), min(p.y for p in world_points), min(p.z for p in world_points)))
        maximum = Vector((max(p.x for p in world_points), max(p.y for p in world_points), max(p.z for p in world_points)))
        bounds = {"min": rounded(minimum), "max": rounded(maximum), "size": rounded(maximum - minimum)}

    actions = []
    for action in bpy.data.actions:
        actions.append(
            {
                "name": action.name,
                "frame_range": rounded(action.frame_range),
                "frame_count": round(float(action.frame_range[1] - action.frame_range[0] + 1), 3),
                "users": action.users,
            }
        )

    result = {
        "input": str(path),
        "blender": bpy.app.version_string,
        "objects": objects,
        "meshes": meshes,
        "armatures": armatures,
        "actions": actions,
        "bounds": bounds,
        "totals": {
            "objects": len(objects),
            "meshes": len(meshes),
            "triangles": sum(mesh["triangles"] for mesh in meshes),
            "materials": len(bpy.data.materials),
            "images": len(bpy.data.images),
            "armatures": len(armatures),
            "bones": sum(armature["bones"] for armature in armatures),
            "actions": len(actions),
        },
    }

    if args.compact:
        result = {
            "input": result["input"],
            "blender": result["blender"],
            "bounds": result["bounds"],
            "totals": result["totals"],
            "mesh_summary": [
                {
                    "name": mesh["name"],
                    "triangles": mesh["triangles"],
                    "material_slots": len(mesh["material_slots"]),
                    "vertex_groups": mesh["vertex_groups"],
                    "armature_modifiers": mesh["armature_modifiers"],
                }
                for mesh in meshes
            ],
            "armature_summary": [
                {
                    "name": item["name"],
                    "bones": item["bones"],
                    "root_bones": item["root_bones"],
                    "active_action": item["active_action"],
                }
                for item in armatures
            ],
            "actions": [item["name"] for item in actions],
        }

    payload = json.dumps(result, ensure_ascii=False, indent=2)
    if args.output:
        Path(args.output).resolve().write_text(payload + "\n", encoding="utf-8")
    print("M1_INTAKE_JSON_BEGIN")
    print(payload)
    print("M1_INTAKE_JSON_END")


if __name__ == "__main__":
    main()
