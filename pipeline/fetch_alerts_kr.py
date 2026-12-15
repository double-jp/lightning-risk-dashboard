"""재난문자 공개 목록에서 '정전' 문자를 월별로 전부(전국) 받아 alerts_raw_kr.csv [sn, sent, text]로 저장.

사용: python -X utf8 fetch_alerts_kr.py 202301 202611   (받은 달은 alerts_months_kr.txt 에 남겨 건너뜀)
"""
import csv
import sys

from fetch_alerts import page, parse
import calendar
from datetime import date


DONE = "alerts_months_kr.txt"  # 다 받은 달: 다음 실행에서 건너뜀(중간에 끊겨도 이어 받기)


def save(out):
    with open("alerts_raw_kr.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["sn", "sent", "text"])
        w.writerows(sorted(out.values(), key=lambda r: r[1]))


def main():
    a, b = sys.argv[1], sys.argv[2]
    y, m, out, done = int(a[:4]), int(a[4:]), {}, set()
    try:
        with open("alerts_raw_kr.csv", encoding="utf-8-sig") as f:
            out = {r[0]: tuple(r) for r in list(csv.reader(f))[1:]}
        with open(DONE, encoding="utf-8") as f:
            done = set(f.read().split())
    except FileNotFoundError:
        pass
    while f"{y}{m:02d}" <= b:
        ym = f"{y}{m:02d}"
        if ym not in done:
            d0, d1 = f"{y}-{m:02d}-01", f"{y}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"
            n = 1
            while True:
                got = parse(page(d0, d1, n))
                out.update({sn: (sn, d, t) for sn, t, d in got})
                if len(got) < 10 or n > 300:
                    break
                n += 1
            save(out)
            if d1 < date.today().isoformat():  # 진행 중인 달은 다음 실행에서 다시 받음
                done.add(ym)
            with open(DONE, "w", encoding="utf-8") as f:
                f.write(" ".join(sorted(done)))
            print(f"{ym} 누적 {len(out)}", flush=True)
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    save(out)


if __name__ == "__main__":
    main()
