import json
import os
import unittest

import lib_school as LS

HERE = os.path.dirname(os.path.abspath(__file__))


def school(kind, name, la, grades, classes=12, moves=None):
    return [kind, name, la, 127.0, "가구", grades, classes, moves or [[10, 10, 600], [10, 10, 600]]]


class SchoolTests(unittest.TestCase):
    def setUp(self):
        flat = [100] * 6
        self.doc = {"rows": [
            school("e", "평범", 37.0, flat),
            school("e", "학군", 37.2, [60, 70, 90, 110, 130, 140], moves=[[80, 10, 600], [70, 10, 600]]),
            school("e", "노후", 37.4, [60, 70, 90, 110, 130, 140], moves=[[10, 30, 600], [10, 30, 600]]),
            school("e", "입주", 37.6, [140, 130, 110, 90, 70, 60], moves=[[200, 10, 600], [200, 10, 600]]),
            school("e", "꼬마", 37.0, [2, 2, 2, 2, 2, 2], 6),
        ] + [school("m", "중" + str(i), la, [100, 100, 100]) for i, la in enumerate((37.0, 37.2, 37.4, 37.6))]}

    def test_demand_needs_both_signals(self):
        s = LS.Schools(self.doc)
        d = {n: s.raw(la, 127.0)[0] for n, la in (("평범", 37.0), ("학군", 37.2), ("노후", 37.4), ("입주", 37.6))}
        self.assertEqual(max(d, key=d.get), "학군")
        self.assertGreater(d["학군"], 0.5)
        self.assertLess(d["노후"], 0)   # 고학년은 많지만 빠져나간다
        self.assertLess(d["입주"], 0)   # 많이 들어오지만 저학년이 더 많다

    def test_small_school_is_ignored(self):
        self.assertEqual(LS.Schools(self.doc).raw(37.0, 127.0)[2][1]["name"], "평범")

    def test_attach_skips_records_without_position(self):
        recs = [{"la": 37.2, "ln": 127.0}, {"la": 37.4, "ln": 127.0}, {"la": 35.0, "ln": 127.0}, {}]
        self.assertEqual(LS.attach(recs, self.doc), 2)
        self.assertGreater(recs[0]["sc"]["i"], recs[1]["sc"]["i"])
        self.assertNotIn("sc", recs[2])
        self.assertNotIn("sc", recs[3])

    def test_published_file(self):
        with open(os.path.join(HERE, "..", "data", "schools.json"), encoding="utf-8") as f:
            doc = json.load(f)
        kinds = [r[0] for r in doc["rows"]]
        self.assertGreater(kinds.count("e"), 5500)
        self.assertGreater(kinds.count("m"), 3000)
        self.assertTrue(all(33 < r[2] < 39 and 124 < r[3] < 132 for r in doc["rows"]))


if __name__ == "__main__":
    unittest.main()
