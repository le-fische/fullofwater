#!/usr/bin/env python3
"""
Generate EPSG:3812 side-by-side aerial comparisons for
Circuit de Spa-Francorchamps using live SPW Wallonia 25cm IMAGERIE/ORTHO_LAST.

Outputs 16 detail views and one full-lap JPG into artifacts/aerial/satellite/:
  LEFT  = orthophoto resampled to the viewport
  RIGHT = orthophoto + source centerline, estimated widths, runoffs, barrier lines,
          pit roadway, outer/inner pit walls, Belgian patches, and bridges.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import pathlib
import urllib.request

from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
SPA_DIR = ROOT / "tracks" / "spa_francorchamps"
OUT_DIR = ROOT / "artifacts" / "aerial" / "satellite"
SERVICE = "IMAGERIE/ORTHO_LAST"


def cos_blend(a: float, b: float, t: float) -> float:
    c = max(0.0, min(1.0, t))
    return a + (b - a) * (0.5 * (1.0 - math.cos(math.pi * c)))


def spa_width_at(dist_m: float, total_m: float) -> float:
    d = ((dist_m % total_m) + total_m) % total_m
    if d >= 6835 or d <= 345:
        return 14.5
    if d <= 375:
        return cos_blend(14.5, 15.5, (d - 345) / 30)
    if d <= 415:
        return 15.5
    if d <= 510:
        return cos_blend(15.5, 12.8, (d - 415) / 95)
    if d <= 960:
        return 12.8
    if d <= 1010:
        return cos_blend(12.8, 12.5, (d - 960) / 50)
    if d <= 1240:
        return 12.5
    if d <= 1280:
        return cos_blend(12.5, 13.2, (d - 1240) / 40)
    if d <= 1420:
        return 13.2
    if d <= 1470:
        return cos_blend(13.2, 12.5, (d - 1420) / 50)
    if d <= 2380:
        return 12.5
    if d <= 2420:
        return cos_blend(12.5, 12.2, (d - 2380) / 40)
    if d <= 2780:
        return 12.2
    if d <= 2980:
        return cos_blend(12.2, 12.5, (d - 2780) / 200)
    if d <= 3030:
        return cos_blend(12.5, 14.2, (d - 2980) / 50)
    if d <= 3150:
        return 14.2
    if d <= 3210:
        return cos_blend(14.2, 12.2, (d - 3150) / 60)
    if d <= 3400:
        return 12.2
    if d <= 3740:
        return cos_blend(12.2, 12.5, (d - 3400) / 340)
    if d <= 3800:
        return cos_blend(12.5, 13.5, (d - 3740) / 60)
    if d <= 4120:
        return 13.5
    if d <= 4180:
        return cos_blend(13.5, 12.5, (d - 4120) / 60)
    if d <= 4440:
        return 12.5
    if d <= 4475:
        return cos_blend(12.5, 12.4, (d - 4440) / 35)
    if d <= 4800:
        return 12.4
    if d <= 4920:
        return cos_blend(12.4, 12.5, (d - 4800) / 120)
    if d <= 4970:
        return cos_blend(12.5, 13.2, (d - 4920) / 50)
    if d <= 5260:
        return 13.2
    if d <= 5320:
        return cos_blend(13.2, 12.5, (d - 5260) / 60)
    if d <= 6640:
        return 12.5
    if d <= 6690:
        return cos_blend(12.5, 13.8, (d - 6640) / 50)
    if d <= 6735:
        return 13.8
    if d <= 6750:
        return cos_blend(13.8, 13.0, (d - 6735) / 15)
    if d <= 6810:
        return 13.0
    return cos_blend(13.0, 14.5, (d - 6810) / 25)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cached", action="store_true",
                        help="Read the raw left panel from existing comparisons with identical bounds")
    args = parser.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    osm = json.loads((SPA_DIR / "osm_spa_francorchamps.json").read_text(encoding="utf-8"))
    feat = json.loads((SPA_DIR / "features.json").read_text(encoding="utf-8"))

    lat0 = osm["origin"]["lat"]
    lon0 = osm["origin"]["lon"]
    cos_lat0 = math.cos(math.radians(lat0))
    tf = Transformer.from_crs("EPSG:4326", "EPSG:3812", always_xy=True)

    def xz_to_3812(x: float, z: float) -> tuple[float, float]:
        lon = lon0 + x / (111320.0 * cos_lat0)
        lat = lat0 - z / 111320.0
        return tf.transform(lon, lat)

    pts = osm["points"]
    n = len(pts)
    step_m = float(osm.get("step", 5.0))
    total_m = float(osm.get("total", n * step_m))

    samples = []
    for i in range(n):
        p = pts[i]
        prev = pts[(i - 1) % n]
        nxt = pts[(i + 1) % n]
        tx, tz = nxt[0] - prev[0], nxt[2] - prev[2]
        tl = math.hypot(tx, tz) or 1.0
        tx /= tl
        tz /= tl
        drx, drz = -tz, tx
        d = i * step_m
        hw = spa_width_at(d, total_m) * 0.5
        lx, ly = xz_to_3812(p[0], p[2])
        samples.append(
            {
                "d": d,
                "x": p[0],
                "z": p[2],
                "lx": lx,
                "ly": ly,
                "drx": drx,
                "drz": drz,
                "hw": hw,
                "barR": feat["leftBarrierM"][i],
                "barL": feat["rightBarrierM"][i],
                "surfR": feat["leftSurface"][i],
                "surfL": feat["rightSurface"][i],
            }
        )

    def sample_range(d0: float, d1: float):
        if d0 <= d1:
            return [s for s in samples if d0 <= s["d"] <= d1]
        return [s for s in samples if s["d"] >= d0 or s["d"] <= d1]

    sectors = [
        ("01_bus_stop_pit_entry", 6660, 6980, 35),
        ("02_f1_straight_la_source", 6950, 560, 45),
        ("03_eau_rouge_raidillon_pit_exit", 950, 1600, 50),
        ("04_les_combes_malmedy", 2320, 2790, 45),
        ("05_bruxelles_speakers", 2950, 3440, 45),
        ("06_pouhon", 3700, 4220, 45),
        ("07_fagnes_stavelot", 4420, 5480, 50),
        ("08_blanchimont", 5980, 6500, 45),
        ("09_endurance", 480, 1060, 55),
        ("10_kemmel", 1550, 2370, 50),
        ("11_malmedy", 2700, 3000, 50),
        ("12_pouhon", 3400, 3750, 50),
        ("13_fagnes", 4160, 4500, 40),
        ("14_paul", 5450, 6030, 50),
        ("15_bus", 6450, 6710, 45),
        ("16_lap", 0, 6994, 95),
        ("17_merge", 1340, 1610, 40),
    ]

    pit_pts = feat.get("pitLane", {}).get("roadwayPoints", [])
    bridges = feat.get("bridges", [])

    for name, d0, d1, pad_m in sectors:
        sub = sample_range(d0, d1)
        lxs = [s["lx"] for s in sub]
        lys = [s["ly"] for s in sub]
        cx, cy = (min(lxs) + max(lxs)) * 0.5, (min(lys) + max(lys)) * 0.5
        span = max(max(lxs) - min(lxs), max(lys) - min(lys)) + pad_m * 2
        min_lx, max_lx = cx - span * 0.5, cx + span * 0.5
        min_ly, max_ly = cy - span * 0.5, cy + span * 0.5

        w_px = 2300 if name == "16_lap" else 1000
        url = (
            f"https://geoservices.wallonie.be/arcgis/rest/services/{SERVICE}/MapServer/export"
            f"?bbox={min_lx:.2f},{min_ly:.2f},{max_lx:.2f},{max_ly:.2f}"
            f"&bboxSR=3812&imageSR=3812&size={w_px},{w_px}&format=png&f=image"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "SpaSatelliteVerifier/1.0"})
        if args.cached:
            with Image.open(OUT_DIR / f"{name}.jpg") as previous:
                assert previous.size == (2 * w_px, w_px)
                base = previous.crop((0, 0, w_px, w_px)).convert("RGBA")
        else:
            base = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=25).read())).convert("RGBA")

        def to_px(x: float, z: float) -> tuple[float, float]:
            lx, ly = xz_to_3812(x, z)
            return ((lx - min_lx) / (max_lx - min_lx) * w_px, (max_ly - ly) / (max_ly - min_ly) * w_px)

        ov = Image.new("RGBA", (w_px, w_px), (0, 0, 0, 0))
        dr = ImageDraw.Draw(ov)

        surf_colors = {
            1: (255, 165, 0, 115),   # gravel
            2: (0, 210, 255, 90),    # tarmac runoff
            6: (27, 185, 175, 130),  # teal triangle
            7: (239, 68, 68, 120),   # Belgian stripes
        }
        for i in range(n):
            a = samples[i]
            b = samples[(i + 1) % n]
            if not (min_lx - 80 <= a["lx"] <= max_lx + 80 and min_ly - 80 <= a["ly"] <= max_ly + 80):
                continue
            for side_sign, skey, bkey in [(-1, "surfL", "barL"), (1, "surfR", "barR")]:
                side = "right" if side_sign == 1 else "left"

                def section(s):
                    zone = next((z for z in feat["kerbZones"] if z["driverSide"] == side
                                 and z["startM"] <= s["d"] <= z["endM"]), None)
                    kerb = zone["widthM"] if zone else 1.25
                    split = kerb
                    for apron in feat.get("runoffAprons", []):
                        if apron["driverSide"] != side:
                            continue
                        keys = apron["widths"]
                        for (x, y), (x1, y1) in zip(keys, keys[1:]):
                            if x <= s["d"] <= x1:
                                split = y + (y1 - y) * (s["d"] - x) / (x1 - x)
                    def at(offset):
                        r = side_sign * (s["hw"] + offset)
                        return to_px(s["x"] + r * s["drx"], s["z"] + r * s["drz"])
                    return at(0), at(kerb), at(split), at(kerb + s[bkey]), zone

                aa, bb = section(a), section(b)
                if a[skey] in surf_colors:
                    dr.polygon([aa[2], aa[3], bb[3], bb[2]], fill=surf_colors[a[skey]])
                    dr.polygon([aa[1], aa[2], bb[2], bb[1]], fill=surf_colors[2])
                if aa[4]:
                    dr.polygon([aa[0], aa[1], bb[1], bb[0]], fill=(255, 50, 100, 220))

        # Track edges (lime) & outer barriers (yellow)
        for i in range(n):
            a = samples[i]
            b = samples[(i + 1) % n]
            if not (min_lx - 80 <= a["lx"] <= max_lx + 80 and min_ly - 80 <= a["ly"] <= max_ly + 80):
                continue
            for side_sign, bkey in [(-1, "barL"), (1, "barR")]:
                e0 = to_px(a["x"] + side_sign * a["drx"] * a["hw"], a["z"] + side_sign * a["drz"] * a["hw"])
                e1 = to_px(b["x"] + side_sign * b["drx"] * b["hw"], b["z"] + side_sign * b["drz"] * b["hw"])
                dr.line([e0, e1], fill=(0, 255, 80, 240), width=2)
                bl0 = to_px(a["x"] + side_sign * a["drx"] * (a["hw"] + 1.25 + a[bkey]), a["z"] + side_sign * a["drz"] * (a["hw"] + 1.25 + a[bkey]))
                bl1 = to_px(b["x"] + side_sign * b["drx"] * (b["hw"] + 1.25 + b[bkey]), b["z"] + side_sign * b["drz"] * (b["hw"] + 1.25 + b[bkey]))
                dr.line([bl0, bl1], fill=(255, 255, 0, 210), width=2)

        # Pit roadway edges (magenta inner/outer with wall, cyan open inner) + outer apron wall (amber)
        for k in range(len(pit_pts) - 1):
            pa, pb = pit_pts[k], pit_pts[k + 1]
            lx, ly = xz_to_3812(pa["x"], pa["z"])
            if not (min_lx - 80 <= lx <= max_lx + 80 and min_ly - 80 <= ly <= max_ly + 80):
                continue
            vx, vz = pb["x"] - pa["x"], pb["z"] - pa["z"]
            vl = math.hypot(vx, vz) or 1.0
            rx, rz = -vz / vl, vx / vl
            for sgn in (-1, 1):
                p0 = to_px(pa["x"] + sgn * rx * pa["widthM"] * 0.5, pa["z"] + sgn * rz * pa["widthM"] * 0.5)
                p1 = to_px(pb["x"] + sgn * rx * pb["widthM"] * 0.5, pb["z"] + sgn * rz * pb["widthM"] * 0.5)
                col = (255, 0, 255, 250) if (sgn == 1 or pa.get("hasInnerWall")) else (0, 255, 255, 240)
                dr.line([p0, p1], fill=col, width=2)
            off_a = pa.get("outerApronOffsetM")
            off_b = pb.get("outerApronOffsetM")
            if off_a or off_b:
                oa = pa["widthM"] * 0.5 + (off_a or 0.48)
                ob = pb["widthM"] * 0.5 + (off_b or 0.48)
                w0 = to_px(pa["x"] + rx * oa, pa["z"] + rz * oa)
                w1 = to_px(pb["x"] + rx * ob, pb["z"] + rz * ob)
                dr.line([w0, w1], fill=(255, 190, 40, 245), width=2)

        # Bridges (red)
        for br in bridges:
            bi = int(round(br["distanceM"] / step_m)) % n
            bs = samples[bi]
            if not (min_lx <= bs["lx"] <= max_lx and min_ly <= bs["ly"] <= max_ly):
                continue
            hw_br = max(br.get("spanM", 22), bs["hw"] * 2 + bs["barL"] + bs["barR"] + 5.5) * 0.5
            p0 = to_px(bs["x"] - bs["drx"] * hw_br, bs["z"] - bs["drz"] * hw_br)
            p1 = to_px(bs["x"] + bs["drx"] * hw_br, bs["z"] + bs["drz"] * hw_br)
            dr.line([p0, p1], fill=(255, 60, 60, 255), width=4)

        tick_step = 50 if span < 550 else 100
        for s in samples:
            if int(round(s["d"])) % tick_step == 0 and (min_lx <= s["lx"] <= max_lx and min_ly <= s["ly"] <= max_ly):
                px, py = to_px(s["x"], s["z"])
                dr.ellipse([px - 3, py - 3, px + 3, py + 3], fill=(255, 255, 255, 255), outline=(0, 0, 0, 255))
                dr.text((px + 5, py - 5), f"{int(round(s['d']))}m ({s['hw']*2:.1f})", fill=(255, 255, 0, 255))

        over = Image.alpha_composite(base, ov)
        combo = Image.new("RGB", (w_px * 2, w_px))
        combo.paste(base.convert("RGB"), (0, 0))
        combo.paste(over.convert("RGB"), (w_px, 0))
        out_path = OUT_DIR / f"{name}.jpg"
        combo.save(out_path, quality=90)
        print(f"Saved {out_path.relative_to(ROOT)} ({span:.0f}m x {span:.0f}m)")


if __name__ == "__main__":
    main()
