import bpy
import bmesh
import json
import math
import re
import sys
from pathlib import Path

from mathutils import Matrix, Vector


def cli_value(flag, default=None):
    if "--" not in sys.argv:
        return default
    args = sys.argv[sys.argv.index("--") + 1 :]
    if flag not in args:
        return default
    index = args.index(flag)
    return args[index + 1] if index + 1 < len(args) else default


OUTPUT_DIR = Path(
    cli_value("--output", "source_assets/processed/castle_blender_audit")
).resolve()
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
EXPORT_DIR = OUTPUT_DIR / "exports"
TEXTURE_DIR = OUTPUT_DIR / "textures"
EXPORT_DIR.mkdir(parents=True, exist_ok=True)
TEXTURE_DIR.mkdir(parents=True, exist_ok=True)


CANDIDATES = {
    "CORE_GATE": {
        "source": "Mondstadt_CityWall.003",
        "worldBBox": [[-162.0, -111.0, -6.0], [-117.0, -87.0, 27.0]],
        "maxComponentDimensions": [60.0, 40.0, 40.0],
        "description": "Front gatehouse, arch and adjacent wall mass",
    },
    "CORE_WALL": {
        "source": "Mondstadt_CityWall.003",
        "worldBBox": [[-83.0, -111.0, -6.0], [-59.0, -94.0, 27.0]],
        "maxComponentDimensions": [30.0, 20.0, 30.0],
        "description": "Straight south-wall span between round towers",
    },
    "CORE_TOWER": {
        "source": "Mondstadt_CityWall.003",
        "worldBBox": [[-100.0, -112.0, -6.0], [-84.0, -94.0, 27.0]],
        "maxComponentDimensions": [16.0, 16.0, 35.0],
        "description": "Independent spatial extraction of south round tower",
    },
    "CORE_BRIDGE": {
        "source": "Mondstadt_PlacesFloors",
        "worldBBox": [[-148.0, -102.5, -1.0], [-136.0, -84.0, 8.0]],
        "maxComponentDimensions": [15.0, 20.0, 8.0],
        "description": "Gate approach / bridge-like paved connector inside source extent",
    },
}


def inside(point, bbox):
    return all(bbox[0][axis] <= point[axis] <= bbox[1][axis] for axis in range(3))


class UnionFind:
    def __init__(self, size):
        self.parent = list(range(size))
        self.rank = [0] * size

    def find(self, value):
        parent = self.parent[value]
        if parent != value:
            self.parent[value] = self.find(parent)
        return self.parent[value]

    def union(self, left, right):
        left_root = self.find(left)
        right_root = self.find(right)
        if left_root == right_root:
            return
        if self.rank[left_root] < self.rank[right_root]:
            left_root, right_root = right_root, left_root
        self.parent[right_root] = left_root
        if self.rank[left_root] == self.rank[right_root]:
            self.rank[left_root] += 1


def clean_name(name):
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("_") or "image"


def active_object(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.hide_set(False)
    obj.hide_viewport = False
    obj.hide_render = False
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def object_stats(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    minimum = [min(vertex.co[axis] for vertex in mesh.vertices) for axis in range(3)]
    maximum = [max(vertex.co[axis] for vertex in mesh.vertices) for axis in range(3)]
    return {
        "vertices": len(mesh.vertices),
        "edges": len(mesh.edges),
        "faces": len(mesh.polygons),
        "triangles": len(mesh.loop_triangles),
        "localMin": [round(value, 6) for value in minimum],
        "localMax": [round(value, 6) for value in maximum],
        "dimensions": [round(maximum[i] - minimum[i], 6) for i in range(3)],
        "materialSlots": [slot.material.name if slot.material else None for slot in obj.material_slots],
        "uvMaps": [layer.name for layer in mesh.uv_layers],
        "scale": [round(value, 6) for value in obj.scale],
        "rotationEulerDeg": [round(math.degrees(value), 6) for value in obj.rotation_euler],
        "location": [round(value, 6) for value in obj.location],
    }


def trim_unused_materials(obj):
    mesh = obj.data
    used = sorted(set(polygon.material_index for polygon in mesh.polygons))
    old_materials = [slot.material for slot in obj.material_slots]
    mapping = {old_index: new_index for new_index, old_index in enumerate(used)}
    remapped_indices = [mapping[polygon.material_index] for polygon in mesh.polygons]
    # mesh.materials.clear() resets every polygon to slot zero. Restore the
    # remapped indices only after rebuilding the compact slot list.
    mesh.materials.clear()
    for old_index in used:
        material = old_materials[old_index] if old_index < len(old_materials) else None
        if material:
            mesh.materials.append(material)
    for polygon, material_index in zip(mesh.polygons, remapped_indices):
        polygon.material_index = material_index


def extract_candidate(name, config):
    source = bpy.data.objects.get(config["source"])
    if not source or source.type != "MESH":
        raise RuntimeError(f"Source mesh not found: {config['source']}")

    candidate = source.copy()
    candidate.data = source.data.copy()
    candidate.name = name
    candidate.data.name = name + "_MESH"
    candidate.animation_data_clear()
    candidate.modifiers.clear()
    candidate.constraints.clear()
    bpy.context.scene.collection.objects.link(candidate)

    source_matrix = source.matrix_world.copy()

    # Imported city meshes contain thousands of disconnected loose islands.
    # Keep complete connected islands whose world-space centres fall inside the
    # audit box. This avoids the razor-like cut faces produced by polygon crops.
    mesh = candidate.data
    union_find = UnionFind(len(mesh.vertices))
    for edge in mesh.edges:
        union_find.union(edge.vertices[0], edge.vertices[1])
    vertices_by_root = {}
    for vertex in mesh.vertices:
        root = union_find.find(vertex.index)
        vertices_by_root.setdefault(root, []).append(vertex.index)
    keep_roots = set()
    component_limit = config.get("maxComponentDimensions")
    for root, vertex_indices in vertices_by_root.items():
        points = [source_matrix @ mesh.vertices[index].co for index in vertex_indices]
        minimum = [min(point[axis] for point in points) for axis in range(3)]
        maximum = [max(point[axis] for point in points) for axis in range(3)]
        centre = [(minimum[axis] + maximum[axis]) * 0.5 for axis in range(3)]
        dimensions = [maximum[axis] - minimum[axis] for axis in range(3)]
        within_limit = not component_limit or all(
            dimensions[axis] <= component_limit[axis] for axis in range(3)
        )
        if inside(centre, config["worldBBox"]) and within_limit:
            keep_roots.add(root)

    bm = bmesh.new()
    # Blender 4.5 does not reliably round-trip polygon material indices through
    # bmesh.from_mesh for this Blender 2.93 imported scene. Preserve and restore
    # them explicitly before deleting loose islands so FBX/GLB keep submeshes.
    source_material_indices = [polygon.material_index for polygon in candidate.data.polygons]
    bm.from_mesh(candidate.data)
    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        if face.index < len(source_material_indices):
            face.material_index = source_material_indices[face.index]
    delete_faces = []
    for face in bm.faces:
        root = union_find.find(face.verts[0].index)
        if root not in keep_roots:
            delete_faces.append(face)
    bmesh.ops.delete(bm, geom=delete_faces, context="FACES")
    loose_edges = [edge for edge in bm.edges if not edge.link_faces]
    if loose_edges:
        bmesh.ops.delete(bm, geom=loose_edges, context="EDGES")
    loose_vertices = [vertex for vertex in bm.verts if not vertex.link_faces]
    if loose_vertices:
        bmesh.ops.delete(bm, geom=loose_vertices, context="VERTS")
    if not bm.faces:
        bm.free()
        bpy.data.objects.remove(candidate, do_unlink=True)
        raise RuntimeError(f"No faces extracted for {name}")
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(candidate.data)
    bm.free()
    candidate.data.update()

    # Bake the source transform into mesh coordinates, then rebase the object to
    # a bottom-centre origin at (0, 0, 0). This keeps the export deterministic.
    for vertex in candidate.data.vertices:
        vertex.co = source_matrix @ vertex.co
    candidate.matrix_world = Matrix.Identity(4)
    minimum = [min(vertex.co[axis] for vertex in candidate.data.vertices) for axis in range(3)]
    maximum = [max(vertex.co[axis] for vertex in candidate.data.vertices) for axis in range(3)]
    source_origin = Vector(
        (
            (minimum[0] + maximum[0]) * 0.5,
            (minimum[1] + maximum[1]) * 0.5,
            minimum[2],
        )
    )
    for vertex in candidate.data.vertices:
        vertex.co -= source_origin
    candidate.location = (0.0, 0.0, 0.0)
    candidate.rotation_euler = (0.0, 0.0, 0.0)
    candidate.scale = (1.0, 1.0, 1.0)
    candidate["SourceObject"] = source.name
    candidate["SourceWorldBBox"] = json.dumps(config["worldBBox"])
    candidate["SourceOriginWorld"] = [float(value) for value in source_origin]
    candidate["AuditDescription"] = config["description"]
    trim_unused_materials(candidate)
    return candidate, [round(float(value), 6) for value in source_origin]


def image_names_for_object(obj):
    names = set()
    for slot in obj.material_slots:
        material = slot.material
        if not material or not material.use_nodes or not material.node_tree:
            continue
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and getattr(node, "image", None):
                names.add(node.image.name)
    return sorted(names)


def save_images(names):
    records = []
    for image_name in names:
        image = bpy.data.images.get(image_name)
        if not image or image.source != "FILE" or image.size[0] <= 0 or image.size[1] <= 0:
            continue
        output_name = clean_name(Path(image_name).stem) + ".png"
        output_path = TEXTURE_DIR / output_name
        previous_path = image.filepath_raw
        previous_format = image.file_format
        try:
            image.filepath_raw = str(output_path)
            image.file_format = "PNG"
            image.save()
            records.append(
                {
                    "image": image_name,
                    "output": str(output_path),
                    "width": int(image.size[0]),
                    "height": int(image.size[1]),
                    "sourcePacked": bool(image.packed_file or image.packed_files),
                }
            )
        except Exception as error:
            records.append({"image": image_name, "error": str(error)})
        finally:
            image.filepath_raw = previous_path
            try:
                image.file_format = previous_format
            except Exception:
                pass
    return records


def export_candidate(obj):
    active_object(obj)
    fbx_path = EXPORT_DIR / f"{obj.name}.fbx"
    bpy.ops.export_scene.fbx(
        filepath=str(fbx_path),
        use_selection=True,
        object_types={"MESH"},
        apply_unit_scale=True,
        apply_scale_options="FBX_SCALE_UNITS",
        use_space_transform=True,
        bake_space_transform=False,
        axis_forward="-Z",
        axis_up="Y",
        use_mesh_modifiers=True,
        mesh_smooth_type="FACE",
        use_triangles=True,
        add_leaf_bones=False,
        path_mode="COPY",
        embed_textures=True,
        bake_anim=False,
    )
    glb_path = EXPORT_DIR / f"{obj.name}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    return str(fbx_path), str(glb_path)


extracted = []
all_image_names = set()
for candidate_name, candidate_config in CANDIDATES.items():
    candidate, source_origin = extract_candidate(candidate_name, candidate_config)
    image_names = image_names_for_object(candidate)
    all_image_names.update(image_names)
    fbx_path, glb_path = export_candidate(candidate)
    extracted.append(
        {
            "name": candidate_name,
            "source": candidate_config["source"],
            "sourceWorldBBox": candidate_config["worldBBox"],
            "sourceOriginWorld": source_origin,
            "description": candidate_config["description"],
            "stats": object_stats(candidate),
            "images": image_names,
            "fbx": fbx_path,
            "glb": glb_path,
        }
    )

saved_images = save_images(sorted(all_image_names))

# Save an isolated processed blend. Original source objects are removed only
# from this in-memory copy, never from the protected source or raw copy.
candidate_names = set(CANDIDATES)
for obj in list(bpy.data.objects):
    if obj.name not in candidate_names:
        bpy.data.objects.remove(obj, do_unlink=True)
bpy.data.use_autopack = False
for image in list(bpy.data.images):
    if image.name not in all_image_names:
        bpy.data.images.remove(image)
try:
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
except Exception:
    pass
processed_blend = OUTPUT_DIR / "castle_core_candidates.blend"
bpy.ops.wm.save_as_mainfile(filepath=str(processed_blend), copy=True)

report = {
    "processedBlend": str(processed_blend),
    "exports": extracted,
    "savedImages": saved_images,
}
json_path = OUTPUT_DIR / "CASTLE_CORE_EXPORT_AUDIT.json"
with json_path.open("w", encoding="utf-8") as handle:
    json.dump(report, handle, ensure_ascii=False, indent=2)

print("CASTLE_EXPORT_AUDIT=" + str(json_path))
for record in extracted:
    print("CASTLE_EXPORT=" + json.dumps(record, ensure_ascii=False))
