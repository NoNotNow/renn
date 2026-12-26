"""Generate a seamless, unmarked asphalt texture for the Crossroads ring."""
from pathlib import Path
import random
from PIL import Image, ImageDraw

SIZE = 512
OUTPUT = Path("public/exampleWorlds/self_hunt_rebuild/assets/crossroads-asphalt.png")


def generate():
    rng = random.Random(77319)
    coarse = Image.new("L", (32, 32))
    coarse.putdata([rng.randrange(256) for _ in range(32 * 32)])
    tiled = Image.new("L", (96, 96))
    for y in range(3):
        for x in range(3):
            tiled.paste(coarse, (x * 32, y * 32))
    tiled = tiled.resize((SIZE * 3, SIZE * 3), Image.Resampling.BICUBIC)
    field = tiled.crop((SIZE, SIZE, SIZE * 2, SIZE * 2))
    image = Image.new("RGB", (SIZE, SIZE))
    image.putdata([(max(0, v // 22 + noise + 34), max(0, v // 22 + noise + 37),
                    max(0, v // 22 + noise + 39))
                   for v in field.getdata() for noise in [rng.randrange(-9, 10)]])
    draw = ImageDraw.Draw(image)
    for _ in range(18000):
        x, y = rng.randrange(SIZE), rng.randrange(SIZE)
        shade = rng.choice((39, 43, 48, 57, 63, 70))
        radius = rng.choice((0, 0, 0, 1))
        color = (shade, shade + 2, shade + 3)
        for dx in (-SIZE, 0, SIZE):
            for dy in (-SIZE, 0, SIZE):
                px, py = x + dx, y + dy
                if -radius <= px < SIZE + radius and -radius <= py < SIZE + radius:
                    draw.ellipse((px-radius, py-radius, px+radius, py+radius), fill=color)
    image.save(OUTPUT)


if __name__ == "__main__":
    generate()
