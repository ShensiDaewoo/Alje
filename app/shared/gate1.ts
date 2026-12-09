// 관문 1(금융 없음) 업체 도구와 시연 측정의 서버–화면 계약. app/server/src/gate1.ts 와 app/web/src/api/gate1.ts 가 같이 쓴다.
// 업체 자신의 장부(허가 줄·매출 장부·은행 내역)를 tools/reconcile.py 로 맞춰 본 결과는 체인에 보내지 않고 점수에도 들어가지 않는다.

/** POST /api/gate1/ledger 와 /api/gate1/ledger/form7 의 본문. CSV 칸은 tools/reconcile.py 머리말과 같다 */
export type LedgerInput = {
  permits: string;      // 허가 줄 CSV: permit_no, line_no, vessel, loaded_on, amount, buyer[, permit_total, krw, source_file, source_page]
  invoices: string;     // 매출 장부(송장) CSV: invoice_no, permit_no, line_no, debtor, amount, issued_on, due_on
  bank: string;         // 은행 입금 CSV: paid_on, remitter, amount, memo
  aliases?: string;     // 별칭 CSV(선택): debtor, remitter_alias
  asof?: string;        // 기준일 YYYY-MM-DD(비우면 오늘, 한국 시각)
  bankCharge?: string;  // 은행 수수료로 볼 부족분 상한(통화 단위, 기본 0)
};

/** 화면에 보이는 입금 상태. reconcile.py 의 전액·부분·없음·만기 지남에 "늦게 입금"(전액이지만 마지막 입금이 만기 뒤)을 더했다 */
export type LedgerState = 'paid' | 'paidLate' | 'partial' | 'unpaid' | 'overdue';
export const LEDGER_STATE_LABEL: Record<LedgerState, string> = {
  paid: '입금됨', paidLate: '늦게 입금', partial: '일부 입금', unpaid: '입금 대기(만기 전)', overdue: '만기 지남, 입금 미확인',
};

export type LedgerPayment = { date: string; remitter: string; amount: string; memo: string; byAmount: boolean; byAlias: boolean; charge: string };
export type LedgerRow = {
  invoiceNo: string; permitNo: string; lineNo: string; debtor: string; amount: string; issuedOn: string; dueOn: string;
  status: string;            // reconcile.py 의 값 그대로: 전액 · 부분 · 없음 · 만기 지남
  state: LedgerState;
  kind: string;              // reconcile.py 의 값: 자동(도구가 맞춤) · 사람(사람이 볼 것) · 대기(만기 전)
  permitCheck: string;       // 허가 줄 대조: 맞음 · 줄 금액 초과 · 금액합계 초과 · 없음
  buyerCheck: string;        // 발주 회사와 채무자: 일치 · 불일치(...)
  remaining: string; charge: string; lastPaidOn: string | null;
  paid: LedgerPayment[]; reasons: string[];
};
export type LedgerResult = {
  asof: string;
  rows: LedgerRow[];
  unmatched: { date: string; remitter: string; amount: string; memo: string; why: string }[];
  bundle: string[];          // 청구 증빙 묶음에 든 송장번호
  hold: string[];            // 묶기 전에 볼 송장번호
  summary: { invoices: number; auto: number; review: number; waiting: number; unmatched: number; bank_charge: number; bundle: number; hold: number };
  counts: Record<LedgerState, number>;
  markdown: string;          // reconcile.py render() 그대로(청구 증빙 묶음 포함)
  csv: string;               // reconcile.py write_csv() 모양(BOM 없이)
  source: 'tools/reconcile.py' | 'mock';
  note: string;              // "업체 자신의 장부 · 체인에 보내지 않음 · 점수에 들어가지 않음"
};

/** POST /api/gate1/ledger/form7 의 답. 허가 줄 CSV 에서 tools/form7.py 로 만든 양식 7 초안 */
export type LedgerForm7 = {
  filename: string; csv: string; markdown: string;
  kept: { date: string; no: string; krw: number; usd: number; src: string; page: string }[];
  dropped: [number, string][];
  krwFrom: 'ledger' | 'demo-rate' | 'mixed';   // 원화 칸: 장부의 krw 칸 · 시연 환율 · 섞임
};

/** GET /api/gate1/ledger/sample · /api/gate1/ledger/from-app 의 답 */
export type LedgerTemplate = Required<Pick<LedgerInput, 'permits' | 'invoices' | 'bank' | 'aliases' | 'asof' | 'bankCharge'>> & { label: string };

/** POST /api/gate1/screen { imo?: string|number, vessel?: string } — tools/screen.py 를 합성 명단으로 돌린 결과 */
export type ScreenResult = {
  listName: string;          // 예: "합성 제재 명단(시연)"
  listHash: string;          // 명단 파일의 sha256(심사 서명에 쓸 값)
  listRows: number; asOf: number; screenedAt: number;
  query: { imo: number | null; vessel?: string; vesselKey?: string; syntheticImo?: boolean };
  result: { imo: number; listed: boolean; detained: boolean; shadow_fleet: boolean; risks: string[]; sources: string[]; names: string[] } | null;
  note: string;              // 비상업 시연 · 상업 이용 라이선스 [미] 등
  source: 'tools/screen.py' | 'mock';
};

/** POST /api/metrics/registration — 마법사에서 등록을 마치는 데 걸린 시간(브라우저에서 잼, 체인 밖 저장) */
export type RegistrationMetric = {
  ms: number;                // 첫 입력 ~ 등록 성공
  permitKey?: string;
  lines: number;             // 보낸 줄
  fps: string[];             // 등록된 채권 지문(첫 완성 출력 세기)
  pastedFields: number;      // 붙여 넣어 채운 칸
  typedFields: number;       // 손으로 넣거나 고친 칸
  synthetic: boolean;        // 「합성 값 채우기」를 썼다
};
/** POST /api/metrics/output { kind } — 내려받은 출력(양식 7·장부 대조) */
export type OutputKind = 'form7' | 'ledger-csv' | 'ledger-md' | 'ledger-form7';

export type MonthCount = { month: string; outputs: number; registrations: number; downloads: number };
export type SupplierMetrics = {
  supplier: string; label?: string;
  registrations: number; medianMs: number | null; lastMs: number | null; syntheticRuns: number; pastedRuns: number;
  outputs: number;           // 송장 줄의 첫 완성 출력(같은 줄 다시 보내기·보완은 세지 않음)
  downloads: number;
  byMonth: MonthCount[];     // 실제 달력(한국 시각) 기준
  firstMonth: string | null; secondMonth: string | null; secondMonthOutputs: number | null;   // null = 아직 둘째 달이 오지 않음
};
export type MetricsSummary = {
  suppliers: SupplierMetrics[];
  total: {
    registrations: number; medianMs: number | null; outputs: number; downloads: number; suppliersInSecondMonth: number;
    /** 프로그램이 받은 채권 등록과 거절한 등록(같은 줄 두 번, 기간 밖 등). 서버는 거래 기록(audit), 모의는 이 탭 안에서 센다 */
    notesRegistered?: number; registrationsRejected?: number;
  };
  note: string;
};

/** 시연 환율(합성 값). 서버 form7.ts 의 DEMO_KRW_PER_USD 와 같다 */
export const DEMO_KRW_PER_USD = 1400;
export const LEDGER_NOTE = '업체 자신의 장부를 맞춰 본 정리본입니다. 체인에 보내지 않고 점수에 들어가지 않습니다. 은행, 세관, 매입 금융회사의 확인이 아닙니다.';
export const SCREEN_NOTE = '합성 제재 명단(시연)으로 tools/screen.py 를 돌린 결과입니다. 실제 명단(OpenSanctions)은 비상업 이용만 무료이고 상업 이용 라이선스는 [미]입니다.';
export const METRICS_NOTE = '시연 측정: 이 앱에서 브라우저가 잰 시간과 건수입니다. 도구 없이 맞추는 시간과 비교한 값이 아니고, 줄인 시간을 뜻하지 않습니다.';

/** 합성 장부 표본(기준일 asof 에 맞춘 날짜). 송장 6건: 입금됨 2 · 늦게 입금 1 · 만기 지남 2 · 입금 대기 1. 실제 회사·허가번호가 아니다 */
export function ledgerSample(asof: string): LedgerTemplate {
  const base = Date.parse(`${asof}T00:00:00Z`);
  const d = (n: number) => new Date(base + n * 86_400_000).toISOString().slice(0, 10);
  const A = '발주 회사 A(합성 외국 선박관리회사)', B = '외국 법인 B(합성)', C = '용선사 C(합성)', M = '관리회사 M(합성)';
  const P = (n: number) => `SYN-2026-030C${7000 + n}-01`;
  const src = (n: number, day: number) => `허가서/${d(day).slice(0, 7)}/SYN-${7000 + n}.pdf`;
  const permits = [
    'permit_no,line_no,vessel,loaded_on,amount,buyer,permit_total,krw,source_file,source_page',
    `${P(1)},1,합성선 S-08,${d(-70)},4800,${A},8000,11200000,${src(1, -70)},1`,
    `${P(1)},2,합성선 S-08,${d(-70)},3200,${B},8000,11200000,${src(1, -70)},1`,
    `${P(2)},1,합성선 S-03,${d(-50)},5000,${C},5000,7000000,${src(2, -50)},1`,
    `${P(3)},1,합성선 S-03,${d(-40)},1250,${A},1250,1750000,${src(3, -40)},2`,
    `${P(4)},1,합성선 S-01,${d(-10)},2600,${B},2600,3640000,${src(4, -10)},1`,
    `${P(5)},1,합성선 S-02,${d(-75)},3000,${M},3000,4200000,${src(5, -75)},1`,
  ].join('\n') + '\n';
  const invoices = [
    'invoice_no,permit_no,line_no,debtor,amount,issued_on,due_on',
    `INV-7001-1,${P(1)},1,${A},4800,${d(-70)},${d(-10)}`,
    `INV-7001-2,${P(1)},2,${B},3200,${d(-70)},${d(-10)}`,
    `INV-7002-1,${P(2)},1,${C},5000,${d(-50)},${d(-5)}`,
    `INV-7003-1,${P(3)},1,${A},1250,${d(-40)},${d(20)}`,
    `INV-7004-1,${P(4)},1,${B},2600,${d(-10)},${d(50)}`,
    `INV-7005-1,${P(5)},1,${M},3000,${d(-75)},${d(-15)}`,
  ].join('\n') + '\n';
  const bank = [
    'paid_on,remitter,amount,memo',
    `${d(-12)},${A},4800,INV-7001-1 선용품 대금`,
    `${d(-8)},${C},2000,INV-7002-1 일부`,
    `${d(-5)},B 해운대리점(합성),3200,INV-7001-2 대리 송금`,
    `${d(-3)},${A},1245,선용품 대금`,
    `${d(-2)},합성상사 Z,3000,INV-7005-1`,
  ].join('\n') + '\n';
  const aliases = `debtor,remitter_alias\n${B},B 해운대리점(합성)\n`;
  return { permits, invoices, bank, aliases, asof, bankCharge: '30', label: '합성 장부 표본(송장 6건)' };
}

/** 합성 선박의 합성 IMO. 7자리이고 IMO 검사 숫자가 일부러 틀려 실제 배 번호와 겹칠 수 없다 */
export function syntheticImo(label: string): number {
  const n = Number((label.match(/\d+/g) ?? ['0']).join('').slice(-3)) || 0;
  const six = `000${String(n).padStart(3, '0')}`;
  const check = [...six].reduce((a, ch, i) => a + Number(ch) * (7 - i), 0) % 10;
  return Number(six + String((check + 1) % 10));
}
