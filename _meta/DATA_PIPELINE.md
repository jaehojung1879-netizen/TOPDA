# 톺다 실데이터 파이프라인

공공 API로 `site/assets/apartments.json`(맞춤 내집 찾기)과 `site/assets/market.json`
(지역 시세 대시보드)을 자동 갱신합니다. GitHub Actions에서 **Secrets**로 키를 주입하며,
키는 코드·로그·정적 사이트 어디에도 노출되지 않습니다.

## 1) 등록할 GitHub Secrets
`Settings → Secrets and variables → Actions → New repository secret`

| Secret 이름 | 용도 | 발급처 |
|---|---|---|
| `DATA_GO_KR_KEY` | 국토부 실거래·K-apt·학교알리미 | 공공데이터포털(data.go.kr) — **일반 인증키(Decoding)** |
| `DATA_GO_APT_PRICE` | 실거래 상세 + 건축HUB 건축물대장(세대수·공시가격) | 위와 같은 data.go.kr 계정 키. 건축HUB는 **별도 활용신청·승인 필요** |
| `KAKAO_REST_API_KEY` | 주소→좌표, 지하철·초등학교 거리 | Kakao Developers → 앱 → REST API 키 |
| `REB_RONE_KEY` | 매매·전세 가격지수, 전세가율 | 한국부동산원 R-ONE(reb.or.kr/r-one) |
| `NAVER_MAP_CLIENT_ID` / `_SECRET` | (선택) Kakao 대체 지도 | 네이버클라우드 Maps |
| `JUSO_API_KEY` | (선택) 주소→좌표 대체 | juso.go.kr |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | 게시판 공개글 공유(모든 방문자에게 노출) | Supabase 프로젝트 — 설정은 `_meta/SUPABASE_SETUP.md` 참고 |

## 2) 실행
- 자동: 매일 04:00 KST (`.github/workflows/refresh-data.yml`)
- 수동: Actions 탭 → **Refresh real-estate data** → Run workflow
- 로컬: `cd _meta && DATA_GO_KR_KEY=... KAKAO_REST_API_KEY=... python collect_apartments.py`

## 3) 수집기
| 파일 | 입력 | 출력 |
|---|---|---|
| `collect_apartments.py` | 국토부 실거래 + Kakao | `apartments.json`(단지·평형·실거래가·좌표·역/학교 거리) |
| `collect_households.py` | K-apt | `apartments.json` 세대수·준공 + `households.json`(실거래 전용 단지 세대수) |
| `collect_building_ledger.py` | 건축HUB 건축물대장(총괄표제부·표제부) + `complex_addr.json` 조회키 | `households.json` 세대수·준공연도 — **K-apt가 못 덮는 몫**. K-apt는 의무관리대상만 수록해 수록률 71%가 천장인데, 대장은 모든 건축물이 등재돼 그 천장이 없다. 단지명을 대조하지 않고 지번으로 부르므로 이름 표기 차이 문제도 없다. 대장에 없는 지번은 `data/ledger_misses.json`에 적어 45일간 다시 부르지 않는다 |
| `collect_portal_households.py` | Kakao Local·Daum Web 공식 검색 API + `complex_addr.json` 지번 | 공공데이터에서도 비어 있는 단지의 대표명·세대수 최종 보조조회. 주소를 우선 identity로 쓰되 같은 지번의 다른 단지는 이름 계열로 분리한다. 정확 지번 또는 서로 다른 허용 포털 2곳이 같은 값을 줄 때만 자동 반영하고, 충돌·애매한 값은 `data/portal_household_candidates.json`에만 남긴다. HTML 페이지 직접 스크래핑은 하지 않는다 |
| `build_apt_pages.py` | 위 JSON 3종(키 불필요) | `site/apt/*.html` 지역별 정적 단지 페이지(네이버·구글 SEO) + `site/sitemap.xml` |
| `collect_market.py` | R-ONE | `market.json`(지역별 매매·전세 지수·전세가율) |
| `collect_rents.py` | 국토부 전월세(활용신청 15126474 필요) | `data/rent/{지역}.json`(신규 전세 6개월, 월세 중앙값) |
| `collect_news.py` | 구글 뉴스 RSS(키 불필요) | `news.json`(홈 "이번 주 핵심 이슈" + "섹터별 부동산 뉴스") |
| `collect_bond_rate.py` | 주택도시기금 포털 페이지 파싱(키 불필요·**공식 API 아님**) | `bond_rate.json`(제1종국민주택채권 당일 고객부담률) — 등기비용·종합계산기 할인율 입력란 자동 채움 |
| `collect_official_price.py` | 건축HUB 건축물대장 주택가격(`getBrHsprcInfo`) + `complex_addr.json` 조회키 | `official_price.json`(단지별 공동주택가격 = 아파트의 시가표준액) — 종합계산기·취득세 계산기의 '단지 검색으로 공시가격 넣기' 위젯. 매일 자동 실행(`refresh-official-price.yml`), 거래가 많은 단지부터 채운다(아래 6번) |

### 단지 identity와 출처 우선순위

실거래의 `지역|신고 단지명`은 거래 연결을 위한 원본 키로 보존한다. 화면 대표명과 세대수
검증은 `시군구코드+법정동코드+본번+부번` 지번 identity를 먼저 사용한다. 단, 동일 지번에
여러 차수·블록이 존재할 수 있어 이름 계열이 다르면 별개 identity로 남긴다.

세대수 우선순위는 **K-apt → 건축물대장 → 주소가 같은 검증 별칭 → 포털 검색**이다.
후순위 수집기는 선순위 값을 덮어쓰지 않으며, 포털 반영값에는 `hh_src`, `hh_confidence`,
`hh_checked_at`, `hh_evidence`를 함께 저장한다. 대표명도 내부 원장 키를 바꾸지 않고
`display_name`으로만 제공해 기존 실거래·슬러그 연결을 보존한다.

### 세대수 대조표 (`data/household_registry.json`)

위 수집기의 값은 대장에 겹쳐 실린 줄이 더해지거나(실제의 2~10배), 옆 단지와 합쳐지거나, 한 동만
잡히는 경우가 있다. 한국부동산원 「공동주택 단지 식별정보」의 단지별 세대수와 주소·이름으로 맞춰
어긋난 곳만 이 표에 적고, 화면 자료를 만들 때 덮어쓴다. `households.json`은 고치지 않는다.

- 값: `[규모]` 또는 `[전체 규모, 이 단지]`. 한 대지를 1·2단지로 나눈 곳은 뒤의 형태다.
- 점수와 최소 세대수 조건은 전체 규모, 거래 회전율은 이 단지 세대수를 쓴다.
- 명부에 공공임대 단지는 없다. 1989년 이후 단지에서 차이가 임대 몫으로 보이면 기존 값을 둔다(추정).
- 갱신(연 1회, 다음 2027-09): <https://www.data.go.kr/data/15106861/fileData.do>에서 기본정보 CSV를 받아
  `python3 -I _meta/build_household_registry.py <CSV> <YYYY-MM>`. 규칙은 `lib_households.py`.
| `lib_pdata.py` | 공용 유틸 | — |

## 6) 공동주택 공시가격 (시가표준액 검색)

**출처**: 국토교통부 건축HUB 건축물대장정보 서비스 `getBrHsprcInfo`(apis.data.go.kr).
`DATA_GO_APT_PRICE` 키로 부르되, data.go.kr에서 **'국토교통부_건축HUB_건축물대장정보 서비스'를
활용신청·승인**해야 한다(미승인이면 수집기가 권한 오류를 남기고 중단한다).

V-World 경로(Kakao 주소→PNU→`getApartHousingPriceAttr`)는 2026-07-27에 걷어냈다.
`api.vworld.kr`이 GitHub Actions의 클라우드 IP를 차단해 한 건도 못 모았고(브라우저·가정용
네트워크에서는 같은 키로 정상 응답), data.go.kr의 같은 데이터는 API 유형이 `LINK`라
vworld.kr로 리다이렉트될 뿐이어서 우회가 안 됐다. `VWORLD_*` 시크릿은 더 이상 쓰이지 않는다.

### 응답 항목은 '호 × 공시연도'다 — 섞으면 안 된다

이 API가 돌려주는 항목 하나는 전유부(호) 하나가 아니라 **호 하나의 공시연도 하나**다.
1,000세대 단지에 10년치 이력이 있으면 10,000건이 나온다. 2026-08-01 이전 구현은 이걸 모르고
전량을 한 통에 담아 요약해, 2013년 가격과 2026년 가격이 섞인 중앙값을 시가표준액으로 내보냈다
(수집된 28개 중 18개가 페이지 상한 6,000건에 걸려 잘리기까지 했다). 지금은 `stdDay`별로
나눠 담고 **가장 최근 공시기준일의 가격만** 요약한다. 레코드의 `v`가 형식 판이고,
판이 낮은 레코드는 기준연도와 무관하게 다시 부른다.

### 페이지 표본

첫 페이지의 `totalCount`로 전체 페이지 수를 구한 뒤 그 범위에 고르게 흩어 `SAMPLE_PAGES`(6)개만
읽는다. 항목이 동·호 순서라 앞쪽만 읽으면 저층 편향이 생기지만, 고르게 흩으면 그 편향이 없다 —
중앙값을 내는 데 전수가 필요하지는 않다. 단지당 호출이 최대 60회에서 6회로 줄었다.

### 처리 순서

`finder_index.json`의 유효거래수 내림차순으로 채운다. 전국 16,000여 개를 다 채우는 데 며칠이
걸리는데, 그동안 검색되는 단지가 사람들이 실제로 찾는 단지여야 위젯이 쓸모 있다.
아직 안 채워진 단지는 위젯이 "아직 수록되지 않은 단지입니다"와 함께 부동산공시가격알리미
링크를 보여준다.

### 전량 적재는 로컬에서 (`--full`)

CI로는 못 채운다. 2026-08-01 실측으로 **50분 예산에 24개**였다(단지당 74초 — 호출이 느리고
37%가 HTTP 500·타임아웃으로 실패한다). 그 속도면 16,000개에 2년이라 사실상 안 채워진다.
그래서 전량은 로컬에서 한 번에 끝낸다:

```bash
cd _meta
DATA_GO_APT_PRICE=발급받은키 python collect_official_price.py --full
```

`--full`이 하는 일:

| | |
|---|---|
| 시간 예산 | 끈다 (`TIME_BUDGET_MIN` 무시). 끝까지 돈다 |
| 동시 호출 | 8개 단지 동시 (`--workers N`으로 조절) |
| 재시도·타임아웃 | 1회·15초로 줄인다 — 죽은 지번에 1분씩 쓰지 않도록 |
| 진행 표시 | 100개마다 성공/없음/실패와 **남은 시간** |
| 체크포인트 | 120초마다 저장 |

**언제 끊겨도 이어받는다.** Ctrl-C·일일 한도 초과·정전 어느 쪽이든 저장하고 끝내며,
같은 명령을 다시 돌리면 채운 단지는 건너뛴다. 시험 삼아 돌려 보려면 `--limit 50`.

#### 일일 요청 한도

data.go.kr은 한도를 넘겨도 **HTTP 200에 `<item>` 없는 봉투**(`returnReasonCode` 22)를 준다.
이걸 '데이터 없음'으로 세면 남은 만 몇 천 개를 전부 헛치고 '응답없음'으로 기록해 버린다.
`lib_pdata`가 이 봉투를 `TrafficExceeded`로 올리고, 수집기는 즉시 저장하고 멈춘다 —
로그에 "일일 요청 한도 초과"가 찍히면 **내일 같은 명령을 다시 돌리면 된다.**

단지 하나에 호출 6회이므로 16,000개면 약 10만 호출이다. data.go.kr 개발계정 기본 한도
(일 10,000건)로는 며칠에 나눠 돌게 되고, 운영계정으로 상향하면 한 번에 끝난다.

#### 응답 없음·실패 기록

`data/official_price_misses.json`에 '지역키|단지명 → 마지막 실패일'을 적어 45일간 다시
부르지 않는다. 대장에 주택가격이 없는 지번(오피스텔·단독 등)과 서버가 계속 500을 뱉는
지번이 섞여 있는데, 둘 다 매 실행 다시 부르면 시간의 상당 부분을 거기에 쓴다.
CI 워크플로도 이 파일을 함께 커밋한다.

#### 끝낸 뒤

```bash
cd ..
git add site/assets/official_price.json data/official_price_misses.json
git commit -m "공동주택 공시가격 전량 적재"
git push
```

전량 파일은 약 2 MB다(단지당 144 bytes). 채우고 나면 CI의 매일 실행은 대상이 0이라 사실상
아무 일도 하지 않는다 — 공시가격은 연 1회 갱신이므로 그게 정상 상태다.

## 4) R-ONE (지역 시세 대시보드)
`collect_market.py`는 통계표를 **STATBL_ID로 호출하고 지역코드는 지정하지 않아**,
R-ONE이 돌려주는 **전 지역(전국·시도·시군구)** 을 자동 수집합니다(→ 구 단위까지).
- 매매가격지수(아파트): `A_2024_00045`
- 전세가격지수(아파트): `A_2024_00050` — **이 ID가 죽으면 수집기가 자동 발견**을 시도한다:
  ① 통계표 목록 API(SttsApiTbl.do)에서 이름("아파트 전세가격지수")으로 검색 →
  ② 실패 시 A_2024_00040~00070 후보를 탐색해 지수형 표를 채택.
  채택된 ID는 CI 로그와 `market.json`의 `_meta.auto_discovered`에 남으니 확인 후 여기 고정할 것.
- 전세가율(매매가격대비 전세가격비율): `METRICS["jeonse_ratio"]` 비어 있음 →
  R-ONE easyStat에서 해당 통계표를 찾아 URL의 `A_2024_xxxxx`를 넣으면 자동 반영됩니다.
- 매매가격지수 수집 실패 시 기존 `market.json` 보존.
- **전세가율**: 평균가격 역산(AVG A_2024_00188/00190)은 추정 ID라 비는 경우가 있다.
  R-ONE easyStat에서 **아파트 매매가격대비 전세가격비율(월간)** 통계표의 `A_2024_xxxxx`를 찾아
  GitHub 변수/시크릿 **`RONE_RATIO_STATBL_ID`** 로 넣으면 그 표를 직접 사용한다(권장·정확).

### 오피스·상가 임대 지표
`collect_commercial.py`는 임대료·공실률·투자수익률의 최신 진행 통계표를 자동 탐색합니다.
`RONE_COMM_TABLES` 변수를 설정하면 지정한 통계표 ID를 우선 사용합니다.
- 분기 조회는 R-ONE 규격인 `DTACYCLE_CD=QY`와 단일 `WRTTIME_IDTFR_ID=YYYY0Q`를 사용합니다.
- 지역별 임대료의 `천원/㎡` 값은 화면 표시 단위인 `원/㎡`로 변환합니다.
- API 오류, 빈 응답 또는 최소 품질 기준 미달 시 기존 `site/assets/commercial.json`을 덮어쓰지 않습니다.

## 5) 부동산 뉴스 (홈 핵심 이슈·섹터별 뉴스)
`collect_news.py`는 **구글 뉴스 RSS(한국어)** 를 섹터별(주택 매매·집값 / 전세·월세 /
청약·분양 / 대출·금융 / 오피스·상업용 / 정책·세제)로 검색해 `news.json`을 만든다(섹터당 핵심
2~3건, 가로형 노출). 주간 "한눈에"는 그 주 가장 많이 다뤄진 기사 한 줄. **API 키가 필요 없다.**
- 자동: 매일 00:10 KST (`.github/workflows/refresh-news.yml`) — 섹터별 뉴스는 매일,
  주간 요약/카드는 한 주간 헤드라인을 매일 다시 집계(주차 라벨은 매주 자동 변경).
- 수동: Actions 탭 → **Refresh real-estate news** → Run workflow
- 로컬: `cd _meta && python collect_news.py`
- 프런트: `site/assets/app.js`가 `assets/news.json`을 fetch해 홈을 채우고, 없으면 정적 HTML로 폴백.
- 격리 샌드박스에서는 `news.google.com` 접근이 막혀 0건일 수 있으나, CI 러너에서는 정상 동작한다.

## 안전장치
- 모든 수집기는 **실패·빈 결과 시 기존 JSON을 덮어쓰지 않습니다**(`save_json_safe`).
- `apartments.json` 병합은 큐레이션 값(세대수·노선 등)을 보존하고 가격·좌표만 갱신합니다.
- 외부 파이썬 의존성 없음(표준 라이브러리만) — CI에서 `pip install` 불필요.

## 문제해결 (2026-06 갱신)
- **첫 실행 시 `환경변수 ... 가 없습니다` 오류** → Secret 이름 불일치입니다. 아래 **표준 이름**으로 등록하세요(Kakao는 이미 정상):
  - 국토부: `DATA_GO_KR_KEY` · 한국부동산원: `REB_RONE_KEY`
  - 코드가 별칭도 인식합니다 — 국토부: `DATA_GO_KR_SERVICE_KEY/DATA_GO_KR/PUBLIC_DATA_KEY/MOLIT_KEY`, R-ONE: `R_ONE_KEY/R_ONE/RONE_KEY/REB_KEY`
- **국토부 엔드포인트**: 활용신청한 상세자료(`RTMSDataSvcAptTradeDev`)에 맞춰 호출합니다. 키는 **Decoding(일반 인증키)** 사용.
- `DATA_GO_KR_KEY`는 hex 형태(특수문자 없음)라 인코딩 이슈가 없습니다.
- **`collect_bond_rate.py`는 공식 오픈API가 아니라 페이지 파싱**입니다(국민주택채권 할인율은 공공데이터포털에 깨끗한 API가 없음). 실패해도 기존 값을 유지하므로 사이트는 안 깨지지만 값이 멈춥니다 — Actions 로그의 `[bond_rate]` 라인으로 확인하세요.

  **2026-08-04에 몇 주간의 수집 정지를 해결했습니다.** 원인은 파서가 아니었습니다 —
  KB `quics?page=C028010` 은 데이터 페이지가 아니라 **조회 폼**입니다. 조회를 누르기 전에는
  표가 존재하지 않으므로, GET 응답에는 메뉴 텍스트만 있었고 어떤 파서로도 값을 찾을 수
  없었습니다. "표 구조 파서가 열을 잘못 짚는다"고 본 것은 오진이었습니다.

  지금은 조회 버튼(`uf_doInquiry()`)이 하는 일을 그대로 POST 로 재현합니다 — 브라우저 없이
  표준 라이브러리만 씁니다. 응답 표에서 값을 고를 때 함정이 둘 있으니 손대기 전에 알아두세요:

  - 표가 **내림차순**입니다(최신이 맨 위). "마지막 행이 최신"으로 가정하면 그 달의 가장
    오래된 값을 집습니다.
  - **미래 날짜가 섞입니다.** 은행이 다음 영업일 값을 미리 올립니다. 최댓값을 고르면 오늘
    쓸 수 없는 값이 들어옵니다. 그래서 '오늘 이하 중 가장 최근' 행을 고릅니다.

  소스로 쓸 수 없는 곳(2026-08-04 실측): 우리은행(`svc.wooribank.com`)은 GitHub 러너에서
  정적·렌더 모두 60초 타임아웃, 주택도시기금 `FP070503.jsp` 는 렌더해도 본문이 882자뿐
  (제목·발자취·푸터만, 내용 영역이 비어 있음). 할인율은 은행마다 다른 값이 아니라 전국
  공통 기준값이므로 응답하는 곳 하나면 됩니다.

  ⚠ 개발 환경에서는 이 도메인들이 전부 막혀 있어(HTTP 000/403) 응답을 볼 수 없습니다.
  **진단·검증은 반드시 Actions 에서 하세요** — `probe-bond-rate.yml`(수동 실행)이 소스 응답을
  찍고, 마지막 스텝에서 수집기를 실제로 돌려 결과 JSON 을 그대로 보여줍니다. 이 워크플로는
  커밋 권한이 없어 저장소에 영향을 주지 않습니다.
