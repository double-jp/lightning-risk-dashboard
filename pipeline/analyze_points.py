"""경남 낙뢰 개별 자료 분석: 시군구 배정, 강도·시간대·극성, 5km 격자.

입력: gn_lightning_points.csv, boundary/sgg_2018.json (통계청 2018 시군구 경계)
출력: analysis/ 폴더의 CSV들
"""
import csv
import json
import os
from collections import Counter, defaultdict

BOUNDARY = os.path.join("boundary", "sgg_2018.json")
POINTS = "gn_lightning_points.csv"
OUT_DIR = "analysis"
GRID = 0.05  # 약 5km (위도 0.05° ≈ 5.6km, 경도 0.05° ≈ 4.5km @35°N)
ST_BINS = [(0, 10, "10kA 미만"), (10, 30, "10~30kA"), (30, 50, "30~50kA"), (50, 1e9, "50kA 이상")]


def load_districts():
    with open(BOUNDARY, encoding="utf-8") as f:
        feats = json.load(f)["features"]
    out = []
    for ft in feats:
        p = ft["properties"]
        if not str(p["code"]).startswith("38"):  # 2018 통계청 코드: 경남 38xxx
            continue
        g = ft["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings = [poly for poly in polys]  # 각 poly = [외곽, 구멍...]
        xs = [x for poly in polys for x, _ in poly[0]]
        ys = [y for poly in polys for _, y in poly[0]]
        name = p["name"].replace("창원시", "창원시 ") if p["name"] != "창원시" else p["name"]
        out.append((name, rings, (min(xs), max(xs), min(ys), max(ys))))
    return out


def write_boundary(districts, path):
    """지도용 경남 경계: 좌표를 소수 3자리(약 100m)로 줄이고 연속 중복점 제거."""
    feats = []
    for name, polys, _ in districts:
        mp = []
        for poly in polys:
            rings = []
            for ring in poly:
                r = []
                for x, y in ring:
                    pt = [round(x, 3), round(y, 3)]
                    if not r or r[-1] != pt:
                        r.append(pt)
                if len(r) >= 4:
                    rings.append(r)
            if rings:
                mp.append(rings)
        feats.append({"type": "Feature", "properties": {"name": name},
                      "geometry": {"type": "MultiPolygon", "coordinates": mp}})
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, ensure_ascii=False, separators=(",", ":"))


def read_points():
    """개별 관측 행. 행정구역 통계(official_monthly_gn.csv)가 있는 달까지만: 진행 중인 달은 통계가 없어 기간이 어긋나므로 뺌."""
    with open("official_monthly_gn.csv", encoding="utf-8-sig") as f:
        last = max(r["YYYYMM"] for r in csv.DictReader(f))
    with open(POINTS, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["TM"][:6] <= last:
                yield r


def in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_polys(x, y, polys):
    return any(in_ring(x, y, p[0]) and not any(in_ring(x, y, h) for h in p[1:]) for p in polys)


def assign(lon, lat, districts):
    for name, polys, (x0, x1, y0, y1) in districts:
        if x0 <= lon <= x1 and y0 <= lat <= y1 and in_polys(lon, lat, polys):
            return name
    return None


def st_bin(st):
    a = abs(st)
    return next(label for lo, hi, label in ST_BINS if lo <= a < hi)


def self_check():
    sq = [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]], [[0.5, 0.5], [1, 0.5], [1, 1], [0.5, 1], [0.5, 0.5]]]
    assert in_polys(1.5, 1.5, [sq]) and not in_polys(0.7, 0.7, [sq]) and not in_polys(3, 1, [sq])
    assert st_bin(-9.9) == "10kA 미만" and st_bin(30) == "30~50kA" and st_bin(-75) == "50kA 이상"


def main():
    self_check()
    districts = load_districts()
    assert len(districts) == 22, len(districts)
    os.makedirs(OUT_DIR, exist_ok=True)
    write_boundary(districts, os.path.join(OUT_DIR, "gn_boundary.json"))

    by_d = defaultdict(Counter)        # 시군구 → 강도구간/극성 건수
    by_month = Counter()               # (YYYYMM, 시군구)
    by_hour = Counter()                # 시(0~23)
    by_hour_month = Counter()          # (월, 시)
    grid = Counter()                   # (격자 lon, lat)
    grid_month = Counter()             # (YYYYMM, 격자 lon, lat)
    st_abs = defaultdict(list)         # 시군구 → |ST|
    total = 0
    for r in read_points():
            lon, lat, st = float(r["LON"]), float(r["LAT"]), float(r["ST_kA"])
            name = assign(lon, lat, districts)
            if name is None:
                continue
            total += 1
            tm = r["TM"]
            by_d[name]["total"] += 1
            by_d[name][st_bin(st)] += 1
            by_d[name]["+" if st > 0 else "-"] += 1
            st_abs[name].append(abs(st))
            by_month[(tm[:6], name)] += 1
            by_hour[int(tm[8:10])] += 1
            by_hour_month[(int(tm[4:6]), int(tm[8:10]))] += 1
            cell = (round(lon // GRID * GRID + GRID / 2, 3), round(lat // GRID * GRID + GRID / 2, 3))
            grid[cell] += 1
            grid_month[(tm[:6], *cell)] += 1

    labels = [b[2] for b in ST_BINS]
    with open(os.path.join(OUT_DIR, "district_summary.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["district", "strikes", "lt10", "b10_30", "b30_50", "ge50", "hi_share", "pos_share", "mean_ka", "max_ka"])
        for name, c in sorted(by_d.items(), key=lambda kv: -kv[1]["total"]):
            n = c["total"]
            hi = c["30~50kA"] + c["50kA 이상"]
            w.writerow([name, n, *[c[l] for l in labels], round(100 * hi / n, 1), round(100 * c["+"] / n, 1),
                        round(sum(st_abs[name]) / n, 1), round(max(st_abs[name]), 1)])
    with open(os.path.join(OUT_DIR, "monthly_by_district.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["ym", "district", "strikes"])
        for (m, name), n in sorted(by_month.items()):
            w.writerow([m, name, n])
    with open(os.path.join(OUT_DIR, "hourly.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["hour", "strikes", "share"])
        for h in range(24):
            w.writerow([h, by_hour[h], round(100 * by_hour[h] / total, 2) if total else 0])
    with open(os.path.join(OUT_DIR, "hourly_by_month.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["month", "hour", "strikes"])
        for (m, h), n in sorted(by_hour_month.items()):
            w.writerow([m, h, n])
    with open(os.path.join(OUT_DIR, "grid_5km.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["lon", "lat", "strikes"])
        for (x, y), n in sorted(grid.items(), key=lambda kv: -kv[1]):
            w.writerow([x, y, n])
    with open(os.path.join(OUT_DIR, "grid_5km_monthly.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["ym", "lon", "lat", "strikes"])
        for (m, x, y), n in sorted(grid_month.items()):
            w.writerow([m, x, y, n])
    assert sum(grid_month.values()) == total
    print("경남 내 낙뢰:", total)


if __name__ == "__main__":
    main()
