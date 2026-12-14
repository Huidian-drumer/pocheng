"""Prepare the M1-A1 base character, representative outfit and character LODs.

This script only standardizes and exports third-party source material. It does not
design a production unit or change gameplay data.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


ACTION_SUFFIXES = {
    "ANIM_Idle": "|Idle_Loop",
    "ANIM_Walk": "|Walk_Loop",
    "ANIM_Attack": "|Sword_Attack",
    "ANIM_Hit": "|Hit_Chest",
    "ANIM_Death": "|Death01",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--outfit", required=True)
    parser.add_argument("--animations", required=True)
    parser.add_argument("--output-root", required=True)
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def import_fbx(path: Path, *, use_anim: bool = True) -> None:
    bpy.ops.import_scene.fbx(filepath=str(path), use_anim=use_anim)


def scene_objects() -> list[bpy.types.Object]:
    return list(bpy.context.scene.objects)


def armature() -> bpy.types.Object:
    rigs = [obj for obj in scene_objects() if obj.type == "ARMATURE"]
    if len(rigs) != 1:
        raise RuntimeError(f"Expected exactly one armature, got {len(rigs)}")
    return rigs[0]


def mesh_objects() -> list[bpy.types.Object]:
    return [obj for obj in scene_objects() if obj.type == "MESH"]


def bone_names(rig: bpy.types.Object) -> list[str]:
    return [bone.name for bone in rig.data.bones]


def bounds() -> tuple[Vector, Vector]:
    points = [obj.matrix_world @ Vector(corner) for obj in mesh_objects() for corner in obj.bound_box]
    minimum = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    maximum = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return minimum, maximum


def evaluated_bounds() -> tuple[Vector, Vector]:
    """Return skinned/evaluated mesh bounds, not only static object bound boxes."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points: list[Vector] = []
    for obj in mesh_objects():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        points.extend(evaluated.matrix_world @ vertex.co for vertex in mesh.vertices)
        evaluated.to_mesh_clear()
    if not points:
        raise RuntimeError("Cannot measure a character with no evaluated mesh vertices")
    minimum = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    maximum = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return minimum, maximum


def triangle_count() -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in mesh_objects():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        evaluated.to_mesh_clear()
    return total


def remove_scene_objects() -> None:
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)


def select_animation_actions(rig: bpy.types.Object) -> dict[str, bpy.types.Action]:
    selected: dict[str, bpy.types.Action] = {}
    for target_name, suffix in ACTION_SUFFIXES.items():
        matches = [action for action in bpy.data.actions if action.name.endswith(suffix)]
        if len(matches) != 1:
            raise RuntimeError(f"Expected one action ending {suffix}, got {[a.name for a in matches]}")
        action = matches[0]
        action.name = target_name
        action.use_fake_user = True
        selected[target_name] = action
    for action in list(bpy.data.actions):
        if action not in selected.values():
            bpy.data.actions.remove(action)
    rig.animation_data_create()
    idle = selected["ANIM_Idle"]
    rig.animation_data.action = idle
    if getattr(idle, "slots", None):
        rig.animation_data.action_slot = idle.slots[0]
    return selected


def replace_with_animation_rig(
    source: Path,
    animation_path: Path,
) -> tuple[bpy.types.Object, list[str], dict[str, bpy.types.Action]]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_fbx(source, use_anim=False)
    source_rig = armature()
    source_bones = bone_names(source_rig)
    source_meshes = mesh_objects()
    source_mesh_ids = {id(obj) for obj in source_meshes}

    import_fbx(animation_path, use_anim=True)
    rigs = [obj for obj in scene_objects() if obj.type == "ARMATURE"]
    animation_rig = next(obj for obj in rigs if obj != source_rig)
    if bone_names(animation_rig) != source_bones:
        raise RuntimeError("Character and A07 skeletons differ")

    for obj in list(mesh_objects()):
        if id(obj) not in source_mesh_ids:
            bpy.data.objects.remove(obj, do_unlink=True)
    for obj in source_meshes:
        world = obj.matrix_world.copy()
        for modifier in obj.modifiers:
            if modifier.type == "ARMATURE":
                modifier.object = animation_rig
        obj.parent = animation_rig
        obj.matrix_world = world
    bpy.data.objects.remove(source_rig, do_unlink=True)
    actions = select_animation_actions(animation_rig)
    return animation_rig, source_bones, actions


def select_hierarchy(rig: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for child in rig.children_recursive:
        child.select_set(True)
    bpy.context.view_layer.objects.active = rig


def normalize_character(rig: bpy.types.Object, scale_factor: float) -> dict[str, object]:
    original_rotation = [math.degrees(v) for v in rig.rotation_euler]
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    bpy.context.view_layer.update()
    minimum, _ = evaluated_bounds()
    rig.location.z -= minimum.z
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    bpy.context.view_layer.update()
    normalized_min, normalized_max = evaluated_bounds()
    return {
        "source_rotation_deg": [round(value, 6) for value in original_rotation],
        "scale_factor": round(scale_factor, 9),
        "normalized_bounds_min": [round(float(v) * scale_factor, 6) for v in normalized_min],
        "normalized_bounds_max": [round(float(v) * scale_factor, 6) for v in normalized_max],
        "normalized_height": round(float(normalized_max.z - normalized_min.z) * scale_factor, 6),
        "root_location": [round(float(v), 6) for v in rig.location],
        "root_rotation_deg": [round(math.degrees(v), 6) for v in rig.rotation_euler],
        "root_scale": [round(float(v), 6) for v in rig.scale],
    }


def apply_decimate(ratio: float) -> None:
    for obj in mesh_objects():
        modifier = obj.modifiers.new(name=f"M1_LOD_{ratio}", type="DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = ratio
        modifier.use_collapse_triangulate = True
        obj.modifiers.move(len(obj.modifiers) - 1, 0)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def rename_character(rig: bpy.types.Object, prefix: str) -> None:
    rig.name = f"{prefix}_Rig"
    rig.data.name = f"{prefix}_Skeleton"
    for index, obj in enumerate(mesh_objects()):
        clean = obj.name.replace(" ", "_")
        obj.name = f"{prefix}_{clean}_{index:02d}"
        obj.data.name = f"{obj.name}_Mesh"


def export_fbx(
    path: Path,
    rig: bpy.types.Object,
    *,
    animations: bool = True,
    all_actions: bool = False,
    global_scale: float = 1.0,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    select_hierarchy(rig)
    bpy.ops.export_scene.fbx(
        filepath=str(path),
        use_selection=True,
        object_types={"ARMATURE", "MESH"},
        global_scale=global_scale,
        apply_unit_scale=True,
        apply_scale_options="FBX_SCALE_NONE",
        use_space_transform=True,
        axis_forward="-Z",
        axis_up="Y",
        add_leaf_bones=False,
        use_armature_deform_only=False,
        bake_anim=animations,
        bake_anim_use_all_bones=True,
        bake_anim_use_nla_strips=False,
        bake_anim_use_all_actions=animations and all_actions,
        bake_anim_force_startend_keying=True,
        bake_anim_simplify_factor=0.0,
        path_mode="AUTO",
        embed_textures=False,
    )


def finalize_character_fbx(path: Path, target_height: float) -> dict[str, object]:
    """Bake the FBX global scale/axis conversion into clean object transforms."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_fbx(path, use_anim=False)
    rig = armature()
    select_hierarchy(rig)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.context.view_layer.update()
    minimum, maximum = evaluated_bounds()
    measured_height = maximum.z - minimum.z
    correction = target_height / measured_height
    rig.scale = (correction, correction, correction)
    select_hierarchy(rig)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.view_layer.update()
    minimum, _ = evaluated_bounds()
    rig.location.z -= minimum.z
    select_hierarchy(rig)
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    bpy.context.view_layer.update()
    minimum, maximum = evaluated_bounds()
    export_fbx(path, rig, animations=False, global_scale=1.0)
    result = {
        "bounds_min": [round(float(v), 6) for v in minimum],
        "bounds_max": [round(float(v), 6) for v in maximum],
        "height": round(float(maximum.z - minimum.z), 6),
        "target_height": round(float(target_height), 6),
        "root_location": [round(float(v), 6) for v in rig.location],
        "root_rotation_deg": [round(math.degrees(v), 6) for v in rig.rotation_euler],
        "root_scale": [round(float(v), 6) for v in rig.scale],
        "mesh_transforms": [
            {
                "name": obj.name,
                "rotation_deg": [round(math.degrees(v), 6) for v in obj.rotation_euler],
                "scale": [round(float(v), 6) for v in obj.scale],
            }
            for obj in mesh_objects()
        ],
    }
    remove_scene_objects()
    return result


def process_character(
    source: Path,
    output_dir: Path,
    prefix: str,
    scale_factor: float,
    animation_path: Path,
    expected_bones: list[str],
    make_lods: bool,
) -> dict[str, object]:
    rig, current_bones, actions = replace_with_animation_rig(source, animation_path)
    if current_bones != expected_bones:
        raise RuntimeError(f"{prefix} skeleton mismatch with A07 animation bank")
    rig.data.pose_position = "REST"
    normalized = normalize_character(rig, scale_factor)
    rename_character(rig, prefix)
    rig.data.pose_position = "POSE"
    metrics = []

    lod0 = output_dir / f"{prefix}_LOD0.fbx"
    metrics.append({"lod": "LOD0", "triangles": triangle_count(), "path": str(lod0)})
    export_fbx(lod0, rig, animations=False, global_scale=scale_factor)

    if make_lods:
        rig.data.pose_position = "REST"
        apply_decimate(0.55)
        rig.data.pose_position = "POSE"
        lod1 = output_dir / f"{prefix}_LOD1.fbx"
        metrics.append({"lod": "LOD1", "triangles": triangle_count(), "path": str(lod1)})
        export_fbx(lod1, rig, animations=False, global_scale=scale_factor)

        rig.data.pose_position = "REST"
        apply_decimate(0.45)
        rig.data.pose_position = "POSE"
        lod2 = output_dir / f"{prefix}_LOD2.fbx"
        metrics.append({"lod": "LOD2", "triangles": triangle_count(), "path": str(lod2)})
        export_fbx(lod2, rig, animations=False, global_scale=scale_factor)

    result = {
        "source": str(source),
        "prefix": prefix,
        "bones": len(current_bones),
        "root_bones": [bone.name for bone in rig.data.bones if bone.parent is None],
        "meshes": len(mesh_objects()),
        "material_slots": sum(len(obj.material_slots) for obj in mesh_objects()),
        "normalization": normalized,
        "lods": metrics,
    }
    remove_scene_objects()
    target_height = float(normalized["normalized_height"])
    for metric in metrics:
        metric["finalized"] = finalize_character_fbx(Path(metric["path"]), target_height)
    return result


def export_animation_clips(
    source: Path,
    output_dir: Path,
    scale_factor: float,
) -> dict[str, object]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_fbx(source, use_anim=False)
    remove_scene_objects()
    import_fbx(source, use_anim=True)
    rig = armature()
    for obj in mesh_objects():
        bpy.data.objects.remove(obj, do_unlink=True)
    actions = select_animation_actions(rig)
    rig.name = "CHAR_Common_Rig"
    rig.data.name = "CHAR_Common_Skeleton"
    output_dir.mkdir(parents=True, exist_ok=True)
    outputs: list[dict[str, object]] = []
    for action_name, action in actions.items():
        rig.animation_data.action = action
        if getattr(action, "slots", None):
            rig.animation_data.action_slot = action.slots[0]
        bpy.context.scene.frame_start = int(action.frame_range[0])
        bpy.context.scene.frame_end = int(action.frame_range[1])
        output = output_dir / f"{action_name}_InPlace.fbx"
        export_fbx(output, rig, animations=True, all_actions=False, global_scale=scale_factor)
        outputs.append(
            {
                "action": action_name,
                "path": str(output),
                "frames": [int(action.frame_range[0]), int(action.frame_range[1])],
            }
        )
    result = {"paths": outputs, "bones": len(rig.data.bones), "actions": list(actions.keys())}
    remove_scene_objects()
    return result


def main() -> None:
    args = parse_args()
    base_path = Path(args.base).resolve()
    outfit_path = Path(args.outfit).resolve()
    animation_path = Path(args.animations).resolve()
    output_root = Path(args.output_root).resolve()
    character_dir = output_root / "characters"
    animation_dir = output_root / "animations"
    character_dir.mkdir(parents=True, exist_ok=True)
    animation_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_fbx(animation_path, use_anim=False)
    animation_bones = bone_names(armature())
    remove_scene_objects()
    base_rig, _, _ = replace_with_animation_rig(base_path, animation_path)
    base_rig.data.pose_position = "REST"
    base_min, base_max = evaluated_bounds()
    base_height = base_max.z - base_min.z
    base_scale_factor = 1.0 / base_height
    remove_scene_objects()

    animation_result = export_animation_clips(
        animation_path,
        animation_dir,
        base_scale_factor,
    )
    base_result = process_character(
        base_path,
        character_dir,
        "CHAR_Base_Test",
        base_scale_factor,
        animation_path,
        animation_bones,
        True,
    )
    outfit_result = process_character(
        outfit_path,
        character_dir,
        "CHAR_Ranger_Outfit_Test",
        base_scale_factor,
        animation_path,
        animation_bones,
        False,
    )

    payload = {
        "blender": bpy.app.version_string,
        "action_source": str(animation_path),
        "animation_mode": "IN_PLACE",
        "actions": list(ACTION_SUFFIXES.keys()),
        "skeleton_bones": len(animation_bones),
        "base_source_height": round(float(base_height), 6),
        "base_scale_factor": round(float(base_scale_factor), 9),
        "animation_asset": animation_result,
        "base": base_result,
        "outfit": outfit_result,
    }
    print("M1_CHARACTER_PIPELINE_JSON_BEGIN")
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    print("M1_CHARACTER_PIPELINE_JSON_END")


if __name__ == "__main__":
    main()
