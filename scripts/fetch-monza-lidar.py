#!/usr/bin/env python3
"""
Fetch official Regione Lombardia MATTM 5m bare-earth LiDAR DTM (EPSG:32632)
for Autodromo Nazionale Monza (5.795 km, 11 turns):
  1. Track centerline + cross-slope (+/-6.0m perpendicular) -> monza_lidar_5m.csv
  2. Pit roadway stations -> monza_pit_lidar_5m.csv
  3. Bare-earth Parco di Monza DEM grid (50m sampled, upsampled to 25m) -> dem.json

Updates tracks/monza/osm_monza.json with points, signedBankingRad, crownHeightM,
lidarSource, and authentic Monza turn segments.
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
import urllib.request

import numpy as np
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
TRACK_DIR = ROOT / "tracks" / "monza"
OSM_PATH = TRACK_DIR / "osm_monza.json"
FEATURES_PATH = TRACK_DIR / "features.json"
DEM_PATH = TRACK_DIR / "dem.json"
TRACK_CSV = TRACK_DIR / "monza_lidar_5m.csv"
PIT_CSV = TRACK_DIR / "monza_pit_lidar_5m.csv"
DEM_CACHE_CSV = TRACK_DIR / "monza_dem_lidar_50m.csv"

IDENTIFY_URL = (
    "https://www.cartografia.servizirl.it/arcgis/rest/services/"
    "wms/DTM5_RL_wms/MapServer/identify"
)
LIDAR_SOURCE = "Regione Lombardia MATTM LiDAR DTM 5m (EPSG:32632)"

_tls = threading.local()


def get_transformer() -> Transformer:
    t = getattr(_tls, "transformer", None)
    if t is None:
        t = Transformer.from_crs("EPSG:4326", "EPSG:32632", always_xy=True)
        _tls.transformer = t
    return t


def local_xz_to_utm(x: float, z: float, origin_lat: float, origin_lon: float) -> tuple[float, float]:
    cos_lat = math.cos(math.radians(origin_lat))
    lat = origin_lat - z / 111320.0
    lon = origin_lon + x / (111320.0 * cos_lat)
    ux, uy = get_transformer().transform(lon, lat)
    return float(ux), float(uy)


def query_dtm_point(ux: float, uy: float, retries: int = 5) -> float:
    url = (
        f"{IDENTIFY_URL}?f=json&geometry={ux:.2f},{uy:.2f}&geometryType=esriGeometryPoint"
        f"&sr=32632&layers=all:2&tolerance=1"
        f"&mapExtent={ux - 50.0:.2f},{uy - 50.0:.2f},{ux + 50.0:.2f},{uy + 50.0:.2f}"
        f"&imageDisplay=100,100,96&returnGeometry=false"
    )
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "FullOfWater-MonzaLiDAR/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            results = data.get("results") or []
            for r in results:
                attrs = r.get("attributes") or {}
                raw = attrs.get("Stretch.Pixel Value")
                if raw is None or str(raw).lower() == "nodata":
                    continue
                val = float(raw)
                if math.isfinite(val) and 120.0 <= val <= 300.0:
                    return val
            raise ValueError(f"No valid DTM5 value at ({ux:.1f}, {uy:.1f}): {results[:1]}")
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.2 * (attempt + 1))
    raise RuntimeError(f"Failed Monza DTM5 query at ({ux:.1f}, {uy:.1f}): {last_err}")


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
                if done % 250 == 0 or done == n:
                    print(f"  [{label}] {done}/{n} ({failed} failed, {time.time() - t0:.1f}s)", flush=True)
    return out, failed


def fill_nans_linear(arr: np.ndarray, cyclic: bool = False) -> np.ndarray:
    a = arr.copy()
    valid = np.isfinite(a)
    if not valid.any():
        raise RuntimeError("All DTM samples returned NaN!")
    if valid.all():
        return a
    idx = np.arange(len(a))
    if cyclic:
        ext_idx = np.concatenate([idx[valid] - len(a), idx[valid], idx[valid] + len(a)])
        ext_val = np.concatenate([a[valid], a[valid], a[valid]])
        return np.interp(idx, ext_idx, ext_val)
    return np.interp(idx, idx[valid], a[valid])


def cyclic_gaussian_smooth(values: np.ndarray, step_m: float, sigma_m: float) -> np.ndarray:
    if sigma_m <= 0.1:
        return values.copy()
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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--refresh-pit", action="store_true")
    parser.add_argument("--skip-dem", action="store_true")
    args = parser.parse_args()

    osm = json.loads(OSM_PATH.read_text(encoding="utf-8"))
    origin_lat = float(osm["origin"]["lat"])
    origin_lon = float(osm["origin"]["lon"])
    step_m = float(osm.get("step", 5.0))
    pts = osm["points"]
    n = len(pts)

    # 1. Track centerline + +/-6.0m cross-slope
    if args.refresh or not TRACK_CSV.exists():
        print(f"Fetching {n * 3} MATTM 5m bare-earth DTM points for Monza track...")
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
            coords.append(local_xz_to_utm(cx, cz, origin_lat, origin_lon))
            coords.append(local_xz_to_utm(cx + dl_x * 6.0, cz + dl_z * 6.0, origin_lat, origin_lon))
            coords.append(local_xz_to_utm(cx - dl_x * 6.0, cz - dl_z * 6.0, origin_lat, origin_lon))
        vals, failed = fetch_batch(coords, "MonzaTrack", workers=20)
        if failed > n * 3 * 0.05:
            raise RuntimeError(f"Too many Monza DTM failures: {failed}/{n*3}")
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

    # Bridge known bare-earth DTM underpass/overpass spikes before smoothing:
    # S/F tunnel (125..155m), Lesmo 1 underpass (2348..2368m), Sopraelevata Nord overpass deck (3210..3390m), Main straight tunnel (5488..5522m)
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

    dtm_bridges = [(120.0, 160.0), (2345.0, 2370.0), (3205.0, 3395.0), (5485.0, 5525.0)]
    y_bridged = bridge_spans(y_raw, dtm_bridges)
    y_left_bridged = bridge_spans(y_left_raw, dtm_bridges)
    y_right_bridged = bridge_spans(y_right_raw, dtm_bridges)

    y_smooth = cyclic_gaussian_smooth(y_bridged, step_m, sigma_m=14.0)
    raw_bank = np.arctan2(y_left_bridged - y_right_bridged, 12.0)
    # Clamp below 3.5° so the historic Sopraelevata Nord embankment beside Serraglio (3210..3545m) never induces artificial -8° straightaway tilt
    raw_bank = np.clip(raw_bank, -math.radians(3.5), math.radians(3.5))
    bank_smooth = cyclic_gaussian_smooth(raw_bank, step_m, sigma_m=18.0)

    crown = np.zeros(n, dtype=np.float64)
    for i in range(n):
        taper = max(0.0, 1.0 - abs(bank_smooth[i]) / 0.055)
        crown[i] = 0.060 * taper  # ~2.0% parabolic drainage crown (tapered flat on banked turns)

    for i in range(n):
        pts[i][1] = round(float(y_smooth[i]), 3)
    osm["points"] = pts
    osm["signedBankingRad"] = [round(float(b), 6) for b in bank_smooth]
    osm["crownHeightM"] = [round(float(c), 4) for c in crown]
    osm["lidarSource"] = LIDAR_SOURCE
    osm["segments"] = [
        {"name": "Start/Finish Straight", "s": 0},
        {"name": "Variante del Rettifilo (T1–T2)", "s": 605},
        {"name": "Curva Grande (T3)", "s": 960},
        {"name": "Variante della Roggia (T4–T5)", "s": 1825},
        {"name": "Lesmo 1 (T6)", "s": 2195},
        {"name": "Lesmo 2 (T7)", "s": 2555},
        {"name": "Curva del Serraglio", "s": 2950},
        {"name": "Variante Ascari (T8–T10)", "s": 3625},
        {"name": "Back Straight", "s": 4050},
        {"name": "Curva Alboreto / Parabolica (T11)", "s": 4815},
    ]
    OSM_PATH.write_text(json.dumps(osm), encoding="utf-8")
    print(
        f"Updated {OSM_PATH.name}: Y=[{y_smooth.min():.2f}..{y_smooth.max():.2f}] "
        f"(delta={y_smooth.max()-y_smooth.min():.2f}m), "
        f"bank=[{math.degrees(bank_smooth.min()):.2f}°..{math.degrees(bank_smooth.max()):.2f}°]"
    )

    # 2. Pit roadway LiDAR CSV (only when features.json has pitLane.roadwayPoints)
    if FEATURES_PATH.exists() and (args.refresh or args.refresh_pit or not PIT_CSV.exists()):
        feat = json.loads(FEATURES_PATH.read_text(encoding="utf-8"))
        rp = feat.get("pitLane", {}).get("roadwayPoints") or []
        if rp:
            print(f"Fetching {len(rp)} MATTM 5m DTM points for Monza pit roadway...")
            pcoords = [local_xz_to_utm(p["x"], p["z"], origin_lat, origin_lon) for p in rp]
            pvals, pfail = fetch_batch(pcoords, "MonzaPit", workers=20)
            p_arr = fill_nans_linear(np.array(pvals, dtype=np.float64), cyclic=False)
            with PIT_CSV.open("w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(["idx", "trackDistM", "x", "z", "y_lidar"])
                for k, p in enumerate(rp):
                    w.writerow([k, p["trackDistM"], p["x"], p["z"], f"{p_arr[k]:.3f}"])
            print(f"Wrote {PIT_CSV} ({len(rp)} stations, {pfail} failed)")

    # 3. Bare-earth 50m DEM grid -> bilinearly upsampled to 25m dem.json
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
            print(f"Fetching Monza bare-earth DEM grid {nx50}x{nz50} ({nx50*nz50} points @ 50m)...")
            dcoords = [
                local_xz_to_utm(x0 + ix * step50, z0 + iz * step50, origin_lat, origin_lon)
                for iz in range(nz50)
                for ix in range(nx50)
            ]
            dvals, dfail = fetch_batch(dcoords, "MonzaDEM", workers=24)
            if dfail > len(dvals) * 0.05:
                raise RuntimeError(f"Too many Monza DEM failures: {dfail}/{len(dvals)}")
            grid50 = np.array(dvals, dtype=np.float64).reshape((nz50, nx50))
            med = float(np.nanmedian(grid50))
            # Fill isolated NaNs via neighbor mean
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

        # Bilinearly upsample 50m -> 25m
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
        dem_obj = {"x0": x0, "z0": z0, "step": step25, "nx": nx25, "nz": nz25, "h": h25}
        DEM_PATH.write_text(json.dumps(dem_obj), encoding="utf-8")
        print(f"Wrote {DEM_PATH.name}: {nx25}x{nz25} @ 25m, H=[{min(h25):.1f}..{max(h25):.1f}]m")


if __name__ == "__main__":
    main()
