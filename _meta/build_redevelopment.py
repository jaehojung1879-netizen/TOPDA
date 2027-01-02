#!/usr/bin/env python3
"""재건축·재개발 구역과 사업 단계 → data/redevelopment.json.

분기마다 새 파일이 나오므로 석 달에 한 번 손으로 돌린다. 로그인·키가 필요 없는 공개 다운로드다. openpyxl 이 필요하다.

  python3 -I _meta/build_redevelopment.py <빈 폴더>    # 가장 새 파일을 내려받아 변환한다

  서울특별시 도시정비사업 통계(이용허락범위 제한 없음)  https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do

단지와 잇는 규칙은 lib_redevelopment.py. 다른 지역 자료를 더할 때는 sources 에 지역을, zones 에 구역을 덧붙인다.
"""
import collections
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import lib_redevelopment as lib  # noqa: E402

OUT = os.path.join(HERE, "..", "data", "redevelopment.json")
PAGE = "https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do"
FILE = "https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?&useCache=false"
# 파일의 열 순서. 머리글이 네 줄에 걸쳐 있어 번호로 읽고, 머리글이 바뀌면 멈춘다.
COLS = {"gu": (2, "자치구"), "name": (3, "구역명"), "lot": (4, "위치"), "kind": (8, "사업방법"), "stage": (9, "사업추진단계"),
        "hh": (10, "기존 가구수"), "out": (20, "추진단계"), "done": (21, "추진단계")}


def retry(fn, what, tries=10):
    for _ in range(tries):
        got = fn()
        if got:
            return got
        time.sleep(3)
    sys.exit(f"! {what} 받기 실패. 잠시 뒤 다시 돌린다")


def curl(url, *extra):
    return subprocess.run(["curl", "-s", "-L", "-m", "30", "-H", f"Referer: {PAGE}", *extra, url], capture_output=True).stdout


def download(folder):
    """(파일 경로, '2026-06')"""
    html = retry(lambda: curl(PAGE).decode("utf-8", "replace"), "목록")
    found = [(f"20{y}-{int(m):02d}", seq) for y, m, seq in re.findall(r'title="[^"]*\((\d\d)년\s*(\d+)월기준\)[^"]*\.xlsx"[^>]*downloadFile\(\'(\d+)\'\)', html)]
    if not found:
        sys.exit("! 목록에서 파일을 찾지 못했다. 화면이 바뀌었는지 확인한다")
    month, seq = max(found)
    path = os.path.join(folder, f"seoul-{month}.xlsx")
    if not os.path.exists(path):
        body = retry(lambda: (lambda b: b if b[:2] == b"PK" else None)(
            curl(FILE, "--data", f"infId=OA-22856&infSeq=2&seqNo=&seq={seq}")), month)
        with open(path, "wb") as f:
            f.write(body)
    return path, month


def month_of(v):
    if isinstance(v, (dt.date, dt.datetime)):
        return f"{v.year}-{v.month:02d}"
    m = re.match(r"(\d{4})[-.](\d{1,2})", str(v or ""))
    return f"{m[1]}-{int(m[2]):02d}" if m else None


def seoul(path):
    import openpyxl
    rows = list(openpyxl.load_workbook(path, data_only=True, read_only=True).worksheets[0].iter_rows(values_only=True))
    head, carried = rows[0], ""
    for i, cell in enumerate(head):
        carried = str(cell) if cell else carried
        for key, (col, title) in COLS.items():
            if col == i and not carried.startswith(title):
                sys.exit(f"! {i}열 머리글이 '{title}' 이 아니라 '{carried}' 이다")
    at = {k: c for k, (c, _) in COLS.items()}
    out = []
    for r in rows[4:]:
        gu, name, stage = (str(r[at[k]] or "").strip() for k in ("gu", "name", "stage"))
        if not gu or not name:
            continue
        if stage not in lib.STAGES:
            sys.exit(f"! 모르는 사업 단계 '{stage}' ({gu} {name})")
        z = {"rk": f"서울 {gu}", "name": name, "lot": str(r[at["lot"]] or "").strip(),
             "type": "재건축" if "재건축" in str(r[at["kind"]]) else "재개발", "stage": stage, "hh": int(r[at["hh"]] or 0)}
        move = [month_of(r[at["out"]]), month_of(r[at["done"]])]
        if move[0]:
            z["move"] = move
        out.append(z)
    return out


def main():
    if len(sys.argv) != 2 or not os.path.isdir(sys.argv[1]):
        sys.exit(__doc__)
    path, month = download(sys.argv[1])
    zones = seoul(path)
    if not 300 < len(zones) < 900:
        sys.exit(f"! 서울 구역 수가 {len(zones)}곳이다. 파일을 확인한다")
    doc = {"_readme": "재건축·재개발 구역. 생성: _meta/build_redevelopment.py (분기마다 손으로 갱신)",
           "sources": {"서울": {"name": "서울특별시 도시정비사업 통계", "url": PAGE, "as_of": month}}, "zones": zones}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).replace('{"rk"', '\n{"rk"') + "\n")
    print(f"{month} 기준 {len(zones)}곳", dict(collections.Counter(f"{z['type']} {z['stage']}" for z in zones)), f"{os.path.getsize(OUT) / 1024:.0f}KB")


if __name__ == "__main__":
    main()
