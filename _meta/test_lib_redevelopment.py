import json
import os
import unittest

import lib_redevelopment as Z

HERE = os.path.dirname(os.path.abspath(__file__))


def rec(n, d="잠원동", by=1984, hh=300):
    return {"n": n, "d": d, "by": by, "hh": hh}


def zone(name, lot, hh=0, **more):
    return {"rk": "서울 서초구", "name": name, "lot": lot, "hh": hh, "type": "재건축", "stage": "조합설립", **more}


class ParseLot(unittest.TestCase):
    def test_shapes(self):
        known = {"목동", "문래동5가", "원효로4가", "망우동", "중곡동", "신정동"}
        for text, want in (("양천구목동902", ("목동", 902, 0)), ("문래동5가22", ("문래동5가", 22, 0)), ("원효로4가118-16", ("원효로4가", 118, 16)),
                           ("망우본동178-1", ("망우동", 178, 1)), ("중곡4동18-24", ("중곡동", 18, 24)), ("양천구신정동314번지일대", ("신정동", 314, 0)),
                           ("양천구목동산12", None), ("없는동1-1", None), ("", None), (None, None)):
            self.assertEqual(Z.parse_lot(text, "양천구", known), want, text)


class Names(unittest.TestCase):
    def test_same(self):
        self.assertEqual(Z.plain("목동신시가지14", "신정동"), Z.plain("목동14단지", "신정동"))
        self.assertEqual(Z.plain("한강맨숀", "이촌동"), Z.plain("한강맨션아파트", "이촌동"))
        self.assertNotEqual(Z.plain("우성1", "잠실동"), Z.plain("우성4차", "잠실동"))

    def test_bundle(self):
        self.assertEqual(Z.names_of("신반포19차,25차", "잠원동"), {"신반포19", "신반포25"})
        self.assertEqual(Z.names_of("개포주공6,7단지", "개포동"), {Z.plain("개포주공6단지", "개포동"), Z.plain("개포주공7단지", "개포동")})


class Match(unittest.TestCase):
    def run_match(self, z, *pairs):
        records = [r for r, _ in pairs]
        return [(r["n"], why) for _, r, why in Z.match([z], records, {id(r): lot for r, lot in pairs if lot})]

    def test_lot(self):
        self.assertEqual(self.run_match(zone("신반포7차", "잠원동65-32"), (rec("신반포7"), (65, 32)), (rec("다른집"), (65, 33))), [("신반포7", "지번")])

    def test_same_main_lot_is_not_enough(self):
        # 이촌동 300번지처럼 본번 하나를 여러 단지가 나눠 쓴다. 세대수까지 비슷해도 이름이 다르면 잇지 않는다.
        self.assertEqual(self.run_match(zone("왕궁아파트", "잠원동300-11", 250), (rec("삼익", hh=252), (300, 301))), [])
        self.assertEqual(self.run_match(zone("왕궁아파트", "잠원동300-11", 250), (rec("왕궁", hh=50), (300, 12))), [("왕궁", "본번+이름")])

    def test_name_needs_households(self):
        z = zone("우성아파트", "잠원동10", 300)
        self.assertEqual(self.run_match(z, (rec("우성", hh=310), None)), [("우성", "이름+세대수")])
        self.assertEqual(self.run_match(z, (rec("우성", hh=900), None)), [])
        self.assertEqual(self.run_match(z, (rec("우성", hh=None), (11, 0))), [])

    def test_new_building_and_other_dong(self):
        z = zone("신반포7차", "잠원동65-32")
        self.assertEqual(self.run_match(z, (rec("새집", by=2020), (65, 32)), (rec("신반포7", d="반포동"), (65, 32)), (rec("모름", by=None), (65, 32))), [])


    def test_sibling_on_the_same_lot(self):
        z = zone("신반포7차", "잠원동65-32")
        self.assertEqual(self.run_match(z, (rec("신반포7"), (65, 32)), (rec("신반포8"), (65, 32))), [("신반포7", "지번")])

    def test_name_without_households(self):
        z = zone("우성아파트", "잠원동10")
        del z["hh"]
        self.assertEqual(self.run_match(z, (rec("우성"), (11, 0))), [("우성", "동+이름")])
        self.assertEqual(self.run_match(z, (rec("우성"), (11, 0)), (rec("우성아파트"), (12, 0))), [])


class MatchNames(unittest.TestCase):
    """지번이 없는 국토교통부 자료와 시 고시"""

    def names(self, z, *records):
        z = {"rk": "경기 남양주시", "type": "재건축", "stage": "추진위", **z}
        return [(r["d"], r["n"]) for _, r, _ in Z.match([z], list(records), {})]

    def test_only_when_one_dong_has_the_name(self):
        a, b = rec("삼익", "파장동"), rec("삼익", "정자동")
        self.assertEqual(self.names({"name": "1구역(삼익아파트)"}, a), [("파장동", "삼익")])
        self.assertEqual(self.names({"name": "1구역(삼익아파트)"}, a, b), [])
        self.assertEqual(self.names({"name": "1구역(삼익아파트)", "dong": "정자동", "as": "삼익"}, a, b), [("정자동", "삼익")])

    def test_zone_name_tells_the_dong(self):
        here, there = rec("서울", "평내동"), rec("진주(1차)", "오남읍 오남리")
        self.assertEqual(self.names({"name": "평내1(진주아파트)"}, here, there), [])
        self.assertEqual(self.names({"name": "평내1(서울아파트)"}, here, there), [("평내동", "서울")])

    def test_bundle_and_suffix(self):
        rows = [rec(f"주공{i}", "하안동") for i in (1, 10, 11)]
        self.assertEqual(self.names({"name": "하안주공10·11단지"}, *rows), [("하안동", "주공10"), ("하안동", "주공11")])
        self.assertEqual(self.names({"name": "장원맨션재건축사업"}, rec("장원맨션", "범어동")), [("범어동", "장원맨션")])
        self.assertEqual(self.names({"name": "115-12"}, *rows), [])

    def test_notice_uses_exact_names(self):
        z = {"name": "은하마을", "dong": "중동", "is": ["은하마을(대우)"], "by": ["부천시 고시", "2026-08"], "stage": "시행자지정"}
        a, b = rec("은하마을(대우)", "중동"), rec("은하마을(동부)", "중동")
        self.assertEqual(self.names(z, a, b), [("중동", "은하마을(대우)")])
        Z.attach({"경기 부천시 원미구": [a, b]}, {"zones": [{"rk": "경기 부천시 원미구", "type": "재건축", **z}]}, {"map": {}, "by_dong": {}})
        self.assertEqual(a["rz"], ["재건축", "시행자지정", "은하마을", None, None, ["부천시 고시", "2026-08"]])


class Attach(unittest.TestCase):
    def test_later_stage_wins_and_wrong_address_is_ignored(self):
        a, b = rec("신반포7"), rec("신반포8")
        addr = {"map": {"서울 서초구|신반포7": {"addr": "서울 서초구 잠원동 65-32", "bun": "0065", "ji": "0032"},
                        "서울 서초구|신반포8": {"addr": "서울 서초구 반포동 65-32", "bun": "0065", "ji": "0032"}}, "by_dong": {}}
        zones = [zone("가", "잠원동65-32", stage="관리처분", move=["2026-01", "2026-05"]), zone("나", "잠원동65-32", stage="추진위")]
        self.assertEqual(Z.attach({"서울 서초구": [a, b]}, {"zones": zones}, addr), (1, 2))
        self.assertEqual(a["rz"], ["재건축", "관리처분", "가", "2026-01", "2026-05"])
        self.assertNotIn("rz", b)


class Data(unittest.TestCase):
    def test_file(self):
        with open(os.path.join(HERE, "..", "data", "redevelopment.json"), encoding="utf-8") as f:
            doc = json.load(f)
        for z in doc["zones"]:
            self.assertIn(z["stage"], Z.STAGES)
            self.assertIn(z["type"], ("재건축", "재개발"))
            self.assertIn(z["rk"].split()[0], doc["sources"])
            if "lot" not in z:
                self.assertNotEqual(z["stage"], "착공", z)   # 이미 헐린 단지다
            if "by" in z:
                self.assertRegex(" ".join(z["by"]), r"^\S+시 고시 20\d\d-(0[1-9]|1[0-2])$")
            for m in z.get("move", []):
                self.assertRegex(m or "2026-01", r"^20\d\d-(0[1-9]|1[0-2])$")

    def test_notice_names_exist(self):
        """고시 목록의 단지 이름이 실거래 자료의 표기와 어긋나면 조용히 빠지므로 여기서 막는다."""
        with open(os.path.join(HERE, "..", "data", "redevelopment.json"), encoding="utf-8") as f:
            zones = [z for z in json.load(f)["zones"] if "is" in z]
        with open(os.path.join(HERE, "..", "site", "assets", "complex_addr.json"), encoding="utf-8") as f:
            addr = json.load(f)["map"]
        self.assertGreater(len(zones), 10)
        self.assertEqual([(z["rk"], n) for z in zones for n in z["is"] if f"{z['rk']}|{n}" not in addr], [])


if __name__ == "__main__":
    unittest.main()
