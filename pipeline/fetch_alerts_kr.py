"""재난문자 공개 목록에서 '정전' 문자를 월별로 전부(전국) 받아 alerts_raw_kr.csv [sn, sent, text]로 저장.

사용: python -X utf8 fetch_alerts_kr.py 202301 202611
"""
import csv
import sys

from fetch_alerts import page, parse
import calendar


def main():
    a, b = sys.argv[1], sys.argv[2]
    y, m, out = int(a[:4]), int(a[4:]), {}
    try:  # 받은 적 있는 달은 그대로 두고 새 달만 더함(월간 갱신용)
        with open("alerts_raw_kr.csv", encoding="utf-8-sig") as f:
            out = {r[0]: tuple(r) for r in list(csv.reader(f))[1:]}
    except FileNotFoundError:
        pass
    while f"{y}{m:02d}" <= b:
        d0, d1 = f"{y}-{m:02d}-01", f"{y}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"
        n = 1
        while True:
            got = parse(page(d0, d1, n))
            out.update({sn: (sn, d, t) for sn, t, d in got})
            if len(got) < 10 or n > 300:
                break
            n += 1
        print(f"{y}{m:02d} 누적 {len(out)}", flush=True)
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    with open("alerts_raw_kr.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["sn", "sent", "text"])
        w.writerows(sorted(out.values(), key=lambda r: r[1]))


if __name__ == "__main__":
    main()
