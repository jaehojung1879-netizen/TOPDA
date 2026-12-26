#!/usr/bin/env python3
"""한국부동산원 월간 아파트 가격지수의 장기 이력 → site/assets/market_history.json

market.json 은 최근 13개월만 담아 전고점이나 하락 폭을 알 수 없다. 이 파일은 같은 통계표를
2012년부터 한 번에 받아 지역별 배열로 저장한다. 통계는 월 1회 발표되므로 market.json 의
기준월이 이미 들어 있으면 받지 않는다.

  {"start": "2012-01", "end": "2026-11", "regions": {"송파구": {"s": [..], "j": [..]}}}

  s=매매가격지수, j=전세가격지수. start 부터 한 달 간격이며 값이 없는 달은 null.
  지수 기준시점이 개편되면 과거 값도 함께 바뀌므로 이어 붙이지 않고 항상 전체를 다시 받는다.

사용법
  R_ONE=... python collect_market_history.py [--force]
"""
import datetime as dt
import os
import sys

import collect_market as M
import lib_pdata as L

OUT = os.path.join(L.SITE_ASSETS, "market_history.json")
START = "2012-01"
MAX_PAGES = 80      # 216개 지역 × 약 180개월 ≈ 39쪽(쪽당 1,000행)
MIN_REGIONS = 150
MIN_MONTHS = 60


def month_range(start, end):
    y, m = int(start[:4]), int(start[5:7])
    out = []
    while f"{y}-{m:02d}" <= end:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def pack(sale, jeonse):
    """{지역: {월: 값}} 두 벌 → 저장 형식. 매매지수가 없는 지역은 싣지 않는다."""
    seen = [mo for d in (sale, jeonse) for series in d.values() for mo in series]
    if not seen:
        return None
    start, end = min(seen), max(seen)
    months = month_range(start, end)
    regions = {}
    for name in sorted(sale):
        row = {}
        for key, src in (("s", sale), ("j", jeonse)):
            series = src.get(name) or {}
            values = [round(series[mo], 2) if series.get(mo) else None for mo in months]
            if any(v is not None for v in values):
                row[key] = values
        if row.get("s"):
            regions[name] = row
    return {"start": start, "end": end, "regions": regions}


def main():
    market = L.load_json(M.MARKET_JSON, default={}) or {}
    old = L.load_json(OUT, default={}) or {}
    as_of = market.get("as_of") or ""
    if "--force" not in sys.argv and old.get("end") and old["end"] >= as_of:
        print(f"[skip] 장기 이력이 이미 {old['end']} 까지 있다")
        return 0
    adopted = (market.get("_meta") or {}).get("auto_discovered") or {}
    ids = {k: adopted.get(k) or v for k, v in M.METRICS.items()}
    api_key = L.key(L.RONE_KEYS, required=True)
    end = (as_of or dt.date.today().isoformat()[:7]).replace("-", "")
    data = {}
    for metric, statbl in ids.items():
        data[metric] = M.fetch_metric(statbl, START.replace("-", ""), end, api_key, max_pages=MAX_PAGES)
        print(f"[{metric}] {statbl} 지역 {len(data[metric])}개")
    doc = pack(data["sale_index"], data["jeonse_index"])
    if not doc or len(doc["regions"]) < MIN_REGIONS or len(month_range(doc["start"], doc["end"])) < MIN_MONTHS:
        print("! 받은 이력이 기준보다 적다 — 기존 파일 유지", file=sys.stderr)
        return 1
    if old.get("end") and doc["end"] < old["end"]:
        print("! 기존보다 오래된 이력 — 기존 파일 유지", file=sys.stderr)
        return 1
    doc = {"_meta": {"source": "한국부동산원 R-ONE 전국주택가격동향(월간, 아파트)",
                     "note": f"매매가격지수 {ids['sale_index']} · 전세가격지수 {ids['jeonse_index']}"}, **doc}
    L.save_json_safe(OUT, doc, min_items_key="regions", indent=None)
    print(f"[ok] {doc['start']} ~ {doc['end']} · 지역 {len(doc['regions'])}개 · {os.path.getsize(OUT) / 1024:.0f}KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
