/*
 * 톺다 — 맞춤 내집 찾기 점수 엔진 (score.js)
 * ------------------------------------------------------------------
 *  1) 입력한 조건으로 필터링 (입력하지 않은 조건은 무시)
 *  2) 단지별 종합점수(0~100): 교통 28 · 학군 20 · 단지 22 · 생활 12 · 가격 흐름 10 · 거래 8
 *     전세로 찾을 때(filters.lease)는 가격 흐름·거래 대신 보증금 안전을 본다: 교통 30 · 학군 18 · 단지 20 · 생활 16 · 보증금 안전 16
 *  3) 조건 대비 가격: 같은 시·군·구에서 연식·세대수·역·학군·학원·공원이 비슷할 때의 시세와 비교(점수와 별개)
 * 곡선은 단지 15,570곳의 실거래가 회귀에서 가져왔다. 근거와 한계는 docs/finder-score-2026-12-27.md.
 * 맞춤 찾기와 단지 리포트가 같은 함수를 쓴다. 브라우저(window.TopdaScore)와 Node 양쪽에서 돈다.
 */
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  if (root) root.TopdaScore = lib;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 가격 단위: 만원 (예: 195000 = 19.5억). 예산 입력은 억 단위로 받아 만원으로 변환.
  const WEIGHTS = { transit: 28, school: 20, complex: 22, living: 12, trend: 10, deal: 8 };
  const LEASE_WEIGHTS = { transit: 30, school: 18, complex: 20, living: 16, safety: 16 };
  const AREA_NAMES = { transit: '교통', school: '학군', complex: '단지', living: '생활', trend: '가격 흐름', deal: '거래', safety: '보증금 안전' };
  // 가장 중요하게 보는 영역은 45로 올리고 나머지는 원래 비율대로 줄인다.
  const PRIORITY_WEIGHT = 45;
  // 자료가 없는 항목은 빼지 않고 40점으로 둔다. 빼고 나누면 자료가 적은 단지가 유리해진다.
  const UNKNOWN = 40;

  // 전용면적(㎡) → 평형 밴드
  const AREA_BANDS = [
    { key: 'small', label: '소형(~60㎡)', min: 0, max: 60 },
    { key: 'medium-small', label: '국민평형(60~85㎡)', min: 60, max: 85 },
    { key: 'medium', label: '중형(85~102㎡)', min: 85, max: 102 },
    { key: 'large', label: '대형(102㎡~)', min: 102, max: Infinity },
  ];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const nowYear = () => new Date().getFullYear();
  // [[x, y], …] 사이를 직선으로 잇는다. 양 끝 밖은 끝값.
  function curve(points, x) {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i += 1) {
      if (x <= points[i][0]) {
        const [a, p] = points[i - 1], [b, q] = points[i];
        return p + (q - p) * (x - a) / (b - a);
      }
    }
    return points[points.length - 1][1];
  }

  // 경계는 '이하'다. 국민주택규모가 85㎡ 이하이고, 원장은 84.97㎡를 85.0으로 준다.
  function bandOf(areaM2) {
    const b = AREA_BANDS.find((x) => areaM2 > x.min && areaM2 <= x.max);
    return b ? b.key : 'medium-small';
  }

  // ── 개별 항목 점수 (0~100). 데이터가 없으면 null → 가중치에서 제외 ──

  // 역까지 직선거리. 500m 까지는 가격 차이가 거의 없고 그 뒤로 빠르게 준다.
  const SUBWAY = [[200, 100], [350, 92], [500, 86], [700, 70], [900, 52], [1100, 34], [1300, 22], [1500, 8]];
  function scoreSubway(distM) { return distM == null ? null : curve(SUBWAY, distM); }

  // 업무지구 접근. 고른 곳이 있으면 그곳까지, 없으면 네 곳을 가중 평균한다. 수도권 밖은 그 도시의 중심까지 본다.
  const HUB_WEIGHTS = { '강남': 0.4, '광화문': 0.25, '판교': 0.2, '여의도': 0.15 };
  const ACCESS = [[20, 100], [30, 88], [40, 72], [55, 48], [75, 22], [100, 0]];
  // 지방은 도시가 작아 눈금을 따로 쓴다. [이름, 경도, 위도]
  const CENTERS = { '부산': ['서면', 129.0593, 35.1578], '대구': ['반월당', 128.5934, 35.8656], '대전': ['둔산', 127.3848, 36.3515], '울산': ['삼산', 129.338, 35.5385], '세종': ['정부세종청사', 127.265, 36.504] };
  const CITY = [[12, 100], [18, 84], [26, 62], [38, 34], [60, 0]];
  function minutesTo(lng, lat, hx, hy) {
    const rad = Math.PI / 180, a = Math.sin((hy - lat) * rad / 2) ** 2 + Math.cos(lat * rad) * Math.cos(hy * rad) * Math.sin((hx - lng) * rad / 2) ** 2;
    return Math.round(8 + 2 * 6371 * Math.asin(Math.sqrt(a)) / 26 * 60);
  }
  function cityCenter(apt) {
    const c = CENTERS[(apt.region_key || '').split(' ')[0]];
    return c && apt.lat != null ? { name: c[0], minutes: minutesTo(apt.lng, apt.lat, c[1], c[2]) } : null;
  }
  function accessMinutes(commute, hub) {
    if (!commute) return null;
    if (hub) return commute[hub] == null ? null : commute[hub];
    let sum = 0, w = 0;
    Object.keys(HUB_WEIGHTS).forEach((h) => { if (commute[h] != null) { sum += HUB_WEIGHTS[h] * commute[h]; w += HUB_WEIGHTS[h]; } });
    return w ? sum / w : null;
  }
  function scoreAccess(commute, hub) { const m = accessMinutes(commute, hub); return m == null ? null : curve(ACCESS, m); }

  // 초등학교 통학거리. 350m 안에서는 더 가까워도 값이 다르지 않다.
  const WALK = [[350, 100], [500, 88], [700, 65], [900, 40], [1200, 10], [1500, 0]];
  function scoreSchool(distM) { return distM == null ? null : curve(WALK, distM); }

  // 학군 수요 지수(1~100, _meta/lib_school.py). 상위 25% 안에서 차이가 커진다.
  const DEMAND = [[1, 15], [25, 27], [50, 40], [75, 58], [90, 80], [100, 100]];
  function scoreDemand(index) { return index ? curve(DEMAND, index) : null; }

  // 1km 안 입시·외국어 학원 수. 200곳을 넘는 학원가에서 가격 차이가 다시 커진다.
  const ACADEMY = [[0, 0], [10, 15], [25, 35], [50, 50], [95, 60], [155, 70], [260, 84], [450, 100]];
  function scoreAcademy(n) { return n == null ? null : curve(ACADEMY, n); }

  // 생활. 의원·약국은 500m 안 25곳까지, 공원은 1만㎡ 이상인 곳만 본다. 유흥은 가게 가운데 주점·노래방·모텔의 비중(%).
  const CARE = [[0, 0], [3, 20], [10, 50], [25, 78], [50, 95], [80, 100]];
  const PARK = [[300, 100], [450, 82], [600, 60], [800, 30], [1000, 15], [1500, 0]];
  const NIGHT = [[0, 100], [3, 85], [6, 65], [10, 45], [15, 32], [20, 18], [30, 0]];
  function scoreCare(n) { return n == null ? null : curve(CARE, n); }
  function scorePark(m) { return m == null ? null : curve(PARK, m); }
  function scoreNight(pct) { return pct == null ? null : curve(NIGHT, pct); }

  // 보증금 안전. 보증금 ÷ 매매 시세(%). 꺾이는 곳은 HUG 보증료 구간(70·80%)과 가입 한도(90%)다.
  const SAFETY = [[40, 100], [60, 88], [70, 70], [80, 42], [90, 12], [100, 0]];
  function scoreSafety(ratio) { return ratio == null ? null : curve(SAFETY, ratio); }

  // 세대수. 500세대까지 가파르고 1,500세대부터 완만하다.
  const SCALE = [[30, 0], [75, 20], [150, 37], [250, 51], [400, 65], [600, 78], [850, 83], [1250, 88], [1750, 92], [2500, 97], [3500, 100]];
  function scoreScale(households) { return households ? curve(SCALE, households) : null; }

  // 준공 뒤 햇수. 30년이 넘으면 더 내리지 않는다. 재건축 기대는 점수에 넣지 않는다.
  const AGE = [[2, 100], [4, 93], [8, 78], [13, 55], [18, 40], [23, 26], [28, 18], [33, 12]];
  function scoreAge(builtYear, y) { return builtYear ? curve(AGE, (y || nowYear()) - builtYear) : null; }

  // 가격 흐름 자료: 오래된 달부터 12칸, 거래가 없는 달은 0. 빈 달을 붙여 세면 드문 거래의 연율이 부풀려진다.
  function points(history) {
    return (Array.isArray(history) ? history : []).map((v, i) => [i, v]).filter((p) => typeof p[1] === 'number' && p[1] > 0);
  }
  // 면적별 1년 시세를 1로 놓은 월평균의 연 변화율(직선 회귀). 거래한 달이 3개월 미만이거나 6개월 안에 몰려 있으면 null.
  function annualTrend(history) {
    const p = points(history), n = p.length;
    if (n < 3 || p[n - 1][0] - p[0][0] < 5) return null;
    const mx = p.reduce((a, b) => a + b[0], 0) / n, my = p.reduce((a, b) => a + b[1], 0) / n;
    let sxy = 0, sxx = 0;
    p.forEach(([x, v]) => { sxy += (x - mx) * (v - my); sxx += (x - mx) ** 2; });
    return sxy / sxx * 12 / my;
  }
  // 같은 시·군·구 중간값보다 얼마나 더 올랐나. 거래한 달이 적을수록 0 쪽으로 당긴다.
  function relativeTrend(apt) {
    const own = annualTrend(apt.price_history);
    if (own == null || apt._trendBase == null) return null;
    const n = points(apt.price_history).length;
    return (own - apt._trendBase) * n / (n + 3);
  }
  function scoreMomentum(apt) { const r = relativeTrend(apt); return r == null ? null : clamp(50 + r * 300, 0, 100); }

  // 가격 안정: 추세를 뺀 뒤 남는 들쭉날쭉함. 꾸준히 오른 것을 불안정으로 보지 않는다.
  function scoreStability(history) {
    const p = points(history), n = p.length;
    if (n < 4) return null;
    const mx = p.reduce((a, b) => a + b[0], 0) / n, my = p.reduce((a, b) => a + b[1], 0) / n;
    let sxy = 0, sxx = 0;
    p.forEach(([x, v]) => { sxy += (x - mx) * (v - my); sxx += (x - mx) ** 2; });
    const b = sxy / sxx, sd = Math.sqrt(p.reduce((a, [x, v]) => a + (v - my - b * (x - mx)) ** 2, 0) / (n - 2));
    return clamp(100 - sd / my * 600, 0, 100);
  }

  // 거래: 최근 6개월 건수와 회전율(세대수 대비)을 반씩. 건수만 보면 세대수를 두 번 세게 된다.
  const COUNT = [[0, 0], [1, 22], [3, 45], [6, 64], [12, 84], [25, 100]];
  const TURNOVER = [[0, 0], [1.5, 40], [3, 60], [5, 80], [9, 100]];
  // 한 대지를 나눈 단지는 거래도 그 단지 것만 모이므로 전체가 아니라 그 단지 세대수로 나눈다.
  function turnover(apt) { return (apt.recent_tx_count || 0) * 2 / (apt.own_households || apt.households) * 100; }
  function scoreLiquidity(apt) {
    if (apt.recent_tx_count == null) return null;
    const count = curve(COUNT, apt.recent_tx_count);
    return apt.households ? (count + curve(TURNOVER, turnover(apt))) / 2 : count;
  }

  // ── 조건 대비 가격 ──
  // 실거래가 회귀 계수(로그). 같은 시·군·구 안에서 조건 하나가 다를 때 ㎡당 시세가 얼마나 다른가.
  // 지방은 새 아파트와 헌 아파트의 차이가 수도권의 두 배 가까이 커서 따로 잰다.
  const AGE_X = [1, 4, 8, 13, 18, 23, 28, 33, 38, 45], SCALE_X = [30, 75, 150, 250, 400, 600, 850, 1250, 1750, 2500, 3500];
  const AREA_X = [35, 50, 67, 80, 94, 118, 150], SUBWAY_X = [150, 275, 425, 600, 800, 1000, 1200, 1400, 1600], SCHOOL_X = [5, 18, 38, 63, 83, 96];
  const ACADEMY_X = [8, 25, 52, 95, 155, 260, 450], PARK_X = [50, 200, 450, 800, 1200], NIGHT_X = [1, 4.5, 8, 12, 17, 25];
  const zip = (xs, ys) => xs.map((x, i) => [x, ys[i]]);
  const HEDONIC = {
    metro: {
      area: zip(AREA_X, [-0.244, -0.008, -0.029, 0, -0.018, -0.052, -0.09]),
      age: zip(AGE_X, [0, -0.067, -0.158, -0.299, -0.404, -0.517, -0.563, -0.595, -0.574, -0.519]),
      scale: zip(SCALE_X, [-0.502, -0.343, -0.216, -0.108, 0, 0.086, 0.116, 0.15, 0.192, 0.216, 0.246]),
      subway: zip(SUBWAY_X, [0.244, 0.227, 0.216, 0.169, 0.116, 0.068, 0.034, 0.029, 0]),
      school: zip(SCHOOL_X, [0.014, -0.004, 0, 0.004, 0.017, 0.043]),
      academy: zip(ACADEMY_X, [-0.165, -0.061, 0, 0.024, 0.065, 0.142, 0.268]),
      park: zip(PARK_X, [0.022, 0.029, 0.023, 0, 0]),
      night: zip(NIGHT_X, [0.037, 0, -0.037, -0.054, -0.077, -0.106]),
    },
    local: {
      area: zip(AREA_X, [-0.367, -0.156, -0.101, 0, 0.038, 0.093, 0.214]),
      age: zip(AGE_X, [0, -0.053, -0.315, -0.491, -0.589, -0.77, -0.893, -1.043, -0.929, -0.596]),
      scale: zip(SCALE_X, [-0.464, -0.323, -0.219, -0.123, 0, 0.055, 0.121, 0.158, 0.114, 0.256, 0.327]),
      subway: zip(SUBWAY_X, [0.246, 0.22, 0.204, 0.118, 0.07, 0.028, 0.093, -0.031, 0]),
      school: zip(SCHOOL_X, [-0.072, -0.031, 0, 0.052, 0.108, 0.261]),
      academy: zip(ACADEMY_X, [-0.139, -0.083, 0, 0.062, 0.123, 0.205, 0.543]),
      park: zip(PARK_X, [0.125, 0.104, 0.074, 0.024, 0]),
      night: zip(NIGHT_X, [0.018, 0, -0.035, -0.005, -0.016, -0.04]),
    },
  };
  const VALUE_BAND = 0.3;      // 교차검증 중앙오차가 수도권 16%, 지방 20%라 이보다 좁은 차이는 말하지 않는다
  const VALUE_MIN_PEERS = 20, VALUE_MIN_MONTHS = 3; // 1년에 석 달 이상 거래된 단지만
  const VALUE_FLOOR = -0.5;    // 절반보다 싼 값은 지분 거래나 세대수·연식 자료 오류일 때가 많아 말하지 않는다
  // 조건을 모두 아는 단지만. 84㎡에 가까운 면적의 시세를 쓴다.
  function valueUnit(units) { return units && units.length ? units.slice().sort((a, b) => Math.abs(a.area_m2 - 84) - Math.abs(b.area_m2 - 84))[0] : null; }
  function residual(apt, y) {
    const u = valueUnit(apt.units);
    if (!u || points(apt.price_history).length < VALUE_MIN_MONTHS || !apt.built_year || !apt.households || apt.lat == null || !apt.school || !apt.around) return null;
    const H = HEDONIC[/^(서울|경기|인천)/.test(apt.region_key) ? 'metro' : 'local'];
    return Math.log(u.recent_price / u.area_m2) - curve(H.area, u.area_m2) - curve(H.age, y - apt.built_year)
      - curve(H.scale, apt.households) - curve(H.subway, apt.subway ? apt.subway.distance_m : 1600) - curve(H.school, apt.school.index)
      - curve(H.academy, apt.around.academy) - curve(H.park, apt.around.park_m) - curve(H.night, apt.around.night);
  }
  function middle(list) {
    const a = list.slice().sort((p, q) => p - q), h = a.length >> 1;
    return a.length ? (a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2) : null;
  }
  // 시·군·구 안의 기준(가격 흐름 중간값, 조건 보정 시세 중간값)을 단지마다 붙인다. 점수를 매기기 전에 한 번 부른다.
  function calibrate(apts, y) {
    y = y || nowYear();
    const by = {};
    apts.forEach((a) => { (by[a.region_key] = by[a.region_key] || []).push(a); });
    Object.keys(by).forEach((k) => {
      const trends = by[k].map((a) => annualTrend(a.price_history)).filter((v) => v != null);
      const base = trends.length >= 10 ? middle(trends) : null;
      const res = by[k].map((a) => residual(a, y)), known = res.filter((v) => v != null);
      // 반값 아래는 자료 오류일 가능성이 커서 판정에서 뺀다. 가운데도 그것을 뺀 단지들로 잡아야
      // 남은 단지가 모두 조금씩 비싼 것처럼 보이지 않는다.
      const first = known.length >= VALUE_MIN_PEERS ? middle(known) : null;
      const mid = first == null ? null : middle(known.filter((v) => Math.exp(v - first) - 1 >= VALUE_FLOOR));
      by[k].forEach((a, i) => {
        a._trendBase = base;
        const gap = mid == null || res[i] == null ? null : Math.exp(res[i] - mid) - 1;
        a.value = gap == null || gap < VALUE_FLOOR ? null : { gap, area: valueUnit(a.units).area_m2, peers: known.length };
      });
    });
    return apts;
  }
  function valueBand(value) { return !value ? null : value.gap >= VALUE_BAND ? 'high' : value.gap <= -VALUE_BAND ? 'low' : 'mid'; }

  // area_type 밴드에 해당하는 평형들 (지정 없으면 전체)
  function candidateUnits(apt, areaType) {
    const units = apt.units || [];
    if (!areaType || areaType === 'all') return units.slice();
    return units.filter((u) => bandOf(u.area_m2) === areaType);
  }

  // 대표 평형: 예산이 있으면 예산 이내 평형 중, 국민평형(84㎡)에 가장 가까운 것.
  function representativeUnit(units, budgetManwon) {
    if (!units.length) return null;
    let pool = units;
    if (budgetManwon) {
      const within = units.filter((u) => u.recent_price <= budgetManwon);
      if (within.length) pool = within;
    }
    return pool.slice().sort((a, b) =>
      Math.abs(a.area_m2 - 84) - Math.abs(b.area_m2 - 84) || a.recent_price - b.recent_price
    )[0];
  }

  function walkMin(distM) { return Math.max(1, Math.round(distM / 80)); } // ≈80m/분

  const FILTER_LABELS = {
    budget_max: '예산', region: '지역', area_type: '평형', max_age_years: '연식',
    subway_distance_max: '역거리', elementary_distance_max: '초등학교 거리', min_households: '세대수',
    school_top: '학군 수요', academy_min: '학원 수', park_distance_max: '공원 거리', commute: '통근시간', parking_min: '주차', jeonse_ratio_max: '전세가율',
  };

  // ── 통과하지 못한 필터 목록 (입력한 조건만 검사) ──
  // 정책: 단지에 해당 데이터가 '없는' 경우는 fail로 보지 않는다(관대 모드).
  // 실거래 자료에만 등장하는 단지(좌표/세대수/역/학교 정보 없음)도 검색·점수 산정에서
  // 자동으로 누락되지 않고 결과에 노출된다.
  function failedFilters(apt, f, y) {
    const fails = [];
    if (f.region && f.region !== 'all') {
      if (!(apt.region_key === f.region || (apt.region || '').includes(f.region))) fails.push('region');
    }
    const cand = candidateUnits(apt, f.area_type);
    if (f.area_type && f.area_type !== 'all' && cand.length === 0) fails.push('area_type');
    if (f.budget_max) {
      const prices = cand.length ? cand : (apt.units || []);
      if (prices.length) {
        const minP = Math.min.apply(null, prices.map((u) => u.recent_price));
        if (!(minP <= f.budget_max)) fails.push('budget_max');
      }
    }
    // 연식/거리/세대수/통근/주차/전세가율: 데이터가 '있는데' 조건 미달인 경우만 fail.
    // 데이터가 비어 있으면 해당 단지는 그 조건을 무시하고 결과에 포함시킨다.
    if (f.max_age_years && apt.built_year && (y - apt.built_year) > f.max_age_years) fails.push('max_age_years');
    if (f.subway_distance_max && apt.subway && apt.subway.distance_m != null && apt.subway.distance_m > f.subway_distance_max) fails.push('subway_distance_max');
    if (f.elementary_distance_max && apt.elementary && apt.elementary.distance_m != null && apt.elementary.distance_m > f.elementary_distance_max) fails.push('elementary_distance_max');
    if (f.school_top && apt.school && 100 - apt.school.index >= f.school_top) fails.push('school_top');
    if (f.academy_min && apt.around && apt.around.academy < f.academy_min) fails.push('academy_min');
    if (f.park_distance_max && apt.around && apt.around.park_m > f.park_distance_max) fails.push('park_distance_max');
    if (f.min_households && apt.households && apt.households < f.min_households) fails.push('min_households');
    if (f.commute_hub && f.commute_max) {
      const c = apt.commute && apt.commute[f.commute_hub];
      if (c != null && c > f.commute_max) fails.push('commute');
    }
    if (f.parking_min && apt.parking_per_household != null && apt.parking_per_household < f.parking_min) fails.push('parking_min');
    if (f.jeonse_ratio_max && apt.jeonse_ratio != null && apt.jeonse_ratio > f.jeonse_ratio_max) fails.push('jeonse_ratio_max');
    return fails;
  }

  // 입력한 조건 가운데 이 단지에는 자료가 없어 맞는지 확인할 수 없는 것.
  // failedFilters 는 자료가 없으면 통과시키므로, 이 목록이 비어 있어야 '조건에 맞는 단지'다.
  function unverifiedFilters(apt, f) {
    const no = [];
    if (f.max_age_years && !apt.built_year) no.push('max_age_years');
    if (f.subway_distance_max && !(apt.subway && apt.subway.distance_m != null)) no.push('subway_distance_max');
    if (f.elementary_distance_max && !(apt.elementary && apt.elementary.distance_m != null)) no.push('elementary_distance_max');
    if (f.school_top && !apt.school) no.push('school_top');
    if (f.academy_min && !apt.around) no.push('academy_min');
    if (f.park_distance_max && !apt.around) no.push('park_distance_max');
    if (f.min_households && !apt.households) no.push('min_households');
    if (f.commute_hub && f.commute_max && !(apt.commute && apt.commute[f.commute_hub] != null)) no.push('commute');
    if (f.parking_min && apt.parking_per_household == null) no.push('parking_min');
    if (f.jeonse_ratio_max && apt.jeonse_ratio == null) no.push('jeonse_ratio_max');
    return no;
  }

  // 업무지구까지 통근시간 추정(분). 직선거리를 시속 26km로 환산하고 8분을 더한다.
  // 수도권 밖은 null. _meta/collect_apartments.py 의 estimate_commute 와 같은 식이다.
  const HUBS = { '강남': [127.0276, 37.4979], '판교': [127.1112, 37.3947], '여의도': [126.9244, 37.5215], '광화문': [126.9769, 37.5707] };
  function estimateCommute(lng, lat) {
    if (!(lat >= 36.8 && lat <= 38.3 && lng >= 126.3 && lng <= 127.6)) return null;
    const out = {};
    Object.keys(HUBS).forEach((h) => { out[h] = minutesTo(lng, lat, HUBS[h][0], HUBS[h][1]); });
    return out;
  }

  // ── 필터 통과 여부 (입력한 조건만 검사) ──
  function passesFilters(apt, f, y) {
    return failedFilters(apt, f, y).length === 0;
  }

  function weightsFor(priority, lease) {
    const base = lease ? LEASE_WEIGHTS : WEIGHTS;
    if (!base[priority]) return Object.assign({}, base);
    const w = {}, rest = (100 - PRIORITY_WEIGHT) / (100 - base[priority]);
    Object.keys(base).forEach((k) => { w[k] = k === priority ? PRIORITY_WEIGHT : base[k] * rest; });
    return w;
  }

  // 영역 = [항목, 비중] 의 가중 평균. 자료가 없는 항목은 UNKNOWN 으로 두고 missing 에 적는다.
  // unit: 전세로 찾을 때 고른 면적({ ratio }). 보증금 안전만 이 값을 쓴다.
  function areas(apt, f, y, unit) {
    const city = cityCenter(apt), near = apt.around || {};
    const sub = {
      // 좌표가 있는데 역이 없으면 1.5km 안에서 찾지 못한 것이다(수집 반경).
      subway: apt.subway ? scoreSubway(apt.subway.distance_m) : apt.lat != null ? 0 : null,
      access: city ? curve(CITY, city.minutes) : scoreAccess(apt.commute, f.commute_hub),
      demand: scoreDemand(apt.school && apt.school.index),
      school: apt.elementary ? scoreSchool(apt.elementary.distance_m) : null,
      academy: scoreAcademy(near.academy), care: scoreCare(near.care), park: scorePark(near.park_m), night: scoreNight(near.night),
      scale: scoreScale(apt.households), age: scoreAge(apt.built_year, y),
      appreciation: scoreMomentum(apt), stability: scoreStability(apt.price_history),
      liquidity: scoreLiquidity(apt),
    };
    // 지역보다 크게 낮은 전세는 임대주택이나 가족 간 계약일 수 있어 안전한 것으로 치지 않는다.
    if (f.lease) sub.safety = scoreSafety(unit && !unit.low ? unit.ratio : null);
    const PARTS = {
      transit: [['access', 0.55], ['subway', 0.45]],
      school: [['demand', 0.5], ['academy', 0.35], ['school', 0.15]], complex: [['scale', 0.55], ['age', 0.45]],
      living: [['care', 0.35], ['park', 0.35], ['night', 0.3]],
      trend: [['appreciation', 0.7], ['stability', 0.3]], deal: [['liquidity', 1]], safety: [['safety', 1]],
    };
    const score = {}, missing = [];
    Object.keys(f.lease ? LEASE_WEIGHTS : WEIGHTS).forEach((k) => {
      score[k] = PARTS[k].reduce((t, [p, w]) => t + w * (sub[p] == null ? UNKNOWN : sub[p]), 0);
      if (PARTS[k].reduce((t, [p, w]) => t + (sub[p] == null ? w : 0), 0) >= 0.5) missing.push(k);
    });
    return { sub, score, missing };
  }

  // ── 단지 평가: 종합점수 + 항목점수 + 추천 이유 ──
  function evaluate(apt, f, y) {
    y = y || nowYear();
    const cand = candidateUnits(apt, f.area_type);
    const rep = representativeUnit(cand.length ? cand : (apt.units || []), f.budget_max);
    const price = rep ? rep.recent_price : null;

    const area = areas(apt, f, y, rep);
    const sub = area.sub, weights = weightsFor(f.priority, f.lease);
    let total = 0;
    Object.keys(weights).forEach((k) => { total += weights[k] / 100 * area.score[k]; });

    // 추천 이유: 강점 위주 (점수 높은 항목 우선) 최대 3개
    // 각 이유에 구조화 데이터(d)를 함께 담아, 다국어 페이지가 한국어 문자열(t) 대신
    // key+파라미터로 현지어 문구를 조립할 수 있게 한다(한국어 출력은 t 그대로 사용 → 불변).
    const reasons = [];
    if (sub.subway != null && apt.subway && apt.subway.distance_m <= 600)
      reasons.push({ t: `${apt.subway.station} 도보 약 ${walkMin(apt.subway.distance_m)}분`, s: sub.subway,
        d: { key: 'subway', station: apt.subway.station, min: walkMin(apt.subway.distance_m) } });
    if (sub.school != null && apt.elementary.distance_m <= 600)
      reasons.push({ t: `${apt.elementary.name} ${apt.elementary.distance_m}m${apt.elementary.in_zone ? ' 배정' : ''}`, s: sub.school,
        d: { key: 'school', name: apt.elementary.name, dist: apt.elementary.distance_m, inZone: !!apt.elementary.in_zone } });
    if (apt.households >= 1500)
      reasons.push({ t: `${apt.households.toLocaleString()}세대 대단지`, s: sub.scale,
        d: { key: 'scale', households: apt.households } });
    if ((y - apt.built_year) <= 7)
      reasons.push({ t: `준공 ${apt.built_year}년 신축급`, s: sub.age,
        d: { key: 'age', year: apt.built_year } });
    if (!f.lease && sub.appreciation >= 68)
      reasons.push({ t: `지역보다 더 오름`, s: sub.appreciation, d: { key: 'momentum' } });
    if (!f.lease && sub.stability >= 80)
      reasons.push({ t: `실거래가 안정적`, s: sub.stability, d: { key: 'stability' } });
    if (f.commute_hub && apt.commute && apt.commute[f.commute_hub] != null && apt.commute[f.commute_hub] <= 30)
      reasons.push({ t: `${f.commute_hub} ${apt.commute[f.commute_hub]}분`, s: 100 - apt.commute[f.commute_hub],
        d: { key: 'commute', hub: f.commute_hub, min: apt.commute[f.commute_hub] } });
    if (apt.parking_per_household != null && apt.parking_per_household >= 1.3)
      reasons.push({ t: `🅿 세대당 ${apt.parking_per_household.toFixed(2)}대`, s: 80,
        d: { key: 'parking', per: apt.parking_per_household } });

    reasons.sort((a, b) => b.s - a.s);
    const top = reasons.slice(0, 3);
    let reasonTexts = top.map((r) => r.t);
    let reasonData = top.map((r) => r.d);
    let bestKey = null;
    if (!reasonTexts.length) {
      // 강점이 뚜렷하지 않으면 최고 점수 항목으로 한 줄
      const labels = { appreciation: '최근 가격 흐름', subway: '교통', demand: '학군 수요', access: '업무지구 접근', liquidity: '거래', school: '통학거리', stability: '실거래 안정', academy: '학원', care: '의원·약국', park: '공원', night: '주거 환경', safety: '보증금 안전', scale: '단지 규모', age: '연식' };
      const best = Object.keys(sub).filter((k) => sub[k] != null).sort((a, b) => sub[b] - sub[a])[0];
      if (best) { reasonTexts = [`${labels[best]} 항목이 가장 우수`]; bestKey = best; }
    }

    return {
      apt, rep, price,
      total: Math.round(total * 10) / 10,
      areas: area.score, missing: area.missing, sub, reasons: reasonTexts, reasonData, bestKey,
      ageYears: y - apt.built_year,
    };
  }

  // 상위 몇 %인지. 지수 100이 상위 1%다.
  function topPct(index) { return Math.max(1, 101 - index); }
  // 화면에 적는 근거. [{ key, name, score, weight, lines, missing }]. school.detail 이 있으면 학교 이름과 학생 수까지 적는다.
  // unit 은 전세로 찾을 때 고른 면적({ ratio, sale, guard: { text } }).
  function explain(apt, f, y, unit) {
    f = f || {}; y = y || nowYear();
    const a = areas(apt, f, y, unit), w = weightsFor(f.priority, f.lease), city = cityCenter(apt), m = accessMinutes(apt.commute, f.commute_hub), n = (v) => v.toLocaleString('ko-KR');
    const near = apt.around, at = near && near.detail, far = (m) => (m ? `직선 ${n(m)}m` : '바로 옆');
    const d = apt.school && apt.school.detail, rel = relativeTrend(apt), own = annualTrend(apt.price_history), pct = (v) => (Math.abs(v * 100) < 0.05 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1)) + '%';
    const LINES = {
      transit: [
        apt.subway ? `${apt.subway.station} 직선 ${n(apt.subway.distance_m)}m` : apt.lat != null ? '1.5km 안에 역 없음' : '위치 자료 없음',
        city ? `${city.name}까지 약 ${city.minutes}분(추정)` : m == null ? null : f.commute_hub ? `${f.commute_hub}까지 약 ${m}분(추정)` : `강남·광화문·판교·여의도까지 평균 약 ${Math.round(m)}분(추정)`,
      ],
      school: [
        apt.school ? `학군 수요 상위 ${topPct(apt.school.index)}%` : '학군 수요 자료 없음',
        near ? `1km 안 입시·외국어 학원 ${n(near.academy)}곳` : null,
        d ? `${d.e[0]} 1학년 ${n(d.e[2])}명, 6학년 ${n(d.e[3])}명${d.e[4] > 0 ? ` · 해마다 재학생의 ${d.e[4]}% 이상 순전입` : d.e[4] < 0 ? ' · 순전출한 해가 있음' : ''}` : null,
        d ? `${d.m[0]} 학급당 ${d.m[2]}명` : null,
        apt.elementary ? `통학거리: ${apt.elementary.name || '가장 가까운 초등학교'} 직선 ${n(apt.elementary.distance_m)}m` : null,
      ],
      complex: [apt.households ? `${apt.own_households ? `전체 ${n(apt.households)}세대 중 ${n(apt.own_households)}` : n(apt.households)}세대` : '세대수 자료 없음', apt.built_year ? `${apt.built_year}년 준공(${Math.max(0, y - apt.built_year)}년차)` : '준공 연도 자료 없음'],
      living: near ? [
        `500m 안 의원·약국 ${n(near.care)}곳${at ? `, 가게·음식점 ${n(at.s)}곳` : ''}`,
        near.park_m >= 9999 ? '3km 안에 1만㎡ 이상 공원 없음' : `1만㎡ 이상 공원: ${at && at.p ? at.p[0] + ' ' : ''}${far(near.park_m)}`,
        `주변 가게 중 주점·노래방·모텔 ${near.night}%`,
        at ? (at.h ? `종합병원: ${at.h[0]} ${far(at.h[1])}(점수에는 넣지 않음)` : '5km 안에 종합병원 없음(점수에는 넣지 않음)') : null,
      ] : ['위치 자료 없음'],
      trend: own == null || apt._trendBase == null ? ['1년 흐름을 볼 만큼 거래가 없음'] : [`1년 흐름 ${pct(own)}, 시·군·구 중간값 ${pct(apt._trendBase)}`, rel == null ? null : `거래한 달 ${points(apt.price_history).length}개월`],
      deal: [`최근 6개월 ${n(apt.recent_tx_count || 0)}건`, apt.households ? `연 회전율 ${turnover(apt).toFixed(1)}%` : null],
      safety: unit && unit.low ? [`이 면적 전세가율 ${unit.ratio.toFixed(1)}%. 지역보다 크게 낮아 점수에서 제외`] : unit && unit.ratio != null ? [`이 면적 전세가율 ${unit.ratio.toFixed(1)}% (매매 시세 ${formatEok(unit.sale)})`, unit.guard && unit.guard.text] : ['이 면적은 1년 안에 매매가 없어 전세가율을 모름'],
    };
    return Object.keys(w).map((k) => ({ key: k, name: AREA_NAMES[k], score: Math.round(a.score[k]), weight: Math.round(w[k]), lines: LINES[k].filter(Boolean), missing: a.missing.indexOf(k) >= 0 }));
  }
  // 정비사업 단지는 앞으로 지을 새 아파트의 기대가 가격에 들어 있을 수 있어 일반 단지와 같은 말로 판정하지 않는다.
  function valueWord(value, zone) { const b = valueBand(value); return !b ? null : zone ? '비교 어려움' : { low: '낮음', mid: '비슷', high: '높음' }[b]; }
  function valueText(value, zone) {
    const b = valueBand(value);
    if (!b) return null;
    if (zone) return `${zone.type} 기대가 가격에 포함될 수 있어 일반 단지와 비교하기 어려움${b === 'high' ? ` (조건만 보면 ${Math.round(value.gap * 100)}% 높음)` : ''}`;
    return b === 'mid' ? '비슷한 조건의 단지와 비슷한 가격' : `비슷한 조건의 단지보다 ${Math.round(Math.abs(value.gap) * 100)}% ${b === 'high' ? '높은' : '낮은'} 가격`;
  }

  // ── 검색: 필터 → 평가 → 정렬 ──
  function search(apartments, filters, y) {
    y = y || nowYear();
    const f = filters || {};
    return (apartments || [])
      .filter((apt) => passesFilters(apt, f, y))
      .map((apt) => evaluate(apt, f, y))
      .sort((a, b) => b.total - a.total);
  }

  // 정확히 일치하는 단지가 없을 때: 조건을 1~2개 완화하면 맞는 "근접 추천"
  function nearMatches(apartments, filters, y, maxFails) {
    y = y || nowYear();
    const f = filters || {};
    maxFails = maxFails || 2;
    return (apartments || [])
      .map((apt) => ({ apt, fails: failedFilters(apt, f, y) }))
      .filter((x) => x.fails.length > 0 && x.fails.length <= maxFails)
      .map((x) => {
        const r = evaluate(x.apt, f, y);
        r.relaxed = x.fails.map((k) => FILTER_LABELS[k] || k);
        r.relaxedKeys = x.fails.slice();   // 다국어 페이지용 원시 키(한국어 relaxed는 그대로 유지)
        return r;
      })
      .sort((a, b) => b.total - a.total);
  }

  // 표시용 포맷
  function formatEok(manwon) {
    if (manwon == null) return '—';
    const eok = manwon / 10000;
    return (Number.isInteger(eok) ? eok : eok.toFixed(1)) + '억';
  }

  return {
    WEIGHTS, LEASE_WEIGHTS, AREA_NAMES, UNKNOWN, AREA_BANDS, FILTER_LABELS, VALUE_BAND, bandOf, walkMin, curve, weightsFor,
    scoreSubway, scoreAccess, accessMinutes, cityCenter, scoreSchool, scoreDemand, scoreAcademy, scoreCare, scorePark, scoreNight, scoreScale, scoreAge, scoreStability, scoreMomentum, scoreLiquidity, scoreSafety,
    turnover, annualTrend, relativeTrend, calibrate, valueBand, valueWord, valueText, topPct, areas, explain,
    candidateUnits, representativeUnit, failedFilters, unverifiedFilters, passesFilters, estimateCommute,
    evaluate, search, nearMatches, formatEok,
  };
});
