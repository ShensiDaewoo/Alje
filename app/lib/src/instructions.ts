// 명령 55개의 인코더와 계정 목록. 순서와 쓰기·서명 표시는 programs/hangjeok/src/lib.rs 의 #[derive(Accounts)] 와
// scripts/flow.mjs 의 I.* 를 따른다. 비어 있는 선택 계정(Option<Account>) 자리는 프로그램 주소로 채운다(Anchor 규칙).
import { PublicKey, SystemProgram, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { NO_GROUP, PROGRAM_ID, TOKEN } from './constants.ts';
import { bool, bytes32, disc, i64, pk, u16, u32, u64, u8 } from './encode.ts';
import { CONFIG, FEE, PROGRAM_DATA, RESERVE, SHARE, VAULT, callPda, groupPda, juniorPda, memberPda, notePda, pairPda, permitPda, sresPda, vesselPda } from './pda.ts';
import { noteFingerprint } from './fingerprint.ts';
import type { ConfigExt, Params } from './accounts.ts';

const SYS = SystemProgram.programId;
const acc = (pubkey: PublicKey, w = false, s = false): AccountMeta => ({ pubkey, isWritable: w, isSigner: s });
const none = (): AccountMeta => acc(PROGRAM_ID);
const ix = (name: string, keys: AccountMeta[], ...data: Buffer[]) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([disc(name), ...data]) });
type B32 = Uint8Array | Buffer;
type Int = number | bigint;

/** 명령 이름(프로그램의 함수 이름) 55개. 끝의 스물은 7회차 추가 설정 명령이다(P1 넷, P2 일곱, P3 넷, P4 다섯) */
export const INSTRUCTION_NAMES = [
  'initialize', 'init_pool', 'register_member', 'set_member_active', 'set_investor_approved', 'set_paused', 'set_attestor',
  'propose_admin', 'accept_admin', 'open_vessel', 'attest_screening', 'attest_port_call', 'attest_departure', 'enroll_master_key',
  'register_note', 'countersign_note', 'attach_receipt', 'verify_document', 'record_payment', 'attest_paid', 'mark_overdue',
  'open_dispute', 'resolve_dispute', 'cancel_unadvanced', 'dismiss_unadvanced_dispute', 'deposit', 'withdraw', 'advance',
  'repay_note', 'settle_short', 'write_off', 'junior_deposit', 'junior_withdraw', 'write_down_worthless', 'release_supplier_reserve',
  'init_config_ext', 'attest_paid_on', 'set_debtor_key', 'consent_settle_short',
  'attach_question_doc', 'attest_question', 'approve_purchase', 'revoke_purchase_approval', 'mark_no_finance', 'set_hold', 'clear_hold',
  'receive_buyback', 'book_supplier_debt', 'withdraw_fees', 'recover_written_off',
  'set_pair_limit', 'check_stop', 'clear_stop', 'set_group_large', 'recompute_top',
] as const;

/** 7회차 추가 설정(ConfigExt) 인코딩. `extSet`·`retiredAttestors` 는 프로그램이 적는 칸이라 0으로 보낸다(273바이트) */
export function encodeConfigExt(x: Partial<ConfigExt>): Buffer {
  return Buffer.concat([
    bool(false), u8(x.docAttestorMask ?? 0), bool(Boolean(x.overdueAdminOnly)), bool(Boolean(x.debtorKeyByFinancier)),
    bool(Boolean(x.requireSupplierConsent)), bool(Boolean(x.depositAtExitNav)), bool(Boolean(x.noOwnerHaircutIfConfirmed)), Buffer.alloc(32 * 6),
    bool(Boolean(x.perQuestion)), bool(Boolean(x.requireQ4)), bool(Boolean(x.requireQ7)), bool(Boolean(x.requireApproval)),
    u32(x.approvalMaxSecs ?? 0), u32(x.holdMaxSecs ?? 0),
    u16(x.supplierHoldCapBps ?? 0), bool(Boolean(x.debtOffset)), x.feeRecipient ? pk(x.feeRecipient) : Buffer.alloc(32),
    bool(Boolean(x.pairLimitRequired)),
    u16(x.stopOverdueBps ?? 0), u16(x.stopDilutionBps ?? 0), u16(x.stopCollectDays ?? 0), u16(x.stopNewDropBps ?? 0), u64(x.stopMinNav ?? 0n),
    u16(x.largeCapBps ?? 0), u16(x.largeTotalBps ?? 0), u16(x.top5Bps ?? 0),
    u32(x.incomeUnlockSecs ?? 0),
  ]);
}

export function encodeParams(p: Params): Buffer {
  return Buffer.concat([
    u32(p.minTenor), u32(p.maxTenor), u32(p.grace), u32(p.writeoff), u32(p.screeningMaxAge), u32(p.maxStay), u32(p.registerWindow),
    u16(p.protocolFeeShareBps), u16(p.reserveBps), u16(p.vesselCapBps), u16(p.docOnlyHaircutBps),
    u16(p.flagHaircutBps), u16(p.ownerHaircutBps), u16(p.minCallsForAdvance), u16(p.supplierHoldBps),
    u16(p.supplierCapBps), u32(p.recurrenceWindow), u32(p.minCallGap), u32(p.feePeriod), u16(p.groupCapBps), u16(p.juniorMinBps),
    u16(p.unknownDebtorHaircutBps), u16(p.minPaidDealsBeforeAdvance), u8(p.portAttestorMask), ...p.feeTierBps.map(u16), bool(p.requireConfirmedDebtor),
    u64(p.bankChargeMax), u32(p.postingLag),
  ]);
}

// ───────────── 설정 ─────────────
export const initialize = (a: { admin: PublicKey; mint: PublicKey; attestors: PublicKey[]; threshold: number; portCode?: string; params: Params }) =>
  // admin 은 이 프로그램의 업그레이드 권한자여야 한다(G-015, NotUpgradeAuthority). 프로그램 데이터 계정을 끝에 넘긴다
  ix('initialize', [acc(a.admin, true, true), acc(CONFIG, true), acc(a.mint), acc(SYS), acc(PROGRAM_DATA)],
    ...a.attestors.map(pk), u8(a.threshold), Buffer.from((a.portCode ?? 'KRPUS').padEnd(5).slice(0, 5)), encodeParams(a.params));

export const initPool = (a: { admin: PublicKey; mint: PublicKey }) =>
  ix('init_pool', [acc(a.admin, true, true), acc(CONFIG, true), acc(a.mint), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(SHARE, true),
    acc(TOKEN), acc(TOKEN), acc(SYS)]);

export const registerMember = (a: { admin: PublicKey; wallet: PublicKey; role: number; idHash?: B32 }) =>
  ix('register_member', [acc(a.admin, true, true), acc(CONFIG), acc(memberPda(a.wallet), true), acc(SYS)],
    pk(a.wallet), u8(a.role), a.idHash ? bytes32(a.idHash) : Buffer.alloc(32, 7));

/** 투자자를 끌 때는 그 지분 계좌(investorShare)를 넘겨 다시 동결한다. 그 밖에는 비운다 */
export const setMemberActive = (a: { admin: PublicKey; wallet: PublicKey; active: boolean; investorShare?: PublicKey }) =>
  ix('set_member_active', [acc(a.admin, false, true), acc(CONFIG), acc(memberPda(a.wallet), true),
    a.investorShare ? acc(SHARE) : none(), a.investorShare ? acc(a.investorShare, true) : none(), a.investorShare ? acc(TOKEN) : none()], bool(a.active));

export const setInvestorApproved = (a: { admin: PublicKey; owner: PublicKey; investorShare: PublicKey; approved: boolean }) =>
  ix('set_investor_approved', [acc(a.admin, false, true), acc(CONFIG), acc(memberPda(a.owner)), acc(SHARE), acc(a.investorShare, true), acc(TOKEN)], bool(a.approved));

export const setPaused = (a: { admin: PublicKey; paused: boolean }) => ix('set_paused', [acc(a.admin, false, true), acc(CONFIG, true)], bool(a.paused));
export const setAttestor = (a: { admin: PublicKey; index: number; attestor: PublicKey }) =>
  ix('set_attestor', [acc(a.admin, false, true), acc(CONFIG, true)], u8(a.index), pk(a.attestor));
/** 7회차 추가 설정. 관리자, 풀을 만들기(init_pool) 전에 한 번만. 부르지 않으면 모든 칸이 0(지금 동작) */
export const initConfigExt = (a: { admin: PublicKey; ext: Partial<ConfigExt> }) =>
  ix('init_config_ext', [acc(a.admin, false, true), acc(CONFIG, true)], encodeConfigExt(a.ext));
export const proposeAdmin = (a: { admin: PublicKey; newAdmin: PublicKey }) => ix('propose_admin', [acc(a.admin, false, true), acc(CONFIG, true)], pk(a.newAdmin));
export const acceptAdmin = (a: { newAdmin: PublicKey }) => ix('accept_admin', [acc(a.newAdmin, false, true), acc(CONFIG, true)]);

// ───────────── 선박 ─────────────
export const openVessel = (a: { attestor: PublicKey; vesselKey: B32 }) =>
  ix('open_vessel', [acc(a.attestor, true, true), acc(CONFIG), acc(vesselPda(a.vesselKey), true), acc(SYS)], bytes32(a.vesselKey));

export const attestScreening = (a: { attestor: PublicKey; vesselKey: B32; listed: boolean; listHash: B32; asOf: Int; flagTier: number; groupKey?: B32 }) =>
  ix('attest_screening', [acc(a.attestor, false, true), acc(CONFIG), acc(vesselPda(a.vesselKey), true)],
    bool(a.listed), bytes32(a.listHash), i64(a.asOf), u8(a.flagTier), a.groupKey ? bytes32(a.groupKey) : NO_GROUP);

export const attestPortCall = (a: { attestor: PublicKey; vesselKey: B32; arrival: Int }) =>
  ix('attest_port_call', [acc(a.attestor, true, true), acc(CONFIG), acc(vesselPda(a.vesselKey), true), acc(callPda(a.vesselKey, a.arrival), true), acc(SYS)],
    bytes32(a.vesselKey), i64(a.arrival));

export const attestDeparture = (a: { attestor: PublicKey; vesselKey: B32; arrival: Int; departure: Int }) =>
  ix('attest_departure', [acc(a.attestor, false, true), acc(CONFIG), acc(callPda(a.vesselKey, a.arrival), true)], i64(a.departure));

export const enrollMasterKey = (a: { attestor: PublicKey; vesselKey: B32; arrival: Int; master: PublicKey }) =>
  ix('enroll_master_key', [acc(a.attestor, false, true), acc(CONFIG), acc(callPda(a.vesselKey, a.arrival), true)], pk(a.master));

// ───────────── 채권 ─────────────
/**
 * 채권 등록. fingerprint 는 sha256(permitKey ‖ line)로 계산해 넣는다(프로그램이 다시 계산해 대조한다).
 * permitTotal: 허가서 금액합계(같은 허가 건의 줄마다 같은 값). debtorKey: 발주 회사 지문(0이면 모름).
 */
export const registerNote = (a: {
  supplier: PublicKey; vesselKey: B32; arrival: Int; permitKey: B32; line: number; permitTotal: Int; face: Int;
  deliveryTs: Int; dueTs: Int; docHash?: B32; ownerOrdered: boolean; debtorKey?: B32;
}) => {
  const fp = noteFingerprint(a.permitKey, a.line);
  return ix('register_note',
    [acc(a.supplier, true, true), acc(memberPda(a.supplier)), acc(CONFIG, true), acc(vesselPda(a.vesselKey), true), acc(callPda(a.vesselKey, a.arrival)),
      acc(sresPda(a.supplier), true), acc(notePda(fp), true), acc(permitPda(a.permitKey), true), acc(SYS)],
    fp, bytes32(a.permitKey), u16(a.line), u64(a.permitTotal), u64(a.face), i64(a.deliveryTs), i64(a.dueTs),
    a.docHash ? bytes32(a.docHash) : Buffer.alloc(32, 3), bool(a.ownerOrdered), a.debtorKey ? bytes32(a.debtorKey) : NO_GROUP);
};

export const countersignNote = (a: { master: PublicKey; vesselKey: B32; arrival: Int; fp: B32 }) =>
  ix('countersign_note', [acc(a.master, false, true), acc(CONFIG), acc(callPda(a.vesselKey, a.arrival)), acc(notePda(a.fp), true)]);

export const attachReceipt = (a: { supplier: PublicKey; fp: B32; receiptHash: B32 }) =>
  ix('attach_receipt', [acc(a.supplier, false, true), acc(notePda(a.fp), true)], bytes32(a.receiptHash));

export const verifyDocument = (a: { attestor: PublicKey; fp: B32 }) =>
  ix('verify_document', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true)]);

/** group: 이 채권의 채무자 그룹(확인된 발주 회사, 없으면 배의 확정 그룹). 쌍 기록 PDA 를 찾는 데 쓴다 */
export const recordPayment = (a: { supplier: PublicKey; vesselKey: B32; fp: B32; amount: Int; group: B32 }) =>
  ix('record_payment', [acc(a.supplier, true, true), acc(CONFIG), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true), acc(sresPda(a.supplier), true),
    acc(pairPda(a.supplier, a.group), true), acc(SYS)], u64(a.amount));

/** group: 수금 신고 때 정해진 쌍의 채무자(채권의 group_key).
 *  vesselKey: 연체로 표시된 뒤 받은 건이면 그 배 PDA 를 끝에 하나 더 붙인다(remaining account, 쓰기). 정족수가 모이면 배의 미결 연체가 하나 풀린다 */
export const attestPaid = (a: { attestor: PublicKey; supplier: PublicKey; fp: B32; group: B32; vesselKey?: B32 }) =>
  ix('attest_paid', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true), acc(pairPda(a.supplier, a.group), true),
    ...(a.vesselKey ? [acc(vesselPda(a.vesselKey), true)] : [])]);

/** 은행 입금일을 적는 입금 확인(G-008). paidOn: 은행 내역의 입금일, remitRef: 송금 참조 해시. 계정은 attest_paid 와 같다 */
export const attestPaidOn = (a: { attestor: PublicKey; supplier: PublicKey; fp: B32; group: B32; paidOn: Int; remitRef: B32; vesselKey?: B32 }) =>
  ix('attest_paid_on', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true), acc(pairPda(a.supplier, a.group), true),
    ...(a.vesselKey ? [acc(vesselPda(a.vesselKey), true)] : [])], i64(a.paidOn), bytes32(a.remitRef));

/** 발주 회사 지문을 심사 담당이 넣는다(G-013, 추가 설정 debtorKeyByFinancier 에서만). 대조 서명 전에만 */
export const setDebtorKey = (a: { attestor: PublicKey; fp: B32; debtorKey: B32 }) =>
  ix('set_debtor_key', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true)], bytes32(a.debtorKey));

// ───────────── 7회차 P2 심사 칸(추가 설정이 꺼져 있으면 FeatureOff) ─────────────
/** 질문별 서류 해시(G-003). 업체 서명. q: 4 선적완료증명서, 5 발주서, 7 구매 약관, 0 양도 통지서 */
export const attachQuestionDoc = (a: { supplier: PublicKey; fp: B32; q: number; hash: B32 }) =>
  ix('attach_question_doc', [acc(a.supplier, false, true), acc(CONFIG), acc(notePda(a.fp), true)], u8(a.q), bytes32(a.hash));
/** 질문별 대조 서명(G-003). q: 2·3(인수증 해시), 4, 5, 7 */
export const attestQuestion = (a: { attestor: PublicKey; fp: B32; q: number }) =>
  ix('attest_question', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true)], u8(a.q));
/** 매입 승인(G-004). validSecs: 유효 기간(초), 설정 approvalMaxSecs 이하 */
export const approvePurchase = (a: { attestor: PublicKey; fp: B32; validSecs: number }) =>
  ix('approve_purchase', [acc(a.attestor, false, true), acc(CONFIG), acc(notePda(a.fp), true)], u32(a.validSecs));
const noteByKey = (name: string, authority: PublicKey, fp: B32, ...data: Buffer[]) =>
  ix(name, [acc(authority, false, true), acc(CONFIG), acc(notePda(fp), true)], ...data);
/** 매입 승인 거두기(G-005). 관리자 또는 서류 대조 자리의 검증 키 */
export const revokePurchaseApproval = (a: { authority: PublicKey; fp: B32 }) => noteByKey('revoke_purchase_approval', a.authority, a.fp);
/** 금융 미사용 표시(G-009). 업체(채권 주인) 또는 관리자. 되돌리지 않는다 */
export const markNoFinance = (a: { authority: PublicKey; fp: B32 }) => noteByKey('mark_no_finance', a.authority, a.fp);
/** 보류(G-007). 관리자. kind 1 입금 미배분, 2 보완 대기 */
export const setHold = (a: { admin: PublicKey; fp: B32; kind: number }) => noteByKey('set_hold', a.admin, a.fp, u8(a.kind));
/** 보류 풀기(G-007). 관리자. newDueTs: 보완 대기를 푸는 선지급 전 채권의 새 만기(없으면 그대로) */
export const clearHold = (a: { admin: PublicKey; fp: B32; newDueTs?: Int | null }) =>
  noteByKey('clear_hold', a.admin, a.fp, a.newDueTs == null ? u8(0) : Buffer.concat([u8(1), i64(a.newDueTs)]));

// ───────────── 7회차 P3 돈의 길 ─────────────
/** 되사기 대금(G-010). 업체와 관리자가 함께 서명한다. 손실이 난 채 닫힌 채권에, 선순위 → 후순위 몫의 손실까지 */
export const receiveBuyback = (a: { supplier: PublicKey; admin: PublicKey; fp: B32; mint: PublicKey; supplierToken: PublicKey; amount: Int; refHash: B32 }) =>
  ix('receive_buyback', [acc(a.supplier, false, true), acc(a.admin, false, true), acc(CONFIG, true), acc(notePda(a.fp), true), acc(sresPda(a.supplier), true),
    acc(a.mint), acc(a.supplierToken, true), acc(VAULT, true), acc(RESERVE, true), acc(TOKEN)], u64(a.amount), bytes32(a.refHash));
/** 업체 부채로 옮기기(G-017, 추가 설정 debtOffset 에서만). 관리자. 감액 종결·분쟁 인정 취소로 손실이 난 채권에 한 번 */
export const bookSupplierDebt = (a: { admin: PublicKey; supplier: PublicKey; fp: B32 }) =>
  ix('book_supplier_debt', [acc(a.admin, false, true), acc(CONFIG), acc(notePda(a.fp), true), acc(sresPda(a.supplier), true)]);
/** 수수료 금고 인출(G-040). 관리자. 받는 계좌의 주인이 설정의 feeRecipient 여야 한다 */
export const withdrawFees = (a: { admin: PublicKey; mint: PublicKey; recipientToken: PublicKey; amount: Int }) =>
  ix('withdraw_fees', [acc(a.admin, false, true), acc(CONFIG), acc(a.mint), acc(FEE, true), acc(a.recipientToken, true), acc(TOKEN)], u64(a.amount));
/** 상각 뒤 회수(G-042). 관리자. 상각한 채권에, 액면 − 받은 돈까지. paidOn: 은행 입금일, remitRef: 송금 참조 해시 */
export const recoverWrittenOff = (a: {
  payer: PublicKey; supplier: PublicKey; fp: B32; group: B32; mint: PublicKey; payerToken: PublicKey; supplierToken: PublicKey;
  amount: Int; paidOn: Int; remitRef: B32;
}) => ix('recover_written_off',
  [acc(a.payer, false, true), acc(CONFIG, true), acc(notePda(a.fp), true), acc(sresPda(a.supplier), true), acc(groupPda(a.group), true), acc(a.mint),
    acc(a.payerToken, true), acc(VAULT, true), acc(RESERVE, true), acc(a.supplierToken, true), acc(TOKEN)],
  u64(a.amount), i64(a.paidOn), bytes32(a.remitRef));

// ───────────── 7회차 P4 한도·멈춤·수익 ─────────────
/** 쌍별 약정 한도(G-019). 관리자. group: 채무자 그룹 키(모르면 0 32바이트). limit 0은 한도 없음. 쌍 기록이 없으면 만든다 */
export const setPairLimit = (a: { admin: PublicKey; supplier: PublicKey; group: B32; limit: Int }) =>
  ix('set_pair_limit', [acc(a.admin, true, true), acc(CONFIG), acc(pairPda(a.supplier, a.group), true), acc(SYS)],
    pk(a.supplier), bytes32(a.group), u64(a.limit));
/** 대형 채무자 표시(G-020). 관리자. ratingHash: 신용등급 확인 자료 해시(대형이면 0이 아니어야 한다). 그룹 계정이 없으면 만든다 */
export const setGroupLarge = (a: { admin: PublicKey; group: B32; large: boolean; ratingHash: B32 }) =>
  ix('set_group_large', [acc(a.admin, true, true), acc(CONFIG, true), acc(groupPda(a.group), true), acc(SYS)], bytes32(a.group), bool(a.large), bytes32(a.ratingHash));
/** 상위 캐시 다시 세기(G-020). 누구나. groups: 나가 있는 원금이 있는 대형 아닌 그룹을 모두(빠지면 AccountMismatch) */
export const recomputeTop = (a: { caller: PublicKey; groups: B32[] }) =>
  ix('recompute_top', [acc(a.caller, false, true), acc(CONFIG, true), ...a.groups.map((g) => acc(groupPda(g)))]);
/** 새 매입 멈춤 사유 검사(G-021). 누구나. 넘은 사유가 없으면 StopNotTriggered */
export const checkStop = (a: { caller: PublicKey }) => ix('check_stop', [acc(a.caller, false, true), acc(CONFIG, true)]);
/** 새 매입 멈춤 풀기(G-021). 관리자. 넘는 값이 없어진 뒤에만. evidenceHash: 푼 근거 자료의 해시 */
export const clearStop = (a: { admin: PublicKey; evidenceHash: B32 }) => ix('clear_stop', [acc(a.admin, false, true), acc(CONFIG, true)], bytes32(a.evidenceHash));

/** group: 선지급한 채권이면 그 채권의 채무자 그룹(필수), 아니면 null */
export const markOverdue = (a: { caller: PublicKey; vesselKey: B32; fp: B32; group?: B32 | null }) =>
  ix('mark_overdue', [acc(a.caller, false, true), acc(CONFIG, true), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true),
    a.group ? acc(groupPda(a.group), true) : none()]);

/**
 * group: 선지급한 채권이 연체에서 분쟁으로 넘어갈 때 필수. 넘겨도 해가 없으므로 선지급한 채권이면 늘 넘긴다.
 * impair: 설정 계정을 쓰기 가능으로 넘긴다. 정족수를 채우는 서명이면 프로그램이 그 자리에서 선지급 원금을 연체 원금에 넣는다
 * (lib.rs 의 계정 목록은 읽기 전용이지만 쓰기 가능으로 넘겨도 된다)
 */
export const openDispute = (a: { attestor: PublicKey; vesselKey: B32; fp: B32; group?: B32 | null; impair?: boolean }) =>
  ix('open_dispute', [acc(a.attestor, false, true), acc(CONFIG, Boolean(a.impair)), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true),
    a.group ? acc(groupPda(a.group), true) : none()]);

/**
 * pair: 7회차 P4 G-019. 참이면 쌍 기록(공급업체·채무자 그룹)을 `remaining_accounts` 첫 자리로 붙여 그 쌍의 나가 있는 원금을 줄인다.
 * 추가 설정 pairLimitRequired 에서는 선지급한 채권을 닫을 때 꼭 붙여야 한다
 */
type CloseArgs = {
  authority: PublicKey; supplier: PublicKey; vesselKey: B32; fp: B32; mint: PublicKey; supplierToken: PublicKey; group: B32; permitKey?: B32 | null;
  pair?: boolean;
};
const closeKeys = (a: CloseArgs) => [acc(a.authority, false, true), acc(CONFIG, true), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true),
  acc(sresPda(a.supplier), true), acc(groupPda(a.group), true), acc(a.mint), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true),
  acc(a.supplierToken, true), acc(TOKEN), a.permitKey ? acc(permitPda(a.permitKey), true) : none(),
  ...(a.pair ? [acc(pairPda(a.supplier, a.group), true)] : [])];

/** 이의 판정. upheld(인용)면 허가 건 계정(permitKey)이 필요하다 */
export const resolveDispute = (a: CloseArgs & { upheld: boolean }) => ix('resolve_dispute', closeKeys(a), bool(a.upheld));
export const settleShort = (a: CloseArgs) => ix('settle_short', closeKeys({ ...a, permitKey: null }));
export const writeOff = (a: CloseArgs) => ix('write_off', closeKeys({ ...a, permitKey: null }));
/** 업체(채권 주인)의 감액 종결 동의(G-018, 추가 설정 requireSupplierConsent 에서만). minRepaid: 동의한 최소 회수액 */
export const consentSettleShort = (a: { supplier: PublicKey; fp: B32; minRepaid: Int }) =>
  ix('consent_settle_short', [acc(a.supplier, false, true), acc(CONFIG), acc(notePda(a.fp), true)], u64(a.minRepaid));

type CancelArgs = { authority: PublicKey; supplier: PublicKey; vesselKey: B32; fp: B32; permitKey: B32 };
const cancelKeys = (a: CancelArgs) => [acc(a.authority, false, true), acc(CONFIG), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true),
  acc(sresPda(a.supplier), true), acc(permitPda(a.permitKey), true)];
export const cancelUnadvanced = (a: CancelArgs) => ix('cancel_unadvanced', cancelKeys(a));
export const dismissUnadvancedDispute = (a: CancelArgs) => ix('dismiss_unadvanced_dispute', cancelKeys(a));

// ───────────── 풀 ─────────────
type PoolArgs = { investor: PublicKey; mint: PublicKey; investorToken: PublicKey; investorShare: PublicKey };
const poolKeys = (a: PoolArgs) => [acc(a.investor, false, true), acc(memberPda(a.investor)), acc(CONFIG, true), acc(a.mint), acc(SHARE, true), acc(VAULT, true),
  acc(a.investorToken, true), acc(a.investorShare, true), acc(TOKEN), acc(TOKEN)];
export const deposit = (a: PoolArgs & { amount: Int }) => ix('deposit', poolKeys(a), u64(a.amount));
export const withdraw = (a: PoolArgs & { shares: Int }) => ix('withdraw', poolKeys(a), u64(a.shares));

/** group: 확인된 발주 회사가 있으면 그 회사, 없으면 배의 확정 그룹(프로그램의 debtor_group) */
export const advance = (a: { supplier: PublicKey; vesselKey: B32; fp: B32; group: B32; mint: PublicKey; supplierToken: PublicKey }) =>
  ix('advance', [acc(a.supplier, true, true), acc(memberPda(a.supplier)), acc(CONFIG, true), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true),
    acc(sresPda(a.supplier), true), acc(groupPda(a.group), true), acc(pairPda(a.supplier, a.group), true), acc(a.mint), acc(VAULT, true),
    // 준비금 금고는 쓰기 가능으로 넘긴다: 업체 부채 상계(G-017)의 후순위 몫이 그리로 간다(프로그램은 쓰기를 요구하지 않는다)
    acc(RESERVE, true), acc(a.supplierToken, true), acc(TOKEN), acc(SYS)]);

/** 상환(관리자만). paidOn: 은행 입금일, remitRef: 송금 참조 해시, bankCharge: 허용폭 안의 은행 수수료 부족분 */
export const repayNote = (a: {
  payer: PublicKey; supplier: PublicKey; vesselKey: B32; fp: B32; group: B32; mint: PublicKey; payerToken: PublicKey; supplierToken: PublicKey;
  amount: Int; paidOn: Int; remitRef: B32; bankCharge?: Int;
}) => ix('repay_note',
  [acc(a.payer, false, true), acc(CONFIG, true), acc(vesselPda(a.vesselKey), true), acc(notePda(a.fp), true), acc(sresPda(a.supplier), true), acc(groupPda(a.group), true),
    acc(pairPda(a.supplier, a.group), true), acc(a.mint), acc(a.payerToken, true), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(a.supplierToken, true), acc(TOKEN)],
  u64(a.amount), i64(a.paidOn), bytes32(a.remitRef), u64(a.bankCharge ?? 0));

type JuniorArgs = { provider: PublicKey; mint: PublicKey; providerToken: PublicKey };
const juniorKeys = (a: JuniorArgs) => [acc(a.provider, true, true), acc(memberPda(a.provider)), acc(CONFIG, true), acc(juniorPda(a.provider), true), acc(a.mint),
  acc(RESERVE, true), acc(a.providerToken, true), acc(TOKEN), acc(SYS)];
export const juniorDeposit = (a: JuniorArgs & { amount: Int }) => ix('junior_deposit', juniorKeys(a), u64(a.amount));
export const juniorWithdraw = (a: JuniorArgs & { shares: Int }) => ix('junior_withdraw', juniorKeys(a), u64(a.shares));

/** 값이 0인 지분 정리(서명 없음, 누구나). juniorOwner: 공동 준비금이 0일 때 그 사람의 후순위 위치를,
 *  holderShare: 순자산이 0일 때 그 선순위 지분 계좌를 정리한다. 둘 중 하나는 있어야 한다 */
export const writeDownWorthless = (a: { juniorOwner?: PublicKey; holderShare?: PublicKey }) =>
  ix('write_down_worthless', [acc(CONFIG, true), a.juniorOwner ? acc(juniorPda(a.juniorOwner), true) : none(),
    a.holderShare ? acc(SHARE, true) : none(), a.holderShare ? acc(a.holderShare, true) : none(), a.holderShare ? acc(TOKEN) : none()]);

export const releaseSupplierReserve = (a: { supplier: PublicKey; mint: PublicKey; supplierToken: PublicKey }) =>
  ix('release_supplier_reserve', [acc(a.supplier, false, true), acc(CONFIG, true), acc(sresPda(a.supplier), true), acc(a.mint), acc(RESERVE, true),
    acc(a.supplierToken, true), acc(TOKEN)]);
