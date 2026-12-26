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
import hashlib
import json
import math
import os
import shutil
import statistics

from collect_apartments import estimate_commute  # 통근 추정식은 한 곳에만 둔다

import lib_slug
from build_tx_shards import dump, window_of

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.abspath(os.path.join(HERE, "..", "site", "assets"))
OUT_DIR = os.path.join(ASSETS, "cx")

# 여러 광역시에 같은 이름의 구가 있어 R-ONE 이름만으로 도시를 가릴 수 없다.
AMBIGUOUS_GU = {"중구", "동구", "서구", "남구", "북구", "강서구"}
MAX_CANCELED = 8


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


def main_area(deals):
    """대표 면적 = 거래가 가장 많은 묶음. 같으면 넓은 쪽."""
    groups = collections.defaultdict(list)
    for d in deals:
        groups[area_key(d[1])].append(d)
    key = max(groups, key=lambda k: (len(groups[k]), k))
    return key, groups[key]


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


def main():
    ledger = load("transactions.json")
    deals = ledger.get("deals") or []
    if not deals:
        print("! transactions.json 에 deals 가 없다 — 중단")
        return 1
    households = load("households.json").get("map") or {}
    official = load("official_price.json").get("map") or {}
    curated = {f'{a.get("region_key")}|{a["name"]}': a
               for a in load("apartments.json").get("apartments") or []}
    ratio = load("jeonse_ratio.json")
    ratio_map = {} if ratio.get("seed") else {r["key"]: r for r in ratio.get("regions") or []}
    market = load("market.json")
    rone = {r["key"]: r["series"] for r in market.get("regions") or []}

    dongs = collections.defaultdict(set)
    grouped = collections.defaultdict(list)
    for d in deals:
        rk = d.get("region_key") or ""
        dong = (d.get("region") or "")[len(rk):].strip()
        if not rk or not d.get("price") or not d.get("area_m2"):
            continue
        dongs[(rk, d["apt"])].add(dong)
        grouped[(rk, d["apt"], dong)].append(d)

    window = window_of(deals)
    months = []
    y, m = int(window["from"][:4]), int(window["from"][5:7])
    while f"{y}-{m:02d}" <= window["to"]:
        months.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)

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
            rec["x"] = canceled[:MAX_CANCELED]

        hh = households.get(base) or {}
        cur = curated.get(base) or {}
        if split:
            tail = dong.split(" ")[-1]
            hh = hh if tail and tail in (hh.get("addr") or "").split(" ") else {}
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

    shutil.rmtree(OUT_DIR, ignore_errors=True)
    os.makedirs(OUT_DIR)
    files, index, flow, order, total = {}, [], [], sorted(regions), 0
    for ri, rk in enumerate(order):
        rows = sorted(regions[rk], key=lambda r: (-len(r["t"]), r["n"], r["d"]))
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
                              area, rep_price(group), len(r["t"]), 1 if r.get("s") else 0])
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
        flow.append(entry)

    index.sort(key=lambda r: -r[8])
    index_file, index_size = write("index", {"regions": order, "rows": index})
    wide = {k: {"si": [s.get("sale_index") for s in rone[k]], "ji": [s.get("jeonse_index") for s in rone[k]],
                "im": rone[k][0]["month"]}
            for k in ("전국", "수도권", "서울", "경기", "인천", "부산", "대구", "대전", "울산", "세종") if k in rone}
    used = {rk.split(" ")[-1].replace("세종시", "세종") for rk in order}
    # 원장에 없는 도시(강릉·전주 등)도 지수는 볼 수 있게 남긴다. 여러 도시를 묶은 권역 이름과
    # 도시를 가릴 수 없는 구 이름은 뺀다.
    others = {k: {"si": [s.get("sale_index") for s in v], "ji": [s.get("jeonse_index") for s in v],
                  "im": v[0]["month"]}
              for k, v in rone.items()
              if k not in used and k not in wide and k not in AMBIGUOUS_GU
              and not k.endswith(("권", "지역", "광역시", "개도")) and k != "전남광주"}
    flow_file, flow_size = write("flow", {"others": others, "months": months, "index_as_of": market.get("as_of"),
                                          "regions": flow, "wide": wide})
    with open(os.path.join(OUT_DIR, "manifest.json"), "wb") as f:
        f.write(dump({
            "_readme": "단지 리포트용 시·군·구 조각. 생성: _meta/build_complex_shards.py",
            "updated": ledger.get("updated"),
            "latest_date": max(d.get("date") or "" for d in deals),
            "window": window,
            "source": (ledger.get("_meta") or {}).get("source"),
            "jeonse_as_of": ratio.get("as_of"),
            "jeonse_estimated": bool(ratio.get("estimated")),
            "index": index_file, "flow": flow_file, "files": files,
        }))
    biggest = max(os.path.getsize(os.path.join(OUT_DIR, f)) for f in files.values())
    print(f"[ok] 단지 {sum(len(v) for v in regions.values()):,}개 · 지역 {len(files)}개 · "
          f"조각 합계 {total / 1e6:.1f}MB(최대 {biggest / 1024:.0f}KB) · 색인 {index_size / 1024:.0f}KB · "
          f"흐름 {flow_size / 1024:.0f}KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
