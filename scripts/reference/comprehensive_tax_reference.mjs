/*
 * 주택분 종합부동산세(개인) — 법령 기준 독립 Reference Formula
 * ⚠ app.js calcComprehensiveTax 와 코드를 공유하지 않는다. 산식은 「과표 × 세율 − 누진공제」로
 *   production(구간별 적산)과 일부러 다르게 쓴다.
 * 근거: 종합부동산세법 제7·8·9조, 개정법 법률 제22153호(2026.12.22), 국회예산정책처 2026.12.8 [표 2]
 * 재산세 공제·세부담 상한·세액공제는 production 과 같이 다루지 않는다.
 */
const EOK = 100000000;
const TABLES = {
  // [구간 상한(억), 세율, 누진공제(원)]
  g2026: [[3, .005, 0], [6, .007, 600000], [12, .010, 2400000], [25, .013, 6000000], [50, .015, 11000000], [94, .020, 36000000], [Infinity, .027, 101800000]],
  h2026: [[3, .005, 0], [6, .007, 600000], [12, .010, 2400000], [25, .020, 14400000], [50, .030, 39400000], [94, .040, 89400000], [Infinity, .050, 183400000]],
  g2027: [[3, .005, 0], [6, .007, 600000], [12, .013, 4200000], [25, .015, 6600000], [50, .020, 19100000], [94, .027, 54100000], [Infinity, .035, 129300000]],
  h2027: [[3, .005, 0], [6, .007, 600000], [12, .013, 4200000], [25, .020, 12600000], [50, .030, 37600000], [94, .040, 87600000], [Infinity, .050, 181600000]],
};
export function referenceComprehensiveTax({ officialPrice, homes, regulated = false, resides = true, taxYear }) {
  const one = homes === 1;
  let liable, deduct, ratio, table;
  if (taxYear <= 2026) {
    liable = deduct = (one ? 12 : 9) * EOK; ratio = 0.60;
    table = homes >= 3 ? TABLES.h2026 : TABLES.g2026;
  } else {
    liable = (one ? 14 : 9) * EOK;
    deduct = one ? (resides ? 14 : 12) * EOK : (resides ? 9 : 4) * EOK;
    ratio = taxYear >= 2028 && !one && (homes >= 3 || regulated) ? 0.80 : 0.70;
    table = taxYear >= 2028 || homes >= 3 ? TABLES.h2027 : TABLES.g2027;
  }
  if (officialPrice <= liable) return { applies: false, total: 0 };
  const base = (officialPrice - deduct) * ratio;
  const [, rate, ded] = table.find(([upTo]) => base <= upTo * EOK);
  const main = base * rate - ded;
  return { applies: true, base, main, total: main * 1.2 };
}
