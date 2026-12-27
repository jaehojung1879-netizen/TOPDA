#!/usr/bin/env python3
"""국토교통부 아파트 전월세 실거래가 → data/rent/{지역}.json

단지별 전세 시세와 전세가율을 만들기 위한 원자료다. 쓰는 곳:
  · build_complex_shards.py   단지 리포트·비교의 전세 시세, 전세가율, 매매−전세 차이
  · collect_jeonse_ratio.py   지역 전세가율

■ 활용신청이 따로 필요하다
  '국토교통부_아파트 전월세 실거래가 자료'(https://www.data.go.kr/data/15126474/openapi.do)는
  매매와 별개 API다. 같은 계정으로 신청하면 자동승인된다. 승인 전에는 403 이 오고, 이 수집기는
  아무 파일도 만들지 않고 끝난다. 화면은 파일이 있을 때만 단지별 전세를 보여 준다.

■ 무엇을 남기나
  · 월세가 없는 전세 계약만 거래 단위로 남긴다. 계약구분이 '갱신'인 것은 뺀다. 갱신은 인상 폭이
    5%로 묶인 경우가 많아 지금 새로 얻을 때의 시세가 아니다. 계약구분이 비어 있으면 남긴다.
  · 월세는 달마다 보증금·월세 중앙값과 건수만 남긴다. 원자료까지 두면 저장소가 매일 커진다.

■ 갱신 방식
  지역 하나를 한 파일에 담고, 지역 단위로 저장한다. 최근 2개월은 매번 다시 읽고, 없는 달을 채운 뒤,
  나머지는 2주에 한 번 다시 읽는다. 요청이 실패한 달은 옛 값을 그대로 둔다.
"""
import datetime as dt
import os
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor

import lib_pdata as L
import lib_slug

RENT = "https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent"
OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "rent"))
MONTHS_BACK = 6
RECENT = 2            # 매번 다시 읽는 최근 개월 수(신고 지연·정정)
STALE_DAYS = 14
ROWS = 1000
MAX_PAGES = 20
WORKERS = 4


def recent_months(n, today=None):
    d = (today or dt.date.today()).replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y%m"))
        d = (d - dt.timedelta(days=1)).replace(day=1)
    return out


def path_of(region):
    return os.path.join(OUT_DIR, "-".join(lib_slug.romanize(p) for p in region.split(" ")) + ".json")


def _num(v, cast=float):
    try:
        return cast(float(str(v).replace(",", "").strip()))
    except (TypeError, ValueError):
        return None


def parse(items):
    """응답 항목 → (전세 [단지, 동, 전용㎡, YYMMDD, 보증금(만원), 층], 월세 [(보증금, 월세)])"""
    jeonse, wolse = [], []
    for it in items:
        area, dep = _num(it.get("excluUseAr")), _num(it.get("deposit"), int)
        rent = _num(it["monthlyRent"] or 0, int) if "monthlyRent" in it else None
        y, m, d = (_num(it.get(k), int) for k in ("dealYear", "dealMonth", "dealDay"))
        name = (it.get("aptNm") or "").strip()
        # 월세 항목 자체가 없으면 전세인지 알 수 없으므로 버린다(빈 값은 0으로 본다).
        if not name or not area or not dep or rent is None or not (y and m and d):
            continue
        if rent > 0:
            wolse.append((dep, rent))
        elif (it.get("contractType") or "").strip() != "갱신":
            jeonse.append([name, (it.get("umdNm") or "").strip(), round(area, 1),
                           (y % 100) * 10000 + m * 100 + d, dep, _num(it.get("floor"), int) or 0])
    return jeonse, wolse


def fetch(code, ym, key):
    out = []
    for page in range(1, MAX_PAGES + 1):
        items, total = L.get_items_total(RENT, {"serviceKey": key, "LAWD_CD": code, "DEAL_YMD": ym,
                                                "numOfRows": ROWS, "pageNo": page})
        out += items
        if len(items) < ROWS or (total is not None and page * ROWS >= total):
            break
    return out


def months_to_read(have, months, today):
    """최근 달 → 없는 달 → 읽은 지 오래된 달 순서"""
    recent = months[:RECENT]
    rest = [m for m in months[RECENT:] if m not in have]
    old = [m for m in months[RECENT:] if m in have
           and (today - dt.date.fromisoformat(have[m]["at"])).days >= STALE_DAYS]
    return recent + rest + old


def collect_region(region, months, key, deadline, today):
    """지역 하나를 읽어 저장한다. (읽은 달, 실패한 달) 수를 돌려준다."""
    path = path_of(region)
    doc = L.load_json(path, default=None) or {}
    saved = doc.get("months") or {}
    have = {m: v for m, v in saved.items() if m in months}
    ok = fail = 0
    if L.out_of_time(deadline, margin_sec=60):
        return ok, fail
    codes, grew = L.merge_codes(L.resolve_lawd_codes(region, L.LAWD[region], key, months[:2]), doc.get("codes"))
    # 행정구역이 나뉘어 코드가 늘면 옛 달에는 새 구의 거래가 없다. 모두 다시 읽되, 다 읽기 전에는 늘었다고 적지 않는다.
    todo = months if grew and region in L.LAWD_CANDIDATES else months_to_read(have, months, today)
    for ym in todo:
        if L.out_of_time(deadline, margin_sec=60):
            break
        try:
            items = [it for c in codes for it in fetch(c, ym, key)]
        except L.AuthError:
            raise
        except Exception as e:  # noqa: BLE001 — 이 달은 옛 값을 둔다
            print(f"  ! {region} {ym} 실패: {e}", file=sys.stderr)
            fail += 1
            continue
        jeonse, wolse = parse(items)
        if items and not jeonse and not wolse:
            raise RuntimeError(f"{region} {ym}: 응답 {len(items)}건을 한 건도 읽지 못했다. "
                               f"항목 이름이 바뀌었는지 확인할 것: {sorted(items[0])}")
        jeonse.sort(key=lambda r: (-r[3], r[1], r[0], r[2], r[4], r[5]))
        have[ym] = {"at": today.isoformat(), "j": jeonse, "w": [
            len(wolse), int(statistics.median(d for d, _ in wolse)), int(statistics.median(r for _, r in wolse))] if wolse else None}
        ok += 1
    if ok:
        os.makedirs(OUT_DIR, exist_ok=True)
        done = codes if ok == len(todo) else doc.get("codes")
        L.save_json_safe(path, {"rk": region, **({"codes": done} if done and region in L.LAWD_CANDIDATES else {}),
                                "months": dict(sorted(have.items(), reverse=True))}, indent=None)
    return ok, fail


def load_store():
    """{지역: {연월: {j, w}}}. 아직 모은 것이 없으면 빈 dict."""
    out = {}
    if os.path.isdir(OUT_DIR):
        for f in sorted(os.listdir(OUT_DIR)):
            d = L.load_json(os.path.join(OUT_DIR, f), default=None) if f.endswith(".json") else None
            if d and d.get("rk"):
                out[d["rk"]] = d.get("months") or {}
    return out


def main():
    key = L.key(L.DATA_GO_KEYS, required=True)
    today = dt.date.today()
    months = recent_months(MONTHS_BACK, today)
    try:
        L.get_items(RENT, {"serviceKey": key, "LAWD_CD": "11680", "DEAL_YMD": months[1], "numOfRows": 1, "pageNo": 1})
    except L.AuthError as e:
        print("‼ 전월세 실거래 API 미승인 또는 사용 불가 — data.go.kr 에서 '국토교통부_아파트 전월세 실거래가 자료'를 "
              f"활용신청하면 다음 실행부터 수집합니다. ({str(e)[:60]})", file=sys.stderr)
        return 0
    except Exception as e:  # noqa: BLE001 — 일시 오류면 본 수집에서 다시 시도한다
        print(f"  ! 선확인 실패, 계속 진행: {e}", file=sys.stderr)
    deadline = L.deadline_from_env()
    regions = list(L.LAWD)
    off = today.toordinal() % len(regions)
    ok = fail = 0
    stopped = None
    with ThreadPoolExecutor(WORKERS) as pool:
        jobs = [pool.submit(collect_region, r, months, key, deadline, today) for r in regions[off:] + regions[:off]]
        for j in jobs:
            try:
                a, b = j.result()
                ok += a
                fail += b
            except Exception as e:  # noqa: BLE001 — 한 지역 때문에 나머지를 잃지 않는다
                stopped = e
                if isinstance(e, L.AuthError):   # 한도 초과·권한 오류는 더 불러도 같다
                    pool.shutdown(wait=False, cancel_futures=True)
                    break
                print(f"  ! {e}", file=sys.stderr)
    store = load_store()
    n = sum(len(m["j"]) for r in store.values() for m in r.values())
    print(f"[{'중단' if stopped else 'ok'}] 전월세 {ok}개 지역·월 갱신(실패 {fail}) · 보유 {len(store)}개 지역 · 신규 전세 {n:,}건"
          + (f" · {stopped}" if stopped else ""))
    return 1 if stopped and not ok else 0


if __name__ == "__main__":
    raise SystemExit(main())
