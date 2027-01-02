"""재건축 구역과 단지를 잇는다. 자료는 build_redevelopment.py.

rec["rz"] = [재건축·재개발, 사업 단계, 구역 이름, 이주 시작월, 이주 종료월, [자료 이름, 기준월]]
  이주 일정이 없으면 앞의 셋만 있다. 마지막 값은 그 지역의 기본 자료가 아니라 시 고시로 확인한 구역에만 있다.

단지 이름만 같거나 본번만 같은 이웃 단지가 많아, 아래 가운데 하나가 맞을 때만 잇는다. 애매하면 잇지 않는다.
  · 지번: 같은 법정동이고 본번·부번까지 같다
  · 본번+이름: 본번이 같고 이름이 같다
  · 묶음 이름: '개포주공6,7단지'처럼 여러 단지를 적은 구역에서 같은 법정동의 이름이 같다
  · 이름+세대수: 같은 법정동에서 이름이 같고 세대수 차이가 10% 안이다
  · 동+이름: 세대수가 없는 자료(인천)에서 그 동에 같은 이름이 하나뿐이다
  · 이름, 고시: 지번이 없는 자료(국토교통부, 시 고시). match_names 참고
여러 단지를 묶은 구역은 대표 지번의 단지만 이어질 수 있다. 그래서 이어지지 않았다고 사업이 없다는 뜻은 아니다.
"""
import collections
import re

#: 이보다 새 단지는 재건축을 마친 단지이거나 구역 밖 단지다.
BUILT_MAX = 2000
#: 사업 단계 순서. 다른 지역 자료를 더할 때 이 이름에 맞춘다. 화면에 적는 이름은 complex.js 의 ZONE_STAGE.
#: 시행자지정: 신탁사나 LH 를 사업시행자로 지정한 단계. 조합설립인가를 대신한다(도시정비법 제39조제1항제3호).
STAGES = ("구역지정", "추진위", "조합설립", "시행자지정", "건축심의", "사업시행", "관리처분", "착공")


def dong_of(name, known):
    """'망우본동'·'중곡4동' 같은 행정동 이름을 법정동으로. 모르면 None."""
    for cand in (name, re.sub(r"(본|\d+)동$", "동", name)):
        if cand in known:
            return cand
    return None


def parse_lot(text, gu, known):
    """'양천구목동902번지일대' → ('목동', 902, 0). 읽지 못하면 None."""
    s = re.sub(r"\s+", "", text or "")
    if s.startswith(gu):
        s = s[len(gu):]
    m = re.match(r"([가-힣]+\d*동(?:\d+가)?|[가-힣]+(?:로|가)(?:\d+가)?)(산)?(\d+)(?:-(\d+))?", s)
    if not m or m[2]:
        return None
    dong = dong_of(m[1], known)
    return (dong, int(m[3]), int(m[4] or 0)) if dong else None


def plain(name, dong):
    """견줄 이름: 괄호·아파트·차·단지와 앞에 붙은 동 이름을 뗀다. 숫자는 남긴다."""
    s = re.sub(r"\([^)]*\)|\s|[·,.\-]", "", name or "")
    s = re.sub(r"맨숀|맨손|맨션", "맨션", s)
    s = re.sub(r"(아파트|신시가지|재건축|정비사업|주택|구역|지구|단지|제|차)", "", s)
    for head in (dong, dong[:-1] if len(dong) > 2 else dong):
        if s.startswith(head) and len(s) > len(head) + 1:
            s = s[len(head):]
            break
    return s.replace("맨션", "")


def names_of(name, dong):
    """'개포주공6,7단지' → {'주공6', '주공7'}, '우성1·2차·삼천리' → {'우성1', '우성2', '삼천리'}"""
    s = re.sub(r"\s|\(.*?\)", "", name or "")
    out, stem = set(), ""
    for part in re.split(r"[·,]", s):
        m = re.match(r"(\D*)(\d*)", part)
        stem = m[1] if m[1] and not re.fullmatch(r"(차|단지)", m[1]) else stem
        out.add(plain(stem + m[2] if m[2] else part, dong))
    return out


def close(a, b, gap):
    return bool(a and b) and abs(a - b) <= max(a, b) * gap


def sibling(name, names):
    """'진주1차' 구역에 '진주2차'를 잇지 않는다. 단지끼리 한 지번을 나눠 쓰기도 한다."""
    m = re.fullmatch(r"(\D+)(\d+)", name)
    return bool(m) and name not in names and any(re.fullmatch(re.escape(m[1]) + r"\d+", n) for n in names)


def match(zones, records, lots):
    """[(구역, 단지, 근거)]. zones: {rk, name, lot, hh, ...}, records: 그 시·군·구의 단지, lots: id(단지) → (본번, 부번)"""
    known = {r["d"] for r in records}
    by_dong = collections.defaultdict(list)
    for r in records:
        if r.get("by") and r["by"] <= BUILT_MAX:
            by_dong[r["d"]].append(r)
    out = []
    for z in zones:
        if not z.get("lot"):
            out += match_names(z, by_dong, known)
            continue
        lot = parse_lot(z["lot"], z["rk"].split()[-1], known)
        if not lot:
            continue
        dong, bun, ji = lot
        names = names_of(z.get("as") or z["name"], dong)
        same = {id(r) for r in by_dong[dong] if plain(r["n"], dong) in names}
        for r in by_dong[dong]:
            mine = lots.get(id(r))
            if mine == (bun, ji) and not sibling(plain(r["n"], dong), names):
                out.append((z, r, "지번"))
            elif id(r) in same and len(names) > 1:
                out.append((z, r, "묶음 이름"))
            elif id(r) in same and mine and mine[0] == bun:
                out.append((z, r, "본번+이름"))
            elif id(r) in same and close(r.get("hh"), z.get("hh"), 0.1):
                out.append((z, r, "이름+세대수"))
            elif id(r) in same and "hh" not in z and len(same) == 1:
                out.append((z, r, "동+이름"))
    return out


def match_names(z, by_dong, known):
    """
    지번이 없는 구역. 구역의 단지를 모두 적은 것(is)은 그 이름 그대로, 나머지는 이름이 같은 단지가 한 동에만 있을 때 잇는다.
    같은 시·군·구에 같은 이름이 흔하므로 여러 동에서 나오면 잇지 않는다. dong 은 손으로 확인한 동(build_redevelopment.py HINTS).
    """
    if "is" in z:
        return [(z, r, "고시") for r in by_dong.get(z["dong"], []) if r["n"] in z["is"]]
    # '권선2구역(성일아파트)' 는 괄호 안이 단지 이름이다.
    inner = re.search(r"\(([^)]*[가-힣]{2}[^)]*)\)", z["name"])
    inner = inner[1] if inner and "재건축" not in inner[1] else re.sub(r"\([^)]*\)", "", z["name"])
    inner = re.sub(r"재건축\S*$", "", inner)
    dongs = [z["dong"]] if "dong" in z else list(by_dong)
    hit = [r for d in dongs for r in by_dong.get(d, []) if {plain(r["n"], d), plain(r.get("dn"), d)} & (names_of(z.get("as") or inner, d) - {""})]
    found = {r["d"] for r in hit}
    # '평내1(진주아파트)' 를 오남리의 진주아파트에 잇지 않는다.
    told = {d for d in known for text in (z["name"], inner) if len(d) > 2 and text.startswith(d[:-1])}
    if len(found) != 1 or ("dong" not in z and told and not found & told):
        return []
    return [(z, r, "이름") for r in hit]


def lot_of(addr, rk, r):
    """단지의 (본번, 부번). 주소의 법정동이 단지의 법정동과 다르면 같은 이름의 다른 단지이므로 쓰지 않는다."""
    a = addr["by_dong"].get(f"{rk}|{r['n']}|{r['d']}") or addr["map"].get(f"{rk}|{r['n']}")
    if not a or a["addr"].split()[-2] != r["d"].split()[-1]:
        return None
    return int(a["bun"]), int(a["ji"])


def attach(regions, doc, addr):
    """단지에 rz 를 붙이고 (이어진 단지 수, 이어진 구역 수)를 돌려준다."""
    by_region = collections.defaultdict(list)
    for z in doc["zones"]:
        by_region[z["rk"]].append(z)
    found = set()
    n = 0
    for rk, zones in by_region.items():
        records = regions.get(rk, [])
        lots = {id(r): lot for r in records if (lot := lot_of(addr, rk, r))}
        for z, r, _ in match(zones, records, lots):
            found.add((rk, z["name"]))
            # 한 단지가 두 구역에 걸리면 더 나아간 사업을 적는다.
            if "rz" in r and STAGES.index(r["rz"][1]) >= STAGES.index(z["stage"]):
                continue
            n += "rz" not in r
            r["rz"] = [z["type"], z["stage"], z["name"], *(z.get("move") or ([None, None] if "by" in z else [])), *([z["by"]] if "by" in z else [])]
    return n, len(found)
