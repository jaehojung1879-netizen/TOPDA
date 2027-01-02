/*
 * 톺다 — 세율·기준 단일 데이터 소스 (Single Source of Truth)
 * ------------------------------------------------------------------
 * 법령·세율·대출 규제 등 "자주 바뀌는 핵심 수치"를 한 곳에 모은 파일.
 * 계산기는 이 값을 참조하고, 갱신 시 이 파일만 고치면 됩니다.
 *
 * 갱신 절차
 *   1) 아래 값을 1차 출처(법령·고시)로 대조해 수정
 *   2) lastReviewed 날짜를 갱신
 *   3) changelog에 변경 내역 1줄 추가
 *
 * ⚠ consumed: true 로 표시된 항목은 현재 계산 로직이 직접 읽습니다.
 *   reference 항목은 각 계산기 코드에 같은 값이 있으며 점진적으로 이관 중입니다.
 */
(function () {
  'use strict';

  // ── 규정의 「시점(status)」 어휘 ─────────────────────────────────────────
  //
  //  세율·규제는 발표 → 입법 → 시행의 단계를 거친다. 이 셋을 구분하지 않으면
  //  "정부가 발표한 개편안"이 현행 계산에 섞여 들어간다. 실제로 자주 나는 사고다.
  //
  //   CURRENT         계산 기준일 현재 시행 중  → production 계산에 적용
  //   ENACTED_FUTURE  법률·고시로 확정됐으나 시행 전 → effectiveFrom 이후 계산에만 적용
  //   PROPOSED        개편안·입법예고·국회 계류  → **절대 계산에 반영하지 않는다**. 안내 문구만.
  //   EXPIRED         effectiveTo 가 지난 과거 규정 → 과거 시점 계산에만 적용
  //
  //  ⚠ production 계산기는 계산 기준일에 CURRENT 인 규정만 쓴다.
  //    scripts/check_rule_versioning.mjs 가 이를 CI 에서 강제한다.
  var RULE_STATUS = {
    CURRENT: 'CURRENT',
    ENACTED_FUTURE: 'ENACTED_FUTURE',
    PROPOSED: 'PROPOSED',
    EXPIRED: 'EXPIRED',
  };

  /**
   * 규정 블록이 주어진 기준일에 적용 대상인지 판정한다.
   * status 가 없으면 effectiveFrom/effectiveTo 만으로 판정한다(구 블록 호환).
   */
  function isRuleApplicable(block, asOfISO) {
    if (!block) return false;
    var asOf = asOfISO || new Date().toISOString().slice(0, 10);
    if (block.status === RULE_STATUS.PROPOSED) return false;
    if (block.effectiveFrom && String(block.effectiveFrom).slice(0, 10) > asOf) return false;
    var end = block.effectiveTo || block.validUntil;
    if (end && String(end).slice(0, 10) < asOf) return false;
    return true;
  }

  window.TOPDA_RATES = {
    // 사이트 전체 최종 검토일 (계산기 하단에 표기됨)
    //  ⚠ 이 날짜는 "형식적으로 오늘로 바꾸는" 값이 아니다. 각 블록의 reviewedAt 을
    //    실제로 대조한 항목만 올리고, 그중 가장 이른 날짜를 여기 둔다.
    //    전 항목을 재검증하지 않은 채 이 값만 올리면 사용자에게 거짓 신호를 준다.
    lastReviewed: '2026-08-02',

    // 전체 대조일 이후 일부 항목만 추가로 대조한 계산기. 화면의 「적용 기준일」에 함께 적는다.
    //  무엇을 대조했는지 밝히지 않고 날짜만 올리면 전부 다시 본 것처럼 읽힌다.
    partialReviews: {
      'transfer-tax': { date: '2026-12-26', what: '2027~2029년 양도분 개정 소득세법' },
      'total-cost-dashboard': { date: '2026-12-26', what: '종합부동산세·양도소득세 개정' },
      'jeonse-monthly': { date: '2026-12-26', what: '한국은행 기준금리 3.25%' },
      'loan-limit': { date: '2026-12-26', what: '지방 스트레스 DSR 연장·1주택자 전세보증 변경·HUG 전세대출 한도' },
      'deposit-safety': { date: '2026-12-26', what: 'HUG 전세보증금반환보증 기준 전체' },
      'dsr': { date: '2026-12-26', what: 'DSR 소득 산정기준 변경' },
      'acquisition-tax': { date: '2026-12-26', what: '미분양 감면 종료일' },
    },

    // ── 계산 정확성 감사 이력 ──
    //  lastReviewed(전 항목 재검토)와 다른 개념이다. "어떤 항목을 어떤 방법으로
    //  검증했는지"를 남긴다. 검증하지 않은 항목의 reviewedAt 은 건드리지 않는다.
    audits: [
      {
        date: '2026-08-17',
        scope: '취득세·양도소득세·중개보수·전월세전환·인지세·청약가점·대출한도(DSR·LTV·스트레스)',
        method: 'independent_reference_formula + golden/boundary/invariant/parity test',
        verifiedBlocks: [
          'acquisitionTax (제11조①8호 계산식·법정 반올림)',
          'transferTax (제55·95·104조, 시행령 제154·156·160조)',
          'brokerage (공인중개사법 시행규칙 [별표1])',
          'jeonseConversion (주택임대차보호법 제7조의2·시행령 제9조)',
          'stampDuty (인지세법 제3조①1호)',
          'subscription (주택공급에 관한 규칙 [별표1])',
          'loan.stress / loan.metroPriceCaps (금융위 공표 예시 재현)',
        ],
        limitation: '이 감사는 조문 텍스트 대조와 독립 구현 재현으로 수행했다. '
          + '국가법령정보센터·위택스·홈택스 등 1차 사이트에 대한 자동 접근이 불가능한 '
          + '환경이었으므로, 조문 원문 전문(全文) 대조가 아니라 검색으로 회수한 조문 '
          + '인용문 대조다. 배포 전 각 조문을 law.go.kr 에서 눈으로 한 번 더 확인할 것.',
        report: 'docs/calculator-audit-2026-08-17.md',
      },
    ],

    // 규정 시점 어휘와 판정 헬퍼 — 계산기·테스트가 함께 쓴다.
    RULE_STATUS: RULE_STATUS,
    isRuleApplicable: isRuleApplicable,

    // ── 시행 전·개편안 정보 (계산에 절대 반영하지 않음) ──
    //  화면에는 "시행 예정"·"정부 발표 개편안" 정도의 안내만 가능하다.
    //  여기에 항목을 추가할 때는 status 와 근거를 반드시 적는다.
    upcoming: [
      {
        title: '지방세특례제한법 개정안 — 생애최초 감면 확대(오피스텔·40세 미만 청년), 지방 준공 후 미분양 감면 1년 연장',
        status: RULE_STATUS.PROPOSED,
        stage: '2026-12-21 국회 행정안전위원회 의결 · 본회의 의결 확인 전',
        reviewedAt: '2026-12-26',
        source: '국회 행정안전위원회 2026.12.21 전체회의 의결 (언론 보도 대조)',
      },
    ],

    // 계산기별 주요 출처 (계산기 페이지 하단에 자동 표기)
    sources: {
      'acquisition-tax': '지방세법 제11·15조, 지방세특례제한법 제36조의3·제36조의5',
      'transfer-tax': '소득세법 제55·95·97조의2·103·104조, 개정법 법률 제22151호(2026.12.22 공포)',
      'auction-bid': '민사집행법, 지방세법 제11·15조 (낙찰가 기준 취득세 공통 산정)',
      'jeonse-monthly': '주택임대차보호법 제7조의2, 같은 법 시행령 제9조 (전월세전환율 상한)',
      'deposit-safety': '주택도시보증공사(HUG) 전세보증금반환보증 상품안내 — 보증한도·보증조건·주택가격 산정기준·보증료율',
      'housing-subscription': '주택공급에 관한 규칙 제28조 및 [별표1] (청약가점제)',
      'registration-cost': '인지세법 제3조, 등기사항증명서 등 수수료규칙 제5조의2, 주택도시기금 국민주택채권, 대한법무사협회 보수표·보수기준(2024.9.12 시행)',
      'total-cost-dashboard': '지방세법·소득세법·상속세및증여세법, 금융위 DSR·RTI 가이드',
      'dsr': '금융위원회·금융감독원 가계대출 관리방안 (DSR)',
      'loan-limit': '금융위 「가계부채 관리 강화 방안」(2025.6.27)·「대출수요 관리 방안」(2025.10.15, 10.16 시행)·「2026년도 가계부채 관리방안」(2026.4.1)·스트레스 DSR 3단계',
      'brokerage-fee': '공인중개사법 시행규칙 [별표] 중개보수 상한요율 + 시·도 조례',
      'loan-compare': '은행 원리금균등·원금균등 상환식',
      'default': '관련 법령·고시 (각 계산기 하단 출처 참고)',
    },

    // ── DSR (총부채원리금상환비율) 한도 ── consumed
    dsr: {
      tier1: 40, // 1금융권 한도(%)
      tier2: 50, // 2금융권 한도(%)
      creditAnnualizeYears: 5, // 신용대출 연환산 분모(년)

      // ── 적용 대상 요건 ──
      //  ⚠ DSR은 모든 대출에 항상 걸리는 규제가 아니다. 계산기가 이 요건을 밝히지 않으면
      //    사용자는 "왜 내 은행 한도와 다른가"를 알 방법이 없다.
      //    계산 자체는 **항상 DSR을 적용**한다(보수적). 요건에 해당하지 않으면 실제 한도는
      //    이 결과보다 **높게** 나올 수 있고, 그 방향의 오차는 사용자에게 손해가 아니다.
      applicability: {
        // 차주단위 DSR은 전 금융권 총 대출액이 이 금액을 넘을 때 적용된다.
        totalDebtThreshold: 100000000,
        alwaysAppliedInCalculator: true,
        // ── ⚠ 「규제 미적용」과 「기존 부채 미산입」은 다른 말이다 ──
        //
        //  아래 목록은 **그 대출을 신규로 신청할 때** 차주단위 DSR 규제를 적용하지
        //  않는다는 뜻이다. 다른 대출(예: 주담대)을 신청하면 이 대출들도 **기존 부채로
        //  산입**된다 — 주택연금만 부채에서도 빠진다.
        //
        //  근거: 은행 여신업무기준 FAQ(2025-11) Q7 — "단, 위 항목에 해당하지 않는
        //  대출을 신규 취급하는 경우 위 항목의 대출은 DSR 산출을 위한 기존 부채
        //  금액에 포함됩니다.(주택연금(역모기지론)은 부채금액에서 제외)"
        //
        //  2026-08-02~08-04에 이 구분을 놓쳐 예적금담보대출을 부채에서도 0으로 뒀다.
        //  그 방향의 오차는 기존 부채를 줄여 **한도를 과대 산출**한다.
        exemptAsNewLoan: [
          '분양주택 중도금대출',
          '재건축·재개발 이주비대출, 추가분담금 중도금대출',
          '분양오피스텔 중도금대출',
          '서민금융상품(새희망홀씨·햇살론 등)',
          '300만원 이하 소액대출',
          '전세자금대출 (일반적으로 제외. 1주택자의 수도권·규제지역 신규대출은 이자만 반영)',
          '주택연금(역모기지론) — 유일하게 기존 부채에서도 제외',
          '정부·공공기관·지자체 협약(이차보전) 대출',
          '자연재해 지역 등 긴급 취급 대출',
          '보험계약대출(약관대출)',
          '상용차 금융',
          '예·적금 담보대출',
        ],
        exemptFromDebtToo: ['주택연금(역모기지론)'],
        // 옛 이름. 화면·테스트가 참조하던 키라 남겨 두되 뜻이 좁아졌음을 밝힌다.
        excludedFromDsr: [
          '전세자금대출 (일반적으로 제외. 1주택자의 수도권·규제지역 신규대출 등은 이자만 산입)',
          '중도금대출(집단대출)·재건축 이주비대출 — 잔금대출로 전환되면 그때부터 산입',
          '예·적금 담보대출, 보험계약대출(약관대출) — 단, 다른 대출 신청 시 기존 부채로는 산입',
          '서민금융상품, 정부·지자체 협약대출',
          '자연재해 지역 등 긴급대출, 300만원 이하 소액 신용대출',
        ],

        // ── DSR 연간 원리금 산정만기 ──
        //  은행 여신업무기준 참고사항 「DSR 산출시의 대출 연간 원리금 상환액 산정기준」
        //  표를 그대로 옮긴 것이다. 연간 원금상환액 = 대출총액 ÷ 아래 연수.
        assumedTermYears: {
          mortgageBullet: { years: 10, label: '주담대 원금일시상환', basis: '대출총액 ÷ 대출기간(최대 10년)', cap: true },
          progressPayment: { years: 25, label: '중도금대출·이주비대출', basis: '상환방식 무관' },
          creditAmortizing: { years: 5, label: '신용대출(특정 분할상환구조)', basis: '약정만기 5년 이상 10년 이내', min: 5, max: 10 },
          credit: { years: 5, label: '신용대출(그 외)', basis: '대출총액 ÷ 5년' },
          nonHouse: { years: 8, label: '오피스텔 外 비주택담보대출', basis: '상환방식 무관' },
          officetelBullet: { years: 8, label: '오피스텔 담보대출(원금일시)', basis: '상환방식별' },
          otherSecured: { years: 10, label: '기타담보대출', basis: '상환방식 무관' },
          cardLoanAmortizing: { years: 5, label: '장기카드대출(분할상환)', basis: '약정만기 5년 이내', cap: true },
          cardLoan: { years: 3, label: '장기카드대출(그 외)', basis: '약정만기 3년 이내', cap: true },
        },

        // ── 유가증권(주식)담보대출의 산정만기 = 8년 (2026-08-05 확정) ──
        //
        //  한때 두 갈래로 읽혔다. 기준표에 「오피스텔 外 비주택담보대출 8년」과
        //  「기타담보대출 10년」이 각각 있는데, 유가증권담보가 어느 쪽인지 각주만으로는
        //  갈리지 않았다. 실사용자 은행 DSR 원장 한 줄로도 판별이 안 됐다 —
        //  잔액 29,934,000 · 연간원리금 4,867,000 은 8년이면 금리 3.76%,
        //  10년이면 6.26% 로 **둘 다 성립**했기 때문이다.
        //
        //  차주가 그 대출의 실제 약정금리를 알려 주면서 갈렸다: **3.76%**.
        //
        //     8년:  29,934,000 ÷ 8  + 29,934,000 × 3.76% = 4,867,268원  ← 은행 4,867,000원
        //    10년:  29,934,000 ÷ 10 + 29,934,000 × 3.76% = 4,118,918원  ← 75만원 어긋남
        //
        //  8년 쪽이 268원(0.006%) 차이로 맞는다. 우연으로 보기 어려운 정확도다.
        //  (남는 전제 하나: 원장 조회일은 2026-04-14 이고 금리는 2026-08 기준으로
        //   들은 값이다. 그 사이 이 대출의 약정금리가 바뀌지 않았다고 본다.)
        securedLoanTerm: {
          years: 8,
          candidatesConsidered: [8, 10],
          resolvedAt: '2026-08-05',
          resolvedBy: '차주가 밝힌 실제 약정금리 3.76% — 은행 원장의 연간원리금 4,867,000원과 8년 가정에서만 일치',
          assumption: '원장 조회일(2026-04-14)과 금리 확인 시점(2026-08) 사이에 약정금리 변동 없음',
          confidence: 'verified',
        },
        includedWithAssumedTerm: [
          { kind: '유가증권(주식)담보대출', years: 8, confidence: 'verified' },
          { kind: '비주택담보대출', years: 8 },
          { kind: '신용대출', years: 5 },
          { kind: '마이너스통장(한도대출)', years: 5, basis: '한도금액 기준(실제 사용액 아님)' },
          { kind: '중도금·이주비대출(기존 부채일 때)', years: 25 },
        ],
        includedNote: '유가증권(주식)담보대출은 DSR 산정 제외 대상이 아닙니다. 산정만기 8년으로 「대출액÷8 + 이자」가 산입됩니다.',

        // 한도대출(마이너스통장)은 실제 사용액이 아니라 **한도금액** 기준이다.
        limitLoanBasis: '한도금액 (실제 사용액 아님)',
        note: '전 금융권 총 대출액이 1억원 이하이면 차주단위 DSR이 적용되지 않습니다. 이 계산기는 보수적으로 항상 DSR을 적용하므로, 요건에 해당하지 않으면 실제 한도는 더 높을 수 있습니다.',

        // ── 소득 산정: 장래소득 ──
        //  은행 내규로 「장래소득 증가가 예상되는 경우 그 증가분을 반영해 연소득을
        //  산정」할 수 있다(주담대 DSR·DTI 산출에 한함, 최근 2년 근로소득 입증자료 등
        //  요건 충족 시). 반영 폭과 요건이 은행마다 달라 계산기는 적용하지 않는다 —
        //  다만 "왜 은행 한도가 더 크게 나왔는지"의 흔한 이유라 화면에 밝힌다.
        //  실사례(2026-04): 원천징수 총급여 119,864,890원 → 은행 최종 연소득금액
        //  127,685,915원(약 6.5% 상향)으로 DSR이 산출됐다.
        futureIncome: {
          appliedInCalculator: false,
          scope: '주택담보대출 DSR·DTI 산출에 한정',
          note: '은행에 따라 「장래소득」(향후 소득 증가 예상분)을 반영해 연소득을 더 높게 잡을 수 있습니다. 최근 2년 근로소득 입증자료 등 요건과 반영 폭이 은행마다 달라 이 계산기는 반영하지 않습니다 — 실제 한도가 이 결과보다 높게 나올 수 있으니 은행에 확인하세요.',
          confidence: 'estimate',
          source: '은행 여신 내규(장래소득 인정) — 반영 요건·폭은 은행별로 다름',
        },
        // ── 소득이 급증한 차주의 인정소득 (2026-08-13 금융 종합대책, 2027-01 시행) ──
        //  종전: 근로소득은 변동률과 무관하게 최근 1년 소득을 그대로 인정했다.
        //  변경: 모든 소득에 같은 기준 — 상승률 20% 초과 → 2년 평균, 30% 초과 → 3년 평균.
        //        소득이 줄었으면 최근 1년 소득.
        //  ⚠ 이 규정을 모르고 최근 소득을 그대로 넣으면 한도가 **과대 산출**된다.
        incomeAveraging: {
          twoYearOver: 0.20,
          threeYearOver: 0.30,
          effectiveFrom: '2027-01-01',
          status: RULE_STATUS.ENACTED_FUTURE,
          reviewedAt: '2026-12-26',
          jurisdiction: 'KR',
          confidence: 'verified',
          note: '금융위 발표는 「2027년 1월 시행」이며, 대출 신청일·실행일 중 무엇을 기준으로 하는지는 취급 은행에 확인해야 합니다.',
          source: '금융위원회 「부동산 시장 안정을 위한 금융 종합대책」(2026.8.13) — DSR 소득 산정기준 개선',
        },
        effectiveFrom: '2022-07-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '금융위 가계부채 관리방안 — 차주단위 DSR 적용 대상(총 대출액 1억원 초과) 및 DSR 산정 제외 대출',
      },

      effectiveFrom: '2022-07-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-08-02',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '금융위·금감원 가계대출 관리방안',
    },

    // ── RTI (임대업이자상환비율) 승인 기준 ── consumed
    //  ⚠ RTI 는 법령상 한도가 아니라 **감독당국의 여신심사 가이드라인**이다. 은행이
    //    내규로 더 엄격하게 적용할 수 있고, 임대소득 인정 범위(간주임대료 산정률 등)도
    //    은행마다 갈린다. 그래서 confidence 를 'guideline' 로 둔다 — 법정 확정값이 아니다.
    rti: {
      residential: 1.25, // 주택
      commercial: 1.5,   // 비주택
      depositRate: 0.035, // 보증금 간주임대료 산정률(연). 은행별로 다를 수 있는 관행값
      status: RULE_STATUS.CURRENT,
      effectiveFrom: '2018-03-26',
      reviewedAt: '2026-08-02',
      jurisdiction: 'KR',
      confidence: 'guideline',
      note: '법정 한도가 아니라 감독당국 여신심사 가이드라인입니다. 실제 승인 기준은 은행 내규로 달라질 수 있습니다.',
      source: '금융감독원 「여신심사 선진화를 위한 모범규준」 임대업 이자상환비율(RTI)',
    },

    // ── 국민주택채권 ── consumed (할인율 기본값)
    //   매입금액 = 시가표준액 × 매입률(주택도시기금법 시행령 별표) → 만원 단위 절상(5천원 미만 절사)
    //   매입률은 지역(특별시·광역시 / 그 밖의 지역)·자산유형(주택/토지)별로 다름 — 계산 로직에 반영됨
    //   본인부담금 = 채권 매입(액면)금액 × 할인율(고객부담률)
    //
    // ⚠ 고객부담률(할인율)에는 "공식 기본값"이 없다. 시장금리에 따라 매일 바뀌는 시세다.
    //   따라서 아래 값은 **예시값(example)**이며, 실시간 수집(bond_rate.json)이 성공했을
    //   때에만 '실시간 조회값'으로 표기해야 한다. seed·수집실패 상태의 값을 실시간 값처럼
    //   보여주면 사용자가 확인해야 할 것을 확인하지 않고 지나간다.
    bond: {
      exampleDiscountPct: 15,   // 화면 초기값으로만 쓰는 예시값 (실시간 값 아님)
      exampleAsOf: '2026-06',   // 이 예시값이 시장 수준과 비슷했던 시점
      isExample: true,          // 실시간 수집 성공 시 false로 대체됨(런타임 판정)
      stalenessWarnDays: 7,     // 마지막 정상 수집일이 이만큼 지나면 직접 입력을 권한다
      note: '고객부담률(할인율)은 시장금리에 따라 매일 바뀝니다. 잔금일 당일 값을 은행 국민주택채권 포털에서 확인해 직접 입력하세요.',
      roundUnit: 10000,     // 채권 매입금액 절상 단위(원)
      effectiveFrom: '2026-06',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-08-02',
      jurisdiction: 'KR',
      confidence: 'market-rate', // 법정값 아님 — 시세
      source: '주택도시기금 / 은행 국민주택채권 포털, 주택도시기금법 시행령 별표(매입률)',
    },

    // ── 등기 부대비용 (등기신청 수수료 · 법무사 보수) ── consumed
    //  ⚠ 법무사 "기본보수"와 "대행수수료·실비"는 전혀 다른 항목이다. 협회 보수표는
    //    기본보수의 **상한** 산정방법만 정한 것이고, 실제 청구서에는 위임한 부대업무의
    //    대행수수료·일당·교통비·부가세가 따로 붙는다. 섞어서 하나의 "법무사 보수 추정"으로
    //    보여주면 실제 청구액보다 크게 낮은 값이 나온다.
    registration: {
      // 등기신청 수수료 (등기사항증명서 등 수수료규칙 제5조의2, 2025.8.1 시행)
      //  소유권이전등기 기준 · 부동산 1개마다
      //  ⚠ 전자신청(인터넷등기소)은 금액을 1차 출처로 확인하지 못해 선택지에서 뺐다.
      //    확인 안 된 12,000원을 넣어봐야 e-Form과 3,000원 차이라 총액에 거의 영향이 없는데,
      //    "확인 못 한 값"을 화면에 띄우는 비용만 남는다. 보수적으로 방문(18,000원)을
      //    기본값으로 두고, 전자신청 이용자는 인터넷등기소 고지 금액으로 차액만 빼면 된다.
      filingFee: {
        methods: [
          { key: 'visit',  label: '방문(서면) 신청', amount: 18000, confidence: 'verified' },
          { key: 'eform',  label: '전자표준양식(e-Form)', amount: 15000, confidence: 'verified' },
        ],
        omittedNote: '전자신청(인터넷등기소)은 위 두 방식보다 수수료가 낮지만, 2025.8.1 인상 후 금액을 1차 출처로 확인하지 못해 선택지에서 제외했습니다. 전자신청을 이용하면 실제 부담은 위 금액보다 조금 더 낮습니다.',
        perExtraProperty: 0, // 부동산 1개마다 부과 — 개수는 UI에서 곱한다
        effectiveFrom: '2025-08-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '등기사항증명서 등 수수료규칙 제5조의2 (대법원규칙 제3222호, 2025.8.1 시행)',
      },

      // 법무사 **기본보수 상한** (대한법무사협회 보수표, 2024.9.12 시행)
      //  누진 구조: 구간 하한까지의 누적 기초금액 + 그 구간 초과액 × 요율
      //  ⚠ 10억 초과 금액에 계속 0.05%를 적용하면 20억·200억 초과 구간이 통째로 빠진다.
      scrivenerBaseFee: {
        brackets: [
          { upTo: 50000000,     base: 210000,  rate: 0,       from: 0,           confidence: 'verified' },
          { upTo: 100000000,    base: 210000,  rate: 0.0010,  from: 50000000,    confidence: 'verified' },
          { upTo: 300000000,    base: 260000,  rate: 0.0009,  from: 100000000,   confidence: 'verified' },
          { upTo: 500000000,    base: 440000,  rate: 0.0008,  from: 300000000,   confidence: 'verified' },
          { upTo: 1000000000,   base: 600000,  rate: 0.0007,  from: 500000000,   confidence: 'verified' },
          { upTo: 2000000000,   base: 950000,  rate: 0.0005,  from: 1000000000,  confidence: 'verified' },
          { upTo: 20000000000,  base: 1450000, rate: 0.0003,  from: 2000000000,  confidence: 'needs-verification' },
          { upTo: Infinity,     base: 6850000, rate: 0.0001,  from: 20000000000, confidence: 'needs-verification' },
        ],
        roundUnit: 1000,           // 원 단위 절사 기준
        extraPropertyAdd: 20000,   // 1건의 신청서로 여러 부동산 → 초과 1개마다 가산
        // 난이도·복잡도에 따라 협의로 최대 100%까지 가산될 수 있다(가산보수).
        maxComplexitySurchargeRatio: 1.0,
        unverifiedNote: '20억원 초과 구간의 요율은 협회 보수표 원문을 아직 대조하지 못한 잠정값입니다. 해당 금액대는 반드시 견적서로 확인하세요.',
        effectiveFrom: '2024-09-12',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        jurisdiction: 'KR',
        confidence: 'partial', // 20억 이하 구간 검증, 초과 구간 미검증
        source: '대한법무사협회 법무사보수표 (2024.9.12 개정·시행) — 기본보수 상한 산정방법',
      },

      // 대행수수료(기타 보수) — 실제로 **위임한 업무만** 붙는다.
      //  법무사보수기준상 정액이 정해진 항목과, 사무소별로 달라 범위로만 제시할 항목을 구분한다.
      agencyFees: [
        { key: 'acqTaxFiling', label: '취득세·등록면허세 신고·납부 대행', amount: 50000,
          confidence: 'verified', source: '대한법무사협회 법무사보수기준 (기타 보수)' },
        { key: 'bondAgency', label: '국민주택채권 매입·즉시매도 대행', amount: 40000,
          confidence: 'verified', source: '대한법무사협회 법무사보수기준 (기타 보수)' },
        { key: 'tradeReport', label: '부동산 거래신고 대행', amountMin: 30000, amountMax: 100000,
          confidence: 'estimate',
          note: '거래신고 대행료는 1차 출처로 정액을 확인하지 못했습니다. 사무소별 견적 범위로 표시합니다.' },
      ],
      // 일당·교통비 (법무사보수기준)
      fieldwork: {
        dayAllowanceUnder4h: 80000,
        dayAllowanceOver4h: 160000,
        localTransportMax: 80000,
        confidence: 'verified',
        note: '출장이 있을 때만 발생합니다. 교통비는 1등급 여객운임 실비(현지교통비는 8만원까지).',
        source: '대한법무사협회 법무사보수기준 — 일당·여비',
      },
      vatRate: 0.10,
      vatNote: '부가가치세는 법무사 보수(기본보수 + 대행수수료 + 일당·여비)를 합한 금액에 붙습니다. 인지세·등기신청수수료·채권 본인부담금은 세금·실비라 부가세 대상이 아닙니다.',
      // 시가표준액 미입력 시 추정 비율 — 법정값이 아니다.
      stdValueEstimateRatio: 0.7,
      stdValueEstimateNote: '시가표준액을 입력하지 않아 「매매가 × 70%」로 추정했습니다. 이 70%는 법령에 근거한 값이 아니라 단순 추정치이며, 실제 공시가격과 다르면 채권 매입액이 달라집니다.',
      effectiveFrom: '2025-08-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-08-02',
      jurisdiction: 'KR',
      confidence: 'partial',
      source: '등기사항증명서 등 수수료규칙, 대한법무사협회 보수표·보수기준(2024.9.12 시행)',
    },

    // ── 규제지역 지정 현황 ── consumed (단지 리포트·단지 비교)
    //  조정대상지역과 투기과열지구가 2026-12-26 현재 같은 범위라 목록 하나로 둔다.
    //  한쪽만 바뀌면 둘로 나눠야 한다(취득세·종부세는 조정대상지역, 대출은 둘 다).
    //  키는 실거래 원장의 region_key 와 같다. 'dongs' 가 있으면 그 법정동만 해당한다.
    regulatedAreas: {
      all: ['서울'],
      regions: [
        '경기 과천시', '경기 광명시', '경기 의왕시', '경기 하남시',
        '경기 성남시 분당구', '경기 성남시 수정구', '경기 성남시 중원구',
        '경기 수원시 영통구', '경기 수원시 장안구', '경기 수원시 팔달구',
        '경기 안양시 동안구', '경기 용인시 수지구',
        '경기 용인시 기흥구', '경기 구리시', // 2026-07-01 추가 지정
      ],
      // 원장은 화성시를 구로 나누지 않는다. 동탄구만 지정이라 법정동으로 가린다.
      partial: {
        '경기 화성시': { label: '동탄구', dongs: ['반송동', '석우동', '능동', '청계동', '영천동', '오산동', '여울동',
          '중동', '방교동', '금곡동', '송동', '산척동', '목동', '장지동', '신동'] },
      },
      // 아파트 토지거래허가구역 — 규제지역과 범위가 같지만 끝나는 날이 다르다.
      permitZones: {
        base: { label: '서울 전역·경기 12곳', validUntil: '2027-06-30' },
        added2026: { label: '화성 동탄구·용인 기흥구·구리시', validUntil: '2027-12-31',
          regions: ['경기 용인시 기흥구', '경기 구리시', '경기 화성시'] },
      },
      effectiveFrom: '2026-07-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-12-26',
      jurisdiction: 'KR',
      confidence: 'partial',
      source: '국토교통부 10·15 대책(2025.10.16 지정), 화성 동탄구·용인 기흥구·구리시 추가 지정(2026.7.1), 토지거래허가구역 연장(2026.12.17 심의). 추가 지정과 연장은 언론 보도로 확인',
    },

    // ── 정비사업 조합원 지위 양도 제한 ── consumed (단지 찾기·단지 리포트·단지 비교)
    //  투기과열지구에서 from 단계 뒤에 산 사람은 조합원이 될 수 없다. 단계 이름은 lib_redevelopment.py 의 STAGES 와 같다.
    //  신탁 방식은 조합설립인가 대신 사업시행자 지정을 기준으로 본다(법 제39조제1항제3호).
    redevMembership: {
      from: { 재건축: '조합설립', 재개발: '관리처분' },
      ownYears: 10, liveYears: 5, // 양도인이 1세대 1주택자일 때의 예외
      effectiveFrom: '2026-07-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2027-01-02',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '도시 및 주거환경정비법 제39조제2항·제3항, 같은 법 시행령 제37조(2026.7.1 시행)',
      url: 'https://www.law.go.kr/법령/도시및주거환경정비법/제39조',
    },

    // ── 대출 한도 규정 (주택담보대출·전세대출) ── consumed
    // ⚠ 정부 대책에 따라 자주 바뀝니다. 출처·시행일을 반드시 1차 자료로 대조하세요.
    loan: {
      effectiveFrom: '2025-10-16', // 10·15 대책 대출규제 시행일
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-08-02',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '금융위 「가계부채 관리 강화 방안」(2025.6.27) · 「주택시장 안정화를 위한 대출수요 관리 방안」(2025.10.15 발표, 10.16 시행) · 「2026년도 가계부채 관리방안」(2026.4.1) · 스트레스 DSR 3단계',

      // ── 지역 구분 ──
      //  ⚠ '규제지역·수도권'을 한 덩어리로 묶으면 안 된다. 수도권 비규제지역은
      //    LTV는 비규제(70%)인데 가격대별 한도·스트레스 3.0%p는 그대로 적용된다.
      //    지방 비규제지역만 가격대별 한도가 없고 스트레스도 0.75%p다.
      regions: [
        { key: 'metroNonRegulated', label: '수도권 비규제지역', metro: true,  regulated: false,
          note: '서울·경기·인천 중 규제지역(투기과열지구·조정대상지역)으로 지정되지 않은 곳.' },
        { key: 'regulated',         label: '규제지역',          metro: true,  regulated: true,
          note: '투기과열지구·조정대상지역. 2025.10.15 대책으로 서울 전역과 경기 일부가 지정됐고, 2026.6.30 화성 동탄·용인 기흥·구리가 추가됐습니다.' },
        { key: 'provincialNonRegulated', label: '지방 비규제지역', metro: false, regulated: false,
          note: '수도권 밖 비규제지역. 가격대별 한도가 없고 스트레스 DSR도 2단계(0.75%p)가 한시 적용됩니다.' },
      ],
      // 지방 규제지역이 새로 지정되면 regulated를 고르고 아래 note로 안내한다.
      regionNote: '규제지역 지정은 수시로 바뀝니다. 대상 주택의 시·군·구가 현재 규제지역인지 국토교통부 공고로 확인하세요.',

      // ── LTV(담보인정비율, %) — 지역 × 보유유형 ──
      //  10·15 대책: 규제지역 일반 LTV 70%→40% (무주택·처분조건부 1주택 모두 40%).
      //              생애최초는 이 하향에서 제외되어 70% 유지.
      //  6·27 대책: 수도권·규제지역 다주택자 및 기존주택 미처분 1주택자는 주택구입 목적
      //             주담대 금지(LTV 0%). 생애최초 LTV는 전국 80%→70%.
      ltvByRegion: {
        metroNonRegulated:      { none: 70, first: 70, replace: 70, keep1: 0,  multi: 0 },
        regulated:              { none: 40, first: 70, replace: 40, keep1: 0,  multi: 0 },
        provincialNonRegulated: { none: 70, first: 70, replace: 70, keep1: 60, multi: 60 },
      },
      // 지방 비규제 다주택 60%는 은행 자율·관행에 가까운 값이라 확정값으로 보지 않는다.
      ltvConfidence: {
        'metroNonRegulated.none': 'verified', 'metroNonRegulated.first': 'verified',
        'metroNonRegulated.replace': 'verified', 'metroNonRegulated.keep1': 'verified',
        'metroNonRegulated.multi': 'verified',
        'regulated.none': 'verified', 'regulated.first': 'verified',
        'regulated.replace': 'verified', 'regulated.keep1': 'verified', 'regulated.multi': 'verified',
        'provincialNonRegulated.none': 'verified', 'provincialNonRegulated.first': 'verified',
        'provincialNonRegulated.replace': 'verified',
        'provincialNonRegulated.keep1': 'estimate', 'provincialNonRegulated.multi': 'estimate',
      },
      ownershipLabels: {
        none: '무주택', first: '생애최초', replace: '처분조건부 1주택',
        keep1: '1주택 유지(기존주택 미처분)', multi: '다주택(2주택 이상)',
      },
      replaceDisposalMonths: 6, // 처분조건부: 기존주택을 6개월 이내 처분하는 조건

      // 수도권·규제지역 주택구입 주담대 가격대별 한도(원) — 지방 비규제는 미적용
      metroPriceCaps: [
        { upToEok: 15, cap: 600000000 },        // 15억 이하 → 6억
        { upToEok: 25, cap: 400000000 },        // 15~25억 → 4억
        { upToEok: Infinity, cap: 200000000 },  // 25억 초과 → 2억
      ],
      priceCapAppliesTo: ['metroNonRegulated', 'regulated'],

      // ── LTV·가격대별 한도의 판정 기준값 ──
      //  ⚠ 기준은 **매매가가 아니라 「시가」**다. 대출 신청일 기준으로 KB부동산 시세
      //    일반평균가·한국부동산원 가격 등 공신력 있는 평가자료로 판정한다.
      //    15.65억에 샀어도 신청일 KB시세가 15억이면 「15억 이하」 구간(6억 한도)이다.
      //    매매가를 그대로 넣으면 구간이 한 칸 올라가 한도가 2억 깎여 나온다 — 실제 사례.
      valuationBasis: {
        basis: '대출 신청일 기준 시가',
        sources: ['KB부동산 시세 일반평균가', '한국부동산원 시세', '감정평가액'],
        isPurchasePrice: false,
        asOf: '대출 신청일',
        note: 'LTV와 가격대별 한도는 매매가가 아니라 대출 신청일 기준 시가(KB시세 일반평균가·한국부동산원 등)로 판정합니다. 계약 시점과 대출 신청일 사이에 시세가 바뀌면 한도도 달라집니다.',
        effectiveFrom: '2025-10-16',
        fallbackNote: '시가를 입력하지 않아 매매가로 대신 판정했습니다. 매매가가 시세보다 높으면 한도가 실제보다 적게 나옵니다 — KB시세를 확인해 입력하세요.',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '금융위 「대출수요 관리 방안」(2025.10.15) — 주택 시가는 대출 신청일 기준, KB부동산 일반평균가·한국부동산원 등 공신력 있는 평가자료로 산정',
      },

      // ── 이 계산기가 다루는 대출의 범위 ──
      //  ⚠ 가격대별 한도(6억 등)와 LTV 하향은 **주택구입 목적** 주담대에만 걸린다.
      //    같은 '주담대'라도 목적이 다르면 규제가 아예 다르므로, 범위를 밝히지 않으면
      //    생활안정자금·이주비 대출을 이 화면 값으로 오해한다.
      purposeScope: {
        effectiveFrom: '2025-10-16',
        covered: '주택구입 목적 주택담보대출',
        excluded: [
          '생활안정자금 목적 주담대 — 10·15 대책의 한도 축소 규제 미적용(별도 한도 규정)',
          '이주비대출 — 재건축·재개발 사업 영향을 감안해 미적용, 현행 6억원 유지',
          '중도금대출(집단대출) — 가격대별 한도 미적용. 다만 잔금대출로 전환되면 그때부터 적용',
          '전세자금대출 — LTV·가격대별 한도와 무관(전세 탭에서 별도 계산)',
          '정책대출(디딤돌·보금자리론 등) — 별도 자격·한도 기준',
        ],
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        confidence: 'verified',
        source: '금융위 「대출수요 관리 방안」 FAQ(2025.10.15) — 6억원 한도는 주택구입목적 주담대에 한정, 중도금대출 제외(잔금 전환 시 적용), 생활안정자금·이주비대출 미적용',
      },

      dsr: { tier1: 40, tier2: 50 }, // DSR 한도(%)

      // ── 스트레스 가산금리(%p) — DSR 한도 산정에만 가산(실제 상환금리 아님) ──
      //  가산금리 = 스트레스 금리 × 기본 적용비율 × 금리유형별 적용비율
      //  수도권·규제지역 주담대: 3.0% × 100%(3단계) = 3.0%p  (2025.10.16~)
      //  지방 비규제 주담대:     1.5% × 50%(2단계 유예) = 0.75%p (2027.6.30까지 연장)
      //
      //  ⚠ 3.0% 는 '스트레스 금리 산식의 상한'이 아니라 **수도권·규제지역에 적용되는
      //    하한**이다. 3단계 시행(2025.7.1) 당시에는 전국 하한이 1.5% 였고, 10·15
      //    대책이 수도권·규제지역에 한해 그 하한을 3%로 올렸다. 두 값이 흔히 혼동되니
      //    1.5 로 되돌리기 전에 아래 검증 결과를 먼저 볼 것.
      //
      //  ✅ 금융위 공표 예시로 교차검증했다(2026-08-03).
      //     "연 소득 1억원 차주가 수도권에서 변동금리로 주담대를 받는 경우,
      //      한도 5억 8,700만원 → 5억 100만원(약 14.7% 감소)"
      //     원리금균등 30년·금리 4.00% 전제에서 우리 엔진이 두 값을 그대로 재현한다
      //     (1.5%p → 5.87억, 3.0%p → 5.01억). scripts/check_loan_limit_rules.mjs 의
      //     '[대출 검증] 금융위 공표 예시와 대조' 가 이를 회귀로 고정한다.
      stress: {
        byRegion: {
          metroNonRegulated:      { stressRate: 3.0, applyRatio: 1.00, add: 3.00, stage: '3단계', effectiveFrom: '2025-10-16' },
          regulated:              { stressRate: 3.0, applyRatio: 1.00, add: 3.00, stage: '3단계', effectiveFrom: '2025-10-16' },
          provincialNonRegulated: { stressRate: 1.5, applyRatio: 0.50, add: 0.75, stage: '2단계 한시 유예',
            // 2026-12-10 관계기관 합동 가계부채 점검회의에서 2027년 상반기까지 재연장
            effectiveFrom: '2026-07-01', validUntil: '2027-06-30',
            note: '지방 주담대는 2027.6.30까지 2단계가 유지됩니다. 연장 여부는 반기마다 재결정되므로 시행 시점을 확인하세요.' },
        },
        // 금리유형별 적용비율 — 고정기간이 길수록 스트레스 가산이 줄어든다.
        //  ⚠ 은행별·고정기간별로 더 세분화되며(혼합형 5년/10년/15년 등), 아래는 대표값이다.
        rateTypeRatio: {
          variable: 1.00,  // 변동금리
          mixed:    0.80,  // 혼합형(일정기간 고정 후 변동)
          periodic: 0.40,  // 주기형(금리 조정주기 5년 이상)
          fixed:    0.00,  // 만기까지 순수 고정
        },
        rateTypeLabels: {
          variable: '변동금리', mixed: '혼합형(고정 후 변동)',
          periodic: '주기형(5년 주기 등)', fixed: '순수 고정(만기까지)',
        },
        rateTypeConfidence: 'estimate',
        rateTypeNote: '금리유형별 적용비율은 고정기간 길이에 따라 더 세분화되고 은행마다 다릅니다. 정확한 값은 대출 신청 은행에 확인하고, 필요하면 가산금리를 직접 입력하세요.',

        // ── 스트레스 DSR 적용 대상 (3단계, 2025.7.1~) ──
        //  ⚠ "스트레스 금리 3.0%p"는 적용 대상일 때의 값이다. 어떤 대출에 붙는지를
        //    밝히지 않으면, 스트레스가 붙지 않는 대출(전세·중도금 등)까지 깎인 한도로 본다.
        scope: {
          appliesTo: [
            '전 금융권 주택담보대출',
            '전 금융권 신용대출 — 잔액 1억원 초과분에만 스트레스 금리 적용',
            '전 금융권 기타대출(비주택담보대출 등)',
          ],
          excluded: [
            '전세자금대출 — 일반적으로 DSR 산정 제외(1주택자의 수도권·규제지역 신규대출 등은 이자만 산입)',
            '중도금대출(집단대출) — 잔금대출 전환 시부터 산입',
            '정책대출(디딤돌·보금자리론 등) — 별도 기준',
          ],
          creditLoanStressThreshold: 100000000,
          note: '이 계산기는 주택담보대출 기준입니다. 전세대출·중도금대출·정책대출에는 스트레스 DSR이 그대로 적용되지 않으므로 이 결과를 쓰면 안 됩니다.',
        },

        effectiveFrom: '2025-10-16',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        confidence: 'verified',
        source: '금융위 스트레스 DSR 3단계 시행방안 · 「대출수요 관리 방안」(2025.10.15) · 지방 주담대 2단계 유예 연장(2026.7~12 → 2026.12.10 회의에서 2027.6.30까지 재연장)',
      },

      // ── 경과규정·기존대출 취급 ──
      //  자동 판정이 어려운 사실(계약일·계약금 납부 증빙·대환 여부)은 사용자 입력으로 받는다.
      grandfather: {
        cutoffDate: '2025-10-15', // 이 날까지 매매계약 체결 + 계약금 납부 증빙 → 종전 규정
        appliesToLoanApplied: true, // 시행일 전 대출 신청접수 완료분도 경과규정 대상
        options: [
          { key: 'new', label: '해당 없음 — 새로 신청하는 대출' },
          { key: 'preContract', label: '2025.10.15까지 매매계약 체결 + 계약금 납부 증빙 있음' },
          { key: 'preApplied', label: '시행일 전 대출 신청접수 완료' },
          { key: 'refinance', label: '기존 주담대 대환(증액 없음)' },
        ],
        note: '경과규정 해당 여부와 대환의 종전 조건 승계 여부는 은행이 증빙으로 판정합니다. 이 계산기는 사용자가 고른 값을 그대로 반영할 뿐 자동 판정하지 않습니다.',

        // ── 경과규정이 걸리면 실제로 적용되는 「종전 규정」 ──
        //  ⚠ 2026-08-03 이전에는 이 선택이 경고 문구만 띄우고 계산에는 전혀 반영되지
        //    않았다. 그래서 경과규정 대상자는 자기 대출을 계산기로 재현할 수 없었다
        //    (실사용자 사례: 2026년 4월 실행분이 화면값보다 1억 이상 많았다).
        //
        //  종전 규정 = 10·15 대책 시행(2025.10.16) 직전 상태다. 되돌아가는 것은 둘.
        //
        //   1) 가격대별 한도 — 6·27 대책의 **시가 무관 단일 6억**.
        //      10·15가 새로 만든 15억↑ 4억 / 25억↑ 2억 구간은 적용되지 않는다.
        //   2) 스트레스 금리 — 3단계 시행 당시의 전국 하한 **1.5%**.
        //      10·15가 수도권·규제지역만 3%로 올린 것이므로 그 인상분이 빠진다.
        //
        //  LTV 는 되돌리지 않는다. 종전 LTV 는 지역·주택가격·주택수에 따라 갈래가
        //  많아 한 값으로 못 박으면 오히려 틀린다 — 사용자가 직접 입력하는 칸이므로
        //  그대로 두고, 화면에서 "종전 LTV 를 확인해 직접 넣으라"고 안내한다.
        priorRules: {
          appliesToKeys: ['preContract', 'preApplied'],
          priceCapSingle: 600000000,
          stressRate: 1.5,
          ltvReverted: false,
          ltvNote: '종전 LTV 는 지역·주택가격·주택수에 따라 갈라져 자동 적용하지 않습니다. 은행에 확인한 값을 LTV 칸에 직접 넣으세요.',
          confidence: 'verified',
          source: '금융위 「대출수요 관리 방안」(2025.10.15) — 10.15까지 매매계약 체결 + 계약금 납부 시 종전 규정 적용(시가 무관 6억 한도). 스트레스 금리 하한 3% 상향도 같은 대책이므로 종전 1.5% 적용',
        },
        // 대환(증액 없음)은 종전 조건 승계 여부가 은행·상품마다 갈려 한 가지로 정할
        // 수 없다. 계산을 바꾸지 않고 경고만 남긴다 — 위 appliesToKeys 에 없는 이유다.
        refinanceNote: '대환은 종전 조건 승계 여부가 은행·상품마다 다릅니다. 계산에는 현행 규정을 그대로 적용했으니 실제 조건은 대환 은행에 확인하세요.',
        effectiveFrom: '2025-10-16',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        confidence: 'verified',
        source: '금융위 「대출수요 관리 방안」 FAQ (2025.10.15) — 경과규정',
      },
      // 전세자금대출 보증기관 비교 (전세대출은 LTV 무관, DSR은 원금 제외·이자만 산입)
      //   한도 = min(
      //     소요자금별: 보증금 × 보증비율,
      //     보증과목별: 기관 최대한도,
      //     [HF] 상환능력별(소득 기준): 근사 = 연소득 × incomeMultiple − 타행 신용대출 × creditDeductRatio
      //   )
      //   ※ HF 공식 '상환능력별 보증한도 = 연간인정소득 − 연간부채상환예상액 + 우대'를 단순화한 근사치.
      //     정확한 금액은 HF 예상보증금액 조회로 확인. incomeCap=부부합산 연소득 자격상한(원), null=소득무관(SGI).
      // ※ 일반 보증(HF·HUG·SGI)에는 '소득 자격 상한'이 없다. 소득은 HF의 상환능력별
      //   한도 산정에만 반영된다(소득이 낮으면 한도가 줄 뿐, 자격이 박탈되지 않음).
      //   부부합산 소득 상한(5천만~1.3억)은 아래 jeonseFundProducts(버팀목 시리즈)에만 있는 요건.
      jeonseAgencies: [
        { key: 'HF', name: '주택금융공사(HF)', ratio: 80, ratioYouth: 90, maxAmount: 400000000,
          depositCapMetro: 700000000, depositCapOther: 500000000, fee: '연 0.04~0.18%',
          oneHomeCapMetro: 200000000,   // 1주택자 — 2025-09-08 시행(9·7 대책), 수도권·규제지역
          incomeCap: null, incomeCapYouth: null,   // 소득 자격 제한 없음 (한도만 소득 연동)
          incomeMultiple: 4.5,        // 상환능력별 한도 근사(연소득×4.5). 실제는 인정소득−부채상환예상액+우대
          creditDeductRatio: 0.25,    // 타행 신용대출 잔액의 25%를 차감
          source: 'https://www.hf.go.kr/ko/sub02/sub02_01_02.do',
          note: 'min(보증금×80%, 4억, 상환능력별 한도). 소득 자격 제한 없음 — 소득은 상환능력별 한도 산정에만 반영. 수도권·규제 1주택자 2억 한도. 상환능력별 한도는 근사치 — HF 예상보증금액 조회로 확인.' },
        // HUG 상품안내 「전세안심대출보증」 보증한도(2026-12-26 대조): 수도권 4억·그 외 3.2억,
        // 신혼·청년가구는 90%·수도권 4.5억·그 외 3.6억, 1주택자는 지역과 무관하게 2억.
        { key: 'HUG', name: '주택도시보증공사(HUG)', ratio: 80, ratioYouth: 90, maxAmount: 400000000,
          maxAmountOther: 320000000, maxAmountYouth: 450000000, maxAmountYouthOther: 360000000,
          youthIncomeCap: 60000000,   // 신혼부부 연소득 6천만원(청년가구는 5천만원) 초과면 우대 없음
          oneHomeCapMetro: 200000000, oneHomeCapOther: 200000000,
          depositCapMetro: 700000000, depositCapOther: 500000000, fee: '연 0.097~0.211%',
          incomeCap: null, incomeCapYouth: null,   // 소득 자격 제한 없음
          incomeMultiple: null, creditDeductRatio: 0,
          interestIncomePct: 40,      // 연 이자 ≤ 연간 인정소득의 40% (2025-06-13 시행, https://biz.sbs.co.kr/article/20000236240)
          source: 'https://www.khug.or.kr/hug/web/ig/dl/igdl000001.jsp',
          note: 'min(보증금×80%, 수도권 4억·그 외 3.2억). 신혼·청년가구는 90%, 4.5억·3.6억(연소득 6천만·5천만원 이하). 전세금 반환보증이 함께 묶이는 상품.' },
        { key: 'SGI', name: 'SGI서울보증', ratio: 80, ratioYouth: 80, maxAmount: 500000000,
          oneHomeCapMetro: 200000000,
          depositCapMetro: Infinity, depositCapOther: Infinity, fee: '연 0.183~0.208%',
          incomeCap: null, incomeCapYouth: null,
          incomeMultiple: null, creditDeductRatio: 0,
          interestIncomePct: 40,      // 같은 기사: SGI 는 그 전부터 이자가 소득의 40%를 넘으면 보증이 어려웠다
          source: 'https://www.sgic.co.kr',
          note: 'min(보증금×80%, 5억). 소득 제한 없음. 고액 전세 가능, 심사 빠른 편.' },
      ],
      jeonseNote: '전세대출은 LTV와 무관하며, DSR 산정 시 보증부 대출은 원금이 제외(이자만 산입)됩니다. 일반 보증(HF·HUG·SGI)은 소득 자격 제한이 없고, 소득은 HF 상환능력별 한도 산정에만 반영됩니다. 청년·신혼은 보증비율 우대(최대 90%).',

      // ── 1주택자 전세대출 보증 강화 (2026-08-13 금융 종합대책, 2027-01-01 시행) ──
      //  ⚠ 여기의 「보증비율」은 **대출금 중 보증기관이 책임지는 비율**이다. 위 jeonseAgencies
      //    의 ratio(보증금 대비 대출 비율)와 다른 값이므로 한도 계산에 넣지 않는다.
      //    보증비율이 낮아지면 은행이 떠안는 몫이 커져 금리·심사가 불리해질 수 있다.
      jeonseOneHomeGuarantee: {
        guaranteeRatio: {
          oneHome: { metroOrRegulated: 0.70, other: 0.80 },
          noHome: { metroOrRegulated: 0.80, other: 0.90 },
        },
        // 아래를 모두 충족하면 신규 취급·만기연장이 원칙적으로 제한된다.
        restrictedWhenAll: [
          '부부합산 1주택이며 그 주택이 수도권·규제지역 아파트',
          '그 아파트를 임대 중(본인·배우자의 직계존비속에게 임대한 경우는 예외)',
          '본인과 배우자 모두 그 아파트에 실거주한 이력이 없음',
        ],
        effectiveFrom: '2027-01-01',
        status: RULE_STATUS.ENACTED_FUTURE,
        reviewedAt: '2026-12-26',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '금융위원회 「부동산 시장 안정을 위한 금융 종합대책」(2026.8.13) — 1주택자 전세대출 보증 제한·보증비율 축소',
      },

      // 기금성 전세대출 (주택도시기금 — 버팀목 시리즈). 여기에만 부부합산 소득 상한이 있다.
      // 저리 대출이라 요건이 맞으면 일반 보증보다 우선 검토할 것. 금리·요건은 기금 고시로
      // 수시 변경 — 상세·최신값은 주택도시기금 포털(nhuf.molit.go.kr)에서 확인.
      jeonseFundProducts: [
        { key: 'general', name: '버팀목 전세자금 (일반)', who: '무주택 세대주',
          incomeCap: 50000000, ratio: 70,
          depositCapMetro: 300000000, depositCapOther: 200000000,
          maxMetro: 120000000, maxOther: 80000000,
          rate: '연 2%대~3%대 (소득·보증금 구간별)',
          note: '2자녀 이상 가구는 보증금·한도 상향' },
        { key: 'youth', name: '청년전용 버팀목', who: '만 19~34세 무주택',
          incomeCap: 50000000, ratio: 80,
          depositCapMetro: 300000000, depositCapOther: 300000000,
          maxMetro: 200000000, maxOther: 200000000,
          rate: '연 1%대 후반~3%대' },
        { key: 'newlywed', name: '신혼부부전용 버팀목', who: '혼인 7년 이내(예정 포함)',
          incomeCap: 75000000, ratio: 80,
          depositCapMetro: 400000000, depositCapOther: 300000000,
          maxMetro: 300000000, maxOther: 200000000,
          rate: '연 1%대 중반~3%대' },
        { key: 'newborn', name: '신생아 특례 버팀목', who: '2년 내 출산·입양 가구',
          incomeCap: 130000000, ratio: 80,
          depositCapMetro: 500000000, depositCapOther: 400000000,
          maxMetro: 300000000, maxOther: 300000000,
          rate: '연 1%대 초반~3%대 (소득 구간별)' },
      ],
      jeonseFundSource: 'https://nhuf.molit.go.kr',

    },

    // ── 아래는 reference: 각 계산기 코드에 동일 값 존재(점진 이관 대상) ──

    // 취득세 (주택, 지방세법) consumed — calcAcquisitionTax()가 직접 읽는다
    acquisitionTax: {
      base: { under6eok: 1.0, over9eok: 3.0 }, // 6억↓ 1%, 6~9억 누진, 9억↑ 3%
      heavy: { twoHomeRegulated: 8.0, threeHomeRegulated: 12.0, threeHomeNonReg: 8.0, fourPlus: 12.0 },
      nonHouse: 4.0, // 비주택 본세(%)
      ruralTaxOver85: 0.2, // 85㎡ 초과 농특세(%)

      // ── 생애최초 주택 취득 감면 (지방세특례제한법 제36조의3) ──
      //  일반 감면 한도 200만원. 다만 소형·비아파트(도시형생활주택·다가구 등) 및
      //  인구감소지역 주택은 300만원 한도가 적용될 수 있다.
      firstHomeRelief: {
        priceMax: 1200000000,   // 취득 당시 가액 상한(원)
        deductMax: 2000000,     // 일반 한도(원)
        smallHouseDeductMax: 3000000, // 소형 비아파트·인구감소지역 한도(원)
        smallHouseAreaMaxSqm: 60,     // 소형주택 판정 전용면적(㎡)
        smallHousePriceMaxMetro: 300000000,    // 수도권 소형주택 가액 상한(원)
        smallHousePriceMaxOther: 200000000,    // 비수도권 소형주택 가액 상한(원)
        effectiveFrom: '2025-01-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-07-30',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '지방세특례제한법 제36조의3 (생애최초 주택 취득에 대한 감면)',
      },

      // ── 출산·양육 가구 주택 취득세 감면 (지방세특례제한법 제36조의5) ──
      //  자녀 출산일 전후 일정 기간 내 취득한 12억원 이하 1가구 1주택 → 최대 500만원 감면
      childbirthRelief: {
        priceMax: 1200000000,
        deductMax: 5000000,
        validUntil: '2028-12-31',
        effectiveFrom: '2024-01-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-07-30',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '지방세특례제한법 제36조의5 (출산·양육을 위한 주택 취득에 대한 감면)',
      },

      // ── 지방 준공 후 미분양 주택 한시 감면 ──
      //  ⚠ 전국 일률 50%가 아니다. 법정 감면율은 25%이고, 지방자치단체 조례로
      //    최대 25%p가 추가 감면되어 최종 25~50% 범위가 된다.
      //    조례를 확인하지 못하면 법정 25%만 반영하고 결과에 그 사실을 밝힌다.
      //  요건: 사업주체로부터 최초 유상취득 · 수도권 밖 · 준공 후 미분양 ·
      //        실제 입주 사실 없음(입주 기간 1년 미만) · 전용 85㎡ 이하 · 취득가 6억 이하 ·
      //        개인(법인·단체 제외)
      unsold2026Relief: {
        areaMaxSqm: 85,
        priceMax: 600000000,
        statutoryRatio: 0.25,        // 법률에 따른 기본 감면율
        localMaxExtraRatio: 0.25,    // 조례로 추가 가능한 최대 감면율
        localExtraOptions: [0, 0.10, 0.25], // UI 선택지(조례 미확인 시 0)
        maxTotalRatio: 0.50,         // 법정 + 조례 상한
        discountRatio: 0.50,         // (레거시) 이전 버전 호환용 최대치
        excludeHeavySurcharge: true, // 다주택 취득세 중과 제외
        metroExcluded: true,         // 수도권은 대상 아님
        validUntil: '2026-12-31',
        effectiveFrom: '2026-01-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-07-30',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '지방세특례제한법 — 지방 준공 후 미분양 주택 취득세 한시 감면(법정 25% + 조례 최대 25%)',
      },

      // ── 취득 원인별 세율 체계 ──
      //  ⚠ '신축'을 한 덩어리로 묶으면 안 된다. 직접 신축(원시취득 2.8%)과
      //    시행사로부터 분양받은 신축주택(유상거래 1~3% 또는 중과)은 세율 체계가 다르다.
      acqTypes: {
        purchase: { label: '매매(유상거래)', rateBasis: 'progressive-1to3' },
        presale:  { label: '분양받은 신축주택', rateBasis: 'progressive-1to3',
          note: '시행사·건설사로부터 분양받아 소유권을 취득하면 유상거래 주택 취득(1~3% 또는 중과)입니다.' },
        original: { label: '직접 신축·증축한 건축물', rate: 2.8,
          note: '건축주가 직접 신축·증축해 원시취득한 경우입니다.' },
        redevelop:{ label: '재개발·재건축 조합원 취득', rateBasis: 'mixed',
          note: '종전 토지·건물 지분과 추가분담금(원시취득)의 과세표준을 나누어 판정해야 합니다. 본 계산기는 개략 추정만 제공합니다.' },
        inherit:  { label: '상속', rate: 2.8, specialRate: 0.8 },
        gift:     { label: '증여(무상취득)', rate: 3.5, heavyRate: 12.0 },
      },

      // ── 증여(무상취득) 과세표준과 중과 판정 기준은 서로 다른 값이다 ──
      //  세액 계산: 시가인정액 (지방세법 제10조의2 — 매매사례가·감정가·경매가 등)
      //  12% 중과 판정: 시가표준액 (지방세법 제13조의2 제2항 — 조정대상지역 3억원 이상)
      //  → 하나의 'price'로 둘을 겸하면 시가인정액이 3억을 넘고 시가표준액이 3억 미만인
      //    흔한 경우에 중과가 잘못 걸린다. 반드시 분리해 입력받는다.
      giftAcquisition: {
        standardRate: 0.035,
        heavyRate: 0.12,
        heavyStdValueThreshold: 300000000, // 시가표준액 3억원 이상
        heavyRequiresRegulated: true,
        heavyRequiresDonorMultiHome: true, // 1세대 1주택자가 배우자·직계존비속에게 증여하면 제외
        baseIsMarketValue: true,           // 과세표준 = 시가인정액
        // 부담부증여: 승계채무액은 유상취득, 나머지는 무상취득으로 나뉜다.
        burdenedGiftSplit: true,
        effectiveFrom: '2023-01-01', // 무상취득 과세표준 시가인정액 전환
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-08-02',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '지방세법 제10조의2(무상취득 과세표준)·제13조의2 제2항(조정대상지역 3억원 이상 주택 무상취득 중과)',
      },

      effectiveFrom: '2026-01-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-07-30',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '지방세법 제11·15조, 지방세특례제한법 제36조의3·제36조의5',
    },

    // 양도소득세 (소득세법) consumed
    transferTax: {
      onlyHomeExemptCap: 1200000000, // 1세대1주택 비과세 한도(원)
      shortTermHouse: { under1y: 70, under2y: 60 }, // 단기 세율(%)
      shortTermNonHouse: { under1y: 50, under2y: 40 },
      basicDeduct: 2500000, // 기본공제(원)
      localTaxRate: 10, // 지방소득세(국세의 %)

      // 장기보유특별공제 표2(1세대1주택) 거주기간 공제
      //  ⚠ 거주 2년 이상 3년 미만 구간(8%)이 존재한다. 3년부터 시작하면 과다 계산된다.
      ltDeductResidence: {
        minYears: 2,
        under3yRate: 0.08,     // 2년 이상 3년 미만
        from3yBaseRate: 0.12,  // 3년 이상 12%
        perYearRate: 0.04,     // 이후 연 4%p
        maxRate: 0.40,
        source: '소득세법 제95조 제2항 [표2]',
      },

      // 다주택 양도세 중과 한시 유예 + 경과규정
      //  ⚠ 잔금일이 유예 종료일 다음 날이라고 무조건 중과되는 것이 아니다.
      //    유예 종료일까지 계약·계약금 수령을 마쳤다면 일정 기간 내 양도까지 유예가 이어진다.
      multiHomeSurchargeWaiverUntil: '2026-05-09',
      multiHomeSurchargeWaiverMinHoldYears: 2,
      multiHomeSurchargeGrace: {
        contractBy: '2026-05-09',        // 이 날짜까지 매매계약 + 계약금 수령
        transferWithinMonths: 4,         // 계약일부터 4개월 이내 양도
        newRegulatedWithinMonths: 6,     // 일부 신규 조정대상지역은 6개월
        landPermitApplyBy: '2026-05-09', // 토지거래허가 대상은 이 날까지 허가 신청
        landPermitWithinMonths: 6,
        effectiveFrom: '2026-05-10',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-07-30',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '소득세법 시행령 부칙 — 다주택자 중과 한시 배제 경과규정',
      },

      // ── 2026년 개정 소득세법 (법률 제22151호, 2026-12-22 공포 · 2027-01-01 시행) ──
      //  시행일은 하나지만 항목마다 적용되는 **양도일**이 다르다. 계산기는 양도일로 고른다.
      //    2026-05-10~12-31 양도 + 2027년 이후 예정·확정신고 → 다주택 가산 5·10%p (부칙 제14조)
      //    2027년 양도 → 다주택 가산 5·10%p, 10년 거주 1주택 기본공제 2,500만원
      //    2028년 양도 → 다주택 가산 10·15%p, 장기거주 소득공제 1단계(한도 20억)
      //    2029년 이후 → 다주택 가산 20·30%p 복귀, 거주기간만 공제(한도 10억)
      //  과거 양도분은 종전 규정 그대로 계산돼야 하므로 위의 현행 값을 덮어쓰지 않는다.
      act2026: {
        multiHomeSurcharge: {
          minHoldYears: 2, // 정부안 기준. 법률은 「대통령령으로 정하는 주택」 — 시행령 확정 전
          periods: [
            { from: '2027-01-01', to: '2027-12-31', two: 0.05, three: 0.10 },
            { from: '2028-01-01', to: '2028-12-31', two: 0.10, three: 0.15 },
          ],
          transitional: {
            transferFrom: '2026-05-10', transferTo: '2026-12-31', fileFrom: '2027-01-01',
            two: 0.05, three: 0.10,
          },
        },
        longResidenceBasicDeduct: {
          from: '2027-01-01', minLiveYears: 10, priceMax: 3000000000, amount: 25000000,
        },
        // 공제율: under3y = 2년 이상 3년 미만, from3y = 3년 이상 4년 미만, 이후 1년마다 perYear
        ltDeductPhases: [
          { from: '2028-01-01', to: '2028-12-31', cap: 2000000000,
            oneHome:    { hold: { from3y: 0.06, perYear: 0.02, max: 0.20 },
                          live: { under3y: 0.12, from3y: 0.18, perYear: 0.06, max: 0.60 }, combine: 'sum' },
            otherHouse: { hold: { from3y: 0.03, perYear: 0.01, max: 0.15 },
                          live: { under3y: 0.04, from3y: 0.06, perYear: 0.02, max: 0.30 }, combine: 'max' } },
          { from: '2029-01-01', to: null, cap: 1000000000,
            oneHome:    { live: { under3y: 0.16, from3y: 0.24, perYear: 0.08, max: 0.80 }, combine: 'sum' },
            otherHouse: { live: { under3y: 0.04, from3y: 0.06, perYear: 0.02, max: 0.30 }, combine: 'max' } },
        ],
        decreePending: true, // 시행령 개정 전 — 대상 주택 범위 등 세부 요건 미확정
        effectiveFrom: '2027-01-01',
        status: RULE_STATUS.ENACTED_FUTURE,
        reviewedAt: '2026-12-26',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '소득세법 일부개정법률(법률 제22151호, 2026.12.22 공포) 제95조·제103조·제104조 제8항 및 부칙 — 법제처 제정·개정이유, 국회예산정책처 「2026년 개정세법 심의 결과」(2026.12.8) 대조',
      },

      // 배우자·직계존비속 증여재산 이월과세 (소득세법 제97조의2)
      //  증여받은 부동산을 일정 기간 내 양도하면 증여자의 취득가액이 이월 적용된다.
      carryoverBasis: {
        withinYears: 10,
        appliesTo: '배우자 또는 직계존비속으로부터 증여받은 토지·건물·부동산에 관한 권리',
        effectiveFrom: '2023-01-01',
        status: RULE_STATUS.CURRENT,
        reviewedAt: '2026-07-30',
        jurisdiction: 'KR',
        confidence: 'verified',
        source: '소득세법 제97조의2 (양도소득의 필요경비 계산 특례)',
      },

      effectiveFrom: '2026-01-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-07-30',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '소득세법 제55·95·97조의2·제104조',
    },

    // ── 주택분 종합부동산세 (개인) consumed — calcComprehensiveTax() ──
    //  과세기준일은 매년 6월 1일이다. 계산기는 「다음 과세기준일이 속한 해」의 규정을 쓴다.
    //  ⚠ 2023년분부터 조정대상지역 2주택은 중과세율 대상이 아니다. 높은 세율표는 3주택 이상만.
    comprehensiveTax: {
      ruralSurtax: 0.20, // 농어촌특별세
      years: [
        { from: 2023, to: 2026,
          fairRatio: 0.60, fairRatioHeavy: 0.60,
          oneHome: { liableOver: 1200000000, deductResident: 1200000000, deductNonResident: 1200000000 },
          other:   { liableOver: 900000000,  deductBase: 900000000, deductResidentExtra: 0 },
          general: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.010], [2500000000, 0.013], [5000000000, 0.015], [9400000000, 0.020], [Infinity, 0.027]],
          threePlus: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.010], [2500000000, 0.020], [5000000000, 0.030], [9400000000, 0.040], [Infinity, 0.050]] },
        { from: 2027, to: 2027,
          fairRatio: 0.70, fairRatioHeavy: 0.70,
          oneHome: { liableOver: 1400000000, deductResident: 1400000000, deductNonResident: 1200000000 },
          other:   { liableOver: 900000000,  deductBase: 400000000, deductResidentExtra: 500000000 },
          general: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.013], [2500000000, 0.015], [5000000000, 0.020], [9400000000, 0.027], [Infinity, 0.035]],
          threePlus: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.013], [2500000000, 0.020], [5000000000, 0.030], [9400000000, 0.040], [Infinity, 0.050]] },
        { from: 2028, to: null,
          // 80%: 3주택 이상 또는 조정대상지역 주택 보유자(1세대 1주택 제외) — 시행령 예정 수치
          fairRatio: 0.70, fairRatioHeavy: 0.80,
          oneHome: { liableOver: 1400000000, deductResident: 1400000000, deductNonResident: 1200000000 },
          other:   { liableOver: 900000000,  deductBase: 400000000, deductResidentExtra: 500000000 },
          general: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.013], [2500000000, 0.020], [5000000000, 0.030], [9400000000, 0.040], [Infinity, 0.050]],
          threePlus: [[300000000, 0.005], [600000000, 0.007], [1200000000, 0.013], [2500000000, 0.020], [5000000000, 0.030], [9400000000, 0.040], [Infinity, 0.050]] },
      ],
      fairRatioNote: '2027년분 공정시장가액비율은 법정 하한 70%로 계산했습니다. 실제 비율은 시행령으로 확정됩니다.',
      effectiveFrom: '2023-01-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-12-26',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '종합부동산세법 제7·8·9조, 종합부동산세법 일부개정법률(법률 제22153호, 2026.12.22 공포 · 2027년분부터) — 국회예산정책처 「2026년 개정세법 심의 결과」 대조',
    },

    // 인지세 (인지세법 제3조) reference — 구간별 정액(원)
    stampDuty: [
      { upTo: 10000000, amount: 0 },
      { upTo: 30000000, amount: 20000 },
      { upTo: 50000000, amount: 40000 },
      { upTo: 100000000, amount: 70000 },
      { upTo: 1000000000, amount: 150000 },
      { upTo: Infinity, amount: 350000 },
    ],

    // ── 상속·증여 (상속세 및 증여세법) consumed ──
    //  ⚠ 상속세 배우자 상속공제는 '순재산 × 30%'가 아니다.
    //    min(실제 상속받은 금액, 법정상속분 한도, 30억)이며 최소 5억이 보장된다.
    //    가족 구성·분할 방식에 따라 결과가 크게 달라져 단일 값 대신 범위로 제시한다.
    inheritGift: {
      lumpSumDeduct: 500000000,   // 일괄공제(원)
      basicDeduct: 200000000,     // 기초공제(원)
      childDeduct: 50000000,      // 자녀 1인당 인적공제(원)
      spouseMinDeduct: 500000000, // 배우자 최소 공제(원)
      spouseMaxDeduct: 3000000000,// 배우자 공제 상한(원)
      spouseStatutoryShareBonus: 0.5, // 배우자 법정상속분 가산(자녀 1인 대비 1.5)
      // 증여재산공제 (10년 합산 기준, 원)
      giftDeduct: {
        spouse: 600000000,
        adult: 50000000,   // 직계존비속(성년)
        minor: 20000000,   // 직계존비속(미성년)
        other: 10000000,   // 기타 친족 — 6촌 이내 혈족·4촌 이내 인척
      },
      // ⚠ 기타친족 1천만원 공제는 '친족'에게만 적용된다. 완전한 비친족(타인) 증여는
      //   증여재산공제가 없다. UI에서 반드시 구분해야 한다.
      otherRequiresKinship: true,
      strangerDeduct: 0,
      // 혼인·출산 증여재산공제 (상증법 제53조의2) — 혼인 + 출산 합산 1억원 한도
      marriageBirthDeduct: { max: 100000000, source: '상속세 및 증여세법 제53조의2' },
      // 세대생략 할증 (상증법 제57조)
      generationSkipSurcharge: {
        base: 0.30,          // 손자녀 등 세대생략 증여 30% 할증
        minorHighValue: 0.40,// 미성년자가 20억원 초과를 받는 경우 40%
        minorHighValueOver: 2000000000,
      },
      // 10년 합산 과세 (상증법 제47조 제2항) + 기납부세액공제 (제58조)
      priorGiftAggregation: {
        withinYears: 10,
        sameDonorIncludesSpouseOfLineal: true, // 직계존속은 그 배우자를 동일인으로 봄
        creditPriorTaxPaid: true,
        source: '상속세 및 증여세법 제47조·제58조',
      },
      effectiveFrom: '2026-01-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-07-30',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '상속세 및 증여세법 제18조의2·제19조·제47조·제53조·제53조의2·제57조·제58조',
    },

    // ── 중개보수 (공인중개사법 시행규칙 [별표1~3]) consumed ──
    //  주택 상한요율은 시·도 조례로 정하며 아래는 서울특별시 기준.
    //  주택 외(오피스텔·상가·토지)는 조례가 아닌 법령 상한(0.9% 이내 협의)이 적용된다.
    brokerage: {
      // 월세·보증부 월세 거래금액 환산 (시행규칙 제20조 제4항)
      //  거래금액 = 보증금 + 월세 × 100. 다만 그 금액이 5천만원 미만이면 월세 × 70으로 환산.
      monthlyRentMultiplier: 100,
      monthlyRentMultiplierLow: 70,
      monthlyRentLowThreshold: 50000000,
      // 주거용 오피스텔(전용 85㎡ 이하 + 부엌·화장실·목욕시설 구비): 매매 0.5%, 임대차 0.4%
      officetelResidential: { sale: 0.005, lease: 0.004, areaMaxSqm: 85 },
      // 그 밖의 중개대상물(상가·토지·업무용 오피스텔): 0.9% 이내에서 협의
      otherPropertyMaxRate: 0.009,
      vatRate: 0.10,
      vatNote: '부가가치세는 중개업자가 일반과세자일 때 10%가 붙습니다. 간이과세자는 통상 4%(업종별 부가율) 수준이거나 별도 청구하지 않는 경우도 있어 반드시 확인하세요.',
      partyNote: '중개보수는 매도인·매수인(임대인·임차인)이 각각 부담합니다. 아래 금액은 “1인당” 부담액입니다.',

      // ── 시·도 선택 ──
      //  주택 중개보수 상한요율은 「공인중개사법 시행규칙 [별표1]」이 정한 범위에서
      //  각 시·도 조례로 정한다. 2021.10.19 국토교통부 개선안 이후 대부분의 시·도가
      //  동일한 요율표를 채택했지만 조례는 시·도마다 별개이므로 확정할 수 없다.
      //  → 기본값은 서울, 다른 시·도는 "같은 요율표로 계산했으나 조례 확인 필요"로 표시한다.
      defaultRegion: 'KR-11',
      regions: [
        { key: 'KR-11', name: '서울특별시', verified: true,  ordinance: '서울특별시 주택 중개보수 등에 관한 조례', link: 'https://land.seoul.go.kr/land/broker/brokerageCommission.do' },
        { key: 'KR-41', name: '경기도',     verified: false, ordinance: '경기도 부동산 중개보수 등에 관한 조례', link: 'https://gris.gg.go.kr/reb/selectRebRateView.do' },
        { key: 'KR-28', name: '인천광역시', verified: false, ordinance: '인천광역시 부동산 중개보수 등에 관한 조례', link: 'https://www.incheon.go.kr/build/BU060102/274' },
        { key: 'KR-26', name: '부산광역시', verified: false, ordinance: '부산광역시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-27', name: '대구광역시', verified: false, ordinance: '대구광역시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-30', name: '대전광역시', verified: false, ordinance: '대전광역시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-29', name: '광주광역시', verified: false, ordinance: '광주광역시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-31', name: '울산광역시', verified: false, ordinance: '울산광역시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-50', name: '세종특별자치시', verified: false, ordinance: '세종특별자치시 주택 중개보수 등에 관한 조례' },
        { key: 'KR-43', name: '충청북도',  verified: false, ordinance: '충청북도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-44', name: '충청남도',  verified: false, ordinance: '충청남도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-45', name: '전북특별자치도', verified: false, ordinance: '전북특별자치도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-46', name: '전라남도',  verified: false, ordinance: '전라남도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-47', name: '경상북도',  verified: false, ordinance: '경상북도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-48', name: '경상남도',  verified: false, ordinance: '경상남도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-42', name: '강원특별자치도', verified: false, ordinance: '강원특별자치도 주택 중개보수 등에 관한 조례' },
        { key: 'KR-49', name: '제주특별자치도', verified: false, ordinance: '제주특별자치도 주택 중개보수 등에 관한 조례' },
      ],
      regionNote: '주택 중개보수 상한요율은 시·도 조례로 정합니다. 이 계산기는 서울특별시 조례 요율표를 기준으로 계산하며, 2021.10.19 국토교통부 개선안 이후 대부분의 시·도가 같은 요율을 채택했습니다. 다만 조례는 시·도마다 별개이므로 서울 외 지역은 해당 시·도 조례를 확인하세요.',
      regionUnverifiedWarn: '선택한 시·도 조례 요율표를 1차 출처로 대조하지 못했습니다. 서울특별시 조례 요율표로 계산한 참고값이며, 해당 시·도 조례로 확인하세요.',
      // 주택 외(오피스텔·상가·토지)는 조례가 아닌 법령 상한이라 시·도와 무관하다.
      regionAppliesTo: ['sale', 'jeonse', 'monthly'],

      effectiveFrom: '2021-10-19',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-07-30',
      jurisdiction: 'KR-11', // 서울특별시 조례 기준
      confidence: 'verified',
      source: '공인중개사법 시행규칙 제20조 및 [별표], 서울특별시 주택 중개보수 조례',
    },

    // ── 전월세 전환율 (주택임대차보호법 제7조의2) consumed ──
    //  법정 상한 = min(연 10%, 한국은행 기준금리 + 2%p)
    //  ⚠ 이 상한은 '기존 계약의 전세 → 월세 전환' 시 적용되는 법정 한도이며,
    //    신규 계약의 시장 전환율과는 다르다. 화면에서 반드시 분리해 표시할 것.
    jeonseConversion: {
      baseRatePct: 3.25,      // 한국은행 기준금리(%) — 2026-11-26 금통위 3.00 → 3.25 인상
      baseRateAsOf: '2026-11-26',
      addPct: 2.0,            // 대통령령으로 정하는 이율(%p)
      hardCapPct: 10.0,       // 법정 절대 상한(%)
      marketDefaultPct: 6.0,  // 시장 비교용 기본값(법정 상한 아님)
      effectiveFrom: '2020-09-29',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-12-26',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '주택임대차보호법 제7조의2, 같은 법 시행령 제9조 / 한국은행 기준금리',
    },

    // ── 전세보증금 반환보증 (HUG) — 보증금 안전 점검 consumed ──
    //  주택가격 × 90% − 선순위채권 등이 보증한도이고, 보증금 전액이 그 안에 들어와야 한다.
    //  흔히 말하는 "공시가격 126%"는 규정의 숫자가 아니라 공시가격 140% × 90% 다. 아파트는
    //  KB·부동산테크 시세가 먼저라 시세가 있으면 공시가격을 쓰지 않는다.
    depositGuarantee: {
      ratioPct: 90,             // 주택가격 대비 (보증금 + 선순위채권)
      seniorMaxPct: 60,         // 선순위채권 / 주택가격
      houseSeniorMaxPct: 80,    // 단독·다가구: 선순위채권 + 다른 세입자 선순위 보증금
      officialPct: 140,         // 공시가격(오피스텔은 기준시가)에 곱하는 비율
      depositCapMetro: 700000000,
      depositCapOther: 500000000,
      // 월세가 있으면 보증금 상한을 볼 때 환산 보증금(보증금 + 월세×12÷전환율)을 쓴다.
      conversionRates: [
        { from: '2027-01-01', ratePct: 6.7 },
        { from: '2026-07-01', ratePct: 6.5 },
      ],
      // 보증금 구간별 연 보증료율(%) — [부채비율 70% 이하, 80% 이하, 80% 초과]
      feeRates: [
        { upTo: 100000000, apt: [0.097, 0.117, 0.137], other: [0.111, 0.142, 0.172] },
        { upTo: 200000000, apt: [0.102, 0.124, 0.146], other: [0.117, 0.151, 0.184] },
        { upTo: 500000000, apt: [0.107, 0.131, 0.154], other: [0.124, 0.161, 0.197] },
        { upTo: Infinity, apt: [0.113, 0.138, 0.164], other: [0.132, 0.172, 0.211] },
      ],
      effectiveFrom: '2026-07-01',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-12-26',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '주택도시보증공사 전세보증금반환보증 상품안내 https://www.khug.or.kr/hug/web/ig/dr/igdr000001.jsp',
    },

    // ── 청약가점제 (주택공급에 관한 규칙 [별표1]) consumed ──
    subscription: {
      maxScore: 84,
      noHomeMax: 32,      // 무주택기간 (최대 32점)
      dependentsMax: 35,  // 부양가족 (최대 35점)
      accountMax: 17,     // 청약통장 가입기간 (최대 17점)
      // 배우자 청약통장 가입기간의 50%를 합산 (최대 3점). 합산 후에도 통장 점수 상한 17점.
      spouseAccountRatio: 0.5,
      spouseAccountMaxPoints: 3,
      effectiveFrom: '2024-03-25',
      status: RULE_STATUS.CURRENT,
      reviewedAt: '2026-07-30',
      jurisdiction: 'KR',
      confidence: 'verified',
      source: '주택공급에 관한 규칙 제28조 및 [별표1] (배우자 통장 가입기간 합산)',
    },

    // 변경 이력
    changelog: [
      { date: '2026-12-26', note: 'HUG 전세보증금 반환보증 기준 신설(보증금 안전 점검). HUG 전세대출 한도를 지역·우대·1주택으로 나눔 — 수도권 밖 4억→3.2억.' },
      { date: '2026-12-26', note: '2026년 개정 소득세법(제22151호)·종합부동산세법(제22153호) 반영: 양도일별 다주택 가산세율(2027년 5·10%p, 2028년 10·15%p), 장기거주 소득공제, 10년 거주 기본공제, 2027년분 종부세. 종부세 추정에서 조정대상지역 2주택에 3주택 세율을 적용하던 오류 수정.' },
      { date: '2026-12-26', note: '한국은행 기준금리 3.00→3.25%(2026-11-26) 반영 — 전월세전환율 법정 상한 5.00→5.25%. 지방 주담대 스트레스 DSR 2단계 2027-06-30까지 연장. 2027년 1월 시행 DSR 인정소득·1주택 전세대출 보증 기준 추가.' },
      { date: '2026-11-24', note: '한국은행 2026-10-22 통화정책방향(기준금리 3.00% 유지) 반영. 전월세전환율 법정 상한 5.00%. 다른 규정 검토일은 변경하지 않음. https://www.bok.or.kr/portal/bbs/P0000559/view.do?menuNo=200690&nttId=11065823' },
      { date: '2026-08-17', note: '계산기 전수 감사 + 공식 근거 기반 검증 체계 구축(docs/calculator-audit-2026-08-17.md). 법령에서 독립적으로 다시 구현한 Reference Formula(scripts/reference/)가 기대값을 만들고, golden 64건·boundary 31건·invariant 46건·parity 12건·versioning 12건이 CI에서 이를 강제합니다. 발견·수정한 오류 5건: ① 취득세 6~9억 누진세율의 법정 반올림 누락(지방세법 제11조①8호 나목 "소수점 이하 다섯째 자리에서 반올림하여 넷째 자리까지") — 7억 주택 기준 취득세가 25,666원 적게 나오던 오류. ② 양도세 장기보유특별공제 표1이 소수 연수를 보간해 3.5년 보유가 7%로 계산되던 오류(법정 6%, 연 단위 구간표) — 공제 과다 = 세액 과소. ③ 보유·거주기간을 365.2425로 나눠 취득일 응당일이 「1년 미만」으로 분류되던 오류 — 70% 단기세율이 잘못 적용됐다. 응당일 기준 정수 연수로 교체(소득세법 제95조④). ④ 1세대1주택 비과세에서 취득 당시 조정대상지역 주택의 거주 2년 요건(소득세법 시행령 제154조①)이 빠져 있어, 거주하지 않은 조정지역 취득 1주택자에게 세액 0을 표시하던 오류 — 입력을 신설하고 판정 근거를 결과에 노출. ⑤ DSR 계산기가 산정만기 상한을 적용하지 않아 만기일시 주담대에 30년을 입력하면 연간 원금이 법정(대출액÷10년)의 1/3로 잡히던 오류 — DSR 과소 = 대출 여력 과대 산출. 아울러 규정에 CURRENT/ENACTED_FUTURE/PROPOSED/EXPIRED 시점 구분을 도입해 시행 전 제도가 현행 계산에 섞이지 않도록 막고, dsr.html·registration-cost.html의 하드코딩 수치 10건을 rates.js로 이관했습니다.' },
      { date: '2026-08-16', note: '원금균등 상환의 DSR 산입액을 한도 계산과 같은 「연평균 원리금」((원금 + 총이자) ÷ 대출연수)으로 통일. 종합 대시보드의 DSR 표시와 DSR 계산기가 원금균등만 「첫 회차 × 12」로 잡고 있어서, 같은 화면의 「예상 주담대 최대한도」(연평균 기준)와 서로 다른 산식으로 나왔습니다 — 대출 5.86억·원금균등 30년·연 3.83%·소득 1.197억 기준 DSR 39.0%로 표시되던 것이 29.9%로 바로잡힙니다(연 41,634,242원 → 30,786,405원). 연평균 방식은 실사용자 은행 DSR 원장(본건 원리금 39,688,960원)과 6원 차이로 일치합니다. 원리금균등은 매달 상환액이 같아 값이 달라지지 않습니다. 자금계획 탭도 매수 탭의 상환 방식을 그대로 따르도록 고쳤습니다(예전에는 원리금균등으로 고정).' },
      { date: '2026-08-02', note: '실사용자 제보로 확인된 계산 오류 2건 수정. ① LTV·가격대별 한도의 판정 기준을 매매가가 아니라 「대출 신청일 기준 시가」(KB부동산 일반평균가·한국부동산원)로 명시하고, 종합계산기에 KB시세 입력을 분리 신설 — 매매가 15.65억·신청일 시가 15억인 주택이 15~25억 구간(4억)에 잘못 걸려 한도가 2억 적게 나오던 오류. ② 유가증권(주식)담보대출·예적금담보대출·보험계약대출을 DSR 산정에서 완전 제외 — 주식담보대출을 「원금÷8년 + 이자」로 산입해 DSR을 부풀리고 주담대 한도를 깎던 오류. ③ 스트레스 DSR이 실제로 한도를 줄였는지(줄였다면 얼마나) 결과에 표시 — 가격대별 한도·LTV가 결정 요인이면 스트레스 영향은 0이다.' },
      { date: '2026-08-02', note: '적용 대상 요건 명시. ① DSR·스트레스 DSR이 "어떤 대출에 붙는지"를 결과에 표시 — 차주단위 DSR은 총 대출 1억원 초과 시 적용, 전세·중도금·예적금담보·서민금융 등은 DSR 산정 제외, 신용대출 스트레스는 잔액 1억원 초과분만. 계산은 보수적으로 항상 DSR을 적용하되 요건 미해당 시 실제 한도가 더 높을 수 있음을 밝힌다. ② 가격대별 한도·LTV 하향이 「주택구입 목적」 주담대에만 적용됨을 명시 — 생활안정자금·이주비·중도금대출은 대상 밖. ③ 등기신청 수수료에서 금액 미확인 「전자신청」 선택지 제거(방문 18,000·e-Form 15,000만 유지, 보수적으로 방문이 기본값).' },
      { date: '2026-08-02', note: '대출·등기·증여 정확성 정비. ① 규제지역 일반 LTV 50%→40%(10·15 대책), 생애최초 전국 70%(6·27 대책, 비규제 80% 표기 정정), 수도권 1주택 미처분·다주택 0%. ② 스트레스 가산금리 수도권·규제지역 1.5%p→3.0%p, 지방 비규제 0.75%p로 분리하고 금리유형별 적용비율 추가. ③ 지역 구분을 「수도권 비규제 / 규제지역 / 지방 비규제」 3분류로 세분화 — 가격대별 한도는 수도권·규제지역만 적용. ④ 경과규정(2025.10.15 이전 계약·신청접수)·대환을 사용자 입력으로 분리. ⑤ 법무사 기본보수에 20억·200억 초과 구간 추가(10억 초과 0.05% 고정 오류 수정)하고 대행수수료·실비·부가세를 별도 항목으로 분리. ⑥ 등기신청 수수료를 신청 방식별(방문 18,000 / e-Form 15,000 / 전자)로 구분(2025.8.1 인상 반영). ⑦ 국민주택채권 할인율의 seed·수집실패 값을 실시간 값으로 표시하지 않도록 예시값으로 분리. ⑧ 증여 취득세를 시가인정액(과세표준)·시가표준액(중과 판정)·승계채무액(부담부증여)으로 분리. ⑨ 양도세 공동명의 지분율 입력, 보유·거주기간 날짜 기준 계산. ⑩ 중개보수 시·도 선택 구조 추가.' },
      { date: '2026-07-30', note: '세무 정확성 정비(P0). ① 지방 미분양 감면을 전국 일률 50%→법정 25%+조례 추가 0~25%로 분리. ② 취득 원인에 「분양받은 신축주택(유상거래)」·「재개발 조합원」 추가 — 직접 신축(원시취득 2.8%)과 구분. ③ 양도세 장특공 거주 2년~3년 미만 8% 구간 추가. ④ 2026.5.9 다주택 중과 경과규정(계약일·계약금·토지거래허가) 반영. ⑤ 경매 계산기 취득세를 calcAcquisitionTax 공통 함수로 통합. ⑥ 상속세 배우자공제를 법정상속분 기반 범위 추정으로 교체. ⑦ 증여세 10년 합산 누진·기납부세액공제·혼인출산공제·세대생략 할증 반영. ⑧ 생애최초 300만원·출산양육 500만원 감면 추가. ⑨ 중개보수 월세 환산·오피스텔·상가/토지·협의요율. ⑩ 청약 배우자 통장 합산. ⑪ 전월세 법정 상한 분리 표시.' },
      { date: '2026-06-16', note: '등기비용 계산기에 취득세·지방교육세·농어촌특별세 통합(취득세 포함 토글, 주택수·조정·85㎡·생애최초 입력) — 총 등기비용 한 번에 산정.' },
      { date: '2026-06-16', note: '법무사 기본보수를 대한법무사협회 보수표 2024.9.12 시행 기준으로 갱신(5천만↓ 21만 정액·구간별 누진 0.10→0.05%, 임의 상한 1.5백만 제거). 등기·종합 계산기 공통 적용.' },
      { date: '2026-06-14', note: '국민주택채권 고객부담률 기본값 8.7%→15%로 갱신(최근 시장 수준 반영, 매일 변동·수정 가능). 전세대출 한도 계산기에 보증기관(HF/HUG/SGI) 선택 기능 추가(전체 비교 기본).' },
      { date: '2026-06-13', note: '국민주택채권 매입금액 만원 단위 절상 적용 + 지역(특별시·광역시/그 밖의 지역) 매입률 구분. 양도세 장기보유특별공제 표1 정정(연 2%·3년 6%~15년 30%).' },
      { date: '2026-06-04', note: '대출 한도 규정 블록 신설(LTV·가격대별 한도·스트레스 DSR·전세 보증기관 HF/HUG/SGI).' },
      { date: '2026-06-03', note: '취득세 계산기에 취득원인(상속·증여·신축)·일시적 2주택 반영. 생애최초 감면 근거를 제36조의3으로 정정.' },
      { date: '2026-06-02', note: '단일 데이터 파일 신설. 국민주택채권 할인율 기본값 8.7%로 갱신. DSR/RTI 임계값 분리.' },
    ],
  };
})();
