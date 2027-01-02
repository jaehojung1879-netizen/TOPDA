/*
 * 톺다 — 단지 리포트·단지 비교 공용 엔진 (complex.js)
 * ------------------------------------------------------------------
 * 데이터: assets/cx/ (생성: _meta/build_complex_shards.py). 시·군·구 하나만 받는다.
 * 세금·보수·대출은 여기서 계산하지 않고 app.js 의 공용 함수를 부른다.
 *
 * 대표 시세 = 같은 전용면적의 최근 12개월 유효 거래 중 최근 3건의 중앙값.
 * 호가가 아니라 신고된 매매가이고, 해제 신고분은 넣지 않는다.
 *
 * 브라우저(window.TopdaComplex)와 Node(module.exports) 양쪽에서 쓴다.
 */
(function (root, factory) {
  var lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  if (root) root.TopdaComplex = lib;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var REP_N = 3;          // 대표 시세에 쓰는 거래 수
  var MIN_RANK_DEALS = 3; // 지역 순위에 넣는 최소 거래 수
  var METRO = ['서울', '경기', '인천'];
  var METRO_CITY = ['서울', '부산', '대구', '인천', '광주', '대전', '울산']; // 채권 매입률 '특별시·광역시'

  // ── 표시 ──────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /** 만원 → '12억 3,400만' */
  function man(v) {
    if (v == null || !isFinite(v)) return '—';
    var neg = v < 0; v = Math.round(Math.abs(v));
    var e = Math.floor(v / 10000), m = v % 10000;
    var out = e ? e.toLocaleString('ko-KR') + '억' + (m ? ' ' + m.toLocaleString('ko-KR') + '만' : '') : m.toLocaleString('ko-KR') + '만';
    return (neg ? '−' : '') + out;
  }
  function won(v) { return v == null || !isFinite(v) ? '—' : Math.round(v / 10000) === 0 ? '0원' : man(v / 10000) + '원'; }
  /** 축 눈금용 짧은 금액(만원) */
  function shortMan(v) { return v >= 10000 ? (Math.round(v / 1000) / 10).toLocaleString('ko-KR') + '억' : Math.round(v).toLocaleString('ko-KR') + '만'; }
  function pct(v, digits) {
    var n = Number(v.toFixed(digits == null ? 1 : digits));
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits == null ? 1 : digits) + '%';
  }
  function ymd(n) { var s = String(n).padStart(6, '0'); return '20' + s.slice(0, 2) + '.' + s.slice(2, 4) + '.' + s.slice(4); }
  function monthOf(n) { var s = String(n).padStart(6, '0'); return '20' + s.slice(0, 2) + '-' + s.slice(2, 4); }
  function dateOf(n) { var s = String(n).padStart(6, '0'); return Date.UTC(2000 + +s.slice(0, 2), +s.slice(2, 4) - 1, +s.slice(4)); }

  // ── 통계 ──────────────────────────────────────────────
  function median(list) {
    if (!list.length) return null;
    var a = list.slice().sort(function (x, y) { return x - y; }), h = a.length >> 1;
    return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
  }
  function areaKey(area) { return Math.round(area); }
  function repPrice(deals) {
    return deals.length ? Math.round(median(deals.slice(0, REP_N).map(function (d) { return d[2]; }))) : null;
  }
  // 원장은 소수 첫째 자리까지만 준다. 84.97㎡가 85.0, 59.96㎡가 60.0 으로 올라오므로
  // 부르는 이름(84·59)으로 되돌리고, 나머지는 버림한다.
  function nominal(area) {
    var r = Math.round(area * 10) / 10;
    return r === 85 ? 84 : r === 60 ? 59 : Math.floor(r);
  }

  /** 전용면적 묶음별 시세. 거래는 최신순으로 들어온다. */
  function groupByArea(deals) {
    var map = {};
    deals.forEach(function (d) { var k = areaKey(d[1]); (map[k] = map[k] || []).push(d); });
    var groups = Object.keys(map).map(function (k) {
      var list = map[k], prices = list.map(function (d) { return d[2]; });
      var area = median(list.map(function (d) { return d[1]; }));
      return {
        key: +k, area: area, deals: list, n: list.length,
        price: repPrice(list), used: Math.min(REP_N, list.length),
        last: list[0][0], first: list[Math.min(REP_N, list.length) - 1][0],
        hi: Math.max.apply(null, prices), lo: Math.min.apply(null, prices),
      };
    }).sort(function (a, b) { return a.key - b.key; });
    var seen = {};
    groups.forEach(function (g) { var l = nominal(g.area); seen[l] = (seen[l] || 0) + 1; });
    groups.forEach(function (g) {
      var l = nominal(g.area);
      g.label = (seen[l] > 1 ? (Math.round(g.area * 10) / 10).toFixed(1) : l) + '㎡';
      g.pyeong = Math.round(g.area / 3.3058);
      g.unit = g.price / g.area; // ㎡당 만원
    });
    return groups;
  }
  /** 대표 면적: 거래가 가장 많은 묶음, 같으면 넓은 쪽 */
  function mainGroup(groups) {
    return groups.slice().sort(function (a, b) { return b.n - a.n || b.key - a.key; })[0] || null;
  }
  function monthly(deals, months) {
    var by = {};
    deals.forEach(function (d) { var m = monthOf(d[0]); (by[m] = by[m] || []).push(d[2]); });
    return months.map(function (m) { return { month: m, n: (by[m] || []).length, price: by[m] ? median(by[m]) : null }; });
  }
  /** 최근 3개월 중앙값과 그 이전 중앙값의 차이(%). 양쪽 3건 이상일 때만 말한다. */
  function momentum(deals, latest) {
    var cut = Date.parse(latest) - 91 * 86400000, a = [], b = [];
    deals.forEach(function (d) { (dateOf(d[0]) > cut ? a : b).push(d[2]); });
    if (a.length < 3 || b.length < 3) return null;
    return { change: (median(a) / median(b) - 1) * 100, recent: a.length, before: b.length };
  }
  function monthList(win) {
    var out = [], y = +win.from.slice(0, 4), m = +win.from.slice(5, 7);
    for (var i = 0; i < 36; i += 1) {
      var s = y + '-' + String(m).padStart(2, '0');
      out.push(s);
      if (s >= win.to) break;
      m += 1; if (m > 12) { m = 1; y += 1; }
    }
    return out;
  }

  // ── 단지 식별 ─────────────────────────────────────────
  /** 세대수 표기. 한 대지를 나눈 단지면 전체(whole)와 그 단지(own)를 함께 적는다. */
  function sizeText(whole, own) {
    return (own ? '전체 ' + whole.toLocaleString() + '세대 중 ' + own.toLocaleString() : whole.toLocaleString()) + '세대';
  }
  function idOf(rk, rec) { return rk + '|' + rec.n + (rec.s ? '|' + rec.d : ''); }
  function parseId(id) {
    var p = String(id || '').split('|');
    return p.length >= 2 && p[0] && p[1] ? { rk: p[0], n: p[1], d: p[2] || null } : null;
  }
  function find(complexes, key) {
    var hits = complexes.filter(function (r) { return r.n === key.n && (key.d == null || r.d === key.d); });
    return hits[0] || complexes.filter(function (r) { return r.dn === key.n; })[0] || null;
  }
  function nameOf(rec) { return rec.dn || rec.n; }

  // ── 지역 규정 ─────────────────────────────────────────
  function regulation(rk, dong, rates) {
    var R = rates.regulatedAreas, sido = rk.split(' ')[0];
    var part = R.partial[rk], inPart = !!part && part.dongs.indexOf(String(dong || '').split(' ')[0]) >= 0;
    var on = R.all.indexOf(sido) >= 0 || R.regions.indexOf(rk) >= 0 || inPart;
    var Z = R.permitZones;
    var zone = !on ? null : (Z.added2026.regions.indexOf(rk) >= 0 ? Z.added2026 : Z.base);
    return {
      regulated: on, zone: zone, asOf: R.reviewedAt, partial: part ? part.label : null,
      metro: METRO.indexOf(sido) >= 0,
      loanRegion: on ? 'regulated' : METRO.indexOf(sido) >= 0 ? 'metroNonRegulated' : 'provincialNonRegulated',
      bondRegion: METRO_CITY.indexOf(sido) >= 0 ? 'metro' : 'other',
    };
  }

  /** 면적에 맞는 공시가격(원). 같은 묶음이 없으면 2㎡ 이내에서 가장 가까운 것. */
  function officialFor(rec, key) {
    var op = rec.op;
    if (!op || !op.u || !op.u.length) return null;
    var best = op.u.slice().sort(function (a, b) { return Math.abs(a[0] - key) - Math.abs(b[0] - key); })[0];
    return Math.abs(best[0] - key) <= 2 ? { value: best[2], area: best[0], count: best[1], day: op.day } : null;
  }

  /**
   * 같은 면적의 전세 시세(만원). 최근 6개월 신규 전세 중 최근 3건 중앙값이고, 갱신 계약은 자료에 없다.
   * 매매 시세(sale)와 견준 전세가율(%)과 차이를 함께 준다. 전세 자료가 없으면 null.
   */
  function jeonseFor(rec, key, sale) {
    var list = (rec.j || []).filter(function (d) { return areaKey(d[1]) === key; });
    if (!list.length || !(sale > 0)) return null;
    var price = repPrice(list), used = Math.min(REP_N, list.length);
    return { price: price, used: used, last: list[0][0], first: list[used - 1][0], ratio: price / sale * 100, gap: sale - price };
  }

  // ── 지역 안 위치 ──────────────────────────────────────
  /** 단지마다 대표 면적의 ㎡당 시세를 내어 지역 분포와 순위를 만든다. */
  function regionUnits(complexes) {
    return complexes.map(function (r) {
      var g = mainGroup(groupByArea(r.t));
      return g && g.n >= MIN_RANK_DEALS ? { rec: r, g: g, unit: g.unit } : null;
    }).filter(Boolean).sort(function (a, b) { return b.unit - a.unit; });
  }
  function position(units, unit, dong) {
    if (!units.length) return null;
    var above = units.filter(function (u) { return u.unit > unit; }).length;
    var same = units.filter(function (u) { return u.rec.d === dong; });
    return {
      total: units.length, rank: above + 1, topPct: Math.max(1, Math.round((above + 1) / units.length * 100)),
      median: median(units.map(function (u) { return u.unit; })),
      dongMedian: same.length >= 3 ? median(same.map(function (u) { return u.unit; })) : null, dongCount: same.length,
    };
  }
  /** 비슷한 면적(±6㎡)·비슷한 가격(±7%)의 같은 시·군·구 단지 */
  function similar(complexes, rec, group, limit) {
    var out = [];
    complexes.forEach(function (r) {
      if (r === rec) return;
      var best = groupByArea(r.t).filter(function (g) {
        return Math.abs(g.area - group.area) <= 6 && g.n >= 2 && Math.abs(g.price / group.price - 1) <= 0.07;
      }).sort(function (a, b) { return b.n - a.n; })[0];
      if (best) out.push({ rec: r, g: best });
    });
    return out.sort(function (a, b) { return (b.rec.hh || 0) - (a.rec.hh || 0) || b.g.n - a.g.n; }).slice(0, limit || 6);
  }

  // ── 실제 드는 돈 ──────────────────────────────────────
  //  who: 사는 사람의 현재 주택 상황. homes 는 이 집까지 센 주택 수다.
  var BUYERS = {
    none:    { label: '무주택', homes: 1 },
    first:   { label: '생애최초', homes: 1, firstHome: true },
    replace: { label: '1주택, 기존 집 처분', homes: 2, tempTwoHome: true },
    keep1:   { label: '1주택, 기존 집 유지', homes: 2 },
    multi:   { label: '2주택 이상', homes: 3 },
  };
  /**
   * E: app.js 공용 함수 묶음(브라우저에서는 window). 금액은 모두 원.
   * income 이 없으면 DSR 을 빼고 LTV·가격대별 한도만 본다(incomeKnown=false).
   */
  function costs(input, E) {
    var who = BUYERS[input.who] ? input.who : 'none', B = BUYERS[who], reg = input.regulation;
    var price = input.price, official = input.official || 0;
    if (!(price > 0)) return null;
    var acq = E.calcAcquisitionTax({
      price: price, homes: B.homes, regulated: reg.regulated, areaOver85: input.area > 85,
      firstHome: !!B.firstHome, tempTwoHome: !!B.tempTwoHome,
    });
    var broker = E.calcBrokerageFee({ price: price, type: 'sale' });
    var regi = E.calcRegistrationCost({
      price: price, stdValue: official, asset: 'house', region: reg.bondRegion,
      discountPct: input.bondDiscountPct != null ? input.bondDiscountPct : null,
      agencyTasks: ['acqTaxFiling', 'bondAgency'],
    });
    var ltv = E.suggestLtvPercent(reg.loanRegion, who).value;
    var stress = E.suggestStressAdd(reg.loanRegion, 'variable').value;
    var incomeKnown = input.income > 0;
    var rate = input.rate, term = input.term || 30;
    var loan = E.calcMortgageLimit({
      price: price, ltvPercent: ltv, region: reg.loanRegion, ownership: who, rateType: 'variable',
      income: incomeKnown ? input.income : 1e13, existingAnnualDebt: (input.existingMonthly || 0) * 12,
      rate: rate, stressAdd: stress, termYears: term, dsrLimitPercent: 40, repayType: 'equal',
    });
    var limit = Math.floor(loan.limit / 1e6) * 1e6; // 은행 한도처럼 백만원 아래는 버린다
    var extra = acq.total + broker.total + regi.totalMin;
    var oneHome = B.homes === 1 || !!B.tempTwoHome;
    var ptax = official ? E.calcPropertyTax(official, oneHome) : null;
    var ctax = official ? E.calcComprehensiveTax({ officialPrice: official, homes: oneHome ? 1 : B.homes, regulated: reg.regulated }) : null;
    return {
      who: who, price: price, acq: acq, broker: broker, regi: regi, extra: extra, total: price + extra,
      ltvPercent: ltv, stress: stress, incomeKnown: incomeKnown, loan: loan, limit: limit,
      binding: loan.binding ? loan.binding.key : null,
      cash: price + extra - limit, monthly: limit * E.dsrAnnualFactor(rate, term * 12, 'equal') / 12,
      firstYearInterest: limit * rate / 100,
      propertyTax: ptax ? ptax.total : null, comprehensiveTax: ctax ? ctax.total : null,
      comprehensiveYear: ctax ? ctax.taxYear : null, holding: ptax ? ptax.total + ctax.total : null,
    };
  }

  // ── 전세로 살 때와 비교 ───────────────────────────────
  /**
   * 같은 집을 사서 사는 경우와 전세로 사는 경우, years 년 뒤 남는 돈의 차이(사기 − 전세, 원).
   *
   * 두 경우 모두 처음에 같은 현금(costs().cash)을 쥐고 매달 같은 돈을 쓴다고 놓는다. 전세 쪽은 보증금과
   * 중개보수를 내고 남은 돈을 저축하고, 모자라면 전세대출을 받는다. 매달 덜 나가는 만큼 대출을 갚거나 저축한다.
   *   buy   costs() 결과                   deposit  전세보증금(원)
   *   save  세후 저축 금리(연 %)            rate     주택담보·전세대출 금리(연 %), term 상환 기간(년)
   *   holding 1년 보유세(원)               sellDate(years) → 'YYYY-MM-DD'
   * 집값은 해마다 growth(%)씩 오르고 보증금은 2년마다 집값이 오른 만큼 다시 맞춘다. 보유세는 첫해 값으로 둔다.
   * 산 사람은 그 집에 계속 산 1주택자로 보고 양도세를 매긴다.
   */
  function rentGap(o, growth, years, E) {
    var buy = o.buy, i = o.rate / 1200, s = o.save / 1200, g = 1 + growth / 100, pay = buy.monthly;
    var debt = buy.limit, dep = o.deposit, acct = buy.cash - dep - o.leaseFee;
    for (var m = 1; m <= years * 12; m += 1) {
      var paid = 0;
      if (debt > 0) { var due = debt * (1 + i); paid = Math.min(pay, due); debt = due - paid; if (debt < 1) debt = 0; }
      acct = acct * (1 + (acct < 0 ? i : s)) + paid + o.holding / 12;
      if (m % 24 === 0) { var next = o.deposit * Math.pow(g, m / 12); acct -= next - dep; dep = next; }
    }
    var sell = buy.price * Math.pow(g, years), fee = E.calcBrokerageFee({ price: sell, type: 'sale' }).total;
    var tax = E.calcTransferTax({
      sellPrice: sell, buyPrice: buy.price, cost: buy.extra + fee, holdYears: years, liveYears: years, homes: 1, onlyHome: true,
      regulated: o.regulated, acquiredInRegulatedArea: o.regulated, sellDate: o.sellDate(years),
    }).total;
    return { gap: sell - fee - tax - debt - (acct + dep), sell: sell, tax: tax, fee: fee, debt: debt };
  }
  /** 사는 것과 전세가 같아지는 집값 상승률(연 %). −20~30% 안에 없으면 null. */
  function breakEven(o, years, E) {
    var lo = -20, hi = 30;
    if (rentGap(o, lo, years, E).gap > 0 || rentGap(o, hi, years, E).gap < 0) return null;
    while (hi - lo > 0.005) { var mid = (lo + hi) / 2; if (rentGap(o, mid, years, E).gap < 0) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  // ── 가진 현금으로 찾기 ────────────────────────────────
  /**
   * 필요한 현금이 buy.cash(원) 이하인 평형만 남긴 단지 목록. 평형마다 buy: {cash, limit, monthly}를 붙인다.
   * 목록 자료에는 공시가격이 없어 등기비용은 추정이다. 원래 목록은 바꾸지 않는다.
   */
  function affordable(apts, buy, E, rates) {
    var memo = {}, regs = {}, out = [];
    apts.forEach(function (a) {
      var dong = a.region.slice(a.region_key.length).trim(), rk = a.region_key + '|' + dong;
      var reg = regs[rk] || (regs[rk] = regulation(a.region_key, dong, rates)), units = [];
      a.units.forEach(function (u) {
        var k = reg.loanRegion + reg.bondRegion + (u.area_m2 > 85) + u.recent_price;
        var c = memo[k] || (memo[k] = costs(Object.assign({}, buy, { price: u.recent_price * 1e4, area: u.area_m2, regulation: reg }), E));
        if (c.cash <= buy.cash) units.push(Object.assign({}, u, { buy: { cash: c.cash, limit: c.limit, monthly: c.monthly } }));
      });
      if (units.length) out.push(Object.assign({}, a, { units: units }));
    });
    return out;
  }
  /** 가진 현금으로 살 수 있는 가장 비싼 매매가(원, 전용 85㎡ 이하). 500만원 단위로 내림한다. */
  function maxPrice(buy, reg, E) {
    var step = 5e6, lo = 0, hi = 2e4; // 1,000억
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (costs(Object.assign({}, buy, { price: mid * step, area: 84, regulation: reg }), E).cash <= buy.cash) lo = mid; else hi = mid;
    }
    return lo * step;
  }

  /**
   * 예산 안 단지 수. rows(loadBudget)의 지역마다 그 지역 규정으로 매수 가능 금액을 구해, 전용 85㎡ 이하 최저 시세가
   * 그 안에 드는 단지를 센다. 돌려주는 값: { total, regions: [{ rk, sido, n, of }] } — n 은 예산 안, of 는 전체.
   */
  function withinBudget(rows, buy, E, rates) {
    var tops = {}, by = {}, list = [];
    rows.forEach(function (row) {
      var reg = regulation(row[0], row[1], rates), k = reg.loanRegion + reg.bondRegion;
      var top = tops[k] == null ? (tops[k] = maxPrice(buy, reg, E) / 1e6) : tops[k];
      var o = by[row[0]] || (by[row[0]] = { rk: row[0], sido: row[0].split(' ')[0], n: 0, of: 0 });
      if (!o.of) list.push(o);
      var v = 0; row[2].forEach(function (d) { v += d; o.of += 1; if (v <= top) o.n += 1; });
    });
    return { total: list.reduce(function (s, o) { return s + o.n; }, 0), regions: list };
  }

  // ── 전세로 찾기 ───────────────────────────────────────
  //  이사 뒤에도 갖고 있을 집을 기준으로 고른다. 2주택 이상은 전세대출 보증이 제한돼 대출 없이 계산한다.
  var RENTERS = {
    none:  { label: '무주택' },
    youth: { label: '무주택, 청년·신혼부부', youth: true },
    one:   { label: '1주택', oneHome: true },
    multi: { label: '2주택 이상', noLoan: true },
  };
  function loadLease() {
    return manifest().then(function (m) { return m.lease ? getJson('cx/' + m.lease) : null; });
  }
  /** HUG 전세보증금반환보증 기준에 드는지. 앞선 근저당은 없다고 보고, 집값은 이 면적의 매매 시세다. day: YYYY-MM-DD */
  function guardOf(deposit, sale, metro, day, E) {
    var r = E.calcDepositSafety({ type: 'apt', metro: metro, deposit: deposit * 1e4, price: sale * 1e4, date: day });
    if (!r) return null;
    var cap = r.depositCap / 1e8 + '억';
    return { pass: r.pass, limit: Math.min(r.base.limit, r.depositCap), tag: !r.capOk ? cap + ' 초과' : !r.base.limitOk ? '집값 90% 초과' : '기준 이내',
      text: r.pass ? '근저당이 없다면 HUG 보증 기준 이내' : !r.capOk ? '보증금이 ' + cap + '원을 넘어 HUG 보증 대상이 아님' : '보증금이 집값의 90%를 넘어 HUG 보증 기준 밖' };
  }
  /**
   * 맞춤 찾기 목록(loadFinder)을 전세 기준으로. 최근 6개월 신규 전세가 있는 단지만 남고, units 의 가격이 보증금이 된다.
   * 평형마다 n(6개월 건수), sale(매매 시세, 없으면 null), ratio(전세가율), guard, low(지역보다 크게 낮은 전세)를 붙인다.
   * 단지에는 rebuild(재건축 추정)와 mixed(임대주택 계약을 뺀 단지)를 붙인다. lease 의 줄 순서는 apts 와 같아야 한다.
   */
  function leaseApts(apts, lease, day, E) {
    if (!lease || lease.n !== apts.length) return [];
    var out = [], has = function (list) { var m = {}; (list || []).forEach(function (i) { m[i] = true; }); return m; };
    var old = has(lease.rb), mixed = has(lease.jp), low = {}, lo = lease.lo || [];
    for (var k = 0; k < lo.length; k += 2) low[lo[k] + '/' + lo[k + 1]] = true;
    apts.forEach(function (a, i) {
      var row = lease.u[i], units = [], metro = METRO.indexOf(a.region_key.split(' ')[0]) >= 0, latest = 0;
      for (var j = 0; j < row.length; j += 5) {
        var s = row[j + 4] >= 0 ? a.units[row[j + 4]].recent_price : null;
        units.push({ area_m2: row[j], recent_price: row[j + 1], last: row[j + 2], n: row[j + 3], sale: s,
          ratio: s ? row[j + 1] / s * 100 : null, guard: s ? guardOf(row[j + 1], s, metro, day, E) : null, low: !!low[i + '/' + j / 5] });
        latest = Math.max(latest, row[j + 2]);
      }
      if (units.length) out.push(Object.assign({}, a, { units: labelUnits(units), latest: latest, value: null, jeonse_ratio: null, metro: metro, rebuild: !!old[i], mixed: !!mixed[i] }));
    });
    return out;
  }
  /** 전세로 들어갈 때 필요한 현금(원) = 보증금 + 중개보수 − 전세대출. 대출은 보증기관 셋 중 가장 많이 나오는 곳. */
  function leaseCosts(o, E) {
    var R = RENTERS[o.who] || RENTERS.none, rate = o.rate > 0 ? o.rate : 4;
    var list = R.noLoan ? [] : E.calcJeonseLoanByAgency(o.deposit, { metro: o.metro, income: o.income || 0, youth: R.youth, oneHome: R.oneHome, rate: rate })
      // 수도권 밖 1주택자의 HF·SGI 한도는 확인하지 못했다. 확인한 HUG 만 쓴다.
      .filter(function (a) { return !(R.oneHome && !o.metro) || a.key === 'HUG'; });
    var best = list.filter(function (a) { return a.eligible; })[0], limit = best ? Math.floor(best.limit / 1e6) * 1e6 : 0;
    var fee = E.calcBrokerageFee({ price: o.deposit, type: 'jeonse' }).total;
    return { cash: o.deposit + fee - limit, limit: limit, fee: fee, monthly: limit * rate / 1200, agency: best ? best.key : null };
  }
  /** affordable() 의 전세판. */
  function leaseable(apts, buy, E) {
    var memo = {}, out = [];
    apts.forEach(function (a) {
      var units = [];
      a.units.forEach(function (u) {
        var k = a.metro + '|' + u.recent_price, c = memo[k] || (memo[k] = leaseCosts(Object.assign({}, buy, { deposit: u.recent_price * 1e4, metro: a.metro }), E));
        if (c.cash <= buy.cash) units.push(Object.assign({}, u, { buy: c }));
      });
      if (units.length) out.push(Object.assign({}, a, { units: units }));
    });
    return out;
  }
  /** 가진 현금으로 들어갈 수 있는 가장 비싼 보증금(원). 500만원 단위로 내림한다. */
  function maxDeposit(buy, metro, E) {
    var step = 5e6, lo = 0, hi = 2e4;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (leaseCosts(Object.assign({}, buy, { deposit: mid * step, metro: metro }), E).cash <= buy.cash) lo = mid; else hi = mid;
    }
    return lo * step;
  }

  /** 점수 엔진의 explain() 결과를 표로. 맞춤 찾기 팝업과 단지 리포트가 함께 쓴다 */
  function scoreRows(list) {
    return '<dl class="cx-score">' + list.map(function (x) {
      return '<div><dt>' + esc(x.name) + '<small>비중 ' + x.weight + '%</small></dt><dd class="n">' + (x.missing ? '<small>자료 부족</small>' : x.score) + '</dd><dd class="b"><i style="width:' + (x.missing ? 0 : x.score) + '%"></i></dd><dd class="t">' + x.lines.map(esc).join('<br>') + '</dd></div>';
    }).join('') + '</dl>';
  }

  // ── 요약 문장 ─────────────────────────────────────────
  /** 데이터가 있는 항목만 말한다. 평가하는 말 대신 숫자를 앞세운다. */
  function facts(ctx) {
    var r = ctx.rec, g = ctx.group, out = [], miss = [];
    if (r.sw) out.push({ k: '역', v: r.sw[0] + ' ' + r.sw[1].toLocaleString() + 'm', s: '단지 대표 좌표에서 잰 직선거리' });
    else miss.push(r.la ? '반경 안에서 지하철역을 찾지 못함' : '역 거리(단지 좌표 없음)');
    if (r.cm) {
      var hubs = Object.keys(r.cm).sort(function (a, b) { return r.cm[a] - r.cm[b]; });
      if (hubs.length) out.push({ k: '통근(추정)', v: hubs[0] + ' ' + r.cm[hubs[0]] + '분', s: hubs.slice(1).map(function (h) { return h + ' ' + r.cm[h] + '분'; }).join(' · ') });
    }
    if (r.el) out.push({ k: '초등학교', v: r.el[0].replace('초등학교', '초') + ' ' + r.el[1].toLocaleString() + 'm', s: '가까운 학교이며 배정 학교와 다를 수 있음' });
    else miss.push('초등학교 거리');
    if (ctx.pos && g) {
      var diff = (g.unit / ctx.pos.median - 1) * 100;
      out.push({ k: '지역 안 가격', v: '㎡당 ' + Math.round(g.unit).toLocaleString() + '만원',
        s: ctx.gu + ' 중앙값보다 ' + Math.abs(diff).toFixed(0) + '% ' + (diff >= 0 ? '높음' : '낮음') + ' · ' + ctx.pos.total + '개 단지 중 ' + ctx.pos.rank + '번째' });
    }
    if (r.hh) out.push({ k: '규모', v: sizeText(r.hh, r.ho), s: r.pk ? '세대당 주차 ' + r.pk + '대' : '' });
    else miss.push('세대수');
    if (!r.op) miss.push(r.s ? '공시가격(같은 이름의 단지가 있어 연결하지 않음)' : '공시가격');
    return { rows: out, missing: miss };
  }

  // ── 지역 흐름 ─────────────────────────────────────────
  /** 지수 배열의 마지막 값이 back 개월 전보다 얼마나 변했는지(%). 값이 모자라면 null. */
  function indexChange(series, back) {
    if (!series) return null;
    var n = series.length, a = series[n - 1 - back], b = series[n - 1];
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  }
  /** 신고 기한(계약 후 30일)이 모두 지난 달의 수. 뒤쪽 달은 거래가 더 늘어날 수 있다. */
  function settledMonths(months, latest) {
    return months.filter(function (m) { return Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0) + 30 * 86400000 <= Date.parse(latest); }).length;
  }
  /** 매매지수 장기 이력 요약. 최고점과, 고점에서 가장 많이 내린 구간을 찾는다. 앞으로의 방향을 뜻하지 않는다. */
  function cycle(values) {
    var hi = null, top = null, drop = { pct: 0 }, last = null;
    values.forEach(function (v, i) {
      if (v == null) return;
      last = i;
      if (hi == null || v >= values[hi]) hi = i;
      if (top == null || v > values[top]) top = i;
      var d = (v / values[top] - 1) * 100;
      if (d < drop.pct) drop = { pct: d, from: top, to: i };
    });
    if (last == null) return null;
    return { high: hi, last: last, fromHigh: (values[last] / values[hi] - 1) * 100, drop: drop.pct <= -1 ? drop : null,
      since: drop.pct <= -1 ? (values[last] / values[drop.to] - 1) * 100 : null };
  }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function flowRow(r, months, latest) {
    var k = settledMonths(months, latest), v = r.v || [], a = k >= 6 ? sum(v.slice(k - 3, k)) : null, b = k >= 6 ? sum(v.slice(k - 6, k - 3)) : null;
    return {
      key: r.k, raw: r, y: indexChange(r.si, 12), q: indexChange(r.si, 3), jy: indexChange(r.ji, 12), jr: r.jr == null ? null : r.jr,
      m84: r.m84 || null, vol: a, volChange: b >= 10 ? (a / b - 1) * 100 : null,
      hi: r.hi ? (r.hi[2] / r.hi[1] - 1) * 100 : null, // 최고점 대비
    };
  }

  // ── 데이터 로드 ───────────────────────────────────────
  // 이 스크립트가 있는 assets/ 를 기준으로 읽는다. 루트와 calculators/ 양쪽에서 쓴다.
  var ASSETS = typeof document !== 'undefined' && document.currentScript ? new URL('.', document.currentScript.src).href : '../assets/';
  var cache = {};
  function getJson(path) {
    if (!cache[path]) {
      cache[path] = fetch(ASSETS + path).then(function (r) {
        if (!r.ok) throw new Error(path + ' ' + r.status);
        return r.json();
      });
      cache[path].catch(function () { delete cache[path]; });
    }
    return cache[path];
  }
  function manifest() { return getJson('cx/manifest.json'); }
  function loadRegion(rk) {
    return manifest().then(function (m) {
      if (!m.files[rk]) throw new Error('region ' + rk);
      return getJson('cx/' + m.files[rk]);
    });
  }
  function budgetFile() { return manifest().then(function (m) { return getJson('cx/' + m.budget); }); }
  function loadBudget() { return budgetFile().then(function (d) { return d.rows; }); }
  function loadBusy() { return budgetFile().then(function (d) { return d.busy; }); }
  function loadIndex() { return manifest().then(function (m) { return getJson('cx/' + m.index); }); }
  function loadFlow() { return manifest().then(function (m) { return getJson('cx/' + m.flow); }); }
  function loadHistory() { return manifest().then(function (m) { return m.history ? getJson('cx/' + m.history) : null; }); }
  /** 실거래 조회용 시·도 조각(build_tx_shards.py pack_sido)을 거래 목록으로 푼다. 단지 정보는 apt 로 공유한다. */
  function unpackDeals(j) {
    var c = j.cols, t = j.t, out = new Array(t.d.length), i = 0, x = {};
    j.x.forEach(function (k) { x[k] = 1; });
    function iso(v) { v = String(v); return '20' + v.slice(0, 2) + '-' + v.slice(2, 4) + '-' + v.slice(4); }
    c.n.forEach(function (n, a) {
      var rk = j.regions[c.r[a]], rec = { n: n, d: c.d[a], s: c.s[a] };
      var apt = { id: idOf(rk, rec), name: c.dn[a] || n, region_key: rk, region: (rk + ' ' + c.d[a]).trim(), built_year: c.by[a] || null, households: c.hh[a] || null, own_households: (c.ho && c.ho[a]) || null,
        lat: c.la[a] || null, lng: c.ln[a] || null, subway: c.sw[a] ? { station: c.sw[a], distance_m: c.swm[a] } : null, elementary: c.el[a] ? { name: c.el[a], distance_m: c.elm[a] } : null };
      // 검색은 신고 이름과 보여 주는 이름 양쪽으로 된다.
      apt.hay = (n + ' ' + apt.name + ' ' + apt.region).toLowerCase();
      for (var e = i + c.c[a]; i < e; i += 1) {
        out[i] = { apt: apt, date: iso(t.d[i]), area_m2: t.a[i], pyeong: j.q[i] || Math.round(t.a[i] / 3.3058), price: t.p[i], floor: t.f[i] };
        if (x[i]) out[i].canceled = true;
      }
    });
    return out;
  }
  /** 맞춤 내집 찾기 목록. 열 단위 조각을 score.js 가 쓰는 단지 객체로 편다. */
  function loadFinder() {
    return manifest().then(function (m) { return getJson('cx/' + m.finder).then(function (f) { return unpackFinder(f); }); });
  }
  /** 평형 이름. 반올림한 면적이 겹치면 소수 첫째 자리까지 적는다. */
  function labelUnits(units) {
    var seen = {};
    units.forEach(function (x) { x.nm = nominal(x.area_m2); seen[x.nm] = (seen[x.nm] || 0) + 1; });
    units.forEach(function (x) { x.label = (seen[x.nm] > 1 ? x.area_m2.toFixed(1) : x.nm) + '㎡(' + Math.round(x.area_m2 / 3.3058) + '평)'; });
    return units;
  }
  function unpackFinder(f) {
    var c = f.cols, out = [];
    for (var i = 0; i < f.n; i += 1) {
      var rk = f.regions[c.r[i]], parts = rk.split(' '), u = c.u[i], units = [], latest = 0;
      for (var j = 0; j < u.length; j += 3) {
        units.push({ area_m2: u[j], recent_price: u[j + 1], last: u[j + 2] });
        latest = Math.max(latest, u[j + 2]);
      }
      labelUnits(units);
      out.push({
        id: rk + '|' + c.n[i] + (c.s[i] ? '|' + c.d[i] : ''),
        name: c.n[i], display_name: c.dn[i] || '', region: (rk + ' ' + c.d[i]).trim(), region_key: rk,
        sido: parts[0], sigungu: parts.slice(1).join(' '),
        built_year: c.by[i] || null, households: c.hh[i] || null, own_households: (c.ho && c.ho[i]) || null,
        lat: c.la[i] || null, lng: c.ln[i] || null,
        subway: c.sw[i] ? { station: c.sw[i], line: '', distance_m: c.swm[i] } : null,
        elementary: c.el[i] ? { name: c.el[i], distance_m: c.elm[i] } : null,
        units: units, price_history: c.ph[i], recent_tx_count: c.r6[i], latest: latest,
        builder: c.bl[i] || '', parking_per_household: c.pk[i] || null, commute: c.cm[i] || null, jeonse_ratio: (c.jr && c.jr[i]) || null,
        school: c.sc && c.sc[i] ? { index: c.sc[i] } : null,
        around: c.ac && c.ac[i] >= 0 ? { academy: c.ac[i], care: c.cl[i], night: c.nr[i], park_m: c.pm[i] } : null,
      });
    }
    (f.rz || []).forEach(function (z) { out[z[0]].zone = zoneOf(z[1], z[2], z[3], z[4], z[5]); });
    return out;
  }
  /** 정비사업 구역 안 단지(_meta/lib_redevelopment.py). 구역 자료가 있는 지역은 manifest.redev 에 [자료 이름, 기준월]이 있다. */
  var ZONE_STAGE = { 구역지정: '정비구역 지정', 추진위: '추진위원회', 조합설립: '조합설립인가', 시행자지정: '사업시행자 지정', 건축심의: '건축심의', 사업시행: '사업시행인가', 관리처분: '관리처분인가', 착공: '착공' };
  function zoneOf(type, stage, from, to, by) {
    return { type: type, stage: stage, short: type + ' ' + stage, label: type + ' ' + (ZONE_STAGE[stage] || stage), from: from || null, to: to || null, late: !!from || stage === '관리처분' || stage === '착공', by: by || null };
  }
  function recZone(rec) { return rec && rec.rz ? zoneOf(rec.rz[0], rec.rz[1], rec.rz[3], rec.rz[4], rec.rz[5]) : null; }
  function ymKo(m) { return m.slice(0, 4) + '년 ' + +m.slice(5) + '월'; }
  /** 정비사업 안내 문장. src = manifest.redev[시·도]. 시 고시로 확인한 구역은 z.by 에 자료가 따로 있다. */
  function zoneNote(z, src, forLease) {
    src = z.by || src;
    return (src ? src[0] + '(' + ymKo(src[1]) + ' 기준)에 ' : '공공 정비사업 자료에 ') + z.label + ' 단계로 나옵니다.'
      + (z.from ? ' 이주 기간은 ' + ymKo(z.from) + (z.to && z.to !== z.from ? '부터 ' + (z.to.slice(0, 4) === z.from.slice(0, 4) ? ymKo(z.to).slice(6) : ymKo(z.to)) + '까지입니다.' : '부터입니다.') : '')
      + (forLease ? ' 이주가 시작되면 계약 기간을 채우지 못할 수 있으니 이주 시기를 확인하세요.' : z.late ? (z.from ? '' : ' 이주를 앞두었거나 시작한 단계입니다.') + ' 입주할 수 있는지 먼저 확인하세요.' : '');
  }
  /**
   * 투기과열지구 정비사업의 조합원 지위 양도 제한. 해당 없으면 null. rule = rates.js redevMembership
   * now: 이미 제한되는 단계인지, text: 한 줄 안내, except: 예외(법 제39조제2항 단서, 시행령 제37조)
   */
  function memberLimit(z, regulated, rule) {
    if (!z || !regulated || !rule || !rule.from[z.type]) return null;
    var order = Object.keys(ZONE_STAGE), now = order.indexOf(z.stage) >= order.indexOf(rule.from[z.type]), rebuild = z.type === '재건축';
    var gate = ZONE_STAGE[rule.from[z.type]] + (rebuild ? '(신탁·공공 방식은 사업시행자 지정)' : '');
    return {
      now: now,
      title: now ? '지금 사면 조합원이 되지 못할 수 있습니다' : ZONE_STAGE[rule.from[z.type]] + ' 뒤에는 조합원 지위를 넘겨받기 어렵습니다',
      text: '투기과열지구에서 ' + gate + ' 뒤에 산 사람은 원칙적으로 조합원이 될 수 없고, 새 아파트 대신 손실보상 대상이 됩니다. '
        + (now ? '계약 전에 조합과 구청에서 이 매물의 조합원 지위가 넘어오는지 확인하세요.' : '자료 기준일 이후 인가가 났는지, 언제 날 예정인지 계약 전에 확인하세요.'),
      except: ['판 사람이 1세대 1주택자이고 ' + rule.ownYears + '년 이상 소유, ' + rule.liveYears + '년 이상 거주', '근무나 생업, 1년 이상 치료, 취학, 결혼으로 판 사람의 세대 전원이 다른 시·군으로 이사', '상속받은 집으로 세대 전원이 이사하거나, 해외 이주 또는 2년 이상 해외 체류']
        .concat(rebuild ? ['조합설립인가 뒤 3년 넘게 사업시행인가 신청이 없는 사업에서, 3년 이상 소유한 사람이 신청 전에 파는 경우'] : [])
        .concat(rebuild ? ['사업시행인가 뒤 3년 안에 착공하지 못한 사업에서, 3년 이상 소유한 사람이 착공 전에 파는 경우'] : []),
      source: rule.source, url: rule.url,
    };
  }
  /** 주변 자료(_meta/lib_amenity.py). 맞춤 찾기 목록의 값(build_complex_shards.py amenity_cols)과 같아야 한다. */
  function aroundOf(am) {
    return am ? { academy: am.a, care: am.c, night: Math.round(am.n / (am.s + am.n + 10) * 100), park_m: am.p ? am.p[1] : 9999, detail: am } : null;
  }
  /** 단지 하나를 점수 엔진(score.js)이 읽는 모양으로. 맞춤 찾기 목록과 같은 점수가 나온다. latest 는 자료의 마지막 거래일(YYYY-MM-DD) */
  function toApt(rk, rec, latest) {
    var end = +latest.slice(0, 4) * 12 + +latest.slice(5, 7) - 1, sums = [], ns = [], cut = Date.parse(latest) - 180 * 86400000, r6 = 0, mid = {};
    rec.t.forEach(function (d) { var k = areaKey(d[1]); (mid[k] = mid[k] || []).push(d[2]); });
    Object.keys(mid).forEach(function (k) { mid[k] = median(mid[k]); });
    for (var i = 0; i < 12; i += 1) { sums.push(0); ns.push(0); }
    rec.t.forEach(function (d) {
      var m = monthOf(d[0]), at = 11 - (end - (+m.slice(0, 4) * 12 + +m.slice(5, 7) - 1));
      if (at >= 0 && at < 12) { sums[at] += d[2] / mid[areaKey(d[1])]; ns[at] += 1; }
      if (dateOf(d[0]) >= cut) r6 += 1;
    });
    return {
      id: idOf(rk, rec), region_key: rk, zone: recZone(rec), built_year: rec.by || null, households: rec.hh || null, own_households: rec.ho || null, lat: rec.la || null, lng: rec.ln || null,
      subway: rec.sw ? { station: rec.sw[0], distance_m: rec.sw[1] } : null, elementary: rec.el ? { name: rec.el[0], distance_m: rec.el[1] } : null,
      school: rec.sc ? { index: rec.sc.i, detail: rec.sc } : null, around: aroundOf(rec.am), commute: rec.cm || null, recent_tx_count: r6,
      units: groupByArea(rec.t).map(function (g) { return { area_m2: Math.round(g.area * 10) / 10, recent_price: g.price }; }),
      price_history: sums.map(function (v, k) { return ns[k] ? v / ns[k] : 0; }),
    };
  }
  function loadBond(E) {
    return getJson('bond_rate.json').then(function (j) { return E.applyBondDiscountRate(j); })
      .catch(function () { return E.applyBondDiscountRate(null); });
  }

  // ── 이름 검색 ─────────────────────────────────────────
  function norm(s) { return String(s || '').toLowerCase().replace(/[\s()·\-,]/g, ''); }
  function searchIndex(index, q, limit) {
    var terms = String(q || '').trim().split(/\s+/).map(norm).filter(Boolean);
    if (!terms.length) return [];
    var hits = [];
    for (var i = 0; i < index.rows.length; i += 1) {
      var r = index.rows[i];
      if (!r._h) r._h = norm(r[1]) + '\n' + norm(r[2] || '') + '\n' + norm(index.regions[r[0]] + r[3]);
      var ok = terms.every(function (t) { return r._h.indexOf(t) >= 0; });
      if (!ok) continue;
      var n = norm(r[1]), d = norm(r[2] || ''), t0 = terms[terms.length - 1];
      var score = (n === t0 || d === t0 ? 0 : n.indexOf(t0) === 0 || d.indexOf(t0) === 0 ? 1 : 2);
      hits.push([score, i, r]);
    }
    hits.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    return hits.slice(0, limit || 8).map(function (h) {
      var r = h[2], rk = index.regions[r[0]];
      return { id: rk + '|' + r[1] + (r[9] ? '|' + r[3] : ''), name: r[2] || r[1], place: rk + ' ' + r[3], built: r[4], hh: r[5], area: r[6], price: r[7], n: r[8] };
    });
  }
  function reportUrl(id, area) { return 'complex.html?c=' + encodeURIComponent(id) + (area ? '&a=' + area : ''); }

  /** 입력칸에 단지명 자동완성을 붙인다. 색인은 처음 입력할 때 받는다. */
  /** opts.form: 단지가 없는 검색어(취득세 등)도 쓰는 통합 검색창. Enter 는 고른 단지가 없으면 폼을 보낸다. */
  function attachSearch(input, list, onPick, opts) {
    var inForm = !!(opts && opts.form);
    var items = [], active = -1, seq = 0;
    function close() { list.hidden = true; list.innerHTML = ''; items = []; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    function paint(msg) {
      list.innerHTML = msg ? '<li class="cx-sg-msg">' + esc(msg) + '</li>' : items.map(function (it, i) {
        return '<li role="option" id="' + list.id + '-' + i + '" data-i="' + i + '" aria-selected="' + (i === active) + '"><strong>' + esc(it.name) + '</strong><span>'
          + esc(it.place) + (it.built ? ' · ' + it.built + '년' : '') + (it.hh ? ' · ' + it.hh.toLocaleString() + '세대' : '') + '</span></li>';
      }).join('');
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
    }
    function run() {
      var q = input.value.trim(), my = ++seq;
      if (q.length < 2) { close(); return; }
      if (!items.length && !inForm) paint('찾는 중…');
      loadIndex().then(function (idx) {
        if (my !== seq) return;
        items = searchIndex(idx, q, inForm ? 5 : 8); active = -1;
        if (inForm && !items.length) { paint('일치하는 단지가 없습니다. 검색을 누르면 계산기와 글에서 찾습니다.'); return; }
        paint(items.length ? '' : '일치하는 단지가 없습니다. 최근 12개월 안에 매매가 신고된 단지만 나옵니다.');
      }).catch(function () { if (my === seq && !inForm) paint('단지 목록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.'); });
    }
    function pick(i) { if (!items[i]) return; var it = items[i]; close(); input.value = ''; onPick(it); }
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
    input.addEventListener('input', run);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'Enter' && inForm && active < 0) return;
      if (e.key === 'Enter') { e.preventDefault(); if (items.length) pick(active < 0 ? 0 : active); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        paint(''); input.setAttribute('aria-activedescendant', list.id + '-' + active);
      }
    });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); var li = e.target.closest('[data-i]'); if (li) pick(+li.dataset.i); });
    input.addEventListener('blur', function () { setTimeout(close, 120); });
  }

  // ── 비교함·내 자금 ────────────────────────────────────
  //  비교함은 단지 이름뿐이라 기기에 남긴다. 내 자금(현금·소득·대출)은 이 탭에만 두고,
  //  사용자가 '이 기기에 저장'을 켰을 때만(topda:keep) 기기에도 남긴다. app.js topdaStore 와 같은 규칙이다.
  var BASKET = 'topda:compare', BUYER = 'topda:buyer', MAX_COMPARE = 4;
  function readStore(k, fallback) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function writeStore(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 */ } }
  function basket() { var b = readStore(BASKET, []); return Array.isArray(b) ? b.filter(parseId).slice(0, MAX_COMPARE) : []; }
  function toggleBasket(id) {
    var b = basket(), i = b.indexOf(id);
    if (i >= 0) b.splice(i, 1); else if (b.length >= MAX_COMPARE) return { full: true, list: b }; else b.push(id);
    writeStore(BASKET, b);
    return { full: false, list: b, on: i < 0 };
  }
  function box(kind) { try { return window[kind]; } catch (e) { return null; } }
  function keeping() { try { return localStorage.getItem('topda:keep') === '1'; } catch (e) { return false; } }
  function rawBuyer() {
    var v = null;
    try { v = JSON.parse(sessionStorage.getItem(BUYER)); } catch (e) { v = null; }
    if (!v && keeping()) v = readStore(BUYER, null);
    return v && typeof v === 'object' ? v : null;
  }
  /** 내 자금. 금액은 원. cash 는 보유 현금이고 안 넣었으면 0. set 은 사용자가 한 번이라도 넣었는지. */
  function buyer() {
    var b = rawBuyer() || {};
    return { who: BUYERS[b.who] ? b.who : 'none', cash: +b.cash > 0 ? +b.cash : 0, income: +b.income || 0, existingMonthly: +b.existingMonthly || 0,
      rate: b.rate >= 0 && b.rate <= 20 ? +b.rate : 4, term: b.term >= 1 && b.term <= 50 ? +b.term : 30, set: !!rawBuyer() };
  }
  /** 넘긴 항목만 고친다 */
  function saveBuyer(patch) {
    var next = Object.assign(buyer(), patch), out = {};
    ['who', 'cash', 'income', 'existingMonthly', 'rate', 'term'].forEach(function (k) { out[k] = next[k]; });
    try { sessionStorage.setItem(BUYER, JSON.stringify(out)); } catch (e) { /* 저장 불가 환경 */ }
    if (keeping()) writeStore(BUYER, out);
  }
  function clearBuyer() { ['sessionStorage', 'localStorage'].forEach(function (k) { try { box(k).removeItem(BUYER); } catch (e) { /* 저장 불가 환경 */ } }); }

  // ── 최근 본 단지(단지 이름만, 이 기기) ─────────────────
  var RECENT = 'topda:recent';
  function recent() { var r = readStore(RECENT, []); return Array.isArray(r) ? r.filter(function (x) { return x && parseId(x.id); }).slice(0, 8) : []; }
  function addRecent(id, name, place) {
    writeStore(RECENT, [{ id: id, name: name, place: place }].concat(recent().filter(function (x) { return x.id !== id; })).slice(0, 8));
  }

  // ── 관심 단지(단지 이름과 저장 당시 기준가, 이 기기) ─────
  var SAVED = 'topda:saved', MAX_SAVED = 30;
  function saved() { var r = readStore(SAVED, []); return Array.isArray(r) ? r.filter(function (x) { return x && parseId(x.id); }).slice(0, MAX_SAVED) : []; }
  function savedOf(id) { return saved().filter(function (x) { return x.id === id; })[0] || null; }
  /** entry: {id, name, place, area, label, price(만원), at(YYMMDD 숫자)}. 이미 있으면 뺀다 */
  function toggleSaved(entry) {
    var list = saved(), on = !list.some(function (x) { return x.id === entry.id; });
    if (on && list.length >= MAX_SAVED) return { full: true, on: false };
    writeStore(SAVED, on ? [entry].concat(list) : list.filter(function (x) { return x.id !== entry.id; }));
    return { full: false, on: on };
  }
  /** 저장 당시 기준가와 지금 기준가. 면적이 다르면 비교하지 않는다(now = null). 목록의 기준가는 거래가 가장 많은 면적 것이다 */
  function savedRows(idx) {
    var at = {};
    idx.rows.forEach(function (r) { at[idx.regions[r[0]] + '|' + r[1] + (r[9] ? '|' + r[3] : '')] = r; });
    return saved().map(function (x) {
      var r = at[x.id], same = r && Math.round(r[6]) === Math.round(x.area);
      return Object.assign({ now: same ? r[7] : null, change: same && x.price ? (r[7] / x.price - 1) * 100 : null, gone: !r }, x);
    });
  }
  function savedTable(idx, prefix, limit) {
    return '<table class="sheet saved-table"><tbody>' + savedRows(idx).slice(0, limit || MAX_SAVED).map(function (x) {
      var d = x.change, moved = d != null && Math.abs(d) >= 0.05;
      return '<tr><th scope="row"><a href="' + (prefix || '') + reportUrl(x.id, x.area) + '">' + esc(x.name) + '</a><small>' + esc(x.place) + ' · 전용 ' + esc(x.label || x.area + '㎡') + '</small></th><td class="num"><b>' + man(x.now || x.price) + '원</b><small>'
        + (x.gone ? '최근 12개월 거래 없음' : d == null ? ymd(x.at) + ' 저장 당시' : ymd(x.at) + ' 저장 · ' + (moved ? '<span class="' + (d > 0 ? 'up' : 'down') + '">' + pct(d) + '</span>' : '변동 없음')) + '</small></td></tr>';
    }).join('') + '</tbody></table>';
  }

  // ── 금액 입력칸 ───────────────────────────────────────
  //  단지·홈 화면의 금액은 모두 만원으로 받는다. '3억 2,500'처럼 써도 읽는다.
  /** 글자 → 만원. 읽을 수 없거나 비었으면 null, 음수는 NaN. */
  function parseMan(text) {
    var s = String(text == null ? '' : text).replace(/[\s,원]/g, '');
    if (!s) return null;
    if (/^[-−]/.test(s)) return NaN;
    var m = /^(?:(\d+(?:\.\d+)?)억)?(?:(\d+(?:\.\d+)?)만?)?$/.exec(s);
    if (!m || (m[1] == null && m[2] == null)) return NaN;
    return Math.round((m[1] ? +m[1] * 10000 : 0) + (m[2] ? +m[2] : 0));
  }
  var MAN_MAX = 1e7; // 1,000억원. 넘으면 단위를 잘못 넣은 것으로 본다
  /**
   * [data-man] 입력칸을 꾸민다: 천 단위 쉼표, 아래에 '3억 2,500만원' 읽기, 잘못된 값 안내.
   * 값은 manValue(el) 로 읽는다(만원). 잘못된 값이면 NaN.
   */
  function moneyFields(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-man]'), function (el) {
      if (el.dataset.manOn) return; el.dataset.manOn = '1';
      var out = document.createElement('small'); out.className = 'man-read'; out.id = (el.id || el.name) + '-read-' + Math.random().toString(36).slice(2, 6);
      (el.closest('[data-unit]') || el).insertAdjacentElement('afterend', out);
      el.setAttribute('aria-describedby', out.id); el.setAttribute('inputmode', 'decimal'); el.setAttribute('autocomplete', 'off');
      el.addEventListener('input', function () { readMan(el); });
      el.addEventListener('blur', function () { var v = manValue(el); if (v != null && !isNaN(v)) el.value = v.toLocaleString('ko-KR'); });
      readMan(el);
    });
  }
  function manValue(el) { var v = parseMan(el.value); return v != null && v > MAN_MAX ? NaN : v; }
  function readMan(el) {
    var v = manValue(el), out = document.getElementById(el.getAttribute('aria-describedby')), over = parseMan(el.value) > MAN_MAX;
    // 숫자만 넣는 동안에는 쉼표를 바로 붙인다. 글자를 섞어 쓰면 칸을 떠날 때 정리한다.
    if (/^[\d,]+$/.test(el.value) && el.selectionStart === el.value.length) el.value = Number(el.value.replace(/,/g, '')).toLocaleString('ko-KR');
    var bad = v != null && isNaN(v);
    el.setAttribute('aria-invalid', String(bad));
    if (out) { out.textContent = bad ? (over ? '1,000억원 이하로 입력하세요' : '숫자로 입력하세요') : v ? man(v) + '원' : ''; out.className = 'man-read' + (bad ? ' bad' : ''); }
  }
  function setMan(el, wonValue) { el.value = wonValue > 0 ? Math.round(wonValue / 1e4).toLocaleString('ko-KR') : ''; if (el.dataset.manOn) readMan(el); }

  // ── 자금 조건 입력 묶음(단지 리포트·비교) ─────────────
  function fundField(name, label, won, hint) {
    return '<label class="f"><span class="f-k">' + label + '</span><span data-unit="만원"><input name="' + name + '" type="text" data-man value="' + (won > 0 ? Math.round(won / 1e4).toLocaleString('ko-KR') : '') + '" placeholder="' + hint + '"></span></label>';
  }
  /** 입력칸 HTML. 처음 온 사람에게는 빈칸과 예시만 보인다. 넣지 않은 값을 넣은 것처럼 보이지 않게 한다. */
  function fundFields(b) {
    return fundField('cash', '보유 현금', b.cash, '예: 30,000') + fundField('income', '연소득 (부부합산)', b.income, '예: 9,000')
      + '<label class="f"><span class="f-k">주택 보유 현황</span><select name="who">' + Object.keys(BUYERS).map(function (k) { return '<option value="' + k + '"' + (k === b.who ? ' selected' : '') + '>' + BUYERS[k].label + '</option>'; }).join('') + '</select></label>'
      + fundField('existing', '기존 대출 월 상환액', b.existingMonthly, '없으면 비움')
      + '<label class="f"><span class="f-k">대출 금리</span><span data-unit="%"><input name="rate" type="text" inputmode="decimal" autocomplete="off" value="' + b.rate + '"></span></label>'
      + '<label class="f"><span class="f-k">대출 기간</span><span data-unit="년"><input name="term" type="text" inputmode="numeric" autocomplete="off" value="' + b.term + '"></span></label>'
      + '<label class="calc-keep"><input type="checkbox" data-keep' + (keeping() ? ' checked' : '') + '>입력값을 이 기기에 저장</label>';
  }
  /** 화면의 조건을 읽어 저장하고 돌려준다. 잘못 넣은 칸은 없는 값으로 본다. */
  function readFund(form) {
    var won = function (n) { var v = manValue(form[n]); return v > 0 ? v * 1e4 : 0; };
    var pick = function (n, lo, hi, base) { var v = parseFloat(form[n].value), ok = v >= lo && v <= hi; form[n].setAttribute('aria-invalid', String(!ok)); return ok ? v : base; };
    saveBuyer({ who: form.who.value, cash: won('cash'), income: won('income'), existingMonthly: won('existing'), rate: pick('rate', 0, 20, 4), term: Math.round(pick('term', 1, 50, 30)) });
    return Object.assign(buyer(), { cash: won('cash') });
  }
  /** 보유 현금에서 필요 현금을 뺀 값. 현금을 넣지 않았으면 null. */
  function balance(b, need) { return b.cash > 0 ? b.cash - need : null; }

  /** 코드로 값을 바꾼 금액 칸의 쉼표와 한글 읽기를 다시 맞춘다 */
  function refreshMan(root) { Array.prototype.forEach.call(root.querySelectorAll('[data-man]'), function (el) { if (el === document.activeElement) return; var v = manValue(el); if (v != null && !isNaN(v)) el.value = v.toLocaleString('ko-KR'); if (el.dataset.manOn) readMan(el); }); }

  /** 계산기로 넘어갈 때 주소에 싣지 않는 값(소득·기존 대출)을 이 탭에만 남긴다. 받는 쪽은 app.js setup() */
  function handoff(url, values) {
    try { sessionStorage.setItem('topda:handoff', JSON.stringify({ url: url, values: values })); } catch (e) { /* 저장 불가 환경 */ }
  }

  // ── 차트(SVG) ─────────────────────────────────────────
  var INK = { line: '#2563eb', muted: '#6b7280', grid: '#e8e8ec', soft: '#c7d7fb' };
  function ticks(lo, hi, n) {
    var raw = (hi - lo) / n || 1, p = Math.pow(10, Math.floor(Math.log10(raw)));
    var step = [1, 2, 2.5, 5, 10].map(function (k) { return k * p; }).filter(function (s) { return s >= raw; })[0];
    var out = [], v = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
    for (; v <= end + step / 1e6; v += step) out.push(v);
    return out;
  }
  /** 작은 추이선. 달마다 거래가 있는 값만 잇는다. */
  function spark(points) {
    var p = points.map(function (m, i) { return [i, m.price]; }).filter(function (x) { return x[1] != null; });
    if (p.length < 3) return '<div class="cx-spark-none">추이를 그릴 거래가 부족합니다</div>';
    var W = 160, H = 36, ys = p.map(function (x) { return x[1]; }), lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), span = hi - lo || 1;
    var xy = p.map(function (x) { return [4 + x[0] / (points.length - 1) * (W - 8), H - 5 - (x[1] - lo) / span * (H - 10)]; });
    var e = xy[xy.length - 1];
    return '<svg class="cx-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true"><polyline points="'
      + xy.map(function (c) { return c[0].toFixed(1) + ',' + c[1].toFixed(1); }).join(' ')
      + '" fill="none" stroke="' + INK.line + '" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>'
      + '<path d="M' + e[0].toFixed(1) + ' ' + e[1].toFixed(1) + 'h0.01" stroke="' + INK.line + '" stroke-width="8" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
  }
  function tipFor(box) {
    var t = box.querySelector('.cx-tip');
    if (!t) { t = document.createElement('div'); t.className = 'cx-tip'; t.hidden = true; box.appendChild(t); }
    return t;
  }
  function showTip(box, x, y, strong, rest) {
    var t = tipFor(box);
    t.textContent = '';
    var b = document.createElement('strong'); b.textContent = strong; t.appendChild(b);
    rest.forEach(function (s) { var d = document.createElement('div'); d.textContent = s; t.appendChild(d); });
    t.hidden = false;
    var w = t.offsetWidth, W = box.clientWidth;
    t.style.left = Math.max(0, Math.min(W - w, x - w / 2)) + 'px';
    t.style.top = Math.max(0, y - t.offsetHeight - 12) + 'px';
  }
  /** 거래 점 + 월 중앙값 선. 가장 가까운 거래를 짚어 준다. */
  function trendChart(box, group, months) {
    var W = Math.max(280, box.clientWidth), H = W < 520 ? 220 : 280, L = 52, R = 12, T = 14, B = 28;
    var t0 = Date.parse(months[0] + '-01'), lastM = months[months.length - 1];
    var t1 = Date.UTC(+lastM.slice(0, 4), +lastM.slice(5, 7), 0);
    var prices = group.deals.map(function (d) { return d[2]; });
    var lo = Math.min.apply(null, prices), hi = Math.max.apply(null, prices);
    if (lo === hi) { lo *= 0.95; hi *= 1.05; }
    var ty = ticks(lo, hi, 4), y0 = ty[0], y1 = ty[ty.length - 1];
    var X = function (t) { return L + (t - t0) / (t1 - t0) * (W - L - R); };
    var Y = function (v) { return T + (y1 - v) / (y1 - y0) * (H - T - B); };
    var pts = group.deals.map(function (d) { return { x: X(dateOf(d[0])), y: Y(d[2]), d: d }; });
    var med = monthly(group.deals, months).map(function (m) { return m.price == null ? null : [X(Date.parse(m.month + '-15')), Y(m.price)]; }).filter(Boolean);
    var every = W < 520 ? 3 : 2;
    var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" tabindex="0" aria-label="' + esc(group.label) + ' 매매 거래 ' + group.n + '건과 월별 중앙값">'
      + ty.map(function (v) { return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + INK.grid + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + shortMan(v) + '</text>'; }).join('')
      + months.map(function (m, i) { return i % every ? '' : '<text x="' + X(Date.parse(m + '-15')) + '" y="' + (H - 8) + '" text-anchor="middle">' + (i === 0 || m.slice(5) === '01' ? m.slice(2, 4) + '년 ' : '') + +m.slice(5) + '월</text>'; }).join('')
      + pts.map(function (p) { return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4" fill="' + INK.line + '" fill-opacity="0.28"/>'; }).join('')
      + (med.length > 1 ? '<polyline points="' + med.map(function (c) { return c[0].toFixed(1) + ',' + c[1].toFixed(1); }).join(' ') + '" fill="none" stroke="' + INK.line + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' : '')
      + '<circle class="cx-focus" r="6" fill="' + INK.line + '" stroke="#fff" stroke-width="2" visibility="hidden"/></svg>';
    box.innerHTML = svg;
    var el = box.firstChild, focus = el.querySelector('.cx-focus'), cur = -1;
    var order = pts.slice().sort(function (a, b) { return a.x - b.x; });
    function hit(i) {
      cur = i; var p = order[i];
      focus.setAttribute('cx', p.x); focus.setAttribute('cy', p.y); focus.setAttribute('visibility', 'visible');
      showTip(box, p.x, p.y, man(p.d[2]) + '원', [ymd(p.d[0]) + (p.d[3] ? ' · ' + p.d[3] + '층' : ''), '전용 ' + p.d[1] + '㎡']);
    }
    function leave() { focus.setAttribute('visibility', 'hidden'); tipFor(box).hidden = true; }
    el.addEventListener('pointermove', function (e) {
      var r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = 0, bd = Infinity;
      order.forEach(function (p, i) { var d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y); if (d < bd) { bd = d; best = i; } });
      hit(best);
    });
    el.addEventListener('pointerleave', leave);
    el.addEventListener('blur', leave);
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      hit(Math.max(0, Math.min(order.length - 1, (cur < 0 ? order.length : cur) + (e.key === 'ArrowRight' ? 1 : -1))));
    });
  }
  /** 지역 단지들의 ㎡당 시세 분포. 이 단지가 든 칸만 진하게. */
  function distChart(box, units, unit) {
    var vals = units.map(function (u) { return u.unit; }), W = Math.max(280, box.clientWidth), H = 150, L = 8, R = 8, T = 34, B = 24;
    var sorted = vals.slice().sort(function (a, b) { return a - b; });
    // 위아래 1%는 끝 칸에 모은다. 초고가 한 채가 축을 늘여 나머지를 뭉개지 않게 한다.
    var lo = Math.min(sorted[Math.floor(sorted.length * 0.01)], unit), hi = Math.max(sorted[Math.ceil(sorted.length * 0.99) - 1], unit);
    var n = Math.min(20, Math.max(6, Math.round(Math.sqrt(vals.length) * 1.3))), step = (hi - lo) / n || 1;
    var bin = function (v) { return Math.max(0, Math.min(n - 1, Math.floor((v - lo) / step))); };
    var c = new Array(n).fill(0); vals.forEach(function (v) { c[bin(v)] += 1; });
    var max = Math.max.apply(null, c), bw = (W - L - R) / n, me = bin(unit), base = H - B;
    var mx = L + (me + 0.5) * bw, anchor = mx < 70 ? 'start' : mx > W - 70 ? 'end' : 'middle';
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="㎡당 시세 분포">'
      + c.map(function (k, i) {
        var h = k ? Math.max(3, k / max * (base - T)) : 0, w = Math.min(24, bw - 2), x = L + i * bw + (bw - w) / 2, r = Math.min(4, h, w / 2);
        return h ? '<path d="M' + x + ' ' + base + 'V' + (base - h + r) + 'q0 ' + -r + ' ' + r + ' ' + -r + 'h' + (w - 2 * r) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + base + 'z" fill="' + (i === me ? INK.line : INK.soft) + '"/>' : '';
      }).join('')
      + c.map(function (k, i) { return '<rect data-b="' + i + '" x="' + (L + i * bw) + '" y="0" width="' + bw + '" height="' + base + '" fill="transparent"/>'; }).join('')
      + '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + base + '" y2="' + base + '" stroke="' + INK.grid + '"/>'
      + '<text class="cx-strong" x="' + (anchor === 'start' ? L : anchor === 'end' ? W - R : mx) + '" y="16" text-anchor="' + anchor + '">이 단지 ' + Math.round(unit).toLocaleString() + '만원</text>'
      + '<text x="' + L + '" y="' + (H - 6) + '">' + Math.round(lo).toLocaleString() + '만원/㎡</text><text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">' + Math.round(hi).toLocaleString() + '만원/㎡</text></svg>';
    box.querySelectorAll('[data-b]').forEach(function (r) {
      r.addEventListener('pointerenter', function () {
        var i = +r.dataset.b;
        showTip(box, L + (i + 0.5) * bw, T + 10, c[i] + '개 단지', ['㎡당 ' + Math.round(lo + i * step).toLocaleString() + '~' + Math.round(lo + (i + 1) * step).toLocaleString() + '만원']);
      });
      r.addEventListener('pointerleave', function () { tipFor(box).hidden = true; });
    });
  }
  /** 여러 줄 추이(지수). series: [{name, color, values}] — 끝에 이름과 값을 적는다. */
  function lineChart(box, labels, series, fmt) {
    var W = Math.max(280, box.clientWidth), H = 230, L = 46, R = 78, T = 14, B = 28, n = labels.length;
    var all = []; series.forEach(function (s) { s.values.forEach(function (v) { if (v != null) all.push(v); }); });
    if (!all.length) { box.innerHTML = '<div class="cx-empty">자료가 없습니다.</div>'; return; }
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), ty = ticks(lo, hi === lo ? lo + 1 : hi, 4), y0 = ty[0], y1 = ty[ty.length - 1];
    var X = function (i) { return L + (n > 1 ? i / (n - 1) : 0) * (W - L - R); }, Y = function (v) { return T + (y1 - v) / (y1 - y0) * (H - T - B); };
    var every = W < 520 ? 4 : 2, years = n > 36 ? Math.ceil(n / 12 / (W < 520 ? 5 : 9)) : 0, ends = series.map(function (s) { return { s: s, v: s.values[n - 1], y: Y(s.values[n - 1]) }; }).filter(function (e) { return e.v != null; }).sort(function (a, b) { return a.y - b.y; });
    for (var i = 1; i < ends.length; i += 1) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" tabindex="0" aria-label="' + esc(series.map(function (s) { return s.name; }).join(', ')) + ' 추이">'
      + ty.map(function (v) { return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + INK.grid + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + Number(v.toFixed(1)) + '</text>'; }).join('')
      + labels.map(function (m, j) { if (years ? m.slice(5) !== '01' || +m.slice(0, 4) % years : j % every) return ''; return '<text x="' + X(j) + '" y="' + (H - 8) + '" text-anchor="' + (j ? 'middle' : 'start') + '">' + (years ? m.slice(0, 4) : m.slice(2).replace('-', '.')) + '</text>'; }).join('')
      + series.map(function (s) {
        var p = s.values.map(function (v, j) { return v == null ? null : X(j).toFixed(1) + ',' + Y(v).toFixed(1); }).filter(Boolean);
        return '<polyline points="' + p.join(' ') + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      }).join('')
      + ends.map(function (e) { return '<circle cx="' + X(n - 1) + '" cy="' + Y(e.v) + '" r="4" fill="' + e.s.color + '"/><text class="cx-strong" x="' + (X(n - 1) + 9) + '" y="' + (e.y + 4) + '">' + esc(e.s.name) + ' ' + fmt(e.v) + '</text>'; }).join('')
      + '<line class="cx-cross" y1="' + T + '" y2="' + (H - B) + '" stroke="' + INK.muted + '" visibility="hidden"/></svg>';
    var el = box.firstChild, cross = el.querySelector('.cx-cross'), cur = n - 1;
    function at(j) {
      cur = Math.max(0, Math.min(n - 1, j)); cross.setAttribute('x1', X(cur)); cross.setAttribute('x2', X(cur)); cross.setAttribute('visibility', 'visible');
      showTip(box, X(cur), 60, labels[cur].replace('-', '.'), series.map(function (s) { return s.name + ' ' + (s.values[cur] == null ? '자료 없음' : fmt(s.values[cur])); }));
    }
    function leave() { cross.setAttribute('visibility', 'hidden'); tipFor(box).hidden = true; }
    el.addEventListener('pointermove', function (e) { at(Math.round((e.clientX - el.getBoundingClientRect().left - L) / (W - L - R) * (n - 1))); });
    el.addEventListener('pointerleave', leave); el.addEventListener('blur', leave);
    el.addEventListener('keydown', function (e) { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); at(cur + (e.key === 'ArrowRight' ? 1 : -1)); } });
  }
  /** 월별 거래량. settled 뒤의 달은 신고가 덜 끝난 달이라 연하게 그린다. */
  function barChart(box, labels, values, settled) {
    var W = Math.max(280, box.clientWidth), H = 230, L = 46, R = 8, T = 14, B = 28, n = values.length;
    var ty = ticks(0, Math.max.apply(null, values.concat([1])), 4), y1 = ty[ty.length - 1], base = H - B, bw = (W - L - R) / n;
    var Y = function (v) { return T + (y1 - v) / y1 * (base - T); }, every = W < 520 ? 3 : 2;
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="월별 거래량">'
      + ty.map(function (v) { return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + INK.grid + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v.toLocaleString() + '</text>'; }).join('')
      + values.map(function (v, i) {
        var h = base - Y(v), w = Math.min(24, bw - 2), x = L + i * bw + (bw - w) / 2, r = Math.min(4, h, w / 2);
        return h < 0.5 ? '' : '<path d="M' + x + ' ' + base + 'V' + (base - h + r) + 'q0 ' + -r + ' ' + r + ' ' + -r + 'h' + (w - 2 * r) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + base + 'z" fill="' + (i < settled ? INK.line : INK.soft) + '"/>';
      }).join('')
      + labels.map(function (m, i) { return i % every ? '' : '<text x="' + (L + (i + 0.5) * bw) + '" y="' + (H - 8) + '" text-anchor="middle">' + m.slice(2).replace('-', '.') + '</text>'; }).join('')
      + values.map(function (v, i) { return '<rect data-i="' + i + '" x="' + (L + i * bw) + '" y="0" width="' + bw + '" height="' + base + '" fill="transparent"/>'; }).join('') + '</svg>';
    box.querySelectorAll('[data-i]').forEach(function (r) {
      r.addEventListener('pointerenter', function () { var i = +r.dataset.i; showTip(box, L + (i + 0.5) * bw, Y(values[i]) + 4, values[i].toLocaleString() + '건', [labels[i].replace('-', '.') + (i < settled ? '' : ' · 신고 진행 중')]); });
      r.addEventListener('pointerleave', function () { tipFor(box).hidden = true; });
    });
  }
  /** 1년 변화(가로)와 최근 3개월 변화(세로). 점선보다 위면 1년 평균보다 최근이 빠르다. */
  function paceChart(box, rows, picked, onPick) {
    var P = rows.filter(function (r) { return r.y != null && r.q != null; });
    var W = Math.max(280, box.clientWidth), H = W < 520 ? 320 : 420, L = 46, R = 22, T = 26, B = 40;
    if (!P.length) { box.innerHTML = '<div class="cx-empty">지수가 있는 지역이 없습니다.</div>'; return; }
    var xs = P.map(function (r) { return r.y; }).concat([0]), ys = P.map(function (r) { return r.q; }).concat([0]);
    var tx = ticks(Math.min.apply(null, xs), Math.max.apply(null, xs), W < 520 ? 4 : 6), ty = ticks(Math.min.apply(null, ys), Math.max.apply(null, ys), 5);
    var x0 = tx[0], x1 = tx[tx.length - 1], y0 = ty[0], y1 = ty[ty.length - 1];
    var X = function (v) { return L + (v - x0) / (x1 - x0) * (W - L - R); }, Y = function (v) { return T + (y1 - v) / (y1 - y0) * (H - T - B); };
    var pts = P.map(function (r) { return { x: X(r.y), y: Y(r.q), r: r }; });
    // 이름표: 양 끝과 고른 지역만, 서로 겹치면 뺀다.
    var want = {}; [['y', 1], ['y', -1], ['q', 1], ['q', -1]].forEach(function (o) { P.slice().sort(function (a, b) { return (b[o[0]] - a[o[0]]) * o[1]; }).slice(0, W < 520 ? 2 : 4).forEach(function (r) { want[r.key] = 1; }); });
    if (picked) want[picked] = 2;
    var used = [], labels = pts.filter(function (p) { return want[p.r.key]; }).sort(function (a, b) { return want[b.r.key] - want[a.r.key]; }).map(function (p) {
      var name = p.r.key.split(' ').slice(-1)[0], w = name.length * 12 + 4, left = p.x + 9 + w > W - R, b = [left ? p.x - 9 - w : p.x + 9, p.y - 8, w, 16];
      if (used.some(function (u) { return b[0] < u[0] + u[2] && u[0] < b[0] + b[2] && b[1] < u[1] + u[3] && u[1] < b[1] + b[3]; })) return '';
      used.push(b);
      return '<text class="cx-strong" x="' + (left ? p.x - 9 : p.x + 9) + '" y="' + (p.y + 4) + '" text-anchor="' + (left ? 'end' : 'start') + '">' + esc(name) + '</text>';
    }).join('');
    var dl = Math.max(x0, y0 * 4), dr = Math.min(x1, y1 * 4), f = function (v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Number(v.toFixed(1))) + '%'; };
    box.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="지역별 1년 변화와 최근 3개월 변화">'
      + ty.map(function (v) { return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + (Math.abs(v) < 1e-9 ? '#9ca3af' : INK.grid) + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + f(v) + '</text>'; }).join('')
      + tx.map(function (v) { return (Math.abs(v) < 1e-9 ? '<line x1="' + X(v) + '" x2="' + X(v) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="#9ca3af"/>' : '') + '<text x="' + X(v) + '" y="' + (H - B + 17) + '" text-anchor="middle">' + f(v) + '</text>'; }).join('')
      + '<text x="' + (W - R) + '" y="' + (H - 4) + '" text-anchor="end">1년 변화 →</text><text x="' + (L + 6) + '" y="12">↑ 최근 3개월</text>'
      + '<line x1="' + X(dl) + '" y1="' + Y(dl / 4) + '" x2="' + X(dr) + '" y2="' + Y(dr / 4) + '" stroke="' + INK.muted + '" stroke-width="1.5" stroke-dasharray="6 4"/>'
      + pts.map(function (p) { var on = p.r.key === picked; return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (on ? 7 : 5) + '" fill="' + INK.line + '" fill-opacity="' + (on ? 1 : 0.55) + '" stroke="#fff" stroke-width="' + (on ? 2 : 1) + '"/>'; }).join('')
      + labels + '</svg>';
    var el = box.firstChild, near = null;
    el.style.cursor = 'pointer';
    el.addEventListener('pointermove', function (e) {
      var b = el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, bd = Infinity;
      pts.forEach(function (p) { var d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y); if (d < bd) { bd = d; near = p; } });
      showTip(box, near.x, near.y, near.r.key, ['1년 ' + pct(near.r.y), '최근 3개월 ' + pct(near.r.q)]);
    });
    el.addEventListener('pointerleave', function () { tipFor(box).hidden = true; });
    el.addEventListener('click', function () { if (near) onPick(near.r.key); });
  }
  /** 전국·수도권·서울·경기 지수 변동 표. 홈과 시세 화면이 같이 쓴다. */
  function wideTable(d) {
    var p1 = function (v) { return v == null ? '—' : '<span class="' + (v > 0.05 ? 'up' : v < -0.05 ? 'down' : '') + '">' + pct(v, 1) + '</span>'; };
    return '<table class="sheet"><thead><tr><th scope="col">지역</th><th scope="col" class="num">매매 3개월</th><th scope="col" class="num">매매 1년</th><th scope="col" class="num">전세 1년</th></tr></thead><tbody>'
      + ['전국', '수도권', '서울', '경기', '인천', '부산'].filter(function (k) { return d.wide[k]; }).slice(0, 5).map(function (k) {
        var x = d.wide[k];
        return '<tr><th scope="row">' + k + '</th><td class="num">' + p1(indexChange(x.si, 3)) + '</td><td class="num"><b>' + p1(indexChange(x.si, 12)) + '</b></td><td class="num">' + p1(indexChange(x.ji, 12)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  /** 폭이 바뀔 때만 다시 그린다 */
  function onResize(fn) {
    var w = window.innerWidth, t;
    window.addEventListener('resize', function () {
      if (window.innerWidth === w) return;
      w = window.innerWidth; clearTimeout(t); t = setTimeout(fn, 120);
    });
  }

  return {
    BUYERS: BUYERS, MAX_COMPARE: MAX_COMPARE, INK: INK,
    esc: esc, man: man, won: won, shortMan: shortMan, pct: pct, ymd: ymd, dateOf: dateOf, monthOf: monthOf, median: median,
    areaKey: areaKey, repPrice: repPrice, nominal: nominal, groupByArea: groupByArea, mainGroup: mainGroup,
    monthly: monthly, monthList: monthList, momentum: momentum,
    sizeText: sizeText, idOf: idOf, parseId: parseId, find: find, nameOf: nameOf, reportUrl: reportUrl,
    regulation: regulation, officialFor: officialFor, jeonseFor: jeonseFor, regionUnits: regionUnits, position: position, similar: similar,
    indexChange: indexChange, cycle: cycle, settledMonths: settledMonths, flowRow: flowRow,
    lineChart: lineChart, barChart: barChart, paceChart: paceChart,
    costs: costs, rentGap: rentGap, breakEven: breakEven, affordable: affordable, maxPrice: maxPrice, withinBudget: withinBudget, loadBudget: loadBudget, loadBusy: loadBusy,
    RENTERS: RENTERS, loadLease: loadLease, leaseApts: leaseApts, leaseCosts: leaseCosts, leaseable: leaseable, maxDeposit: maxDeposit, facts: facts, searchIndex: searchIndex, attachSearch: attachSearch,
    manifest: manifest, loadRegion: loadRegion, loadIndex: loadIndex, loadFlow: loadFlow, loadHistory: loadHistory, loadFinder: loadFinder, unpackFinder: unpackFinder, recZone: recZone, zoneNote: zoneNote, memberLimit: memberLimit, toApt: toApt, scoreRows: scoreRows, unpackDeals: unpackDeals, loadBond: loadBond,
    wideTable: wideTable, handoff: handoff, basket: basket, toggleBasket: toggleBasket, setBasket: function (b) { writeStore(BASKET, b); },
    buyer: buyer, saveBuyer: saveBuyer, fundFields: fundFields, readFund: readFund, balance: balance, clearBuyer: clearBuyer, recent: recent, addRecent: addRecent, saved: saved, savedOf: savedOf, toggleSaved: toggleSaved, savedRows: savedRows, savedTable: savedTable,
    parseMan: parseMan, moneyFields: moneyFields, refreshMan: refreshMan, manValue: manValue, setMan: setMan,
    spark: spark, trendChart: trendChart, distChart: distChart, showTip: showTip, tipFor: tipFor, ticks: ticks, onResize: onResize,
  };
});
