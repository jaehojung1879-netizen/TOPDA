#!/usr/bin/env python3
"""단지 주변 학원·의원·가게·유흥업소·공원·종합병원 → data/amenities.json.

상가정보가 분기마다 나오므로 석 달에 한 번 손으로 돌린다. 로그인·키가 필요 없는 공개 다운로드다.

  python3 _meta/build_complex_shards.py            # 단지 좌표가 필요하다
  python3 _meta/build_amenities.py <빈 폴더>        # 없는 파일은 내려받고(약 370MB) 이어서 변환한다

공공데이터포털 연결이 자주 끊긴다. 멈추면 같은 폴더로 다시 돌리면 이어서 받는다.

  shop.zip  소상공인시장진흥공단 상가(상권)정보       https://www.data.go.kr/data/15083033/fileData.do
  hira.zip  건강보험심사평가원 전국 병의원 및 약국 현황  https://www.data.go.kr/data/15051059/fileData.do
  park.json 전국도시공원정보표준데이터               https://www.data.go.kr/data/15012890/standard.do

가게를 하나씩 담지 않고 위경도 0.001도(약 110m×90m) 칸마다 개수만 담는다. 단지에서 1.3km 안의 칸만 남긴다.
"""
import concurrent.futures as cf
import csv
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
CX = os.path.join(HERE, "..", "site", "assets", "cx")
OUT = os.path.join(HERE, "..", "data", "amenities.json")
PORTAL = "https://www.data.go.kr"
FILES = {"shop.zip": "15083033", "hira.zip": "15051059"}
PARK_PK = "15012890"
PARK_MIN = 10_000          # ㎡. 어린이공원·소공원은 거의 모든 단지 옆에 있어 가려지지 않는다
MARGIN = 13, 16            # 칸 수(위도, 경도). 약 1.4km
# 실거래가 아직 안 들어와 단지 좌표가 없는 구. 칸이 없으면 첫 수집 뒤 학원·의원이 0곳으로 나온다.
# [남, 서, 북, 동] 행정구역 경계. 단지가 수집되고 나면 지워도 된다.
PENDING = {"광주 서구": (35.091, 126.800, 35.179, 126.910), "광주 남구": (35.052, 126.753, 35.152, 126.930),
           "인천 검단구": (37.559, 126.573, 37.640, 126.725)}

ACADEMY = {"입시·교과학원", "외국어학원"}
NOT_CARE = {"방사선 진단/병리 검사 의원", "성형외과 의원"}
DAILY = {"슈퍼마켓", "편의점", "채소/과일 소매업", "정육점", "반찬/식료품 소매업", "빵/도넛", "세탁소", "미용실", "꽃집",
         "문구/회화용품 소매업", "서점", "헬스장", "요가/필라테스 학원", "독서실/스터디 카페"}
NIGHT = {"노래방", "여관/모텔"}


def category(big, mid, small):
    """0 학원 · 1 의원·약국 · 2 가게·음식점 · 3 주점·노래방·모텔. 나머지는 None."""
    if small in ACADEMY:
        return 0
    if small == "약국" or (big == "보건의료" and mid == "의원" and small not in NOT_CARE):
        return 1
    if small in NIGHT or (big == "음식" and mid.strip() == "주점"):
        return 3
    if small in DAILY or big == "음식":
        return 2
    return None


# ── 내려받기 ──────────────────────────────────────────
def curl(url, referer, *extra):
    return subprocess.run(["curl", "-s", "-L", "-H", "X-Requested-With: XMLHttpRequest", "-H", f"Referer: {referer}", *extra, url],
                          capture_output=True).stdout


def retry(fn, what, tries=15):
    for _ in range(tries):
        try:
            got = fn()
            if got:
                return got
        except (ValueError, KeyError, AttributeError):
            pass
        time.sleep(2)
    sys.exit(f"! {what} 받기 실패. 잠시 뒤 같은 폴더로 다시 돌린다")


def is_zip(path):
    try:
        return bool(zipfile.ZipFile(path).namelist())
    except (OSError, zipfile.BadZipFile):
        return False


def fetch_zip(path, pk):
    page = f"{PORTAL}/data/{pk}/fileData.do"
    detail = retry(lambda: re.search(rb"fn_fileDataDown\('\d+', '([^']+)'", curl(page, page, "-m", "30")).group(1).decode(), pk)
    query = urllib.parse.urlencode({"publicDataDetailPk": detail, "publicDataPk": pk, "fileDetailSn": 1, "atchFileId": ""})
    fid = retry(lambda: re.search(rb"FILE_\d+", curl(f"{PORTAL}/tcs/dss/selectFileDataDownload.do?{query}", page, "-m", "30")).group(0).decode(), pk)
    retry(lambda: curl(f"{PORTAL}/cmm/cmm/fileDownload.do?atchFileId={fid}&fileDetailSn=1", page, "-C", "-", "-o", path) is not None and is_zip(path), pk)


def fetch_parks(path):
    page = f"{PORTAL}/data/{PARK_PK}/standard.do"
    call = lambda url: json.loads(curl(url, page, "-m", "60"))
    head = retry(lambda: call(f"{PORTAL}/download/columList.json?pk={PARK_PK}&ext=CSV"), "공원")
    rows, page_no = [], 1
    while len(rows) < head["totalCount"]:
        q = urllib.parse.urlencode({"publicDataPk": PARK_PK, "colNmList": head["tableVO"]["colNmList"], "totalCount": head["totalCount"],
                                    "svcTableNm": head["tableVO"]["svcTableNm"], "perPage": 10000, "page": page_no}, doseq=True)
        got = retry(lambda: call(f"{PORTAL}/download/standard.json?{q}"), "공원")
        got = got if isinstance(got, list) else next((v for v in got.values() if isinstance(v, list)), [])
        if not got:
            break
        rows += got
        page_no += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"rows": rows}, f, ensure_ascii=False)


# ── 변환 ──────────────────────────────────────────────
def cell(la, ln):
    return int(la * 1000) * 1_000_000 + int(ln * 1000)


def wanted_cells():
    with open(os.path.join(CX, "manifest.json"), encoding="utf-8") as f:
        name = json.load(f)["finder"]
    with open(os.path.join(CX, name), encoding="utf-8") as f:
        cols = json.load(f)["cols"]
    seen = {(int(la * 1000), int(ln * 1000)) for la, ln in zip(cols["la"], cols["ln"]) if la}
    dy, dx = MARGIN
    for s, w, n, e in PENDING.values():
        seen |= {(y, x) for y in range(int(s * 1000), int(n * 1000) + 1, dy) for x in range(int(w * 1000), int(e * 1000) + 1, dx)}
    return {(y + a) * 1_000_000 + x + b for y, x in seen for a in range(-dy, dy + 1) for b in range(-dx, dx + 1)}


def count_shops(args):
    path, name, keep = args
    grid = {}
    with zipfile.ZipFile(path) as z, io.TextIOWrapper(z.open(name), encoding="utf-8-sig") as f:
        rows = csv.reader(f)
        head = next(rows)
        big, mid, small, x, y = (head.index(k) for k in ("상권업종대분류명", "상권업종중분류명", "상권업종소분류명", "경도", "위도"))
        for r in rows:
            k = category(r[big], r[mid], r[small])
            if k is None:
                continue
            try:
                c = cell(float(r[y]), float(r[x]))
            except ValueError:
                continue
            if c in keep:
                grid.setdefault(c, [0, 0, 0, 0])[k] += 1
    return grid


def shops(path):
    keep = wanted_cells()
    with zipfile.ZipFile(path) as z:
        names = [i.filename for i in sorted(z.infolist(), key=lambda i: -i.file_size) if i.filename.endswith(".csv")]
    grid = {}
    with cf.ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
        for part in pool.map(count_shops, [(path, n, keep) for n in names]):
            for c, v in part.items():
                grid[c] = [a + b for a, b in zip(grid.get(c, (0, 0, 0, 0)), v)]
    return grid, max(re.search(r"(20\d{4})\.csv$", n).group(1) for n in names)


def hospitals(path):
    with zipfile.ZipFile(path) as z:
        info = z.infolist()[0]           # 1.병원정보서비스
        raw = z.read(info)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp949", "ignore")
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        if r["종별코드명"] in ("상급종합", "종합병원") and r["좌표(X)"] and r["좌표(Y)"]:
            out.append([r["요양기관명"], round(float(r["좌표(Y)"]), 5), round(float(r["좌표(X)"]), 5)])
    return sorted(out)


def parks(path):
    with open(path, encoding="utf-8") as f:
        rows = json.load(f)["rows"]
    out = {}
    for r in rows:
        try:
            la, ln, area = float(r["LATITUDE"]), float(r["LONGITUDE"]), float(r["PARK_AR"])
        except ValueError:
            continue
        # 묘지공원은 산책하는 곳이 아니다. 100㎢가 넘는 값은 단위를 잘못 적은 것이다.
        if 33 < la < 39 and 124 < ln < 132 and PARK_MIN <= area < 1e8 and r["PARK_SE"] != "묘지공원":
            out[(r["PARK_NM"].strip(), round(la, 4), round(ln, 4))] = round(area)
    return [[n, la, ln, a] for (n, la, ln), a in sorted(out.items())]


def main(folder):
    os.makedirs(folder, exist_ok=True)
    at = {n: os.path.join(folder, n) for n in (*FILES, "park.json")}
    for name, pk in FILES.items():
        if not is_zip(at[name]):
            fetch_zip(at[name], pk)
    if not os.path.exists(at["park.json"]):
        fetch_parks(at["park.json"])
    grid, month = shops(at["shop.zip"])
    hosp, park = hospitals(at["hira.zip"]), parks(at["park.json"])
    if len(grid) < 60_000 or len(hosp) < 300 or len(park) < 2_500:
        sys.exit(f"! 자료가 기준보다 적다(칸 {len(grid)} · 병원 {len(hosp)} · 공원 {len(park)}). 기존 파일을 유지한다")
    keys = sorted(grid)
    doc = {"_meta": {"built": dt.date.today().isoformat(), "shops": f"{month[:4]}-{month[4:]}",
                     "source": "소상공인시장진흥공단 상가(상권)정보 · 건강보험심사평가원 병의원 현황 · 전국도시공원정보표준데이터"},
           "cells": {"k": [b - a for a, b in zip([0, *keys], keys)], "v": [[grid[k][i] for k in keys] for i in range(4)]},
           "hospitals": hosp, "parks": park}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"[ok] 칸 {len(grid):,} · 병원 {len(hosp)} · 공원 {len(park):,} · 상가 {month} · {os.path.getsize(OUT) / 1024:.0f}KB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
