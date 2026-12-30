#!/usr/bin/env python3
"""
Fetch official 20 cm LVermGeo Rheinland-Pfalz DOP20 orthophotos (EPSG:25832 — zero Web Mercator warping)
and overlay our 3 unified Nürburgring centerlines, exact ±halfW asphalt edges, color-coded kerb styles,
concrete bowls, pit lanes, inactive branches, grandstands, and block-off barriers for pixel-exact verification.

Outputs 16 high-resolution overlays to artifacts/aerial/satellite/nurburgring_*.jpg
"""

from __future__ import annotations

import io
import json
import math
import pathlib
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "artifacts" / "aerial" / "satellite"
CACHE_DIR = ROOT / "scratch" / "nurburgring_lidar" / "ortho"
OUT_DIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR.mkdir(parents=True, exist_ok=True)

ORIGIN_LAT = 50.36399483033708
ORIGIN_LON = 6.96253655599251
KX = 111320.0 * math.cos(math.radians(ORIGIN_LAT))
KY = 110574.0
TF = Transformer.from_crs("EPSG:4326", "EPSG:25832", always_xy=True)

WMS_URL = "https://geo4.service24.rlp.de/wms/rp_dop20.fcgi"

KERB_COLORS = {
    "sawtooth_fia": (239, 68, 68, 235),           # Red
    "wide_exit": (250, 204, 21, 235),             # Yellow
    "nordschleife_high_step": (249, 115, 22, 235),# Orange
    "brick_drain": (168, 85, 247, 235),           # Purple
}


def xz_to_utm(x: float, z: float) -> tuple[float, float]:
    lat = ORIGIN_LAT - z / KY
    lon = ORIGIN_LON + x / KX
    e, n = TF.transform(lon, lat)
    return float(e), float(n)


def fetch_ortho(name: str, min_e: float, min_n: float, max_e: float, max_n: float, w: int = 1200, h: int = 900) -> Image.Image:
    cache_path = CACHE_DIR / f"{name}_{int(min_e)}_{int(min_n)}_{int(max_e)}_{int(max_n)}.jpg"
    if cache_path.exists() and cache_path.stat().st_size > 2000:
        return Image.open(cache_path).convert("RGB")
    params = {
        "SERVICE": "WMS",
        "VERSION": "1.1.1",
        "REQUEST": "GetMap",
        "LAYERS": "rp_dop20",
        "STYLES": "",
        "SRS": "EPSG:25832",
        "BBOX": f"{min_e:.1f},{min_n:.1f},{max_e:.1f},{max_n:.1f}",
        "WIDTH": str(w),
        "HEIGHT": str(h),
        "FORMAT": "image/jpeg",
    }
    url = f"{WMS_URL}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "FullOfWater-TrackSurvey/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    cache_path.write_bytes(data)
    return Image.open(io.BytesIO(data)).convert("RGB")


def load_json_opt(p: pathlib.Path) -> dict | None:
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def cos_blend(a: float, b: float, t: float) -> float:
    c = max(0.0, min(1.0, t))
    return a + (b - a) * 0.5 * (1.0 - math.cos(math.pi * c))


def compute_track_geom(data: dict, circuit_id: str) -> tuple[list[float], list[float], list[float], list[tuple[float, float]]]:
    pts = data["points"]
    n = len(pts)
    total_m = float(data.get("total", n * 5.0))
    segs = data.get("segments", [])
    dists = [0.0]
    for i in range(1, n):
        dists.append(dists[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]))

    def landmark_at(d: float) -> str:
        best = segs[0]["name"] if segs else ""
        for s in segs:
            if s["s"] <= d:
                best = s["name"]
            else:
                break
        return best

    half_w = []
    left_vec = []  # driver-left (+b = (tz, -tx))
    grades = []
    for i in range(n):
        ip = (i - 2) % n
        in_ = (i + 2) % n
        tx = pts[in_][0] - pts[ip][0]
        tz = pts[in_][2] - pts[ip][2]
        tl = math.hypot(tx, tz) or 1e-6
        tx /= tl
        tz /= tl
        left_vec.append((tz, -tx))
        ds = math.hypot(pts[in_][0] - pts[ip][0], pts[in_][2] - pts[ip][2]) or 20.0
        grades.append((pts[in_][1] - pts[ip][1]) / ds)

        d = dists[i]
        tw = 12.0
        if circuit_id == "gp_strecke":
            if d >= total_m - 200 or d <= 620:
                tw = 15.0
            elif d <= 710:
                tw = cos_blend(15.0, 14.0, (d - 620) / 90)
            elif d <= 1050:
                tw = 14.5
            elif d <= 1120:
                tw = cos_blend(14.5, 13.5, (d - 1050) / 70)
            elif d <= 1720:
                tw = 13.5
            elif d <= 1800:
                tw = cos_blend(13.5, 12.5, (d - 1720) / 80)
            elif d <= 4760:
                tw = 12.5
            else:
                tw = cos_blend(12.5, 14.0, (d - 4760) / 200)
        else:
            ln = landmark_at(d)
            if circuit_id == "24h" and (d <= 4250 or d >= total_m - 420):
                if d <= 620 or d >= total_m - 420:
                    tw = 15.0
                elif d <= 950:
                    tw = 14.2
                elif d <= 1180:
                    tw = 11.5
                else:
                    tw = 12.5
            elif "T13" in ln or "Sabine" in ln:
                tw = 11.5
            elif "Karussell" in ln:
                tw = 10.5
            elif any(k in ln for k in ("Flugplatz", "Schwedenkreuz", "Fuchsröhre", "Kesselchen", "Döttinger")):
                tw = 9.4
            elif any(k in ln for k in ("Hatzenbach", "Hocheichen", "Adenauer", "Metzgesfeld", "Kallenhard", "Wehrseifen", "Breidscheid", "Ex-Mühle", "Exmühle", "Bergwerk", "Hohe Acht", "Wippermann", "Eschbach", "Brünnchen", "Pflanzgarten", "Schwalbenschwanz")):
                tw = 8.4
            else:
                tw = 8.8
        half_w.append(tw * 0.5)
    return dists, half_w, grades, left_vec


def main() -> None:
    gp = json.loads((ROOT / "tracks/gp/osm_gp.json").read_text(encoding="utf-8"))
    nord = json.loads((ROOT / "tracks/nordschleife/osm_nordschleife.json").read_text(encoding="utf-8"))
    h24 = json.loads((ROOT / "tracks/24h/osm_24h.json").read_text(encoding="utf-8"))
    gp_feat = load_json_opt(ROOT / "tracks/gp/features.json")
    nord_feat = load_json_opt(ROOT / "tracks/nordschleife/features.json")
    h24_feat = load_json_opt(ROOT / "tracks/24h/features.json")
    gp_cfg = load_json_opt(ROOT / "tracks/gp/circuit-config.json")
    nord_cfg = load_json_opt(ROOT / "tracks/nordschleife/circuit-config.json")

    gp_geom = compute_track_geom(gp, "gp_strecke")
    nord_geom = compute_track_geom(nord, "nordschleife")
    h24_geom = compute_track_geom(h24, "24h")

    def find_seg_xz(data: dict, substr: str) -> tuple[float, float]:
        s = next((sg for sg in data["segments"] if substr.lower() in sg["name"].lower()), None)
        if not s:
            p = data["points"][0]
            return p[0], p[2]
        idx = int(round(s["s"] / 5.0)) % len(data["points"])
        p = data["points"][idx]
        return p[0], p[2]

    zones = [
        ("nurburgring_01_gp_sf_pits", find_seg_xz(gp, "GP Start-Ziel"), 340, 255, "GP S/F, Pit Lane & Castrol-S"),
        ("nurburgring_02_arena_24h_cut", find_seg_xz(gp, "Mercedes-Arena"), 340, 255, "Mercedes-Arena & 24h Variante Cut"),
        ("nurburgring_03_dunlop_schumacher", find_seg_xz(gp, "Dunlop-Kehre"), 360, 270, "Dunlop-Kehre & Schumacher-S"),
        ("nurburgring_04_ngk_sabine_t13", find_seg_xz(nord, "T13"), 400, 300, "NGK, T13 Pit Lane & Sabine-Schmitz-Kurve"),
        ("nurburgring_05_hatzenbach", find_seg_xz(nord, "Hatzenbach"), 360, 270, "Hatzenbach & Hocheichen"),
        ("nurburgring_06_flugplatz", find_seg_xz(nord, "Flugplatz"), 380, 285, "Quiddelbacher Höhe & Flugplatz"),
        ("nurburgring_07_schwedenkreuz_aremberg", find_seg_xz(nord, "Aremberg"), 420, 315, "Schwedenkreuz & Aremberg"),
        ("nurburgring_08_fuchsroehre_adenauer", find_seg_xz(nord, "Adenauer Forst"), 400, 300, "Fuchsröhre & Adenauer Forst"),
        ("nurburgring_09_kallenhard_wehrseifen", find_seg_xz(nord, "Wehrseifen"), 400, 300, "Kallenhard & Wehrseifen"),
        ("nurburgring_10_breidscheid_exmuehle", find_seg_xz(nord, "Breidscheid"), 380, 285, "Breidscheid & Ex-Mühle"),
        ("nurburgring_11_bergwerk_kesselchen", find_seg_xz(nord, "Bergwerk"), 420, 315, "Bergwerk & Kesselchen"),
        ("nurburgring_12_karussell", find_seg_xz(nord, "Karussell"), 300, 225, "Caracciola-Karussell & Hohe Acht"),
        ("nurburgring_13_wippermann_bruennchen", find_seg_xz(nord, "Brünnchen"), 400, 300, "Wippermann, Eschbach & Brünnchen"),
        ("nurburgring_14_pflanzgarten_sprung", find_seg_xz(nord, "Pflanzgarten"), 420, 315, "Pflanzgarten & Sprunghügel"),
        ("nurburgring_15_schwalbenschwanz_mini", find_seg_xz(nord, "Mini-Karussell"), 340, 255, "Schwalbenschwanz & Kleines Karussell"),
        ("nurburgring_16_tiergarten_hohenrain", find_seg_xz(nord, "Tiergarten"), 400, 300, "Galgenkopf, Tiergarten & Hohenrain"),
    ]

    for fname, (cx, cz), half_w_box, half_h_box, title in zones:
        ce, cn = xz_to_utm(cx, cz)
        min_e, max_e = ce - half_w_box, ce + half_w_box
        min_n, max_n = cn - half_h_box, cn + half_h_box
        img = fetch_ortho(fname, min_e, min_n, max_e, max_n, 1200, 900)
        draw = ImageDraw.Draw(img, "RGBA")
        iw, ih = img.size

        def to_px(x: float, z: float) -> tuple[float, float]:
            e, n = xz_to_utm(x, z)
            return ((e - min_e) / (max_e - min_e) * iw, (max_n - n) / (max_n - min_n) * ih)

        def in_view(p: tuple[float, float]) -> bool:
            return -200 <= p[0] <= iw + 200 and -200 <= p[1] <= ih + 200

        def draw_line(pts_xz, color, width=2, closed=True):
            npts = len(pts_xz)
            lim = npts if closed else npts - 1
            for i in range(lim):
                pa, pb = to_px(*pts_xz[i]), to_px(*pts_xz[(i + 1) % npts])
                if in_view(pa) or in_view(pb):
                    draw.line([pa, pb], fill=color, width=width)

        # Draw asphalt edge corridors (±halfW) for GP & Nordschleife + grade ticks
        for data, geom, edge_col in (
            (gp, gp_geom, (56, 189, 248, 170)),
            (nord, nord_geom, (74, 222, 128, 160)),
        ):
            dists, hw_arr, grades, lvec = geom
            pts = data["points"]
            npts = len(pts)
            l_edge = [(pts[i][0] + lvec[i][0] * hw_arr[i], pts[i][2] + lvec[i][1] * hw_arr[i]) for i in range(npts)]
            r_edge = [(pts[i][0] - lvec[i][0] * hw_arr[i], pts[i][2] - lvec[i][1] * hw_arr[i]) for i in range(npts)]
            draw_line(l_edge, edge_col, width=2)
            draw_line(r_edge, edge_col, width=2)
            # Subtle centerline colored by LiDAR grade (red=steep climb, blue=steep drop, white=flat)
            for i in range(npts):
                pa = to_px(pts[i][0], pts[i][2])
                if not in_view(pa):
                    continue
                pb = to_px(pts[(i + 1) % npts][0], pts[(i + 1) % npts][2])
                g = max(-0.14, min(0.14, grades[i]))
                if g >= 0:
                    t = g / 0.14
                    c = (int(240), int(240 - 150 * t), int(240 - 180 * t), 190)
                else:
                    t = -g / 0.14
                    c = (int(240 - 180 * t), int(240 - 70 * t), int(240), 190)
                draw.line([pa, pb], fill=c, width=2)

        # Draw 24h Variante Cut / GP-Nordschleife splice in yellow where distinct
        draw_line([(p[0], p[2]) for p in h24["points"]], (250, 204, 21, 95), width=2)

        # Draw color-coded kerb zones & concrete bowls
        for data, geom, feat, cfg in (
            (gp, gp_geom, gp_feat, gp_cfg),
            (nord, nord_geom, nord_feat, nord_cfg),
        ):
            if not feat:
                continue
            dists, hw_arr, _, lvec = geom
            pts = data["points"]
            npts = len(pts)
            for kz in feat.get("kerbZones") or []:
                s, e = kz["startM"], kz["endM"]
                side_sign = 1.0 if kz["driverSide"] == "left" else -1.0
                col = KERB_COLORS.get(kz.get("style", ""), (255, 255, 255, 220))
                prev = None
                for i in range(npts):
                    if s <= dists[i] <= e:
                        off = hw_arr[i] + kz.get("widthM", 1.1) * 0.55
                        px = to_px(pts[i][0] + lvec[i][0] * off * side_sign, pts[i][2] + lvec[i][1] * off * side_sign)
                        if prev is not None and (in_view(prev) or in_view(px)):
                            draw.line([prev, px], fill=col, width=4)
                        prev = px
                    else:
                        prev = None
            if cfg:
                for ci in cfg.get("concreteIntervals") or []:
                    s, e = ci["start"], ci["end"]
                    prev = None
                    for i in range(npts):
                        if s <= dists[i] <= e:
                            px = to_px(pts[i][0], pts[i][2])
                            if prev is not None and (in_view(prev) or in_view(px)):
                                draw.line([prev, px], fill=(56, 189, 248, 255), width=6)
                            prev = px
                        else:
                            prev = None

        # Draw pit lanes, buildings, grandstands & block-off barriers
        for feat, pcol in ((gp_feat, (249, 115, 22, 240)), (nord_feat, (236, 72, 153, 240))):
            if not feat:
                continue
            for b in feat.get("buildings") or []:
                bx, bz = b["x"], b["z"]
                hl, hw = b["lengthM"] * 0.5, b["widthM"] * 0.5
                yr = b.get("yawRad", 0.0)
                ca, sa = math.cos(yr), math.sin(yr)
                corners = [
                    to_px(bx + (-hw * ca + hl * sa), bz + (hw * sa + hl * ca)),
                    to_px(bx + (hw * ca + hl * sa), bz + (-hw * sa + hl * ca)),
                    to_px(bx + (hw * ca - hl * sa), bz + (-hw * sa - hl * ca)),
                    to_px(bx + (-hw * ca - hl * sa), bz + (hw * sa - hl * ca)),
                ]
                if any(in_view(c) for c in corners):
                    draw.polygon(corners, fill=(148, 163, 184, 70), outline=(226, 232, 240, 175))
            for gs in feat.get("grandstands") or []:
                gx, gz = gs["x"], gs["z"]
                hl, hw = gs["lengthM"] * 0.5, gs["widthM"] * 0.5
                yr = gs.get("yawRad", 0.0)
                ca, sa = math.cos(yr), math.sin(yr)
                corners = [
                    to_px(gx + (-hw * ca + hl * sa), gz + (hw * sa + hl * ca)),
                    to_px(gx + (hw * ca + hl * sa), gz + (-hw * sa + hl * ca)),
                    to_px(gx + (hw * ca - hl * sa), gz + (-hw * sa - hl * ca)),
                    to_px(gx + (-hw * ca - hl * sa), gz + (hw * sa - hl * ca)),
                ]
                if any(in_view(c) for c in corners):
                    draw.polygon(corners, fill=(59, 130, 246, 105), outline=(191, 219, 254, 235))
            pl = (feat.get("pitLane") or {}).get("roadwayPoints") or []
            if len(pl) >= 2:
                draw_line([(q["x"], q["z"]) for q in pl], pcol, width=4, closed=False)
            for bo in feat.get("blockoffBarriers") or []:
                px, py = to_px(bo["x"], bo["z"])
                if -50 <= px <= iw + 50 and -50 <= py <= ih + 50:
                    r = 8
                    draw.ellipse([px - r, py - r, px + r, py + r], fill=(239, 68, 68, 240), outline=(255, 255, 255, 255), width=2)

        # Legend
        draw.rectangle([10, 10, 860, 44], fill=(0, 0, 0, 195))
        draw.text(
            (18, 18),
            f"{title}  |  Edges: Cyan=GP Grn=Nord  |  Kerbs: Red=FIA Yel=Exit Org=HighStep Purp=Brick  |  Pit: Org=GP Pink=T13  |  Grade: Red=Up Blu=Dn",
            fill=(248, 250, 252, 255),
        )
        out_path = OUT_DIR / f"{fname}.jpg"
        img.save(out_path, quality=90)
        print(f"  ✅ Saved {out_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
