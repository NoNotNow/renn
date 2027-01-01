"""Extract close-camera comparison windows, including the earlier f2990 repro."""
import json
import math
from pathlib import Path

base = Path("test-results/sky-camera")
baseline = json.loads((base / "baseline-floor-to-moon.json").read_text())
safe = json.loads((base / "safe-floor-to-moon.json").read_text())

def distance(i):
    return math.dist([safe[i]["camera"][k] for k in "xyz"],
                     [safe[i]["position"][k] for k in "xyz"])

indices = [min(range(5, len(safe) - 5), key=lambda i: abs(safe[i]["frame"] - 2990))]
for i in sorted(range(5, len(safe) - 5), key=distance):
    if all(abs(i - j) > 60 for j in indices):
        indices.append(i)
    if len(indices) == 4:
        break
windows = {}
for i in indices:
    for label, trace in [("baseline", baseline), ("safe", safe)]:
        windows[f"{label}-f{safe[i]['frame']}"] = trace[i - 5:i + 6]
(base / "close-forward-windows.json").write_text(json.dumps(windows))
print("Close windows", [(safe[i]["frame"], round(distance(i), 3)) for i in indices])
