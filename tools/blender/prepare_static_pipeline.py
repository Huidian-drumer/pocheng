"""Normalize representative environment, nature and prop assets with Blender."""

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
    parser.add_argument("--wall", required=True)
    parser.add_argument("--nature-dir", required=True)
    parser.add_argument("--props-dir", required=True)
    parser.add_argument("--output-root", required=True)
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def meshes() -> list[bpy.types.Object]:
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def roots() -> list[bpy.types.Object]:
    return [obj for obj in bpy.context.scene.objects if obj.parent is None]


def bounds() -> tuple[Vector, Vector]:
    points = [obj.matrix_world @ Vector(corner) for obj in meshes() for corner in obj.bound_box]
    minimum = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    maximum = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return minimum, maximum


def triangles() -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        evaluated.to_mesh_clear()
    return total


def normalize(target_height: float | None) -> dict[str, object]:
    minimum, maximum = bounds()
    current_height = maximum.z - minimum.z
    factor = target_height / current_height if target_height else 1.0
    for obj in roots():
        obj.scale = tuple(value * factor for value in obj.scale)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.context.view_layer.update()
    minimum, maximum = bounds()
    center_x = (minimum.x + maximum.x) * 0.5
    center_y = (minimum.y + maximum.y) * 0.5
    for obj in roots():
        obj.location.x -= center_x
        obj.location.y -= center_y
        obj.location.z -= minimum.z
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    bpy.context.view_layer.update()
    normalized_min, normalized_max = bounds()
    return {
        "source_height": round(float(current_height), 6),
        "scale_factor": round(float(factor), 9),
        "bounds_min": [round(float(v), 6) for v in normalized_min],
        "bounds_max": [round(float(v), 6) for v in normalized_max],
    }


def rename(prefix: str) -> None:
    for index, obj in enumerate(bpy.context.scene.objects):
        obj.name = f"{prefix}_{obj.type}_{index:02d}"
        if obj.type == "MESH":
            obj.data.name = f"{prefix}_Mesh_{index:02d}"


def decimate(ratio: float) -> None:
    for obj in meshes():
        modifier = obj.modifiers.new(name=f"M1_LOD_{ratio}", type="DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = ratio
        modifier.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def export(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.fbx(
        filepath=str(path),
        use_selection=True,
        object_types={"MESH", "EMPTY"},
        apply_unit_scale=True,
        apply_scale_options="FBX_SCALE_ALL",
        use_space_transform=True,
        axis_forward="-Z",
        axis_up="Y",
        bake_anim=False,
        path_mode="AUTO",
        embed_textures=False,
    )


def process(
    source: Path,
    output: Path,
    prefix: str,
    target_height: float | None,
    lod_ratios: tuple[float, float] | None = None,
) -> dict[str, object]:
    reset()
    bpy.ops.import_scene.fbx(filepath=str(source), use_anim=False)
    normalized = normalize(target_height)
    rename(prefix)
    lods = []
    lod0 = output.with_name(f"{output.stem}_LOD0.fbx")
    lods.append({"lod": "LOD0", "triangles": triangles(), "path": str(lod0)})
    export(lod0)
    if lod_ratios:
        decimate(lod_ratios[0])
        lod1 = output.with_name(f"{output.stem}_LOD1.fbx")
        lods.append({"lod": "LOD1", "triangles": triangles(), "path": str(lod1)})
        export(lod1)
        decimate(lod_ratios[1])
        lod2 = output.with_name(f"{output.stem}_LOD2.fbx")
        lods.append({"lod": "LOD2", "triangles": triangles(), "path": str(lod2)})
        export(lod2)
    return {
        "source": str(source),
        "prefix": prefix,
        "meshes": len(meshes()),
        "material_slots": sum(len(obj.material_slots) for obj in meshes()),
        "normalization": normalized,
        "lods": lods,
    }


def main() -> None:
    args = parse_args()
    root = Path(args.output_root).resolve()
    nature = Path(args.nature_dir).resolve()
    props = Path(args.props_dir).resolve()
    results = []

    results.append(
        process(
            Path(args.wall).resolve(),
            root / "environment" / "ENV_Wall_UnevenBrick_Straight.fbx",
            "ENV_Wall_UnevenBrick_Straight",
            3.0,
            (0.65, 0.55),
        )
    )

    nature_specs = [
        ("CommonTree_1.fbx", "TREE_Common_01", 3.6),
        ("Pine_1.fbx", "TREE_Pine_01", 4.2),
        ("TwistedTree_1.fbx", "TREE_Twisted_01", 3.4),
        ("Rock_Medium_1.fbx", "ROCK_Medium_01", 0.75),
        ("Rock_Medium_2.fbx", "ROCK_Medium_02", 0.65),
        ("Rock_Medium_3.fbx", "ROCK_Medium_03", 0.9),
    ]
    for filename, prefix, target_height in nature_specs:
        category = "vegetation" if prefix.startswith("TREE") else "rocks"
        results.append(
            process(
                nature / filename,
                root / "environment" / category / f"{prefix}.fbx",
                prefix,
                target_height,
            )
        )

    prop_specs = [
        ("Anvil.fbx", "PROP_Anvil", 0.65),
        ("Barrel.fbx", "PROP_Barrel", 0.8),
        ("Crate_Wooden.fbx", "PROP_Crate_Wooden", 0.65),
        ("Bucket_Wooden_1.fbx", "PROP_Bucket_Wooden", 0.45),
        ("Rope_1.fbx", "PROP_Rope", 0.18),
    ]
    for filename, prefix, target_height in prop_specs:
        results.append(
            process(
                props / filename,
                root / "props" / f"{prefix}.fbx",
                prefix,
                target_height,
            )
        )

    print("M1_STATIC_PIPELINE_JSON_BEGIN")
    print(json.dumps({"blender": bpy.app.version_string, "assets": results}, ensure_ascii=False, indent=2))
    print("M1_STATIC_PIPELINE_JSON_END")


if __name__ == "__main__":
    main()
