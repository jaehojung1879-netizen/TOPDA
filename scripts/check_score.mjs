/*
 * 맞춤 찾기 점수 엔진(score.js) 검사. 산식과 근거는 docs/finder-score-2026-12-27.md.
 * 실행: python3 _meta/build_complex_shards.py && node scripts/check_score.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const A = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'assets');
const require = createRequire(import.meta.url);
const C = require(join(A, 'complex.js')), S = require(join(A, 'score.js'));
const json = (f) => JSON.parse(readFileSync(join(A, f), 'utf8'));
const Y = 2026;
let n = 0; const check = (t, f) => { f(); n += 1; console.log('  ✓ ' + t); };
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

check('비중의 합은 어떤 우선순위에서도 100, 고른 영역은 45', () => {
  assert.equal(sum(S.WEIGHTS), 100);
  for (const k of Object.keys(S.WEIGHTS)) { const w = S.weightsFor(k); assert.ok(Math.abs(sum(w) - 100) < 1e-9); assert.equal(w[k], 45); }
  assert.deepEqual(S.weightsFor('없는값'), S.WEIGHTS);
  assert.equal(sum(S.LEASE_WEIGHTS), 100);
  for (const k of Object.keys(S.LEASE_WEIGHTS)) { const w = S.weightsFor(k, true); assert.ok(Math.abs(sum(w) - 100) < 1e-9); assert.equal(w[k], 45); }
  assert.deepEqual(S.weightsFor('deal', true), S.LEASE_WEIGHTS);
});
check('곡선은 0~100 안에서 한 방향으로만 움직인다', () => {
  const mono = (f, xs, dir) => { let last = null; for (const x of xs) { const v = f(x); assert.ok(v >= 0 && v <= 100, `${x} → ${v}`); if (last != null) assert.ok(dir * (v - last) >= -1e-9, `${x}`); last = v; } };
  const range = (a, b, s) => Array.from({ length: Math.floor((b - a) / s) + 1 }, (_, i) => a + i * s);
  mono(S.scoreSubway, range(0, 1500, 25), -1); mono(S.scoreSchool, range(0, 2000, 25), -1);
  mono(S.scoreScale, range(1, 12000, 50), 1); mono((a) => S.scoreAge(Y - a, Y), range(0, 60, 1), -1); mono(S.scoreDemand, range(1, 100, 1), 1);
  mono(S.scoreAcademy, range(0, 1200, 5), 1); mono(S.scoreCare, range(0, 300, 1), 1); mono(S.scorePark, range(0, 9999, 25), -1); mono(S.scoreNight, range(0, 100, 1), -1); mono(S.scoreSafety, range(0, 150, 1), -1);
});
check('초등학교 거리만으로는 학군 점수가 거의 움직이지 않는다', () => {
  const at = (index, m) => S.areas({ units: [], school: { index }, elementary: { name: '가', distance_m: m } }, {}, Y).score.school;
  assert.equal(at(50, 100), at(50, 350));
  assert.ok(at(95, 700) > at(50, 100), '멀어도 학군 수요가 높으면 앞선다');
});
check('세대수는 500까지 가파르고 1,500부터 완만하다', () => {
  const g = (a, b) => S.scoreScale(b) - S.scoreScale(a);
  assert.ok(g(100, 500) > 2 * g(500, 1000) && g(1500, 5000) < 12 && g(100, 500) > 40);
});
check('자료가 없는 단지는 유리해지지 않는다', () => {
  const full = { id: 'a', region_key: '서울 가구', lat: 37.5, lng: 127, units: [], subway: { station: '가', distance_m: 150 }, commute: { 강남: 15, 광화문: 15, 판교: 15, 여의도: 15 }, recent_tx_count: 20 };
  const more = Object.assign({}, full, { households: 3000, built_year: 2025, school: { index: 95 }, elementary: { name: '가', distance_m: 200 } });
  assert.ok(S.evaluate(more, {}, Y).total > S.evaluate(full, {}, Y).total + 15);
  assert.deepEqual(S.evaluate(full, {}, Y).missing.sort(), ['complex', 'living', 'school', 'trend']);
  const none = S.evaluate({ units: [] }, {}, Y); assert.ok(none.total > 0 && none.total <= S.UNKNOWN);
});
check('예산은 거르기만 하고 점수를 바꾸지 않는다', () => {
  const a = { region_key: '서울 가구', lat: 37.5, lng: 127, units: [{ area_m2: 84, recent_price: 50000 }] };
  assert.equal(S.evaluate(a, { budget_max: 200000 }, Y).total, S.evaluate(a, {}, Y).total);
});
check('흐름: 빈 달의 자리를 지키고 거래가 드물면 판단하지 않는다', () => {
  assert.equal(S.annualTrend([0, 0, 0, 0, 0, 0, 0, 0, 0, 1000, 1000, 1100]), null);
  assert.ok(Math.abs(S.annualTrend([1000, 0, 0, 0, 0, 0, 1050, 0, 0, 0, 0, 1100]) - 0.104) < 0.01);
  assert.equal(S.annualTrend([]), null); assert.equal(S.annualTrend(undefined), null);
  const up = Array.from({ length: 12 }, (_, i) => 1000 + i * 20);
  assert.equal(Math.round(S.scoreStability(up)), 100, '꾸준히 오른 것은 불안정이 아니다');
});
check('조건 대비 가격은 ±30%에서만 높다/낮다고 말한다', () => {
  assert.equal(S.valueBand({ gap: 0.29 }), 'mid'); assert.equal(S.valueBand({ gap: 0.3 }), 'high'); assert.equal(S.valueBand({ gap: -0.31 }), 'low'); assert.equal(S.valueBand(null), null);
});

const man = json('cx/manifest.json'), D = C.unpackFinder(json('cx/' + man.finder));
D.forEach((a) => { if (!a.commute && a.lat != null) a.commute = S.estimateCommute(a.lng, a.lat); });
S.calibrate(D, Y);
const R = S.search(D, {}), by = Object.fromEntries(R.map((r) => [r.apt.id, r]));
check('실제 단지: 점수는 0~100, 근거 문장에 빈 값이 없다', () => {
  assert.ok(R.length > 15000);
  for (const r of R) {
    assert.ok(r.total >= 0 && r.total <= 100, r.apt.id);
    for (const x of S.explain(r.apt, {}, Y)) assert.ok(x.lines.length && !/undefined|NaN|null|Infinity/.test(x.lines.join()), r.apt.id + x.lines.join());
  }
});
check('학군 수요: 널리 알려진 학군이 위에, 학교가 가깝기만 한 곳은 위에 오지 않는다', () => {
  const med = (gu, dong) => { const v = D.filter((a) => a.region_key === gu && a.school && a.region.endsWith(' ' + dong)).map((a) => a.school.index).sort((a, b) => a - b); return v[v.length >> 1]; };
  for (const [g, d] of [['서울 강남구', '대치동'], ['서울 양천구', '목동'], ['서울 노원구', '중계동'], ['대구 수성구', '범어동'], ['경기 성남시 분당구', '수내동']]) assert.ok(med(g, d) >= 85, `${d} ${med(g, d)}`);
  const near = D.filter((a) => a.school && a.elementary && a.elementary.distance_m <= 150).map((a) => a.school.index);
  assert.ok(Math.abs(near.reduce((x, y) => x + y, 0) / near.length - 50) < 8, '학교 옆 단지의 평균 지수는 전체 평균 근처');
  assert.ok(D.filter((a) => a.school).length > D.length * 0.95);
});
check('주변 자료: 이름난 학원가가 위에 있고, 값이 범위를 벗어나지 않는다', () => {
  const at = D.filter((a) => a.around); assert.ok(at.length > D.length * 0.95);
  for (const a of at) { const v = a.around; assert.ok(v.academy >= 0 && v.care >= 0 && v.night >= 0 && v.night <= 100 && (v.park_m === 9999 || (v.park_m >= 0 && v.park_m <= 3000)), a.id); }
  const all = at.map((a) => a.around.academy).sort((x, y) => x - y), top = all[Math.floor(all.length * 0.95)];
  const med = (gu, dong) => { const v = at.filter((a) => a.region_key === gu && a.region.endsWith(' ' + dong)).map((a) => a.around.academy).sort((x, y) => x - y); return v[v.length >> 1]; };
  for (const [g, d] of [['서울 강남구', '대치동'], ['대구 수성구', '범어동'], ['경기 성남시 분당구', '정자동']]) assert.ok(med(g, d) >= all[all.length >> 1] * 1.5, `${d} ${med(g, d)}`);
  assert.ok(med('서울 강남구', '대치동') >= top);
});
check('공원·학원 조건: 자료가 있으면 거르고 없으면 확인할 수 없다고 적는다', () => {
  const f = { park_distance_max: 500, academy_min: 100 }, ok = S.search(D, f).filter((r) => !S.unverifiedFilters(r.apt, f).length);
  assert.ok(ok.length > 500 && ok.every((r) => r.apt.around.park_m <= 500 && r.apt.around.academy >= 100));
  assert.deepEqual(S.unverifiedFilters({ units: [] }, f), ['academy_min', 'park_distance_max']);
});
check('조건 대비 가격: 지역마다 가운데가 0 근처', () => {
  const g = {}; D.forEach((a) => { if (a.value) (g[a.region_key] = g[a.region_key] || []).push(a.value.gap); });
  assert.ok(Object.keys(g).length >= 75);
  assert.ok(D.every((a) => !a.value || (a.price_history.filter((v) => v).length >= 3 && a.value.gap >= -0.5)), '거래가 적거나 반값 아래면 말하지 않는다');
  for (const [k, v] of Object.entries(g)) { v.sort((a, b) => a - b); assert.ok(Math.abs(v[v.length >> 1]) < 0.03, k + v[v.length >> 1]); }
});
check('우선순위를 고르면 그 영역 평균이 오른다', () => {
  for (const k of Object.keys(S.WEIGHTS)) {
    const avg = (f) => S.search(D, f).slice(0, 200).reduce((t, r) => t + r.areas[k], 0) / 200;
    assert.ok(avg({ priority: k }) > avg({}), k);
  }
});
console.log(`✓ 점수 엔진 검사 ${n}건 통과`);
