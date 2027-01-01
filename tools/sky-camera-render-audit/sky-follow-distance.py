"""Measure camera-to-runner-root distances over a full-rate trace."""
import json
import math
import statistics
import sys
from pathlib import Path

frames = json.loads(Path(sys.argv[1]).read_text())
distances = [math.dist(
    [f["camera"][k] for k in "xyz"],
    [f["position"][k] for k in "xyz"],
) for f in frames]
result = {
    "frames": len(frames),
    "minimum_m": round(min(distances), 3),
    "median_m": round(statistics.median(distances), 3),
}
for threshold in [0.75, 1.3, 2.0]:
    spans = []
    start = None
    for i, d in enumerate(distances):
        if d < threshold and start is None:
            start = i
        if start is not None and (d >= threshold or i == len(distances) - 1):
            end = i - 1 if d >= threshold else i
            spans.append([frames[start]["frame"], frames[end]["frame"]])
            start = None
    count = sum(d < threshold for d in distances)
    result[f"below_{threshold}_m"] = {
        "frames": count,
        "percent": round(100 * count / len(frames), 2),
        "spans": spans,
    }
print(json.dumps(result, indent=2))
