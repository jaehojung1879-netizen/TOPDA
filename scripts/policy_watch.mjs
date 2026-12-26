#!/usr/bin/env node
// 외국인 대출·부동산 정책 페이지 변경 감지(알림 수준). 순수 Node(전역 fetch, Node 18+).
// 각 대상 페이지를 받아 텍스트를 정규화·해시하여 이전 스냅샷과 비교한다.
// 변경 감지 시 콘솔/GITHUB_OUTPUT 로 알리고 스냅샷을 갱신한다(자동 덮어쓰기 금지 — 콘텐츠는 사람이 반영).
// 네트워크 차단·오류에 관대: 실패한 대상은 'unreachable' 로 기록하고 계속 진행.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ruleReport } from './check_rule_expiry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAP_DIR = join(ROOT, '_meta', 'policy-snapshots');
const SNAP = join(SNAP_DIR, 'snapshots.json');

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

for (const t of TARGETS) {
  let h = null, status = 'ok';
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 20000);
    const res = await fetch(t.url, { signal: ctrl.signal, headers: { 'user-agent': 'topda-policy-watch/1.0' } });
    clearTimeout(to);
    if (!res.ok) { status = 'http-' + res.status; }
    else { h = hash(normalize(await res.text())); }
  } catch (e) { status = 'unreachable'; }

  const before = prev[t.id];
  if (status !== 'ok' || !h) {
    unreachable.push(t.label + ' (' + status + ')');
    next[t.id] = before || { hash: null, lastChecked: now, label: t.label, url: t.url };
    next[t.id].lastChecked = now;
    next[t.id].lastStatus = status;
    continue;
  }
  if (before && before.hash && before.hash !== h) changed.push(t);
  next[t.id] = { hash: h, lastChecked: now, label: t.label, url: t.url, lastStatus: 'ok' };
}

writeFileSync(SNAP, JSON.stringify(next, null, 2) + '\n');

const material = changed.filter((t) => !t.landing);
const landing = changed.filter((t) => t.landing);
const { alerts, note } = await ruleReport();
// 같은 알림을 매주 새로 달지 않도록, 알림 구성이 바뀌었는지 비교할 지문을 본문에 남긴다.
const alertKey = hash(alerts.map((a) => a.key).sort().join('|'));

let md = `## 부동산·세제 규정 점검 (${now.slice(0, 10)})\n\n`;
md += '### rates.js 에서 손볼 곳\n\n';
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
