#!/usr/bin/env python3
"""실거래 수집 순서. 이름이 같은 단지의 지번이 없는 동을 먼저 채운다."""
import datetime as dt
import unittest

import collect_transactions as T

RK = "서울 강남구"


def deal(apt, dong):
    return {"region_key": RK, "region": f"{RK} {dong}", "apt": apt}


class DongAddressTests(unittest.TestCase):
    PAIRS = {(RK, "202601"): [deal("현대", "역삼동"), deal("한양", "역삼동")],
             (RK, "202602"): [deal("현대", "도곡동"), deal("현대", "역삼동")],
             (RK, "202603"): [deal("한양", "역삼동")]}

    def test_only_same_name_complexes_and_fewest_months(self):
        self.assertEqual(T.dongs_without_address(self.PAIRS, {}), [(RK, "202602")])

    def test_known_address_is_not_asked_again(self):
        known = {f"{RK}|현대|도곡동": {}, f"{RK}|현대|역삼동": {}}
        self.assertEqual(T.dongs_without_address(self.PAIRS, known), [])

    def test_plan_puts_them_first_once(self):
        months = ["202606", "202605", "202604", "202603", "202602", "202601"]
        rest = lambda fetched: [j for j in T.plan(months, self.PAIRS, fetched, dt.date(2026, 6, 1), [(RK, "202602")])
                                if j[1] <= "202603"]
        self.assertEqual(rest({})[0], (RK, "202602"))
        done = {f"{RK}|202602": T.DONG_ADDR_SINCE}
        self.assertNotEqual(rest(done)[0], (RK, "202602"))
        self.assertEqual(len(rest({})), len(rest(done)))


if __name__ == "__main__":
    unittest.main()
