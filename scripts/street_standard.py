"""Standard street composites: one cross-section and one bend/corner recipe.

Every script that lays street surface builds its pieces from here, so a straight,
a bend and a junction are the same construction at different angles:

* paving      - carriageway slab whose top face is the street surface
* shoulder    - verge slab whose top is the paving's underside
* edge stripe - painted line following the carriageway edge

A bend is a tangent arc that replaces the straight corner (never a disc), and the
painted edge follows the arc, so the line stays continuous through the corner.
"""
import math

SPEC = {
    # Cross-section, shared by every street.
    "paving_thickness": 0.18,
    "shoulder_overhang": 2.0,
    "shoulder_depth": 3.0,
    "edge_width": 0.18,
    "edge_thickness": 0.025,
    "edge_inset": 0.3,
    "edge_lift": 0.012,
    # Bends: radius is a multiple of the carriageway width, trimmed back until it
    # fits inside both adjoining straights.
    "bend_radius_factor": 1.0,
    "arc_step_degrees": 4.0,
    "min_arc_steps": 3,
    "min_bend_degrees": 0.4,
    # Bends: consecutive slabs butt at an angle, so each one reaches past the seam
    # far enough to close the wedge it leaves, and neighbours are lifted apart by
    # this much so the overlap never z-fights.
    "seam_margin": 0.05,
    "seam_lift": 0.0015,
    # Painted edges stop this far outside a junction mouth.
    "junction_clearance": 0.9,
}

# One design for every street in the world: a carriageway this wide, a darker apron
# two metres out from each side of it, and a painted cyan edge just inside the
# carriageway. Scripts that lay a carriageway read these, and
# ``scripts/unify-street-design.py`` brings the streets already in the world onto the
# same design, so a regenerated district and an existing one look the same.
STREET_WIDTH = 11.0
APRON_WIDTH = STREET_WIDTH + 2 * SPEC["shoulder_overhang"]
PAINT_OFFSET = STREET_WIDTH / 2 - SPEC["edge_inset"]
PALETTE = {
    "paving": {"color": [11 / 255, 14 / 255, 24 / 255], "roughness": 0.6},
    "shoulder": {"color": [16 / 255, 18 / 255, 31 / 255], "roughness": 0.6},
    "edge": {"color": [81 / 255, 227 / 255, 213 / 255], "roughness": 0.6},
}

UNPAINTED = ("map", "mapRepeat", "mapWrapS", "mapWrapT")


def painted(material, role, palette=PALETTE):
    """``material`` wearing the standard street surface for ``role``.

    Street surfaces are flat colour, so any texture the material carried is dropped:
    a striped or dirt-textured street would be a second surface design again.
    """
    out = {key: value for key, value in (material or {}).items() if key not in UNPAINTED}
    out["color"] = list(palette[role]["color"])
    out["roughness"] = palette[role]["roughness"]
    return out


def rotation(yaw, pitch):
    """Three.js XYZ Euler angles for a yaw about Y followed by a pitch about X."""
    sy, cy = math.sin(yaw / 2), math.cos(yaw / 2)
    sx, cx = math.sin(pitch / 2), math.cos(pitch / 2)
    x, y, z, w = cy * sx, sy * cx, -sy * sx, cy * cx
    return (math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + y * y)),
            math.asin(max(-1.0, min(1.0, 2 * (w * y + z * x)))),
            math.atan2(2 * (w * z - x * y), 1 - 2 * (y * y + z * z)))


def _axes(yaw, pitch):
    """Local (side, up, forward) axes of a piece with this yaw and pitch."""
    sy, cy = math.sin(yaw / 2), math.cos(yaw / 2)
    sx, cx = math.sin(pitch / 2), math.cos(pitch / 2)
    x, y, z, w = cy * sx, sy * cx, -sy * sx, cy * cx
    side = (1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y))
    up = (2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x))
    forward = (2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y))
    return side, up, forward


def _unit(dx, dz):
    length = math.hypot(dx, dz)
    return (dx / length, dz / length) if length > 1e-9 else (0.0, 0.0)


def smooth_path(nodes, width, spec=SPEC):
    """Replace every interior corner with a tangent arc of the standard radius.

    ``nodes`` are ``(x, z, top)`` points; the returned path keeps the same heights
    and is sampled finely enough for the arc to read as a curve.
    """
    path = [tuple(float(v) for v in nodes[0])]
    radius_limit = spec["bend_radius_factor"] * width
    step = math.radians(spec["arc_step_degrees"])
    min_bend = math.radians(spec["min_bend_degrees"])
    for i in range(1, len(nodes) - 1):
        a, v, b = nodes[i - 1], nodes[i], nodes[i + 1]
        ux, uz = _unit(v[0] - a[0], v[1] - a[1])
        vx, vz = _unit(b[0] - v[0], b[1] - v[1])
        cross = ux * vz - uz * vx
        dot = max(-1.0, min(1.0, ux * vx + uz * vz))
        turn = math.acos(dot)
        if turn < min_bend or abs(cross) < 1e-9:
            path.append(tuple(float(c) for c in v))
            continue
        la = math.hypot(v[0] - a[0], v[1] - a[1])
        lb = math.hypot(b[0] - v[0], b[1] - v[1])
        radius = min(radius_limit, 0.45 * min(la, lb) / math.tan(turn / 2))
        if radius < width * 0.5:
            path.append(tuple(float(c) for c in v))
            continue
        trim = radius * math.tan(turn / 2)
        ax, az = v[0] - ux * trim, v[1] - uz * trim
        bx, bz = v[0] + vx * trim, v[1] + vz * trim
        ta = a[2] + (v[2] - a[2]) * (1 - trim / la)
        tb = v[2] + (b[2] - v[2]) * (trim / lb)
        side = 1.0 if cross > 0 else -1.0
        cx, cz = ax + side * radius * -uz, az + side * radius * ux
        start = math.atan2(az - cz, ax - cx)
        end = math.atan2(bz - cz, bx - cx)
        sweep = (end - start + math.pi) % (2 * math.pi) - math.pi
        steps = max(spec["min_arc_steps"], int(math.ceil(abs(sweep) / step)))
        for j in range(steps + 1):
            angle = start + sweep * j / steps
            path.append((cx + radius * math.cos(angle), cz + radius * math.sin(angle),
                         ta + (tb - ta) * j / steps))
    path.append(tuple(float(c) for c in nodes[-1]))
    return path


def chord(p, q, start_reach=0.0, end_reach=0.0, lift=0.0):
    """One straight piece between two path points, with its frame.

    ``start_reach``/``end_reach`` stretch the slab past its end so it overlaps the
    neighbour across a bend seam; ``lift`` separates overlapping tops.
    """
    dx, dz, dy = q[0] - p[0], q[1] - p[1], q[2] - p[2]
    flat = math.hypot(dx, dz)
    ux, uz = _unit(dx, dz)
    mid = ((p[0] + q[0]) / 2 + ux * (end_reach - start_reach) / 2,
           (p[2] + q[2]) / 2 + lift,
           (p[1] + q[1]) / 2 + uz * (end_reach - start_reach) / 2)
    yaw = math.atan2(dx, dz) if flat > 1e-9 else 0.0
    pitch = -math.atan2(dy, flat) if flat > 1e-9 else 0.0
    side, up, forward = _axes(yaw, pitch)
    return {
        "mid": mid,
        "length": math.hypot(flat, dy) + start_reach + end_reach,
        "rotation": rotation(yaw, pitch),
        "side": side,
        "up": up,
        "forward": forward,
    }


def part(piece, width, thickness, lift, spec=SPEC):
    """Centre and box shape for one slab of a piece: paving, shoulder or stripe."""
    up = piece["up"]
    offset = lift - thickness / 2
    centre = [piece["mid"][k] + offset * up[k] for k in range(3)]
    return centre, {"type": "box", "width": width, "height": thickness,
                    "depth": piece["length"]}


def paving(piece, width, spec=SPEC):
    return part(piece, width, spec["paving_thickness"], 0.0, spec)


def shoulder(piece, width, spec=SPEC):
    return part(piece, width + 2 * spec["shoulder_overhang"], spec["shoulder_depth"],
                -spec["paving_thickness"], spec)


def pieces(path, span_width=0.0, spec=SPEC, seam_lift=True):
    """One piece per path span, reaching past every bend seam it shares.

    ``span_width`` is the width of the slab family being laid (paving, shoulder or
    stripe). Where two spans meet at an angle they leave a wedge on the inside of
    the seam; each slab reaches that far past the seam, and alternating slabs sit a
    hair higher so the overlap resolves without z-fighting.
    """
    out = []
    for index, (p, q) in enumerate(zip(path, path[1:])):
        if math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-3 and abs(q[2] - p[2]) < 1e-6:
            continue
        start_reach = end_reach = 0.0
        if span_width:
            previous = path[index - 1] if index else None
            following = path[index + 2] if index + 2 < len(path) else None
            start_reach = _seam_reach(previous, p, q, span_width, spec)
            end_reach = _seam_reach(p, q, following, span_width, spec)
        lift = spec["seam_lift"] * (1 if index % 2 else -1)
        overlaps = seam_lift and (start_reach or end_reach)
        out.append(chord(p, q, start_reach, end_reach, lift if overlaps else 0.0))
    return out


def _seam_reach(p, joint, q, span_width, spec):
    """How far a slab must reach past one end to close the seam wedge there."""
    if p is None or q is None:
        return 0.0
    ux, uz = _unit(joint[0] - p[0], joint[1] - p[1])
    vx, vz = _unit(q[0] - joint[0], q[1] - joint[1])
    dot = max(-1.0, min(1.0, ux * vx + uz * vz))
    turn = math.acos(dot)
    if turn < math.radians(spec["min_bend_degrees"]):
        return 0.0
    return span_width / 2 * math.tan(turn / 2) + spec["seam_margin"]


def offset_path(path, distance):
    """Polyline ``distance`` to one side of the path, mitred at every vertex."""
    if len(path) < 2:
        return []
    out = []
    for i, node in enumerate(path):
        if i == 0:
            ux, uz = _unit(path[1][0] - node[0], path[1][1] - node[1])
            nx, nz = -uz, ux
            out.append((node[0] + nx * distance, node[1] + nz * distance, node[2]))
            continue
        if i == len(path) - 1:
            ux, uz = _unit(node[0] - path[i - 1][0], node[1] - path[i - 1][1])
            nx, nz = -uz, ux
            out.append((node[0] + nx * distance, node[1] + nz * distance, node[2]))
            continue
        px, pz = _unit(node[0] - path[i - 1][0], node[1] - path[i - 1][1])
        qx, qz = _unit(path[i + 1][0] - node[0], path[i + 1][1] - node[1])
        mx, mz = -pz, px
        nx, nz = -qz, qx
        scale = 1.0 + mx * nx + mz * nz
        if scale < 0.3:
            out.append((node[0] + mx * distance, node[1] + mz * distance, node[2]))
            continue
        out.append((node[0] + (mx + nx) * distance / scale,
                    node[1] + (mz + nz) * distance / scale, node[2]))
    return out


def edge_paths(path, width, spec=SPEC):
    """Painted edge polylines for both sides of the carriageway."""
    offset = width / 2 - spec["edge_inset"]
    return offset_path(path, offset), offset_path(path, -offset)


def _inside_spans(p, q, discs):
    dx, dz = q[0] - p[0], q[1] - p[1]
    length = dx * dx + dz * dz
    if length < 1e-12:
        return []
    spans = []
    for cx, cz, radius in discs:
        fx, fz = p[0] - cx, p[1] - cz
        b = 2 * (fx * dx + fz * dz)
        c = fx * fx + fz * fz - radius * radius
        discriminant = b * b - 4 * length * c
        if discriminant <= 0:
            continue
        root = math.sqrt(discriminant)
        lo = max(0.0, (-b - root) / (2 * length))
        hi = min(1.0, (-b + root) / (2 * length))
        if lo < hi:
            spans.append((lo, hi))
    spans.sort()
    merged = []
    for lo, hi in spans:
        if merged and lo <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], hi))
        else:
            merged.append((lo, hi))
    return merged


def clip_path(points, discs):
    """Cut a polyline wherever it runs inside a junction disc.

    ``discs`` are ``(x, z, radius)``; the returned list holds the surviving runs,
    with heights interpolated at the new ends.
    """
    if not points or not discs:
        return [points] if points else []
    runs, current = [], [points[0]]
    for p, q in zip(points, points[1:]):
        cursor = 0.0
        for lo, hi in _inside_spans(p, q, discs):
            if lo > cursor:
                current.extend((at(p, q, cursor), at(p, q, lo)))
                runs.append(current)
                current = []
            cursor = max(cursor, hi)
        if cursor < 1.0:
            if not current:
                current = [at(p, q, cursor)]
            current.append(q)
        else:
            current = []
    if len(current) > 1:
        runs.append(current)
    cleaned = []
    for run in runs:
        run = _dedupe(run)
        if len(run) > 1:
            cleaned.append(run)
    return cleaned


def _dedupe(points):
    out = [points[0]]
    for point in points[1:]:
        if math.hypot(point[0] - out[-1][0], point[1] - out[-1][1]) > 1e-4:
            out.append(point)
    return out


def at(p, q, t):
    return (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t)
