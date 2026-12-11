"""지금 상황(now.json): 시도별 기상청 초단기예보(앞으로 6시간), 최근 1·3시간 낙뢰 관측 건수와 위치(pts).

사용: python -X utf8 fetch_now.py <출력 경로>      (GitHub Actions "지금 상황 갱신"이 매시간 실행)
인증키: 환경변수 KMA_AUTH_KEY. 시도 대표 지점은 도청·시청 소재지의 기상청 격자(nx, ny).
"""
import json
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

from analyze_points import in_polys
import lgt_points_download as L
from lgt_points_download import auth_key, fetch, parse

L.CENTER_LON, L.CENTER_LAT, L.RANGE_KM = 127.8, 36.0, 360  # 전국(lgt_points_download --kr 과 같음)

KST = timezone(timedelta(hours=9))
FCST = "https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getUltraSrtFcst"
GRID = {"서울": (60, 127), "부산": (98, 76), "대구": (89, 90), "인천": (55, 124), "광주": (58, 74), "대전": (67, 100),
        "울산": (102, 84), "세종": (66, 103), "경기": (60, 121), "강원": (73, 134), "충북": (69, 106), "충남": (55, 106),
        "전북": (63, 89), "전남": (51, 67), "경북": (91, 106), "경남": (90, 77), "제주": (52, 38)}
SKY = {"1": "맑음", "3": "구름많음", "4": "흐림"}
PTY = {"1": "비", "2": "비/눈", "3": "눈", "5": "빗방울", "6": "빗방울눈날림", "7": "눈날림"}


def rain_mm(v):
    if v in ("강수없음", "0", ""):
        return 0.0
    if "미만" in v:
        return 0.5
    return float(v.replace("mm", "").split("~")[0].strip() or 0)


def forecast(nx, ny, base, key):
    q = {"pageNo": 1, "numOfRows": 1000, "dataType": "JSON", "base_date": base[:8], "base_time": base[8:],
         "nx": nx, "ny": ny, "authKey": key}
    for attempt in range(3):
        try:
            d = requests.get(FCST, params=q, timeout=30).json()
            if d["response"]["header"]["resultCode"] != "00":
                raise ValueError(d["response"]["header"]["resultMsg"])
            return d["response"]["body"]["items"]["item"]
        except Exception as e:  # 메시지엔 인증키 URL이 들어 있을 수 있어 종류만 남김
            err = type(e).__name__
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"초단기예보 실패 {nx},{ny}: {err}")


def summarize(items):
    by = {}
    for i in items:
        by.setdefault(i["category"], []).append((i["fcstDate"] + i["fcstTime"], i["fcstValue"]))
    for v in by.values():
        v.sort()
    first = lambda c: by.get(c, [("", "")])[0][1]
    ptys = [PTY[v] for _, v in by.get("PTY", []) if v in PTY]
    return {"temp": float(first("T1H") or 0), "sky": SKY.get(first("SKY"), ""), "pty": max(set(ptys), key=ptys.count) if ptys else "",
            "rain_mm": round(sum(rain_mm(v) for _, v in by.get("RN1", [])), 1),
            "wind_max": max((float(v) for _, v in by.get("WSD", [])), default=0.0),
            "lgt_hours": [t[8:10] + "시" for t, v in by.get("LGT", []) if v not in ("0", "")]}


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else "now.json"
    key = auth_key()
    now = datetime.now(KST)
    base = (now - timedelta(minutes=45)).strftime("%Y%m%d%H30")  # 매시 30분 발표, 45분쯤부터 받을 수 있음
    sido = {s: summarize(forecast(nx, ny, base, key)) for s, (nx, ny) in GRID.items()}

    # 최근 3시간 낙뢰: 조회는 [tm-itv, tm+itv) 이므로 중심 시각 = 지금-90분
    pts = parse(fetch((now - timedelta(minutes=90)).strftime("%Y%m%d%H%M"), 90, key))
    with open("../data/kr_boundary.json", encoding="utf-8") as f:
        feats = json.load(f)["features"]
    shapes = [(ft["properties"]["sido"], ft["geometry"]) for ft in feats]
    cut1 = (now - timedelta(hours=1)).strftime("%Y%m%d%H%M%S")
    lo = (now - timedelta(hours=3)).strftime("%Y%m%d%H%M%S")
    for s in sido.values():
        s["lgt_1h"] = s["lgt_3h"] = 0
    marks = []  # 지도용 [경도, 위도, kA, 몇 분 전]
    for tm, lon, lat, ka in pts:
        if tm < lo:
            continue
        x, y = float(lon), float(lat)
        if 124.5 <= x <= 131 and 33 <= y <= 38.7:
            age = (now.replace(tzinfo=None) - datetime.strptime(tm[:12], "%Y%m%d%H%M")).total_seconds() // 60
            marks.append([round(x, 3), round(y, 3), round(float(ka), 1), int(age)])
        for name, g in shapes:
            polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            if in_polys(x, y, polys):
                sido[name]["lgt_3h"] += 1
                sido[name]["lgt_1h"] += tm >= cut1
                break
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"at": now.strftime("%Y-%m-%d %H:%M"), "base": f"{base[:8]} {base[8:]}", "sido": sido, "pts": marks[-5000:]}, f, ensure_ascii=False)  # 여름 폭주 대비 최근 5,000개
    print("지금 상황", now.strftime("%H:%M"), "낙뢰 3시간", sum(s["lgt_3h"] for s in sido.values()))


if __name__ == "__main__":
    assert rain_mm("강수없음") == 0 and rain_mm("1.0mm") == 1.0 and rain_mm("1mm 미만") == 0.5 and rain_mm("30.0~50.0mm") == 30.0
    main()
