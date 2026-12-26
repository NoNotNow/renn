"""Generate a seamless water caustics texture for the Kitsune river.

The texture is a soft grey caustic net: the river materials keep their teal
`color`, and the map multiplies it, so the tint stays and the net adds the
surface detail. All wave numbers are integers, so the image tiles exactly and
consecutive river segments line up without seams.

Requires Pillow. Run from the repository root with:
    python3 scripts/generate-kitsune-water-texture.py
"""
from pathlib import Path
import math
import random

from PIL import Image

SIZE = 768
SEED = 51423
OUTPUT = Path("public/exampleWorlds/self_hunt_rebuild/assets/kitsune-water.png")
TWO_PI = 2.0 * math.pi


def wave_terms(rng, count, low, high, amplitude):
    """Random plane waves with integer wave numbers (periodic over the tile)."""
    terms = []
    for _ in range(count):
        while True:
            kx = rng.randint(-high, high)
            ky = rng.randint(-high, high)
            if low <= math.hypot(kx, ky) <= high:
                break
        terms.append({
            "kx": kx,
            "ky": ky,
            "amp": amplitude * rng.uniform(0.7, 1.0),
            "phase": rng.uniform(0.0, TWO_PI),
        })
    return terms


def field(terms):
    """Sums the plane waves into a normalised [-1, 1] height field."""
    tables = []
    for term in terms:
        kx, ky = term["kx"], term["ky"]
        sin_x = [math.sin(TWO_PI * (kx * x % SIZE) / SIZE) for x in range(SIZE)]
        cos_x = [math.cos(TWO_PI * (kx * x % SIZE) / SIZE) for x in range(SIZE)]
        sin_y = [math.sin(TWO_PI * (ky * y % SIZE) / SIZE) for y in range(SIZE)]
        cos_y = [math.cos(TWO_PI * (ky * y % SIZE) / SIZE) for y in range(SIZE)]
        tables.append((term, sin_x, cos_x, sin_y, cos_y, math.cos(term["phase"]),
                       math.sin(term["phase"])))

    total_amp = sum(term["amp"] for term in terms)
    values = []
    for y in range(SIZE):
        for x in range(SIZE):
            value = 0.0
            for _, sin_x, cos_x, sin_y, cos_y, cos_phase, sin_phase in tables:
                sin_sum = sin_x[x] * sin_y[y] + cos_x[x] * cos_y[y]
                cos_sum = cos_x[x] * sin_y[y] - sin_x[x] * cos_y[y]
                value += (sin_sum * cos_phase + cos_sum * sin_phase)
            values.append(value / total_amp)
    return values


def ridges(values, sharpness):
    """Bright thin lines where the field crosses zero: the caustic net."""
    return [(1.0 - abs(value)) ** sharpness for value in values]


def build_image():
    rng = random.Random(SEED)
    # Coarse cells give the readable caustic web, the fine octave adds sparkle.
    coarse = ridges(field(wave_terms(rng, 7, 2.0, 5.0, 1.0)), 3.0)
    fine = ridges(field(wave_terms(rng, 9, 7.0, 13.0, 1.0)), 5.0)
    # Long, low waves stretch along +V: the river repeats in V, so this reads as flow.
    drift = field(wave_terms(rng, 3, 1.0, 3.0, 1.0))

    pixels = []
    for coarse_value, fine_value, drift_value in zip(coarse, fine, drift):
        value = (0.60
                 + 0.26 * coarse_value
                 + 0.13 * fine_value
                 + 0.035 * drift_value)
        value = min(1.0, max(0.0, value))
        # Near-neutral so the material `color` keeps owning the hue.
        pixels.append((round(255 * min(1.0, value * 0.96)),
                       round(255 * min(1.0, value)), round(255 * min(1.0, value))))

    image = Image.new("RGB", (SIZE, SIZE))
    image.putdata(pixels)
    return image


if __name__ == "__main__":
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    build_image().save(OUTPUT, optimize=True)
    print(OUTPUT)
