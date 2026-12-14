"""Read-only geometric passage audit for extracted castle candidates.

Run with Blender 4.5.x against ``castle_core_candidates.blend``.  The script
does not save the .blend or alter any source/export.  It writes diagnostics and
conservative measurements to a JSON file supplied after ``--``.
"""

import bpy
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

from mathutils import Vector
from mathutils.bvhtree import BVHTree


def cli_value(flag, default=None):
    if "--" not in sys.argv:
        return default
    args = sys.argv[sys.argv.index("--") + 1 :]
    if flag not in args:
        return default
    index = args.index(flag)
    return args[index + 1] if index + 1 < len(args) else default


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


OUTPUT = Path(
    cli_value(
        "--output",
        "_audit-work/blender-core-castle/CASTLE_PASSAGE_MEASUREMENTS.json",
    )
).resolve()
OUTPUT.parent.mkdir(parents=True, exist_ok=True)


def rounded(values, digits=4):
    if isinstance(values, (float, int)):
        return round(float(values), digits)
    return [round(float(value), digits) for value in values]


_BOUNDS_CACHE = {}


def local_bounds(obj):
    cached = _BOUNDS_CACHE.get(obj.name_full)
    if cached is not None:
        return cached
    minimum = [min(vertex.co[axis] for vertex in obj.data.vertices) for axis in range(3)]
    maximum = [max(vertex.co[axis] for vertex in obj.data.vertices) for axis in range(3)]
    _BOUNDS_CACHE[obj.name_full] = (minimum, maximum)
    return minimum, maximum


def contiguous_runs(samples, predicate):
    runs = []
    start = None
    for index, item in enumerate(samples):
        if predicate(item):
            if start is None:
                start = index
        elif start is not None:
            runs.append((start, index - 1))
            start = None
    if start is not None:
        runs.append((start, len(samples) - 1))
    return runs


def make_bvh(obj):
    vertices = [vertex.co.copy() for vertex in obj.data.vertices]
    polygons = [list(poly.vertices) for poly in obj.data.polygons]
    return BVHTree.FromPolygons(vertices, polygons, all_triangles=False)


def projected_occupancy_profile(obj, bvh, z, step=0.02):
    minimum, maximum = local_bounds(obj)
    x_min, y_min = minimum[0], minimum[1]
    x_max, y_max = maximum[0], maximum[1]
    margin = 0.25
    count = int(math.ceil((x_max - x_min) / step)) + 1
    profile = []
    for index in range(count):
        x = min(x_min + index * step, x_max)
        hit = bvh.ray_cast(
            Vector((x, y_min - margin, z)),
            Vector((0.0, 1.0, 0.0)),
            (y_max - y_min) + margin * 2.0,
        )[0]
        profile.append({"x": x, "occupied": hit is not None})
    return profile


def bounded_clear_runs(profile):
    runs = []
    for start, end in contiguous_runs(profile, lambda item: not item["occupied"]):
        if start == 0 or end == len(profile) - 1:
            continue
        left = profile[start]["x"]
        right = profile[end]["x"]
        # Add half a sample on each side; later binary refinement supplies the
        # reported boundary.  This width is diagnostics only.
        runs.append(
            {
                "startIndex": start,
                "endIndex": end,
                "left": left,
                "right": right,
                "widthApprox": right - left,
                "mid": (left + right) * 0.5,
            }
        )
    return runs


def is_projected_occupied(obj, bvh, x, z):
    minimum, maximum = local_bounds(obj)
    margin = 0.25
    hit = bvh.ray_cast(
        Vector((x, minimum[1] - margin, z)),
        Vector((0.0, 1.0, 0.0)),
        (maximum[1] - minimum[1]) + margin * 2.0,
    )[0]
    return hit is not None


def refine_transition(obj, bvh, clear_x, blocked_x, z, iterations=24):
    """Refine one clear/blocked transition, returning their shared boundary."""
    clear = float(clear_x)
    blocked = float(blocked_x)
    for _ in range(iterations):
        middle = (clear + blocked) * 0.5
        if is_projected_occupied(obj, bvh, middle, z):
            blocked = middle
        else:
            clear = middle
    return (clear + blocked) * 0.5


def find_gate_run(obj, bvh, z):
    profile = projected_occupancy_profile(obj, bvh, z)
    runs = bounded_clear_runs(profile)
    minimum, maximum = local_bounds(obj)
    span = maximum[0] - minimum[0]
    plausible = [
        run
        for run in runs
        if run["widthApprox"] >= 1.0 and abs(run["mid"]) <= span * 0.20
    ]
    if not plausible:
        return None, runs
    run = min(plausible, key=lambda item: (abs(item["mid"]), -item["widthApprox"]))
    profile_step = profile[1]["x"] - profile[0]["x"]
    left_clear = profile[run["startIndex"]]["x"]
    right_clear = profile[run["endIndex"]]["x"]
    left_blocked = left_clear - profile_step
    right_blocked = right_clear + profile_step
    left = refine_transition(obj, bvh, left_clear, left_blocked, z)
    right = refine_transition(obj, bvh, right_clear, right_blocked, z)
    return {
        "z": z,
        "left": left,
        "right": right,
        "width": right - left,
        "centreX": (left + right) * 0.5,
    }, runs


def refine_vertical_transition(obj, bvh, x, clear_z, blocked_z, iterations=24):
    clear = float(clear_z)
    blocked = float(blocked_z)
    for _ in range(iterations):
        middle = (clear + blocked) * 0.5
        if is_projected_occupied(obj, bvh, x, middle):
            blocked = middle
        else:
            clear = middle
    return (clear + blocked) * 0.5


def gate_measurement(obj):
    bvh = make_bvh(obj)
    profiles = []
    for z in (0.10, 0.25, 0.50, 0.75, 1.00, 1.50, 2.00, 2.50, 3.00, 3.50, 4.00, 4.50, 5.00, 5.50, 6.00, 6.50, 7.00, 7.50, 8.00):
        run, all_runs = find_gate_run(obj, bvh, z)
        profiles.append(
            {
                "z": z,
                "selected": None if run is None else {k: rounded(v, 5) for k, v in run.items()},
                "boundedClearRuns": [
                    {k: rounded(v, 5) if isinstance(v, float) else v for k, v in item.items()}
                    for item in all_runs
                ],
            }
        )

    # The clear width is measured in the vertical-jamb range 0.75-2.00 m.
    # The source has a raised/sloped foundation below about 0.5 m, so that
    # region is threshold geometry rather than the usable jamb aperture.
    # Requiring agreement across four heights guards against decorative holes.
    jamb_runs = [
        find_gate_run(obj, bvh, z)[0] for z in (0.75, 1.00, 1.50, 2.00)
    ]
    jamb_runs = [run for run in jamb_runs if run]
    gate_result = {
        "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
        "method": "Conservative front-to-back BVH projection through the full gate depth; clear run must be bounded by masonry on both sides.",
        "profiles": profiles,
    }
    if len(jamb_runs) == 4:
        widths = [run["width"] for run in jamb_runs]
        centres = [run["centreX"] for run in jamb_runs]
        centre = sum(centres) / len(centres)
        if max(widths) - min(widths) <= 0.15 and max(centres) - min(centres) <= 0.15:
            # Net width is the most conservative (smallest) exact projected
            # opening through the four character-height slices.
            width = min(widths)
            # Find the longest centreline clear run.  Its lower transition is
            # the mesh threshold and its upper transition is the arch soffit.
            step = 0.01
            _, maximum = local_bounds(obj)
            vertical_samples = []
            z = 0.0
            while z <= maximum[2]:
                vertical_samples.append(
                    {"z": z, "clear": not is_projected_occupied(obj, bvh, centre, z)}
                )
                z += step
            clear_runs = contiguous_runs(vertical_samples, lambda item: item["clear"])
            bounded_runs = [
                run
                for run in clear_runs
                if run[1] < len(vertical_samples) - 1
            ]
            if bounded_runs:
                bottom_index, top_index = max(
                    bounded_runs,
                    key=lambda run: vertical_samples[run[1]]["z"]
                    - vertical_samples[run[0]]["z"],
                )
                threshold = (
                    0.0
                    if bottom_index == 0
                    else refine_vertical_transition(
                        obj,
                        bvh,
                        centre,
                        vertical_samples[bottom_index]["z"],
                        vertical_samples[bottom_index - 1]["z"],
                    )
                )
                soffit = refine_vertical_transition(
                    obj,
                    bvh,
                    centre,
                    vertical_samples[top_index]["z"],
                    vertical_samples[top_index + 1]["z"],
                )
                height = soffit - threshold
                gate_result.update(
                    {
                        "status": "MEASURED",
                        "netWidth": rounded(width, 4),
                        "thresholdZ": rounded(threshold, 4),
                        "soffitZAtCentreline": rounded(soffit, 4),
                        "netHeightAtCentreline": rounded(height, 4),
                        "openingCentreX": rounded(centre, 4),
                        "jambSliceWidths": rounded(widths, 4),
                        "units": "Blender metres / extracted model local units",
                        "precisionNote": "BVH transition refined to sub-millimetre numerically; practical accuracy is limited by source mesh topology and extraction boundaries, so report to 0.01 m for production use.",
                    }
                )
            else:
                gate_result["reason"] = "No bounded threshold-to-soffit clear run was found on the centreline."
        else:
            gate_result["reason"] = "Candidate clear run is not stable across jamb-height slices."
            gate_result["jambSliceWidths"] = rounded(widths, 4)
            gate_result["jambSliceCentres"] = rounded(centres, 4)
    else:
        gate_result["reason"] = "A bounded central opening was not detected at every jamb-height slice."
    return gate_result


def horizontal_face_planes(obj):
    """Aggregate near-horizontal upward polygon area/bounds by height."""
    mesh = obj.data
    planes = defaultdict(
        lambda: {
            "area": 0.0,
            "faces": 0,
            "xMin": math.inf,
            "xMax": -math.inf,
            "yMin": math.inf,
            "yMax": -math.inf,
            "zMin": math.inf,
            "zMax": -math.inf,
        }
    )
    for polygon in mesh.polygons:
        if polygon.normal.z < 0.985:
            continue
        coords = [mesh.vertices[index].co for index in polygon.vertices]
        centre_z = sum(value.z for value in coords) / len(coords)
        key = round(centre_z, 2)
        record = planes[key]
        record["area"] += polygon.area
        record["faces"] += 1
        record["xMin"] = min(record["xMin"], *(value.x for value in coords))
        record["xMax"] = max(record["xMax"], *(value.x for value in coords))
        record["yMin"] = min(record["yMin"], *(value.y for value in coords))
        record["yMax"] = max(record["yMax"], *(value.y for value in coords))
        record["zMin"] = min(record["zMin"], *(value.z for value in coords))
        record["zMax"] = max(record["zMax"], *(value.z for value in coords))
    output = []
    for key, record in planes.items():
        output.append(
            {
                "heightBucket": key,
                "area": rounded(record["area"], 4),
                "faces": record["faces"],
                "xExtent": rounded([record["xMin"], record["xMax"]], 4),
                "yExtent": rounded([record["yMin"], record["yMax"]], 4),
                "actualZExtent": rounded([record["zMin"], record["zMax"]], 5),
            }
        )
    output.sort(key=lambda item: item["area"], reverse=True)
    return output


def vertical_top_profile(obj, x, step=0.01):
    bvh = make_bvh(obj)
    minimum, maximum = local_bounds(obj)
    margin = 0.5
    count = int(math.ceil((maximum[1] - minimum[1]) / step)) + 1
    samples = []
    for index in range(count):
        y = min(minimum[1] + index * step, maximum[1])
        location = bvh.ray_cast(
            Vector((x, y, maximum[2] + margin)),
            Vector((0.0, 0.0, -1.0)),
            (maximum[2] - minimum[2]) + margin * 2.0,
        )[0]
        samples.append({"y": y, "topZ": None if location is None else location.z})
    return samples


def horizontal_top_profile(obj, y, step=0.01):
    bvh = make_bvh(obj)
    minimum, maximum = local_bounds(obj)
    margin = 0.5
    count = int(math.ceil((maximum[0] - minimum[0]) / step)) + 1
    samples = []
    for index in range(count):
        x = min(minimum[0] + index * step, maximum[0])
        location = bvh.ray_cast(
            Vector((x, y, maximum[2] + margin)),
            Vector((0.0, 0.0, -1.0)),
            (maximum[2] - minimum[2]) + margin * 2.0,
        )[0]
        samples.append({"x": x, "topZ": None if location is None else location.z})
    return samples


def plateau_runs(samples, level, tolerance=0.035):
    runs = []
    matches = lambda item: item["topZ"] is not None and abs(item["topZ"] - level) <= tolerance
    for start, end in contiguous_runs(samples, matches):
        runs.append(
            {
                "leftY": samples[start]["y"],
                "rightY": samples[end]["y"],
                "widthApprox": samples[end]["y"] - samples[start]["y"],
                "samples": end - start + 1,
            }
        )
    return runs


def plateau_runs_axis(samples, coordinate, level, tolerance=0.035):
    runs = []
    matches = lambda item: item["topZ"] is not None and abs(item["topZ"] - level) <= tolerance
    for start, end in contiguous_runs(samples, matches):
        runs.append(
            {
                "start": samples[start][coordinate],
                "end": samples[end][coordinate],
                "widthApprox": samples[end][coordinate] - samples[start][coordinate],
                "samples": end - start + 1,
            }
        )
    return runs


def choose_walk_plane(obj):
    _, maximum = local_bounds(obj)
    planes = horizontal_face_planes(obj)
    candidates = [
        plane
        for plane in planes
        if plane["heightBucket"] >= maximum[2] * 0.65
        and plane["heightBucket"] <= maximum[2] - 0.50
        and plane["area"] >= 1.0
    ]
    return max(candidates, key=lambda item: item["area"]) if candidates else None


def dominant_run(runs):
    return max(runs, key=lambda item: item["widthApprox"]) if runs else None


def wall_top_measurement(obj):
    plane = choose_walk_plane(obj)
    if plane is None:
        return {
            "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
            "reason": "No coherent high horizontal walk plane distinct from the parapet was detected.",
        }
    x_min, x_max = plane["xExtent"]
    x_values = [x_min + (x_max - x_min) * fraction for fraction in (0.2, 0.35, 0.5, 0.65, 0.8)]
    slices = []
    for x in x_values:
        run = dominant_run(plateau_runs_axis(vertical_top_profile(obj, x, 0.005), "y", plane["heightBucket"]))
        if run:
            slices.append({"x": x, **run})
    widths = [item["widthApprox"] for item in slices]
    if len(widths) == len(x_values) and max(widths) - min(widths) <= 0.03:
        return {
            "status": "MEASURED",
            "walkPlaneZ": rounded(plane["heightBucket"], 2),
            "netWalkableWidth": rounded(min(widths), 3),
            "sliceWidths": rounded(widths, 3),
            "sampleXs": rounded(x_values, 3),
            "units": "Blender metres / extracted model local units",
            "method": "Conservative visible top-surface span between parapet occlusions at five longitudinal slices; minimum slice reported.",
            "qualification": "Geometric width only; collision and navigation surfaces still require authoring/validation.",
        }
    return {
        "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
        "reason": "A coherent plane exists, but its clear width is not stable across five longitudinal slices.",
        "walkPlaneZ": rounded(plane["heightBucket"], 2),
        "sliceWidths": rounded(widths, 3),
    }


def tower_top_measurement(obj):
    plane = choose_walk_plane(obj)
    if plane is None:
        return {
            "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
            "reason": "No coherent top platform plane distinct from the parapet was detected.",
        }
    centre_x = sum(plane["xExtent"]) * 0.5
    centre_y = sum(plane["yExtent"]) * 0.5
    y_run = dominant_run(
        plateau_runs_axis(vertical_top_profile(obj, centre_x, 0.005), "y", plane["heightBucket"])
    )
    x_run = dominant_run(
        plateau_runs_axis(horizontal_top_profile(obj, centre_y, 0.005), "x", plane["heightBucket"])
    )
    if not x_run or not y_run:
        return {
            "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
            "reason": "Top plane exists, but a continuous clear centreline span could not be found on both axes.",
            "platformPlaneZ": rounded(plane["heightBucket"], 2),
        }
    clear_x = x_run["widthApprox"]
    clear_y = y_run["widthApprox"]
    return {
        "status": "MEASURED",
        "platformPlaneZ": rounded(plane["heightBucket"], 2),
        "platformPlaneSurfaceBoundsX": rounded(plane["xExtent"], 3),
        "platformPlaneSurfaceBoundsY": rounded(plane["yExtent"], 3),
        "centrelineClearSpanX": rounded(clear_x, 3),
        "centrelineClearSpanY": rounded(clear_y, 3),
        "netTopPlatformWidth": rounded(min(clear_x, clear_y), 3),
        "units": "Blender metres / extracted model local units",
        "method": "Conservative visible top-surface spans along the geometric centre of the dominant tower platform plane; smaller axis reported.",
        "qualification": "Geometric width only; the extracted candidate also contains adjacent wall fragments, and collision/navigation still need cleanup.",
    }


def top_platform_diagnostics(obj, x_slices):
    minimum, maximum = local_bounds(obj)
    planes = horizontal_face_planes(obj)
    high_planes = [
        plane
        for plane in planes
        if plane["heightBucket"] >= maximum[2] * 0.50 and plane["area"] >= 0.25
    ]
    profiles = []
    for x in x_slices:
        samples = vertical_top_profile(obj, x)
        # Expose a compact histogram of top-hit levels and the candidate runs
        # for each substantial high horizontal plane.
        histogram = defaultdict(int)
        for sample in samples:
            if sample["topZ"] is not None:
                histogram[round(sample["topZ"], 2)] += 1
        profile = {
            "x": rounded(x, 4),
            "topHitHistogram": [
                {"z": z, "samples": count}
                for z, count in sorted(histogram.items(), key=lambda pair: pair[1], reverse=True)[:12]
            ],
            "runsByPlane": [],
        }
        for plane in high_planes[:12]:
            runs = plateau_runs(samples, plane["heightBucket"])
            if runs:
                profile["runsByPlane"].append(
                    {
                        "z": plane["heightBucket"],
                        "runs": [
                            {k: rounded(v, 4) if isinstance(v, float) else v for k, v in run.items()}
                            for run in runs
                        ],
                    }
                )
        profiles.append(profile)
    return {
        "bounds": {"min": rounded(minimum), "max": rounded(maximum)},
        "largestHorizontalPlanes": planes[:20],
        "verticalProfiles": profiles,
    }


def object_record(name):
    obj = bpy.data.objects.get(name)
    if obj is None or obj.type != "MESH":
        raise RuntimeError(f"Missing extracted mesh object: {name}")
    minimum, maximum = local_bounds(obj)
    return obj, {
        "vertices": len(obj.data.vertices),
        "faces": len(obj.data.polygons),
        "bounds": {"min": rounded(minimum), "max": rounded(maximum)},
        "dimensions": rounded([maximum[index] - minimum[index] for index in range(3)]),
    }


gate, gate_record = object_record("CORE_GATE")
wall, wall_record = object_record("CORE_WALL")
tower, tower_record = object_record("CORE_TOWER")
bridge, bridge_record = object_record("CORE_BRIDGE")

gate_record["passage"] = gate_measurement(gate)
wall_record["wallTopDiagnostics"] = top_platform_diagnostics(
    wall, (-6.0, -3.0, 0.0, 3.0, 6.0)
)
wall_record["wallTopWalkableWidth"] = wall_top_measurement(wall)
tower_record["towerTopDiagnostics"] = top_platform_diagnostics(
    tower, (-3.0, -1.5, 0.0, 1.5, 3.0)
)
tower_record["towerTopPlatformClearWidth"] = tower_top_measurement(tower)
bridge_record["bridgeDeckDiagnostics"] = top_platform_diagnostics(
    bridge, (-3.0, -1.5, 0.0, 1.5, 3.0)
)
bridge_record["passableWidth"] = {
    "status": "NOT_MEASURABLE_WITHOUT_CLEANUP",
    "reason": "The extracted CORE_BRIDGE is an L/V-shaped gate-approach retaining/road-edge fragment, not a complete bridge deck connecting two banks. Its object footprint cannot be reported as a bridge clear passage width.",
    "measuredFootprintOnly": {
        "widthX": bridge_record["dimensions"][0],
        "lengthY": bridge_record["dimensions"][1],
        "heightZ": bridge_record["dimensions"][2],
        "units": "Blender metres / extracted model local units",
    },
}

report = {
    "task": "BLENDER_CORE_CASTLE_ASSET_AUDIT / passage geometry measurement",
    "blenderVersion": bpy.app.version_string,
    "sourceBlend": bpy.data.filepath,
    "sourceBlendSha256": sha256_file(bpy.data.filepath),
    "readOnly": True,
    "sceneUnits": {
        "system": bpy.context.scene.unit_settings.system,
        "scaleLength": bpy.context.scene.unit_settings.scale_length,
        "lengthUnit": bpy.context.scene.unit_settings.length_unit,
    },
    "methodNotes": [
        "All measurements use the extracted candidate local coordinate system (Z up) without saving or mutating the .blend.",
        "MEASURED means derived from actual mesh surfaces/raycast transitions; VISUAL_ESTIMATE is never substituted for missing geometry.",
        "A platform/wall-top value is only promoted from diagnostics when a coherent horizontal walking surface can be distinguished from parapets and decorative surfaces.",
    ],
    "objects": {
        "CORE_GATE": gate_record,
        "CORE_WALL": wall_record,
        "CORE_TOWER": tower_record,
        "CORE_BRIDGE": bridge_record,
    },
}

with OUTPUT.open("w", encoding="utf-8") as handle:
    json.dump(report, handle, ensure_ascii=False, indent=2)

print("CASTLE_PASSAGE_MEASUREMENTS=" + str(OUTPUT))
print("GATE_RESULT=" + json.dumps(gate_record["passage"], ensure_ascii=False))
print("WALL_TOP_PLANES=" + json.dumps(wall_record["wallTopDiagnostics"]["largestHorizontalPlanes"][:8], ensure_ascii=False))
print("TOWER_TOP_PLANES=" + json.dumps(tower_record["towerTopDiagnostics"]["largestHorizontalPlanes"][:8], ensure_ascii=False))
print("BRIDGE_RESULT=" + json.dumps(bridge_record["passableWidth"], ensure_ascii=False))
