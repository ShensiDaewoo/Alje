// 체인 밖 기록(서버 app/server/src/records.ts, 모의 app/web/src/api/mock/records.ts)의 계약.
// 점수 이력, 채무자 고객확인, 감액 종결 업체 동의, 등록 연체정보 칸, 배의 당사자(신고 대리점·선주·계약 채무자), 기항 한 줄의 출처 표시.
// 모두 앱 서버 저장소의 기록이다. 프로그램은 이 칸을 읽지 않는다(설계).
import type { Grade, Hex32, Money } from './types';
import { STATUS_CODE, STATUS_LABEL } from './types';

/** 점수 이력 한 점. 거래가 들어간 뒤 서버가 계정을 읽어 점수가 바뀌었으면 남긴다(체인 계정에는 지금 점수만 있다) */
export type ScorePoint = { ts: number; score: number; grade: Grade; label: string; tx?: string | null };
/** GET /api/records/score-history?kind=vessel|debtor&key= */
export type ScoreHistory = { kind: 'vessel' | 'debtor'; key: Hex32; points: ScorePoint[]; method: string };

/** 채무자 고객확인(매입 금융회사가 채무자당 한 번. 체인 밖). sanctions: 제재 명단 대조 결과 */
export type KycSanctions = 'clear' | 'hit' | 'unchecked';
export type DebtorKyc = {
  debtorKey: Hex32; checkedOn: string; material: string; sanctions: KycSanctions; by: string; byLabel?: string; ts: number; memo?: string;
  limited?: boolean;   // 매입 금융회사 쪽이 아닌 역할에는 했는지와 날짜만 준다
};
/** POST /api/records/kyc/:debtorKey (매입 금융회사) */
export type KycInput = { checkedOn?: string; material: string; sanctions: KycSanctions; memo?: string };

/** 감액 종결 업체 동의(체인 밖). 프로그램의 settle_short 는 이 동의를 보지 않는다(업체 서명 명령은 설계) */
export type ShortConsent = {
  fp: Hex32; by: string; byLabel?: string; ts: number; repaid: Money; face: Money; memo?: string; sha256: Hex32;
  valid?: boolean;   // 동의한 받은 돈이 지금 받은 돈과 같은가(다르면 다시 동의받는다)
};
/** POST /api/records/consent/:fp (그 채권의 업체) */
export type ShortConsentInput = { memo?: string };

/** 등록 연체정보: 업체가 기존 조회회사에 직접 등록했다고 적어 둔 기록(체인 밖). 알제은 등록하지 않는다 */
export type CreditRegistration = { fp: Hex32; by: string; ts: number; bureau: string; memo?: string };
/** GET /api/records/credit/:fp — 등록 조건(만기 뒤 90일·분쟁 아님)과 적어 둔 기록 */
export type CreditRegView = {
  fp: Hex32; daysPastDue: number | null; needDays: number; eligible: boolean; reasons: string[]; record: CreditRegistration | null;
};
export type CreditRegInput = { bureau: string; memo?: string };

/** 배의 당사자(합성). 신고 대리점은 채무자가 아니다. 계약 채무자는 송장의 발주 회사다 */
export type VesselParties = {
  vesselKey: Hex32; owner: string; agent: string; manager?: string | null;
  debtors: { key: Hex32; name: string }[];   // 이 배의 송장에 적힌 계약 채무자(발주 회사)
};
/** 기항 한 줄의 출처 표시: 출처 · 기준 시각 · 선박 식별자 · 맞춘 결과(못 맞췄으면 까닭) */
export type CallMatchView = {
  arrival: number; source: string; asOf: number; idType: string; idValue: string; agent?: string;
  matched: boolean; reason: string;
};
/** GET /api/records/vessel/:key */
export type VesselRecords = { parties: VesselParties; calls: CallMatchView[] };
/** GET /api/records/debtor/:key — 고객확인과 이 회사가 계약 채무자인 배(신고 대리점·선주와 나눔) */
export type DebtorRecords = { kyc: DebtorKyc | null; groupBasis?: GroupBasis | null; debtorCase?: DebtorCase | null; vessels: { key: Hex32; name: string; agent: string; owner: string }[] };

// ───────── 서버와 모의가 같이 쓰는 값 ─────────
/** 합성 신고 대리점. 같은 대리점이 여러 배를 신고한다(대리점은 채무자가 아니다) */
export const SYN_AGENTS = ['합성 해운대리점 P', '합성 선박대리점 Q', '합성 해운대리점 R'];
/** 합성 배의 선주·신고 대리점. 이름표(S-01 등)에서 정해진다 */
export function partiesOf(label: string | undefined): { owner: string; agent: string } {
  const num = Number(/(\d+)/.exec(label ?? '')?.[1] ?? 0);
  return { owner: `선주사 ${label ?? '?'}(합성)`, agent: SYN_AGENTS[num % SYN_AGENTS.length] };
}
/** 등록 연체정보를 적을 수 있는 만기 뒤 날 수(기획 5.2절: 만기 뒤 90일) */
export const CREDIT_REG_DAYS = 90;
/** 고객확인 제재 대조 결과의 화면 이름 */
export const SANCTIONS_LABEL: Record<KycSanctions, string> = { clear: '해당 없음', hit: '명단에 있음', unchecked: '대조 안 함' };
/** 감액 종결 동의가 없을 때 화면이 막는 까닭(서버·모의 같은 문장) */
export const CONSENT_MISSING = '업체의 감액 종결 동의가 없습니다(체인 밖 운영 규칙). 프로그램은 이 동의를 보지 않습니다(업체 서명 명령은 설계).';
export const CONSENT_STALE = '업체가 동의한 뒤 받은 돈이 바뀌었습니다. 업체의 감액 종결 동의를 다시 받아야 합니다(체인 밖 운영 규칙).';
export const CONSENT_HINT = '업체가 자기 채권 화면에서 「감액 종결에 동의」를 누르면 열립니다.';

// ───────── 다섯 이름(G-044) · 그룹 근거(A-010) · 선장 이름 지우기(G-047) ─────────
/** 채권 한 건의 다섯 이름(체인 밖). 서로 다른 회사일 수 있다. 돈 보낸 회사가 계약 채무자와 다르면 "지급 대리인 확인" */
export type FiveNames = { owner: string; orderer: string; contractDebtor: string; invoiceTo: string; remitter: string };
export type NoteParties = {
  fp: Hex32; names: FiveNames; saved: boolean; by?: string; ts?: number;
  payingAgent: boolean;   // 돈 보낸 회사가 적혀 있고 계약 채무자와 다르다
};
export const FIVE_LABEL: Record<keyof FiveNames, string> = {
  owner: '선박 소유자', orderer: '발주 법인', contractDebtor: '계약상 채무자', invoiceTo: '송장 받은 회사', remitter: '돈 보낸 회사',
};
export const FIVE_KEYS = Object.keys(FIVE_LABEL) as (keyof FiveNames)[];
/** 채무자 그룹 근거(체인 밖): 같은 그룹으로 묶은 근거 서류 이름 · 날짜 · 확인자 */
export type GroupBasis = { debtorKey: Hex32; material: string; dated: string; by: string; byLabel?: string; ts: number };
export type GroupBasisInput = { material: string; dated?: string };
/** 선장 이름(허가서 확인란)과 배의 연결. 지우면 화면·내보내기에서 이름이 빠지고 체인 키는 남는다 */
export type MasterNames = { vesselKey: Hex32; names: string[]; permits: number; erasedTs: number | null };
export const MASTER_ERASED = '(지움)';
const normName = (s: string) => s.replace(/[\s.,(), ]/g, '').toLowerCase();
export const differentPayer = (remitter: string, debtor: string) => Boolean(remitter.trim()) && normName(remitter) !== normName(debtor);
export const PAYER_HINT = ', 지급 대리인 확인(돈 보낸 회사가 계약상 채무자와 다름)';
/** 송장 받은 회사의 기본값(수신인 칸) */
export const invoiceToOf = (recipient: string, debtor: string) => (recipient === 'owner' ? '선장 및 선주' : recipient === 'charterer' ? '용선자, 관리회사' : debtor);

// ───────── 측정 세 지표(A-163·A-164·A-165) ─────────
/** GET /api/records/measures — 둘째 달 등록 건수, 보완 요청 건수, 만기까지 대조 끝난 비율. 시연 날짜(하루 = 설정 초)로 센다 */
export type Measures = {
  secondMonth: { notes: number; suppliers: { supplier: string; label?: string; first: number; secondMonthNotes: number }[] };
  supplements: { total: number; open: number; answered: number; notes: number };
  verifiedByDue: { due: number; verified: number; ratio: number | null };
  method: string;
};
export const MEASURES_METHOD = '시연 날짜로 셉니다. 둘째 달은 업체의 첫 채권 등록 뒤 30~60일. 보완 요청은 체인 밖 심사 기록. 만기까지 대조 끝은 만기가 지난 채권 가운데 두 번째 서류 대조 서명이 만기 전에 들어간 비율입니다. 합성 자료라 실제 운영 값이 아닙니다.';

/** 서류를 처음 연 기록(B-038, 체인 밖). 심사 화면을 연 역할·시각 */
export type DocView = { fp: Hex32; role: string; roleLabel?: string; ts: number };

// ───────── ⑥ 사업자등록번호와 회원 등록 해시(A-023) ─────────
/** 합성 업체의 사업자등록번호(시드와 같은 값). 회원 등록 때 이 번호의 해시를 id_hash 로 넣는다 */
export const SUPPLIER_BIZ: Record<string, string> = { supplierA: '000-00-00011', supplierB: '000-00-00022' };
/** 해시 재료: "BIZ|" + 숫자만 */
export const bizMaterial = (s: string) => 'BIZ|' + s.replace(/\D/g, '');
/** GET /api/records/biz-check/:fp — 허가서 ⑥ 의 해시가 그 업체의 회원 등록 해시(id_hash)와 같은가 */
export type BizCheck = { fp: Hex32; written: string | null; writtenHash: string | null; memberHash: string | null; match: boolean | null; note: string };

// ───────── 채무자 여섯 경우(A-104, 기획 4.3절) ─────────
export type CaseNo = 1 | 2 | 3 | 4 | 5 | 6;
/** 돈을 내는 쪽의 여섯 경우. 회수 수단·한도가 달라진다(기획 4.3절 표를 줄인 말) */
export const DEBTOR_CASES: Record<CaseNo, { name: string; recovery: string }> = {
  1: { name: '① 정기선사(본사나 한국 법인)', recovery: '거래 지속, 한국 법인이면 국내 소송' },
  2: { name: '② 국내 선박대리점', recovery: '자기 명의로 약정했으면 대리점, 대리인 표시면 선주. 건별 서류로 가림' },
  3: { name: '③ 선박관리회사', recovery: '그 회사와의 거래 지속, 그 회사가 맡은 다른 배의 입항. 회사로 셈' },
  4: { name: '④ 외국 선주가 직접', recovery: '인정 선적국이면 우선특권, 재입항 때 가압류, 공유 이력' },
  5: { name: '⑤ 나용선자', recovery: '선적국 법에 따른 우선특권. 선주와 채무자가 다름' },
  6: { name: '⑥ 다른 공급업체(하위 공급)', recovery: '국내 소송뿐. 우선특권 없음' },
};
export const CASE_NOS: CaseNo[] = [1, 2, 3, 4, 5, 6];
/** 채무자 한 곳의 분류(체인 밖, 매입 금융회사 쪽이 서류를 보고 적는다) */
export type DebtorCase = { debtorKey: Hex32; kase: CaseNo; basis: string; by: string; byLabel?: string; ts: number };
export type DebtorCaseInput = { kase: number; basis?: string };

// ───────── 수납 계좌 조회 동의(A-047) ─────────
/** 업체가 수납 계좌의 입금 내역 조회를 허락한 기록(체인 밖). 없으면 둘째 길(업체 계좌로 받아 대조) 상환 단추에 경고 */
export type AccountConsent = { supplier: string; supplierLabel?: string; dated: string; scope: string; by: string; byLabel?: string; ts: number };
export type AccountConsentInput = { dated?: string; scope: string; supplier?: string };
export const ACCOUNT_CONSENT_MISSING = '수납 계좌 조회 동의 기록이 없습니다. 둘째 길(업체 계좌로 받아 대조)은 업체가 그 계좌의 입금 내역 조회를 허락한 건만 씁니다(운영 규칙). 프로그램은 이 기록을 보지 않습니다.';

// ───────── 송장 판본 장부(A-059) ─────────
/** 같은 업체·같은 송장번호로 등록된 채권들. 취소와 재등록이 차례로 남는다. 체인 상태와 서버 기록(감사 줄)에서 읽어 엮는다 */
export type InvoiceVersion = {
  no: number; fp: Hex32; status: string; registeredTs: number; invoiceSha: Hex32 | null; prevSha: Hex32 | null;
  reason: string; closedTs: number | null; closedWhy: string | null; current: boolean;
};
export type InvoiceVersions = { invoiceNo: string; supplier: string; versions: InvoiceVersion[]; note: string };
/** 체인 상태 번호 → 화면 이름 */
export const STATUS_NAME_KO = (code: number) => STATUS_LABEL[STATUS_CODE[code]] ?? String(code);
export const INVOICE_VERSIONS_NOTE = '같은 업체가 같은 송장번호로 올린 채권을 등록 순서로 엮었습니다. 송장번호를 바꿔 다시 올리면 따로 잡힙니다. 판본 해시는 붙인 송장 파일의 SHA-256 입니다.';
