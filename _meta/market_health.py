#!/usr/bin/env python3
"""부동산원 지수를 다시 받아야 하는지, 알려야 하는지 판단한다. (refresh-market.yml 에서 사용)

  need    밤 수집이 성공했으면 market=0 — 낮 재시도는 아무것도 하지 않는다
  report  지수를 STALE_DAYS 일 넘게 못 받았거나, 지수는 받았는데 장기 이력이 뒤처졌으면 stale=1 과 이슈 본문

밤 예약(15:30 UTC)과 낮 예약(05:00 UTC)은 GitHub 사정으로 몇 시간씩 늦게 시작한다. 날짜는 UTC 로 센다.
"""
import datetime as dt
import os
import sys

import lib_pdata as L

STALE_DAYS = 3   # 밤·낮 수집이 이틀 내리 실패하면 사흘 전 값이 된다


def age(market, today):
    try:
        return (today - dt.date.fromisoformat(market.get("collected_at") or "")).days
    except ValueError:
        return 9999


def need(market, today):
    return age(market, today) > 1


def report(market, history, today):
    """이슈 본문. 알릴 것이 없으면 None."""
    days, as_of = age(market, today), market.get("as_of") or ""
    end = history.get("end") or ""
    lines = []
    if days >= STALE_DAYS:
        lines.append(f"- 월간 지수(market.json): 마지막 수집 {market.get('collected_at') or '기록 없음'} (UTC), 기준월 {as_of or '없음'}")
    # 지수를 아예 못 받는 동안에는 이력도 당연히 못 받는다. 지수를 받고도 이력이 뒤처진 때를 따로 본다.
    if end < as_of and (lines or not need(market, today)):
        lines.append(f"- 장기 이력(market_history.json): {end + ' 까지' if end else '아직 받지 못함'}. 최고점 대비 표시에 쓴다")
    if not lines:
        return None
    return "\n".join(["한국부동산원 통계(R-ONE)를 받지 못하고 있습니다. 사이트에는 이전 값이 그대로 나옵니다.", "", *lines, "",
                      "Actions 의 Refresh market stats 로그에서 매매지수 수집 실패 줄을 확인하세요.",
                      "시간초과면 부동산원 서버 문제라 기다리면 되고, 응답 오류면 인증키나 통계표 ID를 고쳐야 합니다.",
                      "다시 받으면 이 이슈는 자동으로 닫힙니다.", ""])


def main():
    today = dt.datetime.now(dt.timezone.utc).date()
    market = L.load_json(os.path.join(L.SITE_ASSETS, "market.json"), default={}) or {}
    if sys.argv[1] == "need":
        print(f"market={int(need(market, today))}")
        return 0
    body = report(market, L.load_json(os.path.join(L.SITE_ASSETS, "market_history.json"), default={}) or {}, today)
    if body:
        with open(sys.argv[2], "w", encoding="utf-8") as f:
            f.write(body)
    print(f"stale={int(bool(body))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
