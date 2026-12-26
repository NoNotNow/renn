"""Generate a seamless, original conifer needle texture for example worlds.

Requires Pillow. Run from the repository root with:
    python3 scripts/generate-conifer-texture.py
"""
from pathlib import Path
import math
import random

from PIL import Image, ImageDraw

SIZE = 768
SCALE = 2
OUTPUT = Path("public/exampleWorlds/self_hunt_rebuild/assets/conifer-needles.png")


def generate_texture():
    rng = random.Random(42917)
    # Periodic low-frequency color variation, sampled from a tiled field.
    noise = Image.new("L", (24, 24))
    noise.putdata([rng.randrange(256) for _ in range(24 * 24)])
    tiled = Image.new("L", (72, 72))
    for y in range(3):
        for x in range(3):
            tiled.paste(noise, (x * 24, y * 24))
    tiled = tiled.resize((SIZE * 3 * SCALE, SIZE * 3 * SCALE), Image.Resampling.BICUBIC)
    field = tiled.crop((SIZE * SCALE, SIZE * SCALE, SIZE * 2 * SCALE, SIZE * 2 * SCALE))
    image = Image.new("RGB", field.size)
    image.putdata([(17 + v // 15, 35 + v // 9, 25 + v // 16) for v in field.getdata()])
    draw = ImageDraw.Draw(image)
    period = SIZE * SCALE

    def line(points, color, width):
        # Repeat any stroke crossing a boundary so the finished image tiles.
        for ox in (-period, 0, period):
            for oy in (-period, 0, period):
                shifted = [(int(x * SCALE + ox), int(y * SCALE + oy)) for x, y in points]
                if (max(p[0] for p in shifted) >= 0 and min(p[0] for p in shifted) < period
                        and max(p[1] for p in shifted) >= 0 and min(p[1] for p in shifted) < period):
                    draw.line(shifted, fill=color, width=max(1, round(width * SCALE)))

    palettes = [
        [(29, 57, 36), (38, 69, 43), (46, 79, 48)],
        [(39, 72, 43), (49, 86, 51), (60, 98, 56)],
        [(48, 83, 47), (62, 99, 55), (76, 110, 63)],
    ]
    for _ in range(480):
        x, y = rng.uniform(0, SIZE), rng.uniform(0, SIZE)
        angle = rng.uniform(-0.95, 0.95) - math.pi / 2
        length = rng.uniform(34, 79)
        dx, dy = math.cos(angle), math.sin(angle)
        nx, ny = -dy, dx
        palette = rng.choice(palettes)
        bend = rng.uniform(-5, 5)

        def at(t):
            return (x + dx * length * t + nx * bend * t * t,
                    y + dy * length * t + ny * bend * t * t)

        line([at(0), at(0.5), at(1)], (58, 68, 38), 1.1)
        for j in range(17):
            t = (j + rng.uniform(0.15, 0.85)) / 18
            px, py = at(t)
            for side in (-1, 1):
                reach = rng.uniform(7, 15) * (0.65 + 0.35 * math.sin(t * math.pi))
                forward = reach * rng.uniform(0.48, 0.95)
                ex = px + nx * side * reach + dx * forward
                ey = py + ny * side * reach + dy * forward
                mid = ((px + ex) / 2 + dx * 1.2, (py + ey) / 2 + dy * 1.2)
                line([(px, py), mid, (ex, ey)], rng.choice(palette), rng.uniform(0.7, 1.35))
    return image.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    generate_texture().save(OUTPUT, optimize=True)
    print(OUTPUT)
