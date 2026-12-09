// 체인 밖 묶음과 장부(S2)의 서버–화면 계약. app/server/src/{bundles,notices,unallocated}.ts 와 app/web/src/api/bundles.ts 가 같이 쓴다.
//   G-034 외상 장부(업체 자신의 장부)        G-036 영세율 첨부 서류 목록(원본 위치 칸, 묶음 내려받기)
//   G-035 입금 미배분(한 입금을 여러 송장에)   G-037 연체 등록 신청 묶음(만기 뒤 90일)
//   G-038 일곱 질문 묶음(금융회사 제출용)      G-050 당사자 기록 내보내기(운영이 멈춰도 잔액 맞추기)
//   G-051 양도 통지서(매입 묶음 × 공급업체–채무자 쌍)
// 모두 체인에 보내지 않는다. 입금 배분의 반영만 기존 상환(repay_note) 경로로 간다.
// 여기의 함수는 서버와 화면(오프라인 모의)이 같은 입력(NoteX·NoteDetail)으로 같은 글을 만들도록 둔 순수 함수다.
import type { ApiError, Money, NoteDetail, NoteStatus, NoteX, PortCallView, ReviewRecord } from './types';

// ───────── 문구(기획 7회차 보충 3.6절 그대로) ─────────
export const RECEIVABLES_NOTE = '업체 자신의 장부입니다. 점수에 들어가지 않습니다. 줄이는 시간은 재지 않았습니다.';
export const QUORUM_NOTE = '정족수는 매입 금융회사 안의 두 사람 확인 기록이고 독립 확인이 아닙니다.';
export const OVERDUE_NOTE = '등록 신청은 업체가 조회회사에 직접 합니다. 외국 법인 등록 가능 여부는 확인하지 않았습니다.';
export const NOTICE_AFTER_NOTE = '통지는 양도 뒤에 합니다(대법원 2000다2627).';
/** 기획서 5.3절 "구매자가 할 일"의 둘째 길 문장 그대로 */
export const NOTICE_SECOND_PATH = '이 송장의 대금을 종전 계좌(공급업체 명의)로 지급하면 양수인에 대한 변제가 된다. 공급업체는 양수인의 수금 대리인으로 그 계좌에서 받는다';
export const NOTICE_LAW_NOTE = '외국법 준거 채권에서 이 문장의 효력은 그 준거법을 따릅니다 [미].';
export const UNALLOC_NOTE = '은행 내역 한 줄을 "미배분"으로 묶어 두고, 매입 금융회사가 송장별 금액을 나눠 적습니다. 합이 입금액과 같을 때만 송장마다 상환(repay_note)을 같은 입금일, 송금 참조로 넣습니다. 같은 송금 참조는 한 번만 반영합니다.';
export const UNALLOC_HOLD_NOTE = '나누는 동안 그 송장들은 이 앱 화면에서만 "입금 배분 중"으로 보류합니다. 앱 서버의 표시이고 프로그램 상태가 아닙니다. 프로그램의 보류 명령(set_hold)은 설계입니다.';
export const PARTY_EXPORT_NOTE = '내 채권, 올린 파일의 sha256, 체인 거래 서명입니다. 서버가 꺼져도 이 파일과 내 원문으로 tools/export_party.py 가 잔액을 다시 셉니다. 운영 종료 절차 전체는 시험하지 않았습니다.';
export const ZERO_RATE_NOTE = '업체가 만든 첨부 목록 초안입니다. 근거 조문(부가가치세법 시행령 제101조) 원문 대조 [미]. 세무 판단이 아닙니다. 체인에 보내지 않습니다.';

const DAY_MS = 86_400_000;
/** 한국 시각 날짜 YYYY-MM-DD */
export const kstDate = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
/** 체인 시각(초)을 "YYYY-MM-DD HH:MM KST" */
export const kstStamp = (ts: number | null | undefined) => (ts ? new Date((ts + 9 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' KST' : '-');
/**
 * 시연 날짜: 시연은 하루를 secondsPerDay 초로 줄인다. 체인 시각 ts 가 지금(chainNow)보다 몇 "시연 날" 앞인지를
 * 오늘(실제 날짜)에서 빼서 날짜로 적는다. 장부·묶음의 날짜는 모두 이 값이고 화면에 "시연 날짜"라고 적는다.
 */
export function demoDate(ts: number, chainNow: number, secondsPerDay: number, realNowMs: number): string {
  return kstDate(realNowMs - Math.round(((chainNow - ts) / Math.max(1, secondsPerDay)) * DAY_MS));
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const usd = (m: Money | number) => { const v = typeof m === 'number' ? m : m.usd; return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 }); };
const microToUsd = (m: bigint | number) => Number(m) / 1e6;
export const moneyOf = (micro: bigint | number): Money => ({ micro: String(micro), usd: microToUsd(micro) });
const remainingMicro = (n: NoteX) => BigInt(n.face.micro) - BigInt(n.repaid.micro);
const cell = (x: string | number) => { const s = String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csvLine = (r: (string | number)[]) => r.map(cell).join(',');
const isVerify = (a: string) => /verify/i.test(a);

// ───────── G-034 외상 장부 ─────────
export type QState = 'ok' | 'pending' | 'miss';
export type QChip = { no: string; q: string; state: QState; label: string };
/** 입금 상태(tools/reconcile.py 의 값): 전액 · 부분 · 없음 · 만기 지남 */
export type PayState = 'full' | 'partial' | 'none' | 'overdue';
export const PAY_LABEL: Record<PayState, string> = { full: '전액', partial: '부분', none: '없음', overdue: '만기 지남' };
export const PAY_OF: Record<string, PayState> = { 전액: 'full', 부분: 'partial', 없음: 'none', '만기 지남': 'overdue' };
export type ReceivableRow = {
  fp: string; deliveryDate: string; vessel: string; permitNoMasked: string; line: number; invoiceNo: string; debtor: string;
  face: Money; remaining: Money; dueDate: string; daysPastDue: number; status: NoteStatus;
  questions: QChip[];
  pay: PayState; payLabel: string; payWhy: string;
  next: string;
  hold: string | null;          // 입금 배분 중(G-035, 화면 보류)
  originLocation: string;       // 원본 위치(가린 허가서 사본의 해시, 업체 보관 원본)
  disputed: boolean;
};
export type ReceivablesView = {
  asof: string; secondsPerDay: number;
  rows: ReceivableRow[];
  counts: Record<PayState, number>;
  bankSource: string;           // 입금 상태를 맞춘 은행 내역의 출처
  source: 'app+tools/reconcile.py' | 'mock';
  note: string;                 // RECEIVABLES_NOTE
};
/** POST /api/receivables 본문(선택): 업체 은행 내역 CSV(paid_on, remitter, amount, memo). 비우면 앱 기록의 상환으로 맞춘다 */
export type ReceivablesInput = { bank?: string };

/** 질문 칩 ①~⑦. ④는 칸이 없어 늘 미확인 */
export function questionChips(n: NoteX): QChip[] {
  const docOk = n.docVotes.length >= 2;
  const rv = n.review;
  const pend = `대조 전 ${n.docVotes.length}/2`;
  return [
    { no: '①', q: '그 배가 왔는가', state: 'ok', label: '입항 서명' },
    { no: '②', q: '적재가 허가됐는가', state: docOk ? 'ok' : 'pending', label: docOk ? '사본 대조' : pend },
    { no: '③', q: '무엇을 받았는가', state: !n.receiptAttached ? 'miss' : docOk ? 'ok' : 'pending', label: !n.receiptAttached ? '인수증 없음' : docOk ? '사본 대조' : pend },
    { no: '④', q: '실제로 실렸는가', state: 'miss', label: '미확인' },
    { no: '⑤', q: '누가 내기로 했는가', state: n.debtor.confirmed ? 'ok' : 'miss', label: n.debtor.confirmed ? '채무자 확정' : n.debtor.label ? '미확정' : '발주 회사 칸 비움' },
    { no: '⑥', q: '지금 얼마가 남았는가', state: 'ok', label: `남음 ${usd(microToUsd(remainingMicro(n)))}` },
    { no: '⑦', q: '넘길 수 있는 채권인가', state: rv && rv.q7Confirmed >= rv.need ? 'ok' : 'miss', label: rv && rv.q7Confirmed >= rv.need ? `확인 ${rv.q7Confirmed}/${rv.need}` : `미확인${rv ? ` ${rv.q7Confirmed}/${rv.need}` : ''}` },
  ];
}

/** 다음 할 일(업체가 보는 한 줄) */
export function nextStep(n: NoteX, pay: PayState, daysPastDue: number, hold: string | null): string {
  if (hold) return '입금 배분을 기다립니다(매입 금융회사)';
  switch (n.status) {
    case 'repaid': return '없음(닫힘)';
    case 'cancelled': return '없음(취소)';
    case 'defaulted': return '상각됨. 되사기 계약은 체인 밖';
    case 'disputed': return '분쟁 처리를 기다립니다';
    default: break;
  }
  if (n.review?.openSupplements) return '보완 요청에 회신';
  if (n.status === 'registered') {
    if (!n.receiptAttached) return '인수증 붙이기';
    if (n.docVotes.length < 2) return '심사 담당 대조를 기다립니다';
    if (n.advance.usd === 0 && n.review?.hold.held) return '매입 보류 해소를 기다립니다';
    return pay === 'full' ? '수금 신고' : '만기와 입금을 기다립니다';
  }
  if (pay === 'full') return '입금 반영을 기다립니다(매입 금융회사)';
  if (daysPastDue >= 90) return '연체 등록 신청 묶음 검토(업체가 조회회사에 직접)';
  if (pay === 'overdue') return '청구 증빙 묶음으로 청구';
  if (pay === 'partial') return '남은 금액 청구';
  return '만기를 기다립니다';
}

export type ReconRow = { invoiceNo: string; status: string; reasons?: string[] };
/** 앱 채권(NoteX)과 reconcile 결과로 장부 한 줄 */
export function receivableRow(n: NoteX, o: {
  dateOf: (ts: number) => string; asof: string; recon?: ReconRow; hold?: string | null; originLocation?: string;
}): ReceivableRow {
  const dueDate = o.dateOf(n.dueTs);
  const daysPastDue = daysBetween(dueDate, o.asof);
  const rem = remainingMicro(n);
  // reconcile 결과가 없으면(취소 등) 체인 값으로 고른다
  let pay: PayState = o.recon ? PAY_OF[o.recon.status] ?? 'none' : rem <= 0n ? 'full' : BigInt(n.repaid.micro) > 0n ? 'partial' : daysPastDue > 0 ? 'overdue' : 'none';
  if (n.status === 'repaid') pay = 'full';
  const hold = o.hold ?? null;
  return {
    fp: n.fp, deliveryDate: o.dateOf(n.deliveryTs), vessel: n.vessel.label ?? n.offchain?.vesselName ?? '배', permitNoMasked: n.permitNo ?? n.offchain?.permitNoMasked ?? '-',
    line: n.line, invoiceNo: n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`, debtor: n.debtor.label ?? '발주 회사 칸 비움',
    face: n.face, remaining: moneyOf(rem < 0n ? 0n : rem), dueDate, daysPastDue, status: n.status,
    questions: questionChips(n), pay, payLabel: PAY_LABEL[pay], payWhy: (o.recon?.reasons ?? []).join(' / '),
    next: nextStep(n, pay, daysPastDue, hold), hold, originLocation: o.originLocation ?? originOf(n), disputed: n.status === 'disputed',
  };
}
/** 원본 위치: 업체가 보관한 원본 적재허가서, 앱 서버에 있는 가린 사본의 해시 */
export function originOf(n: NoteX): string {
  const img = n.offchain?.files?.find((f) => f.kind === 'permit');
  return `업체 보관 원본 적재허가서(${n.permitNo ?? n.offchain?.permitNoMasked ?? '-'})${img ? `, 가린 사본 sha256 ${img.sha256.slice(0, 16)}…` : ''}`;
}
export function payCounts(rows: ReceivableRow[]): Record<PayState, number> {
  const c: Record<PayState, number> = { full: 0, partial: 0, none: 0, overdue: 0 };
  rows.forEach((r) => c[r.pay]++);
  return c;
}

/** 장부의 채권으로 tools/reconcile.py 입력(허가 줄·송장·은행 내역 CSV)을 만든다. 은행 내역을 안 주면 앱 기록의 상환으로 */
export function reconcileInput(notes: NoteX[], dateOf: (ts: number) => string, bank?: string) {
  const P = ['permit_no,line_no,vessel,loaded_on,amount,buyer'];
  const I = ['invoice_no,permit_no,line_no,debtor,amount,issued_on,due_on'];
  const B = ['paid_on,remitter,amount,memo'];
  for (const n of notes) {
    if (n.status === 'cancelled') continue;
    const inv = n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`;
    const permit = n.permitNo ?? n.offchain?.permitNoMasked ?? `P-${n.permitKey.slice(0, 10)}`;
    const debtor = n.debtor.label ?? '발주 회사 칸 비움';
    const face = String(n.face.usd);
    P.push(csvLine([permit, n.line, n.vessel.label ?? '', dateOf(n.deliveryTs), face, debtor]));
    I.push(csvLine([inv, permit, n.line, debtor, face, dateOf(n.deliveryTs), dateOf(n.dueTs)]));
    if (n.repaid.usd > 0) B.push(csvLine([dateOf(n.paidOn ?? n.settledTs ?? n.dueTs), debtor, String(n.repaid.usd), `${inv} 앱 기록 상환`]));
  }
  return { permits: P.join('\n') + '\n', invoices: I.join('\n') + '\n', bank: bank && bank.trim() ? bank : B.join('\n') + '\n', fromApp: !(bank && bank.trim()) };
}
export const BANK_FROM_APP = '앱 기록의 상환(매입 금융회사가 은행 내역으로 넣은 상환, 체인 값)';
export const BANK_FROM_UPLOAD = '업체가 넣은 은행 내역 CSV';

// ───────── G-036 영세율 첨부 서류 목록 ─────────
export function zeroRateRows(rows: ReceivableRow[], asof: string): (string | number)[][] {
  return [
    ['송장번호', '적재허가서 신청번호(가림)', '줄', '배', '채무자', '금액(USD)', '송장 사본', '적재허가서', '선적완료증명서', '외화 입금 증빙', '원본 위치', '장부 입금 상태'],
    ...rows.filter((r) => r.status !== 'cancelled').map((r) => [
      r.invoiceNo, r.permitNoMasked, r.line, r.vessel, r.debtor, r.face.usd, '업체 장부의 송장', `원본 적재허가서(${r.permitNoMasked})`,
      '업체가 받는 서류, 서식 [미]', r.pay === 'full' ? '은행 입금 내역(앱 기록 상환 또는 업체 은행 내역)' : '입금 미확인, 입금 뒤 은행 증명',
      r.originLocation, r.payLabel,
    ]),
    [],
    [`기준일 ${asof}(시연 날짜), ${ZERO_RATE_NOTE}`],
  ];
}
export function zeroRateMd(rows: ReceivableRow[], asof: string, files: { name: string; sha256: string }[]): string {
  const L = [`# 영세율 첨부 서류 목록 초안(기준일 ${asof}, 시연 날짜)`, '', ZERO_RATE_NOTE, '', `송장 ${rows.filter((r) => r.status !== 'cancelled').length}건. 목록은 \`영세율첨부목록.csv\`에 있습니다.`, ''];
  L.push('## 묶음에 든 파일(앱 서버가 가진 사본)', '');
  if (!files.length) L.push('- 없음(원본은 업체가 보관합니다)');
  files.forEach((f) => L.push(`- ${f.name}, sha256 ${f.sha256}`));
  return L.join('\n') + '\n';
}

// ───────── G-037 연체 등록 신청 묶음(화면 쪽 후보) ─────────
export type OverdueEvidence = { kind: '허가서' | '입항 기록' | '인수 확인' | '송장' | '입금 내역'; name: string; sha256: string | null };
export type OverdueItem = {
  invoiceNo: string; debtor: string; vessel: string; amount: string; remaining: string; dueOn: string; daysPastDue: number;
  evidence: OverdueEvidence[]; noticeDate: string; objectionStart: string; objectionEnd: string; earliestFiling: string;
};
export type OverdueBundle = {
  asof: string; minDays: number; objectionDays: number;
  items: OverdueItem[];
  excluded: { invoiceNo: string; why: string }[];
  markdown: string; note: string; source: 'tools/overdue_bundle.py' | 'mock';
};
export const OVERDUE_MIN_DAYS = 90;
export const OBJECTION_DAYS = 14;

// ───────── G-038 일곱 질문 묶음 ─────────
export type SevenDoc = { name: string; sha256: string | null; local?: boolean };
export type SevenItem = {
  no: string; q: string; answer: string; unconfirmed: boolean;
  docs: SevenDoc[]; seats: number[]; ts: number | null; source: string;
};
export type SevenBundle = {
  fp: string; generatedAt: string; header: string;
  note: { supplier: string; debtor: string; vessel: string; invoiceNo: string; permitNoMasked: string; line: number; status: NoteStatus; face: Money; remaining: Money; dueTs: number };
  items: SevenItem[];
  history: { invoiceNo: string; status: NoteStatus; face: Money; paidOn: number | null; dueTs: number }[];
  remarks: string[];
};

/** NoteDetail(+ 그 납품의 확정 기항, 같은 업체–채무자의 다른 채권)으로 일곱 질문 묶음 */
export function sevenBundleOf(n: NoteDetail, call: PortCallView | null, others: NoteX[], generatedAt: string): SevenBundle {
  const files = n.offchain?.files ?? [];
  const f = (k: string) => files.filter((x) => x.kind === k).map((x) => ({ name: x.name, sha256: x.sha256 }));
  const verifies = n.timeline.filter((t) => t.ok && isVerify(t.action));
  const lastVerifyTs = verifies.length ? verifies[verifies.length - 1].ts : null;
  const docOk = n.docVotes.length >= 2;
  const recs: ReviewRecord[] = n.review?.records ?? [];
  const q7 = recs.filter((r) => r.q7 && r.ext);
  const need = n.review?.need ?? 2;
  const rem = remainingMicro(n);
  const repayTs = n.paidOn ?? n.settledTs;
  const items: SevenItem[] = [
    call ? {
      no: '①', q: '그 배가 왔는가', answer: `입항 확정(${kstStamp(call.arrival)})${call.publicRecord ? `, 공개 입항 기록 ${call.publicRecord.source}` : ''}`, unconfirmed: false,
      docs: [{ name: '기항 계정(체인, 운영자 자리 0이 공개 입항 기록과 맞춘 서명)', sha256: null }], seats: call.votes, ts: call.arrival, source: '체인',
    } : { no: '①', q: '그 배가 왔는가', answer: '미확인', unconfirmed: true, docs: [], seats: [], ts: null, source: '확정 기항을 찾지 못함' },
    docOk && f('permit').length
      ? { no: '②', q: '적재가 허가됐는가', answer: '사본 대조(세관 확인 아님)', unconfirmed: false, docs: f('permit'), seats: n.docVotes, ts: lastVerifyTs, source: '체인 대조 서명' }
      : { no: '②', q: '적재가 허가됐는가', answer: '미확인', unconfirmed: true, docs: f('permit'), seats: n.docVotes, ts: null, source: `대조 서명 ${n.docVotes.length}/2` },
    docOk && n.receiptAttached
      ? { no: '③', q: '무엇을 받았는가', answer: '인수증 사본 대조', unconfirmed: false, docs: f('receipt'), seats: n.docVotes, ts: lastVerifyTs, source: '체인 대조 서명(인수증 해시는 체인에 있음)' }
      : { no: '③', q: '무엇을 받았는가', answer: '미확인', unconfirmed: true, docs: f('receipt'), seats: n.docVotes, ts: null, source: n.receiptAttached ? `대조 서명 ${n.docVotes.length}/2` : '인수증 없음' },
    { no: '④', q: '실제로 실렸는가', answer: '미확인', unconfirmed: true, docs: [], seats: [], ts: null, source: '적재 완료를 적는 칸이 프로그램에 없습니다(설계)' },
    n.debtor.confirmed
      ? { no: '⑤', q: '누가 내기로 했는가', answer: `채무자 확정, ${n.debtor.label ?? ''}${n.debtor.key ? `, 지문 ${n.debtor.key.slice(0, 16)}` : ''}`, unconfirmed: false, docs: f('po'), seats: n.docVotes, ts: lastVerifyTs, source: '체인 대조 서명(발주서 해시를 따로 남기는 칸은 없음)' }
      : { no: '⑤', q: '누가 내기로 했는가', answer: '미확인', unconfirmed: true, docs: f('po'), seats: [], ts: null, source: n.debtor.label ? '채무자 미확정' : '발주 회사 칸 비움' },
    {
      no: '⑥', q: '지금 얼마가 남았는가', answer: `액면 ${usd(n.face)}, 받은 돈 ${usd(n.repaid)}, 남음 ${usd(microToUsd(rem < 0n ? 0n : rem))}${repayTs && n.repaid.usd > 0 ? `, 은행 입금일 ${kstStamp(repayTs)}` : ''}`,
      unconfirmed: false, docs: f('invoice'), seats: n.paidVotes, ts: repayTs && n.repaid.usd > 0 ? repayTs : null, source: '체인 채권 계정',
    },
    q7.length >= need
      ? { no: '⑦', q: '넘길 수 있는 채권인가', answer: `양도 제한, 외부 양도 없음 확인 ${q7.length}/${need}`, unconfirmed: false, docs: [{ name: '심사 점검표(⑦, 외부 양도)', sha256: null }], seats: q7.map((r) => r.seat), ts: Math.max(...q7.map((r) => r.ts)), source: '체인 밖 점검표(프로그램에 칸이 없음)' }
      : { no: '⑦', q: '넘길 수 있는 채권인가', answer: '미확인', unconfirmed: true, docs: [], seats: q7.map((r) => r.seat), ts: null, source: `점검표 ${q7.length}/${need}(프로그램에 칸이 없음)` },
  ];
  return {
    fp: n.fp, generatedAt, header: QUORUM_NOTE,
    note: {
      supplier: n.supplier.label ?? n.supplier.pubkey, debtor: n.debtor.label ?? '발주 회사 칸 비움', vessel: n.vessel.label ?? '배',
      invoiceNo: n.invoiceNo ?? '-', permitNoMasked: n.permitNo ?? n.offchain?.permitNoMasked ?? '-', line: n.line, status: n.status,
      face: n.face, remaining: moneyOf(rem < 0n ? 0n : rem), dueTs: n.dueTs,
    },
    items,
    history: others.filter((o) => o.fp !== n.fp && o.debtor.key && o.debtor.key === n.debtor.key && o.supplier.pubkey === n.supplier.pubkey)
      .map((o) => ({ invoiceNo: o.invoiceNo ?? `HJ-${o.fp.slice(0, 8).toUpperCase()}`, status: o.status, face: o.face, paidOn: o.paidOn, dueTs: o.dueTs })),
    remarks: [
      '빈칸은 "미확인"으로 둡니다. 이 묶음은 어느 질문에 어느 서류로 답했는지와 어느 칸이 미확인인지만 적습니다.',
      '②③은 사본 대조이고 세관 확인이 아닙니다. 서류는 공급업체가 내놓은 것이고 원천은 하나입니다.',
      '④는 프로그램에 칸이 없어 늘 미확인입니다.',
      '자료는 합성입니다. 시각은 체인 시각(한국 시각)입니다.',
    ],
  };
}

const STATUS_KO: Record<NoteStatus, string> = { registered: '등록됨', advanced: '선지급됨', repaid: '닫힘', overdue: '연체 표시', disputed: '분쟁', defaulted: '상각', cancelled: '취소' };
export function renderSevenMd(b: SevenBundle): string {
  const n = b.note;
  const L: string[] = [
    `# 일곱 질문 묶음(금융회사 제출용), ${n.invoiceNo}`, '',
    `> ${b.header}`, '',
    `- 업체: ${n.supplier}`, `- 채무자(발주 회사): ${n.debtor}`, `- 배: ${n.vessel}`,
    `- 허가 신청번호(가림): ${n.permitNoMasked}, 송장 ${n.line}`, `- 상태: ${STATUS_KO[n.status]}, 액면 ${usd(n.face)}, 남음 ${usd(n.remaining)}, 만기 ${kstStamp(n.dueTs)}`,
    `- 채권 지문: ${b.fp}`, `- 만든 때: ${b.generatedAt}`, '',
    '| 질문 | 답 | 서류 이름 | sha256 | 대조자 자리 | 시각 |', '|---|---|---|---|---|---|',
  ];
  for (const it of b.items) {
    const docs = it.docs.length ? it.docs : [{ name: '미확인', sha256: null }];
    L.push(`| ${it.no} ${it.q} | ${it.answer} | ${docs.map((d) => d.name).join('<br>')} | ${docs.map((d) => d.sha256 ?? '미확인').join('<br>')} | ${it.seats.length ? it.seats.map((s) => `자리 ${s}`).join(', ') : '미확인'} | ${it.ts ? kstStamp(it.ts) : '미확인'} |`);
  }
  L.push('', '출처: ' + b.items.map((it) => `${it.no} ${it.source}`).join(', '), '');
  L.push('## 같은 업체–채무자의 다른 거래(앱 기록)', '');
  if (!b.history.length) L.push('- 없음');
  for (const h of b.history) L.push(`- ${h.invoiceNo}, ${STATUS_KO[h.status]}, 액면 ${usd(h.face)}, 만기 ${kstStamp(h.dueTs)}${h.paidOn ? `, 은행 입금일 ${kstStamp(h.paidOn)}` : ''}`);
  L.push('', '## 적어 둘 것', '', ...b.remarks.map((r) => `- ${r}`));
  return L.join('\n') + '\n';
}
export function sevenManifest(b: SevenBundle): string {
  return JSON.stringify({ kind: '일곱 질문 묶음(합성 시연)', fp: b.fp, generatedAt: b.generatedAt, header: b.header, items: b.items.map((it) => ({ no: it.no, answer: it.answer, docs: it.docs, seats: it.seats, ts: it.ts })) }, null, 2) + '\n';
}

// ───────── G-051 양도 통지서 ─────────
export type NoticeInvoice = { fp: string; invoiceNo: string; vessel: string; line: number; face: Money; advancedDate: string; dueDate: string };
export type Notice = {
  id: string; batch: string;
  assignor: { label: string; pubkey: string };          // 양도인(공급업체)
  assignee: { label: string };                          // 양수인(매입 금융회사)
  debtor: { label: string; key: string | null };
  invoices: NoticeInvoice[]; total: Money;
  issueDate: string;                                    // 마지막 양도(선지급) 날짜 이후
  markdown: string; sha256: string;
  /** 보낸 날(체인 밖 기록). 매입 금융회사가 내용증명을 앱 밖에서 보낸 뒤 적는다. 앱은 보내지 않는다 */
  sent?: { on: string; ts: number } | null;
};
export type NoticeBatch = { batch: string; notices: number; invoices: number; total: Money; pairs: { assignor: string; debtor: string; count: number }[] };
export type NoticeBatchView = { batch: string; notices: Notice[]; note: string; pairYear: { assignor: string; debtor: string; batches: number }[] };

/** 선지급(양도)한 채권을 달(시연 날짜) × 공급업체–채무자 쌍으로 묶는다. 양도 전 채권은 넣지 않는다 */
export function groupNotices(notes: NoteX[], dateOf: (ts: number) => string, assigneeLabel: string): Omit<Notice, 'markdown' | 'sha256'>[] {
  const map = new Map<string, Omit<Notice, 'markdown' | 'sha256'>>();
  for (const n of notes) {
    if (!n.advancedTs || n.advance.usd <= 0 || n.status === 'cancelled') continue;
    const adv = dateOf(n.advancedTs);
    const batch = adv.slice(0, 7);
    const id = `${batch}|${n.supplier.pubkey}|${n.debtor.key ?? n.debtor.label ?? '-'}`;
    let x = map.get(id);
    if (!x) {
      x = { id, batch, assignor: { label: n.supplier.label ?? n.supplier.pubkey, pubkey: n.supplier.pubkey }, assignee: { label: assigneeLabel }, debtor: { label: n.debtor.label ?? '발주 회사 칸 비움', key: n.debtor.key }, invoices: [], total: moneyOf(0), issueDate: adv };
      map.set(id, x);
    }
    x.invoices.push({ fp: n.fp, invoiceNo: n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`, vessel: n.vessel.label ?? '배', line: n.line, face: n.face, advancedDate: adv, dueDate: dateOf(n.dueTs) });
    x.total = moneyOf(BigInt(x.total.micro) + BigInt(n.face.micro));
    if (adv > x.issueDate) x.issueDate = adv;
  }
  return [...map.values()].map((x) => ({ ...x, invoices: x.invoices.sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo)) }))
    .sort((a, b) => a.batch.localeCompare(b.batch) || a.assignor.label.localeCompare(b.assignor.label) || a.debtor.label.localeCompare(b.debtor.label));
}
export function batchesOf(notices: Omit<Notice, 'markdown' | 'sha256'>[]): NoticeBatch[] {
  const m = new Map<string, NoticeBatch>();
  for (const x of notices) {
    const b = m.get(x.batch) ?? { batch: x.batch, notices: 0, invoices: 0, total: moneyOf(0), pairs: [] };
    b.notices++; b.invoices += x.invoices.length; b.total = moneyOf(BigInt(b.total.micro) + BigInt(x.total.micro));
    b.pairs.push({ assignor: x.assignor.label, debtor: x.debtor.label, count: x.invoices.length });
    m.set(x.batch, b);
  }
  return [...m.values()].sort((a, b) => b.batch.localeCompare(a.batch));
}
/** 쌍마다 몇 번의 묶음(통지)이 있었나(월 1회 묶음이면 쌍마다 연 12회까지) */
export function pairYear(notices: Omit<Notice, 'markdown' | 'sha256'>[]): NoticeBatchView['pairYear'] {
  const m = new Map<string, { assignor: string; debtor: string; batches: Set<string> }>();
  for (const x of notices) {
    const k = `${x.assignor.pubkey}|${x.debtor.key ?? x.debtor.label}`;
    const e = m.get(k) ?? { assignor: x.assignor.label, debtor: x.debtor.label, batches: new Set<string>() };
    e.batches.add(x.batch); m.set(k, e);
  }
  return [...m.values()].map((e) => ({ assignor: e.assignor, debtor: e.debtor, batches: e.batches.size }));
}
export function renderNoticeMd(x: Omit<Notice, 'markdown' | 'sha256'>): string {
  const L = [
    `# 채권 양도 통지서(초안), 매입 묶음 ${x.batch}`, '',
    `수신: ${x.debtor.label}(채무자)`, '',
    `- 양도인(공급업체): ${x.assignor.label}`,
    `- 양수인(매입 금융회사): ${x.assignee.label}`,
    `- 통지일: ${x.issueDate} 이후(시연 날짜. 마지막 양도일 ${x.issueDate})`, '',
    '양도인은 아래 송장의 대금 채권을 양수인에게 양도하였음을 알립니다.', '',
    '| 송장번호 | 배 | 줄 | 금액(USD) | 양도일 | 만기 |', '|---|---|---|---|---|---|',
    ...x.invoices.map((i) => `| ${i.invoiceNo} | ${i.vessel} | ${i.line} | ${i.face.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })} | ${i.advancedDate} | ${i.dueDate} |`),
    `| 합계 | | | ${x.total.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })} | | |`, '',
    '## 지급 계좌', '',
    `${NOTICE_SECOND_PATH}.`, '',
    '- 지급 계좌: 종전 계좌(공급업체 명의) 그대로(기본). 지급처를 바꾸는 길은 구매자가 원할 때만 씁니다.',
    `- ${NOTICE_LAW_NOTE}`, '',
    '## 확정일자', '',
    '확정일자: ____________________ (공증인 또는 확정일자 부여 기관이 채웁니다)', '',
    '## 적어 둘 것', '',
    `- ${NOTICE_AFTER_NOTE} 이 통지서는 양도(선지급)가 끝난 송장만 담습니다.`,
    '- 통지서의 sha256 은 체인 밖에 둡니다. 체인에 남기는 칸(notice_hash)은 설계입니다.',
    '- 확정일자 받기와 발송은 책상 밖입니다. 자료는 합성입니다.',
  ];
  return L.join('\n') + '\n';
}

// ───────── G-035 입금 미배분 ─────────
export type UnallocSplit = { fp: string; invoiceNo?: string; noteLabel?: string; amount: Money; remaining?: Money; applied: boolean; tx?: string; error?: ApiError };
export type UnallocStatus = 'open' | 'applied' | 'partial' | 'cancelled';
export type UnallocItem = {
  id: number; paidOn: string; remitter: string; amount: Money; memo: string; ref: string; remitRef: string;
  status: UnallocStatus; splits: UnallocSplit[]; sum: Money; diff: Money; createdTs: number;
};
export type UnallocCandidate = { fp: string; label: string; invoiceNo: string; debtor: string; remaining: Money; status: NoteStatus };
export type UnallocView = { items: UnallocItem[]; candidates: UnallocCandidate[]; holds: Record<string, string>; note: string; holdNote: string };
/** POST /api/unallocated: 은행 내역 CSV(줄마다 미배분으로 묶는다) 또는 한 줄 */
export type UnallocParkInput = { csv?: string; paidOn?: string; remitter?: string; amountUsd?: number; memo?: string; ref?: string };
/** POST /api/unallocated/:id/split */
export type UnallocSplitInput = { items: { fp: string; amountUsd: number }[] };
export type UnallocApplyResult = { ok: boolean; item: UnallocItem; error?: ApiError };
export type UnallocParkResult = { added: number[]; skipped: { row: number; why: string }[]; view: UnallocView };
export const holdLabel = (id: number) => `입금 배분 중(미배분 ${id}번)`;
/** 달러 → micro(소수 여섯째까지) */
export function usdToMicroBig(v: number | string): bigint {
  const s = String(v).replace(/[,$\s]/g, '');
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`금액을 읽을 수 없습니다: ${v}`);
  const [w, f = ''] = s.split('.');
  return BigInt(w) * 1_000_000n + BigInt((f + '000000').slice(0, 6));
}

// ───────── G-050 당사자 기록 내보내기 ─────────
export type PartyNote = {
  fp: string; invoiceNo: string; permitNoMasked: string; line: number; debtor: string; vessel: string; status: NoteStatus;
  face: string; advance: string; repaid: string; bankCharge: string;   // micro 문자열
  dueTs: number; paidOn: number | null; settledTs: number | null;
  files: { kind: string; name: string; sha256: string }[];
  txs: { ts: number; action: string; label: string; tx: string | null }[];
};
export type PartyExport = {
  kind: '알제 당사자 기록 내보내기'; version: 1; exportedAt: string; chainTime: number;
  party: { role: string; label: string; pubkey: string | null };
  notes: PartyNote[];
  totals: { count: number; face: string; repaid: string; remaining: string };
  notesSha256: string;          // sha256(JSON.stringify(notes)) — export_party.py 가 다시 셈한다
  note: string;
};
export function partyNoteOf(n: NoteDetail): PartyNote {
  return {
    fp: n.fp, invoiceNo: n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`, permitNoMasked: n.permitNo ?? n.offchain?.permitNoMasked ?? '-', line: n.line,
    debtor: n.debtor.label ?? '', vessel: n.vessel.label ?? '', status: n.status,
    face: n.face.micro, advance: n.advance.micro, repaid: n.repaid.micro, bankCharge: n.bankCharge.micro,
    dueTs: n.dueTs, paidOn: n.paidOn, settledTs: n.settledTs,
    files: (n.offchain?.files ?? []).map((f) => ({ kind: f.kind, name: f.name, sha256: f.sha256 })),
    txs: n.timeline.filter((t) => t.ok).map((t) => ({ ts: t.ts, action: t.action, label: t.label, tx: t.tx ?? null })),
  };
}
export function partyTotals(notes: PartyNote[]): PartyExport['totals'] {
  let face = 0n, repaid = 0n, rem = 0n;
  for (const p of notes) {
    if (p.status === 'cancelled') continue;
    face += BigInt(p.face); repaid += BigInt(p.repaid);
    const r = BigInt(p.face) - BigInt(p.repaid);
    if (r > 0n && p.status !== 'repaid') rem += r;
  }
  return { count: notes.length, face: String(face), repaid: String(repaid), remaining: String(rem) };
}

// ───────── 작은 zip(저장만, 압축 없음). 서버와 화면이 같이 쓴다 ─────────
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function makeZip(entries: { name: string; data: Uint8Array | string }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true);
    lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
    ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
