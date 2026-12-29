from pathlib import Path
import sys

from PIL import Image

source = Path(sys.argv[1])
assets = Path(__file__).resolve().parents[2] / "src/renderer/public/mascot"
size = 192


def frame(path):
    with Image.open(path) as image:
        if image.mode != "RGBA" or image.width != image.height:
            raise ValueError(f"Expected a square RGBA pose in {path}")
        if image.width < size:
            raise ValueError(f"Undersized pose in {path}")
        pose = image.resize((size, size), Image.Resampling.BICUBIC)
    bounds = pose.getchannel("A").getbbox()
    if not bounds:
        raise ValueError(f"Empty pose in {path}")
    left, top, right, bottom = bounds
    if min(left, top, size - right, size - bottom) < 2:
        raise ValueError(f"Clipped pose in {path}")
    return pose


for name in ["orbit", "sprout", "ember", "pip", "button", "inky", "wisp", "byte", "comet"]:
    folder = source / name
    target = assets / name
    target.mkdir(parents=True, exist_ok=True)
    for pose, count in [
        ("idle", 1), ("thinking", 32), ("working", 24), ("question", 24),
        ("approval", 24), ("issue", 1), ("idea", 36), ("pickup", 48),
    ]:
        frames = [frame(folder / pose / f"{index:03}.png") for index in range(count)]
        frames[0].save(target / f"{pose}.webp", quality=90)
        if len(frames) > 1:
            fps = 24 if pose == "pickup" else 12
            if pose == "pickup":
                crossfade_midpoint = round(0.45 * fps)
                frames = frames[-crossfade_midpoint:] + frames[:-crossfade_midpoint]
            times = [round(index * 1000 / fps) for index in range(len(frames) + 1)]
            frames[0].save(target / f"{pose}-loop.webp", save_all=True, append_images=frames[1:],
                           duration=[b - a for a, b in zip(times, times[1:])], loop=0, quality=82, method=4)
    strip = Image.new("RGBA", (size * 13, size))
    for index in range(13):
        strip.paste(frame(folder / "lift" / f"{index:03}.png"), (index * size, 0))
    strip.save(target / "lift.webp", quality=86)
