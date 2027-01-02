#!/usr/bin/env python3
"""건축물대장으로 단지 세대수·준공연도 보강 → site/assets/households.json.

■ 왜 이 수집기가 필요한가 (2026-07-30 신설)

세대수는 맞춤 내집 찾기의 '단지규모' 배점(10%)과 '최소 세대수' 필터가 쓰는 값인데,
2026-07-29 기준 파인더 노출 16,101개 단지 중 43.2%만 채워져 있었다. 절반 넘게
'세대수 미상'으로 뜨면 추천 점수 자체를 믿을 수 없다.

기존 경로(collect_households.py)는 K-apt 공동주택 기본정보만 쓴다. K-apt는
**의무관리대상 공동주택**(300세대 이상 등)만 수록하므로 소규모·나홀로 단지는 애초에
목록에 없다 — 전국 K-apt 목록 11,546개 / 전체 단지 16,209개로 **수록률 71%가 천장**이다.
실제로 세대수 보강은 회당 0~3건으로 포화됐고, 2026-07-27~29 사흘간 누적이
7,077 → 7,023으로 오히려 줄었다(주소 검증 소급 정리分). 더 돌려도 안 붙는다.

건축물대장은 의무관리대상 여부와 무관하게 **모든 건축물**이 등재되므로 그 천장이 없다.
그리고 조회에 필요한 것이 이미 다 있다:

  · complex_addr.json 15,353개 항목 전부가 조회키{sgg,umd,bun,ji}를 들고 있고,
    세대수 미상 8,468개도 **100%** 보유한다(collect_transactions.py가 실거래 상세에서 적어둔다).
  · 같은 서비스(BldRgstHubService)를 collect_official_price.py가 매일 정상 호출한다 —
    키(DATA_GO_KR_KEY)·IP 차단 여부가 이미 검증됐다.
  · 단지명을 한 글자도 대조하지 않으므로 K-apt 이름매칭의 취약함(표기 차이 4,305건)이 없다.

■ 어느 대장을 부르는가 — 총괄표제부 우선, 표제부 합산 폴백

아파트 단지는 동별로 표제부가 쪼개져 있다. 표제부만 부르면 한 동의 세대수를 단지
전체로 착각한다(101동 128세대 → 단지 128세대).

  1) getBrRecapTitleInfo (총괄표제부) — 대지(단지) 단위 집계. hhldCnt가 단지 총 세대수다.
  2) getBrTitleInfo (표제부) — 동 단위. 총괄표제부가 없는 단일동 단지의 폴백으로만 쓰고,
     주거용 동만 골라 합산한다(부속 상가동은 세대수 0이지만 주용도로 한 번 더 거른다).

■ 값을 붙이지 않는 쪽을 택하는 경우

"엉뚱한 세대수가 붙는 게 비어 있는 것보다 나쁘다"(collect_households.py의 원칙)를 따른다.

  · 이미 세대수가 있는 단지는 건드리지 않는다. K-apt 값이 정본에 가깝고, 덮어쓰면
    collect_households.py와 매 실행 서로 값을 밀어내게 된다.
  · 세대수가 0이거나 상한(MAX_HOUSEHOLDS)을 넘으면 버린다. 국내 최대 단지는
    9,510세대(헬리오시티)이므로 20,000을 넘는 값은 조회키가 어긋났다는 신호다.
  · 한 단지가 여러 지번에 걸쳐 있으면 complex_addr.json에 실린 지번 하나의 총괄표제부는
    단지의 일부만 담을 수 있다. 이때 값은 실제보다 작아진다 — 그래서 출처를 hh_src에
    남겨 K-apt 값과 구분할 수 있게 한다(사후 검증·정정용).

■ 재조회 정책

세대수는 거의 바뀌지 않으므로 한 번 채우면 다시 부르지 않는다. 문제는 '응답 없음'이다.
미상 8,468개를 매 실행 다시 부르면 예산을 전부 헛쓴다(대장에 없는 지번은 계속 없다).
그래서 빈손으로 끝난 단지는 data/ledger_misses.json에 조회일을 적고 MISS_RECHECK_DAYS
동안 건너뛴다. 이 파일은 site/ 밖이라 브라우저로 내려가지 않는다.

■ 지번 하나로 안 풀리는 단지 (2026-12-27)

세대수 없는 573곳 가운데 223곳은 대장이 있는데 세대수만 못 읽었고, 77곳은 지번에 대장이 없었다.
아래 순서로 더 찾는다. 앞에서 구하면 뒤는 부르지 않는다.

  1) 주상복합: 주용도가 상가·업무시설인 동에 세대수가 적혀 있다. 주거용 동이 하나도 없을 때만 쓴다.
  2) 전유부: 세대수 칸이 빈 건물은 주거용으로 등재된 호를 센다(오피스텔 호는 빼고, 끝까지 읽었을 때만).
  3) 법정동 전체의 총괄표제부에서 이름과 준공연도가 함께 맞는 단지가 하나뿐일 때.
     실거래에 임시 지번('가-')이나 옛 지번이 적힌 신축 단지가 여기서 풀린다.
"""
import collections
import datetime as dt
import os
import re
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

import collect_apartments as CA
import lib_pdata as L

RECAP_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrRecapTitleInfo"
TITLE_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo"
UNIT_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrExposPubuseAreaInfo"

COMPLEX_ADDR_JSON = os.path.join(L.SITE_ASSETS, "complex_addr.json")
HOUSEHOLDS_JSON = os.path.join(L.SITE_ASSETS, "households.json")
APARTMENTS_JSON = os.path.join(L.SITE_ASSETS, "apartments.json")
DATA_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))
MISSES_JSON = os.path.join(DATA_DIR, "ledger_misses.json")

ROWS = 100          # 명세상 페이지당 최대 100건
MAX_PAGES = 10      # 동이 1,000개를 넘는 단지는 없다(무한 루프 방지)
SAVE_EVERY = 40     # 체크포인트 주기(단지 수)
WORKERS = 8         # 응답이 단지당 십수 초라 하나씩 부르면 하루 10곳도 못 채운다(공시가격 수집기와 같은 값)
RETRIES, TIMEOUT = 2, 25
TRANSACTIONS_JSON = os.path.join(L.SITE_ASSETS, "transactions.json")
MISS_RECHECK_DAYS = 45
# 찾는 방법이 바뀌면 올린다. 옛 방법으로 못 찾은 기록을 비우고 한 번씩 다시 본다.
LOOKUP_RULE = 2
UNIT_PAGES = 30     # 전유부는 호마다 공용 줄이 여럿 붙는다. 이보다 길면 세지 않는다(일부만 센 값은 틀린 값이다)
DEADLINE = None     # main 이 정한다. 전유부처럼 여러 쪽을 읽다가 스텝 제한에 걸려 저장분을 잃지 않게 한다
YEAR_GAP = 2        # 이름으로 찾을 때 대장과 실거래의 준공연도가 이만큼까지 달라도 같은 단지로 본다

# 조회키가 어긋났을 때를 걸러내는 상한. 국내 최대 단지는 9,510세대(헬리오시티)다.
MAX_HOUSEHOLDS = 20000
# 준공연도로 받아들일 범위. 대장에 오기(19701231 → 1070 등)가 있다.
MIN_BUILD_YEAR = 1950

# 표제부에서 주거용 동만 고르는 데 쓰는 주용도 키워드. 총괄표제부에는 주용도가 없으므로
# 이 필터는 폴백 경로에만 걸린다.
RESIDENTIAL_PURPOSES = ("공동주택", "아파트", "연립주택", "다세대주택", "주거")


def _to_int(v):
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return 0


def pad(v, width=4):
    """본번·부번은 4자리 0채움이 규약이다('12' → '0012'). 숫자가 아니면 그대로 둔다."""
    s = str(v or "").strip()
    return s.zfill(width) if s.isdigit() else s


def lookup_keys(entry):
    """complex_addr.json 항목 → 조회키 dict. 부를 수 없으면 None.

    collect_official_price.lookup_keys와 같은 규약이다. 시군구·법정동·본번이 하나라도
    비면 부르지 않는다 — 엉뚱한 지번을 조회하게 된다.
    """
    if not isinstance(entry, dict):
        return None
    sgg, umd = str(entry.get("sgg") or "").strip(), str(entry.get("umd") or "").strip()
    bun = pad(entry.get("bun"))
    if not (sgg and umd and bun):
        return None
    keys = {"sgg": sgg, "umd": umd, "bun": bun, "ji": pad(entry.get("ji")) or "0000"}
    if re.search(r" 산\s?\d", str(entry.get("addr") or "")):
        keys["plat"] = "1"      # 산 지번. 일반 지번(0)으로 물으면 번호가 같은 다른 땅이다
    return keys


def is_residential(item):
    """표제부 항목이 주거용 동인지. 주용도가 비어 있으면 세대수 유무로 판단한다.

    부속 상가동(제1·2종 근린생활시설)은 세대수가 0이라 합산에 영향이 없지만, 주용도가
    섞인 복합건축물에서 엉뚱한 동을 더하지 않도록 한 번 더 거른다.
    """
    purpose = str(item.get("mainPurpsCdNm") or item.get("etcPurps") or "").strip()
    if not purpose:
        return _to_int(item.get("hhldCnt")) > 0
    return any(k in purpose for k in RESIDENTIAL_PURPOSES)


def build_year_of(items):
    """사용승인일(useAprDay, YYYYMMDD) 중 가장 이른 해 → 준공연도. 없으면 None.

    단지에 여러 동이 있으면 준공이 갈리는데(재건축 아닌 순차 준공), 단지 연식은 첫 준공을
    기준으로 보는 것이 실무 관례다. 범위를 벗어난 값은 대장 오기로 보고 버린다.
    """
    this_year = dt.date.today().year
    years = []
    for it in items:
        raw = str(it.get("useAprDay") or "").strip()
        if len(raw) < 4 or not raw[:4].isdigit():
            continue
        y = int(raw[:4])
        if MIN_BUILD_YEAR <= y <= this_year + 3:
            years.append(y)
    return min(years) if years else None


def once(recap_items):
    """한 지번에 같은 총괄표제부가 겹쳐 실린 줄을 하나만 남긴다. 그대로 더하면 세대수가 2배, 10배가 된다
    (2027-01-02: 수지삼성2차 840 = 420×2, 안성 동신 4,960 = 496×10). 이름이 다르면 다른 단지다."""
    seen = {(it.get("bldNm"), it.get("hhldCnt"), it.get("fmlyCnt"), it.get("useAprDay")): it for it in reversed(recap_items)}
    return list(seen.values())[::-1]


def households_of(recap_items, title_items):
    """(세대수, 출처필드) — 총괄표제부 우선, 없으면 주거용 표제부 합산. 못 구하면 (0, '').

    총괄표제부의 hhldCnt는 단지 총계다. 0이면 가구수(fmlyCnt)로 폴백한다 — 오래된 대장은
    세대수 칸을 비우고 가구수만 적은 경우가 있다. 어느 칸에서 왔는지 남겨 사후 검증에 쓴다.
    (호수 hoCnt는 쓰지 않는다. 오피스텔·도시형생활주택에서 세대수와 어긋난다.)
    """
    residential = [it for it in title_items if is_residential(it)]
    recap_items = once(recap_items)
    # 세대수 칸을 두 대장에서 먼저 찾는다. 총괄표제부의 가구수를 앞세우면 상가 위 단독 가구
    # 몇 개가 단지 세대수로 둔갑한다(2026-12-26: 청량리롯데캐슬하이루체 4세대).
    for field in ("hhldCnt", "fmlyCnt"):
        for src, items in (("recap", recap_items), ("title", residential)):
            total = sum(_to_int(it.get(field)) for it in items)
            if total > 0:
                return total, f"{src}.{field}"
    # 주상복합은 주용도가 상가·업무시설로 적힌다. 주거용 동이 따로 있으면 부속 상가이므로 쓰지 않는다.
    if not residential:
        total = sum(_to_int(it.get("hhldCnt")) for it in title_items)
        if total > 0:
            return total, "mixed.hhldCnt"
    return 0, ""


def units_of(items):
    """전유공용면적 줄에서 주거용으로 등재된 호의 수. 오피스텔 호는 세대가 아니라 뺀다."""
    seen = set()
    for it in items:
        purpose = f"{it.get('mainPurpsCdNm') or ''} {it.get('etcPurps') or ''}"
        if (str(it.get("exposPubuseGbCdNm") or "").strip() != "전유" or "오피스텔" in purpose
                or not any(k in purpose for k in (*RESIDENTIAL_PURPOSES, "도시형생활주택"))):
            continue
        ho = str(it.get("hoNm") or "").strip()
        if ho:
            seen.add((str(it.get("dongNm") or "").strip(), str(it.get("flrNo") or "").strip(), ho))
    return len(seen)


# 대장은 한글로, 실거래는 영문으로 적는 이름. 긴 것부터 바꾼다.
_KOREAN = (("skleaders", "에스케이리더스"), ("skview", "에스케이뷰"), ("view", "뷰"), ("ipark", "아이파크"),
           ("xi", "자이"), ("sk", "에스케이"), ("lg", "엘지"), ("lh", "엘에이치"), ("gs", "지에스"),
           ("kcc", "케이씨씨"), ("dmc", "디엠씨"), ("class", "클래스"), ("s-", "에스"))


def _plain(name):
    out = str(name or "").lower().replace("`", "").replace("'", "")
    for en, ko in _KOREAN:
        out = out.replace(en, ko)
    for roman, n in (("ⅲ", "3"), ("ⅱ", "2"), ("ⅰ", "1")):
        out = out.replace(roman, n)
    out = re.sub(r"(?<=[가-힣])(i{1,3})(?=$|[\s(]|아파트)", lambda m: str(len(m.group(1))), out)
    out = re.sub(r"제\s*(?=\d)", "", out)
    return CA._norm_name(out)


def same_name(ours, theirs):
    """실거래 단지명과 대장 건물명이 같은 단지를 가리키는가. 차수·단지 번호가 다르면 다른 단지다."""
    a, b = _plain(ours), _plain(theirs)
    if not a or not b or re.findall(r"\d+", a) != re.findall(r"\d+", b):
        return False
    if {"차", "단지"} == set(re.findall(r"\d(차|단지)", a)) | set(re.findall(r"\d(차|단지)", b)):
        return False        # '2차'와 '2단지'는 따로 있을 수 있다
    if set(CA._name_keys(a)) & set(CA._name_keys(b)):
        return True
    short, long = sorted((a, b), key=len)
    # '화양휴먼빌퍼스트시티'와 '평택화양휴먼빌퍼스트시티'처럼 앞에 지역명만 덧붙은 경우. 뒤에 붙은 말
    # ('더파크', '센트럴')은 옆 단지를 가르는 이름이라 받지 않는다.
    return len(re.sub(r"\d", "", short)) >= 6 and long.endswith(short)


def by_name(recaps, name, year, taken=()):
    """법정동 전체 총괄표제부에서 이름이 맞는 단지 하나 → (세대수, 준공연도). 없거나 둘 이상이면 (0, None).

    지번이라는 근거가 없으므로 준공연도까지 맞아야 한다. 어느 쪽이든 연도를 모르면 붙이지 않는다.
    taken 은 실거래에서 다른 단지가 쓰는 지번 {(본번, 부번)}이다. 그 지번의 대장은 그 단지의 것이다.
    """
    hits = {}
    for it in recaps:
        built = build_year_of([it])
        if not (year and built) or abs(built - year) > YEAR_GAP or not same_name(name, it.get("bldNm")):
            continue
        if _to_int(it.get("hhldCnt")) > 0 and (pad(it.get("bun")), pad(it.get("ji"))) not in taken:
            hits[(it.get("bun"), it.get("ji"), it.get("mgmBldrgstPk"))] = (_to_int(it.get("hhldCnt")), built)
    return next(iter(hits.values())) if len(hits) == 1 else (0, None)


def plausible(households):
    """조회키가 어긋나면 다른 지번의 대형 단지가 붙는다 — 상한으로 걸러낸다."""
    return 0 < households <= MAX_HOUSEHOLDS


def fetch_ledger(url, keys, service_key, pages=MAX_PAGES, whole=False):
    """대장 항목 전량. 페이지가 가득 차면 다음 페이지까지 읽는다.

    keys 에 본번(bun)이 없으면 법정동 전체를 부른다. whole=True 면 pages 안에 다 못 읽었을 때 빈 목록을 준다.
    """
    items = []
    where = ({"platGbCd": keys.get("plat", "0"), "bun": keys["bun"], "ji": keys["ji"]} if keys.get("bun") else {})
    for page in range(1, pages + 1):
        if L.out_of_time(DEADLINE, margin_sec=60):
            raise TimeoutError("시간 예산 소진")
        got = L.get_items(url, {
            "serviceKey": service_key,
            "sigunguCd": keys["sgg"], "bjdongCd": keys["umd"], **where,
            "numOfRows": ROWS, "pageNo": page, "_type": "json",
        }, timeout=TIMEOUT, retries=RETRIES)
        items.extend(got)
        if len(got) < ROWS:
            return items
    return [] if whole else items


class DongRecaps:
    """법정동 하나의 총괄표제부 목록. 같은 동의 단지가 여럿이어도 한 번만 부른다."""

    def __init__(self, service_key, owners=None):
        self.key, self.lock, self.locks, self.got = service_key, threading.Lock(), {}, {}
        self.owners = owners or {}

    def taken(self, keys, name):
        """이 법정동에서 이름이 다른 단지가 쓰는 지번."""
        lots = self.owners.get((keys["sgg"], keys["umd"])) or {}
        return {lot for lot, names in lots.items() if names - {name}}

    def __call__(self, keys):
        dong = (keys["sgg"], keys["umd"])
        with self.lock:
            mine = self.locks.setdefault(dong, threading.Lock())
        with mine:
            if dong not in self.got:    # 실패하면 담지 않으므로 다음 단지가 다시 부른다
                self.got[dong] = fetch_ledger(RECAP_URL, {"sgg": dong[0], "umd": dong[1]}, self.key, whole=True)
            return self.got[dong]


def fetch_complex(keys, service_key, name="", year=None, need=1, dong=None):
    """단지 하나 → (세대수, 출처필드, 준공연도). 총괄표제부를 먼저 부른다.

    총괄표제부에서 세대수를 얻으면 표제부는 부르지 않는다 — 호출을 절반으로 줄인다.
    준공연도는 총괄표제부에 사용승인일이 비어 있는 경우가 있어, 세대수를 얻었더라도
    연도가 없으면 표제부를 한 번 더 본다.

    name·year·need 는 실거래에서 온 단지명, 준공연도, 최소 세대수(1년 거래 수와 최고 거래층 중 큰 값)다.
    need 보다 작은 값은 다른 건물이나 일부 동의 값이므로 다음 방법으로 넘어간다.
    """
    households, src, built, title = 0, "", None, []
    if keys["bun"] != "0000":       # 임시 지번은 부를 수 없다. 이름으로만 찾는다.
        recap = fetch_ledger(RECAP_URL, keys, service_key)
        households, src = households_of(recap, [])
        built = build_year_of(recap)
        if households >= need and built and src == "recap.hhldCnt":
            return households, src, built
        title = fetch_ledger(TITLE_URL, keys, service_key)
        if src != "recap.hhldCnt" or households < need:
            households, src = households_of(recap if src != "recap.hhldCnt" else [], title)
        built = built or build_year_of(title)
        if households >= need:
            return households, src, built
        if title:
            units = units_of(fetch_ledger(UNIT_URL, keys, service_key, UNIT_PAGES, whole=True))
            if units >= need:
                return units, "units", built
    if dong and name:
        households, found = by_name(dong(keys), name, year, dong.taken(keys, name))
        if households >= need:
            return households, "name.hhldCnt", found
    return 0, "", built


def stale_miss(recorded, today=None, min_days=MISS_RECHECK_DAYS):
    """빈손으로 끝난 단지를 다시 부를지. 기록이 망가졌으면 다시 본다."""
    if not recorded:
        return True
    try:
        gap = ((today or dt.date.today()) - dt.date.fromisoformat(str(recorded))).days
    except ValueError:
        return True
    return gap >= min_days


def lot_owners(*addr_maps):
    """{(시군구, 법정동): {(본번, 부번): {단지명}}}. 임시 지번은 여러 단지가 함께 쓰므로 뺀다."""
    out = {}
    for addrs in addr_maps:
        for key, entry in addrs.items():
            k = lookup_keys(entry)
            if k and k["bun"] != "0000" and "plat" not in k:
                out.setdefault((k["sgg"], k["umd"]), {}).setdefault((k["bun"], k["ji"]), set()).add(key.split("|")[1])
    return out


def curated_filled(apartments, need=None):
    """apartments.json에서 세대수를 이미 가진 단지 키 집합.

    파인더는 apartments.json(큐레이션)과 households.json(실거래 전용)을 병합해 보여준다.
    households.json만 보고 대상을 고르면 큐레이션 쪽에 이미 세대수가 있는 단지를 다시
    부른다(2026-07-30 실측 1,300개 = 대상의 13%). 화면 값은 apartments.json이 이기므로
    틀린 값이 붙는 문제는 아니지만, 예산을 그만큼 헛쓴다.
    need 보다 적어 화면에서 숨기는 값은 가진 것으로 치지 않는다.
    """
    filled = set()
    for a in apartments or []:
        key = f"{a.get('region_key') or ''}|{a.get('name')}"
        if (a.get("households") or 0) >= max((need or {}).get(key, 0), 1):
            filled.add(key)
    return filled


def deal_facts():
    """원장에서 단지별·동별로 (거래 수, 최소 세대수, 준공연도). 키는 '지역키|단지명' 과 '지역키|단지명|법정동'.

    최소 세대수는 조각 생성기(build_complex_shards)가 세대수를 숨기는 기준과 같다.
    """
    count, valid, top = collections.Counter(), collections.Counter(), collections.Counter()
    years = collections.defaultdict(collections.Counter)
    for d in (L.load_json(TRANSACTIONS_JSON, default=None) or {}).get("deals") or []:
        rk = d.get("region_key") or ""
        base = f"{rk}|{d.get('apt')}"
        for key in (base, base + "|" + (d.get("region") or "")[len(rk):].strip()):
            count[key] += 1
            if not d.get("canceled"):
                valid[key] += 1
                top[key] = max(top[key], d.get("floor") or 0)
            if d.get("build_year"):
                years[key][d["build_year"]] += 1
    need = {k: max(valid[k], top[k], 1) for k in count}
    return count, need, {k: v.most_common(1)[0][0] for k, v in years.items()}


def targets(addr_map, hh_map, misses, today=None, filled_elsewhere=(), deals=None, need=None):
    """보강 대상 [(키, 조회키)]. 이미 세대수가 있거나 최근 빈손이었던 단지는 뺀다.

    deals 를 주면 지금 원장에 있는 이름만, 거래가 많은 순서로 본다. 합쳐진 옛 이름('…102동')은
    다음 날 collect_households 가 지우므로, 거르지 않으면 같은 단지를 매일 다시 채우기만 한다.
    need 를 주면 그보다 적어 화면에서 숨기는 세대수도 없는 것으로 보고 다시 찾는다.
    """
    filled_elsewhere = set(filled_elsewhere)
    out = []
    for name, entry in addr_map.items():
        if deals is not None and not deals.get(name):
            continue
        known = (hh_map.get(name) or {}).get("households") or 0
        if (known and known >= (need or {}).get(name, 0)) or name in filled_elsewhere:
            continue
        if not stale_miss(misses.get(name), today):
            continue
        keys = lookup_keys(entry)
        if keys:
            out.append((name, keys))
    if deals is not None:
        out.sort(key=lambda x: -deals[x[0]])
    return out


def apply_result(hh_map, name, households, src, year, need=0):
    """수집값을 households.json 항목에 반영. 기존 값은 덮어쓰지 않는다(need 보다 적은 틀린 값만 바꾼다).

    준공연도는 세대수를 못 구한 단지에도 붙인다 — 파인더의 '연식' 조건이 쓰는 값이라
    세대수와 별개로 값어치가 있다.
    """
    rec = hh_map.setdefault(name, {})
    changed = False
    if households and (rec.get("households") or 0) < max(need, 1):
        rec["households"] = households
        rec["hh_src"] = src
        changed = True
    if year and not rec.get("built_year"):
        rec["built_year"] = year
        changed = True
    return changed


def save_progress(hh_data, miss_data, today):
    """산출물과 응답없음 기록을 함께 저장. households.json 저장 성공 여부를 돌려준다.

    두 파일이 같은 시점을 가리켜야 한다. 한쪽만 저장하면 다음 실행이 이미 채운 단지를
    다시 부르거나(misses만 저장), 대장에 없는 지번을 다시 부른다(households만 저장).
    """
    stamp = today.strftime("%Y-%m-%d")
    hh_data["as_of"] = stamp
    saved = L.save_json_safe(HOUSEHOLDS_JSON, hh_data)
    miss_data["as_of"] = stamp
    os.makedirs(DATA_DIR, exist_ok=True)
    L.save_json_safe(MISSES_JSON, miss_data)
    return saved


def main():
    global DEADLINE
    service_key = L.key(L.DATA_GO_KEYS)
    if not service_key:
        print("[대장] data.go.kr 키 없음 — 건너뜀", file=sys.stderr)
        return
    addr_all = L.load_json(COMPLEX_ADDR_JSON, default=None) or {}
    addr_map = addr_all.get("map") or {}
    if not addr_map:
        print("[대장] complex_addr.json 없음/비어 있음 — collect_transactions.py를 "
              "먼저 실행해야 조회키가 생긴다", file=sys.stderr)
        return

    hh_data = L.load_json(HOUSEHOLDS_JSON, default=None) or {"map": {}}
    hh_map = hh_data.setdefault("map", {})
    miss_data = L.load_json(MISSES_JSON, default=None) or {}
    misses = miss_data.setdefault("map", {})
    if (miss_data.get("_meta") or {}).get("rule") != LOOKUP_RULE:
        misses.clear()
    miss_data["_meta"] = {
        "note": "'지역키|단지명' → 마지막으로 건축물대장에서 아무것도 못 받은 날. "
                f"{MISS_RECHECK_DAYS}일 지나면 다시 조회한다. 대장 미등재 지번을 매 "
                "실행 다시 부르지 않기 위한 것으로, 사이트로 배포되지 않는다.",
        "recheck_days": MISS_RECHECK_DAYS,
        "rule": LOOKUP_RULE,
    }
    today = dt.date.today()
    deals, need, years = deal_facts()
    curated = curated_filled((L.load_json(APARTMENTS_JSON, default=None) or {}).get("apartments") or [], need)
    # 이름이 같은 단지가 여러 동에 있으면 동별 칸(by_dong)에 따로 담는다.
    by_dong = hh_data.setdefault("by_dong", {})
    order = {}
    for store, addrs, known in ((hh_map, addr_map, curated), (by_dong, addr_all.get("by_dong") or {}, ())):
        for name, keys in targets(addrs, store, misses, today, known, deals or None, need):
            order[name] = (store, keys)
    todo = sorted(order.items(), key=lambda x: -deals[x[0]])
    filled_before = sum(1 for v in hh_map.values() if v.get("households"))
    print(f"[대장] 조회키 {len(addr_map):,}개 · 세대수 기보유 "
          f"{filled_before:,}(원장) + {len(curated):,}(큐레이션)개 · "
          f"이번 대상 {len(todo):,}개 (최근 응답없음 건너뜀 {len(misses):,})")
    if not todo:
        print("보강할 단지 없음 — 저장 생략")
        return

    deadline = DEADLINE = L.deadline_from_env()
    how = collections.Counter()
    dong = DongRecaps(service_key, lot_owners(addr_map, addr_all.get("by_dong") or {}))
    stat = {"hh": 0, "year": 0, "empty": 0, "fail": 0, "reject": 0}
    since_save = 0
    def ask(item):
        """네트워크만 맡는다. 자료 쓰기는 메인 스레드가 한다."""
        name = item[0]
        try:
            return item, fetch_complex(item[1][1], service_key, name.split("|")[1], years.get(name),
                                       need.get(name, 1), dong), None
        except Exception as e:  # noqa: BLE001 — 사유는 아래에서 가른다
            return item, None, e

    stopped = False
    retry = []      # 연결이 끊긴 단지는 맨 뒤에서 한 번 더 부른다
    again = False
    with ThreadPoolExecutor(WORKERS) as pool:
        i = 0
        while i < len(todo) or (retry and not again):
            if i >= len(todo):
                todo, retry, again, i = retry, [], True, 0
            # 한 묶음은 최악의 경우 재시도까지 3분쯤 걸린다. 그만큼 남기고 멈춘다.
            if stopped or L.out_of_time(deadline, margin_sec=180):
                print(f"시간 예산 소진 — 세대수 {stat['hh']:,}개 확보 후 중단. "
                      f"남은 단지는 다음 실행에서 이어서 수집")
                break
            for (name, (store, _keys)), got, err in pool.map(ask, todo[i:i + WORKERS * 2]):
                if isinstance(err, L.AuthError):
                    if not stopped:
                        print(f"‼ 권한 오류 — data.go.kr에서 '국토교통부_건축HUB_건축물대장정보 서비스'를 "
                              f"활용신청·승인했는지 확인하라 ({err})", file=sys.stderr)
                    stopped = True
                    continue
                if err and not again:
                    retry.append((name, (store, _keys)))
                    continue
                if err:
                    stat["fail"] += 1
                    if stat["fail"] <= 3:
                        print(f"  ! {name} 실패: {err}", file=sys.stderr)
                    continue
                households, src, year = got
                if year and years.get(name) and abs(year - years[name]) > 5:
                    year = None     # 같은 지번에 남은 옛 건물의 준공연도다
                if households and not plausible(households):
                    # 조회키가 어긋나 다른 지번이 붙은 경우. 값을 버리고 미상으로 남긴다.
                    stat["reject"] += 1
                    if stat["reject"] <= 3:
                        print(f"  ! {name} 세대수 {households:,} — 상한 초과로 버림", file=sys.stderr)
                    households, src = 0, ""
                if not (households or year):
                    stat["empty"] += 1
                    misses[name] = today.strftime("%Y-%m-%d")
                    continue
                if apply_result(store, name, households, src, year, need.get(name, 0)):
                    stat["hh"] += bool(households)
                    how[src or "연도만"] += 1
                    stat["year"] += bool(year)
                    since_save += 1
                if households:
                    misses.pop(name, None)
                else:
                    misses[name] = today.strftime("%Y-%m-%d")   # 연도만 있는 대장을 매일 다시 부르지 않는다
            i += WORKERS * 2
            if since_save >= SAVE_EVERY and save_progress(hh_data, miss_data, today):
                since_save = 0
    stat["fail"] += len(retry)      # 시간이 모자라 다시 부르지 못한 단지

    filled_after = sum(1 for v in hh_map.values() if v.get("households"))
    print(f"[대장] 이번 실행 세대수 {stat['hh']:,}개 · 준공연도 {stat['year']:,}개 · "
          f"대장에 없음 {stat['empty']:,} · 상한초과 버림 {stat['reject']:,} · "
          f"실패 {stat['fail']:,} · 누적 세대수 {filled_after:,}개")
    print("[대장] 출처: " + " · ".join(f"{k} {n:,}" for k, n in how.most_common()))

    # 응답없음 기록은 값이 안 붙어도 저장해야 한다 — 저장하지 않으면 다음 실행이 대장에
    # 없는 같은 지번을 또 부르고, 예산이 그쪽에만 쓰인다.
    if stat["hh"] or stat["year"] or stat["empty"] or how:
        save_progress(hh_data, miss_data, today)
    else:
        print("변경 없음 — 저장 생략")


if __name__ == "__main__":
    main()
