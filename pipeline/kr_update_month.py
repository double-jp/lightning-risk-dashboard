"""전국 월 단위 갱신(GitHub Actions에서 실행): 2022.01부터 지정한 달(기본: 지난달)까지 빠진 자료를 받아 analysis_kr/ 를 다시 만듦.

사용: python -X utf8 kr_update_month.py            # 지난달까지
      python -X utf8 kr_update_month.py 202701     # 특정 달까지
인증키: 환경변수 KMA_AUTH_KEY (낙뢰), SAFETYDATA_KEY (행안부 정전정보)
개별 관측은 로그에 ok로 남은 6시간 창을 건너뛰므로 처음엔 전체를, 다음부턴 새 달만 받음.
빠진 창이 남으면 분석하지 않고 실패로 끝냄(반쪽 자료로 대시보드를 바꾸지 않기 위함).
정전 단계는 실패해도 낙뢰 분석은 끝까지 감(마지막에 "정전 단계 실패"로 알림).
"""
import calendar
import csv
import os
import subprocess
import sys
from datetime import date, datetime, timedelta

PY = [sys.executable, "-X", "utf8"]
START = date(2022, 1, 1)


def run(*args):
    print(">", " ".join(args), flush=True)
    subprocess.run(PY + list(args), check=True)


def try_run(*args):
    try:
        run(*args)
        return True
    except subprocess.CalledProcessError as e:
        print("정전 단계 실패:", " ".join(args), e.returncode, flush=True)
        return False


def missing_windows(last):
    with open("kr_lightning_points_log.csv", encoding="utf-8-sig") as f:
        ok = {r["tm"] for r in csv.DictReader(f) if r["status"] == "ok"}
    t, end, miss = datetime(START.year, START.month, START.day), datetime(last.year, last.month, last.day) + timedelta(1), []
    while t < end:
        if t.strftime("%Y%m%d%H%M") not in ok:
            miss.append(t)
        t += timedelta(hours=6)
    return miss


def seed_gn_alerts():
    """경남 수기 정전 목록이 없으면(첫 실행) 저장소에 공개된 결과의 경남 행으로 되살림."""
    if os.path.exists("outage_alerts_gn.csv"):
        return
    seed = os.path.join(os.environ.get("GITHUB_WORKSPACE", ".."), "data", "outage_lightning.csv")
    with open(seed, encoding="utf-8-sig") as f:
        rows = [r for r in csv.DictReader(f) if r["sido"] == "경남"]
    assert rows, "경남 수기 정전 목록을 되살릴 행이 없음"
    with open("outage_alerts_gn.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["sent", "occurred", "sgg", "emd", "cause_text", "message"])
        for r in rows:
            w.writerow([r["occurred"], r["occurred"], r["sgg"].removeprefix("경남 "), r["emd"].replace(", ", ";"),
                        r["cause_text"], r["message"]])
    print("경남 수기 정전 목록 되살림", len(rows), flush=True)


def main():
    seed_gn_alerts()
    if len(sys.argv) > 1:
        ym = sys.argv[1]
    else:
        t = date.today()
        ym = f"{t.year - 1}12" if t.month == 1 else f"{t.year}{t.month - 1:02d}"
    y, m = int(ym[:4]), int(ym[4:])
    last = date(y, m, calendar.monthrange(y, m)[1])
    if last >= date.today():  # 진행 중인 달: 개별 관측·정전은 어제까지, 월 통계는 아직 없어 지난달까지
        last = date.today() - timedelta(1)
        oym = f"{y - 1}12" if m == 1 else f"{y}{m - 1:02d}"
    else:
        oym = ym
    for _ in range(3):  # 다음 회차는 실패한 6시간 창만 다시 받음
        run("lgt_points_download.py", "range", START.isoformat(), last.isoformat(), "--kr")
        miss = missing_windows(last)
        if not miss:
            break
    if miss:
        sys.exit(f"개별 관측 6시간 창 {len(miss)}개를 못 받음(첫 창 {miss[0]}). 다시 실행하면 이어 받음.")
    run("fetch_official.py", oym if os.path.exists("official_monthly_kr.csv") else "202201", oym, "--kr")
    run("kr_analyze.py")
    ok = all([try_run("fetch_alerts_kr.py", "202301", ym),  # 받은 달은 건너뜀
              try_run("-c", "import power_outages; power_outages.fetch()"),  # 행안부 정전정보 전체 → ioep_raw.csv
              try_run("kr_outages.py")])
    print("완료:", ym, "" if ok else "(정전 단계 실패 있음)")


if __name__ == "__main__":
    main()
