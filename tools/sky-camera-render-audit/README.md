# Sky Steps camera render audit

Run from the repository root. Chromium must be installed for Playwright. On macOS the local Chromium process may require execution outside the sandbox to access its Mach rendezvous service.

```sh
RENDER_STRIDE=60 PHOTO_EVERY=120 node tools/sky-camera-render-audit/sky-follow-audit.cjs \
  test-results/sky-camera/safe-floor-to-moon.json test-results/sky-camera/render-safe-forward
python3 tools/sky-camera-render-audit/sky-follow-sheet.py test-results/sky-camera/render-safe-forward
python3 tools/sky-camera-render-audit/sky-follow-report.py test-results/sky-camera/render-safe-forward
```

The input is a trace array, or an object mapping group names to trace arrays. Each frame supplies `frame`, `position`, `camera` and `target` in world coordinates. Use `RENDER_STRIDE=1 PHOTO_EVERY=1` for consecutive hotspot frames. Create jerk windows with `python3 tools/sky-camera-render-audit/sky-follow-windows.py` or close-camera windows with `python3 tools/sky-camera-render-audit/sky-follow-distance-windows.py`. Measure full-rate distances with `python3 tools/sky-camera-render-audit/sky-follow-distance.py TRACE.json`.

The harness loads the actual example world and renders it with Three.js in isolated Chromium. It moves the runner to each traced position and applies the supplied logical quaternion when `rotation` is present. It uses the game’s field of view settings and followed-character distance fade. Runtime character animation is not advanced. Exposure is fixed at 1 unless a frame supplies `exposure`. This is a camera-pose visualization, with these limitations. Pixel differences and A–B–A scores include ordinary scene motion, so use them alongside the images and full-rate camera traces. A–B–A is the mean per-pixel luminance reversal amplitude in 8-bit levels. Camera step and acceleration are measured in world units per original frame, even when the images are sampled.
