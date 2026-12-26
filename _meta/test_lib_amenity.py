import unittest

import build_amenities as BA
import lib_amenity as LA


def doc(cells, parks=(), hospitals=()):
    keys = sorted(cells)
    return {"cells": {"k": [b - a for a, b in zip([0, *keys], keys)], "v": [[cells[k][i] for k in keys] for i in range(4)]},
            "parks": list(parks), "hospitals": list(hospitals)}


LA0, LN0 = 37.5005, 127.0005


class AmenityTests(unittest.TestCase):
    def one(self, d, **rec):
        r = {"la": LA0, "ln": LN0, **rec}
        LA.attach([r], d)
        return r.get("am")

    def test_radius(self):
        near, mid, far = BA.cell(LA0, LN0), BA.cell(LA0 + 0.007, LN0), BA.cell(LA0 + 0.012, LN0)
        am = self.one(doc({near: (1, 2, 3, 4), mid: (10, 20, 30, 40), far: (100, 200, 300, 400)}))
        self.assertEqual((am["a"], am["c"], am["s"], am["n"]), (11, 2, 3, 4))  # 학원만 1km, 나머지는 500m

    def test_park_uses_edge_not_centre(self):
        big = ["큰공원", LA0 + 0.009, LN0, 3_141_593]      # 반지름 1km, 중심까지 약 1km
        small = ["작은공원", LA0 + 0.003, LN0, 10_000]
        am = self.one(doc({}, [small, big], [["병원", LA0 + 0.018, LN0]]))
        self.assertEqual(am["p"], ["큰공원", 0])
        self.assertAlmostEqual(am["h"][1], 1997, delta=5)

    def test_nothing_nearby(self):
        am = self.one(doc({}, [["먼공원", LA0 + 0.04, LN0, 10_000]]))
        self.assertEqual(am, {"a": 0, "c": 0, "s": 0, "n": 0})
        self.assertIsNone(self.one(doc({}), la=None))

    def test_category(self):
        self.assertEqual(BA.category("교육", "일반 교육", "입시·교과학원"), 0)
        self.assertIsNone(BA.category("교육", "기타 교육", "태권도/무술학원"))
        self.assertEqual(BA.category("보건의료", "의원", "내과/소아과 의원"), 1)
        self.assertIsNone(BA.category("보건의료", "의원", "성형외과 의원"))
        self.assertEqual(BA.category("음식", "주점", "요리 주점"), 3)
        self.assertEqual(BA.category("음식", "한식", "국/탕/찌개류"), 2)
        self.assertEqual(BA.category("숙박", "일반 숙박", "여관/모텔"), 3)


if __name__ == "__main__":
    unittest.main()
