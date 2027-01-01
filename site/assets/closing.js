// 매매 대금은 지급 순서대로 계산한다. 금액은 원, 한도와 부대비용은 TopdaComplex.costs 결과다.
(function () {
  'use strict';

  function calculate(cost, {cash, depositPct, interim, reserve, proceeds, when, loan}) {
    const {price, limit, extra} = cost;
    const money = [price, limit, extra, interim, reserve, proceeds];
    if (cash != null) money.push(cash);
    if (loan != null) money.push(loan);
    if (!money.every(v => Number.isFinite(v) && v >= 0) || !price ||
        !Number.isFinite(depositPct) || depositPct < 0 || depositPct > 100 ||
        !['interim', 'closing', 'later'].includes(when)) {
      return {error: '금액과 계약금 비율을 확인하세요.'};
    }
    const deposit = Math.round(price * depositPct / 100);
    const finalPrice = price - deposit - interim;
    if (finalPrice < 0) return {error: '계약금과 중도금 합계가 매매가를 넘습니다.'};
    if (loan != null && loan > limit) return {error: '실행 예정액이 추정 대출 한도를 넘습니다.'};
    if (loan != null && loan > finalPrice) return {error: '잔금일 대출은 남은 매매 잔금까지만 반영할 수 있습니다.'};
    const draw = loan == null ? Math.min(limit, finalPrice) : loan;
    const closing = finalPrice - draw + extra;
    const total = deposit + interim + closing;

    // 나중에 돈이 들어와도 앞 단계의 부족분은 사라지지 않는다.
    function scenario(timing) {
      let needed = reserve, peak = reserve;
      const stages = [
        {label: '계약일', out: deposit, incoming: 0},
        {label: '중도금일', out: interim, incoming: timing === 'interim' ? proceeds : 0},
        {label: '잔금일', out: closing, incoming: timing === 'closing' ? proceeds : 0}
      ];
      for (const row of stages) {
        needed += row.out - row.incoming;
        peak = Math.max(peak, needed);
        row.required = peak;
        row.left = cash == null ? null : cash - needed;
      }
      return {stages, peak, gap: cash == null ? null : Math.max(0, peak - cash),
        first: stages.find(row => row.left != null && row.left < 0)?.label};
    }
    return {draw, finalPrice, total, ...scenario(when), before: scenario('closing'), after: scenario('later')};
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {calculate};
    return;
  }
  const C = window.TopdaComplex;
  const amount = n => n > 0 && n < 10000 ? Math.round(n).toLocaleString('ko-KR') + '원' : C.won(n);
  const balance = n => n === 0 ? '잔액 0원' : amount(Math.abs(n)) + (n < 0 ? ' 부족' : ' 남음');
  const field = (key, title, hint) => `<label class="f"><span class="f-k">${title}</span>
    <span data-unit="만원"><input type="text" name="${key}" data-man placeholder="${hint}"></span></label>`;

  const receipts = `<div class="cp-head"><strong>돌려받을 자금</strong>
        <button type="button" class="cp-sample">1억 예시 적용</button></div>
      ${field('proceeds', '보증금·매도대금 중 실제 받을 돈', '없으면 비움')}
      <p class="cp-hint">보유 현금과 겹치지 않게, 기존 대출을 갚고 남는 금액만 넣으세요.</p>`;

  function bindSample(inputs, onChange) {
    const field = inputs.querySelector('[name=proceeds]');
    const sample = inputs.querySelector('.cp-sample');
    let example = false;
    function update(active) {
      example = active;
      sample.hidden = !example && !!field.value;
      sample.textContent = example ? '예시 지우기' : '1억 예시 적용';
      onChange();
    }
    field.addEventListener('input', () => update(false));
    sample.addEventListener('click', () => {
      C.setMan(field, example ? 0 : 1e8);
      update(!example);
    });
    return () => example;
  }

  function mount(inputs, output, prefix) {
    inputs.innerHTML = receipts + `<label class="f"><span class="f-k">입금 시점</span>
        <select name="when"><option value="interim">중도금 지급 전</option><option value="closing" selected>잔금 지급 직전</option><option value="later">잔금 지급 후</option></select>
      </label>
      <details class="cp-more"><summary>계약금·중도금·대출·예비비</summary>
        <div class="cp-options">
          <label class="f"><span class="f-k">계약금 비율</span><span data-unit="%"><input name="depositPct" type="number" min="0" max="100" step="any" value="10" inputmode="decimal" required></span></label>
          ${field('interim', '중도금', '0')}
          ${field('plannedLoan', '잔금일 대출', '한도 적용')}
          ${field('reserve', '남겨둘 예비비', '0')}
        </div>
      </details>`;
    C.moneyFields(inputs);
    const el = key => inputs.querySelector('[name="' + key + '"]');
    const read = key => C.manValue(el(key)) * 10000;
    const isExample = bindSample(inputs, redraw);
    const details = inputs.querySelector('details');
    let cost, cash;
    function redraw() {
      const proceeds = read('proceeds');
      el('when').disabled = !(proceeds > 0);
      const options = {cash, proceeds, depositPct: el('depositPct').valueAsNumber, interim: read('interim'),
        reserve: read('reserve'), loan: el('plannedLoan').value.trim() ? read('plannedLoan') : null, when: el('when').value};
      if (!cost) {
        output.innerHTML = '<p class="cp-hint">매매가와 자금 조건을 확인하세요.</p>';
        return;
      }
      const plan = calculate(cost, options);
      if (plan.error) {
        output.innerHTML = '<p class="cp-warn">' + plan.error + '</p>';
        if (Number.isFinite(proceeds)) details.open = true;
        return;
      }
      const last = plan.stages[2];
      const title = cash == null ? '계약 전에 필요한 현금' : plan.gap > 0 ?
        '첫 부족 시점 · ' + plan.first : '잔금 지급 후 여유 자금';
      const figure = cash == null ? plan.peak : plan.gap || last.left;
      const monthly = cost.limit ? cost.monthly * plan.draw / cost.limit : 0;
      const comparison = s => cash == null ? amount(s.peak) + ' 필요' : s.gap ? amount(s.gap) + ' 부족' : '부족 없음';
      const advice = plan.before.gap > 0 && plan.before.first !== '잔금일'
        ? '잔금 직전에 받아도 ' + plan.before.first + '에 쓸 돈이 부족합니다. 먼저 그날의 지급액을 확인하세요.'
        : plan.after.gap > plan.before.gap ? '잔금을 보내기 전에 입금받을 수 있는지 상대방과 이체 순서를 확인하세요.' : '';
      output.innerHTML = `<div class="cp-summary ${plan.gap ? 'cp-short' : ''}">
          <div><span>${title}</span><strong>${plan.gap ? '최대 ' : ''}${amount(figure)}</strong></div>
          <div><span>신규 대출 월 상환액</span><b>${amount(monthly)}</b></div>
        </div>
        ${cash == null ? '<p class="cp-hint">보유 현금을 입력하면 처음 부족해지는 시점과 최대 부족액이 표시됩니다.</p>' : ''}
        <table class="cp-table">
          <thead><tr><th scope="col">시점</th><th scope="col">내 돈으로 지급</th><th scope="col">${cash == null ? '최소 보유 현금' : '지급 직후'}</th></tr></thead>
          <tbody>${plan.stages.map(row => `<tr><th scope="row">${row.label}</th>
            <td>${amount(row.out)}${row.incoming ? '<small>입금 +' + amount(row.incoming) + '</small>' : ''}</td>
            <td class="${row.left < 0 ? 'cp-warn' : ''}">${cash == null ? amount(row.required) : balance(row.left)}</td></tr>`).join('')}</tbody>
        </table>
        ${proceeds ? `<div class="cp-compare">
          <strong>${isExample() ? '예시 · ' : ''}${amount(proceeds)} 입금 시점에 따른 ${cash == null ? '필요 현금' : '최대 부족액'}</strong>
          <div><span>잔금 지급 직전</span><b>${comparison(plan.before)}</b></div>
          <div><span>잔금 지급 후</span><b>${comparison(plan.after)}</b></div>
          ${advice ? '<p class="cp-hint">' + advice + '</p>' : ''}
        </div>` : ''}
        <p class="cp-hint">계약금 ${options.depositPct}% · 잔금 ${amount(plan.finalPrice)}에서 대출 ${amount(plan.draw)}을 빼고 세금·부대비용 ${amount(cost.extra)}을 더했습니다.
        ${options.reserve ? '예비비 ' + amount(options.reserve) + '은 처음부터 제외했습니다.' : ''}
        ${options.when === 'later' && proceeds ? '잔금 지급 후 입금액은 잔금일 계산에서 제외했습니다.' : ''}
        ${!cost.incomeKnown ? '연소득 입력값이 없어 DSR을 반영하지 않았습니다.' : ''}</p>
        <p class="cp-hint">대출은 잔금 지급 전에 실행되는 것으로 가정합니다. 실제 이체 순서와 대출 승인액을 확인하세요.</p>
        <nav aria-label="잔금 준비" class="cp-links"><a href="${prefix}checklists/sale-balance-day.html">잔금일 체크리스트</a><a href="${prefix}checklists/dday-scheduler.html">거래 일정표 열기</a></nav>`;
    }
    inputs.addEventListener('input', e => {
      if (e.target !== el('proceeds')) redraw();
    });
    return function update(nextCost, available) {
      cost = nextCost; cash = available;
      redraw();
    };
  }
  function mountCompare(inputs, form, render, group, row) {
    inputs.innerHTML = '<div>' + receipts + '</div><p class="cp-hint">계약금 10%, 중도금 없이 잔금일에 대출 한도만큼 빌린다고 가정합니다. 연소득을 입력해야 DSR을 반영합니다.</p>';
    C.moneyFields(inputs);
    const isExample = bindSample(inputs, render);
    return function timingRows(costs) {
      if (form.querySelector('[aria-invalid="true"]')) return '';
      const money = C.manValue(inputs.querySelector('[name=proceeds]')) * 1e4;
      if (!(money > 0)) return '';
      const cash = form.cash.value.trim() ? C.manValue(form.cash) * 1e4 : null;
      const plans = costs.map(cost => calculate(cost, {
        cash, proceeds: money, depositPct: 10, interim: 0, reserve: 0, when: 'closing'
      }));
      function values(key) {
        return plans.map(plan => {
          if (plan.error) return {t: plan.error};
          const p = plan[key];
          if (cash == null) return {t: amount(p.peak)};
          return p.gap ? {t: amount(p.gap) + ' 부족', s: '첫 부족 시점 · ' + p.first, c: 'less'}
            : {t: '부족 없음', s: '잔금 후 ' + amount(p.stages[2].left) + ' 남음', c: 'more'};
        });
      }
      return group((isExample() ? '예시 · ' : '') + amount(money) + ' 입금 시점별 ' + (cash == null ? '최소 보유 현금' : '최대 부족액'))
        + row('잔금 지급 직전', values('before'))
        + row('잔금 지급 후', values('after'));
    };
  }
  window.TopdaClosing = {mount, mountCompare};
})();
