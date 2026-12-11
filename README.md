# StrikeGrid · 전기·통신설비 낙뢰 관리 대시보드

전기·통신설비 운용안정화 관점에서 전국 시군구·읍면동 낙뢰 위험도와 정전 기록을 함께 보는 웹앱입니다.
GitHub Pages로 배포되며, 브라우저 주소창의 "앱 설치"(크롬·엣지) 또는 휴대폰 "홈 화면에 추가"로 앱처럼 설치할 수 있습니다.

## 구성
- `index.html`, `dashboard.js`: 화면과 계산 (d3)
- `dash-shim.js`: 데이터 불러오기·화면 갱신을 맡는 작은 실행기. 선택 상태는 주소(#…)에 남아 그대로 공유됩니다.
- `data/`: 공개 자료로 만든 집계 파일
  - 기상청 API허브 낙뢰 통계(lgt_admndst_cnt)·개별 관측(lgt_pnt) 2022.01~
  - 행정안전부 정전정보(DSSP-IF-10905), 긴급재난문자 공개 목록
  - 통계청 2018 행정경계(southkorea-maps), GeoNames 우편번호 좌표(CC-BY 4.0)

## 데이터 갱신
매달 2일 10시(KST) GitHub Actions의 "월간 자료 갱신"이 지난달 자료를 받아 `data/`를 바꾸고 푸시합니다(`pipeline/` 스크립트, `.github/workflows/monthly-update.yml`).
수집한 원자료는 `pipeline-state` 브랜치에 보관해 다음 달엔 새 달만 받습니다. Actions 화면에서 직접 돌릴 수도 있고, 중간에 끊기면 다시 돌리면 이어 받습니다.
API 키는 저장소 Secrets(`KMA_AUTH_KEY`, `SAFETYDATA_KEY`)에만 둡니다.
