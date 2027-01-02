#!/usr/bin/env python3
"""지역별 전세가율(전세 중위가 ÷ 매매 중위가) → site/assets/jeonse_ratio.json

API 를 부르지 않는다. 매매는 transactions.json, 전월세는 data/rent/(collect_rents.py)를 쓴다.
전월세 자료가 모자란 지역은 매매 중위가 × 한국부동산원 R-ONE 전세가율로 추정하고 jeonse_n 을 비워 둔다.
지도 표시를 위해 Kakao로 지역 중심 좌표도 함께 붙인다.

설계 원칙(다른 수집기와 동일): 표준 라이브러리만, 실패·빈 결과면 기존 파일 보존.
"""
import datetime as dt
import os
import statistics

import lib_pdata as L

OUT_JSON = os.path.join(L.SITE_ASSETS, "jeonse_ratio.json")
MONTHS_BACK = 3          # 최근 3개월 실거래 풀
MIN_SAMPLES = 5          # 매매·전세 각 최소 표본(미만이면 산출 제외)
MIN_PAIRS = 20           # 실거래 전세가율에 필요한 단지·면적 짝의 수


def recent_months(n):
    d = dt.date.today().replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y%m"))
        d = (d - dt.timedelta(days=1)).replace(day=1)
    return out


# 광역시 공통 구명 — R-ONE 시군구 목록은 시도 없이 평면이라 '남구'가 어느 광역시인지
# 알 수 없다. 이런 이름은 구 단위 매칭을 건너뛰고 시도 단위 지수로 폴백한다.
AMBIGUOUS_GU = {"중구", "동구", "서구", "남구", "북구", "강서구"}


def _rone_ratio_lookup():
    """market.json(R-ONE) → {지역명: 최신 전세가율}. 시도·시군구 평면 이름."""
    market = L.load_json(os.path.join(L.SITE_ASSETS, "market.json"), default=None) or {}
    out = {}
    for r in market.get("regions", []):
        series = r.get("series") or []
        if not series:
            continue
        ratio = series[-1].get("jeonse_ratio")
        if ratio and 20 <= ratio <= 100:
            out[r.get("key") or ""] = round(float(ratio), 1)
    return out


def _region_ratio(region_key, rone):
    """'경기 수원시 영통구' → 영통구 → 수원시 → 경기 순으로 R-ONE 전세가율 탐색."""
    parts = region_key.split()
    for p in reversed(parts[1:]):        # 구 → 시 (구체적인 것 먼저)
        if p in rone and p not in AMBIGUOUS_GU:
            return rone[p], p
    sido = parts[0]
    if sido in rone:
        return rone[sido], sido
    return None, None


def estimate_from_rone(months):
    """전월세 API 미승인 동안의 폴백: 실거래 매매 중위가(실측) × R-ONE 전세가율(실측 통계)
    로 전세 중위가를 추정한다. 예시(seed)값 대신 근거 있는 추정치를 표시하기 위함.
    transactions.json은 같은 워크플로 앞 스텝에서 방금 수집된 것을 재사용(API 호출 0회)."""
    tx = L.load_json(os.path.join(L.SITE_ASSETS, "transactions.json"), default=None) or {}
    deals = tx.get("deals", [])
    rone = _rone_ratio_lookup()
    if not deals or not rone:
        return []
    cutoff = min(months)  # YYYYMM — 최근 N개월만
    by_region = {}
    for d in deals:
        rk, p, date = d.get("region_key"), d.get("price"), str(d.get("date") or "")
        if rk and p and not d.get("canceled") and date[:7].replace("-", "") >= cutoff:
            by_region.setdefault(rk, []).append(p)
    prev = L.load_json(OUT_JSON, default=None) or {}
    prev_coord = {(r.get("key") or r.get("name")): (r.get("lat"), r.get("lng"))
                  for r in (prev.get("regions") or [])}
    regions = []
    for rk, sales in by_region.items():
        if len(sales) < MIN_SAMPLES:
            continue
        ratio, matched = _region_ratio(rk, rone)
        if not ratio:
            continue
        sale_med = statistics.median(sales)
        lat, lng = prev_coord.get(rk) or (None, None)
        if lat is None and os.environ.get("KAKAO_REST_API_KEY"):
            coord = L.geocode_kakao(rk)
            if coord:
                lng, lat = round(coord[0], 6), round(coord[1], 6)
        regions.append({
            "key": rk, "sido": rk.split()[0], "name": rk, "lat": lat, "lng": lng,
            "sale_median": int(sale_med),
            "jeonse_median": int(sale_med * ratio / 100),   # 추정: 매매중위 × R-ONE 전세가율
            "jeonse_ratio": ratio,
            "ratio_region": matched,                        # 전세가율을 가져온 R-ONE 지역 단위
            "sale_n": len(sales), "jeonse_n": None,
        })
        print(f"[{rk}] R-ONE 추정 전세가율 {ratio}% (매매중위 {int(sale_med)}만 · 비율출처 {matched})")
    return regions


def measured(store, months):
    """전월세 실거래가 있는 지역의 전세가율. 같은 단지·같은 면적의 전세 시세 ÷ 매매 시세를 구해 그 중앙값을 쓴다.

    지역 전세 중위가를 매매 중위가로 바로 나누면 거래된 면적이 서로 달라 비율이 틀어진다(소형은 전세가,
    중형은 매매가 많은 식). 짝이 MIN_PAIRS 보다 적은 지역은 여기서 내지 않고 추정치에 맡긴다.
    """
    from build_complex_shards import attach_rents, drop_capped_rents, group_complexes, jeonse_pairs

    deals = (L.load_json(os.path.join(L.SITE_ASSETS, "transactions.json"), default=None) or {}).get("deals") or []
    groups = group_complexes(deals)
    attach_rents(groups, store)
    drop_capped_rents(groups)   # 임대주택 보증금은 시세가 아니다
    out = []
    for rk, by_month in store.items():
        pairs = [p for rec in groups.get(rk, ()) for p in jeonse_pairs(rec).values()]
        sale = [d["price"] for d in deals if d.get("region_key") == rk and not d.get("canceled")
                and d["date"][:7].replace("-", "") in months]
        used = [by_month[m] for m in months if m in by_month]
        jeonse = [r[4] for m in used for r in m.get("j") or []]
        if len(pairs) < MIN_PAIRS or len(sale) < MIN_SAMPLES or len(jeonse) < MIN_SAMPLES:
            continue
        entry = {"key": rk, "sido": rk.split()[0], "name": rk, "lat": None, "lng": None,
                 "sale_median": int(statistics.median(sale)), "jeonse_median": int(statistics.median(jeonse)),
                 "jeonse_ratio": round(statistics.median(j / s for s, j in pairs) * 100, 1),
                 "ratio_region": rk.split(" ")[-1].replace("세종시", "세종"),
                 "sale_n": len(sale), "jeonse_n": len(jeonse), "pairs": len(pairs)}
        wolse = [m["w"] for m in used if m.get("w") and m["w"][0] >= MIN_SAMPLES]
        if wolse:
            entry["wolse_deposit_median"] = int(statistics.median(w[1] for w in wolse))
            entry["wolse_rent_median"] = int(statistics.median(w[2] for w in wolse))
            entry["wolse_n"] = sum(w[0] for w in wolse)
        out.append(entry)
    return out


def main():
    from collect_rents import load_store

    months = recent_months(MONTHS_BACK)
    store = load_store()
    real = measured(store, months) if store else []
    guess = estimate_from_rone(months)
    coords = {r["key"]: (r["lat"], r["lng"]) for r in guess}
    for r in real:
        r["lat"], r["lng"] = coords.get(r["key"], (None, None))
    keys = {r["key"] for r in real}
    regions = real + [r for r in guess if r["key"] not in keys]
    if not regions:
        print("산출 결과 없음(실거래·R-ONE 자료 없음) — 기존 파일 유지")
        return
    regions.sort(key=lambda r: r["jeonse_ratio"], reverse=True)
    estimated = len(regions) - len(real)
    data = {
        "_meta": {
            "source": "국토교통부 아파트 실거래가" + (" (매매·전월세)" if real else " (매매) + 한국부동산원 R-ONE 전세가율"),
            "method": "실거래 지역: 같은 단지·면적의 최근 전세(갱신 제외) ÷ 매매, 중앙값. "
                      "추정 지역(jeonse_n 없음): 매매 중위가 × R-ONE 지역 전세가율",
            "currency_unit": "만원",
        },
        "as_of": dt.date.today().strftime("%Y-%m"),
        "months": months,
        "estimated": estimated > 0,
        "estimated_n": estimated,
        "regions": regions,
    }
    print(f"[전세가율] 실거래 {len(real)}개 지역 · 추정 {estimated}개 지역")
    L.save_json_safe(OUT_JSON, data, min_items_key="regions")


if __name__ == "__main__":
    main()
