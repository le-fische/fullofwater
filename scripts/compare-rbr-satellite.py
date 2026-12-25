#!/usr/bin/env python3
"""Generate pixel-exact Esri World Imagery side-by-side overlays for Red Bull Ring."""
from __future__ import annotations

import io
import json
import math
import pathlib
import urllib.request

from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIR = ROOT / "tracks" / "red_bull_ring"
OUT_DIR = ROOT / "artifacts" / "aerial" / "satellite_rbr"


def cos_b(a: float, b: float, t: float) -> float:
    c = max(0.0, min(1.0, t))
    return a + (b - a) * (0.5 * (1.0 - math.cos(math.pi * c)))


def width_at(d: float, total: float) -> float:
    d = ((d % total) + total) % total
    if d >= 3950 or d <= 285: return 14.0
    if d <= 315: return cos_b(14.0, 15.0, (d - 285) / 30)
    if d <= 385: return 15.0
    if d <= 435: return cos_b(15.0, 13.0, (d - 385) / 50)
    if d <= 1185: return 13.0
    if d <= 1220: return cos_b(13.0, 14.5, (d - 1185) / 35)
    if d <= 1330: return 14.5
    if d <= 1385: return cos_b(14.5, 12.5, (d - 1330) / 55)
    if d <= 1995: return 12.5
    if d <= 2030: return cos_b(12.5, 14.0, (d - 1995) / 35)
    if d <= 2160: return 14.0
    if d <= 2210: return cos_b(14.0, 12.2, (d - 2160) / 50)
    if d <= 3150: return 12.2
    if d <= 3210: return cos_b(12.2, 12.5, (d - 3150) / 60)
    if d <= 3550: return 12.5
    if d <= 3595: return cos_b(12.5, 13.5, (d - 3550) / 45)
    return 13.5


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    osm = json.loads((DIR / "osm_red_bull_ring.json").read_text(encoding="utf-8"))
    feat = json.loads((DIR / "features.json").read_text(encoding="utf-8"))
    lat0, lon0 = osm["origin"]["lat"], osm["origin"]["lon"]
    cos0 = math.cos(math.radians(lat0))
    tf = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)

    def xz_to_3857(x: float, z: float) -> tuple[float, float]:
        return tf.transform(lon0 + x / (111320.0 * cos0), lat0 - z / 111320.0)

    pts = osm["points"]
    n = len(pts)
    step = float(osm.get("step", 5.0))
    total = float(osm.get("total", n * step))
    samples = []
    for i in range(n):
        p, pv, nx = pts[i], pts[(i - 1) % n], pts[(i + 1) % n]
        tx, tz = nx[0] - pv[0], nx[2] - pv[2]
        tl = math.hypot(tx, tz) or 1.0
        tx /= tl; tz /= tl
        mx, my = xz_to_3857(p[0], p[2])
        samples.append({
            "d": i * step, "x": p[0], "z": p[2], "mx": mx, "my": my,
            "drx": -tz, "drz": tx, "hw": width_at(i * step, total) * 0.5,
            "barR": feat["leftBarrierM"][i], "barL": feat["rightBarrierM"][i],
            "surfR": feat["leftSurface"][i], "surfL": feat["rightSurface"][i],
        })

    pit_pts = feat.get("pitLane", {}).get("roadwayPoints", [])
    sectors = [
        ("01_sf_pit_t1", 3900, 520, 50),
        ("02_uphill_t3_remus", 950, 1480, 45),
        ("03_t4_schlossgold_t5", 1960, 2450, 45),
        ("04_t6_rauch_t7_t8", 2460, 3220, 45),
        ("05_t9_rindt_t10_pit_entry", 3520, 4050, 50),
    ]
    surf_colors = {1: (255, 165, 0, 115), 2: (0, 210, 255, 90)}

    for name, d0, d1, pad_m in sectors:
        sub = [s for s in samples if (d0 <= s["d"] <= d1 if d0 <= d1 else (s["d"] >= d0 or s["d"] <= d1))]
        mxs, mys = [s["mx"] for s in sub], [s["my"] for s in sub]
        cx, cy = (min(mxs) + max(mxs)) * 0.5, (min(mys) + max(mys)) * 0.5
        span = max(max(mxs) - min(mxs), max(mys) - min(mys)) + (pad_m / cos0) * 2
        min_x, max_x = cx - span * 0.5, cx + span * 0.5
        min_y, max_y = cy - span * 0.5, cy + span * 0.5
        w_px = 1000
        url = (
            f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export"
            f"?bbox={min_x:.2f},{min_y:.2f},{max_x:.2f},{max_y:.2f}"
            f"&bboxSR=3857&imageSR=3857&size={w_px},{w_px}&format=jpg&f=image"
        )
        base = Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "RBRSat/1.0"}), timeout=25).read())).convert("RGBA")
        ov = Image.new("RGBA", (w_px, w_px), (0, 0, 0, 0))
        dr = ImageDraw.Draw(ov)

        def to_px(x: float, z: float) -> tuple[float, float]:
            mx, my = xz_to_3857(x, z)
            return ((mx - min_x) / (max_x - min_x) * w_px, (max_y - my) / (max_y - min_y) * w_px)

        for i in range(n):
            a, b = samples[i], samples[(i + 1) % n]
            if not (min_x - 100 <= a["mx"] <= max_x + 100 and min_y - 100 <= a["my"] <= max_y + 100):
                continue
            for sgn, sk, bk in [(-1, "surfL", "barL"), (1, "surfR", "barR")]:
                if a[sk] in surf_colors:
                    dr.polygon([
                        to_px(a["x"] + sgn * a["drx"] * (a["hw"] + 1.25), a["z"] + sgn * a["drz"] * (a["hw"] + 1.25)),
                        to_px(a["x"] + sgn * a["drx"] * (a["hw"] + 1.25 + a[bk]), a["z"] + sgn * a["drz"] * (a["hw"] + 1.25 + a[bk])),
                        to_px(b["x"] + sgn * b["drx"] * (b["hw"] + 1.25 + b[bk]), b["z"] + sgn * b["drz"] * (b["hw"] + 1.25 + b[bk])),
                        to_px(b["x"] + sgn * b["drx"] * (b["hw"] + 1.25), b["z"] + sgn * b["drz"] * (b["hw"] + 1.25)),
                    ], fill=surf_colors[a[sk]])
            for sgn, bk in [(-1, "barL"), (1, "barR")]:
                dr.line([
                    to_px(a["x"] + sgn * a["drx"] * a["hw"], a["z"] + sgn * a["drz"] * a["hw"]),
                    to_px(b["x"] + sgn * b["drx"] * b["hw"], b["z"] + sgn * b["drz"] * b["hw"]),
                ], fill=(0, 255, 80, 240), width=2)
                dr.line([
                    to_px(a["x"] + sgn * a["drx"] * (a["hw"] + 1.25 + a[bk]), a["z"] + sgn * a["drz"] * (a["hw"] + 1.25 + a[bk])),
                    to_px(b["x"] + sgn * b["drx"] * (b["hw"] + 1.25 + b[bk]), b["z"] + sgn * b["drz"] * (b["hw"] + 1.25 + b[bk])),
                ], fill=(255, 255, 0, 210), width=2)

        for k in range(len(pit_pts) - 1):
            pa, pb = pit_pts[k], pit_pts[k + 1]
            vx, vz = pb["x"] - pa["x"], pb["z"] - pa["z"]
            vl = math.hypot(vx, vz) or 1.0
            rx, rz = -vz / vl, vx / vl
            for sgn in (-1, 1):
                col = (255, 0, 255, 250) if (sgn == 1 or pa.get("hasInnerWall")) else (0, 255, 255, 240)
                dr.line([
                    to_px(pa["x"] + sgn * rx * pa["widthM"] * 0.5, pa["z"] + sgn * rz * pa["widthM"] * 0.5),
                    to_px(pb["x"] + sgn * rx * pb["widthM"] * 0.5, pb["z"] + sgn * rz * pb["widthM"] * 0.5),
                ], fill=col, width=2)

        for s in sub:
            if int(round(s["d"])) % 100 == 0:
                px, py = to_px(s["x"], s["z"])
                dr.ellipse((px - 3, py - 3, px + 3, py + 3), fill=(255, 255, 255))
                dr.text((px + 5, py - 5), f"{int(round(s['d']))}m", fill=(255, 255, 0))

        over = Image.alpha_composite(base, ov)
        combo = Image.new("RGB", (w_px * 2, w_px))
        combo.paste(base.convert("RGB"), (0, 0))
        combo.paste(over.convert("RGB"), (w_px, 0))
        out = OUT_DIR / f"{name}.jpg"
        combo.save(out, quality=90)
        print(f"Saved {out.relative_to(ROOT)} ({span * cos0:.0f}m)")


if __name__ == "__main__":
    main()
