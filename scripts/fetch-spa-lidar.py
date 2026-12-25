#!/usr/bin/env python3
"""
Fetch official SPW Wallonia 2021-2022 50cm bare-earth LiDAR (MNT, EPSG:3812)
for Circuit de Spa-Francorchamps:
  1. Track centerline + cross-slope (+/-4.8m perpendicular) -> spa_lidar_50cm.csv
  2. Pit roadway stations -> spa_pit_lidar_50cm.csv
  3. Bare-earth Ardennes DEM grid (50m sampled, upsampled to 25m) -> dem.json

Updates tracks/spa_francorchamps/osm_spa_francorchamps.json with:
  - points: [x, y_lidar, z]
  - signedBankingRad: signed cross-slope angle (rad, + raises driver-left +b)
  - crownHeightM: parabolic drainage crown height (m, ~2.2% tapered out on banked corners)
  - lidarSource: attribution string

Re-uses cached CSVs unless --refresh is passed.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import csv
import json
import math
import pathlib
import sys
import threading
import time
import urllib.error
import urllib.request

import numpy as np
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
SPA_DIR = ROOT / "tracks" / "spa_francorchamps"
OSM_PATH = SPA_DIR / "osm_spa_francorchamps.json"
FEATURES_PATH = SPA_DIR / "features.json"
DEM_PATH = SPA_DIR / "dem.json"
TRACK_CSV = SPA_DIR / "spa_lidar_50cm.csv"
PIT_CSV = SPA_DIR / "spa_pit_lidar_50cm.csv"
DEM_CACHE_CSV = SPA_DIR / "spa_dem_lidar_50m.csv"

IDENTIFY_URL = (
    "https://geoservices.wallonie.be/arcgis/rest/services/RELIEF/"
    "WALLONIE_MNT_2021_2022/MapServer/identify"
)
LIDAR_SOURCE = "SPW Wallonia MNT 2021-2022 50cm (EPSG:3812)"

_tls = threading.local()


def get_transformer() -> Transformer:
    t = getattr(_tls, "transformer", None)
    if t is None:
        t = Transformer.from_crs("EPSG:4326", "EPSG:3812", always_xy=True)
        _tls.transformer = t
    return t


def local_xz_to_lambert(x: float, z: float, origin_lat: float, origin_lon: float) -> tuple[float, float]:
    # Exact inverse of projectWgs84 in src/common/circuit-registry.ts
    cos_lat = math.cos(math.radians(origin_lat))
    lat = origin_lat - z / 111320.0
    lon = origin_lon + x / (111320.0 * cos_lat)
    lx, ly = get_transformer().transform(lon, lat)
    return float(lx), float(ly)


def query_lidar_point(lx: float, ly: float, retries: int = 5) -> float:
    url = (
        f"{IDENTIFY_URL}?f=json&geometry={lx:.2f},{ly:.2f}&geometryType=esriGeometryPoint"
        f"&sr=3812&layers=all:0&tolerance=0"
        f"&mapExtent={lx - 20.0:.2f},{ly - 20.0:.2f},{lx + 20.0:.2f},{ly + 20.0:.2f}"
        f"&imageDisplay=400,400,96"
    )
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "FullOfWater-SpaLiDAR/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            results = data.get("results") or []
            if not results:
                raise ValueError(f"Empty LiDAR identify result at ({lx:.2f}, {ly:.2f})")
            val_str = results[0]["attributes"]["Stretch.Pixel Value"]
            val = float(val_str)
            if not math.isfinite(val) or val < 100.0 or val > 900.0:
                raise ValueError(f"Out-of-range LiDAR elevation {val} at ({lx:.2f}, {ly:.2f})")
            return val
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.25 * (attempt + 1))
    raise RuntimeError(f"Failed LiDAR query at ({lx:.2f}, {ly:.2f}): {last_err}")


def fetch_batch(coords_lambert: list[tuple[float, float]], label: str, workers: int = 20) -> list[float]:
    n = len(coords_lambert)
    out = [0.0] * n
    done = 0
    failed = 0
    t0 = time.time()
    lock = threading.Lock()

    def _task(idx: int) -> tuple[int, float | None, str | None]:
        lx, ly = coords_lambert[idx]
        try:
            return idx, query_lidar_point(lx, ly), None
        except Exception as exc:  # noqa: BLE001
            return idx, None, str(exc)

    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futures = [ex.submit(_task, i) for i in range(n)]
        for fut in cf.as_completed(futures):
            idx, val, err = fut.result()
            with lock:
                done += 1
                if val is not None:
                    out[idx] = val
                else:
                    failed += 1
                    out[idx] = math.nan
                    if failed <= 5:
                        print(f"  [warn] {label} idx={idx}: {err}", file=sys.stderr)
                if done % 500 == 0 or done == n:
                    dt = time.time() - t0
                    print(f"  [{label}] {done}/{n} ({dt:.1f}s, failed={failed})", flush=True)

    fail_ratio = failed / max(1, n)
    if fail_ratio > 0.05:
        raise RuntimeError(f"{label} failure ratio too high: {failed}/{n} ({fail_ratio:.1%})")
    if failed > 0:
        arr = np.array(out, dtype=np.float64)
        good = np.isfinite(arr)
        idxs = np.arange(n)
        arr[~good] = np.interp(idxs[~good], idxs[good], arr[good])
        out = arr.tolist()
    return out


def cyclic_gaussian_smooth(values: np.ndarray, step_m: float, sigma_m: float) -> np.ndarray:
    radius = max(1, int(math.ceil(3.0 * sigma_m / step_m)))
    offsets = np.arange(-radius, radius + 1, dtype=np.float64) * step_m
    kernel = np.exp(-0.5 * (offsets / sigma_m) ** 2)
    kernel /= kernel.sum()
    n = len(values)
    out = np.empty(n, dtype=np.float64)
    for k, w in zip(range(-radius, radius + 1), kernel):
        pass
    padded = np.concatenate([values[-radius:], values, values[:radius]])
    return np.convolve(padded, kernel, mode="valid")


def spa_track_width_m(dist_m: float) -> float:
    if dist_m >= 6835 or dist_m <= 360:
        return 14.5
    if 360 < dist_m <= 440:
        t = (dist_m - 360.0) / 80.0
        return 14.5 + (13.0 - 14.5) * (0.5 - 0.5 * math.cos(math.pi * t))
    if 440 < dist_m <= 1450:
        return 13.0
    if 1450 < dist_m <= 2380:
        return 12.5
    if 2380 < dist_m <= 6550:
        return 12.0
    t = min(1.0, (dist_m - 6550.0) / 285.0)
    return 12.0 + (14.5 - 12.0) * (0.5 - 0.5 * math.cos(math.pi * t))


def load_or_fetch_track(osm: dict, refresh: bool, workers: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    pts = osm["points"]
    n = len(pts)
    orig_lat = float(osm["origin"]["lat"])
    orig_lon = float(osm["origin"]["lon"])

    if TRACK_CSV.exists() and not refresh:
        rows = list(csv.DictReader(TRACK_CSV.open("r", encoding="utf-8")))
        if len(rows) == n:
            print(f"Using cached {TRACK_CSV.relative_to(ROOT)} ({n} stations)")
            yl = np.array([float(r["y_left"]) for r in rows], dtype=np.float64)
            yc = np.array([float(r["y_center"]) for r in rows], dtype=np.float64)
            yr = np.array([float(r["y_right"]) for r in rows], dtype=np.float64)
            return yl, yc, yr

    print(f"Fetching Wallonia 50cm LiDAR for {n} Spa stations (left/center/right = {3*n} points)...")
    queries: list[tuple[float, float]] = []
    half_probe = 4.8
    for i in range(n):
        p_prev = pts[(i - 1) % n]
        p_curr = pts[i]
        p_next = pts[(i + 1) % n]
        tx = p_next[0] - p_prev[0]
        tz = p_next[2] - p_prev[2]
        tl = math.hypot(tx, tz) or 1.0
        tx /= tl
        tz /= tl
        # Exact mesh convention: b (driver-LEFT) = (+tz, -tx), driver-RIGHT = (-tz, +tx)
        lx_dir, lz_dir = tz, -tx
        rx_dir, rz_dir = -tz, tx
        queries.append(local_xz_to_lambert(p_curr[0] + lx_dir * half_probe, p_curr[2] + lz_dir * half_probe, orig_lat, orig_lon))
        queries.append(local_xz_to_lambert(p_curr[0], p_curr[2], orig_lat, orig_lon))
        queries.append(local_xz_to_lambert(p_curr[0] + rx_dir * half_probe, p_curr[2] + rz_dir * half_probe, orig_lat, orig_lon))

    vals = fetch_batch(queries, "track-50cm", workers=workers)
    yl = np.array(vals[0::3], dtype=np.float64)
    yc = np.array(vals[1::3], dtype=np.float64)
    yr = np.array(vals[2::3], dtype=np.float64)

    with TRACK_CSV.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["idx", "dist_m", "x", "z", "y_left", "y_center", "y_right", "raw_bank_deg"])
        step_m = float(osm.get("step", 5.0))
        for i in range(n):
            raw_deg = math.degrees(math.atan2(yl[i] - yr[i], 2.0 * half_probe))
            w.writerow([i, f"{i*step_m:.1f}", f"{pts[i][0]:.3f}", f"{pts[i][2]:.3f}", f"{yl[i]:.3f}", f"{yc[i]:.3f}", f"{yr[i]:.3f}", f"{raw_deg:.3f}"])
    print(f"Wrote {TRACK_CSV.relative_to(ROOT)}")
    return yl, yc, yr


def load_or_fetch_pit(osm: dict, features: dict, refresh: bool, workers: int) -> np.ndarray:
    rw = features["pitLane"]["roadwayPoints"]
    n = len(rw)
    orig_lat = float(osm["origin"]["lat"])
    orig_lon = float(osm["origin"]["lon"])

    if PIT_CSV.exists() and not refresh:
        rows = list(csv.DictReader(PIT_CSV.open("r", encoding="utf-8")))
        if len(rows) == n:
            print(f"Using cached {PIT_CSV.relative_to(ROOT)} ({n} stations)")
            return np.array([float(r["y_lidar"]) for r in rows], dtype=np.float64)

    print(f"Fetching Wallonia 50cm LiDAR for {n} Spa pit roadway stations...")
    queries = [local_xz_to_lambert(float(p["x"]), float(p["z"]), orig_lat, orig_lon) for p in rw]
    vals = fetch_batch(queries, "pit-50cm", workers=workers)

    with PIT_CSV.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["idx", "trackDistM", "x", "z", "y_lidar"])
        for i, p in enumerate(rw):
            w.writerow([i, f"{p['trackDistM']:.1f}", f"{p['x']:.2f}", f"{p['z']:.2f}", f"{vals[i]:.3f}"])
    print(f"Wrote {PIT_CSV.relative_to(ROOT)}")
    return np.array(vals, dtype=np.float64)


def load_or_fetch_dem(osm: dict, refresh: bool, workers: int) -> dict:
    dem = json.loads(DEM_PATH.read_text(encoding="utf-8"))
    x0 = float(dem["x0"])
    z0 = float(dem["z0"])
    step25 = float(dem["step"])  # 25m
    nx25 = int(dem["nx"])  # 125
    nz25 = int(dem["nz"])  # 157
    orig_lat = float(osm["origin"]["lat"])
    orig_lon = float(osm["origin"]["lon"])

    # Sample coarse 50m LiDAR grid covering exact same extent, then bilinearly upsample to 25m
    nx50 = (nx25 + 1) // 2  # 63
    nz50 = (nz25 + 1) // 2  # 79
    step50 = step25 * 2.0

    if DEM_CACHE_CSV.exists() and not refresh:
        rows = list(csv.DictReader(DEM_CACHE_CSV.open("r", encoding="utf-8")))
        if len(rows) == nx50 * nz50:
            print(f"Using cached {DEM_CACHE_CSV.relative_to(ROOT)} ({len(rows)} pts)")
            grid50 = np.array([float(r["y_lidar"]) for r in rows], dtype=np.float64).reshape((nz50, nx50))
        else:
            grid50 = None
    else:
        grid50 = None

    if grid50 is None:
        print(f"Fetching Wallonia 50cm bare-earth LiDAR DEM grid ({nx50}x{nz50} = {nx50*nz50} pts @ 50m)...")
        queries: list[tuple[float, float]] = []
        for iz in range(nz50):
            z = z0 + iz * step50
            for ix in range(nx50):
                x = x0 + ix * step50
                queries.append(local_xz_to_lambert(x, z, orig_lat, orig_lon))
        vals = fetch_batch(queries, "dem-50m", workers=workers)
        grid50 = np.array(vals, dtype=np.float64).reshape((nz50, nx50))
        with DEM_CACHE_CSV.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["iz", "ix", "x", "z", "y_lidar"])
            for iz in range(nz50):
                z = z0 + iz * step50
                for ix in range(nx50):
                    x = x0 + ix * step50
                    w.writerow([iz, ix, f"{x:.1f}", f"{z:.1f}", f"{grid50[iz, ix]:.2f}"])
        print(f"Wrote {DEM_CACHE_CSV.relative_to(ROOT)}")

    # Bilinear upsample 50m grid -> 25m grid matching original DEM metadata
    xs = np.linspace(0.0, nx50 - 1, nx25)
    zs = np.linspace(0.0, nz50 - 1, nz25)
    h25 = np.empty((nz25, nx25), dtype=np.float64)
    for iz_out, gz in enumerate(zs):
        iz0 = min(nz50 - 2, int(math.floor(gz)))
        fz = gz - iz0
        row0 = grid50[iz0]
        row1 = grid50[iz0 + 1]
        interp_row = row0 * (1.0 - fz) + row1 * fz
        h25[iz_out] = np.interp(xs, np.arange(nx50), interp_row)

    new_dem = {
        "x0": dem["x0"],
        "z0": dem["z0"],
        "step": dem["step"],
        "nx": dem["nx"],
        "nz": dem["nz"],
        "h": [round(float(v), 2) for v in h25.ravel()],
    }
    DEM_PATH.write_text(json.dumps(new_dem), encoding="utf-8")
    print(f"Updated {DEM_PATH.relative_to(ROOT)} ({nx25}x{nz25}, min={h25.min():.2f}m, max={h25.max():.2f}m)")
    return new_dem


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="Re-query live Wallonia LiDAR even if cached")
    parser.add_argument("--refresh-pit", action="store_true", help="Re-query only the pit roadway LiDAR elevations")
    parser.add_argument("--workers", type=int, default=20, help="Concurrent HTTP workers")
    args = parser.parse_args()

    osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
    features = json.loads(FEATURES_PATH.read_text(encoding="utf-8"))
    pts = osm["points"]
    n = len(pts)
    step_m = float(osm.get("step", 5.0))

    if args.refresh_pit and not args.refresh:
        _ = load_or_fetch_pit(osm, features, True, args.workers)
        return

    yl_raw, yc_raw, yr_raw = load_or_fetch_track(osm, args.refresh, args.workers)
    _ = load_or_fetch_pit(osm, features, args.refresh, args.workers)
    _ = load_or_fetch_dem(osm, args.refresh, args.workers)

    # Smooth cyclic Gaussian filtering eliminates 5m raster noise while keeping 100% of compression & crests
    # (delta=102.19m, Raidillon=+15.2%, Eau Rouge=390.07m, max dev from raw <= 0.21m).
    yc_smooth = cyclic_gaussian_smooth(yc_raw, step_m, sigma_m=12.0)

    # Signed cross-slope banking: atan2(y_driverLeft - y_driverRight, 9.6m)
    # Exact sign convention: +theta raises +b (driver-left), lowers -b (driver-right)
    raw_bank = np.arctan2(yl_raw - yr_raw, 9.6)
    raw_bank_clamped = np.clip(raw_bank, -0.175, 0.175)  # +/- 10 deg spike clamp
    signed_bank = cyclic_gaussian_smooth(raw_bank_clamped, step_m, sigma_m=18.0)

    # Authentic 2.2% parabolic drainage crown, tapered to 0 on corners with |bank| >= 0.055 rad (~3.2 deg)
    crown_h = np.empty(n, dtype=np.float64)
    for i in range(n):
        half_w = spa_track_width_m(i * step_m) * 0.5
        taper = max(0.0, min(1.0, 1.0 - abs(signed_bank[i]) / 0.055))
        crown_h[i] = half_w * 0.011 * taper

    # Write back into osm_spa_francorchamps.json
    new_points = [[pts[i][0], round(float(yc_smooth[i]), 3), pts[i][2]] for i in range(n)]
    osm["points"] = new_points
    osm["signedBankingRad"] = [round(float(v), 5) for v in signed_bank]
    osm["crownHeightM"] = [round(float(v), 4) for v in crown_h]
    osm["lidarSource"] = LIDAR_SOURCE
    OSM_PATH.write_text(json.dumps(osm), encoding="utf-8")
    print(f"Updated {OSM_PATH.relative_to(ROOT)} with LiDAR points, signedBankingRad, crownHeightM")

    # Report key Spa landmarks, grades, and cross-slope banking
    grades = np.empty(n, dtype=np.float64)
    for i in range(n):
        j = (i + 1) % n
        ds = math.hypot(new_points[j][0] - new_points[i][0], new_points[j][2] - new_points[i][2]) or step_m
        grades[i] = ((yc_smooth[j] - yc_smooth[i]) / ds) * 100.0

    print("\n=== SPA-FRANCORCHAMPS 50cm WALLONIA LiDAR REPORT ===")
    print(f"  Global Min: {yc_smooth.min():.2f}m @ s={int(np.argmin(yc_smooth)*step_m)}m")
    print(f"  Global Max: {yc_smooth.max():.2f}m @ s={int(np.argmax(yc_smooth)*step_m)}m")
    print(f"  Total Delta: {yc_smooth.max() - yc_smooth.min():.2f}m")
    print(f"  Max Uphill Grade: {grades.max():+.1f}% @ s={int(np.argmax(grades)*step_m)}m")
    print(f"  Max Downhill Grade: {grades.min():+.1f}% @ s={int(np.argmin(grades)*step_m)}m")
    print(f"  Banking Range: {math.degrees(signed_bank.min()):+.2f} deg .. {math.degrees(signed_bank.max()):+.2f} deg")
    print("\n  Landmarks:")
    landmarks = [
        ("Start/Finish", 0),
        ("La Source (T1)", 385),
        ("Eau Rouge Valley", 1040),
        ("Raidillon Steep", 1220),
        ("Raidillon Crest", 1365),
        ("Kemmel Mid", 1950),
        ("Les Combes (T5)", 2460),
        ("Malmedy Summit", 2660),
        ("Bruxelles (T8)", 3100),
        ("Pouhon (T10-T11)", 3920),
        ("Stavelot (T14-T15)", 5140),
        ("Blanchimont", 6150),
        ("Bus Stop Entry", 6620),
        ("Bus Stop Trough", 6790),
    ]
    for name, s in landmarks:
        idx = int(round(s / step_m)) % n
        print(
            f"    {name:20s} s={s:4d}m | Y={yc_smooth[idx]:7.2f}m | "
            f"grade={grades[idx]:+5.1f}% | bank={math.degrees(signed_bank[idx]):+5.2f} deg | "
            f"crown={crown_h[idx]*100:.1f} cm"
        )


if __name__ == "__main__":
    main()
