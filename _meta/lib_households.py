#!/usr/bin/env python3
"""세대수 바로잡기. 공동주택 공시 대상 명부(한국부동산원 단지 식별정보)의 단지별 세대수를 기준으로 삼는다.

households.json 의 값은 세 가지로 어긋난다.
  1) 대장 총괄표제부가 겹쳐 실려 2배, 3배로 더해진 값(수지삼성2차 840 = 420×2)
  2) 이름이나 지번이 비슷한 다른 단지, 또는 일부 동의 값(신반포2차 112, 실제 1,572)
  3) 한 대지를 나눈 단지마다 붙은 전체 합계(올림픽선수기자촌1단지 5,540). 이것은 틀린 값이 아니다.

명부는 나뉜 단지의 세대수를 따로 싣고 이름도 실거래 신고명과 같게 적는다. 공공임대는 공시 대상이
아니라 빠져 있어, 임대가 섞인 단지는 명부가 더 작다(남산타운 3,116, 임대 포함 5,150).
"""
import itertools
import json
import os
import re

NEAR = 0.03          # 같은 값으로 보는 차이. 시점 차이로 몇 세대가 다르다.
RENTAL = 1.35        # 나뉜 단지들의 합보다 임대만큼 더 클 수 있는 한도
LEDGER_RENTAL = 2.0  # 같은 지번의 대장 값이면 임대가 절반까지 섞인 것으로 본다
RENTAL_SINCE = 1989  # 공공임대가 아파트 단지에 섞이기 시작한 해
MIXED = 100          # 차이가 옆 단지 세대수와 같으면 섞인 값으로 본다. 작은 수는 우연히 같을 수 있다.


def near(a, b):
    return bool(a and b) and abs(a - b) <= NEAR * b


def plain(name):
    return re.sub(r"아파트$", "", re.sub(r"[\s·]", "", str(name or "")).upper())


def family(name):
    """한 단지를 나눠 적은 이름들을 묶는다. 괄호와 끝의 단지 번호, 동 범위를 뗀다. 차수는 다른 단지라 남긴다."""
    out = re.sub(r"\([^)]*\)", "", plain(name))
    return re.sub(r"(제?\d+단지|\d+동[~∼-]\d+동|[\dA-Z-]+(BL|블[럭록])|[가-힣]블[럭록])$", "", out)


def numbered(name):
    """단지 번호나 동 번호, 고층·저층만 뗀 이름. '효자촌(대우)'처럼 시공사로 나뉜 이름은 그대로 둔다."""
    return family(re.sub(r"\((?=[^)]*(\d|고층|저층))[^)]*\)", "", plain(name)).replace("(", "<"))


def repeated(households, base):
    """겹쳐 더해진 값인가. 정확히 2배 이상의 배수일 때만."""
    return bool(base) and households >= 2 * base and households % base == 0


def decide(households, me, lot, kin, others=(), built=0, ledger=False, elsewhere=False):
    """(규모, 묶인 줄들, 까닭). 규모는 한 대지나 한 이름으로 묶인 전체이고, 묶음이 없으면 이 단지의 세대수다.

    줄은 (지번, 이름, 세대수, 준공연도). me 이 단지, lot 같은 지번의 줄, kin 같은 이름 계열의 줄(둘 다 me 포함),
    others 같은 법정동의 모든 줄. ledger 지금 값이 이 지번의 대장에서 왔는가, elsewhere 같은 시·군·구에
    세대수가 똑같은 다른 단지가 있는가.
    """
    own = me[2]
    size = lambda rows: sum(r[2] for r in rows)
    mixed = lambda base, rows: (households or 0) - base >= MIXED and any(
        r[2] == households - base for r in others if r not in rows)
    groups = [g for g in (lot, kin) if len(g) > 1]
    if households and not near(households, own) and households > own:
        for g in groups:
            if near(households, size(g)):
                return households, g, "전체"
        rest = [r for r in kin if r != me]
        for n in range(1, len(rest)) if len(rest) <= 8 else ():
            for part in itertools.combinations(rest, n):
                if own + size(part) == households:
                    return households, [me, *part], "전체"
        for g in groups:
            if repeated(households, size(g)):
                return size(g), g, "겹침"
            if size(g) < households <= RENTAL * size(g):
                return (size(g), g, "옆 단지 섞임") if ledger and mixed(size(g), g) else (households, g, "전체")
    if not households:
        return own, [], "빈칸"
    if near(households, own):
        return households, [], "일치"
    # 값이 틀렸는데 한 지번을 번호로만 나눠 적은 단지면 그 지번 전체가 한 단지다.
    if len(lot) > 1 and len({numbered(r[1]) for r in lot}) == 1:
        return size(lot), lot, "전체로 맞춤"
    if households < own:
        return own, [], "작음"
    if repeated(households, own):
        return own, [], "겹침"
    if mixed(own, [me]):
        return own, [], "옆 단지 섞임"
    if len(lot) == 1 and not elsewhere and built >= RENTAL_SINCE and households <= own * (LEDGER_RENTAL if ledger else RENTAL):
        return households, [], "임대 포함"
    return own, [], "다른 값"


def by_name(fixes):
    """{지역|단지: 이 단지의 세대수}. 동을 모르는 화면용이라, 여러 동에 같은 이름이 있으면 뺀다."""
    out, seen = {}, set()
    for key, fix in (fixes or {}).items():
        base = key.rsplit("|", 1)[0]
        if base in seen:
            out.pop(base, None)
        else:
            out[base] = fix[-1]
        seen.add(base)
    return out


def load(path=None):
    """교정표 {지역|단지|동: [규모] 또는 [규모, 이 단지]}. 없으면 빈 표(build_household_registry.py)."""
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "household_registry.json")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)["map"]


def apply(rec, fixes, region):
    """단지 레코드의 세대수를 바로잡는다. hh 는 전체 규모, 나뉜 단지면 ho 에 이 단지의 세대수를 둔다."""
    fix = (fixes or {}).get(f"{region}|{rec['n']}|{rec['d']}")
    if fix:
        rec["hh"] = fix[0]
        if len(fix) > 1:
            rec["ho"] = fix[1]
    return rec
