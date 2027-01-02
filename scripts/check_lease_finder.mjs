#!/usr/bin/env node
/*
 * 맞춤 찾기의 전세 모드 검사: 조각이 단지 자료와 맞는지, 보증 기준·필요 현금·점수가 맞는지 본다.
 *   python3 _meta/build_complex_shards.py && node scripts/check_lease_finder.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const A = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'assets');
const require = createRequire(import.meta.url);
const C = require(join(A, 'complex.js')), S = require(join(A, 'score.js'));
const json = (f) => JSON.parse(readFileSync(join(A, f), 'utf8'));
const app = readFileSync(join(A, 'app.js'), 'utf8');
const E = { console, window: {}, Math, Number, Object, Array, String, isFinite, parseFloat, parseInt };
vm.createContext(E);
vm.runInContext(readFileSync(join(A, 'rates.js'), 'utf8'), E);
E.TOPDA_RATES = E.window.TOPDA_RATES;
const consts = [...app.matchAll(/^(?:const|let|var) [A-Za-z_$][\w$]* = [^\n]*;$/gm)].map((m) => m[0]).filter((l) => !/document|window\.(?!TOPDA)|location|localStorage/.test(l));
vm.runInContext(consts.join('\n').replace(/^(const|let) /gm, 'var ') + '\n' + [...app.matchAll(/^function [\s\S]*?^}/gm)].map((m) => m[0]).join('\n'), E);

const DAY = '2026-12-27', EOK = 1e8, MAN = 1e4;
let n = 0; const check = (t, f) => { f(); n += 1; console.log('  ✓ ' + t); };
const near = (a, b, e = 1) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

check('전세대출: HUG·SGI는 연 이자가 소득의 40%를 넘지 않는 금액까지, 금리를 안 주면 예전과 같다', () => {
  const at = (o, k) => E.calcJeonseLoanByAgency(6 * EOK, { metro: true, ...o }).find((a) => a.key === k).limit;
  assert.equal(at({ income: 3000 * MAN, rate: 4 }, 'HUG'), 3 * EOK);
  assert.equal(at({ income: 3000 * MAN, rate: 4 }, 'SGI'), 3 * EOK);
  assert.equal(at({ income: 3000 * MAN }, 'HUG'), 4 * EOK);
  assert.equal(at({ rate: 4 }, 'SGI'), 4.8 * EOK);
  assert.equal(at({ income: 3000 * MAN, rate: 4 }, 'HF'), 1.35 * EOK);
});
check('필요한 현금 = 보증금 + 중개보수 − 가장 많이 나오는 전세대출', () => {
  const c = C.leaseCosts({ deposit: 3 * EOK, metro: true, who: 'none', income: 6000 * MAN, rate: 4 }, E);
  assert.equal(c.limit, 2.4 * EOK); near(c.monthly, 80 * MAN);
  near(c.cash, 0.6 * EOK + E.calcBrokerageFee({ price: 3 * EOK, type: 'jeonse' }).total);
  assert.equal(C.leaseCosts({ deposit: 3 * EOK, metro: true, who: 'multi', rate: 4 }, E).limit, 0);
  assert.equal(C.leaseCosts({ deposit: 6 * EOK, metro: true, who: 'one', rate: 4 }, E).limit, 2 * EOK);
  // 수도권 밖 1주택은 확인된 HUG 한도(2억)만, HUG 대상(5억)을 넘으면 0
  assert.equal(C.leaseCosts({ deposit: 4 * EOK, metro: false, who: 'one', rate: 4 }, E).limit, 2 * EOK);
  assert.equal(C.leaseCosts({ deposit: 5.5 * EOK, metro: false, who: 'one', rate: 4 }, E).limit, 0);
});
check('가장 비싼 보증금: 그 값은 되고 500만원 더하면 안 된다', () => {
  for (const who of Object.keys(C.RENTERS)) for (const metro of [true, false]) for (const cash of [0.3, 1, 5]) for (const income of [0, 4000]) {
    const buy = { cash: cash * EOK, who, income: income * MAN, rate: 4 }, d = C.maxDeposit(buy, metro, E);
    const need = (x) => C.leaseCosts({ ...buy, deposit: x, metro }, E).cash;
    assert.ok(d > 0 && need(d) <= buy.cash && need(d + 5e6) > buy.cash, `${who} ${metro} ${cash} → ${d}`);
  }
});

const man = json('cx/manifest.json'), D = C.unpackFinder(json('cx/' + man.finder));
if (!man.lease) { console.log('전세 자료가 없는 조각 — 나머지는 건너뜀'); process.exit(0); }
const raw = json('cx/' + man.lease), L = C.leaseApts(D, raw, DAY, E);

check(`전세 목록 ${L.length.toLocaleString()}곳: 줄 수가 단지 목록과 같고 값이 온전하다`, () => {
  assert.equal(raw.n, D.length); assert.equal(raw.u.length, D.length); assert.ok(L.length > 8000);
  assert.deepEqual(C.leaseApts(D.slice(1), raw, DAY, E), []);
  assert.deepEqual(C.leaseApts(D, null, DAY, E), []);
  for (const a of L) for (const u of a.units) {
    assert.ok(u.recent_price > 0 && u.area_m2 > 5 && u.area_m2 <= 400 && u.n >= 1 && u.last > 250000 && u.label, a.id);
    assert.equal(u.ratio == null, u.sale == null); assert.equal(u.guard == null, u.sale == null);
  }
});
check('전세 시세와 전세가율이 단지 리포트와 같다', () => {
  let seen = 0; const files = {};
  for (const a of L.filter((_, i) => i % 23 === 0)) {
    const f = files[a.region_key] || (files[a.region_key] = json('cx/' + man.files[a.region_key]));
    const rec = f.find ? f.find((r) => C.idOf(a.region_key, r) === a.id) : Object.values(f).filter(Array.isArray).flat().find((r) => C.idOf(a.region_key, r) === a.id);
    if (!rec) continue;
    for (const u of a.units) {
      const j = C.jeonseFor(rec, C.areaKey(u.area_m2), u.sale || 1);
      if (!j) continue;
      seen += 1; assert.equal(j.price, u.recent_price, a.id); if (u.sale) near(j.ratio, u.ratio, 0.01);
    }
  }
  console.log(`    대조 ${seen}건`); assert.ok(seen > 300);
});
check('재건축 추정·저가 계약·임대 제외 표시가 단지 자료와 같고, 저가 계약은 안전 점수를 받지 않는다', () => {
  const recs = new Map();
  for (const [rk, file] of Object.entries(man.files)) for (const r of json('cx/' + file).complexes) recs.set(C.idOf(rk, r), r);
  let old = 0, mixed = 0, low = 0;
  for (const a of L) {
    const r = recs.get(a.id); assert.ok(r, a.id);
    assert.equal(a.rebuild, !!r.rb, a.id); assert.equal(a.mixed, !!r.jp, a.id);
    if (a.rebuild) { old += 1; assert.ok(2027 - a.built_year >= 30, a.id); }
    mixed += a.mixed;
    for (const u of a.units) {
      assert.equal(u.low, (r.lo || []).includes(C.areaKey(u.area_m2)), a.id);
      if (!u.low) continue;
      low += 1; assert.ok(!a.rebuild && u.ratio != null, a.id);
      const s = S.explain(a, { lease: true }, 2026, u).find((x) => x.key === 'safety');
      assert.ok(s.missing && s.score === 40, a.id + s.score);
    }
  }
  console.log(`    재건축 추정 ${old} · 임대 제외 ${mixed} · 저가 계약 ${low}`); assert.ok(old > 200 && old < 1500 && low < 400);
});
check('정비사업 표시가 단지 자료와 같고, 30년 안팎 단지에만 붙는다', () => {
  const recs = new Map();
  for (const [rk, file] of Object.entries(man.files)) for (const r of json('cx/' + file).complexes) recs.set(C.idOf(rk, r), r);
  let zones = 0, moving = 0; const by = {};
  for (const a of D) {
    const z = C.recZone(recs.get(a.id));
    assert.deepEqual(a.zone || null, z, a.id);
    if (!z) continue;
    zones += 1; moving += !!z.from; by[a.sido] = (by[a.sido] || 0) + 1;
    assert.ok(a.built_year <= 2000 && man.redev[a.sido], a.id);
    assert.match(z.label, /^(재건축|재개발) (정비구역 지정|추진위원회|조합설립인가|사업시행자 지정|건축심의|사업시행인가|관리처분인가|착공)$/, a.id);
    const note = C.zoneNote(z, man.redev[a.sido], true);
    assert.ok(note.startsWith((z.by || man.redev[a.sido])[0] + '(') && note.includes(z.label) && !/undefined|NaN/.test(note), note);
  }
  const old = L.filter((a) => a.rebuild && a.zone).length;
  console.log(`    구역 안 ${zones} · 이주 일정 ${moving} · 재건축 추정 중 확인 ${old} ·`, by); assert.ok(zones > 200 && zones < 800 && old > 100);
  for (const s of ['서울', '경기', '인천']) assert.ok(by[s] >= 15, s);
});
check('HUG 기준: 매매 시세의 90%와 수도권 7억·그 밖 5억을 함께 지킨 면적만', () => {
  let pass = 0, over = 0;
  for (const a of L) for (const u of a.units) if (u.guard) {
    const cap = a.metro ? 70000 : 50000, want = u.recent_price <= cap && u.recent_price <= u.sale * 0.9 + 1e-6;
    assert.equal(u.guard.pass, want, `${a.id} ${u.recent_price}/${u.sale}`);
    assert.equal(u.guard.tag === '기준 이내', want); want ? pass++ : over++;
  }
  console.log(`    기준 안 ${pass.toLocaleString()} · 밖 ${over.toLocaleString()}`); assert.ok(pass > over);
});
check('현금 조건: 남은 면적은 모두 현금 안, 빠진 면적은 모두 현금 밖', () => {
  const buy = { cash: 1 * EOK, who: 'none', income: 5000 * MAN, rate: 4 }, got = new Map(C.leaseable(L, buy, E).map((a) => [a.id, a]));
  for (const a of L.filter((_, i) => i % 7 === 0)) for (const u of a.units) {
    const c = C.leaseCosts({ ...buy, deposit: u.recent_price * MAN, metro: a.metro }, E), g = got.get(a.id);
    assert.equal(!!(g && g.units.some((x) => x.area_m2 === u.area_m2 && x.recent_price === u.recent_price)), c.cash <= buy.cash, a.id);
  }
});
check('점수: 0~100, 가격 흐름·거래는 빠지고, 근거 문장이 온전하다', () => {
  const r = S.search(L, { lease: true });
  assert.equal(r.length, L.length);
  for (const x of r.filter((_, i) => i % 5 === 0)) {
    assert.ok(x.total >= 0 && x.total <= 100);
    assert.deepEqual(Object.keys(x.areas), Object.keys(S.LEASE_WEIGHTS));
    for (const e of S.explain(x.apt, { lease: true }, 2026, x.rep)) assert.ok(e.lines.length && !/undefined|NaN|null|Infinity/.test(e.lines.join()), x.apt.id + e.lines.join());
  }
  const avg = (f) => S.search(L, f).slice(0, 200).reduce((t, x) => t + x.areas.safety, 0) / 200;
  assert.ok(avg({ lease: true, priority: 'safety' }) > avg({ lease: true }));
  // 매매 점수는 그대로다
  assert.deepEqual(Object.keys(S.search(D.slice(0, 50), {})[0].areas), Object.keys(S.WEIGHTS));
});
console.log(`\n통과 ${n}건`);
