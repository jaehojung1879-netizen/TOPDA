"""학군 수요 지수. 학교의 우열이 아니라 '그 학교로 옮겨 오는 수요'를 잰다.

초등학교: 고학년이 저학년보다 많고(전국 평균 대비), 두 해 모두 전입이 전출보다 많은가.
  둘 중 작은 쪽만 인정한다. 고학년만 많은 곳은 아이가 줄어드는 노후 지역이고, 전입만 많은 곳은
  새 아파트 입주 지역이라 어느 하나로는 학군 수요와 가려지지 않는다.
중학교: 학급당 학생 수. 과밀 신도시도 높게 나오므로 비중을 낮게 둔다.
단지마다 가까운 학교를 거리로 가중 평균하고, 전체 단지 안의 백분위(1~100)로 바꾼다.
검증은 docs/finder-score-2026-12-27.md.
"""
import bisect
import collections
import math

UP_UNIT, NET_UNIT = 0.25, 0.10      # 학생 수로 가중한 전국 표준편차
MIN_PUPILS = 60                     # 작은 학교는 몇 명 차이로 비율이 뒤집힌다
W_ELEM, W_MID = 0.7, 0.3
CELL = 0.03                         # 위경도 격자. 약 3km


def km(la1, ln1, la2, ln2):
    return math.hypot((ln1 - ln2) * 111.32 * math.cos(math.radians((la1 + la2) / 2)), (la1 - la2) * 110.95)


class Schools:
    def __init__(self, doc):
        rows = [r for r in doc["rows"] if sum(r[5]) >= MIN_PUPILS]
        elem = [r for r in rows if r[0] == "e"]
        low, high = sum(sum(r[5][:2]) for r in elem), sum(sum(r[5][4:]) for r in elem)
        self.base = high / low
        self.grid = {"e": collections.defaultdict(list), "m": collections.defaultdict(list)}
        for kind, name, la, ln, region, grades, classes, moves in rows:
            s = {"name": name, "region": region, "la": la, "ln": ln, "g": grades, "size": round(sum(grades) / classes, 1)}
            net = [(m[0] - m[1]) / m[2] for m in moves if m]
            s["net"] = min(net) if net else 0.0
            if kind == "e":
                s["up"] = (sum(grades[4:]) + 20) / (sum(grades[:2]) + 20 / self.base) / self.base
                s["demand"] = min(math.log(s["up"]) / UP_UNIT, s["net"] / NET_UNIT)
            self.grid[kind][(int(la / CELL), int(ln / CELL))].append(s)

    def near(self, kind, la, ln, k, limit):
        cy, cx = int(la / CELL), int(ln / CELL)
        hits = [(km(la, ln, s["la"], s["ln"]), s) for y in (cy - 1, cy, cy + 1) for x in (cx - 1, cx, cx + 1)
                for s in self.grid[kind].get((y, x), ())]
        return sorted((h for h in hits if h[0] <= limit), key=lambda h: h[0])[:k]

    def raw(self, la, ln, name=None):
        """(초등 수요, 중학교 학급당 학생 수, 화면에 적을 초등학교, 가까운 중학교). 학교가 없으면 None."""
        e, m = self.near("e", la, ln, 3, 2.0), self.near("m", la, ln, 4, 3.0)
        if not e or not m:
            return None
        # 화면에 적는 학교는 통학거리에 쓰는 학교와 맞춘다. 두 자료의 좌표가 조금 달라 순서가 바뀔 수 있다.
        shown = next((h for h in e if name and h[1]["name"].endswith(name.removeprefix("서울"))), e[0])
        avg = lambda hits, key, scale: (sum(s[key] * math.exp(-d / scale) for d, s in hits)
                                        / sum(math.exp(-d / scale) for d, _ in hits))
        return avg(e, "demand", 0.4), avg(m, "size", 0.8), shown, m[0]


def percentiles(values):
    order = sorted(values)
    n = len(order)
    return [(bisect.bisect_left(order, v) + bisect.bisect_right(order, v)) / 2 / n for v in values]


def attach(records, doc):
    """좌표가 있는 단지마다 rec['sc'] = {i: 지수, e: [초등학교, m, 1학년, 6학년, 순유입%], m: [중학교, m, 학급당]}"""
    schools = Schools(doc)
    hits = [(r, schools.raw(r["la"], r["ln"], (r.get("el") or [None])[0])) for r in records if r.get("la") and r.get("ln")]
    hits = [(r, h) for r, h in hits if h]
    pe, pm = percentiles([h[0] for _, h in hits]), percentiles([h[1] for _, h in hits])
    mix = percentiles([W_ELEM * a + W_MID * b for a, b in zip(pe, pm)])
    for (r, (_, _, (de, e), (dm, m))), p in zip(hits, mix):
        r["sc"] = {"i": max(1, min(100, round(p * 100))),
                   "e": [e["name"], round(de * 1000), e["g"][0], e["g"][5], round(e["net"] * 100, 1)],
                   "m": [m["name"], round(dm * 1000), m["size"]]}
    return len(hits)
