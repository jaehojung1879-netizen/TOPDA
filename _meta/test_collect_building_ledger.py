#!/usr/bin/env python3
"""건축물대장 세대수 보강 테스트.

이 수집기가 틀리면 화면에 '엉뚱한 세대수'가 붙는다. 비어 있는 것보다 나쁘므로
값을 붙이지 않는 판단(총괄표제부 우선·상한 초과 버림·기존값 보존)을 집중적으로 굳힌다.
"""
import datetime as dt
import unittest
from unittest import mock

import collect_building_ledger as C


class LookupKeyTests(unittest.TestCase):
    def test_bun_and_ji_are_zero_padded(self):
        self.assertEqual(
            C.lookup_keys({"sgg": "11680", "umd": "10300", "bun": "12", "ji": "0"}),
            {"sgg": "11680", "umd": "10300", "bun": "0012", "ji": "0000"})

    def test_missing_ji_defaults_to_zero(self):
        self.assertEqual(
            C.lookup_keys({"sgg": "11680", "umd": "10300", "bun": "0012"})["ji"], "0000")

    def test_incomplete_keys_are_refused(self):
        """시군구·법정동·본번이 하나라도 없으면 부르지 않는다 — 엉뚱한 지번을 조회하게 된다."""
        for entry in ({"sgg": "11680", "umd": "10300"},
                      {"sgg": "11680", "bun": "0012"},
                      {"umd": "10300", "bun": "0012"},
                      {"addr": "서울 강남구 역삼동 1"},
                      {}):
            self.assertIsNone(C.lookup_keys(entry), entry)

    def test_legacy_string_entry_has_no_keys(self):
        self.assertIsNone(C.lookup_keys("서울 강남구 역삼동 736-1"))


class HouseholdsOfTests(unittest.TestCase):
    def test_recap_wins_over_title(self):
        """총괄표제부가 단지 총계다. 표제부만 보면 한 동을 단지 전체로 착각한다."""
        recap = [{"hhldCnt": "1059"}]
        title = [{"hhldCnt": "128", "mainPurpsCdNm": "공동주택(아파트)"}]
        self.assertEqual(C.households_of(recap, title), (1059, "recap.hhldCnt"))

    def test_title_sums_residential_buildings_when_recap_missing(self):
        """총괄표제부가 없는 단지는 주거용 동을 합산한다."""
        title = [{"hhldCnt": "128", "mainPurpsCdNm": "공동주택(아파트)"},
                 {"hhldCnt": "140", "mainPurpsCdNm": "공동주택(아파트)"}]
        self.assertEqual(C.households_of([], title), (268, "title.hhldCnt"))

    def test_commercial_building_is_excluded_from_sum(self):
        """부속 상가동을 더하면 안 된다."""
        title = [{"hhldCnt": "300", "mainPurpsCdNm": "공동주택(아파트)"},
                 {"hhldCnt": "12", "mainPurpsCdNm": "제2종근린생활시설"}]
        self.assertEqual(C.households_of([], title), (300, "title.hhldCnt"))

    def test_family_count_is_the_fallback_field(self):
        """오래된 대장은 세대수 칸을 비우고 가구수만 적는 경우가 있다."""
        self.assertEqual(C.households_of([{"hhldCnt": "0", "fmlyCnt": "48"}], []),
                         (48, "recap.fmlyCnt"))

    def test_household_count_wins_over_family_count(self):
        self.assertEqual(C.households_of([{"hhldCnt": "50", "fmlyCnt": "48"}], [])[0], 50)

    def test_ho_count_is_never_used(self):
        """호수는 오피스텔·도시형생활주택에서 세대수와 어긋난다 — 쓰지 않는다."""
        self.assertEqual(C.households_of([{"hoCnt": "300"}], []), (0, ""))

    def test_nothing_found(self):
        self.assertEqual(C.households_of([], []), (0, ""))
        self.assertEqual(C.households_of([{}], [{}]), (0, ""))


class IsResidentialTests(unittest.TestCase):
    def test_apartment_purposes_pass(self):
        for p in ("공동주택(아파트)", "아파트", "연립주택", "다세대주택", "주거시설"):
            self.assertTrue(C.is_residential({"mainPurpsCdNm": p, "hhldCnt": "10"}), p)

    def test_commercial_purposes_fail(self):
        for p in ("제1종근린생활시설", "제2종근린생활시설", "판매시설", "업무시설"):
            self.assertFalse(C.is_residential({"mainPurpsCdNm": p, "hhldCnt": "0"}), p)

    def test_missing_purpose_falls_back_to_household_count(self):
        """주용도가 비어 있으면 세대수 유무로 판단한다."""
        self.assertTrue(C.is_residential({"hhldCnt": "120"}))
        self.assertFalse(C.is_residential({"hhldCnt": "0"}))

    def test_etc_purpose_is_read_when_main_is_absent(self):
        self.assertTrue(C.is_residential({"etcPurps": "공동주택", "hhldCnt": "0"}))


class PlausibleTests(unittest.TestCase):
    def test_zero_and_negative_are_rejected(self):
        self.assertFalse(C.plausible(0))
        self.assertFalse(C.plausible(-5))

    def test_largest_real_complex_is_accepted(self):
        """국내 최대 단지는 9,510세대(헬리오시티)다."""
        self.assertTrue(C.plausible(9510))

    def test_absurd_value_is_rejected(self):
        """조회키가 어긋나면 다른 지번이 붙는다 — 상한으로 걸러낸다."""
        self.assertFalse(C.plausible(C.MAX_HOUSEHOLDS + 1))

    def test_boundary_is_inclusive(self):
        self.assertTrue(C.plausible(C.MAX_HOUSEHOLDS))


class BuildYearTests(unittest.TestCase):
    def test_earliest_approval_year_wins(self):
        """단지 연식은 첫 준공을 기준으로 본다."""
        items = [{"useAprDay": "20051130"}, {"useAprDay": "20030415"}]
        self.assertEqual(C.build_year_of(items), 2003)

    def test_out_of_range_years_are_dropped(self):
        """대장 오기(1070년 준공 등)를 그대로 쓰면 연식 조건이 망가진다."""
        far_future = str(dt.date.today().year + 50)
        self.assertIsNone(C.build_year_of([{"useAprDay": "10701231"},
                                           {"useAprDay": far_future + "0101"}]))

    def test_malformed_and_empty_values_are_ignored(self):
        self.assertIsNone(C.build_year_of([{"useAprDay": ""}, {"useAprDay": "엉망"},
                                           {"useAprDay": "20"}, {}]))

    def test_valid_value_survives_alongside_malformed(self):
        self.assertEqual(C.build_year_of([{"useAprDay": "엉망"}, {"useAprDay": "19981201"}]),
                         1998)


class StaleMissTests(unittest.TestCase):
    TODAY = dt.date(2026, 7, 30)

    def test_never_missed_is_a_target(self):
        self.assertTrue(C.stale_miss(None, self.TODAY))

    def test_recent_miss_is_skipped(self):
        """대장에 없는 지번을 매 실행 다시 부르면 예산을 전부 헛쓴다."""
        self.assertFalse(C.stale_miss("2026-07-20", self.TODAY))

    def test_old_miss_is_retried(self):
        self.assertTrue(C.stale_miss("2026-05-01", self.TODAY))

    def test_malformed_record_is_retried(self):
        self.assertTrue(C.stale_miss("엉망", self.TODAY))

    def test_boundary_day_is_retried(self):
        due = self.TODAY - dt.timedelta(days=C.MISS_RECHECK_DAYS)
        self.assertTrue(C.stale_miss(due.isoformat(), self.TODAY))


class TargetsTests(unittest.TestCase):
    TODAY = dt.date(2026, 7, 30)
    ADDR = {
        "서울 강남구|A": {"sgg": "11680", "umd": "10300", "bun": "1"},
        "서울 강남구|B": {"sgg": "11680", "umd": "10300", "bun": "2"},
        "서울 강남구|C": {"sgg": "11680", "umd": "10300", "bun": "3"},
        "서울 강남구|D": {"addr": "조회키 없음"},
    }

    def test_complex_with_households_is_skipped(self):
        """이미 채운 단지는 부르지 않는다 — K-apt 값을 덮어쓰면 서로 밀어낸다."""
        got = C.targets(self.ADDR, {"서울 강남구|A": {"households": 500}}, {}, self.TODAY)
        self.assertEqual([k for k, _ in got], ["서울 강남구|B", "서울 강남구|C"])

    def test_recent_miss_is_skipped(self):
        got = C.targets(self.ADDR, {}, {"서울 강남구|B": "2026-07-25"}, self.TODAY)
        self.assertEqual([k for k, _ in got], ["서울 강남구|A", "서울 강남구|C"])

    def test_entry_without_lookup_keys_is_skipped(self):
        got = C.targets(self.ADDR, {}, {}, self.TODAY)
        self.assertNotIn("서울 강남구|D", [k for k, _ in got])

    def test_location_only_entry_is_still_a_target(self):
        """좌표만 있고 세대수가 없는 항목은 보강 대상이다(세대수 유무로 판단해야 한다)."""
        hh = {"서울 강남구|A": {"lat": 37.5, "lng": 127.0}}
        self.assertIn("서울 강남구|A", [k for k, _ in C.targets(self.ADDR, hh, {}, self.TODAY)])

    def test_curated_complex_with_households_is_skipped(self):
        """apartments.json에 이미 세대수가 있으면 부르지 않는다 — 실측 1,300개가 낭비였다."""
        got = C.targets(self.ADDR, {}, {}, self.TODAY, {"서울 강남구|A"})
        self.assertEqual([k for k, _ in got], ["서울 강남구|B", "서울 강남구|C"])


class CuratedFilledTests(unittest.TestCase):
    def test_key_is_region_key_and_name(self):
        got = C.curated_filled([{"region_key": "서울 강남구", "name": "A", "households": 500}])
        self.assertEqual(got, {"서울 강남구|A"})

    def test_hidden_value_is_not_counted(self):
        self.assertEqual(C.curated_filled([{"region_key": "서울 마포구", "name": "A", "households": 2}], {"서울 마포구|A": 5}), set())

    def test_complex_without_households_is_not_counted(self):
        self.assertEqual(C.curated_filled([{"region_key": "서울 강남구", "name": "A"}]), set())

    def test_missing_region_key_still_produces_a_key(self):
        """지역키가 비면 파인더도 빈 문자열로 병합한다 — 같은 규약을 따른다."""
        self.assertEqual(C.curated_filled([{"name": "A", "households": 1}]), {"|A"})

    def test_empty_and_none_are_safe(self):
        self.assertEqual(C.curated_filled([]), set())
        self.assertEqual(C.curated_filled(None), set())


class ApplyResultTests(unittest.TestCase):
    def test_fills_empty_entry_and_records_source(self):
        hh = {}
        self.assertTrue(C.apply_result(hh, "서울 강남구|A", 500, "recap.hhldCnt", 2003))
        self.assertEqual(hh["서울 강남구|A"],
                         {"households": 500, "hh_src": "recap.hhldCnt", "built_year": 2003})

    def test_existing_households_are_never_overwritten(self):
        """K-apt 값이 정본에 가깝다. 덮어쓰면 매 실행 서로 값을 밀어낸다."""
        hh = {"서울 강남구|A": {"households": 300}}
        C.apply_result(hh, "서울 강남구|A", 999, "recap.hhldCnt", None)
        self.assertEqual(hh["서울 강남구|A"]["households"], 300)
        self.assertNotIn("hh_src", hh["서울 강남구|A"])

    def test_existing_build_year_is_never_overwritten(self):
        hh = {"서울 강남구|A": {"built_year": 1999}}
        C.apply_result(hh, "서울 강남구|A", 0, "", 2003)
        self.assertEqual(hh["서울 강남구|A"]["built_year"], 1999)

    def test_other_fields_are_preserved(self):
        """좌표·역·학교는 다른 수집기가 채운 값이다 — 건드리면 안 된다."""
        hh = {"서울 강남구|A": {"lat": 37.5, "lng": 127.0, "subway": {"station": "역"}}}
        C.apply_result(hh, "서울 강남구|A", 500, "recap.hhldCnt", None)
        self.assertEqual(hh["서울 강남구|A"]["lat"], 37.5)
        self.assertEqual(hh["서울 강남구|A"]["subway"], {"station": "역"})

    def test_build_year_alone_is_a_change(self):
        """세대수를 못 구해도 준공연도는 파인더의 연식 조건이 쓴다."""
        hh = {}
        self.assertTrue(C.apply_result(hh, "서울 강남구|A", 0, "", 2003))
        self.assertEqual(hh["서울 강남구|A"], {"built_year": 2003})

    def test_no_new_information_is_not_a_change(self):
        hh = {"서울 강남구|A": {"households": 300, "built_year": 1999}}
        self.assertFalse(C.apply_result(hh, "서울 강남구|A", 500, "recap.hhldCnt", 2003))


class FetchComplexTests(unittest.TestCase):
    KEYS = {"sgg": "11680", "umd": "10300", "bun": "0012", "ji": "0000"}

    @mock.patch("collect_building_ledger.L.get_items")
    def test_title_is_not_called_when_recap_is_complete(self, get_items):
        """총괄표제부로 끝나면 표제부는 부르지 않는다 — 호출을 절반으로 줄인다."""
        get_items.return_value = [{"hhldCnt": "1059", "useAprDay": "20200401"}]
        self.assertEqual(C.fetch_complex(self.KEYS, "key"), (1059, "recap.hhldCnt", 2020))
        self.assertEqual(get_items.call_count, 1)

    @mock.patch("collect_building_ledger.L.get_items")
    def test_title_is_called_when_recap_is_empty(self, get_items):
        get_items.side_effect = [
            [],
            [{"hhldCnt": "128", "mainPurpsCdNm": "공동주택(아파트)", "useAprDay": "19981101"}],
        ]
        self.assertEqual(C.fetch_complex(self.KEYS, "key"), (128, "title.hhldCnt", 1998))
        self.assertEqual(get_items.call_count, 2)

    @mock.patch("collect_building_ledger.L.get_items")
    def test_title_supplies_missing_build_year(self, get_items):
        """총괄표제부에 사용승인일이 비어 있으면 표제부에서 연도를 가져온다."""
        get_items.side_effect = [
            [{"hhldCnt": "1059"}],
            [{"hhldCnt": "500", "useAprDay": "20200401"}],
        ]
        households, src, year = C.fetch_complex(self.KEYS, "key")
        self.assertEqual((households, src, year), (1059, "recap.hhldCnt", 2020))

    @mock.patch("collect_building_ledger.L.get_items")
    def test_request_carries_the_lookup_keys(self, get_items):
        get_items.return_value = []
        C.fetch_complex(self.KEYS, "SVCKEY")
        params = get_items.call_args.args[1]
        self.assertEqual(params["sigunguCd"], "11680")
        self.assertEqual(params["bjdongCd"], "10300")
        self.assertEqual(params["bun"], "0012")
        self.assertEqual(params["ji"], "0000")
        self.assertEqual(params["serviceKey"], "SVCKEY")

    @mock.patch("collect_building_ledger.L.get_items")
    def test_recap_url_is_tried_first(self, get_items):
        get_items.return_value = []
        C.fetch_complex(self.KEYS, "key")
        self.assertEqual(get_items.call_args_list[0].args[0], C.RECAP_URL)
        self.assertEqual(get_items.call_args_list[-1].args[0], C.TITLE_URL)

    @mock.patch("collect_building_ledger.L.get_items")
    def test_empty_everywhere(self, get_items):
        get_items.return_value = []
        self.assertEqual(C.fetch_complex(self.KEYS, "key"), (0, "", None))


class FetchLedgerTests(unittest.TestCase):
    KEYS = {"sgg": "11680", "umd": "10300", "bun": "0012", "ji": "0000"}

    @mock.patch("collect_building_ledger.L.get_items")
    def test_pages_until_short_page(self, get_items):
        get_items.side_effect = [[{"hhldCnt": "1"}] * C.ROWS, [{"hhldCnt": "2"}] * 3]
        self.assertEqual(len(C.fetch_ledger(C.TITLE_URL, self.KEYS, "key")), C.ROWS + 3)
        self.assertEqual(get_items.call_count, 2)

    @mock.patch("collect_building_ledger.L.get_items")
    def test_page_loop_is_bounded(self, get_items):
        """응답이 계속 가득 차도 무한 루프에 빠지지 않아야 한다."""
        get_items.return_value = [{"hhldCnt": "1"}] * C.ROWS
        C.fetch_ledger(C.TITLE_URL, self.KEYS, "key")
        self.assertEqual(get_items.call_count, C.MAX_PAGES)


class MixedUseTests(unittest.TestCase):
    def test_mixed_use_tower_is_read_when_no_residential_building_exists(self):
        """주상복합은 주용도가 상가·업무시설로 적힌다. 버리면 세대수가 영영 빈다."""
        title = [{"hhldCnt": "118", "mainPurpsCdNm": "제2종근린생활시설"}]
        self.assertEqual(C.households_of([], title), (118, "mixed.hhldCnt"))

    def test_units_count_residential_owned_units_once(self):
        row = lambda ho, kind="전유", use="아파트", **k: {"hoNm": ho, "exposPubuseGbCdNm": kind, "mainPurpsCdNm": use, **k}
        items = [row("101"), row("101"), row("101", "공용"), row("102"), row("201", use="업무시설", etcPurps="오피스텔"),
                 row("202", use="공동주택", etcPurps="도시형생활주택(원룸형)"), row("1", use="소매점"), row("")]
        self.assertEqual(C.units_of(items), 3)

    @mock.patch("collect_building_ledger.L.get_items")
    def test_unfinished_unit_list_is_not_counted(self, get_items):
        """앞부분만 센 값은 실제보다 작은 틀린 값이다."""
        get_items.return_value = [{"hoNm": "1"}] * C.ROWS
        self.assertEqual(C.fetch_ledger(C.UNIT_URL, {"sgg": "1", "umd": "2", "bun": "3", "ji": "4"}, "k", 3, whole=True), [])


class NameLookupTests(unittest.TestCase):
    def test_same_complex_written_differently(self):
        for a, b in (("캐슬앤파밀리에시티 2단지", "캐슬앤파밀리에시티2단지 아파트"),
                     ("루원시티2차SKLeaders`VIEW", "루원시티 2차 SK 리더스뷰"),
                     ("평택화양휴먼빌퍼스트시티아파트", "화양 휴먼빌 퍼스트시티"),
                     ("송산신도시대방노블랜드더센트럴3차", "대방노블랜드 더 센트럴 3차")):
            self.assertTrue(C.same_name(a, b), (a, b))

    def test_neighbouring_complexes_stay_apart(self):
        for a, b in (("송도역서해그랑블", "송도역서해그랑블더파크"), ("우성꾸메마을I", "우성꾸메마을II"),
                     ("래미안서초에스티지", "래미안서초에스티지S"), ("e편한세상서울대입구2차", "e편한세상서울대입구2단지"),
                     ("캐슬앤파밀리에시티 2단지", "캐슬앤파밀리에시티 1단지"), ("캐슬앤파밀리에시티 2단지", "캐슬앤파밀리에시티"),
                     ("현대", "신현대"), ("학익SKVIEW", ""), ("", "")):
            self.assertFalse(C.same_name(a, b), (a, b))

    ROW = {"bldNm": "가람마을푸른숲", "bun": "12", "ji": "0", "hhldCnt": "500", "useAprDay": "20200301"}

    def test_year_must_agree_and_match_must_be_single(self):
        hit = lambda rows, year=2020, taken=(): C.by_name(rows, "가람마을푸른숲", year, taken)
        self.assertEqual(hit([self.ROW]), (500, 2020))
        self.assertEqual(hit([self.ROW], 2010), (0, None))
        self.assertEqual(hit([self.ROW], None), (0, None))
        self.assertEqual(hit([self.ROW, {**self.ROW, "bun": "13"}]), (0, None))
        self.assertEqual(hit([{**self.ROW, "useAprDay": ""}]), (0, None))
        self.assertEqual(hit([self.ROW], taken={("0012", "0000")}), (0, None))


class LookupFallbackTests(unittest.TestCase):
    """지번 하나로 안 풀리는 단지. 가짜 대장으로 부르는 순서와 결과를 함께 본다."""

    def ask(self, keys, need=1, year=2020, **book):
        calls = []

        def fake(url, params, **_):
            kind = {C.RECAP_URL: "recap", C.TITLE_URL: "title", C.UNIT_URL: "units"}[url]
            kind = kind if "bun" in params else "dong"
            calls.append((kind, params.get("platGbCd")))
            return book.get(kind, []) if params["pageNo"] == 1 else []
        with mock.patch("collect_building_ledger.L.get_items", side_effect=fake):
            out = C.fetch_complex(keys, "k", "가람마을푸른숲", year, need, C.DongRecaps("k"))
        return out, calls

    KEYS = {"sgg": "41570", "umd": "25324", "bun": "0012", "ji": "0000"}
    DONG = [{"bldNm": "가람마을 푸른숲", "bun": "0700", "ji": "0000", "hhldCnt": "2255", "useAprDay": "20200301"}]

    def test_provisional_lot_goes_straight_to_the_name(self):
        out, calls = self.ask({**self.KEYS, "bun": "0000"}, dong=self.DONG)
        self.assertEqual(out, (2255, "name.hhldCnt", 2020))
        self.assertEqual([c[0] for c in calls], ["dong"])

    def test_empty_household_field_falls_back_to_units(self):
        title = [{"hhldCnt": "0", "mainPurpsCdNm": "업무시설", "useAprDay": "20200301"}]
        units = [{"hoNm": str(i), "exposPubuseGbCdNm": "전유", "mainPurpsCdNm": "아파트"} for i in range(40)]
        self.assertEqual(self.ask(self.KEYS, 15, title=title, units=units)[0], (40, "units", 2020))

    def test_value_smaller_than_the_floor_is_not_accepted(self):
        """15층에서 거래된 단지의 4세대는 다른 건물 값이다."""
        title = [{"hhldCnt": "4", "mainPurpsCdNm": "단독주택", "useAprDay": "20200301"}]
        self.assertEqual(self.ask(self.KEYS, 15, title=title)[0], (0, "", 2020))

    def test_mountain_lot_uses_its_own_code(self):
        keys = C.lookup_keys({"addr": "경기 부천시 원미구 역곡동 산51-19", "sgg": "41192", "umd": "10700", "bun": "51", "ji": "19"})
        self.assertEqual({c[1] for c in self.ask(keys)[1] if c[0] != "dong"}, {"1"})
        self.assertNotIn("plat", C.lookup_keys({"addr": "인천 연수구 산곡동 12", "sgg": "1", "umd": "2", "bun": "12"}))

    def test_dong_list_is_read_once(self):
        with mock.patch("collect_building_ledger.L.get_items", return_value=self.DONG) as g:
            dong = C.DongRecaps("k")
            dong(self.KEYS), dong({**self.KEYS, "bun": "0099"})
        self.assertEqual(g.call_count, 1)

    def test_hidden_value_is_looked_up_again_and_replaced(self):
        addr = {"경기 김포시|A": {"sgg": "1", "umd": "2", "bun": "3"}}
        hh = {"경기 김포시|A": {"households": 4, "hh_src": "title.fmlyCnt"}}
        self.assertEqual(C.targets(addr, hh, {}, need={"경기 김포시|A": 4}), [])
        self.assertEqual(len(C.targets(addr, hh, {}, need={"경기 김포시|A": 15})), 1)
        self.assertTrue(C.apply_result(hh, "경기 김포시|A", 120, "units", None, 15))
        self.assertEqual(hh["경기 김포시|A"], {"households": 120, "hh_src": "units"})


class RunTests(unittest.TestCase):
    """main 을 끝까지 돌린다. 끊긴 단지는 한 번 더 부르고, 못 찾은 단지만 기록에 남긴다."""

    def test_retry_and_records(self):
        rk = "서울 강남구"
        deal = lambda apt, floor=10: {"region_key": rk, "region": rk + " 역삼동", "apt": apt, "floor": floor, "build_year": 2004}
        lot = lambda n: {"addr": f"{rk} 역삼동 {n}", "sgg": "11680", "umd": "10100", "bun": str(n), "ji": "0"}
        files = {C.COMPLEX_ADDR_JSON: {"map": {f"{rk}|{a}": lot(n) for a, n in (("끊김", 1), ("없음", 2), ("정상", 3))}},
                 C.HOUSEHOLDS_JSON: {"map": {}}, C.MISSES_JSON: {"map": {f"{rk}|정상": "2099-01-01"}}, C.APARTMENTS_JSON: {},
                 C.TRANSACTIONS_JSON: {"deals": [deal("끊김"), deal("없음"), deal("정상")]}}
        saved, seen = {}, []

        def fake(url, params, **_):
            bun = params.get("bun")
            if bun == "0001":
                seen.append(url)
                if len(seen) == 1:
                    raise OSError("Remote end closed connection")
            year = {"0001": "20041201", "0003": "19601201"}.get(bun)
            return [{"hhldCnt": "300", "useAprDay": year}] if year and url == C.RECAP_URL else []
        with mock.patch.object(C.L, "load_json", side_effect=lambda p, default=None: files.get(p, default)), \
                mock.patch.object(C.L, "save_json_safe", side_effect=lambda p, d, **k: saved.__setitem__(p, d) or True), \
                mock.patch.object(C.L, "key", return_value="k"), mock.patch.object(C.L, "get_items", side_effect=fake), \
                mock.patch("builtins.print"):
            C.main()
        got, misses = saved[C.HOUSEHOLDS_JSON]["map"], saved[C.MISSES_JSON]
        self.assertEqual(got[f"{rk}|끊김"], {"households": 300, "hh_src": "recap.hhldCnt", "built_year": 2004})
        # 옛 방법으로 못 찾은 기록은 비우고 다시 본다. 44년 어긋난 준공연도는 옛 건물 것이라 싣지 않는다.
        self.assertEqual(got[f"{rk}|정상"], {"households": 300, "hh_src": "recap.hhldCnt"})
        self.assertEqual(list(misses["map"]), [f"{rk}|없음"])
        self.assertEqual(misses["_meta"]["rule"], C.LOOKUP_RULE)


if __name__ == "__main__":
    unittest.main()
