"""경남 낙뢰 개별 자료를 읍면동 단위로 집계.

입력: gn_lightning_points.csv, boundary/emd_2018.json, boundary/sgg_2018.json (통계청 2018 경계)
출력: analysis/emd_summary.csv, analysis/gn_emd_boundary.json
"""
import csv
import json
import math
import os
from collections import Counter

from analyze_points import read_points, OUT_DIR, write_boundary, in_polys, self_check

EMD = os.path.join("boundary", "emd_2018.json")
SGG = os.path.join("boundary", "sgg_2018.json")
def span_years(yms):
    """자료 첫 달~마지막 달 개월 수 ÷ 12."""
    a, b = min(yms), max(yms)
    return ((int(b[:4]) - int(a[:4])) * 12 + int(b[4:]) - int(a[4:]) + 1) / 12


def ring_area_km2(ring):
    """경위도 고리 면적(km²): 고리 평균 위도 기준 등장방형 투영 후 신발끈 공식."""
    lat0 = math.radians(sum(y for _, y in ring) / len(ring))
    kx, ky = 111.32 * math.cos(lat0), 110.57
    s = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))
    return abs(s) / 2 * kx * ky


def load(path, code_len, prefix="38"):
    with open(path, encoding="utf-8") as f:
        feats = json.load(f)["features"]
    out = []
    for ft in feats:
        p = ft["properties"]
        code = str(p["code"])
        if not code.startswith(prefix) or len(code) != code_len:  # prefix "" = 전국
            continue
        g = ft["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        xs = [x for poly in polys for x, _ in poly[0]]
        ys = [y for poly in polys for _, y in poly[0]]
        area = sum(ring_area_km2(poly[0]) - sum(ring_area_km2(h) for h in poly[1:]) for poly in polys)
        out.append((code, p["name"], polys, (min(xs), max(xs), min(ys), max(ys)), area))
    return out


def main():
    self_check()
    sq = [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1], [0, 0]]
    assert abs(ring_area_km2(sq) - 0.1 * 111.32 * 0.1 * 110.57) < 1  # 적도 부근 0.1°×0.1° ≈ 123km²
    sgg = {c: (n.replace("창원시", "창원시 ") if n != "창원시" else n) for c, n, *_ in load(SGG, 5)}
    emd = load(EMD, 7)
    assert len(sgg) == 22 and len(emd) > 300, (len(sgg), len(emd))

    cnt = {c: Counter() for c, *_ in emd}
    mx = Counter()
    miss = 0
    yms = set()
    for r in read_points():
            lon, lat, st = float(r["LON"]), float(r["LAT"]), float(r["ST_kA"])
            yms.add(r["TM"][:6])
            hit = next((c for c, _, polys, (x0, x1, y0, y1), _ in emd
                        if x0 <= lon <= x1 and y0 <= lat <= y1 and in_polys(lon, lat, polys)), None)
            if hit is None:
                miss += 1
                continue
            a = abs(st)
            c = cnt[hit]
            c["n"] += 1
            c["hi"] += a >= 30
            c["ge50"] += a >= 50
            c["pos"] += st > 0
            mx[hit] = max(mx[hit], a)

    YEARS = span_years(yms)
    assert span_years({"202401", "202611"}) == 35 / 12
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "emd_summary.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["code", "sgg", "emd", "area_km2", "strikes", "hi", "ge50", "dens", "hi_dens", "hi_share", "pos_share", "max_ka"])
        for code, name, _, _, area in emd:
            c = cnt[code]
            n = c["n"]
            w.writerow([code, sgg[code[:5]], name, round(area, 2), n, c["hi"], c["ge50"],
                        round(n / YEARS / area, 3), round(c["hi"] / YEARS / area, 3),
                        round(100 * c["hi"] / n, 1) if n else 0, round(100 * c["pos"] / n, 1) if n else 0,
                        round(mx[code], 1)])
    write_boundary([(f"{sgg[c[:5]]} {n}", polys, None) for c, n, polys, _, _ in emd],
                   os.path.join(OUT_DIR, "gn_emd_boundary.json"))
    total = sum(c["n"] for c in cnt.values())
    print("읍면동 배정:", total, "경계 밖:", miss, "면적 합(km²):", round(sum(e[4] for e in emd)))


if __name__ == "__main__":
    main()
