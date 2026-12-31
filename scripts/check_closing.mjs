import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { calculate } = createRequire(import.meta.url)('../site/assets/closing.js');
const M = 1_000_000;
const cost = { price: 800*M, limit: 450*M, extra: 20*M };
const base = { cash: 300*M, depositPct: 10, interim: 0, reserve: 0, proceeds: 100*M, when: 'closing' };
const plan = opts => calculate(cost, { ...base, ...opts });
const sample = plan();
assert.deepEqual(sample.stages.map(s => s.out), [80*M, 0, 290*M]);
assert.equal(sample.stages[2].left, 30*M);
assert.equal(sample.gap, 0);
assert.equal(sample.after.gap, 70*M);
assert.equal(sample.after.first, '잔금일');
assert.equal(plan({cash: null}).gap, null);
assert.equal(plan({cash: null}).peak, 270*M);
assert.equal(plan({cash: 0}).first, '계약일');
assert.equal(plan({loan: 0}).total, 820*M);
assert.equal(plan({loan: 300*M}).gap, 120*M);
assert.equal(plan({interim: 400*M}).draw, 320*M);

// 잔금일에 여유가 생겨도 중도금일에 필요한 현금은 그대로다.
const bridge = {cash: 100*M, interim: 100*M, reserve: 20*M, proceeds: 400*M};
const late = plan(bridge);
assert.equal(late.first, '중도금일');
assert.equal(late.gap, 100*M);
assert.equal(late.stages[2].left, 110*M);
assert.deepEqual(late.stages.map(s => s.required), [100*M, 200*M, 200*M]);
assert.equal(plan({...bridge, when: 'interim'}).gap, 0);
for (const bad of [{interim: 721*M}, {loan: 451*M}, {loan: 350*M, interim: 400*M},
                   {loan: -1}, {cash: NaN}, {when: 'other'}, {depositPct: 101}, {depositPct: NaN}]) {
  assert(plan(bad).error);
}
for (const interim of [0, 100*M, 500*M, 720*M]) {
  for (const when of ['interim', 'closing', 'later']) {
    const p = plan({interim, when});
    assert.equal(p.stages.reduce((sum, s) => sum + s.out, p.draw), cost.price + cost.extra);
    assert.equal(p.gap, Math.max(0, ...p.stages.map(s => -s.left)));
    assert.equal(p.stages[2].left, base.cash - p.total + (when === 'later' ? 0 : base.proceeds));
  }
}
console.log('계약금·중도금·잔금 및 입금 시점 검증 통과');
