#!/usr/bin/env node
/**
 * 단지 리포트·비교·지역 흐름·맞춤 찾기가 같은 규칙을 쓰는지 확인한다.
 *   python3 _meta/build_complex_shards.py && node scripts/check_complex_report.mjs
 * 데이터 조각은 커밋하지 않으므로 먼저 만들어야 한다.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import './check_closing.mjs';

const A = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'assets');
const require = createRequire(import.meta.url);
const C = require(join(A, 'complex.js'));
const S = require(join(A, 'score.js'));
const json = (f) => JSON.parse(readFileSync(join(A, f), 'utf8'));
let bad = 0, n = 0;
const ok = (cond, msg) => { n += 1; if (!cond) { bad += 1; if (bad <= 25) console.error('✗ ' + msg); } };

// 계산 엔진: app.js 최상위 함수만 떼어 실행한다.
const app = readFileSync(join(A, 'app.js'), 'utf8');
const ctx = { console, window: {}, Math, Number, Object, Array, String, isFinite, parseFloat, parseInt };
vm.createContext(ctx);
vm.runInContext(readFileSync(join(A, 'rates.js'), 'utf8'), ctx);
const RATES = ctx.window.TOPDA_RATES;
ctx.TOPDA_RATES = RATES;
const consts = [...app.matchAll(/^(?:const|let|var) [A-Za-z_$][\w$]* = [^\n]*;$/gm)].map((m) => m[0]).filter((l) => !/document|window\.(?!TOPDA)|location|localStorage/.test(l));
const fns = [...app.matchAll(/^function [\s\S]*?^}/gm)].map((m) => m[0]);
vm.runInContext(consts.join('\n').replace(/^(const|let) /gm, 'var ') + '\n' + fns.join('\n'), ctx);
const E = ctx;

// 1) 조각과 색인
const man = json('cx/manifest.json'), index = json('cx/' + man.index), flow = json('cx/' + man.flow);
ok(Object.keys(man.files).length >= 70, '지역이 너무 적다');
ok(readdirSync(join(A, 'cx')).length === Object.keys(man.files).length + 5 + (man.history ? 1 : 0) + (man.lease ? 1 : 0), 'cx/ 에 남은 파일이 있다');
const REG = {}; for (const [rk, f] of Object.entries(man.files)) REG[rk] = json('cx/' + f);
let samePrice = 0, resolved = 0;
for (const row of index.rows) {
  const rk = index.regions[row[0]], id = rk + '|' + row[1] + (row[9] ? '|' + row[3] : '');
  const rec = C.find(REG[rk].complexes, C.parseId(id));
  if (!rec || rec.d !== row[3]) { ok(false, '색인으로 단지를 못 찾음 ' + id); continue; }
  resolved += 1;
  const g = C.mainGroup(C.groupByArea(rec.t));
  if (g && g.key === row[6] && g.price === row[7]) samePrice += 1; else ok(false, `대표 시세 불일치 ${id}: 색인 ${row[6]}㎡ ${row[7]} / 화면 ${g && g.key}㎡ ${g && g.price}`);
}
ok(resolved === index.rows.length && samePrice === resolved, '색인 전체 일치');

// 1-1) 맞춤 찾기 목록: 리포트와 가격이 같고, 점수에 쓰는 흐름이 원 거래와 같아야 한다.
const finder = C.unpackFinder(json('cx/' + man.finder));
ok(finder.length === index.rows.length && new Set(finder.map((a) => a.id)).size === finder.length, '찾기 목록의 단지 수와 식별자');
ok(S.bandOf(84.9) === 'medium-small' && S.bandOf(85) === 'medium-small' && S.bandOf(60) === 'small' && S.bandOf(85.1) === 'medium' && S.bandOf(134) === 'large', '평형 경계는 이하');
ok(!finder.find((a) => a.id === '부산 해운대구|대우').lat && finder.find((a) => a.id === '서울 송파구|헬리오시티').lat, '다른 도시로 잡힌 좌표 제외');
{
  // 맞춤 찾기 목록과 단지 리포트는 다른 자료(목록 요약 / 지역 거래 내역)로 같은 점수를 내야 한다.
  finder.forEach((a) => { if (!a.commute && a.lat != null) a.commute = S.estimateCommute(a.lng, a.lat); });
  S.calibrate(finder, 2026);
  const REPORT = {};
  for (const rk of Object.keys(REG)) {
    const list = REG[rk].complexes.filter((c) => c.t.length).map((c) => C.toApt(rk, c, man.latest_date));
    list.forEach((a) => { if (!a.commute && a.lat != null) a.commute = S.estimateCommute(a.lng, a.lat); });
    S.calibrate(list, 2026).forEach((a) => { REPORT[a.id] = a; });
  }
  let wide = 0, ms = 0;
  for (const a of finder) {
    const key = C.parseId(a.id), rec = C.find(REG[key.rk].complexes, key), gs = C.groupByArea(rec.t);
    ok(gs.length === a.units.length && gs.every((g, i) => g.price === a.units[i].recent_price && g.last === a.units[i].last && C.areaKey(a.units[i].area_m2) === g.key), '찾기 가격 불일치 ' + a.id);
    if (rec.t.length) {
      const p = S.evaluate(a, {}, 2026), q = REPORT[a.id] && S.evaluate(REPORT[a.id], {}, 2026);
      ok(q && Math.abs(p.total - q.total) <= 0.5, `찾기와 리포트의 점수가 다르다 ${a.id} ${p.total} / ${q && q.total}`);
      ok(q && S.valueBand(a.value) === S.valueBand(REPORT[a.id].value), '찾기와 리포트의 조건 대비 가격이 다르다 ' + a.id);
    }
    if (rec.t.some((d) => d[1] > 60 && d[1] <= 85)) { ms += 1; if (!S.failedFilters(a, { area_type: 'medium-small' }, 2026).length) wide += 1; }
  }
  ok(ms - wide <= ms * 0.002, `60~85㎡ 거래가 있는 ${ms}곳 중 ${ms - wide}곳이 평형 조건에서 빠진다`);
}

// 1-2) 장기 지수 요약
{
  const c = C.cycle([null, 80, 100, 90, 70, 84, 95]);
  ok(c.high === 2 && c.last === 6 && Math.abs(c.fromHigh + 5) < 1e-9 && c.drop.from === 2 && c.drop.to === 4 && Math.abs(c.drop.pct + 30) < 1e-9 && Math.abs(c.since - (95 / 70 - 1) * 100) < 1e-9, '최고점·하락 폭');
  const up = C.cycle([80, 90, 100]);
  ok(up.high === up.last && up.fromHigh === 0 && up.drop === null, '계속 오른 지역');
  ok(C.cycle([null, null]) === null, '빈 이력');
  if (man.history) {
    const h = json('cx/' + man.history);
    for (const f of flow.regions) if (f.hi) { const x = C.cycle(h.regions[f.k].s); ok(Math.abs(x.fromHigh - (f.hi[2] / f.hi[1] - 1) * 100) < 1e-9, '최고점 대비 불일치 ' + f.k); }
  }
}

// 2) 규제지역
const reg = (rk, d) => C.regulation(rk, d, RATES);
ok(reg('서울 노원구', '상계동').regulated, '서울은 전역 규제지역');
ok(reg('경기 성남시 분당구', '정자동').regulated, '분당구');
ok(reg('경기 화성시', '오산동').regulated && !reg('경기 화성시', '병점동').regulated, '화성은 동탄구만');
ok(!reg('경기 용인시 처인구', '역북동').regulated && !reg('부산 해운대구', '우동').regulated && !reg('인천 연수구', '송도동').regulated, '비규제');
for (const rk of RATES.regulatedAreas.regions) ok(man.files[rk], '규제지역 이름이 자료에 없음 ' + rk);

// 2-1) 정비사업 조합원 지위 양도 제한(도시정비법 제39조): 재건축은 조합설립인가, 재개발은 관리처분인가부터
{
  const rule = RATES.redevMembership, z = (type, stage) => ({ type, stage });
  const now = (type, stage) => C.memberLimit(z(type, stage), true, rule).now;
  ok(!now('재건축', '구역지정') && !now('재건축', '추진위') && ['조합설립', '시행자지정', '건축심의', '사업시행', '관리처분', '착공'].every((s) => now('재건축', s)), '재건축 제한 시점');
  ok(['구역지정', '추진위', '조합설립', '시행자지정', '건축심의', '사업시행'].every((s) => !now('재개발', s)) && now('재개발', '관리처분') && now('재개발', '착공'), '재개발 제한 시점');
  ok(C.memberLimit(z('재건축', '조합설립'), false, rule) === null && C.memberLimit(null, true, rule) === null, '비규제지역이나 정비사업이 아니면 안내하지 않는다');
  const text = JSON.stringify(C.memberLimit(z('재건축', '조합설립'), true, rule));
  ok(text.includes('10년 이상 소유, 5년 이상 거주') && !/undefined|NaN/.test(text), '예외 문구');
  const zoned = finder.filter((a) => a.zone && a.value);
  ok(zoned.length > 80 && zoned.every((a) => S.valueWord(a.value, a.zone) === '비교 어려움' && /비교하기 어려움/.test(S.valueText(a.value, a.zone))), '정비사업 단지를 일반 단지처럼 판정함');
  ok(finder.filter((a) => !a.zone && a.value).every((a) => S.valueWord(a.value) !== '비교 어려움'), '일반 단지 판정');
}

// 3) 비용은 계산기와 같은 함수에서 나온다
for (const price of [1e8, 3.99e8, 6e8, 9e8, 15e8, 15.01e8, 25e8, 28.7e8, 60e8]) for (const area of [59, 84.9, 85.1]) for (const who of Object.keys(C.BUYERS)) for (const rk of ['서울 송파구', '부산 해운대구']) {
  const c = C.costs({ price, area, official: price * 0.69, regulation: reg(rk, '가락동'), who, income: 1.2e8, existingMonthly: 0, rate: 4, term: 30, bondDiscountPct: 10 }, E);
  const t = `${rk} ${price / 1e8}억 ${area} ${who}`;
  ok([c.acq.total, c.broker.total, c.regi.totalMin, c.cash, c.monthly, c.holding].every((v) => Number.isFinite(v) && v >= 0), '값 이상 ' + t);
  ok(Math.abs(c.cash - (price - c.limit + c.extra)) < 1, '현금 = 가격 − 대출 + 부대비용 ' + t);
  ok(c.limit <= price * 0.8 + 1, '대출이 80%를 넘음 ' + t);
}
const base = { price: 10e8, area: 84.9, official: 7e8, regulation: reg('부산 해운대구', '우동'), who: 'none', income: 0, existingMonthly: 0, rate: 4, term: 30, bondDiscountPct: 10 };
ok(C.costs({ ...base, official: null }, E).holding == null, '공시가격이 없으면 보유세를 만들지 않는다');
ok(C.costs({ ...base, income: 5e7 }, E).limit < C.costs(base, E).limit, '소득을 넣으면 DSR 한도가 걸린다');

// 3-1) 가진 현금으로 찾기: 남긴 평형과 뺀 평형 모두 비용 계산과 맞아야 한다
for (const buy of [{ cash: 3e8, who: 'none', income: 9e7 }, { cash: 1e8, who: 'first', income: 0 }, { cash: 12e8, who: 'keep1', income: 2e8 }]) {
  Object.assign(buy, { existingMonthly: 0, rate: 4, term: 30, bondDiscountPct: 10 });
  const kept = new Map(C.affordable(finder, buy, E, RATES).map((a) => [a.id, a]));
  // 홈의 '예산 안 단지' 수는 맞춤 찾기가 전용 85㎡ 이하에서 고르는 단지 수와 같아야 한다(매수 가능 금액을 500만원 단위로 내린 만큼만 적을 수 있다).
  const small = [...kept.values()].filter((a) => a.units.some((u) => u.area_m2 <= 85)).length, homeN = C.withinBudget(json('cx/' + man.budget).rows, buy, E, RATES).total;
  ok(homeN <= small && homeN >= small * 0.97, `예산 안 단지 수: 홈 ${homeN} / 맞춤 찾기 ${small}`);
  ok(kept.size > 0 && kept.size < finder.length, '현금 조건 결과 수 ' + kept.size);
  for (const a of finder) for (const u of a.units) {
    const c = C.costs({ ...buy, price: u.recent_price * 1e4, area: u.area_m2, regulation: reg(a.region_key, a.region.slice(a.region_key.length).trim()) }, E);
    const k = (kept.get(a.id)?.units || []).find((x) => x.area_m2 === u.area_m2);
    ok(!!k === (c.cash <= buy.cash) && (!k || (k.buy.cash === c.cash && k.buy.limit === c.limit)), '현금 조건 불일치 ' + a.id + ' ' + u.label);
  }
  for (const rk of ['서울 송파구', '경기 파주시', '부산 해운대구']) {
    const top = C.maxPrice(buy, reg(rk, ''), E), at = (p) => C.costs({ ...buy, price: p, area: 84, regulation: reg(rk, '') }, E).cash;
    ok(top > 0 && at(top) <= buy.cash && at(top + 5e6) > buy.cash && at(top + 5e7) > buy.cash, '살 수 있는 최고가 ' + rk + ' ' + top);
  }
}
ok(finder.every((a) => a.units.every((u) => !u.buy)), '원래 목록을 바꾸지 않는다');

// 3-2) 전세와 비교
{
  const sellDate = (y) => `${2027 + y}-01-15`;
  for (const [rk, price, dep] of [['서울 송파구', 28.7e8, 13e8], ['경기 파주시', 5e8, 3.9e8], ['부산 해운대구', 9e8, 5e8]]) for (const who of ['none', 'first', 'replace']) {
    const R = reg(rk, ''), buy = C.costs({ price, area: 84.9, official: price * 0.69, regulation: R, who, income: 1e8, existingMonthly: 0, rate: 4, term: 30, bondDiscountPct: 10 }, E);
    const o = { buy, deposit: dep, leaseFee: E.calcBrokerageFee({ price: dep, type: 'jeonse' }).total, save: 2.5, rate: 4, holding: buy.holding, regulated: R.regulated, sellDate };
    const t = `${rk} ${who}`;
    for (const y of [2, 4, 6, 10, 15, 20]) {
      const be = C.breakEven(o, y, E);
      ok(be != null && C.rentGap(o, be - 0.1, y, E).gap < 0 && C.rentGap(o, be + 0.1, y, E).gap > 0, `손익분기 ${t} ${y}년 ${be}`);
      let last = -Infinity;
      for (let g = -10; g <= 15; g += 0.5) { const v = C.rentGap(o, g, y, E).gap; ok(v > last, `상승률이 높을수록 사는 쪽이 유리 ${t} ${y}년 ${g}%`); last = v; }
      if (y === 2) ok(be > C.breakEven(o, 10, E), '짧게 살수록 손익분기가 높다 ' + t);
    }
    // 금리를 모두 0으로 두면 차이는 한 번씩 드는 비용뿐이라 손으로 풀 수 있다
    const free = C.costs({ price, area: 84.9, official: price * 0.69, regulation: R, who, income: 1e8, existingMonthly: 0, rate: 0, term: 30, bondDiscountPct: 10 }, E);
    for (const y of [2, 10, 20]) {
      const r = C.rentGap({ ...o, buy: free, rate: 0, save: 0, holding: 3e6 }, 0, y, E);
      ok(Math.abs(r.gap + (free.extra + r.fee + 3e6 * y - o.leaseFee)) < 10 && r.tax === 0, `이자 없는 경우 ${t} ${y}년 ${r.gap}`);
    }
    // 대출이 남은 원금은 원리금균등 공식과 같아야 한다
    const i = 4 / 1200, n = 120, left = buy.limit * (1 + i) ** n - buy.monthly * ((1 + i) ** n - 1) / i;
    ok(Math.abs(C.rentGap(o, 0, 10, E).debt - left) < 100, `10년 뒤 남은 대출 ${t}`);
  }
}

// 4) 경계: 거래 0·1건, 이스케이프
ok(C.groupByArea([]).length === 0 && !C.mainGroup([]), '거래 0건');
const one = C.mainGroup(C.groupByArea([[261201, 84.9, 50000, 3]]));
ok(one.price === 50000 && one.used === 1, '거래 1건');
ok(C.esc('<img src=x onerror="a">\'').search(/[<>"']/) < 0, 'HTML 이스케이프');
ok(C.parseId('abc') === null && C.parseId('') === null && C.parseId(null) === null, '잘못된 식별자');

// 5) 지역 흐름
// 수집 창은 이번 달을 포함한 12개월이다. 달이 막 바뀌어 이번 달 신고가 아직 없으면 11개월이 된다.
const turned = man.latest_date.slice(0, 7) < man.updated.slice(0, 7);
ok((flow.months.length === 12 || (turned && flow.months.length === 11)) && flow.months.at(-1) === man.latest_date.slice(0, 7)
  && flow.regions.length === Object.keys(man.files).length, '흐름 지역 수');
ok(C.settledMonths(['2026-10', '2026-11', '2026-12'], '2026-12-24') === 1, '신고 기한이 끝난 달만 센다');
ok(C.settledMonths(['2026-10', '2026-11'], '2026-12-30') === 2, '11월은 12월 30일에 끝난다');
ok(Math.abs(C.indexChange([100, 101, 102], 2) - 2) < 1e-9 && C.indexChange([100], 12) === null, '지수 변화');
for (const g of ['중구', '강서구', '남구', '서구', '동구', '북구']) ok(!flow.others[g] && !flow.regions.some((r) => r.k.endsWith(' ' + g) && r.si), '도시를 가릴 수 없는 지수를 붙였다 ' + g);
for (const r of flow.regions) { const f = C.flowRow(r, flow.months, man.latest_date); ok([f.y, f.q, f.jy].every((v) => v == null || Math.abs(v) < 60), '지수 변화가 비정상 ' + r.k); }

// 6) 맞춤 찾기: 자료가 없는 단지를 맞는 단지로 세지 않는다
const f = { subway_distance_max: 500, commute_hub: '강남', commute_max: 40, min_households: 500 };
ok(S.unverifiedFilters({}, f).length === 3, '자료 없음은 미확인');
ok(S.unverifiedFilters({ subway: { distance_m: 0 }, commute: { 강남: 0 }, households: 1 }, f).length === 0, '0은 자료 없음이 아니다');
ok(S.evaluate({ lat: 37, units: [] }, {}).sub.subway === 0 && S.evaluate({ units: [] }, {}).sub.subway === null, '반경 안에 역이 없으면 0점, 좌표가 없으면 제외');
let cm = 0, diff = 0;
for (const a of json('apartments.json').apartments) if (a.commute && !a.id && a.lat != null) { const e = S.estimateCommute(a.lng, a.lat); cm += 1; if (!e || Object.keys(e).some((k) => e[k] !== a.commute[k])) diff += 1; }
ok(cm > 500 && diff / cm < 0.02, `통근 추정식이 수집기와 다르다 (${diff}/${cm})`);

console.log(`${bad ? '실패' : '통과'}: ${n - bad}/${n} · 단지 ${index.rows.length.toLocaleString()}개 대표 시세 대조 · 통근 추정 ${cm - diff}/${cm} 일치`);
process.exit(bad ? 1 : 0);
