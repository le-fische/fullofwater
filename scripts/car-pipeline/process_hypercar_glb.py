#!/usr/bin/env python3
"""
Universal Hypercar GLB/GLTF -> 1:1 Draco-compressed GLB processor for Full of Water.

Preserves original Sketchfab PBR materials, UV maps, and factory liveries while:
- Flattening full glTF node transform matrices into world space
- Normalizing orientation (+Z forward nose, +Y up, Y=0 ground plane)
- Scaling uniformly to exact 1:1 FIA Hypercar target length
- Auto-clustering wheel/tire/rim meshes into Group_Dynamics -> Wheel_Node_FL/FR/RL/RR + Spin_Node_*
- Optimizing embedded/external textures (max 1024px)
- Draco-compressing all geometry via scripts/car-pipeline/draco_encode_helper.cjs
"""

import argparse
import base64
import io
import json
import math
import re
import struct
import subprocess
import sys
import sys
import tempfile
from pathlib import Path
from PIL import Image


def mat4_identity():
    return [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.0, 0.0, 0.0, 1.0,
    ]


def mat4_mul(a, b):
    out = [0.0] * 16
    for col in range(4):
        for row in range(4):
            out[col * 4 + row] = sum(a[k * 4 + row] * b[col * 4 + k] for k in range(4))
    return out


def mat4_from_trs(t, q, s):
    tx, ty, tz = t
    qx, qy, qz, qw = q
    sx, sy, sz = s
    xx, yy, zz = qx * qx, qy * qy, qz * qz
    xy, xz, yz = qx * qy, qx * qz, qy * qz
    wx, wy, wz = qw * qx, qw * qy, qw * qz
    return [
        (1.0 - 2.0 * (yy + zz)) * sx, (2.0 * (xy + wz)) * sx, (2.0 * (xz - wy)) * sx, 0.0,
        (2.0 * (xy - wz)) * sy, (1.0 - 2.0 * (xx + zz)) * sy, (2.0 * (yz + wx)) * sy, 0.0,
        (2.0 * (xz + wy)) * sz, (2.0 * (yz - wx)) * sz, (1.0 - 2.0 * (xx + yy)) * sz, 0.0,
        tx, ty, tz, 1.0,
    ]


def node_local_matrix(node):
    if "matrix" in node and len(node["matrix"]) == 16:
        return list(node["matrix"])
    t = node.get("translation", [0.0, 0.0, 0.0])
    q = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    s = node.get("scale", [1.0, 1.0, 1.0])
    return mat4_from_trs(t, q, s)


def xform_point(m, v):
    x, y, z = v
    return (
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
    )


def xform_normal(m, n):
    x, y, z = n
    nx = m[0] * x + m[4] * y + m[8] * z
    ny = m[1] * x + m[5] * y + m[9] * z
    nz = m[2] * x + m[6] * y + m[10] * z
    ln = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    return (nx / ln, ny / ln, nz / ln)


def load_gltf_input(input_path: Path):
    """Loads either a binary .glb or an unpacked .gltf directory/file."""
    if input_path.is_dir():
        gltf_files = list(input_path.rglob("*.gltf"))
        glb_files = list(input_path.rglob("*.glb"))
        if glb_files:
            input_path = glb_files[0]
        elif gltf_files:
            input_path = gltf_files[0]
        else:
            raise FileNotFoundError(f"No .glb or .gltf found in {input_path}")

    if input_path.suffix.lower() == ".glb":
        data = input_path.read_bytes()
        magic, _ver, _length = struct.unpack_from("<III", data, 0)
        if magic != 0x46546C67:
            raise ValueError(f"Invalid GLB magic in {input_path}")
        cursor = 12
        gltf = None
        bin_data = b""
        while cursor < len(data):
            chunk_len, chunk_type = struct.unpack_from("<II", data, cursor)
            cursor += 8
            chunk = data[cursor : cursor + chunk_len]
            cursor += chunk_len
            if chunk_type == 0x4E4F534A:
                gltf = json.loads(chunk.decode("utf-8"))
            elif chunk_type == 0x004E4942:
                bin_data = chunk
        if gltf is None:
            raise ValueError(f"Missing JSON chunk in {input_path}")
        return gltf, [bin_data], input_path.parent

    # Unpacked .gltf
    gltf = json.loads(input_path.read_text(encoding="utf-8"))
    buffers = []
    base_dir = input_path.parent
    for buf in gltf.get("buffers", []):
        uri = buf.get("uri", "")
        if uri.startswith("data:"):
            b64 = uri.split(",", 1)[1]
            buffers.append(base64.b64decode(b64))
        else:
            buffers.append((base_dir / uri).read_bytes())
    return gltf, buffers, base_dir


COMPONENT_FMT = {
    5120: ("b", 1),
    5121: ("B", 1),
    5122: ("h", 2),
    5123: ("H", 2),
    5125: ("I", 4),
    5126: ("f", 4),
}

TYPE_COUNT = {
    "SCALAR": 1,
    "VEC2": 2,
    "VEC3": 3,
    "VEC4": 4,
}


def read_accessor(gltf, buffers, acc_idx):
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    buf = buffers[bv.get("buffer", 0)]
    fmt_char, comp_size = COMPONENT_FMT[acc["componentType"]]
    num_comp = TYPE_COUNT[acc["type"]]
    count = acc["count"]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride") or (comp_size * num_comp)
    fmt = "<" + (fmt_char * num_comp)
    return [struct.unpack_from(fmt, buf, off + i * stride) for i in range(count)]


def optimize_image_bytes(raw_bytes: bytes, max_dim: int = 1024, jpeg_q: int = 86):
    if not raw_bytes:
        return b"", "image/png"
    try:
        im = Image.open(io.BytesIO(raw_bytes))
        w, h = im.size
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
        has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
        if has_alpha:
            alpha = im.convert("RGBA").getchannel("A")
            min_a, _ = alpha.getextrema()
            has_alpha = min_a < 250
        buf = io.BytesIO()
        if has_alpha:
            im.convert("RGBA").save(buf, format="PNG", optimize=True)
            return buf.getvalue(), "image/png"
        im.convert("RGB").save(buf, format="JPEG", quality=jpeg_q, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        return raw_bytes, "image/png"


def collect_primitives(gltf, buffers):
    nodes = gltf.get("nodes", [])
    meshes = gltf.get("meshes", [])
    materials = gltf.get("materials", [])
    scene_idx = gltf.get("scene", 0)
    scenes = gltf.get("scenes", [])
    roots = scenes[scene_idx]["nodes"] if scenes else list(range(len(nodes)))

    raw_parts = []

    def walk(node_idx, parent_m):
        node = nodes[node_idx]
        wm = mat4_mul(parent_m, node_local_matrix(node))
        if "mesh" in node:
            mesh = meshes[node["mesh"]]
            mesh_name = mesh.get("name") or node.get("name") or f"mesh_{node_idx}"
            for p_idx, prim in enumerate(mesh.get("primitives", [])):
                mode = prim.get("mode", 4)
                if mode != 4:
                    continue
                attrs = prim.get("attributes", {})
                if "POSITION" not in attrs:
                    continue
                pos_raw = read_accessor(gltf, buffers, attrs["POSITION"])
                pts = [xform_point(wm, (p[0], p[1], p[2])) for p in pos_raw]

                norms = []
                if "NORMAL" in attrs:
                    n_raw = read_accessor(gltf, buffers, attrs["NORMAL"])
                    norms = [xform_normal(wm, (n[0], n[1], n[2])) for n in n_raw]

                uvs = []
                if "TEXCOORD_0" in attrs:
                    uv_raw = read_accessor(gltf, buffers, attrs["TEXCOORD_0"])
                    uvs = [(u[0], u[1]) for u in uv_raw]

                if "indices" in prim:
                    inds = [i[0] for i in read_accessor(gltf, buffers, prim["indices"])]
                else:
                    inds = list(range(len(pts)))

                if len(pts) < 3 or len(inds) < 3:
                    continue

                mat_idx = prim.get("material", 0)
                mat_name = materials[mat_idx].get("name", "") if 0 <= mat_idx < len(materials) else ""
                part_name = f"{mesh_name}_{p_idx}" if p_idx > 0 else mesh_name
                lower_label = f"{part_name} {mat_name}".lower()
                if any(k in lower_label for k in ("rim_blur", "sblur", "wheel_blur", "rt_driversuit", "rt_gloves", "rt_driver_face", "gadgets_meccanico", "laptop_plastic", "laptop_lcd")):
                    continue
                raw_parts.append({
                    "name": part_name,
                    "mat_idx": mat_idx,
                    "mat_name": mat_name,
                    "pts": pts,
                    "norms": norms,
                    "uvs": uvs,
                    "inds": inds,
                })
        for child_idx in node.get("children", []):
            walk(child_idx, wm)

    for r in roots:
        walk(r, mat4_identity())

    return raw_parts


def compute_bounds(parts):
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    for p in parts:
        for x, y, z in p["pts"]:
            if x < min_x: min_x = x
            if y < min_y: min_y = y
            if z < min_z: min_z = z
            if x > max_x: max_x = x
            if y > max_y: max_y = y
            if z > max_z: max_z = z
    return (min_x, min_y, min_z), (max_x, max_y, max_z)


def apply_rot_y(parts, angle_rad):
    c = math.cos(angle_rad)
    s = math.sin(angle_rad)
    for p in parts:
        p["pts"] = [(x * c + z * s, y, -x * s + z * c) for x, y, z in p["pts"]]
        if p["norms"]:
            p["norms"] = [(nx * c + nz * s, ny, -nx * s + nz * c) for nx, ny, nz in p["norms"]]


def normalize_orientation_and_scale(parts, target_length: float):
    bmin, bmax = compute_bounds(parts)
    dx = bmax[0] - bmin[0]
    dz = bmax[2] - bmin[2]
    # Rotate 90° around Y if the car's longest horizontal axis is X instead of Z
    if dx > dz * 1.15:
        apply_rot_y(parts, math.pi * 0.5)

    # Center horizontally and check which end is lower (front nose vs taller rear wing/engine cover)
    bmin, bmax = compute_bounds(parts)
    cz = 0.5 * (bmin[2] + bmax[2])
    span_z = max(1e-4, bmax[2] - bmin[2])
    pos_z_max_y = -float("inf")
    neg_z_max_y = -float("inf")
    for p in parts:
        for _x, y, z in p["pts"]:
            zn = (z - cz) / span_z
            if zn > 0.30 and y > pos_z_max_y:
                pos_z_max_y = y
            elif zn < -0.30 and y > neg_z_max_y:
                neg_z_max_y = y
    if pos_z_max_y > neg_z_max_y + 0.02 * (bmax[1] - bmin[1]):
        apply_rot_y(parts, math.pi)

    bmin, bmax = compute_bounds(parts)
    length = max(1e-4, bmax[2] - bmin[2])
    scale = target_length / length
    cx = 0.5 * (bmin[0] + bmax[0])
    cy = bmin[1]
    cz = 0.5 * (bmin[2] + bmax[2])

    for p in parts:
        p["pts"] = [((x - cx) * scale, (y - cy) * scale, (z - cz) * scale) for x, y, z in p["pts"]]


WHEEL_MAT_HINTS = (
    "tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin",
    "goodyear", "pirelli", "rim", "wheel", "wheel_hub", "hubcap",
    "wheelcover", "disc", "rotor", "hub", "caliper", "brake_cal", "brembo",
    "reifen", "felge", "pneu", "jante", "llanta", "rueda", "tires", "wheels", "rims",
)
WHEEL_SKIP_HINTS = (
    "body", "paint", "carpaint", "livery", "glass", "window", "windscreen",
    "windshield", "interior", "steer", "sw_", "wing", "floor", "diffuser",
    "splitter", "mirror", "light", "decal", "chassis", "aero", "polystyrene",
    "cockpit", "seat", "dash", "door", "hood", "bumper", "fender", "exhaust",
    "wiper", "sblur", "wheel_blur", "rim_blur", "suspension", "wishbone",
    "arm_", "canard", "carbon_wing", "brake_duct", "brake_light",
)


def is_caliper_label(label: str) -> bool:
    low = label.lower()
    return any(k in low for k in ("caliper", "brake_cal", "brembo", "disc_caliper")) and "steer" not in low


def is_wheel_label(label: str) -> bool:
    low = label.lower()
    if any(k in low for k in ("polystyrene", "steer", "sw_", "brake_duct", "brake_light", "sblur", "wheel_blur", "rim_blur")):
        return False
    # Allow explicit rim decals / carbon rims (e.g. EXT_RIM_DECALS, GEO_CARBON_RIM_*_GEO_CHASSIS_0)
    if any(k in low for k in ("ext_rim", "carbon_rim", "rim_decal")):
        return True
    return any(k in low for k in WHEEL_MAT_HINTS) and not any(k in low for k in (
        "carpaint", "livery", "glass", "window", "windscreen", "windshield",
        "interior", "cockpit", "seat", "dash", "door", "hood", "bumper",
        "fender", "exhaust", "wiper", "suspension", "wishbone", "canard",
        "wing", "diffuser", "splitter", "mirror", "decal", "floor",
    ))


def discover_actual_axle_zs(parts, tire_radius, half_track_min, fallback_front_z, fallback_rear_z):
    """Discover the GLB's real front and rear wheel-arch Z positions from actual
    tire/tread/slick/rim/wheel geometry so combined multi-corner meshes split cleanly
    without slicing tyres in half."""
    f_zs, r_zs = [], []
    # Prefer full-height tire/tread/slick vertices near the outside of the car
    for pass_strict in (True, False):
        f_zs.clear()
        r_zs.clear()
        for part in parts:
            label = f"{part['name']} {part['mat_name']}".lower()
            if pass_strict:
                hit = any(k in label for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli"))
            else:
                hit = is_wheel_label(label) and not is_caliper_label(label)
            if not hit or any(k in label for k in ("steer", "sw_", "polystyrene", "body", "carpaint", "livery", "wing", "floor", "glass", "window", "interior", "cockpit", "decal")):
                continue
            pts = part["pts"]
            if not pts:
                continue
            step = max(1, len(pts) // 2500)
            for i in range(0, len(pts), step):
                x, y, z = pts[i]
                if abs(x) >= half_track_min * 0.95 and y <= tire_radius * 2.45:
                    if z >= 0.0:
                        f_zs.append(z)
                    else:
                        r_zs.append(z)
        if len(f_zs) >= 20 and len(r_zs) >= 20:
            break

    if len(f_zs) < 10 or len(r_zs) < 10:
        return fallback_front_z, fallback_rear_z

    def mid_range(vals):
        s = sorted(vals)
        lo = s[int(len(s) * 0.02)]
        hi = s[int(len(s) * 0.98)]
        return 0.5 * (lo + hi)

    return mid_range(f_zs), mid_range(r_zs)


def split_combined_wheel_parts(parts, front_z, rear_z, tire_radius, half_track_min):
    """Split meshes that combine multiple corners' tires/rims/hubs/calipers (common on
    Sketchfab Object_* exports) into per-corner primitives using discovered real axle Zs."""
    out = []
    for part in parts:
        label = f"{part['name']} {part['mat_name']}".lower()
        pts = part["pts"]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        zs = [p[2] for p in pts]
        dx = max(xs) - min(xs)
        dz = max(zs) - min(zs)
        max_y = max(ys)
        looks_wheel = is_wheel_label(label)
        looks_cal = is_caliper_label(label)
        spans_multi_corners = (dx > 0.95 or dz > 1.35) and max_y < tire_radius * 2.80
        if not ((looks_wheel or looks_cal) and spans_multi_corners):
            out.append(part)
            continue

        buckets = {"FL": [], "FR": [], "RL": [], "RR": [], "BODY": []}
        inds = part["inds"]
        # Use generous radius window anchored to discovered real axle centers so no tire edge is sliced off
        z_win = max(tire_radius * 1.65, 0.56)
        force_quadrant = any(k in label for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "rim", "wheel_hub", "hubcap", "wheelcover", "caliper", "brake_cal", "brembo"))
        for t in range(0, len(inds) - 2, 3):
            i0, i1, i2 = inds[t], inds[t + 1], inds[t + 2]
            cx = (pts[i0][0] + pts[i1][0] + pts[i2][0]) / 3.0
            cy = (pts[i0][1] + pts[i1][1] + pts[i2][1]) / 3.0
            cz = (pts[i0][2] + pts[i1][2] + pts[i2][2]) / 3.0
            d_front = abs(cz - front_z)
            d_rear = abs(cz - rear_z)
            if (force_quadrant or (d_front <= z_win or d_rear <= z_win)) and abs(cx) >= half_track_min * 0.65 and cy <= tire_radius * 2.45:
                is_front = d_front <= d_rear
                c = ("F" if is_front else "R") + ("R" if cx >= 0 else "L")
                buckets[c].append((i0, i1, i2))
            else:
                buckets["BODY"].append((i0, i1, i2))

        matched_corners = sum(1 for c in ("FL", "FR", "RL", "RR") if len(buckets[c]) > 0)
        if matched_corners < 2:
            out.append(part)
            continue

        for bname, tris in buckets.items():
            if not tris:
                continue
            remap = {}
            new_pts = []
            new_norms = []
            new_uvs = []
            new_inds = []
            has_n = len(part["norms"]) == len(pts)
            has_u = len(part["uvs"]) == len(pts)
            for tri in tris:
                for vi in tri:
                    nv = remap.get(vi)
                    if nv is None:
                        nv = len(new_pts)
                        remap[vi] = nv
                        new_pts.append(pts[vi])
                        if has_n:
                            new_norms.append(part["norms"][vi])
                        if has_u:
                            new_uvs.append(part["uvs"][vi])
                    new_inds.append(nv)
            out.append({
                "name": f"{part['name']}_{bname}" if bname != "BODY" else part["name"],
                "mat_idx": part["mat_idx"],
                "mat_name": part["mat_name"],
                "pts": new_pts,
                "norms": new_norms,
                "uvs": new_uvs,
                "inds": new_inds,
            })
    return out


def is_wheel_part(part, tire_radius, half_track_min, front_z, rear_z):
    label = f"{part['name']} {part['mat_name']}".lower()
    if any(k in label for k in (
        "steer", "sw_", "cockpit", "carpaint", "livery", "canard", "mirror",
        "light", "glass", "window", "windscreen", "windshield", "seat", "dash",
        "door", "hood", "splitter", "diffuser", "floor", "bumper", "fender",
        "exhaust", "wiper", "sblur", "wheel_blur", "rim_blur", "polystyrene",
        "suspension", "wishbone",
    )):
        return False, None, False
    if "decal" in label and "rim" not in label:
        return False, None, False
    xs = [p[0] for p in part["pts"]]
    ys = [p[1] for p in part["pts"]]
    zs = [p[2] for p in part["pts"]]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)
    cz = 0.5 * (min_z + max_z)
    dy = max_y - min_y
    dz = max_z - min_z
    span = max(max_x - min_x, dy, dz)
    if span > tire_radius * 2.95:
        return False, None, False

    if is_caliper_label(label) and abs(cx) > half_track_min * 0.65 and cy < tire_radius * 2.15:
        is_front = abs(cz - front_z) <= abs(cz - rear_z)
        corner = ("F" if is_front else "R") + ("R" if cx >= 0.0 else "L")
        return True, corner, True

    if any(k in label for k in ("wing", "body", "paint")) and "rim" not in label:
        return False, None, False
    if "chassis" in label and "rim" not in label:
        return False, None, False

    keyword_hit = is_wheel_label(label)
    near_front = abs(cz - front_z) < tire_radius * 1.15
    near_rear = abs(cz - rear_z) < tire_radius * 1.15
    roundish = dy >= tire_radius * 0.55 and dz >= tire_radius * 0.55 and 0.65 <= (dy / max(dz, 1e-4)) <= 1.5
    spatial_hit = abs(cx) > half_track_min * 1.25 and cy < tire_radius * 1.75 and (near_front or near_rear) and roundish
    if keyword_hit or spatial_hit:
        is_front = abs(cz - front_z) <= abs(cz - rear_z)
        is_right = cx >= 0.0
        corner = ("F" if is_front else "R") + ("R" if is_right else "L")
        return True, corner, False
    return False, None, False


def compute_corner_center(corner_parts):
    """Compute bounding-box center preferring the largest full-size outer tire/tread mesh
    so inner hubs, brake discs, and wheel nuts never skew wheel center or eccentricity."""
    def score_outer_round(parts_list):
        cands = []
        for p in parts_list:
            bmin, bmax = compute_bounds([p])
            dy = bmax[1] - bmin[1]
            dz = bmax[2] - bmin[2]
            if dy >= 0.45 and dz >= 0.45 and 0.78 <= (dy / max(dz, 1e-4)) <= 1.28:
                cands.append((dy * dz, p))
        cands.sort(key=lambda item: item[0], reverse=True)
        return cands

    tires = [
        p for p in corner_parts
        if any(k in f"{p['name']} {p['mat_name']}".lower() for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli"))
    ]
    round_tires = score_outer_round(tires)
    if round_tires:
        target = [round_tires[0][1]]
    else:
        round_all = score_outer_round(corner_parts)
        if round_all:
            target = [round_all[0][1]]
        else:
            preferred = [
                p for p in corner_parts
                if any(k in f"{p['name']} {p['mat_name']}".lower() for k in ("rim", "wheel"))
            ]
            target = preferred if preferred else corner_parts
    bmin, bmax = compute_bounds(target)
    all_min, all_max = compute_bounds(corner_parts)
    # Use full wheel-assembly X center so thin outer sidewall discs never push the hub origin to the inner/outer rim face
    return (
        0.5 * (all_min[0] + all_max[0]),
        0.5 * (bmin[1] + bmax[1]),
        0.5 * (bmin[2] + bmax[2]),
    )


def jacobi_smallest_eigvec_3x3(m):
    """Return unit eigenvector corresponding to the smallest eigenvalue of a 3x3 symmetric matrix."""
    a = [list(row) for row in m]
    v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    for _ in range(32):
        # Find largest off-diagonal element
        p, q, max_val = 0, 1, abs(a[0][1])
        if abs(a[0][2]) > max_val:
            p, q, max_val = 0, 2, abs(a[0][2])
        if abs(a[1][2]) > max_val:
            p, q, max_val = 1, 2, abs(a[1][2])
        if max_val < 1e-12:
            break
        diff = a[q][q] - a[p][p]
        if abs(a[p][q]) < abs(diff) * 1e-12:
            t = a[p][q] / diff
        else:
            phi = diff / (2.0 * a[p][q])
            t = 1.0 / (abs(phi) + math.sqrt(phi * phi + 1.0))
            if phi < 0.0:
                t = -t
        c = 1.0 / math.sqrt(1.0 + t * t)
        s = t * c
        tau = s / (1.0 + c)
        h = t * a[p][q]
        a[p][q] = 0.0
        a[q][p] = 0.0
        a[p][p] -= h
        a[q][q] += h
        for r in range(3):
            if r != p and r != q:
                arp, arq = a[r][p], a[r][q]
                a[r][p] = a[p][r] = arp - s * (arq + tau * arp)
                a[r][q] = a[q][r] = arq + s * (arp - tau * arq)
            vrp, vrq = v[r][p], v[r][q]
            v[r][p] = vrp - s * (vrq + tau * vrp)
            v[r][q] = vrq + s * (vrp - tau * vrq)
    evals = [a[0][0], a[1][1], a[2][2]]
    idx = min(range(3), key=lambda k: evals[k])
    vec = [v[0][idx], v[1][idx], v[2][idx]]
    ln = math.sqrt(vec[0] * vec[0] + vec[1] * vec[1] + vec[2] * vec[2]) or 1.0
    return (vec[0] / ln, vec[1] / ln, vec[2] / ln)


def rot_mat_align_to_x(axis):
    """Minimal 3x3 rotation matrix mapping unit vector `axis` (with axis.x >= 0) to (1, 0, 0)."""
    ax, ay, az = axis
    if ax < 0.0:
        ax, ay, az = -ax, -ay, -az
    dot = max(-1.0, min(1.0, ax))
    angle = math.acos(dot)
    if angle < math.radians(0.25):
        return None, 0.0
    # Cross product axis x (1, 0, 0) = (0, az, -ay)
    kx, ky, kz = 0.0, az, -ay
    klen = math.sqrt(ky * ky + kz * kz)
    if klen < 1e-8:
        return None, 0.0
    ky /= klen
    kz /= klen
    c = math.cos(angle)
    s = math.sin(angle)
    omc = 1.0 - c
    # Rodrigues formula for unit k = (0, ky, kz)
    return (
        (c, -kz * s, ky * s),
        (kz * s, c + ky * ky * omc, ky * kz * omc),
        (-ky * s, ky * kz * omc, c + kz * kz * omc),
    ), math.degrees(angle)


def apply_mat3_to_parts(parts, m):
    r0, r1, r2 = m
    for p in parts:
        p["pts"] = [
            (
                r0[0] * x + r0[1] * y + r0[2] * z,
                r1[0] * x + r1[1] * y + r1[2] * z,
                r2[0] * x + r2[1] * y + r2[2] * z,
            )
            for x, y, z in p["pts"]
        ]
        if p["norms"]:
            new_n = []
            for nx, ny, nz in p["norms"]:
                rx = r0[0] * nx + r0[1] * ny + r0[2] * nz
                ry = r1[0] * nx + r1[1] * ny + r1[2] * nz
                rz = r2[0] * nx + r2[1] * ny + r2[2] * nz
                ln = math.sqrt(rx * rx + ry * ry + rz * rz) or 1.0
                new_n.append((rx / ln, ry / ln, rz / ln))
            p["norms"] = new_n


def filter_and_straighten_spin_group(corner_parts, corner):
    """Remove stationary non-round ducts/brows/brackets from Spin_Node_<c>, then PCA-straighten
    the spinning tire/rim axle to local (1, 0, 0) so wheels never wobble at speed."""
    if not corner_parts:
        return [], [], []
    # 1. Identify primary tire/rim bounds
    primary = [
        p for p in corner_parts
        if any(k in f"{p['name']} {p['mat_name']}".lower() for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli"))
    ]
    if not primary:
        primary = corner_parts
    bmin, bmax = compute_bounds(primary)
    ref_cy = 0.5 * (bmin[1] + bmax[1])
    ref_cz = 0.5 * (bmin[2] + bmax[2])

    keep_spin = []
    move_wheel_node = []
    move_chassis = []
    for p in corner_parts:
        pmin, pmax = compute_bounds([p])
        sx = pmax[0] - pmin[0]
        sy = pmax[1] - pmin[1]
        sz = pmax[2] - pmin[2]
        cy = 0.5 * (pmin[1] + pmax[1])
        cz = 0.5 * (pmin[2] + pmax[2])
        lbl = f"{p['name']} {p['mat_name']}".lower()
        is_core_tire = any(k in lbl for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli"))
        max_yz = max(sy, sz)
        min_yz = max(1e-4, min(sy, sz))
        aspect = max_yz / min_yz
        off_yz = math.hypot(cy - ref_cy, cz - ref_cz)

        # Reject non-round wheel-brow covers / ducts / caliper brackets from spinning group
        is_stationary_part = (not is_core_tire) and (
            (max_yz > 0.14 and aspect > 1.18)
            or (max_yz > 0.10 and off_yz > 0.045)
        )
        # Also catch very large thin vertical non-round tire-cover shrouds (e.g., Racing Bulls 0.47x0.67)
        if is_core_tire and max_yz > 0.40 and aspect > 1.25:
            is_stationary_part = True

        if is_stationary_part:
            if corner.startswith("F"):
                move_wheel_node.append(p)
            else:
                move_chassis.append(p)
        else:
            keep_spin.append(p)

    if not keep_spin:
        keep_spin = corner_parts
        move_wheel_node = []
        move_chassis = []

    # 2. PCA axle straightening on largest round tire/rim vertices (already roughly centered at 0)
    pca_src = [
        p for p in keep_spin
        if any(k in f"{p['name']} {p['mat_name']}".lower() for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli", "rim"))
    ]
    if not pca_src:
        pca_src = keep_spin
    # Pick largest single circular mesh so asymmetrical rim spokes don't bias the axle
    pca_src = sorted(
        pca_src,
        key=lambda p: len(p["pts"]),
        reverse=True,
    )[:1]
    pts = []
    for p in pca_src:
        step = max(1, len(p["pts"]) // 4000)
        pts.extend(p["pts"][::step])
    if len(pts) >= 24:
        mx = sum(p[0] for p in pts) / len(pts)
        my = sum(p[1] for p in pts) / len(pts)
        mz = sum(p[2] for p in pts) / len(pts)
        c00 = c01 = c02 = c11 = c12 = c22 = 0.0
        for x, y, z in pts:
            dx, dy, dz = x - mx, y - my, z - mz
            c00 += dx * dx
            c01 += dx * dy
            c02 += dx * dz
            c11 += dy * dy
            c12 += dy * dz
            c22 += dz * dz
        axis = jacobi_smallest_eigvec_3x3([[c00, c01, c02], [c01, c11, c12], [c02, c12, c22]])
        if abs(axis[0]) > 0.90:
            rmat, deg = rot_mat_align_to_x(axis)
            # Only apply if straightening genuinely fixes camber/steer tilt (<= 15 deg)
            if rmat is not None and deg <= 15.0:
                apply_mat3_to_parts(keep_spin, rmat)

    # 3. Re-center spinning parts strictly at (cy, cz) = (0, 0) using primary outer tire/rim
    fin_primary = [
        p for p in keep_spin
        if any(k in f"{p['name']} {p['mat_name']}".lower() for k in ("tire", "tyre", "tread", "slick", "pzero", "p_zero", "michelin", "goodyear", "pirelli"))
    ]
    if not fin_primary:
        fin_primary = keep_spin
    fmin, fmax = compute_bounds(fin_primary)
    dcx_y = 0.5 * (fmin[1] + fmax[1])
    dcx_z = 0.5 * (fmin[2] + fmax[2])
    if abs(dcx_y) > 1e-4 or abs(dcx_z) > 1e-4:
        for p in keep_spin:
            p["pts"] = [(x, y - dcx_y, z - dcx_z) for x, y, z in p["pts"]]

    return keep_spin, move_wheel_node, move_chassis


def hex_to_rgb01(hex_str: str):
    h = hex_str.strip().lstrip("#")
    if len(h) != 6:
        return [0.12, 0.28, 0.62]
    return [round(int(h[0:2], 16) / 255.0, 3), round(int(h[2:4], 16) / 255.0, 3), round(int(h[4:6], 16) / 255.0, 3)]


def apply_factory_clay_materials(out_gltf, vehicle_id: str, parts, image_count: int, clay_primary="", clay_accent="", clay_rim=""):
    materials = out_gltf.setdefault("materials", [])

    def set_mat_style(mat, base_color=None, roughness=None, metallic=None, emissive=None, alpha_mode=None):
        pbr = mat.setdefault("pbrMetallicRoughness", {})
        if base_color is not None:
            pbr["baseColorFactor"] = base_color
        if roughness is not None:
            pbr["roughnessFactor"] = roughness
        if metallic is not None:
            pbr["metallicFactor"] = metallic
        if emissive is not None:
            mat["emissiveFactor"] = emissive
        if alpha_mode is not None:
            mat["alphaMode"] = alpha_mode

    if vehicle_id == "toyota_gr010":
        carbon_names = {
            "GEO_CHASSIS",
            "EXT_CHASSIS_DETAILS",
            "INT_CARBON",
            "INT_CARBON2",
            "INT_ALCANTARA",
            "STEER",
        }
        for mat in materials:
            name = mat.get("name", "")
            if name == "EXT_CARPAINT":
                # Keep real AO texture bright enough to reveal body vents & creases in Gazoo matte charcoal
                set_mat_style(mat, base_color=[0.18, 0.19, 0.21, 1.0], roughness=0.46, metallic=0.22)
            elif name in carbon_names:
                set_mat_style(mat, base_color=[0.055, 0.058, 0.068, 1.0], roughness=0.42, metallic=0.30)
            elif name == "EXT_RIMS":
                set_mat_style(mat, base_color=[0.10, 0.10, 0.11, 1.0], roughness=0.28, metallic=0.85)
            elif name == "EXT_LIGHTS":
                set_mat_style(mat, base_color=[0.95, 0.97, 1.0, 1.0], roughness=0.12, emissive=[0.6, 0.65, 0.75])
            elif name == "INT_TECIDO_YELLOW":
                set_mat_style(mat, base_color=[0.85, 0.65, 0.08, 1.0], roughness=0.7)

        # Add Toyota Gazoo Racing red rear-wing accent material for GEO_WING_SUB2 / GEO_WING_SUB3
        red_mat_idx = len(materials)
        materials.append({
            "name": "GR_RED_ACCENT",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.82, 0.09, 0.11, 1.0],
                "roughnessFactor": 0.28,
                "metallicFactor": 0.15,
            },
        })
        for idx, part in enumerate(parts):
            pname = part["name"]
            if "GEO_WING_SUB2" in pname or "GEO_WING_SUB3" in pname:
                part["mat_idx"] = red_mat_idx
                out_gltf["meshes"][idx]["primitives"][0]["material"] = red_mat_idx

    elif vehicle_id == "acura_arx_06" and image_count <= 2:
        carbon_names = {
            "MI_Chassis_01",
            "MI_Chassis_02",
            "black_matt",
            "963_sw_carbon",
            "blackmir",
            "MI_Interior",
            "sw_handles_grey",
            "sw_switches",
            "sw_plastic_grey",
            "sw_handles",
            "sw_buttons_names",
            "material",
        }
        alloy_names = {"silver", "sw_metal", "mirrors", "MI_Mirror", "INT_Mirror"}
        glass_names = {"MI_Glass", "INT_Glass", "TRANSPARENTE"}
        front_light_names = {"MI_Front_Light_00", "MI_Front_Light_Flash_00", "AUX_LIGHT"}
        brake_light_names = {"MI_Brake_Light", "MI_Stop_light"}

        for mat in materials:
            name = mat.get("name", "")
            if name == "body":
                set_mat_style(mat, base_color=[0.06, 0.22, 0.62, 1.0], roughness=0.22, metallic=0.45)
            elif name in carbon_names:
                set_mat_style(mat, base_color=[0.045, 0.048, 0.055, 1.0], roughness=0.44, metallic=0.30)
            elif name == "tire_mat5":
                set_mat_style(mat, base_color=[0.06, 0.062, 0.068, 1.0], roughness=0.78, metallic=0.04)
            elif name == "bronze":
                set_mat_style(mat, base_color=[0.58, 0.44, 0.24, 1.0], roughness=0.28, metallic=0.85)
            elif name in alloy_names:
                set_mat_style(mat, base_color=[0.72, 0.75, 0.80, 1.0], roughness=0.22, metallic=0.88)
            elif name == "orange":
                set_mat_style(mat, base_color=[0.88, 0.16, 0.12, 1.0], roughness=0.28, metallic=0.20)
            elif name in glass_names:
                set_mat_style(
                    mat,
                    base_color=[0.04, 0.05, 0.07, 0.38],
                    roughness=0.08,
                    metallic=0.15,
                    alpha_mode="BLEND",
                )
            elif name in front_light_names:
                set_mat_style(mat, base_color=[0.95, 0.97, 1.0, 1.0], emissive=[0.8, 0.85, 0.95])
            elif name in brake_light_names:
                set_mat_style(mat, base_color=[0.9, 0.06, 0.06, 1.0], emissive=[0.9, 0.08, 0.08])
            elif name == "MI_Hybrid_Light":
                set_mat_style(mat, base_color=[0.1, 0.9, 0.25, 1.0], emissive=[0.1, 0.8, 0.2])

    elif image_count <= 2 and clay_primary:
        pri = hex_to_rgb01(clay_primary)
        acc = hex_to_rgb01(clay_accent) if clay_accent else [0.88, 0.14, 0.14]
        rim = hex_to_rgb01(clay_rim) if clay_rim else [0.14, 0.14, 0.16]
        for mat in materials:
            name = mat.get("name", "").lower()
            has_tex = bool(mat.get("pbrMetallicRoughness", {}).get("baseColorTexture"))
            if has_tex:
                continue
            if any(k in name for k in ("tire", "tyre", "rubber")):
                set_mat_style(mat, base_color=[0.06, 0.062, 0.068, 1.0], roughness=0.78, metallic=0.04)
            elif any(k in name for k in ("glass", "window", "windscreen", "canopy", "transp")):
                set_mat_style(mat, base_color=[0.04, 0.05, 0.07, 0.36], roughness=0.08, metallic=0.15, alpha_mode="BLEND")
            elif any(k in name for k in ("brake_light", "stop_light", "taillight", "rear_light")):
                set_mat_style(mat, base_color=[0.9, 0.06, 0.06, 1.0], emissive=[0.85, 0.06, 0.06])
            elif any(k in name for k in ("front_light", "headlight", "aux_light", "drl")):
                set_mat_style(mat, base_color=[0.95, 0.97, 1.0, 1.0], emissive=[0.8, 0.85, 0.95])
            elif any(k in name for k in ("rim", "wheel", "alloy")):
                set_mat_style(mat, base_color=[*rim, 1.0], roughness=0.28, metallic=0.84)
            elif any(k in name for k in ("carbon", "chassis", "floor", "diffuser", "splitter", "interior", "black", "matt", "steer", "sw_", "seat", "cockpit")):
                set_mat_style(mat, base_color=[0.05, 0.052, 0.06, 1.0], roughness=0.45, metallic=0.28)
            elif any(k in name for k in ("chrome", "mirror", "silver", "metal", "exhaust", "disc", "rotor")):
                set_mat_style(mat, base_color=[0.74, 0.76, 0.80, 1.0], roughness=0.22, metallic=0.88)
            elif any(k in name for k in ("caliper", "accent", "stripe", "wing", "livery", "orange", "red", "yellow")):
                set_mat_style(mat, base_color=[*acc, 1.0], roughness=0.26, metallic=0.22)
            elif any(k in name for k in ("body", "paint", "carpaint", "exterior", "hull", "shell", "mat")):
                set_mat_style(mat, base_color=[*pri, 1.0], roughness=0.24, metallic=0.38)
            else:
                set_mat_style(mat, base_color=[*pri, 1.0], roughness=0.28, metallic=0.30)


def compact_part_by_inds(part, sub_inds, new_name=None):
    """Build a compacted copy of a part containing only the referenced triangles."""
    remap = {}
    new_pts = []
    has_norms = len(part["norms"]) == len(part["pts"])
    has_uvs = len(part["uvs"]) == len(part["pts"])
    new_norms = []
    new_uvs = []
    new_inds = []
    for old_i in sub_inds:
        ni = remap.get(old_i)
        if ni is None:
            ni = len(new_pts)
            remap[old_i] = ni
            new_pts.append(part["pts"][old_i])
            if has_norms:
                new_norms.append(part["norms"][old_i])
            if has_uvs:
                new_uvs.append(part["uvs"][old_i])
        new_inds.append(ni)
    out = dict(part)
    if new_name is not None:
        out["name"] = new_name
    out["pts"] = new_pts
    out["norms"] = new_norms
    out["uvs"] = new_uvs
    out["inds"] = new_inds
    return out


_STEER_EXTRACT_SKIP_RE = re.compile(
    r"paint|body|glass|window|windscreen|windshield|light|mirror|digital_dash|int_lcd|int_led|frostyglass",
    re.I,
)


def extract_steering_wheel_box(parts, box_str, gltf):
    """Split triangles whose centroid falls inside [x0,x1]x[y0,y1]x[z0,z1] into Static_Steering_Wheel_* sub-parts."""
    vals = [float(v.strip()) for v in box_str.split(",")]
    if len(vals) != 6:
        raise ValueError("--extract-steering-box expects 6 comma-separated floats: x0,x1,y0,y1,z0,z1")
    x0, x1, y0, y1, z0, z1 = vals
    mats = gltf.get("materials", [])
    kept_parts = []
    extracted_parts = []

    for part in parts:
        if part.get("parent") != "Chassis_Body":
            kept_parts.append(part)
            continue
        mat_idx = part.get("mat_idx", -1)
        mat_name = part.get("mat_name") or (mats[mat_idx].get("name", "") if 0 <= mat_idx < len(mats) else "")
        if _STEER_EXTRACT_SKIP_RE.search(f"{mat_name}"):
            kept_parts.append(part)
            continue

        pts = part["pts"]
        inds = part["inds"]
        wheel_inds = []
        keep_inds = []
        for t in range(0, len(inds) - 2, 3):
            i0, i1, i2 = inds[t], inds[t + 1], inds[t + 2]
            p0, p1, p2 = pts[i0], pts[i1], pts[i2]
            cx = (p0[0] + p1[0] + p2[0]) / 3.0
            cy = (p0[1] + p1[1] + p2[1]) / 3.0
            cz = (p0[2] + p1[2] + p2[2]) / 3.0
            if x0 <= cx <= x1 and y0 <= cy <= y1 and z0 <= cz <= z1:
                wheel_inds.extend((i0, i1, i2))
            else:
                keep_inds.extend((i0, i1, i2))

        if not wheel_inds:
            kept_parts.append(part)
            continue

        wp = compact_part_by_inds(part, wheel_inds, f"Static_Steering_Wheel_{part['name']}")
        wp["parent"] = "Chassis_Body"
        wp["corner"] = None
        extracted_parts.append(wp)

        wmin, wmax = compute_bounds([wp])
        wsz = [round(wmax[i] - wmin[i], 3) for i in range(3)]
        wct = [round(0.5 * (wmin[i] + wmax[i]), 3) for i in range(3)]
        print(
            f"[extract-steering-box] Extracted {wp['name']} (mat={mat_name}): "
            f"tris={len(wheel_inds)//3} center={wct} size={wsz}",
            file=sys.stderr,
        )

        if keep_inds:
            kp = compact_part_by_inds(part, keep_inds, part["name"])
            kept_parts.append(kp)
        else:
            print(f"[extract-steering-box] Fully moved {part['name']} (mat={mat_name}) to Static_Steering_Wheel", file=sys.stderr)

    if extracted_parts:
        umin, umax = compute_bounds(extracted_parts)
        usz = [round(umax[i] - umin[i], 3) for i in range(3)]
        uct = [round(0.5 * (umin[i] + umax[i]), 3) for i in range(3)]
        print(
            f"[extract-steering-box] UNION ({len(extracted_parts)} parts): "
            f"min={[round(v,3) for v in umin]} max={[round(v,3) for v in umax]} "
            f"center={uct} size={usz}",
            file=sys.stderr,
        )
    else:
        print("[extract-steering-box] WARNING: 0 triangles matched box!", file=sys.stderr)

    return kept_parts + extracted_parts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input_path")
    ap.add_argument("output_path")
    ap.add_argument("--vehicle-id", required=True)
    ap.add_argument("--target-length", type=float, default=5.05)
    ap.add_argument("--wheelbase", type=float, default=3.148)
    ap.add_argument("--front-weight", type=float, default=0.455)
    ap.add_argument("--track-front", type=float, default=1.62)
    ap.add_argument("--track-rear", type=float, default=1.60)
    ap.add_argument("--tire-radius", type=float, default=0.355)
    ap.add_argument("--max-tex", type=int, default=1024)
    ap.add_argument("--flip-z", action="store_true")
    ap.add_argument("--clay-primary", default="")
    ap.add_argument("--clay-accent", default="")
    ap.add_argument("--clay-rim", default="")
    ap.add_argument("--extract-steering-box", default="")
    ap.add_argument("--report-json", default="")
    args = ap.parse_args()

    in_path = Path(args.input_path)
    out_path = Path(args.output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    gltf, buffers, base_dir = load_gltf_input(in_path)
    ext_used = set(gltf.get("extensionsUsed", [])) | set(gltf.get("extensionsRequired", []))
    if "KHR_draco_mesh_compression" in ext_used:
        raise RuntimeError("SOURCE_IS_DRACO")
    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            pos_idx = prim.get("attributes", {}).get("POSITION")
            if pos_idx is not None and "bufferView" not in gltf["accessors"][pos_idx]:
                raise RuntimeError("SOURCE_IS_DRACO")

    parts = collect_primitives(gltf, buffers)
    if not parts:
        raise RuntimeError(f"No triangle primitives extracted from {in_path}")

    normalize_orientation_and_scale(parts, args.target_length)
    if args.flip_z:
        apply_rot_y(parts, math.pi)

    front_z = (1.0 - args.front_weight) * args.wheelbase
    rear_z = -args.front_weight * args.wheelbase
    hubs = {
        "FL": (-args.track_front * 0.5, args.tire_radius, front_z),
        "FR": (args.track_front * 0.5, args.tire_radius, front_z),
        "RL": (-args.track_rear * 0.5, args.tire_radius, rear_z),
        "RR": (args.track_rear * 0.5, args.tire_radius, rear_z),
    }

    half_track_min = min(args.track_front, args.track_rear) * 0.25
    real_front_z, real_rear_z = discover_actual_axle_zs(
        parts, args.tire_radius, half_track_min, front_z, rear_z
    )
    parts = split_combined_wheel_parts(parts, real_front_z, real_rear_z, args.tire_radius, half_track_min)
    wheel_groups = {"FL": [], "FR": [], "RL": [], "RR": []}
    caliper_groups = {"FL": [], "FR": [], "RL": [], "RR": []}
    for part in parts:
        is_w, corner, is_cal = is_wheel_part(part, args.tire_radius, half_track_min, real_front_z, real_rear_z)
        if is_w and corner:
            part["corner"] = corner
            if is_cal:
                # Non-spinning direct child of Wheel_Node_* (steers with front upright, does not spin)
                part["parent"] = f"Wheel_Node_{corner}"
                caliper_groups[corner].append(part)
            else:
                part["parent"] = f"Spin_Node_{corner}"
                wheel_groups[corner].append(part)
        else:
            part["parent"] = "Chassis_Body"
            part["corner"] = None

    # Missing-corner fallback: ONLY when 2 or 3 corners were found so real hub coords are known
    found_corners = [c for c in ("FL", "FR", "RL", "RR") if wheel_groups[c]]
    if 2 <= len(found_corners) <= 3:
        found_centers = {c: compute_corner_center(wheel_groups[c]) for c in found_corners}
        missing_corners = [c for c in ("FL", "FR", "RL", "RR") if c not in found_centers]
        opp_lr = {"FL": "FR", "FR": "FL", "RL": "RR", "RR": "RL"}
        same_side = {"FL": "RL", "RL": "FL", "FR": "RR", "RR": "FR"}
        skip_fb_kw = (
            "glass", "window", "windshield", "windscreen", "interior",
            "cockpit", "seat", "dash", "steering", "steer", "carpaint", "livery",
        )
        new_fallback_parts = []
        for mc in missing_corners:
            if opp_lr[mc] in found_centers:
                ox, oy, oz = found_centers[opp_lr[mc]]
                tx, ty, tz = -ox, oy, oz
            elif same_side[mc] in found_centers:
                sx, sy, _sz = found_centers[same_side[mc]]
                same_axle_opp = opp_lr[same_side[mc]]
                tz = found_centers[same_axle_opp][2] if same_axle_opp in found_centers else (front_z if mc.startswith("F") else rear_z)
                tx, ty = sx, sy
            else:
                continue

            # Pass 1: prefer wheel-named Chassis_Body parts; Pass 2: allow general Chassis_Body geometry
            extracted_any = False
            for require_wheel_hint in (True, False):
                if extracted_any:
                    break
                for part in parts:
                    if part.get("parent") != "Chassis_Body":
                        continue
                    lbl = f"{part['name']} {part['mat_name']}".lower()
                    if any(k in lbl for k in skip_fb_kw):
                        continue
                    if require_wheel_hint and not is_wheel_label(lbl):
                        continue
                    pts = part["pts"]
                    inds = part["inds"]
                    take_tris = []
                    keep_tris = []
                    for t in range(0, len(inds) - 2, 3):
                        i0, i1, i2 = inds[t], inds[t + 1], inds[t + 2]
                        cx = (pts[i0][0] + pts[i1][0] + pts[i2][0]) / 3.0
                        cy = (pts[i0][1] + pts[i1][1] + pts[i2][1]) / 3.0
                        cz = (pts[i0][2] + pts[i1][2] + pts[i2][2]) / 3.0
                        if (
                            abs(cx - tx) <= 0.28
                            and abs(cz - tz) <= args.tire_radius * 1.25
                            and cy <= args.tire_radius * 2.35
                            and abs(cx) >= half_track_min * 0.85
                        ):
                            take_tris.append((i0, i1, i2))
                        else:
                            keep_tris.append((i0, i1, i2))
                    if len(take_tris) < 12:
                        continue
                    extracted_any = True
                    has_n = len(part["norms"]) == len(pts)
                    has_u = len(part["uvs"]) == len(pts)

                    def build_subpart(tris, name, parent, corner):
                        remap = {}
                        np_, nn_, nu_, ni_ = [], [], [], []
                        for tri in tris:
                            for vi in tri:
                                nv = remap.get(vi)
                                if nv is None:
                                    nv = len(np_)
                                    remap[vi] = nv
                                    np_.append(pts[vi])
                                    if has_n:
                                        nn_.append(part["norms"][vi])
                                    if has_u:
                                        nu_.append(part["uvs"][vi])
                                ni_.append(nv)
                        return {
                            "name": name,
                            "mat_idx": part["mat_idx"],
                            "mat_name": part["mat_name"],
                            "pts": np_,
                            "norms": nn_,
                            "uvs": nu_,
                            "inds": ni_,
                            "parent": parent,
                            "corner": corner,
                        }

                    fb_part = build_subpart(take_tris, f"{part['name']}_{mc}_fb", f"Spin_Node_{mc}", mc)
                    new_fallback_parts.append(fb_part)
                    wheel_groups[mc].append(fb_part)
                    if keep_tris:
                        kept_sub = build_subpart(keep_tris, part["name"], "Chassis_Body", None)
                        part.update(kept_sub)
                    else:
                        part["inds"] = []
        if new_fallback_parts:
            parts = [p for p in parts if len(p["inds"]) >= 3] + new_fallback_parts

    # Shift entire vehicle along Z so visual axle midpoint aligns with physics axle midpoint
    front_centers = [compute_corner_center(wheel_groups[c]) for c in ("FL", "FR") if wheel_groups[c]]
    rear_centers = [compute_corner_center(wheel_groups[c]) for c in ("RL", "RR") if wheel_groups[c]]
    if front_centers and rear_centers:
        actual_front_z = sum(c[2] for c in front_centers) / len(front_centers)
        actual_rear_z = sum(c[2] for c in rear_centers) / len(rear_centers)
        actual_mid_z = 0.5 * (actual_front_z + actual_rear_z)
        expected_mid_z = 0.5 * (front_z + rear_z)
        shift_z = expected_mid_z - actual_mid_z
        for part in parts:
            part["pts"] = [(x, y, z + shift_z) for x, y, z in part["pts"]]

    world_bmin, world_bmax = compute_bounds(parts)

    if args.extract_steering_box:
        parts = extract_steering_wheel_box(parts, args.extract_steering_box, gltf)

    # Center each Spin_Node_<c> at its true geometric wheel centroid (zero wobble + concentric rings)
    # and translate its sibling non-spinning calipers into Wheel_Node_<c> local coordinates
    wheel_counts = {"FL": 0, "FR": 0, "RL": 0, "RR": 0}
    raw_hubs = {}
    for corner in ("FL", "FR", "RL", "RR"):
        group = wheel_groups[corner]
        wheel_counts[corner] = len(group)
        if group:
            raw_hubs[corner] = compute_corner_center(group)

    # Enforce subtle L/R symmetry when one side's hub X is clearly skewed by an inner part
    for l_c, r_c in (("FL", "FR"), ("RL", "RR")):
        if l_c in raw_hubs and r_c in raw_hubs:
            lx, ly, lz = raw_hubs[l_c]
            rx, ry, rz = raw_hubs[r_c]
            if abs(abs(lx) - abs(rx)) > 0.04:
                sym_x = max(abs(lx), abs(rx))
                raw_hubs[l_c] = (-sym_x, 0.5 * (ly + ry), 0.5 * (lz + rz))
                raw_hubs[r_c] = (sym_x, 0.5 * (ly + ry), 0.5 * (lz + rz))

    for corner in ("FL", "FR", "RL", "RR"):
        if corner not in raw_hubs:
            continue
        cx, cy, cz = raw_hubs[corner]
        hubs[corner] = (cx, cy, cz)
        for part in wheel_groups[corner]:
            part["pts"] = [(x - cx, y - cy, z - cz) for x, y, z in part["pts"]]
        for part in caliper_groups[corner]:
            part["pts"] = [(x - cx, y - cy, z - cz) for x, y, z in part["pts"]]

        # Filter stationary non-round ducts/shrouds out of Spin_Node and PCA-straighten axle
        kept_spin, moved_wn, moved_ch = filter_and_straighten_spin_group(wheel_groups[corner], corner)
        wheel_groups[corner] = kept_spin
        wheel_counts[corner] = len(kept_spin)
        for p in moved_wn:
            p["parent"] = f"Wheel_Node_{corner}"
            caliper_groups[corner].append(p)
        for p in moved_ch:
            p["parent"] = "Chassis_Body"
            p["corner"] = None
            # Convert back to world/chassis space before re-parenting to Chassis_Body
            p["pts"] = [(x + cx, y + cy, z + cz) for x, y, z in p["pts"]]

    # Identify color/livery images (baseColor & emissive) so they stay crisp up to args.max_tex (e.g. 2048px)
    textures_list = gltf.get("textures", [])
    color_img_indices = set()
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        for slot in ("baseColorTexture",):
            if slot in pbr and isinstance(pbr[slot], dict) and "index" in pbr[slot]:
                ti = pbr[slot]["index"]
                if 0 <= ti < len(textures_list) and "source" in textures_list[ti]:
                    color_img_indices.add(textures_list[ti]["source"])
        em = mat.get("emissiveTexture")
        if isinstance(em, dict) and "index" in em:
            ti = em["index"]
            if 0 <= ti < len(textures_list) and "source" in textures_list[ti]:
                color_img_indices.add(textures_list[ti]["source"])

    # Load raw image bytes once so we can auto-step resolution down if final GLB > 11.5 MB
    in_bvs = gltf.get("bufferViews", [])
    raw_images = []
    for im in gltf.get("images", []):
        raw_img = b""
        if "bufferView" in im:
            bv = in_bvs[im["bufferView"]]
            buf = buffers[bv.get("buffer", 0)]
            off = bv.get("byteOffset", 0)
            ln = bv["byteLength"]
            raw_img = buf[off : off + ln]
        elif "uri" in im:
            uri = im["uri"]
            if uri.startswith("data:"):
                raw_img = base64.b64decode(uri.split(",", 1)[1])
            else:
                img_file = base_dir / uri
                if img_file.exists():
                    raw_img = img_file.read_bytes()
        raw_images.append(raw_img)

    def encode_images_with_cap(color_max_dim: int, util_max_dim: int, color_q: int = 92):
        imgs_out, mimes_out = [], []
        for i, raw_img in enumerate(raw_images):
            if i in color_img_indices:
                b, m = optimize_image_bytes(raw_img, max_dim=color_max_dim, jpeg_q=color_q)
            else:
                b, m = optimize_image_bytes(raw_img, max_dim=util_max_dim, jpeg_q=84)
            imgs_out.append(b)
            mimes_out.append(m)
        return imgs_out, mimes_out

    opt_images, opt_img_mimes = encode_images_with_cap(args.max_tex, min(args.max_tex, 1024), 92)

    # Encode all primitives with Draco helper
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        raw_geo_chunks = []
        jobs = []
        cur_off = 0

        def append_floats(tuples):
            nonlocal cur_off
            if not tuples:
                return -1
            flat = [v for tup in tuples for v in tup]
            b = struct.pack("<" + ("f" * len(flat)), *flat)
            raw_geo_chunks.append(b)
            off = cur_off
            cur_off += len(b)
            return off

        for idx, part in enumerate(parts):
            pos_off = append_floats(part["pts"])
            norm_off = append_floats(part["norms"]) if len(part["norms"]) == len(part["pts"]) else -1
            uv_off = append_floats(part["uvs"]) if len(part["uvs"]) == len(part["pts"]) else -1
            idx_bytes = struct.pack("<" + ("I" * len(part["inds"])), *part["inds"])
            raw_geo_chunks.append(idx_bytes)
            idx_off = cur_off
            cur_off += len(idx_bytes)
            jobs.append({
                "id": idx,
                "vertCount": len(part["pts"]),
                "triCount": len(part["inds"]) // 3,
                "posOffset": pos_off,
                "normOffset": norm_off,
                "uvOffset": uv_off,
                "idxOffset": idx_off,
            })

        raw_bin_path = tmp / "raw_geo.bin"
        raw_bin_path.write_bytes(b"".join(raw_geo_chunks))
        out_draco_bin = tmp / "draco_geo.bin"
        out_draco_meta = tmp / "draco_meta.json"
        manifest_path = tmp / "manifest.json"
        manifest_path.write_text(json.dumps({
            "binPath": str(raw_bin_path),
            "outBinPath": str(out_draco_bin),
            "outMetaPath": str(out_draco_meta),
            "jobs": jobs,
        }))

        helper_js = Path(__file__).resolve().parent / "draco_encode_helper.cjs"
        subprocess.run(["node", str(helper_js), str(manifest_path)], check=True)
        draco_bin = out_draco_bin.read_bytes()
        draco_meta = json.loads(out_draco_meta.read_text())

    # Assemble final GLB (auto-stepping color texture cap down if total > 11.5 MB budget)
    draco_base_views = [
        {"buffer": 0, "byteOffset": dm["byteOffset"], "byteLength": dm["byteLength"]}
        for dm in draco_meta
    ]
    draco_pad = (4 - (len(draco_bin) % 4)) % 4

    def build_bin_and_images(imgs_bytes, imgs_mimes):
        chunks = [draco_bin]
        cursor = len(draco_bin)
        if draco_pad:
            chunks.append(b"\x00" * draco_pad)
            cursor += draco_pad
        bvs = list(draco_base_views)
        imgs_meta = []
        for i, ib in enumerate(imgs_bytes):
            bv_idx = len(bvs)
            bvs.append({"buffer": 0, "byteOffset": cursor, "byteLength": len(ib)})
            chunks.append(ib)
            cursor += len(ib)
            rem = len(ib) % 4
            if rem:
                chunks.append(b"\x00" * (4 - rem))
                cursor += (4 - rem)
            imgs_meta.append({"mimeType": imgs_mimes[i], "bufferView": bv_idx})
        return chunks, bvs, imgs_meta

    MAX_GLB_BYTES = int(11.5 * 1048576)
    final_bin_chunks, out_buffer_views, out_images = build_bin_and_images(opt_images, opt_img_mimes)
    cur_est_bytes = sum(len(c) for c in final_bin_chunks)
    if cur_est_bytes > MAX_GLB_BYTES:
        for fallback_dim, fallback_util, fq in ((1536, 768, 88), (1280, 640, 86), (1024, 512, 84), (768, 512, 80)):
            if fallback_dim >= args.max_tex:
                continue
            cand_imgs, cand_mimes = encode_images_with_cap(fallback_dim, fallback_util, fq)
            cand_chunks, cand_bvs, cand_meta = build_bin_and_images(cand_imgs, cand_mimes)
            if sum(len(c) for c in cand_chunks) <= MAX_GLB_BYTES or fallback_dim == 768:
                opt_images, opt_img_mimes = cand_imgs, cand_mimes
                final_bin_chunks, out_buffer_views, out_images = cand_chunks, cand_bvs, cand_meta
                break

    out_accessors = []
    out_meshes = []
    total_tris = 0
    for idx, (part, dm) in enumerate(zip(parts, draco_meta)):
        pts = part["pts"]
        total_tris += len(part["inds"]) // 3
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        zs = [p[2] for p in pts]
        pos_acc_idx = len(out_accessors)
        out_accessors.append({
            "componentType": 5126,
            "count": len(pts),
            "type": "VEC3",
            "min": [min(xs), min(ys), min(zs)],
            "max": [max(xs), max(ys), max(zs)],
        })
        attrs = {"POSITION": pos_acc_idx}
        draco_attrs = {"POSITION": dm["posAttrId"]}
        if dm["normAttrId"] >= 0:
            n_acc = len(out_accessors)
            out_accessors.append({"componentType": 5126, "count": len(pts), "type": "VEC3"})
            attrs["NORMAL"] = n_acc
            draco_attrs["NORMAL"] = dm["normAttrId"]
        if dm["uvAttrId"] >= 0:
            u_acc = len(out_accessors)
            out_accessors.append({"componentType": 5126, "count": len(pts), "type": "VEC2"})
            attrs["TEXCOORD_0"] = u_acc
            draco_attrs["TEXCOORD_0"] = dm["uvAttrId"]
        idx_acc = len(out_accessors)
        out_accessors.append({"componentType": 5125, "count": len(part["inds"]), "type": "SCALAR"})
        out_meshes.append({
            "name": part["name"],
            "primitives": [{
                "attributes": attrs,
                "indices": idx_acc,
                "material": part["mat_idx"],
                "extensions": {
                    "KHR_draco_mesh_compression": {
                        "bufferView": idx,
                        "attributes": draco_attrs,
                    }
                },
            }],
        })

    out_nodes = [
        {"name": f"{args.vehicle_id}_root", "children": [1, 2]},
        {"name": "Chassis_Body", "children": []},
        {"name": "Group_Dynamics", "children": []},
    ]
    node_map = {"Chassis_Body": 1, "Group_Dynamics": 2}
    for label in ("FL", "FR", "RL", "RR"):
        wn_idx = len(out_nodes)
        sn_idx = wn_idx + 1
        out_nodes.append({
            "name": f"Wheel_Node_{label}",
            "translation": list(hubs[label]),
            "children": [sn_idx],
        })
        out_nodes.append({"name": f"Spin_Node_{label}", "children": []})
        out_nodes[2]["children"].append(wn_idx)
        node_map[f"Wheel_Node_{label}"] = wn_idx
        node_map[f"Spin_Node_{label}"] = sn_idx

    for idx, part in enumerate(parts):
        n_idx = len(out_nodes)
        out_nodes.append({"name": part["name"], "mesh": idx})
        out_nodes[node_map[part["parent"]]]["children"].append(n_idx)

    total_bin = b"".join(final_bin_chunks)
    out_gltf = {
        "asset": {"version": "2.0", "generator": "FullOfWater Hypercar Draco Pipeline"},
        "extensionsUsed": [
            "KHR_draco_mesh_compression",
            *([e for e in gltf.get("extensionsUsed", []) if e != "KHR_draco_mesh_compression"]),
        ],
        "extensionsRequired": ["KHR_draco_mesh_compression"],
        "scene": 0,
        "scenes": [{"name": f"{args.vehicle_id}_Scene", "nodes": [0]}],
        "nodes": out_nodes,
        "meshes": out_meshes,
        "materials": gltf.get("materials", []),
        "textures": gltf.get("textures", []),
        "samplers": gltf.get("samplers", []),
        "images": out_images,
        "accessors": out_accessors,
        "bufferViews": out_buffer_views,
        "buffers": [{"byteLength": len(total_bin)}],
    }

    apply_factory_clay_materials(
        out_gltf,
        args.vehicle_id,
        parts,
        len(out_images),
        clay_primary=args.clay_primary,
        clay_accent=args.clay_accent,
        clay_rim=args.clay_rim,
    )

    json_bytes = json.dumps(out_gltf, separators=(",", ":")).encode("utf-8")
    json_bytes += b" " * ((4 - (len(json_bytes) % 4)) % 4)
    total_len = 12 + 8 + len(json_bytes) + 8 + len(total_bin)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    json_hdr = struct.pack("<II", len(json_bytes), 0x4E4F534A)
    bin_hdr = struct.pack("<II", len(total_bin), 0x004E4942)
    out_path.write_bytes(header + json_hdr + json_bytes + bin_hdr + total_bin)

    report = {
        "vehicleId": args.vehicle_id,
        "outputPath": str(out_path),
        "bytes": out_path.stat().st_size,
        "mb": round(out_path.stat().st_size / 1048576, 2),
        "parts": len(parts),
        "tris": total_tris,
        "images": len(out_images),
        "wheelParts": wheel_counts,
        "hubs": {k: [round(v, 3) for v in val] for k, val in hubs.items()},
        "bounds": {
            "min": [round(v, 3) for v in world_bmin],
            "max": [round(v, 3) for v in world_bmax],
            "size": [round(world_bmax[i] - world_bmin[i], 3) for i in range(3)],
        },
    }
    if args.report_json:
        Path(args.report_json).write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
