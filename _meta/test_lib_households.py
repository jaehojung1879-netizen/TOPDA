"""세대수 대조 규칙 테스트. 사례는 2027-01-02 점검에서 나온 실제 값이다."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import collect_building_ledger as CB  # noqa: E402
import lib_households as H  # noqa: E402


def row(name, households, lot="1", built=1995):
    return (lot, name, households, built)


def decide(households, me, lot=None, kin=None, others=None, **kw):
    lot, kin = lot or [me], kin or [me]
    return H.decide(households, me, lot, kin, others or [*lot, *kin], me[3], **kw)


class TestDecide(unittest.TestCase):
    def test_small_gap_is_kept(self):
        """시점 차이로 몇 세대 다른 값은 건드리지 않는다."""
        self.assertEqual(decide(1000, row("가", 990))[0::2], (1000, "일치"))

    def test_partial_ledger_value_is_raised(self):
        self.assertEqual(decide(112, row("신반포2", 1572))[0::2], (1572, "작음"))

    def test_exact_multiple_is_a_double_count(self):
        self.assertEqual(decide(840, row("수지삼성2차", 420))[0::2], (420, "겹침"))

    def test_split_complex_keeps_the_whole(self):
        lot = [row("기자촌1단지", 1848), row("기자촌2단지", 2188), row("기자촌3단지", 1504)]
        hh, group, why = decide(5540, lot[0], lot, lot)
        self.assertEqual((hh, len(group), why), (5540, 3, "전체"))

    def test_whole_can_leave_out_a_rental_block(self):
        kin = [row("서울대입구1단지", 711, "1"), row("서울대입구2단지", 565, "2"), row("서울대입구3단지", 206, "3")]
        hh, group, why = decide(1276, kin[0], kin=kin)
        self.assertEqual((hh, len(group), why), (1276, 2, "전체"))

    def test_sum_of_two_different_complexes_is_split_back(self):
        """군자주공9에 9단지와 10단지의 합이 붙어 있었다."""
        me, other = row("군자주공9", 540, "1"), row("군자주공10", 790, "2")
        self.assertEqual(decide(1330, me, others=[me, other])[0::2], (540, "옆 단지 섞임"))

    def test_rental_units_are_kept_only_for_later_buildings(self):
        self.assertEqual(decide(5150, row("남산타운", 3116, built=2002), ledger=True)[2], "임대 포함")
        self.assertEqual(decide(1812, row("시범", 1584, built=1971), ledger=True)[0::2], (1584, "다른 값"))

    def test_numbered_halves_of_one_lot_become_one_complex(self):
        lot = [row("상계주공14(고층)", 2025), row("상계주공14(저층)", 240)]
        self.assertEqual(decide(1635, lot[0], lot, lot)[0::2], (2265, "전체로 맞춤"))

    def test_builder_names_on_one_lot_stay_separate(self):
        lot = [row("효자촌(대우)", 576), row("효자촌(럭키)", 308), row("효자촌(화성)", 564)]
        self.assertEqual(decide(972, lot[0], lot, lot)[0], 576)

    def test_blank_is_filled(self):
        self.assertEqual(decide(None, row("가", 300))[0::2], (300, "빈칸"))


class TestApply(unittest.TestCase):
    FIXES = {"서울 가구|나|다동": [5540, 1848], "서울 가구|라|다동": [420], "서울 가구|라|마동": [77]}

    def test_split_complex_gets_both_sizes(self):
        rec = {"n": "나", "d": "다동", "hh": 100}
        H.apply(rec, self.FIXES, "서울 가구")
        self.assertEqual((rec["hh"], rec["ho"]), (5540, 1848))

    def test_other_region_is_untouched(self):
        rec = {"n": "나", "d": "다동", "hh": 100}
        H.apply(rec, self.FIXES, "부산 가구")
        self.assertEqual(rec["hh"], 100)
        self.assertNotIn("ho", rec)

    def test_by_name_drops_ambiguous_names(self):
        self.assertEqual(H.by_name(self.FIXES), {"서울 가구|나": 1848})


class TestLedgerOnce(unittest.TestCase):
    def test_repeated_recap_rows_count_once(self):
        r = {"bldNm": "삼성", "hhldCnt": 420, "fmlyCnt": 0, "useAprDay": "19981201"}
        self.assertEqual(len(CB.once([dict(r), dict(r)])), 1)

    def test_different_buildings_are_both_kept(self):
        r = {"bldNm": "1단지", "hhldCnt": 420, "fmlyCnt": 0, "useAprDay": "19981201"}
        self.assertEqual(len(CB.once([r, {**r, "bldNm": "2단지"}])), 2)


if __name__ == "__main__":
    unittest.main()
