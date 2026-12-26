#!/usr/bin/env node
// 실거래 조회용 시·도 조각을 화면과 같은 코드로 풀어 원장과 한 건씩 대조한다.
// 준비: (cd _meta && python3 build_tx_shards.py)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = join(ROOT, 'site', 'assets');
const C = createRequire(import.meta.url)(join(A, 'complex.js'));
const json = (p) => JSON.parse(readFileSync(join(A, p), 'utf8'));
const key = (d, region) => [region, d.date, d.area_m2, d.pyeong, d.price, d.floor || 0, d.canceled ? 1 : 0].join('|');

const ledger = json('transactions.json').deals, man = json('tx/manifest.json');
const left = new Map();
for (const d of ledger) { const k = d.apt + '|' + key(d, d.region); left.set(k, (left.get(k) || 0) + 1); }

const errors = [];
let total = 0;
const apts = new Map();
for (const s of man.shards) {
  const shard = json('tx/' + s.file), deals = C.unpackDeals(shard);
  if (deals.length !== s.count || shard.cols.c.reduce((a, b) => a + b, 0) !== shard.t.d.length) errors.push(`${s.name} 건수 ${deals.length} ≠ ${s.count}`);
  total += deals.length;
  for (const d of deals) {
    const n = C.parseId(d.apt.id).n, k = n + '|' + key(d, d.apt.region), c = left.get(k);
    if (!c) { if (errors.length < 10) errors.push('원장에 없는 거래 ' + k); } else if (c === 1) left.delete(k); else left.set(k, c - 1);
    apts.set(d.apt.id, d.apt);
  }
}
if (left.size) errors.push(`조각에서 빠진 거래 ${left.size}종: ${[...left.keys()].slice(0, 3).join(' / ')}`);
if (total !== man.total) errors.push(`합계 ${total} ≠ ${man.total}`);
const placed = [...apts.values()].filter((a) => a.lat).length, share = placed / apts.size;
if (share < 0.95) errors.push(`지도에 나오는 단지 ${(share * 100).toFixed(1)}%`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`통과: 거래 ${total.toLocaleString()}건 전부 일치 · 단지 ${apts.size.toLocaleString()}곳 중 지도 표시 ${placed.toLocaleString()}곳(${(share * 100).toFixed(1)}%)`);
