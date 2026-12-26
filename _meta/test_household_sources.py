"""세대수 수집이 조용히 멈추지 않는지 확인한다(2026-12-26).

K-apt 기본정보 V4가 폐기된 뒤 매일 0건이었고, 건축물대장은 합쳐진 옛 단지명을 날마다 다시 채웠다.
네트워크 대신 가짜 응답으로 수집기 main 까지 돌린다.
"""
import datetime as dt
import io
import json
import os
import tempfile
import unittest
import urllib.error
from unittest import mock

import collect_apartments as CA
import collect_building_ledger as B
import collect_households as H
import lib_pdata as L

GONE = b'{"OpenAPI_ServiceResponse":{"cmmMsgHeader":{"errMsg":"NO_OPENAPI_SERVICE_ERROR","returnReasonCode":"12"}}}'


class RetiredVersion(unittest.TestCase):
    def test_gone_is_not_retried(self):
        calls = []

        def opener(req, timeout=0):
            calls.append(req.full_url)
            raise urllib.error.HTTPError(req.full_url, 400, "Bad Request", {}, io.BytesIO(GONE))
        with mock.patch("urllib.request.urlopen", opener), self.assertRaises(L.EndpointGone):
            L._request("https://apis.data.go.kr/x")
        self.assertEqual(len(calls), 1)

    def _info(self, alive):
        def items(url, params, **kw):
            if alive not in url:
                raise L.EndpointGone(url)
            return [{"kaptdaCnt": 3930, "kaptUsedate": "19860620", "kaptAddr": "서울특별시 노원구 월계동 13"}]
        with mock.patch.object(CA, "KAPT_INFO_OPS", list(CA.KAPT_INFO_OPS)), mock.patch.object(CA, "_info_op", None), \
                mock.patch.object(CA, "_info_diag", []), mock.patch.object(L, "get_items", items):
            return CA.kapt_info("A1", "k"), CA.kapt_info("A2", "k")

    def test_current_version(self):
        self.assertEqual(CA.KAPT_INFO_OPS[0], "AptBasisInfoServiceV6/getAphusBassInfoV6")
        self.assertEqual(self._info("V6/")[0][0], 3930)

    def test_next_version_is_found(self):
        first, second = self._info("AptBasisInfoServiceV8/getAphusBassInfoV8")
        self.assertEqual((first[0], second[0]), (3930, 3930))


class EndToEnd(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        d = self.dir.name
        self.p = {k: os.path.join(d, k + ".json") for k in ("households", "complex_addr", "transactions", "apartments", "misses", "coverage")}
        key = lambda bun: {"sgg": "11350", "umd": "10200", "bun": bun, "ji": "0000"}
        rk = "서울 노원구"
        deal = lambda apt, dong: {"region_key": rk, "region": f"{rk} {dong}", "apt": apt, "price": 1, "area_m2": 59}
        self.put("transactions", {"deals": [deal("미성", "하계동"), deal("미성", "월계동"), deal("미성", "월계동"), deal("청솔", "월계동")]})
        self.put("complex_addr", {"map": {f"{rk}|미성": {"addr": f"{rk} 하계동 1", **key("0001")},
                                          f"{rk}|청솔102동": {"addr": f"{rk} 월계동 9", **key("0009")},
                                          f"{rk}|청솔": {"addr": f"{rk} 월계동 9", **key("0009")}},
                                  "by_dong": {f"{rk}|미성|월계동": {"addr": f"{rk} 월계동 13", **key("0013")}}})
        self.put("households", {"map": {f"{rk}|미성": {"households": 685, "addr": f"{rk} 하계동 1"}}})
        self.put("apartments", {"apartments": [{"region_key": rk, "name": "다른단지", "households": 5, "region": rk}]})
        for m, names in ((B, ("HOUSEHOLDS_JSON", "COMPLEX_ADDR_JSON", "TRANSACTIONS_JSON", "APARTMENTS_JSON")),
                         (H, ("HOUSEHOLDS_JSON", "COMPLEX_ADDR_JSON", "TRANSACTIONS_JSON", "APARTMENTS_JSON"))):
            for n in names:
                self.patch(m, n, self.p[n[:-5].lower()])
        self.patch(B, "MISSES_JSON", self.p["misses"])
        self.patch(B, "DATA_DIR", d)
        self.patch(H, "COVERAGE_JSON", self.p["coverage"])
        self.patch(L, "key", lambda *a, **k: "k")

    def patch(self, obj, name, value):
        m = mock.patch.object(obj, name, value)
        m.start()
        self.addCleanup(m.stop)

    def put(self, name, data):
        with open(self.p[name], "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)

    def get(self, name):
        with open(self.p[name], encoding="utf-8") as f:
            return json.load(f)

    def test_ledger(self):
        asked = []

        def ledger(url, params, **kw):
            asked.append(params["bun"])
            return [{"hhldCnt": {"0013": 3930, "0009": 128}[params["bun"]], "useAprDay": "19860620"}]
        with mock.patch.object(L, "get_items", ledger):
            B.main()
            first = len(asked)
            B.main()
        hh = self.get("households")
        self.assertEqual(hh["by_dong"]["서울 노원구|미성|월계동"]["households"], 3930)
        self.assertEqual(hh["map"]["서울 노원구|청솔"]["households"], 128)
        self.assertEqual(hh["map"]["서울 노원구|미성"]["households"], 685)
        self.assertNotIn("서울 노원구|청솔102동", hh["map"])   # 원장에서 사라진 옛 이름은 부르지 않는다
        self.assertEqual((first, len(asked)), (2, 2))            # 두 번째 실행은 다시 부르지 않는다

    def test_ledger_auth_error_keeps_data(self):
        with mock.patch.object(L, "get_items", mock.Mock(side_effect=L.AuthError("x"))):
            B.main()
        self.assertEqual(self.get("households")["map"]["서울 노원구|미성"]["households"], 685)

    def test_kapt_fills_other_dong(self):
        kmap = {"sig": {}, "dong": {"월계동": {"미성": "A9"}}, "addr": {}, "names": {"A9": "월계미성"}, "n": 1, "n_dong": 1}
        self.patch(CA, "kapt_map", lambda code, key: kmap)
        self.patch(CA, "kapt_info", lambda code, key: (3930, 1986, "서울특별시 노원구 월계동 13"))
        self.patch(L, "resolve_lawd_codes", lambda *a: ["11350"])
        env = {k: v for k, v in os.environ.items() if k != "KAKAO_REST_API_KEY"}
        with mock.patch.dict(os.environ, env, clear=True):
            H.main()
        self.assertEqual(self.get("households")["by_dong"]["서울 노원구|미성|월계동"]["households"], 3930)
        self.assertEqual(self.get("households")["map"]["서울 노원구|미성"]["households"], 685)


class Counting(unittest.TestCase):
    def test_family_count_is_last_resort(self):
        self.assertEqual(B.households_of([{"fmlyCnt": 4}], [{"hhldCnt": 220, "mainPurpsCdNm": "공동주택"}]), (220, "title.hhldCnt"))

    def test_miss_with_year_only_waits(self):
        self.assertFalse(B.stale_miss(dt.date.today().isoformat()))


if __name__ == "__main__":
    unittest.main()
