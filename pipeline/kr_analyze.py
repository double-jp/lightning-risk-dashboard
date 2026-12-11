"""전국 낙뢰 개별 관측 분석: 시도·시군구·읍면동 배정, 5km 격자, 월별 집계, 지도용 경계.

입력: kr_lightning_points.csv (lgt_points_download.py ... --kr), official_monthly_kr.csv (fetch_official.py ... --kr),
      boundary/sgg_2018.json, boundary/emd_2018.json (통계청 2018 경계)
출력: analysis_kr/ 폴더
  kr_lightning_monthly.csv  행정구역 통계 월별(2018 경계 코드로 맞춤)   kr_district_area.csv 시군구 면적
  grid_5km.csv, grid_5km_monthly.csv, hourly_monthly.csv, district_monthly.csv, emd_monthly.csv, emd_summary.csv
  kr_boundary.json(시군구), kr_emd_boundary.json(읍면동), 둘 다 단순화
사용: python -X utf8 kr_analyze.py
"""
import csv
import json
import os
import re
from collections import Counter, defaultdict

from analyze_emd import EMD, SGG, load, span_years
from analyze_points import GRID, in_polys, self_check

POINTS, OFFICIAL, OUT_DIR = "kr_lightning_points.csv", "official_monthly_kr.csv", "analysis_kr"
# 2018 통계청 시도 코드 → 약칭
SIDO = {"11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "29": "세종",
        "31": "경기", "32": "강원", "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주"}
# 행정구역 통계(현행 이름)의 시도 이름 → 2018 약칭. 전남광주통합특별시는 구 이름으로 광주 구를 가름
OFF_SIDO = {"서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천", "광주광역시": "광주",
            "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종", "경기도": "경기", "강원도": "강원",
            "강원특별자치도": "강원", "충청북도": "충북", "충청남도": "충남", "전라북도": "전북", "전북특별자치도": "전북",
            "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주"}
GWANGJU_GU = {"동구", "서구", "남구", "북구", "광산구"}
# 2018 경계 뒤 바뀐 이름 → 2018 이름. 인천 2026.7 개편: 제물포·영종구 = 옛 중구+동구, 서해·검단구 = 옛 서구
RENAME = {("세종", "세종특별자치시"): "세종시", ("인천", "미추홀구"): "남구", ("인천", "제물포구"): "중구",
          ("인천", "영종구"): "중구", ("인천", "서해구"): "서구", ("인천", "검단구"): "서구"}
# 행정구역 통계에서 나눌 수 없는 2018 시군구 묶음: 동구 → 중구로 합쳐 '인천 중구·동구' 한 줄
MERGE = {"23020": "23010"}
MERGED_NAME = {"23010": "인천 중구·동구"}
SIMPLIFY = 0.002  # 지도용 단순화 허용 오차(도, 약 200m)


def sgg_label(code, name):
    """'전주시완산구' → '전북 전주시 완산구', 세종시 → '세종 세종시'."""
    m = re.match(r"^(.+?시)(.+구)$", name)
    return SIDO[code[:2]] + " " + (f"{m[1]} {m[2]}" if m else name)


def off_key(full):
    """행정구역 통계 이름 '경상남도 창원시 의창구' → ('경남', '창원시 의창구')."""
    sido, rest = full.split(" ", 1)
    if sido == "전남광주통합특별시":
        return ("광주" if rest in GWANGJU_GU else "전남"), rest
    if sido == "대구광역시" and rest == "군위군":  # 2023.7 경북에서 대구로 옮김: 2018 경계는 경북
        return "경북", rest
    return OFF_SIDO[sido], rest


def rdp(pts, eps):
    """Douglas-Peucker 단순화(재귀 대신 스택)."""
    if len(pts) < 5:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        norm = (dx * dx + dy * dy) ** .5 or 1e-12
        best, idx = -1, -1
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - x1) - dx * (pts[i][1] - y1)) / norm
            if d > best:
                best, idx = d, i
        if best > eps:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def write_simple(items, path):
    """(이름, 속성, polys) → 단순화한 GeoJSON. 너무 작아 사라진 고리는 뺌."""
    feats = []
    for name, props, polys in items:
        mp = []
        for poly in polys:
            rings = []
            for j, ring in enumerate(poly):
                m = len(ring) // 2  # 닫힌 고리는 시작=끝이라 두 토막으로 나눠 단순화
                r = [[round(x, 3), round(y, 3)] for x, y in rdp(ring[:m + 1], SIMPLIFY)[:-1] + rdp(ring[m:], SIMPLIFY)]
                r = [p for i, p in enumerate(r) if i == 0 or p != r[i - 1]]
                a = sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2
                if len(r) >= 4 and abs(a) >= 1e-5 and (j == 0 or rings):  # 단순화로 납작해진 섬은 d3가 지구 전체로 그려 지도가 깨짐
                    rings.append(r if (a < 0) == (j == 0) else r[::-1])  # d3: 바깥 고리 시계, 구멍 반시계
            if rings:
                mp.append(rings)
        if mp:
            feats.append({"type": "Feature", "properties": {"name": name, **props},
                          "geometry": {"type": "MultiPolygon", "coordinates": mp}})
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, ensure_ascii=False, separators=(",", ":"))


def official(sgg):
    """행정구역 통계를 2018 경계 시군구로 맞춤. 2018 뒤 생긴 구는 시로 합치고, 맞출 수 없는 이름은 멈춤."""
    by_name = {}
    for code, label in sgg.items():
        sido, rest = label.split(" ", 1)
        by_name[(sido, rest)] = code
    rows, miss = defaultdict(int), Counter()
    with open(OFFICIAL, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            sido, rest = off_key(r["시군구"])
            rest = RENAME.get((sido, rest), rest)
            code = by_name.get((sido, rest))
            if code is None:
                # 2018 뒤 새로 나뉜 구(예: 화성시 ○○구, 부천시 원미구) → 2018에 구가 없던 시로 합침
                city = rest.split(" ")[0]
                code = by_name.get((sido, city))
                if code is None:
                    miss[(sido, rest)] += 1
                    continue
            rows[(r["YYYYMM"], MERGE.get(code, code))] += int(r["건수"])
    assert not miss, f"맞출 수 없는 시군구: {sorted(miss)}"
    return rows


def main():
    self_check()
    assert sgg_label("35011", "전주시완산구") == "전북 전주시 완산구" and sgg_label("29010", "세종시") == "세종 세종시"
    assert off_key("전남광주통합특별시 광산구") == ("광주", "광산구") and off_key("강원특별자치도 고성군") == ("강원", "고성군")
    assert rdp([[0, 0], [1, 0.0001], [2, 0], [3, 0], [4, 0]], 0.01) == [[0, 0], [4, 0]]
    os.makedirs(OUT_DIR, exist_ok=True)
    sgg_raw = load(SGG, 5, "")
    sgg = {c: sgg_label(c, n) for c, n, *_ in sgg_raw}
    emd = load(EMD, 7, "")
    assert len(sgg) == 250 and len(emd) > 3400, (len(sgg), len(emd))

    # 행정구역 통계(월별 시군구)와 면적
    area = defaultdict(float)
    for c, _, _, _, a in emd:
        area[MERGE.get(c[:5], c[:5])] += a
    oname = lambda c: MERGED_NAME.get(c, sgg[c])
    off = official(sgg)
    last = max(ym for ym, _ in off)
    with open(os.path.join(OUT_DIR, "kr_lightning_monthly.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["ym", "year", "month", "cd", "sido", "name", "strikes"])
        for (ym, c), n in sorted(off.items()):
            w.writerow([ym, ym[:4], int(ym[4:]), c, sgg[c].split(" ")[0], oname(c), n])
    with open(os.path.join(OUT_DIR, "kr_district_area.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["cd", "sido", "name", "area_km2"])
        for c in sorted(area):
            w.writerow([c, sgg[c].split(" ")[0], oname(c), round(area[c], 1)])

    # 읍면동 찾기용 격자 색인
    idx = defaultdict(list)
    for i, (_, _, _, (x0, x1, y0, y1), _) in enumerate(emd):
        for gx in range(int(x0 // GRID), int(x1 // GRID) + 1):
            for gy in range(int(y0 // GRID), int(y1 // GRID) + 1):
                idx[(gx, gy)].append(i)

    grid, grid_m, hour, dist, dmax, em, emax, cnt, mx = (Counter(), Counter(), Counter(), defaultdict(Counter), Counter(),
                                                       defaultdict(Counter), Counter(), defaultdict(Counter), Counter())
    yms, total, miss = set(), 0, 0
    with open(POINTS, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            ym = r["TM"][:6]
            if ym > last:  # 행정구역 통계가 없는 진행 중인 달은 뺌(경남 분석과 같음)
                continue
            lon, lat, st = float(r["LON"]), float(r["LAT"]), float(r["ST_kA"])
            gx, gy = int(lon // GRID), int(lat // GRID)
            hit = next((i for i in idx.get((gx, gy), ())
                        if emd[i][3][0] <= lon <= emd[i][3][1] and emd[i][3][2] <= lat <= emd[i][3][3]
                        and in_polys(lon, lat, emd[i][2])), None)
            if hit is None:
                miss += 1
                continue
            code = emd[hit][0]
            sd, sg = SIDO[code[:2]], sgg[code[:5]]
            a = abs(st)
            total += 1
            yms.add(ym)
            cell = (round(gx * GRID + GRID / 2, 3), round(gy * GRID + GRID / 2, 3))
            grid[(sd, *cell)] += 1
            grid_m[(ym, sd, *cell)] += 1
            hour[(ym, sd, int(r["TM"][8:10]))] += 1
            d = dist[(ym, sg)]
            d["n"] += 1
            d["lt10" if a < 10 else "b10_30" if a < 30 else "b30_50" if a < 50 else "ge50"] += 1
            d["pos"] += st > 0
            d["sum_ka"] += a
            dmax[(ym, sg)] = max(dmax[(ym, sg)], a)
            e = em[(ym, code)]
            e["n"] += 1
            e["hi"] += a >= 30
            e["ge50"] += a >= 50
            emax[(ym, code)] = max(emax[(ym, code)], a)
            c = cnt[code]
            c["n"] += 1
            c["hi"] += a >= 30
            c["ge50"] += a >= 50
            c["pos"] += st > 0
            mx[code] = max(mx[code], a)

    out = lambda name: open(os.path.join(OUT_DIR, name), "w", newline="", encoding="utf-8-sig")
    with out("grid_5km.csv") as f:
        w = csv.writer(f)
        w.writerow(["sido", "lon", "lat", "strikes"])
        for k, n in sorted(grid.items(), key=lambda kv: -kv[1]):
            w.writerow([*k, n])
    with out("grid_5km_monthly.csv") as f:
        w = csv.writer(f)
        w.writerow(["ym", "sido", "lon", "lat", "strikes"])
        for k, n in sorted(grid_m.items()):
            w.writerow([*k, n])
    with out("hourly_monthly.csv") as f:
        w = csv.writer(f)
        w.writerow(["ym", "sido", "hour", "strikes"])
        for k, n in sorted(hour.items()):
            w.writerow([*k, n])
    with out("district_monthly.csv") as f:
        w = csv.writer(f)
        w.writerow(["ym", "sido", "district", "strikes", "lt10", "b10_30", "b30_50", "ge50", "pos", "sum_ka", "max_ka"])
        for (ym, name), c in sorted(dist.items()):
            w.writerow([ym, name.split(" ")[0], name, c["n"], c["lt10"], c["b10_30"], c["b30_50"], c["ge50"], c["pos"],
                        round(c["sum_ka"], 1), round(dmax[(ym, name)], 1)])
    with out("emd_monthly.csv") as f:
        w = csv.writer(f)
        w.writerow(["ym", "code", "strikes", "hi", "ge50", "max_ka"])
        for (ym, code), c in sorted(em.items()):
            w.writerow([ym, code, c["n"], c["hi"], c["ge50"], round(emax[(ym, code)], 1)])
    years = span_years(yms)
    with out("emd_summary.csv") as f:
        w = csv.writer(f)
        w.writerow(["code", "sido", "sgg", "emd", "area_km2", "strikes", "hi", "ge50", "dens", "hi_dens", "hi_share", "pos_share", "max_ka"])
        for code, name, _, _, a in emd:
            c, n = cnt[code], cnt[code]["n"]
            w.writerow([code, SIDO[code[:2]], sgg[code[:5]], name, round(a, 2), n, c["hi"], c["ge50"],
                        round(n / years / a, 3), round(c["hi"] / years / a, 3),
                        round(100 * c["hi"] / n, 1) if n else 0, round(100 * c["pos"] / n, 1) if n else 0, round(mx[code], 1)])
    write_simple([(sgg[c], {"sido": sgg[c].split(" ")[0]}, polys) for c, _, polys, _, _ in sgg_raw],
                 os.path.join(OUT_DIR, "kr_boundary.json"))
    write_simple([(f"{sgg[c[:5]]} {n}", {"sido": SIDO[c[:2]]}, polys) for c, n, polys, _, _ in emd],
                 os.path.join(OUT_DIR, "kr_emd_boundary.json"))
    assert sum(grid_m.values()) == sum(hour.values()) == sum(c["n"] for c in em.values()) == total
    print("전국 낙뢰:", total, "경계 밖:", miss, "기간:", min(yms), "~", max(yms), "시군구 통계 행:", len(off))


if __name__ == "__main__":
    main()
