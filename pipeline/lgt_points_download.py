"""경남 낙뢰 개별 관측자료 수집 (기상청 API허브 lgt_pnt.php).

사용:
  python lgt_points_download.py probe 202408051200 60   # 원응답 앞부분 확인
  python lgt_points_download.py test 2024-08-05          # 하루치 수집
  python lgt_points_download.py all                      # 2024-01-01 ~ 2026-11-30 전체
  python lgt_points_download.py range 2022-01-01 2023-12-31  # 지정 기간(어제까지)
  ... --kr                                                   # 전국(kr_lightning_points.csv)

인증키: 환경변수 KMA_AUTH_KEY (없으면 Windows 사용자 환경변수에서 읽음).
"""
import csv
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

import requests

URL = "https://apihub.kma.go.kr/api/typ01/url/lgt_pnt.php"
# 경남 중심과 반경: 경계 모서리까지 약 117km. 범위 밖은 BBOX로 걸러냄
CENTER_LON, CENTER_LAT, RANGE_KM = 128.25, 35.25, 130
BBOX = (127.55, 129.30, 34.40, 35.95)  # lon_min, lon_max, lat_min, lat_max
START, END = date(2024, 1, 1), date(2026, 11, 30)
OUT = "gn_lightning_points.csv"
LOG = "gn_lightning_points_log.csv"
WORKERS = 8
if "--kr" in sys.argv:  # 전국: 중부 중심 360km 한 번 조회로 제주·울릉·백령까지 덮임(2024.8.5 확인)
    sys.argv.remove("--kr")
    CENTER_LON, CENTER_LAT, RANGE_KM = 127.8, 36.0, 360
    BBOX = (124.5, 131.0, 33.0, 38.7)
    OUT, LOG = "kr_lightning_points.csv", "kr_lightning_points_log.csv"


def auth_key(name="KMA_AUTH_KEY"):
    # 앱이 켜진 뒤 저장한 사용자 환경변수는 자식 프로세스에 안 보이므로 레지스트리에서도 읽음
    key = os.environ.get(name)
    if not key and os.name == "nt":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
                key = winreg.QueryValueEx(k, name)[0]
        except OSError:
            pass
    if not key:
        sys.exit(f"{name} 가 설정되지 않았습니다.")
    return key.strip()


def fetch(tm, itv, key):
    params = {"tm": tm, "itv": itv, "lon": CENTER_LON, "lat": CENTER_LAT,
              "range": RANGE_KM, "help": 0, "authKey": key}
    for attempt in range(4):
        try:
            r = requests.get(URL, params=params, timeout=60)
            r.raise_for_status()
            return r.content.decode("euc-kr", errors="replace")
        except requests.RequestException as e:
            if attempt == 3:
                raise
            time.sleep(3 * (attempt + 1))


def parse(text):
    """'#' 주석 제외, 공백/쉼표 구분 행 → (TM, LON, LAT, ST). 형식이 다르면 probe로 확인 후 수정."""
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.replace(",", " ").split()
        if len(parts) < 4:
            continue
        try:
            rows.append((parts[0], float(parts[1]), float(parts[2]), float(parts[3])))
        except ValueError:
            continue
    return rows


def in_bbox(lon, lat):
    return BBOX[0] <= lon <= BBOX[1] and BBOX[2] <= lat <= BBOX[3]


def collect(days, key):
    # 하루를 4개 6시간 구간으로 나눠 호출: itv 상한/응답 크기 제한을 피하기 위함
    seen = set()
    new_file = not os.path.exists(OUT)
    done = set()  # 이어받기: 로그에 ok로 남은 구간은 건너뜀
    if os.path.exists(LOG):
        with open(LOG, encoding="utf-8-sig") as f:
            done = {r["tm"] for r in csv.DictReader(f) if r["status"] == "ok"}
    with open(OUT, "a", newline="", encoding="utf-8-sig") as fo, \
         open(LOG, "a", newline="", encoding="utf-8-sig") as fl:
        w, wl = csv.writer(fo), csv.writer(fl)
        if new_file:
            w.writerow(["TM", "LON", "LAT", "ST_kA"])
            wl.writerow(["tm", "itv", "raw_rows", "in_gn", "status"])  # 전국 모드에선 in_gn = 범위 안 건수
        starts = [datetime(d.year, d.month, d.day) + timedelta(hours=h)
                  for d in days for h in (0, 6, 12, 18)]
        starts = [s for s in starts if s.strftime("%Y%m%d%H%M") not in done]

        def job(start):
            try:
                # 구간은 [tm-itv, tm+itv) 이지만 tm=00:00 이면 전날 18~24시만 옴 → 중심 시각으로 조회
                return start, parse(fetch((start + timedelta(hours=3)).strftime("%Y%m%d%H%M"), 180, key)), "ok"
            except Exception as e:  # 메시지엔 인증키 URL이 들어 있어 기록하지 않음
                return start, [], f"error: {type(e).__name__}"

        # 서버 응답이 호출마다 6~40초로 들쭉날쭉해 동시 호출로 처리 (쓰기는 메인 스레드에서만)
        with ThreadPoolExecutor(WORKERS) as ex:
            for i, (start, rows, status) in enumerate(ex.map(job, starts), 1):
                # 앞뒤 시간 자료가 섞여 올 수 있어 TM으로 [start, start+6h) 만 남김
                lo = start.strftime("%Y%m%d%H%M%S")
                hi = (start + timedelta(hours=6)).strftime("%Y%m%d%H%M%S")
                kept = 0
                for row in rows:
                    if not (lo <= row[0] < hi) or row in seen or not in_bbox(row[1], row[2]):
                        continue
                    seen.add(row)
                    w.writerow(row)
                    kept += 1
                wl.writerow([start.strftime("%Y%m%d%H%M"), 180, len(rows), kept, status])
                fo.flush(); fl.flush()
                if start.hour == 18:
                    print(start.date(), "done", f"{i}/{len(starts)}", flush=True)


if __name__ == "__main__":
    key = auth_key()
    mode = sys.argv[1] if len(sys.argv) > 1 else "test"
    if mode == "probe":
        text = fetch(sys.argv[2], sys.argv[3], key)
        lines = text.splitlines()
        print(f"[{len(lines)} lines]")
        print("\n".join(lines[:25]))
        print("...")
        print("\n".join(lines[-5:]))
    elif mode == "test":
        d = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else date(2024, 8, 5)
        collect([d], key)
    elif mode == "all":
        n = (END - START).days + 1
        collect([START + timedelta(i) for i in range(n)], key)
    elif mode == "range":  # range 2022-01-01 2023-12-31 (오늘 이후 날짜는 덜 쌓인 채 ok로 남으므로 받지 않음)
        a, b = date.fromisoformat(sys.argv[2]), min(date.fromisoformat(sys.argv[3]), date.today() - timedelta(1))
        collect([a + timedelta(i) for i in range((b - a).days + 1)], key)
