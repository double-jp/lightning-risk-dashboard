"""행정안전부 정전정보(safetydata.go.kr DSSP-IF-10905)의 경남 정전과 낙뢰 개별 관측을 맞춰 봄.

키: 환경변수 SAFETYDATA_KEY (파일에 쓰지 않음)
입력: API(전체, 약 1만 건) → ioep_raw.csv 캐시, boundary/geonames_KR.txt(우편번호→좌표, GeoNames CC-BY 4.0),
      gn_lightning_points.csv, gn_lightning_points_log.csv
출력: analysis/power_outages.csv  - 정전 건마다 시작 3시간 전~1시간 후, 우편번호 중심 10km 안 낙뢰
      analysis/power_outage_days.csv - 4~9월 날짜별 경남 낙뢰 수와 정전 건수(낙뢰일/비낙뢰일 비교용)
사용: python power_outages.py          (캐시 사용)
      python power_outages.py fetch    (API에서 다시 받음)
"""
import csv
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from lgt_points_download import auth_key
from outage_events import AFTER, BEFORE, RADIUS_KM, WIDE, WIDE_KM, km, link_label

URL = "https://www.safetydata.go.kr/V2/api/DSSP-IF-10905"
RAW = "ioep_raw.csv"
FMT = "%Y/%m/%d %H:%M:%S"


def fetch():
    key = auth_key("SAFETYDATA_KEY")
    rows, page = [], 1
    while True:
        q = urllib.parse.urlencode({"serviceKey": key, "returnType": "json", "pageNo": page, "numOfRows": 1000})
        for i in range(6):  # 해외(GitHub Actions)에선 연결이 자주 끊겨 넉넉히 다시 시도
            try:
                d = json.loads(urllib.request.urlopen(f"{URL}?{q}", timeout=60).read())
                break
            except OSError as e:
                if i == 5:
                    raise SystemExit(f"행안부 정전정보를 받지 못함: {type(e).__name__}")  # 오류 문구엔 키가 든 주소가 있을 수 있음
                time.sleep(10 * (i + 1))
        if d["header"]["resultCode"] != "00":
            raise SystemExit(f"API 오류: {d['header']}")
        body = d["body"] or []
        rows += body
        if len(body) < 1000:
            break
        page += 1
    assert len(rows) == d["totalCount"], (len(rows), d["totalCount"])
    with open(RAW, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print("받음", len(rows))


def zips():
    out = {}
    with open(os.path.join("boundary", "geonames_KR.txt"), encoding="utf-8") as f:
        for r in csv.reader(f, delimiter="\t"):
            out[r[1]] = (r[5], r[2], float(r[10]), float(r[9]))  # 시군구, 읍면동, lon, lat
    return out


def events():
    """경남(우편번호 50~53xxx), 2022년 이후. 같은 시작시각·우편번호의 갱신 기록은 마지막 것 하나로."""
    best = {}
    with open(RAW, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            z, b = r["IOEP_RGN_ZIP"], r["IOEP_BGNG_DT"]
            if len(z) != 5 or z[:2] not in ("50", "51", "52", "53") or b[:4] < "2022":
                continue
            k = (b, z)
            if k not in best or r["CRT_DT"] > best[k]["CRT_DT"]:
                best[k] = r
    return sorted(best.values(), key=lambda r: r["IOEP_BGNG_DT"])


def covered_windows():
    with open("gn_lightning_points_log.csv", encoding="utf-8-sig") as f:
        return {r["tm"] for r in csv.DictReader(f) if r["status"] == "ok"}


def win(t):
    return t.replace(hour=t.hour // 6 * 6, minute=0, second=0, microsecond=0)


def is_covered(a, b, ok):
    t = win(a)
    while t <= b:
        if t.strftime("%Y%m%d%H%M") not in ok:
            return False
        t += timedelta(hours=6)
    return True


def main():
    assert win(datetime(2024, 8, 5, 13, 7)) == datetime(2024, 8, 5, 12)
    if sys.argv[1:] == ["fetch"] or not os.path.exists(RAW):
        fetch()
    zp, ok = zips(), covered_windows()
    evs = []
    for r in events():
        z = zp.get(r["IOEP_RGN_ZIP"])
        if not z:
            print("우편번호 좌표 없음:", r["IOEP_RGN_ZIP"])
            continue
        t = datetime.strptime(r["IOEP_BGNG_DT"], FMT)
        end = datetime.strptime(r["IOEP_END_DT"], FMT) if r["IOEP_END_DT"] else None
        evs.append({"t": t, "zip": r["IOEP_RGN_ZIP"], "sgg": z[0], "emd": z[1], "lon": z[2], "lat": z[3],
                    "hh": int(float(r["IOEP_LAK"] or 0)),
                    "min": round((end - t).total_seconds() / 60) if end and end >= t else "",
                    "cov": is_covered(t - WIDE, t + WIDE, ok), "n": 0, "n2": 0, "hi": 0, "max": 0.0, "near": None})

    daily = Counter()
    with open("gn_lightning_points.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            t = datetime.strptime(r["TM"][:14], "%Y%m%d%H%M%S")
            daily[t.date()] += 1
            lon, lat, a = float(r["LON"]), float(r["LAT"]), abs(float(r["ST_kA"]))
            for e in evs:
                if abs(t - e["t"]) > WIDE:
                    continue
                d = km(lon, lat, e["lon"], e["lat"])
                e["n2"] += d <= WIDE_KM
                if e["t"] - BEFORE <= t <= e["t"] + AFTER:
                    if d <= RADIUS_KM:
                        e["n"] += 1
                        e["hi"] += a >= 30
                        e["max"] = max(e["max"], a)
                        e["near"] = d if e["near"] is None else min(e["near"], d)

    os.makedirs("analysis", exist_ok=True)
    with open(os.path.join("analysis", "power_outages.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["start", "zip", "sgg", "emd", "households", "minutes", "lightning_observed",
                    "strikes_10km", "hi_10km", "max_ka", "nearest_km", "strikes_30km_12h", "linkage"])
        for e in evs:
            linked = link_label(e["n"], e["n2"], e["cov"])
            w.writerow([e["t"].strftime("%Y-%m-%d %H:%M"), e["zip"], e["sgg"], e["emd"], e["hh"], e["min"],
                        "예" if e["cov"] else "아니오", e["n"], e["hi"], round(e["max"], 1),
                        "" if e["near"] is None else round(e["near"], 1), e["n2"], linked])

    # 날짜 단위: 하루 4구간이 모두 수집된 4~9월 날짜만 (정전 자료가 4~9월에만 있음)
    days = defaultdict(lambda: [0, 0])
    for w_ in ok:
        d = datetime.strptime(w_, "%Y%m%d%H%M").date()
        if 4 <= d.month <= 9 and d.year >= 2022 and all(
                (d.strftime("%Y%m%d") + h) in ok for h in ("0000", "0600", "1200", "1800")):
            days[d][0] = daily[d]
    for e in evs:
        if e["t"].date() in days:
            days[e["t"].date()][1] += 1
    with open(os.path.join("analysis", "power_outage_days.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["date", "gn_strikes", "outages"])
        for d in sorted(days):
            w.writerow([d, *days[d]])

    cov = [e for e in evs if e["cov"]]
    c = Counter(link_label(e["n"], e["n2"]) for e in cov)
    print(f"경남 정전 {len(evs)}건, 낙뢰 관측 기간 내 {len(cov)}건:", dict(c))
    for lo, name in ((1, "낙뢰일(1회+)"), (100, "낙뢰 100회+ 날")):
        a = [v for v in days.values() if v[0] >= lo]
        b = [v for v in days.values() if v[0] == 0]
        ra, rb = sum(x[1] for x in a) / max(len(a), 1), sum(x[1] for x in b) / max(len(b), 1)
        print(f"{name}: {len(a)}일 하루 정전 {ra:.3f}건 / 비낙뢰일 {len(b)}일 {rb:.3f}건 → {ra / rb if rb else float('nan'):.1f}배")


if __name__ == "__main__":
    main()
