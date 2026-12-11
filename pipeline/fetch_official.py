"""기상청 행정구역별 낙뢰 월 통계(lgt_admndst_cnt) 경남 22개 시군구 수집.

사용: python fetch_official.py 202201 202312   # 시작~끝 월(그 달들 행을 받아 덮어씀)
      python fetch_official.py 202201 202611 --kr   # 전국 원자료 → official_monthly_kr.csv
출력: official_monthly_gn.csv (원자료 누적), analysis/gn_lightning_monthly.csv (대시보드용)
인증키: 환경변수 KMA_AUTH_KEY
"""
import csv
import os
import sys
import time

import requests

KR = "--kr" in sys.argv  # 전국: 원자료만 official_monthly_kr.csv 로(코드·이름 정리는 kr_analyze.py). lgt_points_download가 --kr을 지우므로 import 전에 읽음
from lgt_points_download import auth_key  # noqa: E402

URL = "https://apihub.kma.go.kr/api/typ01/url/lgt_admndst_cnt.php"
RAW = "official_monthly_gn.csv"
DASH = os.path.join("analysis", "gn_lightning_monthly.csv")
if KR:
    if "--kr" in sys.argv:
        sys.argv.remove("--kr")
    RAW = "official_monthly_kr.csv"


def months(a, b):
    y, m = int(a[:4]), int(a[4:])
    while f"{y}{m:02d}" <= b:
        yield f"{y}{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def fetch_month(ym, key):
    for attempt in range(5):
        try:
            r = requests.get(URL, params={"unit": "mm", "tm": ym + "010000", "interval": 1, "help": 0, "authKey": key},
                             timeout=300)
            r.raise_for_status()
            rows = []
            for line in r.content.decode("euc-kr", errors="replace").splitlines():
                p = line.split()
                if line.startswith("#") or len(p) < 4 or not (KR or p[-2].startswith("48")):
                    continue
                rows.append([ym, " ".join(p[1:-2]), p[-2], int(p[-1])])  # 이름에 공백이 있어 끝 두 칸이 코드·건수
            if (len(rows) < 220) if KR else (len(rows) != 22):
                raise ValueError(f"{ym}: {len(rows)}행")
            return rows
        except (requests.RequestException, ValueError) as e:  # 메시지에 인증키 URL이 들어 있어 이름만 출력
            print(ym, "retry", type(e).__name__, flush=True)
            time.sleep(10 * (attempt + 1))
    raise SystemExit(f"{ym} 실패")


def main():
    a, b = sys.argv[1], sys.argv[2]
    key = auth_key()
    old = []
    if os.path.exists(RAW):
        with open(RAW, encoding="utf-8-sig") as f:
            old = [r for r in csv.reader(f)][1:]
    want = set(months(a, b))
    rows = [r for r in old if r[0] not in want]
    for ym in sorted(want):
        rows += fetch_month(ym, key)
        print(ym, "ok", flush=True)
    # API가 2022~23년분은 "경상남도 " 접두어를 붙여 줌: 이름을 하나로 맞춘다(전국은 시도 이름이 필요해 그대로)
    if not KR:
        rows = [[r[0], r[1].removeprefix("경상남도 "), *r[2:]] for r in rows]
    rows.sort(key=lambda r: (r[0], r[2]))
    with open(RAW, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["YYYYMM", "시군구", "ADMDST_CD", "건수"])
        w.writerows(rows)
    if KR:
        print("rows", len(rows), "months", len({r[0] for r in rows}))
        return
    os.makedirs("analysis", exist_ok=True)
    with open(DASH, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["ym", "year", "month", "cd", "name", "strikes"])
        for ym, name, cd, n in rows:
            w.writerow([ym, ym[:4], int(ym[4:]), cd, name, n])
    print("rows", len(rows), "months", len({r[0] for r in rows}))


if __name__ == "__main__":
    assert list(months("202211", "202302")) == ["202211", "202212", "202301", "202302"]
    main()
