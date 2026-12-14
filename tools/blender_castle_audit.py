import bpy
import json
import math
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path


def cli_value(flag, default=None):
    if "--" not in sys.argv:
        return default
    args = sys.argv[sys.argv.index("--") + 1 :]
    if flag not in args:
        return default
    index = args.index(flag)
    return args[index + 1] if index + 1 < len(args) else default


OUTPUT_DIR = Path(cli_value("--output", "_audit-work/blender-core-castle")).resolve()
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def clean(value):
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return round(value, 6)
    if isinstance(value, (list, tuple)):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {str(key): clean(item) for key, item in value.items()}
    return value


def resolved_path(raw):
    if not raw:
        return ""
    try:
        return bpy.path.abspath(raw)
    except Exception:
        return raw


def world_bounds(obj):
    try:
        points = [obj.matrix_world @ mathutils_vector(corner) for corner in obj.bound_box]
        minimum = [min(point[i] for point in points) for i in range(3)]
        maximum = [max(point[i] for point in points) for i in range(3)]
        return clean({"min": minimum, "max": maximum})
    except Exception:
        return None


def mathutils_vector(values):
    from mathutils import Vector

    return Vector(values)


def mesh_stats(mesh):
    try:
        mesh.calc_loop_triangles()
    except Exception:
        pass
    return {
        "vertices": len(mesh.vertices),
        "edges": len(mesh.edges),
        "faces": len(mesh.polygons),
        "triangles": len(mesh.loop_triangles),
    }


def material_image_names(material):
    names = []
    if material and material.use_nodes and material.node_tree:
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and getattr(node, "image", None):
                names.append(node.image.name)
    return sorted(set(names))


def material_record(material):
    node_types = Counter()
    image_names = []
    special_nodes = []
    output_links = []
    if material.use_nodes and material.node_tree:
        for node in material.node_tree.nodes:
            node_types[node.type] += 1
            if node.type == "TEX_IMAGE" and getattr(node, "image", None):
                image_names.append(node.image.name)
            if node.type in {
                "TEX_NOISE",
                "TEX_VORONOI",
                "TEX_COORD",
                "TEX_GENERATED",
                "SCRIPT",
                "GROUP",
                "ATTRIBUTE",
                "NEW_GEOMETRY",
            }:
                special_nodes.append({"name": node.name, "type": node.type})
            if node.type == "OUTPUT_MATERIAL":
                for socket in node.inputs:
                    for link in socket.links:
                        output_links.append(
                            {
                                "input": socket.name,
                                "fromNode": link.from_node.name,
                                "fromType": link.from_node.type,
                                "fromSocket": link.from_socket.name,
                            }
                        )
    return {
        "name": material.name,
        "users": material.users,
        "useNodes": bool(material.use_nodes),
        "blendMethod": str(getattr(material, "surface_render_method", getattr(material, "blend_method", "OPAQUE"))),
        "nodeTypes": dict(sorted(node_types.items())),
        "specialNodes": special_nodes,
        "images": sorted(set(image_names)),
        "outputLinks": output_links,
        "diffuseColor": clean(list(material.diffuse_color)),
        "metallic": clean(getattr(material, "metallic", 0.0)),
        "roughness": clean(getattr(material, "roughness", 0.5)),
    }


def image_record(image):
    path = resolved_path(getattr(image, "filepath", ""))
    exists = bool(path and os.path.exists(path))
    packed = bool(getattr(image, "packed_file", None) or getattr(image, "packed_files", None))
    return {
        "name": image.name,
        "source": image.source,
        "filepath": getattr(image, "filepath", ""),
        "resolvedPath": path,
        "exists": exists,
        "packed": packed,
        "width": int(image.size[0]) if len(image.size) > 0 else 0,
        "height": int(image.size[1]) if len(image.size) > 1 else 0,
        "channels": int(getattr(image, "channels", 0)),
        "fileFormat": getattr(image, "file_format", ""),
        "colorspace": getattr(getattr(image, "colorspace_settings", None), "name", ""),
        "users": image.users,
    }


def object_record(obj, mesh_cache):
    record = {
        "name": obj.name,
        "type": obj.type,
        "collections": sorted(collection.name for collection in obj.users_collection),
        "parent": obj.parent.name if obj.parent else None,
        "children": len(obj.children),
        "visibleViewport": not obj.hide_viewport,
        "visibleRender": not obj.hide_render,
        "location": clean(list(obj.location)),
        "rotationEulerDeg": clean([math.degrees(value) for value in obj.rotation_euler]),
        "scale": clean(list(obj.scale)),
        "dimensions": clean(list(obj.dimensions)),
        "originWorld": clean(list(obj.matrix_world.translation)),
        "worldBounds": world_bounds(obj),
        "modifiers": [
            {
                "name": modifier.name,
                "type": modifier.type,
                "showViewport": modifier.show_viewport,
                "showRender": modifier.show_render,
                "nodeGroup": getattr(getattr(modifier, "node_group", None), "name", None),
            }
            for modifier in obj.modifiers
        ],
    }
    if obj.type == "MESH" and obj.data:
        stats = mesh_cache[obj.data.name]
        record.update(stats)
        record["mesh"] = obj.data.name
        record["meshUsers"] = obj.data.users
        record["materialSlots"] = [
            slot.material.name if slot.material else None for slot in obj.material_slots
        ]
        record["images"] = sorted(
            {
                image
                for slot in obj.material_slots
                if slot.material
                for image in material_image_names(slot.material)
            }
        )
        record["uvMaps"] = [layer.name for layer in obj.data.uv_layers]
        record["colorAttributes"] = [layer.name for layer in obj.data.color_attributes]
        record["hasCustomNormals"] = bool(getattr(obj.data, "has_custom_normals", False))
        record["normalPolygonFlips"] = sum(1 for polygon in obj.data.polygons if polygon.flip)
        record["exportable"] = True
    return record


scene = bpy.context.scene

mesh_cache = {mesh.name: mesh_stats(mesh) for mesh in bpy.data.meshes}
objects = [object_record(obj, mesh_cache) for obj in bpy.data.objects]
mesh_objects = [record for record in objects if record["type"] == "MESH"]

expanded_geometry = {
    key: sum(record.get(key, 0) for record in mesh_objects)
    for key in ("vertices", "edges", "faces", "triangles")
}
unique_geometry = {
    key: sum(stats[key] for stats in mesh_cache.values())
    for key in ("vertices", "edges", "faces", "triangles")
}

images = [image_record(image) for image in bpy.data.images]
materials = [material_record(material) for material in bpy.data.materials]

libraries = []
for library in bpy.data.libraries:
    path = resolved_path(library.filepath)
    libraries.append(
        {
            "name": library.name,
            "filepath": library.filepath,
            "resolvedPath": path,
            "exists": bool(path and os.path.exists(path)),
        }
    )

fonts = []
for font in bpy.data.fonts:
    path = resolved_path(font.filepath)
    fonts.append(
        {
            "name": font.name,
            "filepath": font.filepath,
            "resolvedPath": path,
            "exists": bool(not font.filepath or os.path.exists(path)),
            "packed": bool(getattr(font, "packed_file", None)),
        }
    )

sounds = []
for sound in bpy.data.sounds:
    path = resolved_path(sound.filepath)
    sounds.append(
        {
            "name": sound.name,
            "filepath": sound.filepath,
            "resolvedPath": path,
            "exists": bool(not sound.filepath or os.path.exists(path)),
            "packed": bool(getattr(sound, "packed_file", None)),
        }
    )

movie_clips = []
for clip in bpy.data.movieclips:
    path = resolved_path(clip.filepath)
    movie_clips.append(
        {
            "name": clip.name,
            "filepath": clip.filepath,
            "resolvedPath": path,
            "exists": bool(not clip.filepath or os.path.exists(path)),
        }
    )

world_images = []
for world in bpy.data.worlds:
    if world.use_nodes and world.node_tree:
        for node in world.node_tree.nodes:
            if node.type in {"TEX_ENVIRONMENT", "TEX_IMAGE"} and getattr(node, "image", None):
                world_images.append({"world": world.name, "node": node.name, "image": node.image.name})

collection_records = []
for collection in bpy.data.collections:
    collection_records.append(
        {
            "name": collection.name,
            "objectsDirect": len(collection.objects),
            "childrenDirect": len(collection.children),
            "hideViewport": collection.hide_viewport,
            "hideRender": collection.hide_render,
            "objectNames": sorted(obj.name for obj in collection.objects),
        }
    )

candidate_terms = {
    "CORE_GATE": ["gate", "door", "entrance", "portcullis", "main_gate", "chengmen", "门"],
    "CORE_WALL": ["wall", "rampart", "citywall", "castlewall", "城墙"],
    "CORE_WALL_CORNER": ["corner", "wallcorner", "angle", "转角"],
    "CORE_TOWER": ["tower", "turret", "watchtower", "塔"],
    "CORE_KEEP": ["keep", "castle", "fort", "citadel", "palace", "主堡"],
    "CORE_BRIDGE": ["bridge", "drawbridge", "桥"],
    "CORE_HOUSE": ["house", "home", "building", "residence", "shop", "房"],
    "CORE_CITY_BLOCK": ["block", "district", "street", "city", "town", "街区"],
    "ROAD": ["road", "street", "path", "道路"],
    "WINDMILL": ["windmill", "mill", "风车"],
    "VEGETATION": ["tree", "bush", "grass", "plant", "forest", "树"],
    "CLIFF": ["cliff", "rock", "mountain", "stone", "岩"],
    "TERRAIN": ["terrain", "ground", "land", "地形"],
}


def candidate_score(record, terms):
    haystack = " ".join(
        [record["name"]]
        + record.get("collections", [])
        + [record.get("mesh") or ""]
    ).lower()
    score = 0
    hits = []
    for term in terms:
        if term.lower() in haystack:
            score += 5 if term.lower() in record["name"].lower() else 2
            hits.append(term)
    dims = record.get("dimensions", [0, 0, 0])
    score += min(5, int(max(dims or [0]) > 5))
    return score, hits


candidates = {}
for category, terms in candidate_terms.items():
    ranked = []
    for record in mesh_objects:
        score, hits = candidate_score(record, terms)
        if score > 0:
            ranked.append(
                {
                    "score": score,
                    "hits": hits,
                    "name": record["name"],
                    "mesh": record.get("mesh"),
                    "collections": record.get("collections"),
                    "dimensions": record.get("dimensions"),
                    "triangles": record.get("triangles"),
                    "materials": record.get("materialSlots"),
                }
            )
    candidates[category] = sorted(
        ranked, key=lambda item: (item["score"], item.get("triangles", 0)), reverse=True
    )[:50]

unused_materials = sorted(material.name for material in bpy.data.materials if material.users == 0)
material_signatures = defaultdict(list)
for record in materials:
    signature = json.dumps(
        {
            "nodeTypes": record["nodeTypes"],
            "images": record["images"],
            "diffuseColor": record["diffuseColor"],
            "metallic": record["metallic"],
            "roughness": record["roughness"],
        },
        sort_keys=True,
    )
    material_signatures[signature].append(record["name"])

image_signatures = defaultdict(list)
for record in images:
    signature = (
        record["resolvedPath"].lower(),
        record["width"],
        record["height"],
        record["channels"],
    )
    image_signatures[signature].append(record["name"])

missing_dependencies = []
for record in images:
    if record["source"] == "FILE" and not record["packed"] and record["filepath"] and not record["exists"]:
        missing_dependencies.append({"type": "IMAGE", **record})
for records, kind in ((libraries, "LIBRARY"), (fonts, "FONT"), (sounds, "SOUND"), (movie_clips, "MOVIE_CLIP")):
    for record in records:
        if record.get("filepath") and not record.get("packed", False) and not record["exists"]:
            missing_dependencies.append({"type": kind, **record})

report = {
    "auditVersion": 1,
    "blender": {
        "version": bpy.app.version_string,
        "versionTuple": list(bpy.app.version),
        "buildBranch": bpy.app.build_branch.decode("utf-8", "replace") if isinstance(bpy.app.build_branch, bytes) else str(bpy.app.build_branch),
        "buildHash": bpy.app.build_hash.decode("utf-8", "replace") if isinstance(bpy.app.build_hash, bytes) else str(bpy.app.build_hash),
        "background": bpy.app.background,
        "autoexecFail": bool(getattr(bpy.app, "autoexec_fail", False)),
        "autoexecFailMessage": getattr(bpy.app, "autoexec_fail_message", ""),
    },
    "blend": {
        "filepath": bpy.data.filepath,
        "scene": scene.name,
        "renderEngine": scene.render.engine,
        "frame": scene.frame_current,
        "unitSystem": scene.unit_settings.system,
        "unitScale": scene.unit_settings.scale_length,
        "world": scene.world.name if scene.world else None,
        "camera": scene.camera.name if scene.camera else None,
    },
    "counts": {
        "scenes": len(bpy.data.scenes),
        "collections": len(bpy.data.collections),
        "objects": len(bpy.data.objects),
        "meshObjects": sum(1 for obj in bpy.data.objects if obj.type == "MESH"),
        "meshes": len(bpy.data.meshes),
        "curves": len(bpy.data.curves),
        "empties": sum(1 for obj in bpy.data.objects if obj.type == "EMPTY"),
        "lights": len(bpy.data.lights),
        "cameras": len(bpy.data.cameras),
        "armatures": len(bpy.data.armatures),
        "materials": len(bpy.data.materials),
        "images": len(bpy.data.images),
        "textures": len(bpy.data.textures),
        "modifiers": sum(len(obj.modifiers) for obj in bpy.data.objects),
        "geometryNodesModifiers": sum(1 for obj in bpy.data.objects for modifier in obj.modifiers if modifier.type == "NODES"),
        "nodeGroups": len(bpy.data.node_groups),
        "linkedLibraries": len(bpy.data.libraries),
        "fonts": len(bpy.data.fonts),
        "sounds": len(bpy.data.sounds),
        "movieClips": len(bpy.data.movieclips),
    },
    "geometry": {
        "uniqueMeshData": unique_geometry,
        "expandedMeshObjects": expanded_geometry,
        "maxMeshTriangles": max((stats["triangles"] for stats in mesh_cache.values()), default=0),
        "maxObjectTriangles": max((record.get("triangles", 0) for record in mesh_objects), default=0),
    },
    "top20ObjectsByTriangles": sorted(mesh_objects, key=lambda record: record.get("triangles", 0), reverse=True)[:20],
    "top20MeshesByTriangles": sorted(
        [{"name": name, **stats, "users": bpy.data.meshes[name].users} for name, stats in mesh_cache.items()],
        key=lambda record: record["triangles"],
        reverse=True,
    )[:20],
    "top20ImagesByPixels": sorted(images, key=lambda record: record["width"] * record["height"], reverse=True)[:20],
    "images4KOrLarger": sum(1 for record in images if max(record["width"], record["height"]) >= 4096),
    "images8KOrLarger": sum(1 for record in images if max(record["width"], record["height"]) >= 8192),
    "unusedMaterials": unused_materials,
    "duplicateMaterialGroups": [names for names in material_signatures.values() if len(names) > 1],
    "duplicateImageGroups": [names for names in image_signatures.values() if len(names) > 1],
    "missingDependencies": missing_dependencies,
    "dependencyStatus": "DEPENDENCY_COMPLETE" if not missing_dependencies else "DEPENDENCY_PARTIAL",
    "libraries": libraries,
    "fonts": fonts,
    "sounds": sounds,
    "movieClips": movie_clips,
    "worldImages": world_images,
    "collections": collection_records,
    "materials": materials,
    "images": images,
    "objects": objects,
    "candidatesByName": candidates,
}

with (OUTPUT_DIR / "BLENDER_SCENE_AUDIT.json").open("w", encoding="utf-8") as handle:
    json.dump(clean(report), handle, ensure_ascii=False, indent=2)

print("CASTLE_AUDIT_JSON=" + str(OUTPUT_DIR / "BLENDER_SCENE_AUDIT.json"))
print("CASTLE_AUDIT_COUNTS=" + json.dumps(report["counts"], ensure_ascii=False, sort_keys=True))
print("CASTLE_AUDIT_GEOMETRY=" + json.dumps(report["geometry"], ensure_ascii=False, sort_keys=True))
print("CASTLE_AUDIT_DEPENDENCY_STATUS=" + report["dependencyStatus"])
