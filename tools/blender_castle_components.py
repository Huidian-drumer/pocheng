import bpy
import json
import math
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
OBJECT_NAMES = cli_value("--objects", "Mondstadt_CityWall.003,Mondstadt_CityWall.001").split(",")
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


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
        root_left = self.find(left)
        root_right = self.find(right)
        if root_left == root_right:
            return
        if self.rank[root_left] < self.rank[root_right]:
            root_left, root_right = root_right, root_left
        self.parent[root_right] = root_left
        if self.rank[root_left] == self.rank[root_right]:
            self.rank[root_left] += 1


def rounded(values):
    return [round(float(value), 6) for value in values]


def analyze(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    union_find = UnionFind(len(mesh.vertices))
    for edge in mesh.edges:
        union_find.union(edge.vertices[0], edge.vertices[1])

    vertices_by_root = defaultdict(list)
    for vertex in mesh.vertices:
        vertices_by_root[union_find.find(vertex.index)].append(vertex.index)

    faces_by_root = defaultdict(list)
    for polygon in mesh.polygons:
        root = union_find.find(polygon.vertices[0]) if polygon.vertices else polygon.index
        faces_by_root[root].append(polygon.index)

    triangles_by_face = Counter(triangle.polygon_index for triangle in mesh.loop_triangles)
    edge_counts = Counter(union_find.find(edge.vertices[0]) for edge in mesh.edges)

    components = []
    for root, vertex_indices in vertices_by_root.items():
        face_indices = faces_by_root.get(root, [])
        local_points = [mesh.vertices[index].co for index in vertex_indices]
        world_points = [obj.matrix_world @ point for point in local_points]
        local_min = [min(point[i] for point in local_points) for i in range(3)]
        local_max = [max(point[i] for point in local_points) for i in range(3)]
        world_min = [min(point[i] for point in world_points) for i in range(3)]
        world_max = [max(point[i] for point in world_points) for i in range(3)]
        material_counts = Counter(mesh.polygons[index].material_index for index in face_indices)
        material_names = []
        for material_index, face_count in material_counts.most_common():
            name = None
            if material_index < len(obj.material_slots):
                material = obj.material_slots[material_index].material
                name = material.name if material else None
            material_names.append(
                {
                    "slot": material_index,
                    "name": name,
                    "faces": face_count,
                }
            )
        components.append(
            {
                "rootVertex": root,
                "vertices": len(vertex_indices),
                "edges": edge_counts[root],
                "faces": len(face_indices),
                "triangles": sum(triangles_by_face[index] for index in face_indices),
                "localMin": rounded(local_min),
                "localMax": rounded(local_max),
                "localDimensions": rounded([local_max[i] - local_min[i] for i in range(3)]),
                "worldMin": rounded(world_min),
                "worldMax": rounded(world_max),
                "worldDimensions": rounded([world_max[i] - world_min[i] for i in range(3)]),
                "worldCenter": rounded([(world_min[i] + world_max[i]) * 0.5 for i in range(3)]),
                "materials": material_names,
            }
        )

    components.sort(key=lambda component: component["triangles"], reverse=True)
    for index, component in enumerate(components):
        component["rankByTriangles"] = index + 1

    return {
        "object": obj.name,
        "mesh": mesh.name,
        "componentCount": len(components),
        "components": components,
    }


results = []
for object_name in OBJECT_NAMES:
    obj = bpy.data.objects.get(object_name)
    if obj and obj.type == "MESH":
        results.append(analyze(obj))

output_path = OUTPUT_DIR / "CITY_WALL_COMPONENTS.json"
with output_path.open("w", encoding="utf-8") as handle:
    json.dump({"objects": results}, handle, ensure_ascii=False, indent=2)

for result in results:
    print(
        "COMPONENT_AUDIT",
        result["object"],
        "components=",
        result["componentCount"],
        "top=",
        json.dumps(result["components"][:10], ensure_ascii=False),
    )
print("COMPONENT_AUDIT_JSON=" + str(output_path))
