#!/usr/bin/env python3
"""전월세 수집 → 단지 연결 → 지역 전세가율을 가짜 API 응답으로 끝까지 돌려 본다.

진짜 API 는 활용신청 뒤에만 열리므로 응답 규격(aptNm·deposit·monthlyRent·contractType …)을 흉내 낸다.
매매 원장의 실제 거래마다 매매가 60%짜리 신규 전세를 만들면, 모든 단지의 전세가율이 60%로 나와야 한다.
  python3 scripts/check_rents.py            검사만
  python3 scripts/check_rents.py --shards   가짜 전세가 들어간 site/assets/cx 를 만든다(화면 확인용, 커밋되지 않음)
"""
import datetime as dt
import json
import os
import statistics
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.join(ROOT, "_meta"))
import build_complex_shards as B  # noqa: E402
import collect_jeonse_ratio as J  # noqa: E402
import collect_rents as R  # noqa: E402
import lib_pdata as L  # noqa: E402

REGIONS = ["서울 송파구", "경기 화성시", "부산 해운대구"]
bad = []


def ok(cond, msg):
    if not cond:
        bad.append(msg)


deals = json.load(open(os.path.join(ROOT, "site/assets/transactions.json"), encoding="utf-8"))["deals"]
today = dt.date.fromisoformat(max(d["date"] for d in deals))
months = R.recent_months(R.MONTHS_BACK, today)
groups = B.group_complexes([d for d in deals if d["region_key"] in REGIONS])

# 1) 가짜 응답: 단지·면적마다 매매 시세의 60%로 신규 전세 4건, 30%짜리 갱신, 월세 하나씩
served = {}
made = 0
for rk in REGIONS:
    for rec in groups[rk]:
        areas = {}
        for d in rec["t"]:
            areas.setdefault(B.area_key(d[1]), []).append(d)
        for i, (k, ds) in enumerate(sorted(areas.items())):
            price = B.rep_price(ds)
            for n in range(6):
                ym = months[n % 3]
                name = rec["n"] + " 아파트" if n == 1 and len(rec["n"]) > 5 and not rec["n"].endswith("아파트") else rec["n"]
                item = {"aptNm": name, "umdNm": rec["d"], "excluUseAr": str(ds[0][1]), "dealYear": ym[:4],
                        "dealMonth": str(int(ym[4:])), "dealDay": str(1 + (n * 7 + i) % 27), "floor": "5",
                        "deposit": f"{round(price * 0.6):,}", "monthlyRent": "0", "contractType": "신규" if n % 2 else ""}
                if n == 4:
                    item.update(contractType="갱신", deposit=f"{round(price * 0.3):,}")
                elif n == 5:
                    item.update(deposit="5,000", monthlyRent="120")
                else:
                    made += 1
                served.setdefault((L.LAWD[rk], ym), []).append(item)
calls = []


def fake(base, params, **_):
    ok(base == R.RENT, "전월세 API 만 불러야 한다")
    key = (params["LAWD_CD"], params["DEAL_YMD"])
    calls.append(key)
    if fail_on and key in fail_on:
        raise RuntimeError("일시 오류")
    rows, p = served.get(key, []), params["pageNo"]
    return rows[(p - 1) * params["numOfRows"]:p * params["numOfRows"]], len(rows)


fail_on = set()
L.get_items_total = fake
L.resolve_lawd_codes = lambda region, code, *a: [code]
tmp = tempfile.mkdtemp(prefix="rent-")
R.OUT_DIR = tmp
for rk in REGIONS:
    done, failed = R.collect_region(rk, months, "k", None, today)
    ok((done, failed) == (R.MONTHS_BACK, 0), f"{rk} 수집 {done}/{failed}")
store = R.load_store()
ok(sorted(store) == sorted(REGIONS), "지역 파일")
kept = sum(len(m["j"]) for r in store.values() for m in r.values())
ok(kept == made, f"신규 전세 {made}건 중 {kept}건 저장(갱신·월세 제외)")
ok(any(len(v) > R.ROWS for v in served.values()), "1,000건이 넘는 달이 있어야 페이지 넘김을 시험한다")

# 2) 두 번째 실행은 최근 2개월만 다시 읽고, 실패한 달은 옛 값을 남긴다
calls.clear()
fail_on = {(L.LAWD[REGIONS[0]], months[0])}
done, failed = R.collect_region(REGIONS[0], months, "k", None, today)
ok({c[1] for c in calls} == set(months[:R.RECENT]) and (done, failed) == (R.RECENT - 1, 1), "증분 갱신")
ok(R.load_store() == store, "실패한 달의 값 보존")
later = R.months_to_read({m: {"at": (today - dt.timedelta(days=20)).isoformat()} for m in months}, months, today)
ok(later == months, "2주 지난 달은 다시 읽는다")

# 3) 항목 이름이 바뀌면 조용히 0건이 되지 않고 멈춘다
served[("99999", months[0])] = [{"apt": "x", "dep": "1"}]
L.LAWD["시험 지역"] = "99999"
try:
    R.collect_region("시험 지역", months, "k", None, today)
    ok(False, "읽지 못한 응답을 정상으로 처리했다")
except RuntimeError:
    pass
del L.LAWD["시험 지역"]
ok(R.parse([{"aptNm": "a", "excluUseAr": "84.9", "deposit": "50,000", "dealYear": "2026", "dealMonth": "12", "dealDay": "1"}])[0] == [],
   "월세 항목이 없으면 전세로 보지 않는다")

# 4) 단지 연결과 전세가율
total, hit = B.attach_rents(groups, store)
ok(B.prune_rents(groups) == 0, "고르게 60%인 전세는 하나도 빼지 않는다")
ok(total == made and hit >= total * 0.99, f"단지 연결 {hit}/{total}")
pairs = [(j, s) for rk in REGIONS for rec in groups[rk] for s, j in B.jeonse_pairs(rec).values()]
off = [p for p in pairs if abs(p[0] / p[1] - 0.6) > 0.001]
ok(len(off) <= len(pairs) * 0.002, f"전세가율이 60%가 아닌 짝 {len(off)}/{len(pairs)}")
for rk in REGIONS:
    for rec in groups[rk]:
        for a in {B.area_key(d[1]) for d in rec.get("j") or []}:
            ok(sum(1 for d in rec["j"] if B.area_key(d[1]) == a) <= B.JEONSE_KEEP, "면적마다 3건까지")
rows = J.measured(store, months[:3])
ok(len(rows) == 3 and all(abs(r["jeonse_ratio"] - 60) < 0.2 and r["jeonse_n"] and r["ratio_region"] for r in rows), f"지역 전세가율 {[(r['key'], r['jeonse_ratio']) for r in rows]}")
ok(all(r.get("wolse_rent_median") == 120 for r in rows), "월세 중앙값")

# 5) 시세로 볼 수 없는 전세를 뺀다. 단지마다 매매는 84㎡ 10억원이고 전세는 [날짜, 면적, 보증금, 층]
def rec(*rents, sale=100000):
    return {"t": [[261201, 84.9, sale, 5]], "j": [[261200 + i, a, d, 3] for i, (a, d) in enumerate(rents)][::-1]}


def left(r):
    return sorted(d[2] for d in r.get("j") or [])


normal = [rec((84.9, 60000), (84.9, 61000), (84.9, 59000)) for _ in range(5)]
cases = [
    ("같은 면적 다른 계약의 절반 아래", rec((84.9, 60000), (84.9, 62000), (84.9, 6000)), [60000, 62000]),
    ("여러 건이 함께 낮은 재건축 단지는 남긴다", rec((84.9, 9000), (84.9, 10000), (84.9, 11000)), [9000, 10000, 11000]),
    ("다른 면적과 ㎡당으로 견준다", rec((59.9, 42000), (74.9, 53000), (84.9, 6000)), [42000, 53000]),
    ("견줄 계약이 없으면 지역 전세가율과 견준다", rec((84.9, 6000)), []),
    ("한 건뿐이라도 지역과 비슷하면 남긴다", rec((84.9, 55000)), [55000]),
    ("두 배가 넘어도 매매보다 싸면 남긴다", rec((84.9, 20000), (84.9, 21000), (84.9, 60000)), [20000, 21000, 60000]),
    ("두 배가 넘고 매매보다 비싸면 뺀다", rec((84.9, 60000), (84.9, 61000), (84.9, 600000)), [60000, 61000]),
    ("면적 오입력", rec((84.9, 60000), (78666.6, 60000)), [60000]),
]
regions = {"가": normal + [r for _, r, _ in cases]}
dropped = B.prune_rents(regions)
for name, r, want in cases:
    ok(left(r) == want, f"{name}: {left(r)}")
ok(all(len(r["j"]) == 3 for r in normal) and dropped == 5, f"평범한 단지는 그대로, 뺀 수 {dropped}")
many = rec(*[(84.9, 60000 + i) for i in range(8)])
B.prune_rents({"가": [many]})
row = B.jeonse_row(many)
ok(len(many["j"]) == 3 and row == [84.9, 60006, 261207, 8, 0], f"최근 3건만 남기고 건수는 전체를 적는다: {row}")
ok(B.jeonse_row(rec()) == 0 or B.jeonse_row({"t": []}) == 0, "전세가 없으면 0")
only = rec((59.9, 40000), (59.9, 41000))
B.prune_rents({"가": [only]})
ok(B.jeonse_row(only)[4] == -1, "매매가 없는 면적은 -1")

# 6) 임대주택 보증금은 빼고, 끝자리가 남아도 일반 전세인 것은 남긴다
def both(*rents, sale=100000, by=2014):
    return {"n": "가", "d": "나", "by": by, **rec(*[(84.9, d) for d in rents], sale=sale)}


plain = [both(60000, 61000, 59000) for _ in range(5)]
cases = [
    ("되풀이되는 임대 보증금", both(49920, 49920, 49920, 85000, 87000), [85000, 87000], 3),
    ("임대가 섞인 단지의 100만원 단위 임대 보증금", both(57096, 57096, 62400, 100000, 110000), [100000, 110000], 3),
    ("일반 전세와 비슷한 금액은 되풀이돼도 남긴다", both(58270, 58270, 60000, 61000), [58270, 58270, 60000, 61000], None),
    ("5% 올린 재계약은 남긴다", both(47250, 47250, 60000, 62000), [47250, 47250, 60000, 62000], None),
    ("한 건뿐이면 40% 넘게 쌀 때만 빼고 섞인 단지로 적지 않는다", both(18522, 50010, 60000, 61000), [50010, 60000, 61000], None),
    ("모두 임대 보증금이면 전세가 없는 단지가 된다", both(21409, 21409, 21409), [], 3),
]
regions = {"가": plain + [r for _, r, _, _ in cases]}
B.drop_capped_rents(regions)
for name, r, want, mixed in cases:
    ok(left(r) == want and r.get("jp") == mixed, f"{name}: {left(r)} {r.get('jp')}")
ok(all(len(r["j"]) == 3 for r in plain), "일반 단지는 그대로")
ok(B.capped_deposit(49920) and not B.capped_deposit(47250) and not B.capped_deposit(50000), "끝자리 판정")

# 7) 지역보다 크게 낮은 전세가율 표시: 30년 넘은 단지는 재건축 추정, 그 밖은 저가 계약
old, edge, young, fine = both(40000, by=1990), both(40000, by=1997), both(30000, by=2015), both(45500, by=1990)
count = B.mark_caution({"가": plain + [old, edge, young, fine]}, 2027)
ok(count == (2, 1) and old.get("rb") == edge.get("rb") == 1 and young.get("lo") == [85] and "rb" not in fine and "lo" not in fine,
   f"주의 표시 {count} {young.get('lo')}")

for m in bad[:20]:
    print("✗ " + m)
print(f"{'실패 ' + str(len(bad)) if bad else '통과'} · 전세 {made:,}건 · 단지·면적 {len(pairs):,}쌍 · 연결 {hit / total:.1%}")
if "--shards" in sys.argv:
    B.load_store = lambda: store
    B.main()
raise SystemExit(1 if bad else 0)
