#!/usr/bin/env node
// 외국인 대출·부동산 정책 페이지 변경 감지(알림 수준). 순수 Node(전역 fetch, Node 18+).
// 각 대상 페이지를 받아 텍스트를 정규화·해시하여 이전 스냅샷과 비교한다.
// 변경 감지 시 콘솔/GITHUB_OUTPUT 로 알리고 스냅샷을 갱신한다(자동 덮어쓰기 금지 — 콘텐츠는 사람이 반영).
// 네트워크 차단·오류에 관대: 실패한 대상은 'unreachable' 로 기록하고 계속 진행.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ruleReport } from './check_rule_expiry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAP_DIR = join(ROOT, '_meta', 'policy-snapshots');
const SNAP = process.env.POLICY_SNAPSHOT || join(SNAP_DIR, 'snapshots.json');
const RETRY_MS = Number(process.env.POLICY_RETRY_MS || 15000);

// 감지 대상. label 은 이슈 본문/리포트에 사용.
//  landing: 기관 첫 화면이라 배너·공지만 바뀌어도 해시가 달라진다. 스냅샷은 남기되
//  이것만으로 이슈를 만들지 않는다(2026년 8~12월 이슈 8건 중 6건이 여기서 나온 오탐이었다).
const TARGETS = [
  { id: 'sgi', landing: true, label: 'SGI 서울보증 (외국인 전세 관련)', url: 'https://www.sgic.co.kr/' },
  { id: 'hug', landing: true, label: 'HUG 주택도시보증공사', url: 'https://www.khug.or.kr/' },
  { id: 'hf', landing: true, label: 'HF 한국주택금융공사', url: 'https://www.hf.go.kr/' },
  { id: 'molit', landing: true, label: '국토교통부 (외국인 부동산 정책)', url: 'https://www.molit.go.kr/' },
  { id: 'kb', landing: true, label: 'KB국민은행 (외국인 전세대출)', url: 'https://obank.kbstar.com/' },
  { id: 'income-decree', label: '소득세법 시행령 개정문', url: 'https://www.law.go.kr/lsRvsDocListP.do?lsId=003956' },
  { id: 'local-decree', label: '지방세법 시행령 개정문', url: 'https://www.law.go.kr/lsRvsDocListP.do?lsId=005077' },
  { id: 'holding-decree', label: '종합부동산세법 시행령 개정문', url: 'https://www.law.go.kr/lsRvsDocListP.do?lsId=009968' },
  { id: 'rebuild-law', label: '재건축초과이익 환수에 관한 법률', url: 'https://www.law.go.kr/법령/재건축초과이익환수에관한법률' },
  { id: 'bok', label: '한국은행 통화정책방향 결정회의', url: 'https://www.bok.or.kr/portal/main/contents.do?menuNo=200755' },
  { id: 'fsc', label: '금융위원회 보도자료', url: 'https://www.fsc.go.kr/no010101' },
];

function normalize(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function hash(s) { return createHash('sha256').update(s).digest('hex').slice(0, 16); }

if (!existsSync(SNAP_DIR)) mkdirSync(SNAP_DIR, { recursive: true });
let prev = {};
if (existsSync(SNAP)) { try { prev = JSON.parse(readFileSync(SNAP, 'utf8')); } catch {} }

const now = new Date().toISOString();
const next = {};
const changed = [];
const unreachable = [];

async function read(url) {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'topda-policy-watch/1.0' } });
    if (!res.ok) return { status: 'http-' + res.status };
    const text = normalize(await res.text());
    // 본문이 비면(차단·스크립트 화면) 내용을 확인한 것이 아니다.
    return text ? { status: 'ok', hash: hash(text) } : { status: 'empty' };
  } catch (e) {
    return { status: 'unreachable' };
  } finally {
    clearTimeout(to);
  }
}
// 일시 장애로 한 주를 통째로 놓치지 않도록 내용 확인용 페이지는 두 번 더 시도한다.
async function readTarget(t) {
  let r = await read(t.url);
  for (let i = 0; r.status !== 'ok' && !t.landing && i < 2; i += 1) {
    await new Promise((ok) => setTimeout(ok, RETRY_MS));
    r = await read(t.url);
  }
  return r;
}

const results = await Promise.all(TARGETS.map(readTarget));
const blind = [];
TARGETS.forEach((t, i) => {
  const { status, hash: h } = results[i], before = prev[t.id];
  if (status !== 'ok') {
    const fails = (before?.fails || 0) + 1;
    unreachable.push(`${t.label} (${status}${fails > 1 ? `, ${fails}회 연속` : ''})`);
    // 두 번 연속 못 보면 그 사이 개정을 놓쳤을 수 있다. 직접 확인하라고 알린다.
    if (!t.landing && fails >= 2) blind.push({ key: 'blind:' + t.id, text: `[${t.label}](${t.url})을 ${fails}회 연속 확인하지 못했습니다. 직접 열어 개정 여부를 확인하세요.` });
    next[t.id] = { hash: null, label: t.label, url: t.url, ...before, lastChecked: now, lastStatus: status, fails };
    return;
  }
  if (before && before.hash && before.hash !== h) changed.push(t);
  next[t.id] = { hash: h, lastChecked: now, label: t.label, url: t.url, lastStatus: 'ok' };
});

writeFileSync(SNAP, JSON.stringify(next, null, 2) + '\n');

const material = changed.filter((t) => !t.landing);
const landing = changed.filter((t) => t.landing);
// 수집기가 부르는 data.go.kr 주소가 폐기됐는지 본다. 키 없이도 폐기(코드 12)와 미등록 키(30)는 갈린다.
// 2026-12-14 공동주택 기본정보가 V6 으로 바뀐 뒤 세대수가 매일 0건이었는데 아무도 몰랐다.
export function dataApis() {
  const dir = join(ROOT, '_meta');
  const src = readdirSync(dir).filter((f) => /^(collect_|lib_).*\.py$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const urls = [...src.matchAll(/["'](https:\/\/apis\.data\.go\.kr\/\d+\/\w+\/\w+)["']/g)].map((m) => m[1]);
  // 버전을 여러 개 적어 둔 목록은 첫 번째(지금 쓰는 것)만 본다.
  for (const m of src.matchAll(/^KAPT_\w+_OPS = \["([^"]+)"/gm)) urls.push('https://apis.data.go.kr/1613000/' + m[1]);
  return [...new Set(urls)];
}
const retired = (await Promise.all(dataApis().map(async (url) => {
  try {
    const res = await fetch(url + '?serviceKey=check&_type=json', { signal: AbortSignal.timeout(20000) });
    return (await res.text()).includes('NO_OPENAPI_SERVICE_ERROR') ? url : null;
  } catch { return null; }   // 연결 실패는 폐기가 아니다
}))).filter(Boolean).map((url) => ({ key: 'api:' + url, text: `**수집 API 폐기** — ${url} 이(가) 없어졌습니다. data.go.kr 에서 새 버전을 확인하고 활용신청과 수집기 주소를 바꾸세요.` }));

const { alerts: ruleAlerts, note } = await ruleReport();
const alerts = [...retired, ...ruleAlerts, ...blind];
// 같은 알림을 매주 새로 달지 않도록, 알림 구성이 바뀌었는지 비교할 지문을 본문에 남긴다.
const alertKey = hash(alerts.map((a) => a.key).sort().join('|'));

let md = `## 부동산·세제 규정 점검 (${now.slice(0, 10)})\n\n`;
md += '### 직접 확인할 것\n\n';
md += alerts.length ? alerts.map((a) => `- ${a.text}`).join('\n') + '\n' : '없음.\n';
if (note) md += `\n_${note}_\n`;
md += '\n### 공식 페이지 변경\n\n';
md += material.length
  ? '공식 내용을 확인한 뒤 직접 반영하세요(자동 반영하지 않음).\n\n' + material.map((t) => `- [${t.label}](${t.url})`).join('\n') + '\n'
  : '없음.\n';
if (landing.length) md += `\n_첫 화면만 바뀜(참고): ${landing.map((t) => t.label).join(', ')}_\n`;
if (unreachable.length) md += `\n_확인 불가(네트워크/차단): ${unreachable.join(', ')}_\n`;
md += `\n<!-- alert-key:${alertKey} -->\n`;
console.log(md);

if (process.env.POLICY_REPORT) writeFileSync(process.env.POLICY_REPORT, md);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `changed=${material.length}\nalerts=${alerts.length}\nalert_key=${alertKey}\n`);
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exit(0);
