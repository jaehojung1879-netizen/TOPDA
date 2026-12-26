/*
 * 전세 보증금 안전 점검·전세대출 기관별 한도 검사
 * 기대값은 주택도시보증공사 상품안내의 예시와 표에서 손으로 옮겼다(2026-12-26 확인).
 * 실행: node scripts/check_deposit_safety.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = fs.readFileSync(new URL('../site/assets/app.js', import.meta.url), 'utf8');
const block = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return app.slice(i, j); };
const ctx = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(new URL('../site/assets/rates.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(block('function calcDepositSafety(', "\n(function () {\n  const root = document.querySelector('[data-calc=\"deposit-safety\"]')")
  + block('function calcJeonseLoanByAgency(', "\n(function () {\n  const root = document.querySelector('[data-calc=\"loan-limit\"]')")
  + '\nglobalThis.out = { calcDepositSafety, calcJeonseLoanByAgency };', ctx);
const { calcDepositSafety, calcJeonseLoanByAgency } = ctx.out;
let n = 0; const check = (t, f) => { f(); n += 1; console.log('  ✓ ' + t); };
const M = 1e4, E = 1e8, day = '2026-12-26';
const S = (o) => calcDepositSafety(Object.assign({ type: 'apt', metro: true, date: day }, o));

check('HUG 예시: 주택가격 1억, 보증금 9,500만원은 가입 불가(한도 9,000만원)', () => {
  const r = S({ price: E, deposit: 9500 * M });
  assert.equal(r.base.limit, 9000 * M); assert.equal(r.pass, false); assert.equal(r.over, 500 * M);
});
check('HUG 예시: 보증금 9,000만원은 가입 가능', () => assert.equal(S({ price: E, deposit: 9000 * M }).pass, true));
check('HUG 예시: 보증금 4,000만원 + 선순위 5,500만원 → 한도 3,500만원', () => {
  const r = S({ price: E, deposit: 4000 * M, senior: 5500 * M });
  assert.equal(r.base.limit, 3500 * M); assert.equal(r.pass, false);
});
check('선순위 60%: 딱 60%는 되고 1원이라도 넘으면 안 된다', () => {
  assert.equal(S({ price: E, deposit: 3000 * M, senior: 6000 * M }).pass, true);
  const r = S({ price: E, deposit: 100 * M, senior: 6000 * M + 1 });
  assert.equal(r.base.limitOk, true); assert.equal(r.base.seniorOk, false); assert.equal(r.pass, false);
});
check('빌라는 공시가격 × 140% × 90% = 126%', () => {
  const r = S({ type: 'villa', official: 2 * E, deposit: 25200 * M, price: 5 * E });
  assert.equal(r.base.key, 'official'); assert.equal(r.base.limit, 25200 * M); assert.equal(r.pass, true);
  assert.equal(S({ type: 'villa', official: 2 * E, deposit: 25200 * M + 1, price: 5 * E }).pass, false);
});
check('아파트는 시세가 먼저, 시세가 없으면 공시가격', () => {
  assert.equal(S({ price: 5 * E, official: 2 * E, deposit: E }).base.key, 'market');
  assert.equal(S({ official: 2 * E, deposit: E }).base.limit, 25200 * M);
});
check('보증금 상한: 수도권 7억, 그 외 5억', () => {
  assert.equal(S({ price: 20 * E, deposit: 7 * E }).capOk, true);
  assert.equal(S({ price: 20 * E, deposit: 7 * E + 1 }).capOk, false);
  assert.equal(S({ metro: false, price: 20 * E, deposit: 5 * E }).capOk, true);
  assert.equal(S({ metro: false, price: 20 * E, deposit: 5 * E + 1 }).capOk, false);
});
check('월세 환산율은 2026년 6.5%, 2027년 1월 1일부터 6.7%', () => {
  const o = { price: 20 * E, deposit: 5 * E, monthly: 100 * M };
  assert.equal(S(o).converted, Math.round(5 * E + 1200 * M / 0.065));
  assert.equal(S({ ...o, date: '2027-01-01' }).converted, Math.round(5 * E + 1200 * M / 0.067));
});
check('단독·다가구는 앞선 보증금을 한도에서 빼고 합계 80%를 본다', () => {
  const r = S({ type: 'house', official: 10 * E, senior: 3 * E, seniorDeposits: 9 * E, deposit: 5000 * M });
  assert.equal(r.base.value, 14 * E); assert.equal(r.base.limit, 126000 * M - 12 * E); assert.equal(r.base.houseOk, false); assert.equal(r.pass, false);
  assert.equal(S({ price: 5 * E, seniorDeposits: 9 * E, deposit: E }).ahead, 0);
});
check('팔린 값별 회수액: 앞선 권리부터 빼고, 보증금을 넘지 않는다', () => {
  const r = S({ price: 4 * E, deposit: 3 * E, senior: 5000 * M });
  assert.deepEqual([...r.drops.map((d) => d.back)], [3 * E, 3 * E, 27000 * M, 23000 * M]);
  assert.equal(r.needPct, 87.5);
  assert.equal(S({ price: E, deposit: E, senior: 3 * E }).drops[0].back, 0);
});
check('보증료 구간', () => {
  const r = S({ price: 6 * E, deposit: 3 * E });
  assert.ok(Math.abs(r.fee.min - 3 * E * 0.00107 * 2) < 1 && Math.abs(r.fee.max - 3 * E * 0.00154 * 2) < 1);
  assert.equal(S({ price: 6 * E, deposit: E }).fee.minPct, 0.097);
  assert.equal(S({ type: 'villa', official: 6 * E, deposit: 6 * E }).fee.maxPct, 0.211);
});
check('빈 값·음수·숫자가 아닌 값', () => {
  assert.equal(S({ deposit: 0, price: E }), null); assert.equal(S({ deposit: E }), null);
  assert.equal(S({ deposit: NaN, price: E }), null); assert.equal(S({ deposit: E, price: 2 * E, senior: -5 }).ahead, 0);
});

const loan = (dep, o, k) => calcJeonseLoanByAgency(dep, o).find((a) => a.key === k).limit;
check('HUG 전세대출: 수도권 4억, 그 외 3.2억', () => {
  assert.equal(loan(6 * E, { metro: true }, 'HUG'), 4 * E);
  assert.equal(loan(4.5 * E, { metro: false }, 'HUG'), 3.2 * E);
  assert.equal(loan(3 * E, { metro: false }, 'HUG'), 2.4 * E);
});
check('HUG 우대: 90%, 4.5억·3.6억, 연소득 6천만원 초과면 일반 기준', () => {
  assert.equal(loan(6 * E, { metro: true, youth: true, income: 6000 * M }, 'HUG'), 4.5 * E);
  assert.equal(loan(5 * E, { metro: false, youth: true, income: 5000 * M }, 'HUG'), 3.6 * E);
  assert.equal(loan(6 * E, { metro: true, youth: true, income: 6000 * M + 1 }, 'HUG'), 4 * E);
});
check('1주택자: 수도권은 세 기관 2억, 그 외 지역은 HUG만 2억', () => {
  for (const k of ['HF', 'HUG', 'SGI']) assert.equal(loan(6 * E, { metro: true, oneHome: true }, k), 2 * E);
  assert.equal(loan(4 * E, { metro: false, oneHome: true }, 'HUG'), 2 * E);
  assert.equal(loan(4 * E, { metro: false, oneHome: true }, 'SGI'), 3.2 * E);
});
console.log(`\n통과 ${n}건`);
