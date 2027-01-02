#!/usr/bin/env python3
"""재건축·재개발 구역과 사업 단계 → data/redevelopment.json.

분기마다 새 파일이 나오므로 석 달에 한 번 손으로 돌린다. 로그인·키가 필요 없는 공개 다운로드다. openpyxl 이 필요하다.

  python3 -I _meta/build_redevelopment.py <빈 폴더>    # 가장 새 파일을 내려받아 변환한다

  서울  서울특별시 도시정비사업 통계, 분기                     https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do
  인천  인천광역시 도시 및 주거환경 정비사업 추진현황, 월       https://www.data.go.kr/data/15055212/fileData.do
  경기·부산·대구  국토교통부 전국 도시정비사업 통합 데이터, 연  https://www.data.go.kr/data/15160169/fileData.do
  1기 신도시  시 고시로 확인한 구역(아래 NOTICES). 국토교통부 자료에 늦게 실리거나 빠져 있어 손으로 적는다

앞의 셋은 모두 이용허락범위 제한이 없다. data.go.kr 은 연결이 자주 끊겨 여러 번 다시 시도한다.
단지와 잇는 규칙은 lib_redevelopment.py.
"""
import collections
import csv
import datetime as dt
import io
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


PORTAL = "https://www.data.go.kr"
STAGE_OF = {"정비구역지정": "구역지정", "추진위구성": "추진위", "조합설립인가": "조합설립", "사업시행자지정": "시행자지정",
            "사업시행인가": "사업시행", "사업시행계획인가": "사업시행", "관리처분인가": "관리처분", "관리처분계획인가": "관리처분", "착공": "착공"}
NATION = {"경기도": "경기", "부산광역시": "부산", "대구광역시": "대구"}
#: 구역 이름만으로 단지를 정할 수 없는 구역. (시·군·구, 구역 이름) → (법정동, 단지 이름). 동은 정비구역 고시와 단지 주소로 확인했다.
HINTS = {
    ("경기 수원시 권선구", "권선1구역(동남아파트)"): ("서둔동", "동남"), ("경기 수원시 권선구", "권선2구역(성일아파트)"): ("서둔동", "화서성일"),
    ("경기 안양시 동안구", "현대아파트"): ("관양동", "현대"), ("경기 안양시 만안구", "벽산아파트"): ("안양동", "벽산"),
    ("경기 안산시 단원구", "중앙주공6단지"): ("고잔동", "주공6"), ("경기 안산시 단원구", "중앙주공5단지1"): ("고잔동", "주공5"),
    ("경기 안산시 상록구", "선경성포"): ("성포동", "선경"), ("경기 안산시 상록구", "한양상록수"): ("본오동", "반월한양"),
    ("경기 성남시 중원구", "성지궁전아파트"): ("상대원동", "성지,궁전"), ("경기 용인시 수지구", "수지2(수지한성)"): ("풍덕천동", "한성"),
    ("경기 평택시", "서정3(송탄서정주공3단지아파트)"): ("서정동", "주공3"), ("경기 오산시", "오산원동주공아파트재건축정비구역"): ("원동", "원동주공"),
    ("대구 달서구", "성당우방(9)"): ("본리동", "성당우방"), ("대구 수성구", "수성지구2차우방타운"): ("황금동", "우방2"),
    ("부산 수영구", "남천2구역(제3지구삼익비치)"): ("남천동", "삼익비치"),
    ("인천 남동구", "만수주공"): ("만수동", "만수주공1,2,3,4,5,6"), ("인천 부평구", "진흥동남"): ("산곡동", "진흥,동남"),
}
#: 노후계획도시 특별정비구역: (시·군·구, 구역, 단계, 고시월, 법정동, 구역 안 단지, 구역의 기존 세대수).
#: 단지 이름은 실거래 자료의 표기 그대로다. 세대수는 단지를 빠짐없이 적었는지 대조할 때 쓴다(연립·빌라가 섞인 구역은 조금 모자란다).
#: 지정 고시는 토지이음(eum.go.kr), 사업시행자 지정은 각 시 고시와 보도로 확인했다. 2027-01-02 확인.
#: 지정 전이라 뺀 곳: 일산 후곡 3·4·10·15, 강촌·백마, 중동 반달마을 등 5개 구역(2027년 상반기 지정 예정).
NOTICES = [
    ("경기 성남시 분당구", "샛별마을(31구역)", "시행자지정", "2026-06", "분당동", ["샛별마을(라이프)", "샛별마을(동성)", "샛별마을(우방)", "샛별마을(삼부)"], 2843),
    ("경기 성남시 분당구", "시범단지 우성·현대(23구역)", "시행자지정", "2026-06", "서현동", ["시범우성", "시범현대"], 3713),
    ("경기 성남시 분당구", "양지마을(32구역)", "시행자지정", "2026-07", "수내동", [
        "양지마을(금호1)", "양지마을(2단지)(청구)", "양지마을(3단지)(금호)", "양지마을(5단지)(한양501-514)", "양지마을(5단지)(한양515-529)",
        "양지마을(6단지)(금호,청구)", "양지마을(6단지)(한양603동)"], 4392),
    ("경기 안양시 동안구", "평촌 A-17(꿈마을 금호·한신·라이프·현대)", "시행자지정", "2026-04", "평촌동", ["꿈마을금호", "꿈마을한신", "꿈마을라이프", "꿈마을현대"], 1750),
    ("경기 안양시 동안구", "평촌 A-18(꿈마을 우성·건영·동아)", "구역지정", "2025-12", "평촌동", ["꿈마을우성", "꿈마을건영5차", "꿈마을동아", "꿈마을건영3차"], 1376),
    ("경기 안양시 동안구", "평촌 A-19(샘마을)", "구역지정", "2026-09", "호계동", ["샘마을임광", "샘마을우방", "샘마을쌍용", "샘마을대우", "샘마을한양"], 2334),
    ("경기 안양시 동안구", "평촌 A-1(관악타운·부영·성원)", "구역지정", "2026-12", "비산동", ["관악", "관악부영4", "관악성원"], 3386),
    ("경기 안양시 동안구", "평촌 A-2(샛별한양1·2·3)", "구역지정", "2026-12", "비산동", ["샛별마을한양4-1", "샛별한양4-2", "샛별한양4-3"], 2744),
    ("경기 안양시 동안구", "평촌 A-4(은하수한양5·샛별한양6)", "구역지정", "2026-12", "비산동", [
        "은하수마을한양", "샛별한양6(고층1109)", "샛별한양6(고층1109-4)", "샛별한양6(고층1109-6)", "샛별한양6(저층)"], 3227),
    ("경기 안양시 동안구", "평촌 A-5(한가람한양·삼성·두산)", "구역지정", "2026-12", "관양동", ["한가람(한양)", "한가람(삼성)", "한가람(두산)"], 2096),
    ("경기 안양시 동안구", "평촌 A-9(목련두산6·우성7)", "구역지정", "2026-12", "호계동", ["목련두산", "목련우성7"], 906),
    ("경기 안양시 동안구", "평촌 A-13(초원부영)", "구역지정", "2026-12", "평촌동", ["초원부영"], 1743),
    ("경기 군포시", "산본 9-2(한양백두·동성백두·극동백두)", "시행자지정", "2026-03", "산본동", ["한양백두", "백두(동성)", "백두(극동)"], 1862),
    ("경기 군포시", "산본 11(백합·장미·주공11)", "시행자지정", "2026-05", "산본동", ["백합", "삼성장미", "주공11"], 2758),
    ("경기 부천시 원미구", "은하마을", "시행자지정", "2026-08", "중동", [
        "은하마을(대우)", "은하마을(동부)", "은하마을(효성)", "은하마을(쌍용)", "은하마을(주공1)", "은하마을(주공2)"], 2387),
    ("경기 고양시 일산동구", "백송마을 1·2·3·5단지(21구역)", "구역지정", "2026-12", "백석동", [
        "백송마을(삼부)", "백송마을(대림)", "백송마을(한신)", "백송마을(우성)", "백송마을(삼호)", "백송마을(풍림)"], 2732),
]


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


def portal(pk, folder):
    """공공데이터포털의 파일 자료를 내려받아 (행 목록, '2026-11', 자료 이름)"""
    def get(url):
        return subprocess.run(["curl", "-s", "-L", "-m", "30", "--http1.1", url], capture_output=True).stdout
    page = retry(lambda: (lambda h: h if "uddi:" in h else None)(get(f"{PORTAL}/data/{pk}/fileData.do").decode("utf-8", "replace")), pk, 20)
    uddi = re.search(r"uddi:[\w-]+", page)[0]

    def info():
        try:
            j = json.loads(get(f"{PORTAL}/tcs/dss/selectFileDataDownload.do?publicDataPk={pk}&publicDataDetailPk={uddi}&fileDetailSn=1&atchFileId="))
        except ValueError:
            return None
        return j if j.get("atchFileId") else None
    j = retry(info, pk, 20)
    title = j["dataSetFileDetailInfo"]["dataNm"]
    month = re.search(r"_(20\d\d)(\d\d)\d\d$", title)
    if not month:
        sys.exit(f"! 자료 이름에서 기준일을 읽지 못했다: {title}")
    path = os.path.join(folder, f"{pk}-{month[1]}{month[2]}.csv")
    if not os.path.exists(path):
        body = retry(lambda: (lambda b: None if not b or b"<html" in b[:2000].lower() else b)(
            get(f"{PORTAL}/cmm/cmm/fileDownload.do?atchFileId={j['atchFileId']}&fileDetailSn=1&insertDataPrcus=N")), title, 20)
        with open(path, "wb") as f:
            f.write(body)
    with open(path, "rb") as f:
        raw = f.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp949")
    rows = [{k.strip(): (v or "").strip() for k, v in r.items() if k} for r in csv.DictReader(io.StringIO(text))]
    return rows, f"{month[1]}-{month[2]}", re.sub(r"_20\d{6}$", "", title)


def stage_of(text, where):
    """'6)관리처분인가' → '관리처분'. 준공했거나 아직 후보지면 None."""
    s = re.sub(r"^\d+\)", "", text)
    if s in STAGE_OF:
        return STAGE_OF[s]
    if re.match(r"준공|부분준공|후보지|사업지선정|해제", s):
        return None
    sys.exit(f"! 모르는 사업 단계 '{text}' ({where})")


def hint(z):
    if (z["rk"], z["name"]) in HINTS:
        z["dong"], z["as"] = HINTS[z["rk"], z["name"]]
    return z


def incheon(rows):
    out = []
    for r in rows:
        stage = stage_of(r["진행단계"], r["구역명"])
        if not stage or not re.search("재건축|재개발|재정비촉진", r["사업유형"]):
            continue
        # 2026년 7월 서구가 서해구와 검단구로 나뉘었다. 실거래 자료는 아직 서구로 묶는다.
        gu = {"서해구": "서구", "검단구": "서구"}.get(r["구명"], r["구명"])
        out.append(hint({"rk": f"인천 {gu}", "name": re.sub(r"A(?=\d*(단지)?$)", "", r["구역명"]), "lot": r["위치"],
                         "type": "재건축" if "재건축" in r["사업유형"] else "재개발", "stage": stage}))
    return out


def nation(rows):
    """지번이 없어 단지 이름으로만 잇는다. 그래서 이름이 단지 이름인 공동주택 재건축만 쓴다."""
    out = []
    for r in rows:
        if r["시도"] not in NATION or "재건축(공동" not in r["사업유형"] or re.match("평촌신도시A|군포산본", r["구역명칭"]):
            continue
        stage = stage_of(r["현 사업추진단계"], r["구역명칭"])
        # 착공한 구역의 단지는 이미 헐렸다. 이름이 같은 단지가 남아 있으면 구역 밖의 다른 단지다.
        if not stage or stage == "착공":
            continue
        rk = f"{NATION[r['시도']]} " + re.sub(r"^(수원|고양|성남|부천|안산|안양|용인|화성)(.+구)$", r"\1시 \2", r["시군구"])
        out.append(hint({"rk": rk, "name": r["구역명칭"], "type": "재건축", "stage": stage}))
    return out


def notices():
    return [{"rk": rk, "name": name, "type": "재건축", "stage": stage, "dong": dong, "is": names,
             "by": [re.search(r"\s(\S+시)", rk)[1] + " 고시", month]} for rk, name, stage, month, dong, names, _ in NOTICES]


def main():
    if len(sys.argv) != 2 or not os.path.isdir(sys.argv[1]):
        sys.exit(__doc__)
    path, month = download(sys.argv[1])
    zones = seoul(path)
    sources = {"서울": {"name": "서울특별시 도시정비사업 통계", "url": PAGE, "as_of": month}}
    if not 300 < len(zones) < 900:
        sys.exit(f"! 서울 구역 수가 {len(zones)}곳이다. 파일을 확인한다")
    for pk, name, read, sidos, low, high in (("15055212", "인천광역시 정비사업 추진현황", incheon, ["인천"], 30, 200),
                                             ("15160169", "국토교통부 전국 도시정비사업 자료", nation, list(NATION.values()), 80, 400)):
        rows, month, title = portal(pk, sys.argv[1])
        more = read(rows)
        if not low < len(more) < high:
            sys.exit(f"! {title} 구역 수가 {len(more)}곳이다. 파일을 확인한다")
        zones += more
        sources.update({s: {"name": name, "url": f"{PORTAL}/data/{pk}/fileData.do", "as_of": month} for s in sidos})
    zones += notices()
    lost = set(HINTS) - {(z["rk"], z["name"]) for z in zones}
    if lost:
        print("! HINTS 에 있으나 자료에 없는 구역:", *sorted(lost))
    doc = {"_readme": "재건축·재개발 구역. 생성: _meta/build_redevelopment.py (분기마다 손으로 갱신)", "sources": sources, "zones": zones}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).replace('{"rk"', '\n{"rk"') + "\n")
    print({s: v["as_of"] for s, v in sources.items()}, f"{len(zones)}곳", dict(collections.Counter(f"{z['type']} {z['stage']}" for z in zones)), f"{os.path.getsize(OUT) / 1024:.0f}KB")


if __name__ == "__main__":
    main()
