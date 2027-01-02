#!/usr/bin/env python3
"""공동주택 단지 식별정보 → data/household_registry.json (세대수 교정표).

자료: 한국부동산원_공동주택 단지 식별정보_기본정보 (공공데이터포털 15106861, 해마다 9월, 이용 제한 없음)
사용: python3 -I _meta/build_household_registry.py <내려받은 CSV> <기준월 YYYY-MM>

원본은 30만 줄(40MB)이라 저장소에 두지 않는다. 지금 값과 다르거나 한 대지를 나눈 단지만 적는다.
값의 뜻과 고르는 규칙은 lib_households.py 에 있다.
"""
import collections
import csv
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_complex_shards as B  # noqa: E402
import lib_households as H  # noqa: E402

OUT = os.path.join(HERE, "..", "data", "household_registry.json")
SIDO = ("서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기")
LOT = re.compile(r"산?\s*(\d+)(?:-(\d+))?")


def place(address):
    """'경기도 고양덕양구 행신동 937-1' → (시도, 시, 법정동), (본번, 부번). 명부는 시와 구를 붙여 적는다."""
    t = re.sub(r"^(경기도) ([가-힣]{2})([가-힣]+구) ", r"\1 \2시 \3 ", re.sub(r"\s+", " ", address.strip())).split(" ")
    at = next((i for i in range(1, len(t)) if re.search(r"(동|가|리|읍|면|로)\d*$", t[i])), None)
    m = LOT.fullmatch(t[-1])
    if t[0][:2] not in SIDO or at is None or not m:
        return None, None
    dong = " ".join(x for x in t[at:] if not LOT.fullmatch(x))
    return (t[0][:2], t[1] if t[0][:2] == "경기" else "", dong), (m[1], m[2] or "0")


def read(path):
    """{지역: [(지번, 이름, 세대수, 준공연도)]} 아파트만. 같은 단지가 두 줄이면 한 번만 센다."""
    rows = collections.defaultdict(dict)
    with open(path, encoding="cp949", errors="replace", newline="") as f:
        for r in csv.DictReader(f):
            r = {k.strip(): (v or "").strip() for k, v in r.items()}
            if r["단지종류"] != "1":
                continue
            where, lot = place(r["주소"])
            if where and int(r["세대수"] or 0) > 0:
                rows[where][r["단지고유번호"]] = (lot, r["단지명_공시가격"], int(r["세대수"]), int(r["사용승인일"][:4] or 0))
    return {k: list(v.values()) for k, v in rows.items()}


def match(rec, lot, rows):
    """명부에서 이 단지의 줄. 이름이 같은 줄을 먼저, 없으면 그 지번에 하나뿐인 줄. 모르면 None."""
    named = [r for r in rows if H.plain(r[1]) == H.plain(rec["n"])]
    here = [r for r in rows if r[0] == lot]
    year = lambda r, gap=1: rec.get("by") and r[3] and abs(r[3] - rec["by"]) <= gap
    for hits in ([r for r in named if r[0] == lot], [r for r in named if year(r)] if not here else [],
                 [r for r in here if year(r)] if len(here) == 1 else []):
        if len(hits) == 1:
            return hits[0]
    return None


def fixes_of(regions, addrs, sources, registry):
    """{지역|단지|동: [규모] 또는 [규모, 이 단지]}, 까닭별 수, 사람이 볼 목록."""
    rows = []
    sizes = collections.defaultdict(collections.Counter)
    for rk, recs in regions.items():
        sido, city = rk[:2], rk.split(" ")[1] if rk.startswith("경기") else ""
        for rec in recs:
            base = f"{rk}|{rec['n']}"
            e = addrs["by_dong"].get(f"{base}|{rec['d']}") or addrs["map"].get(base) or {}
            lot = (str(int(e["bun"])), str(int(e["ji"]))) if str(e.get("bun") or "").isdigit() else None
            near_by = registry.get((sido, city, rec["d"])) or []
            hit = match(rec, lot, near_by)
            if not hit:
                continue
            sizes[rk][hit[2]] += 1
            rows.append({"rk": rk, "rec": rec, "hit": hit, "near": near_by,
                         "ledger": str(sources(rk, rec)).startswith(("recap.hhld", "address_alias:recap.hhld"))})
    groups = {}
    for r in rows:
        rec, me = r["rec"], r["hit"]
        r["lot"] = [x for x in r["near"] if x[0] == me[0]]
        kin = [x for x in r["near"] if H.family(x[1]) == H.family(me[1])]
        r["hh"], group, r["why"] = H.decide(rec.get("hh"), me, r["lot"], kin, r["near"], me[3],
                                            r["ledger"], sizes[r["rk"]][rec.get("hh")] > 0)
        # 명부가 1년 거래 수나 최고 거래층보다 작으면 믿지 않는다.
        if me[2] < max([len(rec["t"])] + [d[3] or 0 for d in rec["t"]]):
            r["hh"], r["why"] = None, "명부가 작음"
            continue
        for x in group:
            groups[(r["rk"], rec["d"], x)] = max(groups.get((r["rk"], rec["d"], x), 0), r["hh"])
    out, stat = {}, collections.Counter()
    for r in rows:
        rec, own = r["rec"], r["hit"][2]
        whole = groups.get((r["rk"], rec["d"], r["hit"]), 0)
        # 나뉜 단지 가운데 하나라도 전체 합계가 확인되면 나머지도 같은 규모로 맞춘다.
        if r["hh"] and whole > r["hh"]:
            r["hh"], r["why"] = whole, "전체로 맞춤"
        stat[r["why"]] += 1
        if not r["hh"]:
            continue
        split = whole and r["hh"] > own * (1 + H.NEAR)
        if r["hh"] != rec.get("hh") or split:
            out[f"{r['rk']}|{rec['n']}|{rec['d']}"] = [r["hh"], own] if split else [r["hh"]]
    return out, stat, rows


def main(path, as_of):
    deals = B.load("transactions.json")["deals"]
    hh = B.load("households.json")
    regions = B.group_complexes(deals, fixes={})
    addrs = B.load("complex_addr.json")
    source = lambda rk, rec: ((hh["by_dong"].get(f"{rk}|{rec['n']}|{rec['d']}") or hh["map"].get(f"{rk}|{rec['n']}") or {}).get("hh_src") or "")
    out, stat, rows = fixes_of(regions, {"map": addrs["map"], "by_dong": addrs.get("by_dong") or {}}, source, read(path))
    data = {"source": "한국부동산원 공동주택 단지 식별정보", "as_of": as_of,
            "url": "https://www.data.go.kr/data/15106861/fileData.do",
            "checked": len(rows), "map": dict(sorted(out.items()))}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace('],"', '],\n"') + "\n")
    print(f"[세대수] 명부와 대조 {len(rows):,}곳 · 적은 곳 {len(out):,} · {dict(stat)}")
    return regions, rows, out


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
