"""Extract consecutive comparison windows around the highest separated camera jerks."""
import json
import math
from pathlib import Path

base = Path("test-results/sky-camera")
baseline = json.loads((base / "baseline-floor-to-moon.json").read_text())
safe = json.loads((base / "safe-floor-to-moon.json").read_text())

def jerk(i):
    return math.sqrt(sum(
        (safe[i]["camera"][k] - 3 * safe[i-1]["camera"][k]
         + 3 * safe[i-2]["camera"][k] - safe[i-3]["camera"][k]) ** 2
        for k in "xyz"
    ))

hotspots = []
for i in sorted(range(5, len(safe) - 5), key=jerk, reverse=True):
    if all(abs(i - j) > 60 for j in hotspots):
        hotspots.append(i)
    if len(hotspots) == 4:
        break
windows = {}
for i in hotspots:
    for label, trace in [("baseline", baseline), ("safe", safe)]:
        windows[f"{label}-f{safe[i]['frame']}"] = trace[max(0, i - 5):i + 6]
(base / "critical-forward-final-windows.json").write_text(json.dumps(windows))
print("Hotspots", [(safe[i]["frame"], round(jerk(i) * 60**3)) for i in hotspots])
