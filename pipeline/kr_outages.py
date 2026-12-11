"""전국 정전 기록과 전국 낙뢰 개별 관측 맞춰 보기.

입력: ioep_raw.csv (power_outages.py fetch, 행안부 정전정보 전체), boundary/geonames_KR.txt (우편번호 좌표),
      alerts_raw_kr.csv (fetch_alerts_kr.py, 재난문자 '정전' 전국), outage_alerts_gn.csv (경남은 사람이 고른 목록을 그대로 씀),
      kr_lightning_points.csv, kr_lightning_points_log.csv, boundary/sgg_2018.json, boundary/emd_2018.json
출력: analysis_kr/power_outages.csv, analysis_kr/outage_lightning.csv (경남판과 같은 열 + sido)
기준: 근접 동시 = 발생 3시간 전~1시간 후 10km, 시기 유사 = 전후 12시간 30km (outage_events.py와 같음)
사용: python -X utf8 kr_outages.py
"""
import csv
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from analyze_emd import EMD, SGG, load
from analyze_points import assign
from kr_analyze import OFF_SIDO, OUT_DIR, SIDO, sgg_label
from outage_events import AFTER, BEFORE, RADIUS_KM, WIDE, WIDE_KM, centroid, km, link_label
from power_outages import FMT, is_covered

POINTS, LOG = "kr_lightning_points.csv", "kr_lightning_points_log.csv"
# 실제로 난 정전을 알리는 문자만. 예정·대비·훈련 안내는 뺌
HAPPENED = re.compile(r"정전(이|되어|되었|발생|으로|중|복구|됨|된|사고|에 따른|에 따라|피해)|정전 (발생|복구|중)")
PLANNED = re.compile(r"예정|될 수 있|대비|훈련|계획|공사|점검|작업|예방|대피소")


def link(evs):
    """각 사건에 n(10km·3h전~1h후), hi, max, near, n2(30km·±12h)를 채움. 시각을 1시간 칸에 나눠 빠르게."""
    buckets = defaultdict(list)
    for e in evs:
        e.update(n=0, n2=0, hi=0, max=0.0, near=None)
        h0 = e["t"].replace(minute=0, second=0)
        for k in range(-13, 14):
            buckets[h0 + timedelta(hours=k)].append(e)
    with open(POINTS, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            t = datetime.strptime(r["TM"][:14], "%Y%m%d%H%M%S")
            es = buckets.get(t.replace(minute=0, second=0))
            if not es:
                continue
            lon, lat, a = float(r["LON"]), float(r["LAT"]), abs(float(r["ST_kA"]))
            for e in es:
                dt = t - e["t"]
                if abs(dt) > WIDE or all(abs(lat - y) > 0.3 for _, y in e["pts"]):
                    continue
                d = min(km(lon, lat, x, y) for x, y in e["pts"])
                e["n2"] += d <= WIDE_KM
                if -BEFORE <= dt <= AFTER and d <= RADIUS_KM:
                    e["n"] += 1
                    e["hi"] += a >= 30
                    e["max"] = max(e["max"], a)
                    e["near"] = d if e["near"] is None else min(e["near"], d)


SHIFTS = (-21, -14, -7, 7, 14, 21)  # 평상시 기대치: 같은 장소·같은 시각을 1~3주 앞뒤로 옮겨 본 날(계절은 유지)


def ghosts(evs, ok):
    """사건마다 날짜만 옮긴 가짜 사건(관측 구간 안인 것만)을 만들어 e["ghosts"]에 달고, link에 함께 넘길 목록을 돌려줌."""
    out = []
    for e in evs:
        e["ghosts"] = [{"t": e["t"] + timedelta(days=d), "pts": e["pts"]} for d in SHIFTS
                       if is_covered(e["t"] + timedelta(days=d) - WIDE, e["t"] + timedelta(days=d) + WIDE, ok)]
        out += e["ghosts"]
    return out


def base_rates(e):
    """옮겨 본 날 중 근접 동시(10km·3h전~1h후)·시기 유사 이상(30km·±12h)이 성립한 비율. 옮겨 본 날이 없으면 빈칸."""
    g = e["ghosts"]
    return (round(sum(x["n"] > 0 for x in g) / len(g), 3), round(sum(x["n2"] > 0 for x in g) / len(g), 3)) if g else ("", "")


def ioep(ok):
    zp = {}
    with open(os.path.join("boundary", "geonames_KR.txt"), encoding="utf-8") as f:
        for r in csv.reader(f, delimiter="\t"):
            sd = SIDO.get(r[6][:2]) or OFF_SIDO.get(r[3])  # 코드가 빈 행이 많아 시도 이름으로 보충
            if sd:
                zp[r[1]] = (sd, sd + " " + r[5], r[2], float(r[10]), float(r[9]))
    best = {}
    with open("ioep_raw.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            z, b = r["IOEP_RGN_ZIP"], r["IOEP_BGNG_DT"]
            if len(z) == 5 and b[:4] >= "2022" and ((b, z) not in best or r["CRT_DT"] > best[(b, z)]["CRT_DT"]):
                best[(b, z)] = r  # 같은 시작시각·우편번호의 갱신 기록은 마지막 것 하나로
    evs, miss = [], 0
    for r in sorted(best.values(), key=lambda r: r["IOEP_BGNG_DT"]):
        z = zp.get(r["IOEP_RGN_ZIP"])
        if not z:
            miss += 1
            continue
        t = datetime.strptime(r["IOEP_BGNG_DT"], FMT)
        end = datetime.strptime(r["IOEP_END_DT"], FMT) if r["IOEP_END_DT"] else None
        evs.append({"t": t, "zip": r["IOEP_RGN_ZIP"], "sido": z[0], "sgg": z[1], "emd": z[2], "pts": [(z[3], z[4])],
                    "hh": int(float(r["IOEP_LAK"] or 0)), "min": round((end - t).total_seconds() / 60) if end and end >= t else "",
                    "cov": is_covered(t - WIDE, t + WIDE, ok)})
    print(f"행안부 정전정보 2022~ {len(evs)}건 (우편번호 좌표 없음 {miss}건)")
    return evs


def alerts():
    sgg_raw = load(SGG, 5, "")
    label = {c: sgg_label(c, n) for c, n, *_ in sgg_raw}
    stems = defaultdict(set)  # 발송기관 이름 → 시군구 코드들
    for c, n, *_ in sgg_raw:
        stems[n].add(c)
        m = re.match(r"^(.+?시)(.+구)$", n)
        if m:
            stems[m[1]].add(c)
            stems[m[2]].add(c)
    full_sido = {v: k for k, v in SIDO.items()}
    for full, short in OFF_SIDO.items():
        stems[full] |= {c for c in label if c[:2] == full_sido[short]}
    emds = defaultdict(list)  # 시군구 코드 → [(읍면동, 중심)]
    for c, n, polys, *_ in load(EMD, 7, ""):
        emds[c[:5]].append((n, centroid(polys)))

    def place(cands, text):
        hit = [(c, n, p) for c in cands for n, p in emds[c] if len(n) >= 2 and n in text]
        if hit:
            if len({c[:2] for c, _, _ in hit}) > 1:
                return None
            return hit[0][0], [n for _, n, _ in hit], [p for _, _, p in hit]
        if len(cands) <= 5 and len({c[:2] for c in cands}) == 1:  # 시 전체: 소속 읍면동 중심들
            c = sorted(cands)[0]
            return c, [], [p for c2 in cands for _, p in emds[c2]]
        return None

    out, skip = [], Counter()
    with open("alerts_raw_kr.csv", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        text = r["text"]
        if not re.search(r"(?<!자)정전", text) or not HAPPENED.search(text) or PLANNED.search(text):
            skip["정전 발생 안내 아님"] += 1
            continue
        tag = re.findall(r"\[([^\]]+)\]", text)
        stem = re.sub(r"(청|본부|재난안전대책본부)$", "", tag[-1].strip()) if tag else ""
        cands = stems.get(stem) or stems.get(stem.replace(" ", "")) or set()
        if not cands or any(c[:2] == "38" for c in cands):  # 경남은 사람이 고른 목록을 씀
            skip["발송기관 없음" if not cands else "경남(수기 목록 사용)"] += 1
            continue
        pl = place(cands, text)
        if not pl:
            skip["위치 모호"] += 1
            continue
        sent = datetime.strptime(r["sent"], "%Y/%m/%d %H:%M:%S")
        hm = re.search(r"(\d{1,2})[:시]\s?(\d{2})", text)
        t = sent
        if hm and int(hm[1]) < 24 and int(hm[2]) < 60:
            t2 = sent.replace(hour=int(hm[1]), minute=int(hm[2]), second=0)
            t = t2 if t2 <= sent else sent
        out.append({"t": t, "sido": SIDO[pl[0][:2]], "sgg": label[pl[0]], "emd": ", ".join(dict.fromkeys(pl[1])),
                    "pts": pl[2], "cause": "", "message": text})
    with open("outage_alerts_gn.csv", encoding="utf-8-sig") as f:
        gn = list(csv.DictReader(f))
    gcent = {(label[c], n): p for c in emds if c[:2] == "38" for n, p in emds[c]}
    for e in gn:
        sg = "경남 " + e["sgg"]
        names = [n for n in e["emd"].split(";") if n]
        pts = [gcent[(sg, n)] for n in names] or [p for (s, _), p in gcent.items() if s.startswith(sg)]
        out.append({"t": datetime.strptime(e["occurred"], "%Y-%m-%d %H:%M"), "sido": "경남", "sgg": sg,
                    "emd": ", ".join(names), "pts": pts, "cause": e["cause_text"], "message": e["message"]})
    seen, evs = set(), []
    for e in sorted(out, key=lambda e: e["t"]):  # 같은 날 같은 곳 발생·복구 문자는 첫 것 하나로
        k = (e["sgg"], e["emd"], e["t"].date())
        if k not in seen:
            seen.add(k)
            evs.append(e)
    print(f"재난문자 정전 {len(rows)}건 → 사건 {len(evs)}건 (경남 수기 {len(gn)}건 포함), 제외:", dict(skip))
    return evs


def main():
    assert HAPPENED.search("월영동 일부 지역이 정전되어 복구 중") and PLANNED.search("정전 예정 안내")
    with open(LOG, encoding="utf-8-sig") as f:
        ok = {r["tm"] for r in csv.DictReader(f) if r["status"] == "ok"}
    io, al = ioep(ok), alerts()
    link(io + al + ghosts(io + al, ok))
    # 지도 표시용: 사건 위치(여러 곳이면 첫 곳)와 그 점이 든 2018 읍면동(대시보드 읍면동 등급 키와 같은 '시군구 읍면동')
    sgl = {c: sgg_label(c, n) for c, n, *_ in load(SGG, 5, "")}
    emd_idx = [(sgl[c[:5]] + " " + n, polys, bb) for c, n, polys, bb, _ in load(EMD, 7, "")]
    for e in io + al:
        e["lon"], e["lat"] = e["pts"][0]
        e["emd_key"] = assign(e["lon"], e["lat"], emd_idx) or ""
    assert assign(126.98, 37.57, emd_idx).startswith("서울 ")
    with open(os.path.join(OUT_DIR, "power_outages.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["start", "zip", "sido", "sgg", "emd", "households", "minutes", "lightning_observed",
                    "strikes_10km", "hi_10km", "max_ka", "nearest_km", "strikes_30km_12h", "linkage", "lon", "lat", "emd_key",
                    "base_near", "base_wide"])
        for e in io:
            w.writerow([e["t"].strftime("%Y-%m-%d %H:%M"), e["zip"], e["sido"], e["sgg"], e["emd"], e["hh"], e["min"],
                        "예" if e["cov"] else "아니오", e["n"], e["hi"], round(e["max"], 1),
                        "" if e["near"] is None else round(e["near"], 1), e["n2"], link_label(e["n"], e["n2"], e["cov"]),
                        round(e["lon"], 4), round(e["lat"], 4), e["emd_key"], *base_rates(e)])
    with open(os.path.join(OUT_DIR, "outage_lightning.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["occurred", "sido", "sgg", "emd", "cause_text", "strikes_10km", "hi_10km", "max_ka", "nearest_km",
                    "strikes_30km_12h", "linkage", "message", "lon", "lat", "emd_key", "base_near", "base_wide"])
        for e in al:
            w.writerow([e["t"].strftime("%Y-%m-%d %H:%M"), e["sido"], e["sgg"], e["emd"], e["cause"], e["n"], e["hi"],
                        round(e["max"], 1), "" if e["near"] is None else round(e["near"], 1), e["n2"],
                        link_label(e["n"], e["n2"]), e["message"], round(e["lon"], 4), round(e["lat"], 4), e["emd_key"], *base_rates(e)])
    for name, evs in (("행안부", io), ("재난문자", al)):
        b = [base_rates(e)[0] for e in evs if e["ghosts"]]
        print(f"{name} 근접 동시 {sum(e['n'] > 0 for e in evs)}/{len(evs)}, 평상시 기대 {sum(b) / max(len(b), 1):.3f}")
    for name, evs, cov in (("행안부", io, True), ("재난문자", al, False)):
        c = Counter(link_label(e["n"], e["n2"], e["cov"] if cov else True) for e in evs)
        print(name, dict(c), "경남:", dict(Counter(link_label(e["n"], e["n2"]) for e in evs if e["sido"] == "경남")))


if __name__ == "__main__":
    main()
