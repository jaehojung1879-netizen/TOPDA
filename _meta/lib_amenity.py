"""단지마다 주변 학원·의원·가게·유흥업소 수와 가까운 공원·종합병원을 붙인다. 자료는 build_amenities.py.

rec["am"] = {a: 1km 안 학원, c: 500m 안 의원·약국, s: 500m 안 가게·음식점, n: 500m 안 주점·노래방·모텔,
             p: [공원, m], h: [종합병원, m]}
개수는 110m 칸으로 센 어림값이다. 공원 거리는 대표 좌표에서 면적이 같은 원의 반지름을 뺀 값이라 길쭉한 공원은 틀릴 수 있다.
"""
import collections
import itertools
import math

LAT_M, LNG_M = 110_950, 111_320
BUCKET = 0.05               # 공원·병원을 찾는 격자. 약 5km


def meters(la1, ln1, la2, ln2):
    return math.hypot((la1 - la2) * LAT_M, (ln1 - ln2) * LNG_M * math.cos(math.radians(la1)))


class Amenities:
    def __init__(self, doc):
        cells = doc["cells"]
        self.cells = dict(zip(itertools.accumulate(cells["k"]), zip(*cells["v"])))
        self.parks = self._bucket([n, la, ln, math.sqrt(a / math.pi)] for n, la, ln, a in doc["parks"])
        self.hospitals = self._bucket([n, la, ln, 0] for n, la, ln in doc["hospitals"])

    @staticmethod
    def _bucket(rows):
        out = collections.defaultdict(list)
        for r in rows:
            out[(int(r[1] / BUCKET), int(r[2] / BUCKET))].append(r)
        return out

    def count(self, la, ln):
        y, x = int(la * 1000), int(ln * 1000)
        n = [0, 0, 0, 0]
        for dy in range(-10, 11):
            for dx in range(-13, 14):
                v = self.cells.get((y + dy) * 1_000_000 + x + dx)
                if not v:
                    continue
                d = meters(la, ln, (y + dy + 0.5) / 1000, (x + dx + 0.5) / 1000)
                if d < 1000:
                    n[0] += v[0]
                if d < 500:
                    n[1] += v[1]
                    n[2] += v[2]
                    n[3] += v[3]
        return n

    @staticmethod
    def nearest(table, la, ln, limit):
        y, x = int(la / BUCKET), int(ln / BUCKET)
        hits = [(max(0.0, meters(la, ln, r[1], r[2]) - r[3]), r[0]) for a in (-1, 0, 1) for b in (-1, 0, 1) for r in table.get((y + a, x + b), ())]
        best = min(hits, default=None)
        return [best[1], round(best[0])] if best and best[0] <= limit else None


def attach(records, doc):
    found, n = Amenities(doc), 0
    for r in records:
        la, ln = r.get("la"), r.get("ln")
        if not la or not ln:
            continue
        a, c, s, night = found.count(la, ln)
        am = {"a": a, "c": c, "s": s, "n": night}
        for key, table, limit in (("p", found.parks, 3000), ("h", found.hospitals, 5000)):
            hit = found.nearest(table, la, ln, limit)
            if hit:
                am[key] = hit
        r["am"] = am
        n += 1
    return n
