"""재난문자 공개 목록(safetydata.go.kr, 로그인 불필요)에서 한 달치 '정전' 문자 중 경남 발송분 후보를 뽑음.

사용: python -X utf8 fetch_alerts.py 202612
출력: outage_alert_candidates.csv [sn, sent, text]
후보는 사람이(또는 월간 갱신 작업의 Claude가) 읽고 실제 정전 안내만 outage_alerts_gn.csv 에 옮겨 적음.
"""
import calendar
import csv
import html
import re
import sys
import time
import urllib.parse
import urllib.request

URL = "https://www.safetydata.go.kr/disaster-data/disasterNotification"
ROW = re.compile(r'disasterNotificationDetail\?sn=(\d+)">(.*?)</a>.*?cell-date">([^<]+)<', re.S)
GN = ("경상남도", "경남", "창원", "진주", "통영", "사천", "김해", "밀양", "거제", "양산", "의령", "함안",
      "창녕", "고성", "남해", "하동", "산청", "함양", "거창", "합천")


def page(a, b, n):
    q = urllib.parse.urlencode({"keyword": "정전", "searchStartDttm": a, "searchEndDttm": b, "currentPage": n})
    for i in range(6):  # 해외(GitHub Actions)에선 연결이 자주 끊겨 넉넉히 다시 시도
        try:
            return urllib.request.urlopen(f"{URL}?{q}", timeout=60).read().decode("utf-8", "replace")
        except OSError:
            time.sleep(10 * (i + 1))
    raise SystemExit("재난문자 목록을 받지 못함")


def parse(s):
    return [(sn, html.unescape(re.sub(r"\s+", " ", t)).strip(), d.strip()) for sn, t, d in ROW.findall(s)]


def is_candidate(text):
    # '자정전후' 같은 말을 빼고, 문자 끝 [발송기관]이 경남 시군인 것만
    if not re.search(r"(?<!자)정전", text):
        return False
    tag = re.findall(r"\[([^\]]+)\]", text)
    return bool(tag) and any(g in tag[-1] for g in GN)


def main():
    assert parse('disasterNotificationDetail?sn=1">a  b</a></td> <td class="cell-date">2026/11/29 10:13:12</td>') == [("1", "a b", "2026/11/29 10:13:12")]
    assert is_candidate("정전 복구 중 [하동군]") and not is_candidate("자정전후 눈 [하동군]") and not is_candidate("정전 [수성구청]")
    ym = sys.argv[1]
    y, m = int(ym[:4]), int(ym[4:])
    a, b = f"{y}-{m:02d}-01", f"{y}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"
    rows, n = [], 1
    while True:
        got = parse(page(a, b, n))
        rows += got
        if len(got) < 10 or n > 100:
            break
        n += 1
    keep = [r for r in rows if is_candidate(r[1])]
    with open("outage_alert_candidates.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["sn", "sent", "text"])
        w.writerows((sn, d, t) for sn, t, d in keep)
    print(f"{ym} 정전 문자 {len(rows)}건 중 경남 후보 {len(keep)}건 → outage_alert_candidates.csv")


if __name__ == "__main__":
    main()
