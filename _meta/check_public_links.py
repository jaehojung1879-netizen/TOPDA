#!/usr/bin/env python3
"""배포본에 없는 페이지로 가는 내부 링크를 찾는다.

배포할 때 번역판과 옛 지역 별칭을 뺀다(prune_public_artifact.py). 저장소에서는 열리는 링크가
운영 사이트에서만 404가 되는데, 2026-12 까지 모든 페이지의 언어 메뉴가 그런 상태였다.
사이트를 고치지 않고, 뺀 뒤의 모습을 가정해 href 와 src 를 대조한다.

사용법
  python check_public_links.py
"""
import collections
import html
import posixpath
import re
import sys
from urllib.parse import unquote, urlsplit

from prune_public_artifact import LANG_DIRS, LANG_LINK_RE, SITE

ATTR = re.compile(r'\b(?:href|src)=["\']([^"\'#?]+)[^"\']*["\']', re.I)
CODE = re.compile(r"<script\b[^>]*>.*?</script>|<!--.*?-->", re.S | re.I)
SRC = re.compile(r'<script\b[^>]*\bsrc=["\'][^"\']+["\'][^>]*>', re.I)
# 배포할 때 만드는 폴더
GENERATED = ("assets/tx/", "assets/cx/")


def main():
    files = {p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if p.is_file()}
    public = {f for f in files if f.split("/")[0] not in LANG_DIRS}
    missing, checked = collections.defaultdict(list), 0
    for page in sorted(f for f in public if f.endswith(".html")):
        text = LANG_LINK_RE.sub("", (SITE / page).read_text(encoding="utf-8"))
        # 스크립트 안의 문자열은 조립 중인 주소라 빼고, 스크립트 파일 주소는 남긴다.
        text = CODE.sub("", text) + "".join(SRC.findall(text))
        for raw in ATTR.findall(text):
            url = urlsplit(html.unescape(raw))
            if url.scheme or url.netloc:
                if url.netloc != "topda.kr":
                    continue
            path = unquote(url.path)
            if not path or path.startswith(("data:", "mailto:", "tel:")):
                continue
            full = path.lstrip("/") if path.startswith("/") else posixpath.join(posixpath.dirname(page), path)
            full = posixpath.normpath(full)
            full = "" if full == "." else full
            checked += 1
            if full.startswith(GENERATED):
                continue
            if full in public or posixpath.join(full, "index.html") in public:
                continue
            missing[full].append(page)
    for target, pages in sorted(missing.items()):
        print(f"✗ {target} ← {len(pages)}곳: {', '.join(pages[:3])}")
    app = (SITE / "assets" / "app.js").read_text(encoding="utf-8")
    if "const LANGS_PUBLISHED = " not in app or "header && LANGS_PUBLISHED" not in app:
        missing["app.js 언어 메뉴 스위치(LANGS_PUBLISHED)"].append("site/assets/app.js")
        print("✗ app.js 의 LANGS_PUBLISHED 가 없어 배포본에서 언어 메뉴를 끌 수 없다")
    print(f"내부 링크 {checked:,}개 확인 · 없는 주소 {len(missing)}개")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
