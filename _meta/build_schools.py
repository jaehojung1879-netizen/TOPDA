#!/usr/bin/env python3
"""학교알리미 공개용 데이터(엑셀) → data/schools.json.

해마다 5월 말 공시가 갱신된 뒤 한 번 손으로 돌린다. 로그인·키가 필요 없는 공개 다운로드다.

  1. https://www.schoolinfo.go.kr/ng/go/pnnggo_a01_l2.do 에서 시도교육청 '전체'로 내려받는다.
       학교기본정보                 초·중
       학년별·학급별 학생수         초·중, 최근 연도
       전·출입 및 학업중단 학생 수  초·중, 최근 두 해
  2. 전출입 파일 이름에는 네 자리 공시연도를 넣는다(예: 전출입_2026_초.xlsx). 파일 안에 연도가 없다.
  3. pip install openpyxl && python3 _meta/build_schools.py <폴더>

출처표시 조건의 공공누리 자료다. 화면에 '학교알리미'를 적는다.
"""
import collections
import glob
import json
import os
import re
import sys
import warnings

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "schools.json")
KIND = {"02": "e", "03": "m"}


def num(v):
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return 0.0


def main(folder):
    import openpyxl
    warnings.filterwarnings("ignore")
    base, grades, moves, years = {}, {}, collections.defaultdict(dict), set()
    for path in sorted(glob.glob(os.path.join(folder, "*.xlsx"))):
        rows = [["" if c is None else str(c).strip() for c in r]
                for r in openpyxl.load_workbook(path).active.iter_rows(values_only=True)]
        head = [re.sub(r"\s+", "", c) for c in rows[0]]
        code, kind = head.index("정보공시학교코드"), head.index("학교급코드")
        if "위도" in head:
            at = {k: head.index(k) for k in ("학교명", "지역", "위도", "경도", "폐교여부", "휴교여부")}
            for r in rows[1:]:
                la, ln = num(r[at["위도"]]), num(r[at["경도"]])
                if r[kind] in KIND and "Y" not in (r[at["폐교여부"]], r[at["휴교여부"]]) and 33 < la < 39 and 124 < ln < 132:
                    base[r[code]] = [KIND[r[kind]], r[at["학교명"]], round(la, 5), round(ln, 5), r[at["지역"]]]
        elif "전입학생수계" in head:
            year = re.search(r"20\d\d", os.path.basename(path)).group(0)
            years.add(year)
            a, b, n = (head.index(k) for k in ("전입학생수계", "전출학생수계", "전체학생수계"))
            for r in rows[1:]:
                if num(r[n]):
                    moves[r[code]][year] = [int(num(r[a])), int(num(r[b])), int(num(r[n]))]
        elif "1학년" in head:
            first = head.index("1학년")
            for r in rows[2:]:
                span = 6 if r[kind] == "02" else 3
                grades[r[code]] = ([int(num(r[first + 3 * i + 1])) for i in range(span)],
                                   int(sum(num(r[first + 3 * i]) for i in range(span))))
    last = sorted(years)[-2:]
    out = []
    for c, b in sorted(base.items()):
        g, classes = grades.get(c, ([], 0))
        mv = [moves[c].get(y) or 0 for y in last]
        if sum(g) and classes:
            out.append(b + [g, classes, mv])
    if len(out) < 8000 or len(last) != 2:
        sys.exit(f"학교 {len(out)}곳, 전출입 {last}. 파일이 빠졌는지 확인한다. 저장하지 않았다.")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write('{"source":"학교알리미 공개용 데이터","years":' + json.dumps(last)
                + ',"cols":["kind","name","lat","lng","region","students_by_grade","classes","moves[in,out,all]"],"rows":[\n'
                + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in out) + "\n]}\n")
    print(f"학교 {len(out)}곳 저장 · 전출입 {'·'.join(last)}")


if __name__ == "__main__":
    main(sys.argv[1])
