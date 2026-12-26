/*
 * 테스트용 고정 시계
 * ---------------------------------------------------------------------------
 * 계산기는 양도일을 비워 두면 「오늘」의 규정을 쓰고, 감면 기한이 지나면 감면을 끈다.
 * 테스트가 실제 시계를 쓰면 아무도 코드를 고치지 않았는데 해가 바뀌는 순간 CI 가 깨진다.
 * 그래서 검증은 항상 PINNED_TODAY 시점에서 돌리고, 시점에 따른 차이는 케이스가 날짜를
 * 직접 넣어 확인한다. 규정 만료 자체는 check_rule_expiry.mjs 가 실제 시계로 감시한다.
 *
 * 다른 시점을 시험하려면: TOPDA_TEST_TODAY=2027-02-01 node scripts/check_....mjs
 */
export const PINNED_TODAY = process.env.TOPDA_TEST_TODAY || '2026-12-26';
const FIXED = Date.parse(PINNED_TODAY + 'T03:00:00Z');

export function pinnedDate(todayISO) {
  const fixed = todayISO ? Date.parse(todayISO + 'T03:00:00Z') : FIXED;
  return class PinnedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  };
}
