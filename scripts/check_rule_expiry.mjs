/*
 * 규정 만료·시행 예고 — rates.js 가 곧 낡는 지점을 미리 알린다
 * ===========================================================================
 * 실행: node scripts/check_rule_expiry.mjs            (콘솔 출력, 항상 exit 0)
 *       TOPDA_TODAY=2027-06-01 node scripts/check_rule_expiry.mjs
 *
 * check_rule_versioning.mjs 는 "이미 어긋난 것"을 CI 에서 막는다. 이 스크립트는 그 전에
 *   ① 종료일(validUntil)·시행일(ENACTED_FUTURE effectiveFrom)이 LEAD_DAYS 안에 오는 규정
 *   ② 종료일·시행일이 지났는데 status 를 정리하지 않은 규정
 *   ③ 한국은행 공표 기준금리와 rates.js 기준금리의 불일치
 *   ④ 검증한 지 REVIEW_DAYS 가 지난 규정
 * 을 모아 정책 감시 이슈(.github/workflows/policy-watch.yml)에 싣는다.
 *
 * 만든 이유: 2026-11-26 기준금리 인상(3.00→3.25%)이 한 달 동안 전월세전환율에 반영되지 않았고,
 * 12-31 에 끝나는 감면이 1월 1일에도 계속 적용될 상태였다.
 */
import { loadRates } from './lib/calc_engine.mjs';
import { fileURLToPath } from 'node:url';

const LEAD_DAYS = 45;
const REVIEW_DAYS = 180;
export const BOK_URL = 'https://www.bok.or.kr/portal/singl/baseRate/list.do?dataSeCd=01&menuNo=200643';

const iso = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null);
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

export function collectRuleAlerts(rates, today) {
  const alerts = [];
  const stale = [];
  const add = (key, text) => alerts.push({ key, text });
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (!Array.isArray(node)) {
      const from = iso(node.effectiveFrom);
      const to = iso(node.validUntil || node.effectiveTo);
      const name = path;
      if (to && node.status !== 'EXPIRED') {
        const d = dayDiff(to, today);
        if (d < 0) add(`expired:${path}`, `\`${name}\` 종료일(${to})이 ${-d}일 지났습니다. 연장 여부를 확인하고 값 또는 status 를 정리하세요.`);
        else if (d <= LEAD_DAYS) add(`expiring:${path}`, `\`${name}\` 이 ${to} 에 끝납니다(${d}일 남음). 연장 입법·고시를 확인하세요.`);
      }
      if (from && node.status === 'ENACTED_FUTURE') {
        const d = dayDiff(from, today);
        if (d <= 0) add(`started:${path}`, `\`${name}\` 이 ${from} 부터 시행 중입니다. 하위 시행령을 확인한 뒤 status 를 CURRENT 로 바꾸세요.`);
        else if (d <= LEAD_DAYS) add(`starting:${path}`, `\`${name}\` 이 ${from} 에 시행됩니다(${d}일 남음). 관련 글·화면 문구를 확인하세요.`);
      }
      const reviewed = iso(node.reviewedAt);
      if (reviewed && node.status === 'CURRENT' && dayDiff(today, reviewed) > REVIEW_DAYS) {
        stale.push({ path, reviewed });
      }
    }
    for (const [k, v] of Object.entries(node)) walk(v, Array.isArray(node) ? `${path}[${k}]` : (path ? `${path}.${k}` : k));
  };
  walk(rates, '');
  if (stale.length) {
    // 항목마다 줄을 만들면 정작 급한 만료 알림이 묻힌다. 한 줄로 묶는다.
    const oldest = stale.map((x) => x.reviewed).sort()[0];
    add(`stale:${stale.length}`, `${REVIEW_DAYS}일 넘게 1차 출처와 대조하지 않은 규정 ${stale.length}개(가장 오래된 대조일 ${oldest}): ${stale.map((x) => `\`${x.path}\``).join(', ')}`);
  }
  return alerts;
}

/** 한국은행 「기준금리 추이」 표의 첫 행을 읽는다. 구조가 바뀌면 null. */
export function parseBokBaseRate(html) {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(/변경일자\s*기준금리\s*(\d{4})\s*(\d{1,2})월\s*(\d{1,2})일\s*(\d{1,2}\.\d{2})/);
  if (!m) return null;
  return { date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, ratePct: Number(m[4]) };
}

export async function checkBokBaseRate(rates) {
  const ours = rates.jeonseConversion;
  try {
    const res = await fetch(BOK_URL, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'topda-policy-watch/1.0' } });
    if (!res.ok) return { note: `한국은행 기준금리 확인 실패(http-${res.status})` };
    const bok = parseBokBaseRate(await res.text());
    if (!bok) return { note: '한국은행 기준금리 표를 읽지 못했습니다(페이지 구조 변경 가능).' };
    if (bok.ratePct !== ours.baseRatePct) {
      return { alert: { key: `bok:${bok.ratePct}`, text: `**기준금리 불일치** — 한국은행 ${bok.ratePct.toFixed(2)}%(${bok.date}), \`jeonseConversion.baseRatePct\` ${ours.baseRatePct}%. 전월세전환율 법정 상한이 틀리게 계산됩니다. ([출처](${BOK_URL}))` } };
    }
    return { note: `기준금리 일치: ${bok.ratePct.toFixed(2)}% (${bok.date})` };
  } catch {
    return { note: '한국은행 기준금리 확인 실패(연결 불가)' };
  }
}

export async function ruleReport() {
  const today = process.env.TOPDA_TODAY || new Date().toISOString().slice(0, 10);
  const rates = loadRates(today);
  const alerts = collectRuleAlerts(rates, today);
  const bok = await checkBokBaseRate(rates);
  if (bok.alert) alerts.unshift(bok.alert);
  return { today, alerts, note: bok.note || '' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { today, alerts, note } = await ruleReport();
  console.log(`[규정 만료·시행 예고] ${today} 기준 ${alerts.length}건`);
  for (const a of alerts) console.log('- ' + a.text);
  if (note) console.log(note);
}
