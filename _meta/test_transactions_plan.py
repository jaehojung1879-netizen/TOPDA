#!/usr/bin/env python3
"""실거래 수집 순서. 이름이 같은 단지의 지번이 없는 동을 먼저 채운다."""
import datetime as dt
import unittest

import collect_transactions as T
import lib_pdata as L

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


class RegionCodeTests(unittest.TestCase):
    """2026-07 행정구역 개편. 인천 검단구 코드가 빠져 검단 단지가 반년 동안 수집되지 않았다."""

    def setUp(self):
        self.probe, L._lawd_resolved = L._trade_count, {}
        self.live = {"28275", "28290", "12240", "12270", "41591"}
        L._trade_count = lambda code, ym, key: int(code in self.live)

    def tearDown(self):
        L._trade_count, L._lawd_resolved = self.probe, {}

    def test_split_and_replaced_codes(self):
        codes = T.refresh_codes({}, {}, "k", ["202612", "202611"])
        self.assertEqual(codes["인천 서구"], ["28275", "28290"])
        self.assertEqual(codes["광주 서구"], ["12240"])
        self.assertEqual(codes["광주 남구"], ["12270"])

    def test_new_code_refetches_every_month_once(self):
        months = ["202612", "202611", "202610", "202609"]
        fetched = {f"인천 서구|{ym}": "2026-12-27" for ym in months}
        fetched["서울 중구|202609"] = "2026-12-27"
        saved = {"인천 서구": ["28275"], "경기 화성시": ["41591"], "광주 서구": ["12240"], "광주 남구": ["12270"]}
        codes = T.refresh_codes(saved, fetched, "k", months)
        self.assertEqual(list(fetched), ["서울 중구|202609"])
        again = {f"인천 서구|{ym}": "2026-12-28" for ym in months}
        L._lawd_resolved = {}
        T.refresh_codes(codes, again, "k", months)
        self.assertEqual(len(again), 4)

    def test_renamed_address(self):
        self.assertEqual(L.address_variants("광주 서구 치평동 1200"), ["광주 서구 치평동 1200", "전남광주통합특별시 서구 치평동 1200"])
        self.assertEqual(L.address_variants("인천 서구 당하동 1")[1], "인천 검단구 당하동 1")
        self.assertEqual(L.address_variants("경기 광주시 태전동 1"), ["경기 광주시 태전동 1"])

    def test_failed_probe_keeps_known_code(self):
        self.live = {"28275"}   # 검단구 확인 요청이 이번에만 실패
        codes = T.refresh_codes({"인천 서구": ["28275", "28290"]}, {}, "k", ["202612"])
        self.assertEqual(codes["인천 서구"], ["28275", "28290"])


if __name__ == "__main__":
    unittest.main()
