"""Measure root-bone displacement in an FBX animation bank."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import bpy


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--action-suffix", default="|Walk_Loop")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def vec(value) -> list[float]:
    return [round(float(component), 6) for component in value]


def main() -> None:
    args = parse_args()
    source = Path(args.input).resolve()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(source), use_anim=True)
    rig = next(obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE")
    action = next(action for action in bpy.data.actions if action.name.endswith(args.action_suffix))
    rig.animation_data_create()
    rig.animation_data.action = action
    start = int(round(action.frame_range[0]))
    end = int(round(action.frame_range[1]))
    samples = []
    for frame in sorted({start, (start + end) // 2, end}):
        bpy.context.scene.frame_set(frame)
        root = rig.pose.bones.get("root")
        pelvis = rig.pose.bones.get("pelvis")
        if root is None or pelvis is None:
            raise RuntimeError("root/pelvis bone not found")
        samples.append(
            {
                "frame": frame,
                "rig_translation": vec(rig.location),
                "root_translation": vec(root.matrix.translation),
                "pelvis_translation": vec(pelvis.matrix.translation),
            }
        )
    displacement = {
        key: [round(samples[-1][key][i] - samples[0][key][i], 6) for i in range(3)]
        for key in ("rig_translation", "root_translation", "pelvis_translation")
    }
    result = {
        "input": str(source),
        "action": action.name,
        "frame_range": [start, end],
        "samples": samples,
        "end_minus_start": displacement,
    }
    print("M1_ROOT_MOTION_JSON_BEGIN")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print("M1_ROOT_MOTION_JSON_END")


if __name__ == "__main__":
    main()
