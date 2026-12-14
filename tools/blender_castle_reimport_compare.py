"""Round-trip audit for the extracted MAP-01 castle FBX and GLB candidates.

Run with Blender, for example:

    blender --background --factory-startup --python tools/blender_castle_reimport_compare.py

The script deliberately imports one file into a clean scene at a time.  It
records geometry, UVs, normals, material/submesh assignments, transforms,
pivots and aggregate world bounds without changing any source asset.
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
import time
from collections import Counter
from pathlib import Path

import bpy
from mathutils import Vector


WORKSPACE = Path(__file__).resolve().parents[1]
DEFAULT_EXPORT_DIR = WORKSPACE / "source_assets" / "processed" / "castle_blender_audit" / "exports"
DEFAULT_OUTPUT = WORKSPACE / "_audit-work" / "blender-core-castle" / "FBX_GLB_REIMPORT_COMPARE.json"
CANDIDATES = ("CORE_GATE", "CORE_WALL", "CORE_TOWER", "CORE_BRIDGE")


def parse_args():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    values = {"exports": DEFAULT_EXPORT_DIR, "output": DEFAULT_OUTPUT}
    index = 0
    while index < len(args):
        if args[index] == "--exports" and index + 1 < len(args):
            values["exports"] = Path(args[index + 1]).resolve()
            index += 2
        elif args[index] == "--output" and index + 1 < len(args):
            values["output"] = Path(args[index + 1]).resolve()
            index += 2
        else:
            raise ValueError(f"Unknown argument: {args[index]}")
    return values


def rounded_vector(values, digits=6):
    return [round(float(value), digits) for value in values]


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def clean_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    # Removing imported datablocks prevents names from accumulating .001
    # suffixes and makes each file's results independent and deterministic.
    for collection in (
        bpy.data.meshes,
        bpy.data.curves,
        bpy.data.armatures,
        bpy.data.materials,
        bpy.data.images,
        bpy.data.cameras,
        bpy.data.lights,
    ):
        for datablock in list(collection):
            if datablock.users == 0:
                collection.remove(datablock)


def import_asset(path, file_format):
    before = set(bpy.data.objects)
    if file_format == "FBX":
        bpy.ops.import_scene.fbx(filepath=str(path))
    elif file_format == "GLB":
        bpy.ops.import_scene.gltf(filepath=str(path))
    else:
        raise ValueError(file_format)
    return sorted((obj for obj in bpy.data.objects if obj not in before), key=lambda item: item.name)


def world_bounds(mesh_objects):
    points = []
    for obj in mesh_objects:
        points.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    if not points:
        return None
    minimum = Vector(tuple(min(point[axis] for point in points) for axis in range(3)))
    maximum = Vector(tuple(max(point[axis] for point in points) for axis in range(3)))
    centre = (minimum + maximum) * 0.5
    return {
        "minimum": rounded_vector(minimum),
        "maximum": rounded_vector(maximum),
        "centre": rounded_vector(centre),
        "dimensions": rounded_vector(maximum - minimum),
    }


def normal_audit(mesh):
    # Blender 4.1+ exposes evaluated split/corner normals through corner_normals.
    # Vertex and polygon normals remain useful independent proof that normals were
    # present/reconstructed after import.
    try:
        corner_normals = mesh.corner_normals
        corner_count = len(corner_normals)
        nonzero_corner_count = sum(1 for item in corner_normals if item.vector.length_squared > 1e-12)
    except Exception:
        corner_count = 0
        nonzero_corner_count = 0
    vertex_nonzero = sum(1 for vertex in mesh.vertices if vertex.normal.length_squared > 1e-12)
    polygon_nonzero = sum(1 for polygon in mesh.polygons if polygon.normal.length_squared > 1e-12)
    has_custom = getattr(mesh, "has_custom_normals", None)
    return {
        "cornerNormalCount": int(corner_count),
        "nonzeroCornerNormalCount": int(nonzero_corner_count),
        "nonzeroVertexNormalCount": int(vertex_nonzero),
        "nonzeroPolygonNormalCount": int(polygon_nonzero),
        "hasCustomNormals": bool(has_custom) if has_custom is not None else None,
        "normalsAvailable": bool(nonzero_corner_count or vertex_nonzero or polygon_nonzero),
    }


def mesh_object_audit(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    material_names = [material.name if material else None for material in mesh.materials]
    used_material_indices = Counter(int(polygon.material_index) for polygon in mesh.polygons)
    local_points = [vertex.co for vertex in mesh.vertices]
    if local_points:
        local_minimum = Vector(tuple(min(point[axis] for point in local_points) for axis in range(3)))
        local_maximum = Vector(tuple(max(point[axis] for point in local_points) for axis in range(3)))
        local_centre = (local_minimum + local_maximum) * 0.5
    else:
        local_minimum = local_maximum = local_centre = Vector((0.0, 0.0, 0.0))
    object_world_bounds = world_bounds([obj])
    world_origin = obj.matrix_world.translation.copy()
    world_centre = Vector(object_world_bounds["centre"]) if object_world_bounds else world_origin.copy()
    return {
        "objectName": obj.name,
        "meshName": mesh.name,
        "vertices": len(mesh.vertices),
        "edges": len(mesh.edges),
        "polygons": len(mesh.polygons),
        "triangles": len(mesh.loop_triangles),
        "loops": len(mesh.loops),
        "uvLayerCount": len(mesh.uv_layers),
        "uvLayers": [
            {
                "name": layer.name,
                "elementCount": len(layer.data),
                "active": mesh.uv_layers.active == layer,
            }
            for layer in mesh.uv_layers
        ],
        "normals": normal_audit(mesh),
        "materialSlotCount": len(mesh.materials),
        "materialNamesBySlot": material_names,
        "usedMaterialSlotCount": len(used_material_indices),
        "polygonCountByMaterialSlot": {
            str(index): used_material_indices[index] for index in sorted(used_material_indices)
        },
        "transform": {
            "location": rounded_vector(obj.location),
            "rotationEulerRadians": rounded_vector(obj.rotation_euler),
            "rotationEulerDegrees": rounded_vector(math.degrees(value) for value in obj.rotation_euler),
            "scale": rounded_vector(obj.scale),
            "worldOrigin": rounded_vector(world_origin),
            "matrixWorld": [rounded_vector(row) for row in obj.matrix_world],
        },
        "pivot": {
            "localBoundsMinimum": rounded_vector(local_minimum),
            "localBoundsMaximum": rounded_vector(local_maximum),
            "localBoundsCentre": rounded_vector(local_centre),
            "localOriginToBoundsCentre": rounded_vector(local_centre),
            "worldOriginToBoundsCentre": rounded_vector(world_centre - world_origin),
            "originAtBottomCentre": bool(
                abs(local_centre.x) <= 1e-4
                and abs(local_centre.y) <= 1e-4
                and abs(local_minimum.z) <= 1e-4
            ),
        },
        "worldBounds": object_world_bounds,
    }


def import_and_audit(path, file_format):
    clean_scene()
    started = time.perf_counter()
    imported_objects = import_asset(path, file_format)
    duration = time.perf_counter() - started
    mesh_objects = [obj for obj in imported_objects if obj.type == "MESH"]
    object_records = [mesh_object_audit(obj) for obj in mesh_objects]
    material_names = []
    for record in object_records:
        material_names.extend(name for name in record["materialNamesBySlot"] if name)
    result = {
        "path": str(path),
        "fileSizeBytes": path.stat().st_size,
        "sha256": file_sha256(path),
        "importSeconds": round(duration, 6),
        "importedObjectCount": len(imported_objects),
        "meshObjectCount": len(mesh_objects),
        "nonMeshObjectTypes": dict(sorted(Counter(obj.type for obj in imported_objects if obj.type != "MESH").items())),
        "totals": {
            "vertices": sum(record["vertices"] for record in object_records),
            "edges": sum(record["edges"] for record in object_records),
            "polygons": sum(record["polygons"] for record in object_records),
            "triangles": sum(record["triangles"] for record in object_records),
            "loops": sum(record["loops"] for record in object_records),
            "uvLayerCount": sum(record["uvLayerCount"] for record in object_records),
            "materialSlotCount": sum(record["materialSlotCount"] for record in object_records),
            "usedMaterialSlotCount": sum(record["usedMaterialSlotCount"] for record in object_records),
            "uniqueMaterialCount": len(set(material_names)),
            "allMeshesHaveUV": bool(object_records) and all(record["uvLayerCount"] > 0 for record in object_records),
            "allMeshesHaveNormals": bool(object_records) and all(record["normals"]["normalsAvailable"] for record in object_records),
        },
        "worldBounds": world_bounds(mesh_objects),
        "objects": object_records,
    }
    return result


def relative_error(a, b):
    denominator = max(abs(float(a)), abs(float(b)), 1e-9)
    return abs(float(a) - float(b)) / denominator


def compare_pair(fbx, glb):
    fbx_dimensions = fbx["worldBounds"]["dimensions"] if fbx["worldBounds"] else [0, 0, 0]
    glb_dimensions = glb["worldBounds"]["dimensions"] if glb["worldBounds"] else [0, 0, 0]
    direct_dimension_errors = [relative_error(left, right) for left, right in zip(fbx_dimensions, glb_dimensions)]
    # Also retain an axis-independent check because other consumers may expose
    # the FBX/glTF basis conversion differently even though Blender normalizes it.
    sorted_fbx = sorted(fbx_dimensions)
    sorted_glb = sorted(glb_dimensions)
    dimension_errors = [relative_error(left, right) for left, right in zip(sorted_fbx, sorted_glb)]
    fbx_material_signatures = [
        (record["materialNamesBySlot"], record["polygonCountByMaterialSlot"]) for record in fbx["objects"]
    ]
    glb_material_signatures = [
        (record["materialNamesBySlot"], record["polygonCountByMaterialSlot"]) for record in glb["objects"]
    ]
    return {
        "verticesMatch": fbx["totals"]["vertices"] == glb["totals"]["vertices"],
        "polygonsMatch": fbx["totals"]["polygons"] == glb["totals"]["polygons"],
        "trianglesMatch": fbx["totals"]["triangles"] == glb["totals"]["triangles"],
        "uvPresentInBoth": fbx["totals"]["allMeshesHaveUV"] and glb["totals"]["allMeshesHaveUV"],
        "normalsPresentInBoth": fbx["totals"]["allMeshesHaveNormals"] and glb["totals"]["allMeshesHaveNormals"],
        "materialSlotCountsMatch": fbx["totals"]["materialSlotCount"] == glb["totals"]["materialSlotCount"],
        "usedMaterialSlotCountsMatch": fbx["totals"]["usedMaterialSlotCount"] == glb["totals"]["usedMaterialSlotCount"],
        "materialNamesAndPolygonAssignmentsMatch": fbx_material_signatures == glb_material_signatures,
        "worldDimensions": {"FBX": fbx_dimensions, "GLB": glb_dimensions},
        "directDimensionRelativeErrors": [round(value, 9) for value in direct_dimension_errors],
        "axisAlignedScaleMatchesWithinOnePercent": max(direct_dimension_errors, default=0.0) <= 0.01,
        "sortedWorldDimensions": {"FBX": sorted_fbx, "GLB": sorted_glb},
        "sortedDimensionRelativeErrors": [round(value, 9) for value in dimension_errors],
        "physicalScaleMatchesWithinOnePercent": max(dimension_errors, default=0.0) <= 0.01,
        "note": "Blender normalizes both imports to its Z-up basis; sorted dimensions provide an additional format-basis-independent scale check for downstream consumers.",
    }


def main():
    options = parse_args()
    export_dir = options["exports"]
    output_path = options["output"]
    records = []
    for candidate in CANDIDATES:
        formats = {}
        for file_format, extension in (("FBX", ".fbx"), ("GLB", ".glb")):
            path = export_dir / f"{candidate}{extension}"
            if not path.is_file():
                raise FileNotFoundError(path)
            formats[file_format] = import_and_audit(path, file_format)
        records.append(
            {
                "candidate": candidate,
                "formats": formats,
                "comparison": compare_pair(formats["FBX"], formats["GLB"]),
            }
        )
    output = {
        "schemaVersion": 1,
        "purpose": "Blender 4.5 FBX/GLB round-trip comparison for extracted castle audit candidates",
        "generatedAtUnix": int(time.time()),
        "blenderVersion": bpy.app.version_string,
        "blenderBuildHash": bpy.app.build_hash.decode("utf-8") if isinstance(bpy.app.build_hash, bytes) else str(bpy.app.build_hash),
        "sourceExportDirectory": str(export_dir),
        "sourceFilesModified": False,
        "candidates": records,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print("CASTLE_REIMPORT_COMPARE=" + str(output_path))
    for record in records:
        compact = {
            "candidate": record["candidate"],
            "FBX": record["formats"]["FBX"]["totals"],
            "GLB": record["formats"]["GLB"]["totals"],
            "comparison": record["comparison"],
        }
        print("CASTLE_REIMPORT_RESULT=" + json.dumps(compact, ensure_ascii=False))


if __name__ == "__main__":
    main()
