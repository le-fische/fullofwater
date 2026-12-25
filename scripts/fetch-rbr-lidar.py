#!/usr/bin/env python3
"""
Build Red Bull Ring (Spielberg, Austria — 4.318 km, 10 turns) from OSM Relation 5309181
and enrich with live Land Steiermark 1m bare-earth ALS LiDAR DTM (EPSG:32633).

Outputs:
  - tracks/red_bull_ring/osm_red_bull_ring.json (with signedBankingRad, crownHeightM, lidarSource)
  - tracks/red_bull_ring/rbr_osm_extras.json (pit way 289111668 XZ + OSM grandstands/buildings)
  - tracks/red_bull_ring/rbr_lidar_1m.csv
  - tracks/red_bull_ring/rbr_pit_lidar_1m.csv (with --refresh-pit after calibrate-rbr-features.mjs)
  - tracks/red_bull_ring/dem.json (50m sampled, upsampled to 25m bare-earth Styrian Alps DEM)
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import csv
import json
import math
import pathlib
import threading
import time
import urllib.parse
import urllib.request

import numpy as np
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
TRACK_DIR = ROOT / "tracks" / "red_bull_ring"
TRACK_DIR.mkdir(parents=True, exist_ok=True)
OSM_PATH = TRACK_DIR / "osm_red_bull_ring.json"
EXTRAS_PATH = TRACK_DIR / "rbr_osm_extras.json"
FEATURES_PATH = TRACK_DIR / "features.json"
DEM_PATH = TRACK_DIR / "dem.json"
TRACK_CSV = TRACK_DIR / "rbr_lidar_1m.csv"
PIT_CSV = TRACK_DIR / "rbr_pit_lidar_1m.csv"
DEM_CACHE_CSV = TRACK_DIR / "rbr_dem_lidar_50m.csv"

CACHED_OVERPASS = pathlib.Path(
    "/Users/le/.gemini/antigravity/brain/cd209a27-2b2b-4c80-912f-f4c00e0d6a1c/scratch/rbr_research/rbr_overpass.json"
)
IDENTIFY_URL = (
    "https://gis.stmk.gv.at/arcgis/rest/services/OGD/"
    "ALSGelaendeinformation_1m_UTM33N/MapServer/identify"
)
LIDAR_SOURCE = "Land Steiermark ALS 1m Bare-Earth DTM (EPSG:32633)"
ORIGIN_LAT = 47.220
ORIGIN_LON = 14.765
SF_LAT = 47.21972
SF_LON = 14.76472

_tls = threading.local()


def get_transformer() -> Transformer:
    t = getattr(_tls, "transformer", None)
    if t is None:
        t = Transformer.from_crs("EPSG:4326", "EPSG:32633", always_xy=True)
        _tls.transformer = t
    return t


def ll_to_xz(lat: float, lon: float) -> tuple[float, float]:
    cos0 = math.cos(math.radians(ORIGIN_LAT))
    return ((lon - ORIGIN_LON) * 111320.0 * cos0, -(lat - ORIGIN_LAT) * 111320.0)


def local_xz_to_utm(x: float, z: float) -> tuple[float, float]:
    cos0 = math.cos(math.radians(ORIGIN_LAT))
    lat = ORIGIN_LAT - z / 111320.0
    lon = ORIGIN_LON + x / (111320.0 * cos0)
    ux, uy = get_transformer().transform(lon, lat)
    return float(ux), float(uy)


def query_dtm_point(ux: float, uy: float, retries: int = 5) -> float:
    url = (
        f"{IDENTIFY_URL}?f=json&geometry={ux:.2f},{uy:.2f}&geometryType=esriGeometryPoint"
        f"&sr=32633&layers=all:5&tolerance=1"
        f"&mapExtent={ux - 40.0:.2f},{uy - 40.0:.2f},{ux + 40.0:.2f},{uy + 40.0:.2f}"
        f"&imageDisplay=100,100,96&returnGeometry=false"
    )
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "FullOfWater-RBRLiDAR/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            results = data.get("results") or []
            for r in results:
                raw = (r.get("attributes") or {}).get("Stretch.Pixel Value")
                if raw is None or str(raw).lower() == "nodata":
                    continue
                val = float(raw)
                if math.isfinite(val) and 500.0 <= val <= 1500.0:
                    return val
            raise ValueError(f"No valid Styria DTM value at ({ux:.1f}, {uy:.1f})")
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.2 * (attempt + 1))
    raise RuntimeError(f"Failed RBR DTM query at ({ux:.1f}, {uy:.1f}): {last_err}")


def fetch_batch(coords: list[tuple[float, float]], label: str, workers: int = 20) -> tuple[list[float], int]:
    n = len(coords)
    out = [float("nan")] * n
    done = 0
    failed = 0
    t0 = time.time()
    lock = threading.Lock()

    def _task(idx: int) -> tuple[int, float | None]:
        try:
            return idx, query_dtm_point(coords[idx][0], coords[idx][1])
        except Exception:  # noqa: BLE001
            return idx, None

    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(_task, i) for i in range(n)]
        for fut in cf.as_completed(futs):
            idx, val = fut.result()
            with lock:
                done += 1
                if val is not None:
                    out[idx] = val
                else:
                    failed += 1
                if done % 200 == 0 or done == n:
                    print(f"  [{label}] {done}/{n} ({failed} failed, {time.time() - t0:.1f}s)", flush=True)
    return out, failed


def fill_nans_linear(arr: np.ndarray, cyclic: bool = False) -> np.ndarray:
    a = arr.copy()
    valid = np.isfinite(a)
    if not valid.any():
        raise RuntimeError("All RBR DTM samples returned NaN!")
    if valid.all():
        return a
    idx = np.arange(len(a))
    if cyclic:
        ext_idx = np.concatenate([idx[valid] - len(a), idx[valid], idx[valid] + len(a)])
        ext_val = np.concatenate([a[valid], a[valid], a[valid]])
        return np.interp(idx, ext_idx, ext_val)
    return np.interp(idx, idx[valid], a[valid])


def cyclic_gaussian_smooth(values: np.ndarray, step_m: float, sigma_m: float) -> np.ndarray:
    sigma_px = sigma_m / step_m
    half = max(3, int(math.ceil(sigma_px * 3.5)))
    offsets = np.arange(-half, half + 1, dtype=np.float64)
    kernel = np.exp(-0.5 * (offsets / sigma_px) ** 2)
    kernel /= kernel.sum()
    n = len(values)
    out = np.zeros(n, dtype=np.float64)
    for i in range(n):
        idx = (i + offsets.astype(int)) % n
        out[i] = float(np.dot(values[idx], kernel))
    return out


def load_or_fetch_overpass() -> dict:
    if CACHED_OVERPASS.exists():
        return json.loads(CACHED_OVERPASS.read_text(encoding="utf-8"))
    q = """[out:json][timeout:25];
(
  relation["name"~"Red Bull Ring"](47.213,14.752,47.229,14.775);
  way["highway"="raceway"](47.213,14.752,47.229,14.775);
  way["building"="grandstand"](47.213,14.752,47.229,14.775);
  way["leisure"="bleachers"](47.213,14.752,47.229,14.775);
);
out body geom;"""
    req = urllib.request.Request(
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
        data=urllib.parse.urlencode({"data": q}).encode(),
        headers={"User-Agent": "FullOfWater-RBROSM/1.0"},
    )
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))


def assemble_osm_geometry(raw: dict) -> tuple[list[list[float]], float, dict]:
    ways_by_id = {e["id"]: e for e in raw["elements"] if e["type"] == "way"}
    rel = next(e for e in raw["elements"] if e["type"] == "relation" and "Red Bull Ring" in (e.get("tags") or {}).get("name", ""))
    exclude = {289111668, 823820476, 1077423714}
    gp_ids = [m["ref"] for m in rel["members"] if m["type"] == "way" and m["ref"] not in exclude]
    segs = [ways_by_id[wid]["geometry"] for wid in gp_ids]
    chain = list(segs[0])
    used = {0}
    cos0 = math.cos(math.radians(ORIGIN_LAT))

    def dist_ll(a: dict, b: dict) -> float:
        return math.hypot((a["lat"] - b["lat"]) * 111320.0, (a["lon"] - b["lon"]) * 111320.0 * cos0)

    while len(used) < len(segs):
        best_idx, best_rev, best_d = -1, False, 1e9
        for idx, s in enumerate(segs):
            if idx in used:
                continue
            df = dist_ll(chain[-1], s[0])
            dr = dist_ll(chain[-1], s[-1])
            if df < best_d:
                best_idx, best_rev, best_d = idx, False, df
            if dr < best_d:
                best_idx, best_rev, best_d = idx, True, dr
        used.add(best_idx)
        seg = list(reversed(segs[best_idx])) if best_rev else list(segs[best_idx])
        chain.extend(seg[1:] if best_d < 2.0 else seg)

    xz = [ll_to_xz(p["lat"], p["lon"]) for p in chain]
    area = sum(xz[i][0] * xz[(i + 1) % len(xz)][1] - xz[(i + 1) % len(xz)][0] * xz[i][1] for i in range(len(xz))) * 0.5
    if area < 0:
        xz.reverse()

    sf_x, sf_z = ll_to_xz(SF_LAT, SF_LON)
    best_k = min(range(len(xz)), key=lambda i: math.hypot(xz[i][0] - sf_x, xz[i][1] - sf_z))
    xz = xz[best_k:] + xz[:best_k]

    cum = [0.0]
    for i in range(1, len(xz)):
        cum.append(cum[-1] + math.hypot(xz[i][0] - xz[i - 1][0], xz[i][1] - xz[i - 1][1]))
    total = cum[-1] + math.hypot(xz[0][0] - xz[-1][0], xz[0][1] - xz[-1][1])
    n5 = round(total / 5.0)
    pts5: list[list[float]] = []
    for k in range(n5):
        target = (k / n5) * total
        idx = 0
        while idx < len(cum) - 1 and cum[idx + 1] < target:
            idx += 1
        if idx < len(cum) - 1:
            f = (target - cum[idx]) / max(1e-6, cum[idx + 1] - cum[idx])
            px = xz[idx][0] + (xz[idx + 1][0] - xz[idx][0]) * f
            pz = xz[idx][1] + (xz[idx + 1][1] - xz[idx][1]) * f
        else:
            f = (target - cum[-1]) / max(1e-6, total - cum[-1])
            px = xz[-1][0] + (xz[0][0] - xz[-1][0]) * f
            pz = xz[-1][1] + (xz[0][1] - xz[-1][1]) * f
        pts5.append([round(px, 2), 680.0, round(pz, 2)])

    pit_way = ways_by_id[289111668]
    pit_xz = [[round(v[0], 2), round(v[1], 2)] for v in (ll_to_xz(p["lat"], p["lon"]) for p in pit_way["geometry"])]

    grandstands: list[dict] = []
    buildings: list[dict] = []
    for w in raw["elements"]:
        if w["type"] != "way":
            continue
        tags = w.get("tags") or {}
        b_type = tags.get("building")
        leisure = tags.get("leisure")
        if b_type != "grandstand" and leisure != "bleachers":
            continue
        g = w.get("geometry") or []
        if len(g) < 3:
            continue
        poly = [ll_to_xz(p["lat"], p["lon"]) for p in g[:-1]] if g[0] == g[-1] else [ll_to_xz(p["lat"], p["lon"]) for p in g]
        if len(poly) < 3:
            continue
        cx = sum(p[0] for p in poly) / len(poly)
        cz = sum(p[1] for p in poly) / len(poly)
        # Estimate principal axis from longest edge
        longest = 0.0
        yaw = 0.0
        for i in range(len(poly)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            el = math.hypot(b[0] - a[0], b[1] - a[1])
            if el > longest:
                longest = el
                yaw = math.atan2(b[0] - a[0], b[1] - a[1])
        cy, sy = math.cos(yaw), math.sin(yaw)
        # Project vertices into local (u = across, v = along)
        us = [(p[0] - cx) * cy - (p[1] - cz) * sy for p in poly]
        vs = [(p[0] - cx) * sy + (p[1] - cz) * cy for p in poly]
        w_m = max(6.0, max(us) - min(us))
        l_m = max(10.0, max(vs) - min(vs))
        grandstands.append({
            "x": round(cx, 1),
            "z": round(cz, 1),
            "lengthM": round(l_m, 1),
            "widthM": round(w_m, 1),
            "yawRad": round(yaw, 4),
            "heightM": 13.5,
            "tiers": 10 if l_m > 60 else 8,
            "roofColorHex": 0x1e293b,
            "seatColorHex": 0xdc2626,
            "label": tags.get("name") or "Red Bull Ring Grandstand",
        })

    extras = {"pitWayXz": pit_xz, "grandstands": grandstands, "buildings": buildings}
    return pts5, round(total, 1), extras


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--refresh-pit", action="store_true")
    parser.add_argument("--skip-dem", action="store_true")
    args = parser.parse_args()

    if args.refresh or not OSM_PATH.exists() or not EXTRAS_PATH.exists():
        raw = load_or_fetch_overpass()
        pts, total_m, extras = assemble_osm_geometry(raw)
        EXTRAS_PATH.write_text(json.dumps(extras), encoding="utf-8")
        step_m = 5.0
        print(f"Assembled Red Bull Ring OSM loop: {len(pts)} pts, total={total_m:.1f}m, pitPts={len(extras['pitWayXz'])}, stands={len(extras['grandstands'])}")
    else:
        osm_existing = json.loads(OSM_PATH.read_text(encoding="utf-8"))
        pts = osm_existing["points"]
        total_m = float(osm_existing["total"])
        step_m = float(osm_existing.get("step", 5.0))
    n = len(pts)

    # 1. Track centerline + +/-4.8m cross-slope from 1m bare-earth ALS DTM
    if args.refresh or not TRACK_CSV.exists():
        print(f"Fetching {n * 3} Styria 1m bare-earth ALS DTM points for Red Bull Ring...")
        coords: list[tuple[float, float]] = []
        for i in range(n):
            p_prev = pts[(i - 1) % n]
            p_next = pts[(i + 1) % n]
            tx = p_next[0] - p_prev[0]
            tz = p_next[2] - p_prev[2]
            tl = math.hypot(tx, tz) or 1.0
            tx /= tl
            tz /= tl
            dl_x, dl_z = tz, -tx  # +b = driver LEFT
            cx, cz = pts[i][0], pts[i][2]
            coords.append(local_xz_to_utm(cx, cz))
            coords.append(local_xz_to_utm(cx + dl_x * 4.8, cz + dl_z * 4.8))
            coords.append(local_xz_to_utm(cx - dl_x * 4.8, cz - dl_z * 4.8))
        vals, failed = fetch_batch(coords, "RBRTrack", workers=20)
        if failed > n * 3 * 0.05:
            raise RuntimeError(f"Too many RBR DTM failures: {failed}/{n*3}")
        arr_c = fill_nans_linear(np.array(vals[0::3], dtype=np.float64), cyclic=True)
        arr_l = fill_nans_linear(np.array(vals[1::3], dtype=np.float64), cyclic=True)
        arr_r = fill_nans_linear(np.array(vals[2::3], dtype=np.float64), cyclic=True)
        with TRACK_CSV.open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["idx", "dist_m", "x", "z", "y_center", "y_left", "y_right"])
            for i in range(n):
                w.writerow([i, round(i * step_m, 2), pts[i][0], pts[i][2], f"{arr_c[i]:.3f}", f"{arr_l[i]:.3f}", f"{arr_r[i]:.3f}"])
        print(f"Wrote {TRACK_CSV} (failures filled={failed})")

    rows = list(csv.DictReader(TRACK_CSV.open("r", encoding="utf-8")))
    y_raw = np.array([float(r["y_center"]) for r in rows], dtype=np.float64)
    y_left_raw = np.array([float(r["y_left"]) for r in rows], dtype=np.float64)
    y_right_raw = np.array([float(r["y_right"]) for r in rows], dtype=np.float64)

    # Bridge the L103 main-straight tunnel underpass (230..265m) where bare-earth ALS drops -7.2m to the road beneath
    def bridge_spans(arr: np.ndarray, spans_m: list[tuple[float, float]]) -> np.ndarray:
        out = arr.copy()
        for s0, s1 in spans_m:
            i0 = max(0, int(round(s0 / step_m)))
            i1 = min(n - 1, int(round(s1 / step_m)))
            v0, v1 = out[i0], out[i1]
            for k in range(i0 + 1, i1):
                t = (k - i0) / max(1, i1 - i0)
                out[k] = v0 + (v1 - v0) * t
        return out

    dtm_bridges = [(230.0, 265.0)]
    y_bridged = bridge_spans(y_raw, dtm_bridges)
    y_left_bridged = bridge_spans(y_left_raw, dtm_bridges)
    y_right_bridged = bridge_spans(y_right_raw, dtm_bridges)

    y_smooth = cyclic_gaussian_smooth(y_bridged, step_m, sigma_m=14.0)
    raw_bank = np.clip(np.arctan2(y_left_bridged - y_right_bridged, 9.6), -math.radians(8.0), math.radians(8.0))
    bank_smooth = cyclic_gaussian_smooth(raw_bank, step_m, sigma_m=18.0)
    crown = np.array([0.068 * max(0.0, 1.0 - abs(b) / 0.055) for b in bank_smooth], dtype=np.float64)

    for i in range(n):
        pts[i][1] = round(float(y_smooth[i]), 3)

    osm_obj = {
        "name": "Red Bull Ring",
        "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
        "step": step_m,
        "total": total_m,
        "points": pts,
        "segments": [
            {"name": "Start/Finish Straight", "s": 0},
            {"name": "Niki Lauda Kurve (T1)", "s": 330},
            {"name": "Turn 2 Uphill", "s": 680},
            {"name": "Remus (T3)", "s": 1270},
            {"name": "Schlossgold (T4)", "s": 2075},
            {"name": "Turn 5", "s": 2340},
            {"name": "Rauch (T6)", "s": 2545},
            {"name": "Würth Kurve (T7–T8)", "s": 2900},
            {"name": "Rindt (T9)", "s": 3625},
            {"name": "Red Bull Mobile (T10)", "s": 3865},
        ],
        "signedBankingRad": [round(float(b), 6) for b in bank_smooth],
        "crownHeightM": [round(float(c), 4) for c in crown],
        "lidarSource": LIDAR_SOURCE,
    }
    OSM_PATH.write_text(json.dumps(osm_obj), encoding="utf-8")
    print(
        f"Updated {OSM_PATH.name}: Y=[{y_smooth.min():.2f}..{y_smooth.max():.2f}] "
        f"(delta={y_smooth.max()-y_smooth.min():.2f}m), "
        f"bank=[{math.degrees(bank_smooth.min()):.2f}°..{math.degrees(bank_smooth.max()):.2f}°]"
    )

    # 2. Pit roadway LiDAR CSV
    if FEATURES_PATH.exists() and (args.refresh or args.refresh_pit or not PIT_CSV.exists()):
        feat = json.loads(FEATURES_PATH.read_text(encoding="utf-8"))
        rp = feat.get("pitLane", {}).get("roadwayPoints") or []
        if rp:
            print(f"Fetching {len(rp)} Styria 1m ALS DTM points for Red Bull Ring pit roadway...")
            pcoords = [local_xz_to_utm(p["x"], p["z"]) for p in rp]
            pvals, pfail = fetch_batch(pcoords, "RBRPit", workers=20)
            p_arr = fill_nans_linear(np.array(pvals, dtype=np.float64), cyclic=False)
            with PIT_CSV.open("w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(["idx", "trackDistM", "x", "z", "y_lidar"])
                for k, p in enumerate(rp):
                    w.writerow([k, p["trackDistM"], p["x"], p["z"], f"{p_arr[k]:.3f}"])
            print(f"Wrote {PIT_CSV} ({len(rp)} stations, {pfail} failed)")

    # 3. Bare-earth Styrian Alps DEM grid (50m -> bilinear 25m)
    if not args.skip_dem:
        xs = [p[0] for p in pts]
        zs = [p[2] for p in pts]
        margin = 450.0
        x0 = math.floor((min(xs) - margin) / 50.0) * 50.0
        x1 = math.ceil((max(xs) + margin) / 50.0) * 50.0
        z0 = math.floor((min(zs) - margin) / 50.0) * 50.0
        z1 = math.ceil((max(zs) + margin) / 50.0) * 50.0
        step50 = 50.0
        nx50 = int(round((x1 - x0) / step50)) + 1
        nz50 = int(round((z1 - z0) / step50)) + 1

        if args.refresh or not DEM_CACHE_CSV.exists():
            print(f"Fetching RBR bare-earth DEM grid {nx50}x{nz50} ({nx50*nz50} points @ 50m)...")
            dcoords = [
                local_xz_to_utm(x0 + ix * step50, z0 + iz * step50)
                for iz in range(nz50)
                for ix in range(nx50)
            ]
            dvals, dfail = fetch_batch(dcoords, "RBRDEM", workers=24)
            if dfail > len(dvals) * 0.05:
                raise RuntimeError(f"Too many RBR DEM failures: {dfail}/{len(dvals)}")
            grid50 = np.array(dvals, dtype=np.float64).reshape((nz50, nx50))
            med = float(np.nanmedian(grid50))
            for _ in range(4):
                bad = ~np.isfinite(grid50)
                if not bad.any():
                    break
                nxt = grid50.copy()
                for iz, ix in zip(*np.where(bad)):
                    nb = grid50[max(0, iz - 1):iz + 2, max(0, ix - 1):ix + 2]
                    ok = nb[np.isfinite(nb)]
                    nxt[iz, ix] = float(ok.mean()) if len(ok) else med
                grid50 = nxt
            grid50 = np.where(np.isfinite(grid50), grid50, med)
            with DEM_CACHE_CSV.open("w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(["iz", "ix", "x", "z", "h"])
                for iz in range(nz50):
                    for ix in range(nx50):
                        w.writerow([iz, ix, x0 + ix * step50, z0 + iz * step50, f"{grid50[iz, ix]:.2f}"])
            print(f"Wrote {DEM_CACHE_CSV} (failures filled={dfail})")

        drows = list(csv.DictReader(DEM_CACHE_CSV.open("r", encoding="utf-8")))
        grid50 = np.zeros((nz50, nx50), dtype=np.float64)
        for r in drows:
            grid50[int(r["iz"]), int(r["ix"])] = float(r["h"])

        step25 = 25.0
        nx25 = (nx50 - 1) * 2 + 1
        nz25 = (nz50 - 1) * 2 + 1
        h25: list[float] = []
        for iz in range(nz25):
            fz = iz * 0.5
            iz0 = min(nz50 - 2, int(fz))
            tz = fz - iz0
            for ix in range(nx25):
                fx = ix * 0.5
                ix0 = min(nx50 - 2, int(fx))
                tx = fx - ix0
                v = (
                    grid50[iz0, ix0] * (1 - tx) * (1 - tz)
                    + grid50[iz0, ix0 + 1] * tx * (1 - tz)
                    + grid50[iz0 + 1, ix0] * (1 - tx) * tz
                    + grid50[iz0 + 1, ix0 + 1] * tx * tz
                )
                h25.append(round(float(v), 2))
        DEM_PATH.write_text(
            json.dumps({"x0": x0, "z0": z0, "step": step25, "nx": nx25, "nz": nz25, "h": h25}),
            encoding="utf-8",
        )
        print(f"Wrote {DEM_PATH.name}: {nx25}x{nz25} @ 25m, H=[{min(h25):.1f}..{max(h25):.1f}]m")


if __name__ == "__main__":
    main()
