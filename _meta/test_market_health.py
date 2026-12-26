import datetime as dt
import unittest

import market_health as H

D = dt.date(2026, 12, 27)
M = lambda day, as_of="2026-11": {"collected_at": day, "as_of": as_of}
OK = {"end": "2026-11"}


class MarketHealth(unittest.TestCase):
    def test_need(self):
        for day, want in (("2026-12-27", False), ("2026-12-26", False), ("2026-12-25", True), ("", True), (None, True)):
            self.assertEqual(H.need(M(day), D), want, day)

    def test_quiet_until_two_days_fail(self):
        self.assertIsNone(H.report(M("2026-12-27"), OK, D))
        self.assertIsNone(H.report(M("2026-12-25"), OK, D))
        self.assertIsNone(H.report(M("2026-12-25"), {}, D))
        self.assertIn("2026-12-24", H.report(M("2026-12-24"), OK, D))

    def test_history_behind(self):
        body = H.report(M("2026-12-27", "2026-12"), OK, D)
        self.assertIn("2026-11 까지", body)
        self.assertNotIn("월간 지수(", body)
        self.assertIn("아직 받지 못함", H.report(M("2026-12-27"), {}, D))


if __name__ == "__main__":
    unittest.main()
