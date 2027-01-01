#!/usr/bin/env python3
"""Generate pixel-exact Esri World Imagery side-by-side overlays for Monza."""
from __future__ import annotations

import io
import json
import math
import pathlib
import urllib.request

from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIR = ROOT / "tracks" / "monza"
OUT_DIR = ROOT / "artifacts" / "aerial" / "satellite_monza"


def cos_b(a: float, b: float, t: float) -> float:
    c = max(0.0, min(1.0, t))
    return a + (b - a) * (0.5 * (1.0 - math.cos(math.pi * c)))


def width_at(d: float, total: float) -> float:
    d = ((d % total) + total) % total
    if d >= 5200 or d <= 555: return 13.5
    if d <= 585: return cos_b(13.5, 14.5, (d - 555) / 30)
    if d <= 625: return 14.5
    if d <= 655: return cos_b(14.5, 12.0, (d - 625) / 30)
    if d <= 705: return 12.0
    if d <= 760: return cos_b(12.0, 12.5, (d - 705) / 55)
    if d <= 1760: return 12.5
    if d <= 1795: return cos_b(12.5, 11.5, (d - 1760) / 35)
    if d <= 1930: return 11.5
    if d <= 1985: return cos_b(11.5, 12.0, (d - 1930) / 55)
    if d <= 2130: return 12.0
    if d <= 2165: return cos_b(12.0, 11.5, (d - 2130) / 35)
    if d <= 2650: return 11.5
    if d <= 2705: return cos_b(11.5, 12.0, (d - 2650) / 55)
    if d <= 3890: return 12.0
    if d <= 3950: return cos_b(12.0, 12.5, (d - 3890) / 60)
    if d <= 4740: return 12.5
    if d <= 4800: return cos_b(12.5, 13.5, (d - 4740) / 60)
    return 13.5


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    osm = json.loads((DIR / "osm_monza.json").read_text(encoding="utf-8"))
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

    # Match applyBarrierPath in circuit-features.ts. In the chicanes the
    # barriers follow the straight escape road, not the local track normal.
    def wall(s: dict, sign: int) -> tuple[float, float]:
        side = "right" if sign > 0 else "left"
        offset = sign * (s["hw"] + 1.25 + s["barR" if sign > 0 else "barL"])
        x, z = s["x"] + offset * s["drx"], s["z"] + offset * s["drz"]
        d = s["d"]
        for path in feat.get("barrierPaths", []):
            pts = path["points"]
            if side != path["driverSide"] or not pts[0][0] < d < pts[-1][0]:
                continue
            weight = min(1, (d - pts[0][0]) / 15, (pts[-1][0] - d) / 15)
            for (a, ax, az), (b, bx, bz) in zip(pts, pts[1:]):
                if d <= b:
                    t = (d - a) / (b - a)
                    return x + weight * (ax + (bx - ax) * t - x), z + weight * (az + (bz - az) * t - z)
        return x, z

    pit = feat.get("pitLane", {})
    pit_pts = pit.get("roadwayPoints", [])
    def in_bypass(d: float) -> bool:
        for interval in pit.get("barrierBypassRanges", []):
            start, end = interval["startM"], interval["endM"]
            if (d - start) % total < (end - start) % total:
                return True
        return False

    sectors = [
        ("01_sf_pit_t1", 5500, 780, 55),
        ("02_curva_grande", 880, 1520, 50),
        ("03_roggia", 1740, 2020, 45),
        ("04_lesmos", 2120, 2760, 55),
        ("05_ascari", 3540, 3980, 50),
        ("06_parabolica_pit_entry", 4720, 5500, 55),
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
        base = Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "MonzaSat/1.0"}), timeout=25).read())).convert("RGBA")
        ov = Image.new("RGBA", (w_px, w_px), (0, 0, 0, 0))
        dr = ImageDraw.Draw(ov)

        def to_px(x: float, z: float) -> tuple[float, float]:
            mx, my = xz_to_3857(x, z)
            return ((mx - min_x) / (max_x - min_x) * w_px, (max_y - my) / (max_y - min_y) * w_px)

        for i in range(n):
            a, b = samples[i], samples[(i + 1) % n]
            if not (min_x - 100 <= a["mx"] <= max_x + 100 and min_y - 100 <= a["my"] <= max_y + 100):
                continue
            for sgn, sk in [(-1, "surfL"), (1, "surfR")]:
                if a[sk] in surf_colors and not (sgn == 1 and in_bypass(a["d"])):
                    dr.polygon([
                        to_px(a["x"] + sgn * a["drx"] * (a["hw"] + 1.25), a["z"] + sgn * a["drz"] * (a["hw"] + 1.25)),
                        to_px(*wall(a, sgn)),
                        to_px(*wall(b, sgn)),
                        to_px(b["x"] + sgn * b["drx"] * (b["hw"] + 1.25), b["z"] + sgn * b["drz"] * (b["hw"] + 1.25)),
                    ], fill=surf_colors[a[sk]])
            for sgn in (-1, 1):
                dr.line([
                    to_px(a["x"] + sgn * a["drx"] * a["hw"], a["z"] + sgn * a["drz"] * a["hw"]),
                    to_px(b["x"] + sgn * b["drx"] * b["hw"], b["z"] + sgn * b["drz"] * b["hw"]),
                ], fill=(0, 255, 80, 240), width=2)
                if sgn == 1 and in_bypass(a["d"]):
                    continue  # The dedicated pit road replaces the main Armco.
                dr.line([
                    to_px(*wall(a, sgn)),
                    to_px(*wall(b, sgn)),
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
