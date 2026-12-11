"""재난문자(행정안전부, safetydata.go.kr 공개 목록)에 나온 경남 정전과 낙뢰 개별 관측을 맞춰 봄.

입력: outage_alerts_gn.csv (재난문자에서 고른 정전 사건, 사람이 정리), gn_lightning_points.csv, boundary/emd_2018.json
출력: analysis/outage_lightning.csv  - 사건마다 발생 전 3시간~후 1시간, 영향 읍면동 중심 10km 안 낙뢰 수
"""
import csv
import math
import os
from datetime import datetime, timedelta

from analyze_emd import EMD, SGG, load

RADIUS_KM = 10
BEFORE, AFTER = timedelta(hours=3), timedelta(hours=1)
# 원인이 확인되지 않아도 시기상 낙뢰와 겹쳤다고 볼 수 있는 넓은 기준
WIDE_KM, WIDE = 30, timedelta(hours=12)


def link_label(n_near, n_wide, observed=True):
    if not observed:
        return "관측 없음"
    return "근접 동시" if n_near else ("시기 유사" if n_wide else "없음")


def km(lon1, lat1, lon2, lat2):
    p = math.pi / 180
    a = math.sin((lat2 - lat1) * p / 2) ** 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lon2 - lon1) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(a))


def centroid(polys):
    ring = max((poly[0] for poly in polys), key=len)
    return sum(x for x, _ in ring) / len(ring), sum(y for _, y in ring) / len(ring)


def main():
    assert abs(km(128, 35, 128, 35.1) - 11.12) < 0.05
    sgg = {c: (n.replace("창원시", "창원시 ") if n != "창원시" else n) for c, n, *_ in load(SGG, 5)}
    cents = {}
    for code, name, polys, _, _ in load(EMD, 7):
        cents[(sgg[code[:5]], name)] = centroid(polys)
    sgg_cent = {}
    for (s, _), c in cents.items():
        sgg_cent.setdefault(s, []).append(c)

    with open("outage_alerts_gn.csv", encoding="utf-8-sig") as f:
        events = list(csv.DictReader(f))
    for e in events:
        e["t"] = datetime.strptime(e["occurred"], "%Y-%m-%d %H:%M")
        names = [n for n in e["emd"].split(";") if n]
        pts = [cents[(e["sgg"], n)] for n in names if (e["sgg"], n) in cents]
        if len(pts) != len(names):
            missing = [n for n in names if (e["sgg"], n) not in cents]
            raise SystemExit(f"읍면동 이름 확인 필요: {e['sgg']} {missing}")
        e["pts"] = pts or sgg_cent[e["sgg"]]  # 읍면동이 없으면 시군구 전체 중심들
        e["n"] = e["hi"] = 0
        e["max"] = 0.0
        e["near"] = None
        e["n2"] = 0

    lo = min(e["t"] for e in events) - WIDE
    hi = max(e["t"] for e in events) + WIDE
    with open("gn_lightning_points.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            t = datetime.strptime(r["TM"][:14], "%Y%m%d%H%M%S")
            if not (lo <= t <= hi):
                continue
            lon, lat, a = float(r["LON"]), float(r["LAT"]), abs(float(r["ST_kA"]))
            for e in events:
                if abs(t - e["t"]) <= WIDE:
                    d = min(km(lon, lat, x, y) for x, y in e["pts"])
                    e["n2"] += d <= WIDE_KM
                if e["t"] - BEFORE <= t <= e["t"] + AFTER:
                    d = min(km(lon, lat, x, y) for x, y in e["pts"])
                    if d <= RADIUS_KM:
                        e["n"] += 1
                        e["hi"] += a >= 30
                        e["max"] = max(e["max"], a)
                        e["near"] = d if e["near"] is None else min(e["near"], d)

    os.makedirs("analysis", exist_ok=True)
    with open(os.path.join("analysis", "outage_lightning.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["occurred", "sgg", "emd", "cause_text", "strikes_10km", "hi_10km", "max_ka", "nearest_km", "strikes_30km_12h", "linkage", "message"])
        for e in events:
            linked = link_label(e["n"], e["n2"])
            w.writerow([e["occurred"], e["sgg"], e["emd"].replace(";", ", "), e["cause_text"], e["n"], e["hi"],
                        round(e["max"], 1), "" if e["near"] is None else round(e["near"], 1), e["n2"], linked, e["message"]])
            print(e["occurred"], e["sgg"], e["emd"], e["n"], e["hi"], linked)


if __name__ == "__main__":
    main()
