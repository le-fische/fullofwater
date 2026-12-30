#!/usr/bin/env python3
"""
Fetch official 1-meter bare-earth LVermGeo Rheinland-Pfalz DGM1 LiDAR GeoTIFF tiles
(EPSG:25832 / ETRS89 UTM Zone 32N) via api.hoehendaten.de:14444/v1/rawtif and rebuild
all 3 unified Nürburgring complex layouts on the exact same 1m LiDAR foundation:

  1. tracks/gp/osm_gp.json                  (~5.14 km GP-Strecke)
  2. tracks/nordschleife/osm_nordschleife.json (~20.74 km Nordschleife)
  3. tracks/24h/osm_24h.json                (~25.23 km 24h Gesamtkurs)
  4. tracks/nordschleife/dem.json           (35 m bare-earth Eifel DEM)
  5. tracks/nordschleife/nurburgring_osm_extras.json (GP & T13 pit ways, buildings, castle)

Caches all 1x1 km GeoTIFF tiles under scratch/nurburgring_lidar/tiles/ so subsequent
runs (and --refresh-pit after calibrate-nurburgring-features.mjs) run offline.
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures as cf
import csv
import gzip
import io
import json
import math
import pathlib
import threading
import time
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
NORD_DIR = ROOT / "tracks" / "nordschleife"
GP_DIR = ROOT / "tracks" / "gp"
H24_DIR = ROOT / "tracks" / "24h"
CACHE_DIR = ROOT / "scratch" / "nurburgring_lidar"
TILE_DIR = CACHE_DIR / "tiles"
TILE_DIR.mkdir(parents=True, exist_ok=True)
GP_DIR.mkdir(parents=True, exist_ok=True)
H24_DIR.mkdir(parents=True, exist_ok=True)

RAW_OSM = NORD_DIR / "osm_raw.json"
NORD_OSM = NORD_DIR / "osm_nordschleife.json"
GP_OSM = GP_DIR / "osm_gp.json"
H24_OSM = H24_DIR / "osm_24h.json"
DEM_PATH = NORD_DIR / "dem.json"
EXTRAS_PATH = NORD_DIR / "nurburgring_osm_extras.json"

NORD_CSV = NORD_DIR / "nordschleife_lidar_1m.csv"
GP_CSV = GP_DIR / "gp_lidar_1m.csv"
H24_CSV = H24_DIR / "h24_lidar_1m.csv"

ORIGIN_LAT = 50.36399483033708
ORIGIN_LON = 6.96253655599251
KX = 111320.0 * math.cos(math.radians(ORIGIN_LAT))
KY = 110574.0

RAWTIF_URL = "https://api.hoehendaten.de:14444/v1/rawtif"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
LIDAR_SOURCE = "LVermGeo RLP DGM1 1m Bare-Earth LiDAR (EPSG:25832, via hoehendaten.de)"

_tls = threading.local()
_tile_cache: dict[tuple[int, int], tuple[np.ndarray, float, float, float, float] | None] = {}
_tile_lock = threading.Lock()


def get_transformer() -> Transformer:
    t = getattr(_tls, "transformer", None)
    if t is None:
        t = Transformer.from_crs("EPSG:4326", "EPSG:25832", always_xy=True)
        _tls.transformer = t
    return t


def ll_to_xz(lat: float, lon: float) -> tuple[float, float]:
    return ((lon - ORIGIN_LON) * KX, -(lat - ORIGIN_LAT) * KY)


def xz_to_utm(x: float, z: float) -> tuple[float, float]:
    lat = ORIGIN_LAT - z / KY
    lon = ORIGIN_LON + x / KX
    e, n = get_transformer().transform(lon, lat)
    return float(e), float(n)


def load_or_fetch_tile(tile_e: int, tile_n: int, retries: int = 4) -> tuple[np.ndarray, float, float, float, float] | None:
    key = (tile_e, tile_n)
    with _tile_lock:
        if key in _tile_cache:
            return _tile_cache[key]

    tif_path = TILE_DIR / f"32_{tile_e}_{tile_n}.tif"
    raw_bytes: bytes | None = None
    if tif_path.exists() and tif_path.stat().st_size > 1000:
        raw_bytes = tif_path.read_bytes()
    else:
        e_mid = tile_e * 1000.0 + 500.0
        n_mid = tile_n * 1000.0 + 500.0
        payload = json.dumps({
            "Type": "RawTIFRequest",
            "ID": f"{tile_e}_{tile_n}",
            "Attributes": {"Zone": 32, "Easting": e_mid, "Northing": n_mid},
        }).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "FullOfWater-TrackSurvey/1.0"}
        last_err: Exception | None = None
        for attempt in range(retries):
            try:
                req = urllib.request.Request(RAWTIF_URL, data=payload, headers=headers)
                with urllib.request.urlopen(req, timeout=30) as resp:
                    body = resp.read()
                if body[:2] == b"\x1f\x8b":
                    body = gzip.decompress(body)
                data = json.loads(body.decode("utf-8"))
                tifs = (data.get("Attributes") or {}).get("RawTIFs") or []
                if not tifs:
                    raise ValueError(f"Empty RawTIFs for tile 32_{tile_e}_{tile_n}: {(data.get('Attributes') or {}).get('Error')}")
                # Save ALL returned tiles (sometimes API returns neighbors)
                target_bytes = None
                for t_item in tifs:
                    t_idx = t_item.get("TileIndex", "")
                    tb = base64.b64decode(t_item["Data"])
                    if t_idx:
                        (TILE_DIR / f"{t_idx}.tif").write_bytes(tb)
                    if t_idx == f"32_{tile_e}_{tile_n}" or target_bytes is None:
                        target_bytes = tb
                raw_bytes = target_bytes
                break
            except Exception as exc:  # noqa: BLE001
                last_err = exc
                time.sleep(0.35 * (2 ** attempt))
        if raw_bytes is None:
            print(f"  ⚠️  Failed tile 32_{tile_e}_{tile_n}: {last_err}")
            with _tile_lock:
                _tile_cache[key] = None
            return None

    im = Image.open(io.BytesIO(raw_bytes))
    arr = np.array(im, dtype=np.float32)
    tags = im.tag_v2
    px_scale = tags.get(33550, (1.0, 1.0, 0.0))
    tiepoint = tags.get(33922, (0.0, 0.0, 0.0, tile_e * 1000.0 - 0.5, (tile_n + 1) * 1000.0 + 0.5, 0.0))
    sx, sy = float(px_scale[0]), float(px_scale[1])
    x_orig, y_orig = float(tiepoint[3]), float(tiepoint[4])
    entry = (arr, x_orig, y_orig, sx, sy)
    with _tile_lock:
        _tile_cache[key] = entry
    return entry


def sample_lidar_utm(e: float, n: float) -> float:
    tile_e = int(math.floor(e / 1000.0))
    tile_n = int(math.floor(n / 1000.0))
    entry = load_or_fetch_tile(tile_e, tile_n)
    if entry is None:
        return float("nan")
    arr, x_orig, y_orig, sx, sy = entry
    h, w = arr.shape
    col_f = (e - x_orig) / sx - 0.5
    row_f = (y_orig - n) / sy - 0.5
    col_f = max(0.0, min(w - 1.001, col_f))
    row_f = max(0.0, min(h - 1.001, row_f))
    c0 = int(math.floor(col_f))
    r0 = int(math.floor(row_f))
    fc = col_f - c0
    fr = row_f - r0
    v00 = float(arr[r0, c0])
    v10 = float(arr[r0, c0 + 1])
    v01 = float(arr[r0 + 1, c0])
    v11 = float(arr[r0 + 1, c0 + 1])
    vals = [v for v in (v00, v10, v01, v11) if math.isfinite(v) and 200.0 <= v <= 950.0]
    if len(vals) < 4:
        return sum(vals) / len(vals) if vals else float("nan")
    top = v00 * (1.0 - fc) + v10 * fc
    bot = v01 * (1.0 - fc) + v11 * fc
    return top * (1.0 - fr) + bot * fr


def sample_lidar_xz(x: float, z: float) -> float:
    e, n = xz_to_utm(x, z)
    return sample_lidar_utm(e, n)


def prefetch_tiles_for_xz_bounds(x0: float, x1: float, z0: float, z1: float, workers: int = 6) -> None:
    tile_set: set[tuple[int, int]] = set()
    xs = np.linspace(x0, x1, 60)
    zs = np.linspace(z0, z1, 60)
    for x in xs:
        for z in zs:
            e, n = xz_to_utm(float(x), float(z))
            tile_set.add((int(math.floor(e / 1000.0)), int(math.floor(n / 1000.0))))
    needed = sorted(tile_set)
    cached = sum(1 for te, tn in needed if (TILE_DIR / f"32_{te}_{tn}.tif").exists())
    print(f"📡 Need {len(needed)} RLP DGM1 1m GeoTIFF tiles ({cached} already cached, {len(needed) - cached} to fetch)...")
    if cached < len(needed):
        done = 0
        lock = threading.Lock()
        t0 = time.time()

        def _fetch(pair: tuple[int, int]) -> bool:
            nonlocal done
            res = load_or_fetch_tile(pair[0], pair[1])
            with lock:
                done += 1
                if done % 10 == 0 or done == len(needed):
                    print(f"  Tiles ready: {done}/{len(needed)} ({time.time() - t0:.1f}s)")
            return res is not None

        with cf.ThreadPoolExecutor(max_workers=workers) as ex:
            results = list(ex.map(_fetch, needed))
        ok = sum(1 for r in results if r)
        print(f"  Tile prefetch complete: {ok}/{len(needed)} OK.")
    else:
        for te, tn in needed:
            load_or_fetch_tile(te, tn)


def cyclic_gaussian_smooth(vals: list[float], sigma_m: float, step_m: float = 5.0) -> list[float]:
    n = len(vals)
    sigma_idx = max(0.5, sigma_m / step_m)
    rad = max(1, int(math.ceil(sigma_idx * 3.0)))
    ks = list(range(-rad, rad + 1))
    ws = [math.exp(-0.5 * (k / sigma_idx) ** 2) for k in ks]
    ws_sum = sum(ws)
    ws = [w / ws_sum for w in ws]
    out = []
    for i in range(n):
        acc = 0.0
        for k, w in zip(ks, ws):
            acc += vals[(i + k) % n] * w
        out.append(acc)
    return out


def fetch_osm_extras(force: bool = False) -> dict:
    if EXTRAS_PATH.exists() and not force:
        return json.loads(EXTRAS_PATH.read_text(encoding="utf-8"))
    print("🌐 Fetching Overpass OSM extras (pit lanes, grandstands, buildings, Nürburg Castle)...")
    query = """
    [out:json][timeout:45];
    (
      way["highway"="service"](50.330,6.940,50.344,6.953);
      way["highway"="raceway"](50.330,6.935,50.344,6.956);
      way["building"="grandstand"](50.328,6.935,50.382,7.005);
      way["leisure"="bleachers"](50.328,6.935,50.382,7.005);
      way["building"](50.331,6.941,50.346,6.956);
      way["historic"="castle"](50.340,6.948,50.346,6.957);
    );
    out geom;
    """
    try:
        data = urllib.parse.urlencode({"data": query}).encode("utf-8")
        req = urllib.request.Request(OVERPASS_URL, data=data, headers={"User-Agent": "FullOfWater-TrackSurvey/1.0"})
        with urllib.request.urlopen(req, timeout=50) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"  ⚠️ Overpass fetch failed ({exc}); writing empty extras fallback.")
        raw = {"elements": []}

    pit_ways = []
    race_ways = []
    grandstands = []
    buildings = []
    for el in raw.get("elements", []):
        geom = el.get("geometry") or []
        if len(geom) < 2:
            continue
        tags = el.get("tags") or {}
        pts = [[round(ll_to_xz(g["lat"], g["lon"])[0], 2), round(ll_to_xz(g["lat"], g["lon"])[1], 2)] for g in geom]
        name = tags.get("name", "")
        if tags.get("highway") == "raceway":
            race_ways.append({"id": el["id"], "name": name, "tags": tags, "pts": pts})
        elif tags.get("highway") == "service":
            if any(k in name.lower() for k in ("boxen", "pit")) or tags.get("access") == "private" or len(pts) >= 3:
                pit_ways.append({"id": el["id"], "name": name, "tags": tags, "pts": pts})
        elif tags.get("building") == "grandstand" or tags.get("leisure") == "bleachers":
            grandstands.append({"id": el["id"], "name": name, "pts": pts})
        elif tags.get("building") or tags.get("historic") == "castle":
            buildings.append({"id": el["id"], "name": name, "historic": tags.get("historic", ""), "pts": pts})

    extras = {
        "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
        "pitWays": pit_ways,
        "raceWays": race_ways,
        "grandstands": grandstands,
        "buildings": buildings,
    }
    EXTRAS_PATH.write_text(json.dumps(extras, indent=1), encoding="utf-8")
    print(f"  Saved {EXTRAS_PATH.name}: {len(pit_ways)} pit/service ways, {len(race_ways)} raceways, {len(grandstands)} grandstands, {len(buildings)} buildings")
    return extras


def enrich_centerline_with_lidar(
    osm_path: pathlib.Path,
    csv_path: pathlib.Path,
    label: str,
    elev_sigma_m: float,
    bank_sigma_m: float = 16.0,
    bank_probe_m: float = 4.2,
    karussell_specs: list[tuple[str, float, float]] | None = None,
) -> dict:
    data = json.loads(osm_path.read_text(encoding="utf-8"))
    pts_in = data["points"]
    n = len(pts_in)
    step_m = float(data.get("step", 5.0))
    segs = data.get("segments", [])

    # Compute local horizontal tangent & driver-left vector (+b = (tz, -tx) in XZ!)
    xs = [float(p[0]) for p in pts_in]
    zs = [float(p[2]) for p in pts_in]
    raw_y: list[float] = []
    raw_yl: list[float] = []
    raw_yr: list[float] = []
    raw_bank: list[float] = []
    turn_rates: list[float] = []

    for i in range(n):
        ip = (i - 2) % n
        in_ = (i + 2) % n
        tx = xs[in_] - xs[ip]
        tz = zs[in_] - zs[ip]
        tlen = math.hypot(tx, tz) or 1e-6
        tx /= tlen
        tz /= tlen
        # Per docs/track-building-playbook.md Section 2.2:
        # hRight = (tz, -tx) points to DRIVER-LEFT (+b)
        # DRIVER-RIGHT (-b) is (-tz, tx)
        lx, lz = tz, -tx
        rx, rz = -tz, tx

        yc = sample_lidar_xz(xs[i], zs[i])
        yl = sample_lidar_xz(xs[i] + lx * bank_probe_m, zs[i] + lz * bank_probe_m)
        yr = sample_lidar_xz(xs[i] + rx * bank_probe_m, zs[i] + rz * bank_probe_m)
        if not math.isfinite(yc):
            yc = float(pts_in[i][1])
        if not math.isfinite(yl):
            yl = yc
        if not math.isfinite(yr):
            yr = yc
        raw_y.append(yc)
        raw_yl.append(yl)
        raw_yr.append(yr)
        b_rad = math.atan2(yl - yr, 2.0 * bank_probe_m)
        raw_bank.append(max(-0.14, min(0.14, b_rad)))

        # Horizontal turn rate for banking sign verification
        i_prev = (i - 1) % n
        i_next = (i + 1) % n
        v1x, v1z = xs[i] - xs[i_prev], zs[i] - zs[i_prev]
        v2x, v2z = xs[i_next] - xs[i], zs[i_next] - zs[i]
        l1 = math.hypot(v1x, v1z) or 1e-6
        l2 = math.hypot(v2x, v2z) or 1e-6
        turn_rates.append((v1x / l1) * (v2z / l2) - (v1z / l1) * (v2x / l2))

    # Write CSV cache
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["idx", "x", "z", "y_center", "y_driver_left", "y_driver_right", "raw_bank_rad"])
        for i in range(n):
            w.writerow([i, f"{xs[i]:.3f}", f"{zs[i]:.3f}", f"{raw_y[i]:.3f}", f"{raw_yl[i]:.3f}", f"{raw_yr[i]:.3f}", f"{raw_bank[i]:.5f}"])

    # Restore ONLY real bare-earth bridge / underpass tunnel cutouts:
    # A cutout appears in DGM1 as a pair of opposing steep cliffs where |dy/ds| > 18%
    # (clustered cyclically within ±20m). Real Nordschleife valleys and compressions
    # (Fuchsröhre, Quiddelbacher Höhe, Wippermann, Brünnchen, Pflanzgarten, Sprunghügel,
    # Mini-Karussell) never exceed 18% per 5m step and remain 100% untouched.
    def restore_bridge_decks(ys: list[float], xs_arr: list[float], zs_arr: list[float], grade_thresh: float = 0.18, cluster_gap_m: float = 40.0, pad_samples: int = 2) -> tuple[list[float], list[bool], int]:
        m = len(ys)
        out = list(ys)
        cliff_idx = []
        for i in range(m):
            j = (i + 1) % m
            ds = math.hypot(xs_arr[j] - xs_arr[i], zs_arr[j] - zs_arr[i]) or step_m
            if abs(ys[j] - ys[i]) / ds > grade_thresh:
                cliff_idx.append(i)
        if not cliff_idx:
            return out, [False] * m, 0

        # Mark cliff edges and bridge narrow gaps <= cluster_gap_m cyclically
        max_gap_steps = max(1, int(round(cluster_gap_m / step_m)))
        mask = [False] * m
        for i in cliff_idx:
            mask[i] = True
            mask[(i + 1) % m] = True
        # Fill interior gaps between cliff samples within max_gap_steps (cyclic)
        for ci in range(len(cliff_idx)):
            a = cliff_idx[ci]
            b = cliff_idx[(ci + 1) % len(cliff_idx)]
            gap = (b - a) % m
            if 0 < gap <= max_gap_steps + 1:
                for k in range(1, gap):
                    mask[(a + k) % m] = True
        # Pad each cluster by pad_samples on undisturbed shoulders (10m before/after)
        expanded = list(mask)
        for i in range(m):
            if mask[i]:
                for k in range(-pad_samples, pad_samples + 1):
                    expanded[(i + k) % m] = True

        # Smoothly interpolate each contiguous masked cutout between its undisturbed shoulders
        bridged = 0
        visited = [False] * m
        for i in range(m):
            if expanded[i] and not visited[i]:
                s = i
                steps = 0
                while expanded[(s - 1) % m] and steps < m:
                    s = (s - 1) % m
                    steps += 1
                e = s
                run_len = 0
                while expanded[e] and run_len < m:
                    visited[e] = True
                    e = (e + 1) % m
                    run_len += 1
                if 0 < run_len < 40:
                    y_start = ys[(s - 1) % m]
                    y_end = ys[e]
                    # Also smooth the bridge deck slope slightly using 2-sample shoulder trend
                    for j in range(run_len):
                        t = (j + 1) / (run_len + 1)
                        out[(s + j) % m] = y_start + (y_end - y_start) * t
                    bridged += 1
        return out, expanded, bridged

    bridged_y, bridge_mask, n_bridged = restore_bridge_decks(raw_y, xs, zs)
    # Interpolate raw cross-slope banking across the same bridge cutouts so tunnels don't tilt
    clean_bank = list(raw_bank)
    for i in range(n):
        if bridge_mask[i]:
            s = i
            steps = 0
            while bridge_mask[(s - 1) % n] and steps < n:
                s = (s - 1) % n
                steps += 1
            e = s
            run_len = 0
            while bridge_mask[e] and run_len < n:
                e = (e + 1) % n
                run_len += 1
            if 0 < run_len < 40:
                b0 = raw_bank[(s - 1) % n]
                b1 = raw_bank[e]
                for j in range(run_len):
                    t = (j + 1) / (run_len + 1)
                    clean_bank[(s + j) % n] = b0 + (b1 - b0) * t

    smooth_y = cyclic_gaussian_smooth(bridged_y, elev_sigma_m, step_m)
    smooth_bank = cyclic_gaussian_smooth(clean_bank, bank_sigma_m, step_m)
    print(f"  🌉 [{label}] Restored {n_bridged} steep (>18% grade) bare-earth bridge/tunnel deck cutouts")

    # Measure cumulative distance
    dists = [0.0]
    for i in range(1, n):
        dists.append(dists[-1] + math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]))
    total_len = dists[-1] + math.hypot(xs[0] - xs[-1], zs[0] - zs[-1])
    # Overlay authentic concrete banked bowls (Karussell & Kleines Karussell)
    in_bowl = [False] * n
    if karussell_specs:
        for seg_substr, half_len_m, bank_deg in karussell_specs:
            seg = next(
                (s for s in segs if seg_substr.lower() in s["name"].lower() and (
                    "mini" in seg_substr.lower() or "kleines" in seg_substr.lower() or (
                        "mini" not in s["name"].lower() and "kleines" not in s["name"].lower()
                    )
                )),
                None,
            )
            if not seg:
                print(f"  ⚠️  [{label}] Segment matching '{seg_substr}' not found")
                continue
            # Find peak curvature apex near seg['s']
            seg_s = float(seg["s"])
            best_i = min(range(n), key=lambda k: min(abs(dists[k] - (seg_s + half_len_m * 0.9)), total_len - abs(dists[k] - (seg_s + half_len_m * 0.9))))
            # Search window ±120m around seg_s + half_len_m*0.75 for true apex curvature
            avg_turn = 0.0
            best_mag = -1.0
            apex_d = dists[best_i]
            for k in range(n):
                dd = (dists[k] - seg_s) % total_len
                search_lim = max(half_len_m * 2.2, 185.0)
                if 15.0 <= dd <= search_lim:
                    # 9-sample smoothed turn rate
                    tr = sum(turn_rates[(k + o) % n] for o in range(-4, 5)) / 9.0
                    if abs(tr) > best_mag:
                        best_mag = abs(tr)
                        apex_d = dists[k]
                        avg_turn = tr
            # Wait: sign verification against centerline.ts!
            # Positive bankingRad raises driver-left (+b).
            # In XZ where +X=East, +Z=South, +Y=Up:
            #   turnRate = v1x*v2z - v1z*v2x
            #   For v1=(0, -1) [North] turning LEFT to v2=(-1, 0) [West]: turnRate = 0 - (-1)*(-1) = -1 (<0)
            #   For a LEFT turn, inside is driver-LEFT (+b), so +b MUST be LOWER => negative bankingRad!
            #   For v1=(0, -1) [North] turning RIGHT to v2=(+1, 0) [East]: turnRate = 0 - (-1)*(+1) = +1 (>0)
            #   For a RIGHT turn, inside is driver-RIGHT (-b), so +b MUST be HIGHER => positive bankingRad!
            #   Therefore bankSign = +1 if avg_turn > 0 else -1!
            bank_sign = 1.0 if avg_turn > 0 else -1.0
            peak_rad = math.radians(bank_deg) * bank_sign
            for k in range(n):
                d_to = min(abs(dists[k] - apex_d), total_len - abs(dists[k] - apex_d))
                if d_to <= half_len_m:
                    t = math.cos((d_to / half_len_m) * (math.pi / 2.0))
                    w_bowl = t * t
                    smooth_bank[k] = smooth_bank[k] * (1.0 - w_bowl) + peak_rad * w_bowl
                    if w_bowl > 0.15:
                        in_bowl[k] = True
            print(
                f"  🌀 [{label}] Banked bowl '{seg['name']}': apex={apex_d:.1f}m, "
                f"turn={'RIGHT' if bank_sign > 0 else 'LEFT'}, peakBank={math.degrees(peak_rad):+.1f}°"
            )

    # Drainage crown (~2.2% of ~4.5m halfW = ~0.095m, tapered out on banked corners & bowls)
    crowns: list[float] = []
    for k in range(n):
        babs = abs(smooth_bank[k])
        if in_bowl[k] or babs >= 0.055:
            crowns.append(0.0)
        else:
            taper = 1.0 - (babs / 0.055)
            crowns.append(round(0.088 * taper, 4))

    # Max vertical jerk check (second difference over 5m steps)
    jerks = [abs(smooth_y[(i + 1) % n] - 2.0 * smooth_y[i] + smooth_y[(i - 1) % n]) for i in range(n)]
    jerks_sorted = sorted(jerks)
    new_pts = [[round(xs[i], 3), round(smooth_y[i], 3), round(zs[i], 3)] for i in range(n)]
    data["points"] = new_pts
    data["signedBankingRad"] = [round(b, 5) for b in smooth_bank]
    data["crownHeightM"] = crowns
    data["lidarSource"] = LIDAR_SOURCE
    data["total"] = round(total_len, 1)
    osm_path.write_text(json.dumps(data), encoding="utf-8")

    print(
        f"  ✅ [{label}] {n} pts, L={total_len:.1f}m, y=[{min(smooth_y):.2f},{max(smooth_y):.2f}]m "
        f"(Δ={max(smooth_y)-min(smooth_y):.2f}m), maxJerk={max(jerks):.4f}m, p99Jerk={jerks_sorted[int(0.99*n)]:.4f}m"
    )
    return data


def build_shared_dem(step_m: int = 35) -> None:
    x0 = -3600.0
    x1 = 3700.0
    z0 = -2500.0
    z1 = 5100.0
    nx = int(math.floor((x1 - x0) / step_m)) + 1
    nz = int(math.floor((z1 - z0) / step_m)) + 1
    print(f"🗺️  Sampling shared bare-earth Eifel DEM at {step_m}m grid ({nx}x{nz} = {nx*nz} pts)...")
    h: list[float] = []
    missing = 0
    for iz in range(nz):
        z = z0 + iz * step_m
        for ix in range(nx):
            x = x0 + ix * step_m
            y = sample_lidar_xz(x, z)
            if not math.isfinite(y):
                missing += 1
                y = 520.0
            h.append(round(y, 1))
    dem = {"x0": x0, "z0": z0, "step": step_m, "nx": nx, "nz": nz, "h": h}
    DEM_PATH.write_text(json.dumps(dem), encoding="utf-8")
    print(
        f"  ✅ Saved {DEM_PATH.name} ({DEM_PATH.stat().st_size/1024:.1f} KB), "
        f"h=[{min(h):.1f},{max(h):.1f}]m, missing={missing}"
    )


def refresh_pit_and_branch_lidar() -> None:
    for path in (GP_DIR / "features.json", NORD_DIR / "features.json", H24_DIR / "features.json"):
        if not path.exists():
            continue
        feat = json.loads(path.read_text(encoding="utf-8"))
        changed = 0
        # Keep pitLane.roadwayPoints Y derived from the bridge-restored smoothed centerline spline
        # so painted white edge lines and garage floors never step over raw DGM1 dips.
        for br in feat.get("inactiveBranches") or []:
            for pt in br.get("points") or []:
                y = sample_lidar_xz(float(pt["x"]), float(pt["z"]))
                if math.isfinite(y):
                    pt["y"] = round(y, 3)
                    changed += 1
        for bo in feat.get("blockoffBarriers") or []:
            y = sample_lidar_xz(float(bo["x"]), float(bo["z"]))
            if math.isfinite(y):
                bo["y"] = round(y, 3)
                changed += 1
        path.write_text(json.dumps(feat, indent=2) + "\n", encoding="utf-8")
        print(f"  ✅ Refreshed 1m LiDAR Y on {changed} pit/branch/blockoff nodes in {path.parent.name}/features.json")


def verify_junction_parity(gp: dict, nord: dict, h24: dict) -> None:
    gp_pts = gp["points"]
    nord_pts = nord["points"]
    h24_pts = h24["points"]

    def max_diff(src_pts, ref_pts, label):
        worst = 0.0
        checked = 0
        # Coarse check every 10th sample where XZ distance < 1.5m
        for i in range(0, len(src_pts), 10):
            sx, sy, sz = src_pts[i]
            best_d2 = 9999.0
            best_y = sy
            for rx, ry, rz in ref_pts:
                d2 = (sx - rx) ** 2 + (sz - rz) ** 2
                if d2 < best_d2:
                    best_d2 = d2
                    best_y = ry
            if best_d2 < 1.5 ** 2:
                diff = abs(sy - best_y)
                if diff > worst:
                    worst = diff
                checked += 1
        print(f"  🔗 Junction elevation parity [{label}]: checked={checked}, max|ΔY|={worst:.3f}m")

    max_diff(gp_pts, h24_pts, "GP vs 24h")
    max_diff(nord_pts, h24_pts, "Nordschleife vs 24h")


def rebuild_unbroken_24h_osm() -> None:
    """Rebuild tracks/24h/osm_24h.json by splicing verified osm_gp.json + osm_nordschleife.json + 3 OSM connectors."""
    gp = json.loads(GP_OSM.read_text(encoding="utf-8"))
    nord = json.loads(NORD_OSM.read_text(encoding="utf-8"))
    raw = json.loads(RAW_OSM.read_text(encoding="utf-8"))
    els = {e["id"]: e for e in raw["elements"] if e["type"] == "way"}
    nc: dict[int, tuple[float, float]] = {}
    for e in raw["elements"]:
        if e["type"] == "node":
            nc[e["id"]] = (e["lat"], e["lon"])
        elif "geometry" in e:
            for nid, g in zip(e["nodes"], e["geometry"]):
                nc[nid] = (g["lat"], g["lon"])

    gp_2d = [(float(p[0]), float(p[2])) for p in gp["points"]]
    nord_2d = [(float(p[0]), float(p[2])) for p in nord["points"]]
    cut_2d = [ll_to_xz(*nc[nid]) for nid in els[31010602]["nodes"]]
    to_nord_2d = [ll_to_xz(*nc[nid]) for nid in els[26543901]["nodes"]]
    to_gp_2d = [ll_to_xz(*nc[nid]) for nid in els[27852583]["nodes"]]

    def nearest_idx(arr: list[tuple[float, float]], target: tuple[float, float]) -> int:
        best_i = 0
        best_d = float("inf")
        for i, q in enumerate(arr):
            d = math.hypot(q[0] - target[0], q[1] - target[1])
            if d < best_d:
                best_d = d
                best_i = i
        return best_i

    i_cut_s = nearest_idx(gp_2d, cut_2d[0])
    i_cut_e = nearest_idx(gp_2d, cut_2d[-1])
    i_to_nord_s = nearest_idx(gp_2d, to_nord_2d[0])
    i_to_nord_e = nearest_idx(nord_2d, to_nord_2d[-1])
    i_to_gp_s = nearest_idx(nord_2d, to_gp_2d[0])
    i_to_gp_e = nearest_idx(gp_2d, to_gp_2d[-1])

    pts_2d: list[tuple[float, float]] = []
    seg_marks: list[tuple[str, int]] = []

    def append_pts(seq: list[tuple[float, float]], min_dist: float = 0.25) -> None:
        for p in seq:
            if not pts_2d or math.hypot(p[0] - pts_2d[-1][0], p[1] - pts_2d[-1][1]) >= min_dist:
                pts_2d.append(p)

    def copy_segs_from(src_segs: list[dict], src_pts: list[tuple[float, float]], s_lo: float, s_hi: float, base_idx: int, step_m: float = 5.0) -> None:
        for sg in src_segs:
            ss = float(sg["s"])
            if s_lo <= ss <= s_hi:
                local_i = int(round((ss - s_lo) / step_m))
                seg_marks.append((sg["name"], base_idx + max(0, local_i)))

    # 1. GP S/F -> Castrol-S -> 24h Variante entry (gp[0..i_cut_s])
    base0 = len(pts_2d)
    append_pts(gp_2d[: i_cut_s + 1])
    copy_segs_from(gp.get("segments", []), gp_2d, 0.0, i_cut_s * 5.0, base0)

    # 2. Variante 24h-Rennen corner cut (way 31010602)
    seg_marks.append(("Variante 24h-Rennen (Corner Cut)", len(pts_2d)))
    append_pts(cut_2d)

    # 3. Mercedes-Arena exit -> Dunlop -> Schumacher-S -> Bit -> NGK -> Coca-Cola connector (gp[i_cut_e..i_to_nord_s])
    base1 = len(pts_2d)
    append_pts(gp_2d[i_cut_e : i_to_nord_s + 1])
    copy_segs_from(gp.get("segments", []), gp_2d, i_cut_e * 5.0, i_to_nord_s * 5.0, base1)

    # 4. Anbindung zur Nordschleife (way 26543901)
    seg_marks.append(("Anbindung zur Nordschleife", len(pts_2d)))
    append_pts(to_nord_2d)

    # 5. Nordschleife loop from Sabine-Schmitz-Kurve -> Döttinger Höhe -> Hohenrain/T13 (nord[i_to_nord_e..] + nord[..i_to_gp_s])
    base2 = len(pts_2d)
    append_pts(nord_2d[i_to_nord_e:])
    copy_segs_from(nord.get("segments", []), nord_2d, i_to_nord_e * 5.0, len(nord_2d) * 5.0, base2)
    base3 = len(pts_2d)
    append_pts(nord_2d[: i_to_gp_s + 1])
    copy_segs_from(nord.get("segments", []), nord_2d, 0.0, i_to_gp_s * 5.0, base3)

    # 6. Anbindung zum GP-Kurs (way 27852583) -> GP S/F join
    seg_marks.append(("Anbindung zum GP-Kurs", len(pts_2d)))
    append_pts(to_gp_2d)

    # 7. Final GP straight rejoin back to S/F (gp[i_to_gp_e..])
    base4 = len(pts_2d)
    append_pts(gp_2d[i_to_gp_e:])
    copy_segs_from(gp.get("segments", []), gp_2d, i_to_gp_e * 5.0, len(gp_2d) * 5.0, base4)

    # Verify ZERO topological jumps across entire 24h loop (note 27852583 has 2 long straight nodes ~118m)
    max_gap = 0.0
    for i in range(len(pts_2d)):
        ax, az = pts_2d[i]
        bx, bz = pts_2d[(i + 1) % len(pts_2d)]
        g = math.hypot(bx - ax, bz - az)
        if g > max_gap:
            max_gap = g
        if g > 130.0:
            print(f"  ⚠️ 24h raw splice gap at idx={i}: {g:.1f}m")

    cum_raw = [0.0]
    for i in range(1, len(pts_2d)):
        cum_raw.append(cum_raw[-1] + math.hypot(pts_2d[i][0] - pts_2d[i - 1][0], pts_2d[i][1] - pts_2d[i - 1][1]))
    raw_total = cum_raw[-1] + math.hypot(pts_2d[0][0] - pts_2d[-1][0], pts_2d[0][1] - pts_2d[-1][1])

    # Resample closed loop to strict 5.0m spacing
    resamp = [pts_2d[0]]
    acc = 0.0
    n_raw = len(pts_2d)
    for i in range(1, n_raw + 1):
        ax, az = pts_2d[i - 1]
        bx, bz = pts_2d[i % n_raw]
        d = math.hypot(bx - ax, bz - az)
        if d < 1e-6:
            continue
        while acc + d >= 5.0:
            t = (5.0 - acc) / d
            ax = ax + (bx - ax) * t
            az = az + (bz - az) * t
            resamp.append((ax, az))
            d = math.hypot(bx - ax, bz - az)
            acc = 0.0
        acc += d
    # Drop trailing duplicate too close to start
    if len(resamp) > 2 and math.hypot(resamp[-1][0] - resamp[0][0], resamp[-1][1] - resamp[0][1]) < 2.0:
        resamp.pop()

    segs = []
    seen_s = -10.0
    for nm, idx in sorted(seg_marks, key=lambda kv: kv[1]):
        s_val = round(cum_raw[min(idx, len(cum_raw) - 1)], 1)
        if s_val >= seen_s + 5.0:
            segs.append({"name": nm, "s": s_val})
            seen_s = s_val

    out = {
        "name": "Nürburgring 24h Gesamtkurs",
        "step": 5.0,
        "total": round(raw_total, 1),
        "points": [[round(x, 3), 600.0, round(z, 3)] for x, z in resamp],
        "segments": segs,
        "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
    }
    H24_OSM.write_text(json.dumps(out), encoding="utf-8")
    print(
        f"  🔧 Rebuilt unbroken osm_24h.json: {len(resamp)} pts, L={raw_total:.1f}m "
        f"(rawMaxGap={max_gap:.1f}m, cut={i_cut_s}->{i_cut_e}, toNord=gp[{i_to_nord_s}]->nord[{i_to_nord_e}], "
        f"toGp=nord[{i_to_gp_s}]->gp[{i_to_gp_e}], segs={len(segs)})"
    )


def _dp_simplify(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 3:
        return pts
    ax, ay = pts[0]
    bx, by = pts[-1]
    dx, dy = bx - ax, by - ay
    dlen = math.hypot(dx, dy)
    best_i, best_d = 0, -1.0
    for i in range(1, len(pts) - 1):
        px, py = pts[i]
        if dlen < 1e-6:
            d = math.hypot(px - ax, py - ay)
        else:
            d = abs(dy * px - dx * py + bx * ay - by * ax) / dlen
        if d > best_d:
            best_d = d
            best_i = i
    if best_d > eps:
        left = _dp_simplify(pts[: best_i + 1], eps)
        right = _dp_simplify(pts[best_i:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def _poly_area(pts: list[tuple[float, float]]) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    acc = 0.0
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        acc += x1 * y2 - x2 * y1
    return 0.5 * abs(acc)


def fetch_forest_and_bridges() -> None:
    forest_path = NORD_DIR / "nurburgring_forest_polygons.json"
    bridges_path = NORD_DIR / "nurburgring_osm_bridges.json"
    print("🌲 Fetching real Eifel forest polygons & road bridges from Overpass...")
    query = """
    [out:json][timeout:60];
    (
      way["landuse"="forest"](50.325,6.925,50.386,7.015);
      way["natural"="wood"](50.325,6.925,50.386,7.015);
      relation["landuse"="forest"](50.325,6.925,50.386,7.015);
      relation["natural"="wood"](50.325,6.925,50.386,7.015);
      way["bridge"="yes"](50.325,6.925,50.386,7.015);
    );
    out geom;
    """
    raw = None
    last_err: Exception | None = None
    for attempt in range(2):
        try:
            data = urllib.parse.urlencode({"data": query}).encode("utf-8")
            req = urllib.request.Request(OVERPASS_URL, data=data, headers={"User-Agent": "FullOfWater-TrackSurvey/1.0"})
            with urllib.request.urlopen(req, timeout=70) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            break
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            print(f"  ⚠️ Overpass attempt {attempt + 1} failed: {exc}")
            if attempt == 0:
                time.sleep(5.0)
    if raw is None:
        raise RuntimeError(f"Overpass forest/bridges fetch failed twice: {last_err}")

    polys: list[list[list[float]]] = []
    bridges: list[dict] = []

    def add_ring(geom: list[dict]) -> None:
        if len(geom) < 4:
            return
        pts = [ll_to_xz(float(g["lat"]), float(g["lon"])) for g in geom]
        if math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) > 5.0:
            return
        area = _poly_area(pts)
        if area < 1200.0:
            return
        # Simplify closed ring by splitting across farthest vertex from index 0
        far_i = max(range(1, len(pts) - 1), key=lambda k: math.hypot(pts[k][0] - pts[0][0], pts[k][1] - pts[0][1]))
        h1 = _dp_simplify(pts[: far_i + 1], 18.0)
        h2 = _dp_simplify(pts[far_i:], 18.0)
        simp = h1[:-1] + h2[:-1]
        if len(simp) >= 3 and _poly_area(simp) >= 1200.0:
            polys.append([[round(p[0], 1), round(p[1], 1)] for p in simp])

    for el in raw.get("elements", []):
        tags = el.get("tags") or {}
        if el.get("type") == "way":
            geom = el.get("geometry") or []
            if tags.get("bridge") == "yes" and tags.get("highway") != "raceway":
                pts = [[round(ll_to_xz(float(g["lat"]), float(g["lon"]))[0], 1), round(ll_to_xz(float(g["lat"]), float(g["lon"]))[1], 1)] for g in geom]
                if len(pts) >= 2:
                    bridges.append({"id": el["id"], "highway": tags.get("highway", ""), "name": tags.get("name", ""), "ref": tags.get("ref", ""), "pts": pts})
            elif tags.get("landuse") == "forest" or tags.get("natural") == "wood":
                add_ring(geom)
        elif el.get("type") == "relation":
            members = el.get("members") or []
            outer_segs: list[list[dict]] = []
            for m in members:
                if m.get("role") == "outer" and m.get("geometry"):
                    outer_segs.append(m["geometry"])
            # Stitch touching outer way segments into closed rings
            used = [False] * len(outer_segs)
            for si in range(len(outer_segs)):
                if used[si]:
                    continue
                ring = list(outer_segs[si])
                used[si] = True
                changed = True
                while changed:
                    changed = False
                    end = ring[-1]
                    for sj in range(len(outer_segs)):
                        if used[sj]:
                            continue
                        seg = outer_segs[sj]
                        if abs(seg[0]["lat"] - end["lat"]) < 1e-6 and abs(seg[0]["lon"] - end["lon"]) < 1e-6:
                            ring.extend(seg[1:])
                            used[sj] = True
                            changed = True
                            break
                        if abs(seg[-1]["lat"] - end["lat"]) < 1e-6 and abs(seg[-1]["lon"] - end["lon"]) < 1e-6:
                            ring.extend(list(reversed(seg[:-1])))
                            used[sj] = True
                            changed = True
                            break
                add_ring(ring)

    forest_payload = {"origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON}, "polygons": polys}
    forest_path.write_text(json.dumps(forest_payload), encoding="utf-8")
    bridges_payload = {"origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON}, "bridges": bridges}
    bridges_path.write_text(json.dumps(bridges_payload, indent=1), encoding="utf-8")
    print(f"  ✅ Saved {forest_path.name}: {len(polys)} polygons ({forest_path.stat().st_size/1024:.1f} KB)")
    print(f"  ✅ Saved {bridges_path.name}: {len(bridges)} non-raceway bridges ({bridges_path.stat().st_size/1024:.1f} KB)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh-pit", action="store_true", help="Only refresh LiDAR Y on pit/branch/blockoff nodes in features.json")
    ap.add_argument("--fetch-forest-and-bridges", action="store_true", help="Fetch real Eifel forest polygons and road bridges from Overpass")
    ap.add_argument("--force-extras", action="store_true")
    args = ap.parse_args()

    if args.fetch_forest_and_bridges:
        fetch_forest_and_bridges()
        return

    prefetch_tiles_for_xz_bounds(-3600.0, 3700.0, -2500.0, 5100.0, workers=6)

    # Sanity check against known /v1/utmpoint value at GP S/F (353945, 5577920) = 618.073m
    chk = sample_lidar_utm(353945.0, 5577920.0)
    print(f"  🎯 LiDAR GeoTIFF sanity check (353945, 5577920): {chk:.3f}m (ref 618.073m, Δ={abs(chk-618.073):.3f}m)")

    if args.refresh_pit:
        refresh_pit_and_branch_lidar()
        return

    fetch_osm_extras(force=args.force_extras)
    rebuild_unbroken_24h_osm()

    gp = enrich_centerline_with_lidar(GP_OSM, GP_CSV, "gp_strecke", elev_sigma_m=5.5, bank_sigma_m=10.0)
    nord = enrich_centerline_with_lidar(
        NORD_OSM,
        NORD_CSV,
        "nordschleife",
        elev_sigma_m=6.0,
        bank_sigma_m=10.0,
        karussell_specs=[("Karussell", 75.0, 33.0), ("Mini-Karussell", 48.0, 22.0)],
    )
    h24 = enrich_centerline_with_lidar(
        H24_OSM,
        H24_CSV,
        "24h",
        elev_sigma_m=6.0,
        bank_sigma_m=10.0,
        karussell_specs=[("Karussell", 75.0, 33.0), ("Mini-Karussell", 48.0, 22.0)],
    )
    verify_junction_parity(gp, nord, h24)
    build_shared_dem(step_m=25)


if __name__ == "__main__":
    main()
