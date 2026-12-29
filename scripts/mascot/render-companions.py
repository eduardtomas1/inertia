import argparse
from pathlib import Path
import sys

import bpy

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("--optix", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
scene = bpy.context.scene
if args.optix:
    cycles = bpy.context.preferences.addons["cycles"].preferences
    cycles.compute_device_type = "OPTIX"
    for device in cycles.get_devices_for_type("OPTIX"):
        device.use = device.type == "OPTIX"
    scene.cycles.device = "GPU"

clips = {
    "idle": (1, 1),
    "thinking": (32, 2),
    "working": (24, 2),
    "question": (24, 2),
    "approval": (24, 2),
    "issue": (1, 1),
    "idea": (36, 2),
    "lift": (13, 1),
    "pickup": (48, 1),
}
variants = [group for group in scene.collection.children if group.name != "Studio"]
for variant in variants:
    if not variant.name.isascii() or not variant.name.isalpha():
        raise ValueError(f"Invalid character collection: {variant.name}")
    for group in variants:
        group.hide_render = group.hide_viewport = group != variant
    for clip, (count, stride) in clips.items():
        start = scene.timeline_markers[clip].frame
        folder = args.output.resolve() / variant.name.lower() / clip
        folder.mkdir(parents=True, exist_ok=True)
        for index in range(count):
            scene.frame_set(start + index * stride)
            scene.render.filepath = str(folder / f"{index:03}.png")
            bpy.ops.render.render(write_still=True)
