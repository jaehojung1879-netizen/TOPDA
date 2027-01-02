#!/usr/bin/env python3
"""단지 리포트·단지 비교·시장 흐름 화면용 조각 데이터 → site/assets/cx/

■ 왜 따로 만드나

  단지 한 곳을 보여주려고 finder_index(8MB)·households(7MB)·official_price(3MB)를 전부
  받게 할 수는 없다. 시·군·구 하나만 받으면 되도록 79개로 쪼개고, 이름 검색용 색인과
  지역 흐름 요약을 따로 둔다.

    cx/manifest.json     지역키 → 파일명, 기준일, 집계 기간
    cx/{slug}.{hash}.json  시·군·구 하나의 단지 전체(거래·세대수·학교·역·공시가격)
    cx/index.{hash}.json   단지명 검색 색인(이름·동·대표 면적 시세만)
    cx/flow.{hash}.json    시·군·구별 거래량·84㎡ 중앙값·가격지수
    cx/budget.{hash}.json  홈의 '예산 안 단지 수'용. 지역별 최저 시세 숫자만 담는다
    cx/finder.{hash}.json  맞춤 내집 찾기용. 조건·점수에 쓰는 값만 열 단위로 담는다
    data/rent/ 가 있으면(collect_rents.py) 단지에 최근 전세 j 를 붙인다. 없으면 키를 넣지 않는다.
    cx/history.{hash}.json 시·군·구별 장기 가격지수(market_history.json 이 있을 때만)

■ 지키는 것

  · 해제 신고 거래는 시세·거래량에 넣지 않고 x 에만 싣는다.
  · 같은 시·군·구에 이름이 같은 단지가 동을 달리해 있으면 나눈다(2026-12 실측 305쌍).
    finder_index 는 '지역|이름'으로 묶어 '화성 한신' 같은 단지의 거래가 섞인다. 이때
    세대수·학교는 주소의 동이 맞는 쪽에만 붙이고, 공시가격은 어느 단지 값인지 알 수 없어
    아예 붙이지 않는다.
  · 대표 시세 = 같은 전용면적의 최근 12개월 유효 거래 중 **최근 3건의 중앙값**.
    같은 규칙이 site/assets/complex.js 의 repPrice 에도 있다. 두 값이 어긋나면
    scripts/check_complex_report.mjs 가 막는다.
  · 구 이름이 여러 도시에 겹치면(중구·서구·남구·강서구 등) R-ONE 통계표에서 어느 도시
    값인지 구분되지 않는다. 지수를 붙이지 않는다.
  · 값이 없으면 키를 넣지 않는다. 추정으로 채우지 않는다.

산출물은 커밋하지 않는다(.gitignore). 배포(deploy-pages.yml)가 매번 만든다.

사용법
  python build_complex_shards.py
"""
import collections
import datetime as dt
import hashlib
import json
import math
import os
import shutil
import statistics

from collect_apartments import estimate_commute  # 통근 추정식은 한 곳에만 둔다

import lib_amenity
import lib_households as HH
import lib_redevelopment
import lib_school
import lib_slug
from build_tx_shards import dump, window_of
from collect_rents import load_store
from collect_transactions import building_base_name

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.abspath(os.path.join(HERE, "..", "site", "assets"))
OUT_DIR = os.path.join(ASSETS, "cx")
SCHOOLS = os.path.join(HERE, "..", "data", "schools.json")
AMENITIES = os.path.join(HERE, "..", "data", "amenities.json")
REDEV = os.path.join(HERE, "..", "data", "redevelopment.json")
ADDR = os.path.join(HERE, "..", "site", "assets", "complex_addr.json")

# 여러 광역시에 같은 이름의 구가 있어 R-ONE 이름만으로 도시를 가릴 수 없다.
AMBIGUOUS_GU = {"중구", "동구", "서구", "남구", "북구", "강서구"}
MAX_CANCELED = 8
RENT_AREA_MAX = 400    # 전용면적 오입력(78,666㎡ 같은 신고)을 거른다
RENT_LOW = 0.5         # 같은 단지의 다른 전세보다 ㎡당 이 비율 아래면 시세로 보지 않는다
RENT_LONE_LOW = 0.4    # 견줄 계약이 없는 단지는 전세가율이 지역 중앙값의 이 비율 아래일 때
CAPPED_LOW = 0.85      # 끝자리가 남는 보증금이 같은 단지의 일반 전세보다 이 비율 아래면 임대주택 계약으로 본다
CAPPED_LONE = 0.6      # 되풀이되지 않는 한 건은 더 뚜렷하게 쌀 때만
CAPPED_MANY = 5        # 같은 보증금이 이만큼 되풀이되면 견줄 값이 없거나 조금만 싸도 임대주택 계약으로 본다
CAPPED_MANY_LOW = 0.95
REBUILD_AGE = 30       # 조례로 정하는 재건축 노후 연한(20~30년)의 상한
REBUILD_LOW = 0.75     # 전세가율이 지역 중앙값의 이 비율 아래면 매매가에 재건축 기대가 섞였다고 본다
LOW_RENT = 0.6         # 재건축 추정이 아닌데 전세가율이 지역 중앙값의 이 비율 아래면 '저가 계약'으로 표시한다
JEONSE_KEEP = 3   # 면적마다 싣는 최근 전세 수. 시세가 최근 3건 중앙값이라 그 이상은 쓰지 않는다
WIDE = ("전국", "수도권", "서울", "경기", "인천", "부산", "대구", "대전", "울산", "세종")


def load(name, default=None):
    path = os.path.join(ASSETS, name)
    if not os.path.exists(path):
        return default if default is not None else {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def area_key(area):
    """면적 묶음 키. JS Math.round 와 같은 반올림(.5 는 올림)을 쓴다."""
    return int(math.floor(area + 0.5))


def rep_price(deals):
    """최근 3건 중앙값. deals 는 최신순 [ymd, 면적, 가격, 층]."""
    last = [d[2] for d in deals[:3]]
    return math.floor(statistics.median(last) + 0.5) if last else None


def nominal(area):
    """면적 통칭. complex.js nominal 과 같다(84.9~85.0㎡ → 84, 59.9~60.0㎡ → 59)."""
    r = round(area, 1)
    return {85: 84, 60: 59}.get(r, math.floor(r))


def main_area(deals):
    """대표 면적 = 거래가 가장 많은 묶음. 같으면 넓은 쪽."""
    groups = collections.defaultdict(list)
    for d in deals:
        groups[area_key(d[1])].append(d)
    key = max(groups, key=lambda k: (len(groups[k]), k))
    return key, groups[key]


def month_index(ymd):
    return ymd // 10000 * 12 + ymd // 100 % 100


def jeonse_ratio_of(rec):
    """대표 면적의 전세가율(%). 그 면적에 전세가 없으면 0."""
    sale, rent = jeonse_pairs(rec).get(main_area(rec["t"])[0]) or (0, 0)
    return round(rent / sale * 100, 1) if sale and rent else 0


def amenity_cols(am):
    """[1km 학원, 500m 의원·약국, 유흥·숙박 비중(%), 1만㎡ 공원까지 m]. 좌표가 없으면 -1, 3km 안에 공원이 없으면 9999."""
    if not am:
        return -1, -1, -1, -1
    # 가게가 몇 곳 없는 동네에서 비중이 튀지 않게 분모에 10을 더한다
    return am["a"], am["c"], int(am["n"] / (am["s"] + am["n"] + 10) * 100 + 0.5), am["p"][1] if "p" in am else 9999


def finder_row(ri, rec, latest):
    """맞춤 내집 찾기 한 줄. 열 이름은 FINDER_COLS.

    면적별 [전용㎡, 가격, 최근 거래일]. 가격은 리포트와 같은 최근 3건 중앙값이다. 면적을 정수로
    반올림하면 84.9㎡가 85가 되어 60~85㎡ 조건에서 빠지므로 소수 첫째 자리를 남긴다. 월별 흐름은 점수(추세·변동계수)에만
    쓰이고 두 식 모두 배율에 영향을 받지 않으므로, 평균을 1000으로 맞춘 정수로 줄인다. 최근 12개월을
    오래된 달부터 담고 거래가 없는 달은 0이다.
    """
    groups = collections.defaultdict(list)
    by_month = collections.defaultdict(list)
    for d in rec["t"]:
        groups[area_key(d[1])].append(d)
    units = []
    for k in sorted(groups):
        units += [math.floor(statistics.median(d[1] for d in groups[k]) * 10 + 0.5) / 10, rep_price(groups[k]), groups[k][0][0]]
    # 어느 면적이 거래됐는지에 흔들리지 않게 거래마다 그 면적의 1년 중앙값으로 나눈다.
    for g in groups.values():
        mid = statistics.median(d[2] for d in g)
        for d in g:
            by_month[month_index(d[0])].append(d[2] / mid)
    end = month_index(int(latest.strftime("%y%m%d")))
    flow = [sum(by_month[m]) / len(by_month[m]) if by_month.get(m) else 0 for m in range(end - 11, end + 1)]
    mean = sum(flow) / max(1, sum(1 for v in flow if v)) or 1
    cut = int((latest - dt.timedelta(days=180)).strftime("%y%m%d"))
    sw, el = rec.get("sw") or [0, 0], rec.get("el") or [0, 0]
    return [ri, rec["n"], rec.get("dn") or 0, rec["d"], rec.get("s", 0), rec.get("by") or 0, rec.get("hh") or 0,
            round(rec["la"], 5) if rec.get("la") else 0, round(rec["ln"], 5) if rec.get("ln") else 0,
            sw[0], sw[1], el[0], el[1], sum(1 for d in rec["t"] if d[0] >= cut),
            units, [round(v / mean * 1000) for v in flow],
            0 if rec.get("bl") in (None, "기타") else rec["bl"], rec.get("pk") or 0, rec.get("cm_fixed") or 0,
            jeonse_ratio_of(rec), (rec.get("sc") or {}).get("i", 0), *amenity_cols(rec.get("am")), rec.get("ho") or 0]


FINDER_COLS = ["r", "n", "dn", "d", "s", "by", "hh", "la", "ln", "sw", "swm", "el", "elm", "r6",
               "u", "ph", "bl", "pk", "cm", "jr", "sc", "ac", "cl", "nr", "pm", "ho"]


def pack_history(history, order, others):
    """market_history.json → 화면에 쓰는 지역만. 이름이 겹치는 구는 뺀다."""
    regions = history.get("regions") or {}
    if not regions:
        return None
    keys = {rk: regions.get(rk.split(" ")[-1].replace("세종시", "세종"))
            for rk in order if rk.split(" ")[-1] not in AMBIGUOUS_GU}
    keys.update({f"w:{k}": regions.get(k) for k in [*WIDE, *others]})
    return {"start": history["start"], "end": history["end"], "regions": {k: v for k, v in keys.items() if v}}


def index_high(row, start):
    """매매지수의 최고점 [월, 값, 지금 값]. 값이 같으면 최근 달을 쓴다."""
    values = [(v, i) for i, v in enumerate(row["s"]) if v is not None]
    top, i = max(values)
    m = int(start[:4]) * 12 + int(start[5:7]) - 1 + i
    return [f"{m // 12}-{m % 12 + 1:02d}", top, values[-1][0]]


def drop_far_locations(regions, limit_km=4):
    """주소 없이 이름만으로 좌표를 찾은 단지가 같은 동에서 멀리 떨어져 있으면 위치를 뺀다.

    흔한 이름(대우·두산·현대)이 다른 도시의 단지로 잡힌 경우다. 2026-12 실측 16곳, 가장 먼 것은
    330km. 역·학교·통근도 그 좌표에서 나온 값이라 함께 뺀다. 송도처럼 넓은 동(3.6km)은 걸리지 않는다.
    """
    dropped = []
    for rk, rows in regions.items():
        dongs = collections.defaultdict(list)
        for r in rows:
            if r.get("la") and r.get("ln"):
                dongs[r["d"]].append(r)
        for group in dongs.values():
            spots = {id(r): (r["la"], r["ln"]) for r in group}
            for r in group:
                peers = [spots[id(x)] for x in group if x is not r]
                if r.get("ad") or len(peers) < 2:
                    continue
                far = math.hypot((r["la"] - statistics.median(p[0] for p in peers)) * 111,
                                 (r["ln"] - statistics.median(p[1] for p in peers)) * 88.8)
                if far > limit_km:
                    dropped.append(f"{rk} {r['d']} {r['n']} {far:.0f}km")
                    for k in ("la", "ln", "sw", "el", "cm", "cm_fixed"):
                        r.pop(k, None)
    return dropped


def plain_name(name):
    """이름 비교용. 띄어쓰기·괄호·기호와 끝의 '아파트'를 뺀다."""
    s = "".join(ch for ch in name.lower() if ch.isalnum())
    return s[:-3] if s.endswith("아파트") and len(s) > 5 else s


def attach_rents(regions, store):
    """단지에 최근 신규 전세 j = [[YYMMDD, 전용㎡, 보증금(만원), 층]] 를 붙인다. (전세 수, 이어진 수)

    같은 시·군·구, 같은 동 안에서 이름이 같을 때만 잇는다. 띄어쓰기만 다른 이름도 잇되, 그 이름이
    동 안에서 한 단지를 가리킬 때로 한정한다. 어느 단지인지 모르는 계약은 버린다.
    """
    total = hit = 0
    for rk, months in store.items():
        rows = regions.get(rk) or []
        exact, loose = {}, collections.defaultdict(list)
        for r in rows:
            exact[(r["d"], r["n"])] = r
            loose[(r["d"], plain_name(r["n"]))].append(r)
        found = collections.defaultdict(list)
        for month in months.values():
            for name, dong, area, day, deposit, floor in month.get("j") or []:
                total += 1
                rec = exact.get((dong, name))
                if rec is None:
                    names = [plain_name(name)] + ([plain_name(building_base_name(name))] if building_base_name(name) else [])
                    rec = next((loose[(dong, x)][0] for x in names if len(loose.get((dong, x), ())) == 1), None)
                if rec is not None:
                    hit += 1
                    found[id(rec)].append([day, area, deposit, floor or None])
        for r in rows:
            deals = sorted(found.get(id(r), ()), key=lambda d: (-d[0], d[1], d[2], d[3] or 0))
            if deals:
                r["j"] = deals
    return total, hit


def capped_deposit(v):
    """시장에서 잘 나오지 않는 보증금인가. 일반 전세는 100만원 단위로 떨어지고, 임대주택은 49,920만원처럼 남는다.

    5% 올린 재계약(45,000 → 47,250)도 끝자리가 남는다. 500만원 단위 금액의 1.05배는 임대주택으로 보지 않는다.
    """
    return v % 100 != 0 and not (round(v / 1.05) % 500 == 0 and abs(round(v / 1.05) * 1.05 - v) < 1)


def drop_capped_rents(regions):
    """공공임대·장기전세처럼 정해진 보증금으로 맺은 계약을 뺀다. {(지역, 동, 단지): 뺀 건수}

    분양과 임대가 섞인 단지(마곡엠밸리 등)는 이런 계약이 일반 전세보다 많아 최근 3건 중앙값이 통째로 임대 보증금이 된다.
    자격이 있어야 들어갈 수 있는 금액이므로 전세 시세가 아니다. 유형을 알려 주는 항목이 없어 금액으로 가려낸다.
      · 끝자리가 남는 같은 보증금이 2건 이상 되풀이되고, 같은 단지의 일반 전세(없으면 지역 전세가율)보다 15% 넘게 싸다
      · 견줄 일반 전세가 없어도 같은 금액이 5건 이상이면 뺀다. 견줄 값이 있으면 5% 넘게 쌀 때만
      · 되풀이되지 않는 한 건은 40% 넘게 쌀 때만
    보증보험 한도(공시가격의 126%)에 맞춘 소형 단지도 끝자리가 남지만 일반 전세보다 싸지 않아 남는다.
    """
    dropped = {}
    for rk, rows in regions.items():
        sale = {}
        for r in rows:
            if r.get("j"):
                g = collections.defaultdict(list)
                for d in r["t"]:
                    g[area_key(d[1])].append(d)
                sale[id(r)] = {k: rep_price(v) for k, v in g.items()}
        ratios = [d[2] / sale[id(r)][area_key(d[1])] for r in rows for d in r.get("j") or []
                  if area_key(d[1]) in sale[id(r)] and not capped_deposit(d[2])]
        usual = statistics.median(ratios) if ratios else None
        for r in rows:
            deals = r.get("j")
            if not deals or not any(capped_deposit(d[2]) for d in deals):
                continue
            plain = [d for d in deals if d[2] % 500 == 0]

            def times(d):
                """일반 전세와 견준 배수. 같은 면적 → 같은 단지 → 지역 전세가율 순서로 견줄 값을 찾는다."""
                peers = [x for x in plain if area_key(x[1]) == area_key(d[1])] or plain
                if peers:
                    return d[2] / d[1] / statistics.median(x[2] / x[1] for x in peers)
                price = sale[id(r)].get(area_key(d[1]))
                return d[2] / price / usual if price and usual else None

            same = collections.Counter(d[2] for d in deals if capped_deposit(d[2]))
            out, mixed = [], False
            for d in deals:
                n, t = same.get(d[2], 0), times(d) if capped_deposit(d[2]) else None
                if n >= CAPPED_MANY and (t is None or t < CAPPED_MANY_LOW) or n >= 2 and t is not None and t < CAPPED_LOW:
                    mixed = True
                    out.append(d)
                elif n and t is not None and t < CAPPED_LONE:
                    out.append(d)
            if mixed:
                # 임대가 섞인 것이 확인된 단지에서는 한 건뿐이거나 100만원 단위인 임대 보증금(62,400만원)도 뺀다.
                out += [d for d in deals if d not in out and d[2] % 500 != 0 and (times(d) or 1) < CAPPED_LOW]
            if out:
                dropped[(rk, r["d"], r["n"])] = len(out)
                if mixed:
                    r["jp"] = len(out)
                r["j"] = [d for d in deals if d not in out]
                if not r["j"]:
                    del r["j"]
    return dropped


def mark_caution(regions, year):
    """전세가율이 지역보다 크게 낮아 그대로 믿기 어려운 곳에 표시한다. (재건축 추정 단지 수, 저가 계약 면적 수)

      · rb = 1: 준공 30년이 넘고 전세가율이 지역 중앙값의 75% 이하인 면적이 있다. 매매가에 재건축 기대가 섞였을 가능성이
        크다. 정비구역 지정 현황이 아니라 연식과 가격으로 추정한 것이다.
      · lo = [면적 묶음]: 그 밖에 전세가율이 지역 중앙값의 60%에 못 미치는 면적. 임대주택이나 가족 간 계약이 남았을 수 있다.
    """
    old = low = 0
    for rows in regions.values():
        pairs = {id(r): {k: rent / price for k, (price, rent) in jeonse_pairs(r).items()} for r in rows if r.get("j")}
        ratios = [v for vs in pairs.values() for v in vs.values()]
        if not ratios:
            continue
        usual = statistics.median(ratios)
        for r in rows:
            mine = pairs.get(id(r), {})
            if r.get("by") and year - r["by"] >= REBUILD_AGE and any(v <= usual * REBUILD_LOW for v in mine.values()):
                r["rb"] = 1
                old += 1
                continue
            cheap = sorted(k for k, v in mine.items() if v < usual * LOW_RENT)
            if cheap:
                r["lo"] = cheap
                low += len(cheap)
    return old, low


def prune_rents(regions):
    """시세로 볼 수 없는 전세를 빼고 면적마다 최근 JEONSE_KEEP 건만 남긴다. (뺀 수)

    공공임대·가족 간 계약·오입력이 섞이면 10억원짜리 집의 전세가 6,000만원으로 보인다.
      · 같은 단지의 다른 계약(같은 면적 2건 이상, 없으면 다른 면적까지)보다 ㎡당 절반 아래
      · 견줄 계약이 없으면 전세가율이 지역 중앙값의 40% 아래
      · 다른 계약의 두 배를 넘으면서 매매 시세보다도 비싼 것
    재건축 단지처럼 여러 건이 함께 낮으면 실제 시세이므로 남는다. 면적별 6개월 건수는 jn 에 적는다.
    """
    dropped = 0
    for rows in regions.values():
        lone = []
        for r in rows:
            deals = r.get("j")
            if not deals:
                continue
            sale = collections.defaultdict(list)
            for d in r["t"]:
                sale[area_key(d[1])].append(d)
            kept = []
            sane = [d for d in deals if d[1] <= RENT_AREA_MAX]
            for d in sane:
                # 자신까지 3건 이상의 중앙값이라야 튀는 값 하나가 기준을 흔들지 못한다.
                same = [x for x in sane if area_key(x[1]) == area_key(d[1])]
                peers = same if len(same) >= 3 else sane
                if len(peers) >= 3:
                    times = d[2] / d[1] / statistics.median(x[2] / x[1] for x in peers)
                    price = rep_price(sale.get(area_key(d[1])) or [])
                    if times < RENT_LOW or (times > 1 / RENT_LOW and price and d[2] > price):
                        continue
                kept.append(d)
            dropped += len(deals) - len(kept)
            r["j"] = kept
            if len(kept) <= 2:
                lone.append(r)
        ratios = [rent / price for r in rows if r.get("j") for price, rent in jeonse_pairs(r).values()]
        floor = statistics.median(ratios) * RENT_LONE_LOW if ratios else 0
        for r in lone:
            low = {k for k, (price, rent) in jeonse_pairs(r).items() if rent / price < floor}
            kept = [d for d in r["j"] if area_key(d[1]) not in low]
            dropped += len(r["j"]) - len(kept)
            r["j"] = kept
        for r in rows:
            by_area = collections.defaultdict(list)
            for d in r.pop("j", ()):
                by_area[area_key(d[1])].append(d)
            if by_area:
                r["j"] = [d for k in sorted(by_area) for d in by_area[k][:JEONSE_KEEP]]
                r["jn"] = {k: len(v) for k, v in by_area.items()}
    return dropped


def jeonse_row(rec):
    """전세 찾기 한 줄: 면적마다 [전용㎡, 전세 시세, 최근 계약일, 6개월 건수, 매매 면적 순번(없으면 -1)]. 전세가 없으면 0.

    순번은 finder_row 의 u 에서 그 면적이 몇 번째인지다. 전용면적을 반올림해 실으므로 면적으로 다시 맞추면 어긋날 수 있다.
    """
    groups = collections.defaultdict(list)
    for d in rec.get("j") or []:
        groups[area_key(d[1])].append(d)
    sale = sorted({area_key(d[1]) for d in rec["t"]})
    out = []
    for k in sorted(groups):
        g = groups[k]
        out += [math.floor(statistics.median(d[1] for d in g) * 10 + 0.5) / 10, rep_price(g), g[0][0], rec["jn"][k],
                sale.index(k) if k in sale else -1]
    return out or 0


def jeonse_pairs(rec):
    """매매와 전세가 모두 있는 면적의 {면적 묶음: (매매 시세, 전세 시세)}"""
    sale, rent = collections.defaultdict(list), collections.defaultdict(list)
    for d in rec["t"]:
        sale[area_key(d[1])].append(d)
    for d in rec.get("j") or []:
        rent[area_key(d[1])].append(d)
    return {k: (rep_price(sale[k]), rep_price(rent[k])) for k in rent if k in sale}


#: 시·군·구 가운데 일부 동만 규제지역인 곳. 이 지역은 동마다 나눠 담는다(rates.js regulatedAreas.partial).
SPLIT_BY_DONG = ("경기 화성시",)


def budget_rows(regions, order):
    """홈의 '예산 안 단지 수'용. 지역마다 전용 85㎡ 이하 평형 중 가장 싼 시세(백만원)를 단지별로 담는다.

    단지 이름은 없고 숫자만 있다. 오름차순으로 놓고 앞 값과의 차이만 실어 크기를 줄인다.
    화면은 그 지역 규정으로 구한 매수 가능 금액보다 작은 값이 몇 개인지 센다.
    """
    out = []
    for rk in order:
        parts = collections.defaultdict(list)
        for r in regions[rk]:
            groups = collections.defaultdict(list)
            for d in r["t"]:
                groups[area_key(d[1])].append(d)
            prices = [rep_price(g) for g in groups.values() if statistics.median(d[1] for d in g) <= 85]
            if prices:
                parts[r["d"] if rk in SPLIT_BY_DONG else ""].append(math.ceil(min(prices) / 100))
        for dong in sorted(parts):
            seq = sorted(parts[dong])
            out.append([rk, dong, [b - a for a, b in zip([0] + seq, seq)]])
    return out


def busy_rows(index, order):
    """홈의 '거래가 많은 단지'. index 는 거래가 많은 순으로 놓여 있다.
    청년주택처럼 원룸이 한꺼번에 신고된 단지가 윗자리를 차지하지 않도록 대표 면적 33㎡ 미만은 뺀다.
    면적은 통칭(84.9㎡ → 84)으로 적는다. [주소 키, 이름, 지역, 전용㎡, 시세(만원), 1년 거래 수]"""
    return [[order[r[0]] + "|" + r[1] + (f"|{r[3]}" if r[9] else ""), r[2] or r[1], f"{order[r[0]]} {r[3]}", r[10], r[7], r[8]]
            for r in [x for x in index if x[6] >= 33][:8]]


def write(name, obj):
    payload = dump(obj)
    fname = f"{name}.{hashlib.sha256(payload).hexdigest()[:8]}.json"
    with open(os.path.join(OUT_DIR, fname), "wb") as f:
        f.write(payload)
    return fname, len(payload)


def rone_series(regions, key):
    """지역키 → R-ONE 월간 지수. 이름이 겹치는 구는 None."""
    last = key.split(" ")[-1]
    if last == "세종시":
        last = "세종"
    if last in AMBIGUOUS_GU:
        return None
    return regions.get(last)


def group_complexes(deals, fixes=None):
    """거래를 단지별로 묶고 위치·세대수를 붙인다. {시·군·구: [단지]}. 실거래 조회 조각도 이것을 쓴다."""
    if fixes is None:
        fixes = HH.load()
    hh_file = load("households.json")
    households, hh_dong = hh_file.get("map") or {}, hh_file.get("by_dong") or {}
    official = load("official_price.json").get("map") or {}
    curated = {f'{a.get("region_key")}|{a["name"]}': a
               for a in load("apartments.json").get("apartments") or []}

    dongs = collections.defaultdict(set)
    grouped = collections.defaultdict(list)
    for d in deals:
        rk = d.get("region_key") or ""
        dong = (d.get("region") or "")[len(rk):].strip()
        if not rk or not d.get("price") or not d.get("area_m2"):
            continue
        dongs[(rk, d["apt"])].add(dong)
        grouped[(rk, d["apt"], dong)].append(d)

    regions = collections.defaultdict(list)
    for (rk, name, dong), items in grouped.items():
        split = len(dongs[(rk, name)]) > 1
        base = f"{rk}|{name}"
        row = lambda d: [int(d["date"].replace("-", "")[2:]), d["area_m2"], d["price"], d.get("floor")]
        valid = sorted((row(d) for d in items if not d.get("canceled")),
                       key=lambda r: (-r[0], r[1], r[2], r[3] or 0))
        canceled = sorted((row(d) for d in items if d.get("canceled")), reverse=True,
                          key=lambda r: (r[0], r[2]))
        rec = {"n": name, "d": dong, "t": valid}
        if split:
            rec["s"] = 1
        years = collections.Counter(d.get("build_year") for d in items if d.get("build_year"))
        if years:
            rec["by"] = years.most_common(1)[0][0]
        if canceled:
            rec["xc"] = len(canceled)
            rec["x"] = canceled

        hh = households.get(base) or {}
        cur = curated.get(base) or {}
        if split:
            tail = dong.split(" ")[-1]
            hh = hh if tail and tail in (hh.get("addr") or "").split(" ") else {}
            hh = {**hh, **(hh_dong.get(f"{base}|{dong}") or {})}
            cur = cur if (cur.get("region") or "").endswith(dong) and dong else {}
        pick = lambda k: hh.get(k) if hh.get(k) is not None else cur.get(k)
        shown = pick("display_name")
        if shown and shown != name:
            rec["dn"] = shown
        for src, dst in (("households", "hh"), ("lat", "la"), ("lng", "ln"), ("addr", "ad"),
                         ("parking_per_household", "pk"), ("mgmt_fee_per_pyeong", "mf"),
                         ("builder", "bl"), ("commute", "cm")):
            v = pick(src)
            if v not in (None, "", 0, {}):
                rec[dst] = v
        # 1년 거래 수나 최고 거래층보다 적은 세대수는 다른 건물 값이다(예: 15층 단지에 4세대). 모르는 것으로 둔다.
        if rec.get("hh") and rec["hh"] < max([len(valid)] + [r[3] or 0 for r in valid]):
            del rec["hh"]
        HH.apply(rec, fixes, rk)
        if rec.get("cm") and cur.get("id"):
            rec["cm_fixed"] = rec["cm"]
        # 수동 입력(id 있음)이 아니면 좌표로 다시 추정한다. 좌표가 고쳐진 뒤 남은 옛 값이 있다.
        if not (rec.get("cm") and cur.get("id")) and rec.get("la") and rec.get("ln"):
            commute = estimate_commute(rec["ln"], rec["la"])
            if commute:
                rec["cm"] = commute
        sub, el = pick("subway") or {}, pick("elementary") or {}
        if sub.get("station") and sub.get("distance_m") is not None:
            rec["sw"] = [sub["station"], sub["distance_m"]]
        if el.get("name") and el.get("distance_m") is not None:
            rec["el"] = [el["name"], el["distance_m"]]
        op = official.get(base)
        if op and not split and op.get("u"):
            rec["op"] = {"day": op.get("std_day"), "u": op["u"]}
        elif op and not split and op.get("med"):
            rec["op"] = {"day": op.get("std_day"), "med": op["med"]}
        regions[rk].append(rec)

    far = drop_far_locations(regions)
    if far:
        print(f"[위치 제외] {len(far)}곳: " + ", ".join(sorted(far)))
    return regions


def main():
    ledger = load("transactions.json")
    deals = ledger.get("deals") or []
    if not deals:
        print("! transactions.json 에 deals 가 없다 — 중단")
        return 1
    ratio = load("jeonse_ratio.json")
    ratio_map = {} if ratio.get("seed") else {r["key"]: r for r in ratio.get("regions") or []}
    market = load("market.json")
    rone = {r["key"]: r["series"] for r in market.get("regions") or []}

    window = window_of(deals)
    months = []
    y, m = int(window["from"][:4]), int(window["from"][5:7])
    while f"{y}-{m:02d}" <= window["to"]:
        months.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    regions = group_complexes(deals)
    every = [r for rows in regions.values() for r in rows]
    for label, path, lib in (("학군", SCHOOLS, lib_school), ("주변", AMENITIES, lib_amenity)):
        with open(path, encoding="utf-8") as f:
            print(f"[{label}] {lib.attach(every, json.load(f)):,}곳에 붙임")
    with open(REDEV, encoding="utf-8") as f:
        redev = json.load(f)
    with open(ADDR, encoding="utf-8") as f:
        print("[정비사업] {:,}개 단지를 {:,}개 구역에 이음".format(*lib_redevelopment.attach(regions, redev, json.load(f))))
    store = load_store()
    if store:
        rents, hit = attach_rents(regions, store)
        capped = drop_capped_rents(regions)
        print(f"[전세] 임대주택 보증금으로 보이는 {sum(capped.values()):,}건 제외({len(capped)}개 단지)")
        print(f"[전세] {len(store)}개 지역 신규 전세 {rents:,}건 중 {hit:,}건을 단지에 이음({hit / max(rents, 1):.0%}) · 시세로 볼 수 없는 {prune_rents(regions):,}건 제외")
        print("[전세] 재건축 추정 단지 {:,}곳 · 저가 계약 면적 {:,}개 표시".format(*mark_caution(regions, int(max(d.get("date") or "" for d in deals)[:4]))))

    shutil.rmtree(OUT_DIR, ignore_errors=True)
    os.makedirs(OUT_DIR)
    files, index, finder, leases, flow, order, total = {}, [], [], [], [], sorted(regions), 0
    # 전세 찾기 표시. rb·jp 는 줄 번호, lo 는 [줄 번호, 그 줄의 몇 번째 면적] 을 이어 붙인 것
    marks = {"rb": [], "jp": [], "lo": []}
    zones = []          # 정비사업 구역 안 단지: 찾기 목록의 [줄 번호, 재건축·재개발, 단계, 이주 시작월, 이주 종료월]
    latest = dt.date.fromisoformat(max(d.get("date") or "" for d in deals))
    for ri, rk in enumerate(order):
        rows = sorted(regions[rk], key=lambda r: (-len(r["t"]), r["n"], r["d"]))
        finder += [finder_row(ri, r, latest) for r in rows if r["t"]]
        for i, r in enumerate((r for r in rows if r["t"]), len(leases)):
            if r.get("rz"):
                zones.append([i, *r["rz"][:2], *r["rz"][3:]])
            if not r.get("j"):
                continue
            for key in ("rb", "jp"):
                if r.get(key):
                    marks[key].append(i)
            order_of = sorted({area_key(d[1]) for d in r["j"]})
            for k in r.get("lo") or []:
                marks["lo"] += [i, order_of.index(k)]
        leases += [jeonse_row(r) for r in rows if r["t"]]
        for r in rows:
            r.pop("cm_fixed", None)
            r.pop("jn", None)
            if "x" in r:
                r["x"] = r["x"][:MAX_CANCELED]
        fname, size = write("-".join(lib_slug.romanize(p) for p in rk.split(" ")), {"rk": rk, "complexes": rows})
        total += size
        files[rk] = fname
        vol = collections.Counter()
        xvol = 0
        per84 = collections.defaultdict(list)
        for r in rows:
            xvol += r.get("xc", 0)
            for t in r["t"]:
                mon = f"20{t[0] // 10000}-{t[0] // 100 % 100:02d}"
                vol[mon] += 1
                if 80 < t[1] <= 85:
                    per84[mon].append(t[2])
            if r["t"]:
                area, group = main_area(r["t"])
                index.append([ri, r["n"], r.get("dn") or 0, r["d"], r.get("by") or 0, r.get("hh") or 0,
                              area, rep_price(group), len(r["t"]), 1 if r.get("s") else 0,
                              nominal(statistics.median(d[1] for d in group))])
        recent = [p for mon in months[-3:] for p in per84.get(mon, [])]
        entry = {"k": rk, "n": len(rows), "v": [vol.get(mon, 0) for mon in months], "x": xvol}
        if len(recent) >= 5:
            entry["m84"] = int(statistics.median(recent))
            entry["c84"] = len(recent)
        series = rone_series(rone, rk)
        if series:
            entry["si"] = [s.get("sale_index") for s in series]
            entry["ji"] = [s.get("jeonse_index") for s in series]
            entry["im"] = series[0]["month"]
        jr = ratio_map.get(rk)
        # ratio_region 이 시·도 이름이면 그 구의 값이 아니라 도시 전체 값이다 — 순위에 쓰지 않는다.
        if jr and jr.get("ratio_region") == rk.split(" ")[-1].replace("세종시", "세종"):
            entry["jr"] = jr["jeonse_ratio"]
            if jr.get("jeonse_n") is None:
                entry["je"] = 1   # 전월세 실거래가 아니라 R-ONE 통계
        flow.append(entry)

    index.sort(key=lambda r: -r[8])
    index_file, index_size = write("index", {"regions": order, "rows": [r[:10] for r in index]})
    # 같은 종류의 값이 이어지면 gzip 이 더 잘 줄인다 — 단지별이 아니라 열별로 담는다.
    finder_file, finder_size = write("finder", {"regions": order, "n": len(finder), "rz": zones,
                                                "cols": {c: [r[i] for r in finder] for i, c in enumerate(FINDER_COLS)}})
    budget_file, budget_size = write("budget", {"rows": budget_rows(regions, order), "busy": busy_rows(index, order)})
    # 전세 찾기를 켤 때만 받는다. 줄 순서는 finder 와 같다.
    lease_file, lease_size = write("lease", {"n": len(leases), "u": leases, **marks}) if any(leases) else (None, 0)
    wide = {k: {"si": [s.get("sale_index") for s in rone[k]], "ji": [s.get("jeonse_index") for s in rone[k]],
                "im": rone[k][0]["month"]}
            for k in WIDE if k in rone}
    used = {rk.split(" ")[-1].replace("세종시", "세종") for rk in order}
    # 원장에 없는 도시(강릉·전주 등)도 지수는 볼 수 있게 남긴다. 여러 도시를 묶은 권역 이름과
    # 도시를 가릴 수 없는 구 이름은 뺀다.
    others = {k: {"si": [s.get("sale_index") for s in v], "ji": [s.get("jeonse_index") for s in v],
                  "im": v[0]["month"]}
              for k, v in rone.items()
              if k not in used and k not in wide and k not in AMBIGUOUS_GU
              and not k.endswith(("권", "지역", "광역시", "개도")) and k != "전남광주"}
    history = pack_history(load("market_history.json"), order, others)
    history_file = write("history", history)[0] if history else None
    if history:
        for entry in flow:
            row = history["regions"].get(entry["k"])
            if row:
                entry["hi"] = index_high(row, history["start"])
    flow_file, flow_size = write("flow", {"others": others, "months": months, "index_as_of": market.get("as_of"),
                                          **({"since": history["start"]} if history else {}),
                                          "regions": flow, "wide": wide})
    with open(os.path.join(OUT_DIR, "manifest.json"), "wb") as f:
        f.write(dump({
            "_readme": "단지 리포트용 시·군·구 조각. 생성: _meta/build_complex_shards.py",
            "updated": ledger.get("updated"),
            "latest_date": latest.isoformat(),
            "window": window,
            "source": (ledger.get("_meta") or {}).get("source"),
            "jeonse_as_of": ratio.get("as_of"),
            **({"rents": 1} if store else {}),
            "redev": {sido: [src["name"], src["as_of"]] for sido, src in redev["sources"].items()},
            "index": index_file, "flow": flow_file, "finder": finder_file, "budget": budget_file,
            **({"lease": lease_file} if lease_file else {}),
            **({"history": history_file} if history_file else {}), "files": files,
        }))
    biggest = max(os.path.getsize(os.path.join(OUT_DIR, f)) for f in files.values())
    print(f"[ok] 단지 {sum(len(v) for v in regions.values()):,}개 · 지역 {len(files)}개 · "
          f"조각 합계 {total / 1e6:.1f}MB(최대 {biggest / 1024:.0f}KB) · 색인 {index_size / 1024:.0f}KB · 찾기 {finder_size / 1024:.0f}KB · 전세 찾기 {lease_size / 1024:.0f}KB · "
          f"흐름 {flow_size / 1024:.0f}KB · 예산 {budget_size / 1024:.0f}KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
