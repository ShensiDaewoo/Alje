// 계정 해독. 배치는 programs/hangjeok/src/state.rs 의 필드 순서(Borsh, 8바이트 구분자 뒤)다.
import { PublicKey } from '@solana/web3.js';
import { accountDisc } from './encode.ts';

type FieldType = 'pk' | 'pk3' | 'pk6' | 'b32' | 'b5' | 'b8' | 'bool' | 'u8' | 'u16' | 'u32' | 'u64' | 'i64' | 'i64x4' | 'u16x4' | 'month4' | 'top8';
type Schema = [string, FieldType][];

const PARAMS: Schema = [
  ['minTenor', 'u32'], ['maxTenor', 'u32'], ['grace', 'u32'], ['writeoff', 'u32'], ['screeningMaxAge', 'u32'], ['maxStay', 'u32'], ['registerWindow', 'u32'],
  ['protocolFeeShareBps', 'u16'], ['reserveBps', 'u16'], ['vesselCapBps', 'u16'], ['docOnlyHaircutBps', 'u16'], ['flagHaircutBps', 'u16'],
  ['ownerHaircutBps', 'u16'], ['minCallsForAdvance', 'u16'], ['supplierHoldBps', 'u16'],
  ['supplierCapBps', 'u16'], ['recurrenceWindow', 'u32'], ['minCallGap', 'u32'], ['feePeriod', 'u32'], ['groupCapBps', 'u16'], ['juniorMinBps', 'u16'],
  ['unknownDebtorHaircutBps', 'u16'], ['minPaidDealsBeforeAdvance', 'u16'], ['portAttestorMask', 'u8'], ['feeTierBps', 'u16x4'], ['requireConfirmedDebtor', 'bool'],
  ['bankChargeMax', 'u64'], ['postingLag', 'u32'],
];

/** 7회차 추가 설정(state.rs 의 ConfigExt). Config 맨 끝에 있다. 모든 칸이 0이면 이 칸이 생기기 전 동작이다 */
const CONFIG_EXT: Schema = [
  ['extSet', 'bool'], ['docAttestorMask', 'u8'], ['overdueAdminOnly', 'bool'], ['debtorKeyByFinancier', 'bool'],
  ['requireSupplierConsent', 'bool'], ['depositAtExitNav', 'bool'], ['noOwnerHaircutIfConfirmed', 'bool'], ['retiredAttestors', 'pk6'],
  // P2 심사 칸
  ['perQuestion', 'bool'], ['requireQ4', 'bool'], ['requireQ7', 'bool'], ['requireApproval', 'bool'], ['approvalMaxSecs', 'u32'], ['holdMaxSecs', 'u32'],
  // P3 돈의 길
  ['supplierHoldCapBps', 'u16'], ['debtOffset', 'bool'], ['feeRecipient', 'pk'],
  // P4(G-019~G-024)
  ['pairLimitRequired', 'bool'],
  ['stopOverdueBps', 'u16'], ['stopDilutionBps', 'u16'], ['stopCollectDays', 'u16'], ['stopNewDropBps', 'u16'], ['stopMinNav', 'u64'],
  ['largeCapBps', 'u16'], ['largeTotalBps', 'u16'], ['top5Bps', 'u16'],
  ['incomeUnlockSecs', 'u32'],
];

export const SCHEMAS: Record<string, Schema> = {
  Config: [['admin', 'pk'], ['attestors', 'pk3'], ['threshold', 'u8'], ['portCode', 'b5'], ['mint', 'pk'], ['shareMint', 'pk'],
    ['vault', 'pk'], ['reserveVault', 'pk'], ['feeVault', 'pk'], ...PARAMS,
    ['outstandingPrincipal', 'u64'], ['seniorLossTotal', 'u64'], ['noteCount', 'u64'], ['supplierReserveTotal', 'u64'], ['bump', 'u8'],
    ['poolCash', 'u64'], ['impairedPrincipal', 'u64'], ['paused', 'bool'], ['pendingAdmin', 'pk'], ['juniorSharesTotal', 'u64'], ['juniorCash', 'u64'],
    ['backdatedRepayments', 'u64'], ...CONFIG_EXT,
    // 7회차 P4 G-021: 추가 설정 뒤에 붙는 30일 칸 통계(고리 4칸)와 새 매입 멈춤 비트
    ['months', 'month4'], ['stopFlags', 'u8'],
    // 7회차 P4 G-020: 대형 채무자 합, 대형 아닌 그룹 상위 캐시(8줄), 캐시 밖 그룹 값의 최대
    ['largeOutstanding', 'u64'], ['top', 'top8'], ['evictedMax', 'u64'],
    // 7회차 P4 G-024: 아직 순자산에 다 넣지 않은 선순위 수익과 그 적립 기간
    ['lockedIncome', 'u64'], ['unlockStart', 'i64'], ['unlockEnd', 'i64']],
  Vessel: [['vkey', 'b32'], ['sanctionListed', 'bool'], ['listHash', 'b32'], ['screenedAsOf', 'i64'], ['screenVotes', 'u8'], ['flagTier', 'u8'],
    ['callsConfirmed', 'u32'], ['onTime', 'u32'], ['late', 'u32'], ['shortPaid', 'u32'], ['overdueOpen', 'u32'], ['defaults', 'u32'],
    ['disputesOpen', 'u32'], ['totalDaysLate', 'u32'], ['outstanding', 'u64'], ['lifetimeFace', 'u64'], ['noteCount', 'u32'], ['score', 'u16'], ['bump', 'u8'],
    ['reportedPaid', 'u32'], ['reportedLate', 'u32'], ['recentArrivals', 'i64x4'], ['groupKey', 'b32'], ['confirmedGroup', 'b32'], ['groupSince', 'i64'],
    ['pendingListed', 'bool'], ['pendingListHash', 'b32'], ['pendingAsOf', 'i64'], ['pendingFlagTier', 'u8'], ['pendingGroupKey', 'b32'], ['pendingVotes', 'u8'],
    ['overdueOpenUnconfirmed', 'u32']],
  PortCall: [['vkey', 'b32'], ['arrival', 'i64'], ['arrivalVotes', 'u8'], ['departure', 'i64'], ['departureVotes', 'u8'], ['masterKey', 'pk'],
    ['overdueAtArrival', 'u32'], ['outstandingAtArrival', 'u64'], ['bump', 'u8'], ['masterVotes', 'u8'], ['pendingMaster', 'pk'], ['pendingMasterVotes', 'u8'],
    ['overdueUnconfirmedAtArrival', 'u32']],
  Note: [['fingerprint', 'b32'], ['supplier', 'pk'], ['vesselKey', 'b32'], ['portCall', 'pk'], ['face', 'u64'], ['deliveryTs', 'i64'], ['dueTs', 'i64'],
    ['docHash', 'b32'], ['receiptHash', 'b32'], ['evidence', 'u8'], ['ownerOrdered', 'bool'], ['status', 'u8'], ['prevStatus', 'u8'],
    ['advance', 'u64'], ['feeBps', 'u16'], ['repaid', 'u64'], ['settledTs', 'i64'], ['bump', 'u8'],
    ['docVotes', 'u8'], ['advancedTs', 'i64'], ['impaired', 'bool'], ['feePeriods', 'u8'], ['groupKey', 'b32'], ['disputeVotes', 'u8'],
    ['debtorKey', 'b32'], ['debtorConfirmed', 'bool'], ['permitKey', 'b32'], ['line', 'u16'], ['paidVotes', 'u8'],
    ['bankCharge', 'u64'], ['paidOn', 'i64'], ['remitRef', 'b32'], ['paidVotesOn', 'i64'], ['shortConsent', 'u64'],
    // P2 심사 칸(G-001~G-009)
    ['qVotes', 'b8'], ['poHash', 'b32'], ['loadingHash', 'b32'], ['termsHash', 'b32'], ['noticeHash', 'b32'],
    ['approveVotes', 'u8'], ['approveUntil', 'i64'], ['noFinance', 'bool'], ['hold', 'u8'], ['holdSince', 'i64'],
    // P3 돈의 길(G-043 손실 내역, G-010·042 되돌아온 돈, G-017 업체 부채로 옮김)
    ['lossReserve', 'u64'], ['lossJunior', 'u64'], ['lossSenior', 'u64'], ['recovered', 'u64'], ['debtorRecovered', 'u64'], ['debtBooked', 'bool'],
    ['recSenior', 'u64'], ['recJunior', 'u64']],
  Permit: [['permitKey', 'b32'], ['vesselKey', 'b32'], ['supplier', 'pk'], ['totalFace', 'u64'], ['allocated', 'u64'], ['lines', 'u16'], ['bump', 'u8']],
  SupplierReserve: [['supplier', 'pk'], ['balance', 'u64'], ['openNotes', 'u32'], ['bump', 'u8'], ['outstanding', 'u64'],
    ['debt', 'u64'], ['debtSenior', 'u64'], ['openFace', 'u64']],
  Group: [['groupKey', 'b32'], ['outstanding', 'u64'], ['bump', 'u8'],
    ['onTime', 'u32'], ['late', 'u32'], ['shortPaid', 'u32'], ['overdueOpen', 'u32'], ['defaults', 'u32'], ['score', 'u16'], ['recovered', 'u32'],
    // 7회차 P4 G-020
    ['large', 'bool'], ['ratingHash', 'b32']],
  JuniorPosition: [['owner', 'pk'], ['shares', 'u64'], ['bump', 'u8']],
  PairRecord: [['supplier', 'pk'], ['groupKey', 'b32'], ['closedPaid', 'u32'], ['bump', 'u8'], ['limit', 'u64'], ['outstanding', 'u64']],
  Member: [['wallet', 'pk'], ['role', 'u8'], ['active', 'bool'], ['idHash', 'b32'], ['bump', 'u8']],
};

export type AccountName = keyof typeof SCHEMAS & string;
export const ACCOUNT_DISC: Record<string, Buffer> = Object.fromEntries(Object.keys(SCHEMAS).map((n) => [n, accountDisc(n)]));

export interface Params {
  minTenor: number; maxTenor: number; grace: number; writeoff: number; screeningMaxAge: number; maxStay: number; registerWindow: number;
  protocolFeeShareBps: number; reserveBps: number; vesselCapBps: number; docOnlyHaircutBps: number; flagHaircutBps: number;
  ownerHaircutBps: number; minCallsForAdvance: number; supplierHoldBps: number; supplierCapBps: number; recurrenceWindow: number;
  minCallGap: number; feePeriod: number; groupCapBps: number; juniorMinBps: number; unknownDebtorHaircutBps: number;
  minPaidDealsBeforeAdvance: number; portAttestorMask: number; feeTierBps: number[]; requireConfirmedDebtor: boolean;
  bankChargeMax: bigint; postingLag: number;
}
export const PARAM_KEYS = PARAMS.map(([k]) => k) as (keyof Params)[];

/** 7회차 추가 설정. `extSet` 은 init_config_ext 를 불렀는지, `retiredAttestors` 는 물러난 검증 키(최근 6개)다 */
export interface ConfigExt {
  extSet: boolean; docAttestorMask: number; overdueAdminOnly: boolean; debtorKeyByFinancier: boolean;
  requireSupplierConsent: boolean; depositAtExitNav: boolean; noOwnerHaircutIfConfirmed: boolean; retiredAttestors: PublicKey[];
  perQuestion: boolean; requireQ4: boolean; requireQ7: boolean; requireApproval: boolean; approvalMaxSecs: number; holdMaxSecs: number;
  /** P3: 유보금 상한(열린 액면 bps, 0 없음), 업체 부채 상계, 수수료 받는 계좌 주인(빈 키면 인출 끔) */
  supplierHoldCapBps: number; debtOffset: boolean; feeRecipient: PublicKey;
  /** P4: 쌍별 약정 한도 필수(G-019) */
  pairLimitRequired: boolean;
  /** P4 G-021: 새 매입 멈춤 기준(0이면 그 사유는 보지 않는다). 연체율·감액률 bps, 평균 회수 일수, 새 등록 감소 bps, 선순위 순자산 하한 */
  stopOverdueBps: number; stopDilutionBps: number; stopCollectDays: number; stopNewDropBps: number; stopMinNav: bigint;
  /** P4 G-020: 대형 한 곳 한도, 대형 합 한도, 상위 5개 합 한도(bps, 0이면 끔) */
  largeCapBps: number; largeTotalBps: number; top5Bps: number;
  /** P4 G-024: 선순위 수익 적립 기간(초). 0이면 닫힐 때 바로 순자산에 넣는다 */
  incomeUnlockSecs: number;
}
/** G-020 상위 캐시 한 줄(state.rs 의 TopEntry, 40바이트). outstanding 0이면 빈 줄 */
export interface TopEntry { groupKey: Buffer; outstanding: bigint }
/** G-021 30일 칸 하나(state.rs 의 MonthStat, 44바이트). month 는 유닉스 초 / 2,592,000 */
export interface MonthStat {
  month: number; advancedFace: bigint; overduePrincipal: bigint; shortLoss: bigint; closed: number; collectDays: bigint; newNotes: number;
}
const MONTH_STAT_SIZE = 44;
const TOP_ENTRY_SIZE = 40;
function decodeMonth(b: Buffer, o: number): MonthStat {
  return {
    month: b.readUInt32LE(o), advancedFace: b.readBigUInt64LE(o + 4), overduePrincipal: b.readBigUInt64LE(o + 12), shortLoss: b.readBigUInt64LE(o + 20),
    closed: b.readUInt32LE(o + 28), collectDays: b.readBigUInt64LE(o + 32), newNotes: b.readUInt32LE(o + 40),
  };
}
function encodeMonth(m: Partial<MonthStat> | undefined): Buffer {
  const b = Buffer.alloc(MONTH_STAT_SIZE);
  b.writeUInt32LE(m?.month ?? 0, 0); b.writeBigUInt64LE(BigInt(m?.advancedFace ?? 0), 4); b.writeBigUInt64LE(BigInt(m?.overduePrincipal ?? 0), 12);
  b.writeBigUInt64LE(BigInt(m?.shortLoss ?? 0), 20); b.writeUInt32LE(m?.closed ?? 0, 28); b.writeBigUInt64LE(BigInt(m?.collectDays ?? 0), 32);
  b.writeUInt32LE(m?.newNotes ?? 0, 40);
  return b;
}
export const CONFIG_EXT_KEYS = CONFIG_EXT.map(([k]) => k) as (keyof ConfigExt)[];
/** ConfigExt 의 바이트 수. P1 199 + P2 12 + P3 35 + P4 17(G-019 1, G-021 16) */
export const CONFIG_EXT_SIZE = 7 + 32 * 6 + 4 + 4 + 4 + 2 + 1 + 32 + 1 + 2 * 4 + 8 + 2 * 3 + 4;
/** 추가 설정 뒤 Config 끝: 30일 칸 4개 + 멈춤 비트(G-021), 대형 합 + 상위 캐시 8줄 + 밀린 값 최대(G-020), 잠긴 수익·시작·끝(G-024) */
export const CONFIG_TAIL_SIZE = 4 * MONTH_STAT_SIZE + 1 + 8 + 8 * TOP_ENTRY_SIZE + 8 + 8 * 3;

export interface Config extends Params, ConfigExt {
  admin: PublicKey; attestors: PublicKey[]; threshold: number; portCode: Buffer; mint: PublicKey; shareMint: PublicKey;
  vault: PublicKey; reserveVault: PublicKey; feeVault: PublicKey;
  outstandingPrincipal: bigint; seniorLossTotal: bigint; noteCount: bigint; supplierReserveTotal: bigint; bump: number;
  poolCash: bigint; impairedPrincipal: bigint; paused: boolean; pendingAdmin: PublicKey; juniorSharesTotal: bigint; juniorCash: bigint;
  backdatedRepayments: bigint;
  /** G-021 */
  months: MonthStat[]; stopFlags: number;
  /** G-020 */
  largeOutstanding: bigint; top: TopEntry[]; evictedMax: bigint;
  /** G-024 */
  lockedIncome: bigint; unlockStart: bigint; unlockEnd: bigint;
}
export interface Vessel {
  vkey: Buffer; sanctionListed: boolean; listHash: Buffer; screenedAsOf: bigint; screenVotes: number; flagTier: number;
  callsConfirmed: number; onTime: number; late: number; shortPaid: number; overdueOpen: number; defaults: number;
  disputesOpen: number; totalDaysLate: number; outstanding: bigint; lifetimeFace: bigint; noteCount: number; score: number; bump: number;
  reportedPaid: number; reportedLate: number; recentArrivals: bigint[]; groupKey: Buffer; confirmedGroup: Buffer; groupSince: bigint;
  pendingListed: boolean; pendingListHash: Buffer; pendingAsOf: bigint; pendingFlagTier: number; pendingGroupKey: Buffer; pendingVotes: number;
  /** 7회차 P4 G-045: 미결 연체 중 채무자(발주 회사)가 확인되지 않은 것만. 공유 화면의 배 경보는 이 값만 쓴다 */
  overdueOpenUnconfirmed: number;
}
export interface PortCall {
  vkey: Buffer; arrival: bigint; arrivalVotes: number; departure: bigint; departureVotes: number; masterKey: PublicKey;
  overdueAtArrival: number; outstandingAtArrival: bigint; bump: number; masterVotes: number; pendingMaster: PublicKey; pendingMasterVotes: number;
  /** 7회차 P4 G-045: 입항 확정 때의 미결 연체 중 채무자 미확인 건수 */
  overdueUnconfirmedAtArrival: number;
}
export interface Note {
  fingerprint: Buffer; supplier: PublicKey; vesselKey: Buffer; portCall: PublicKey; face: bigint; deliveryTs: bigint; dueTs: bigint;
  docHash: Buffer; receiptHash: Buffer; evidence: number; ownerOrdered: boolean; status: number; prevStatus: number;
  advance: bigint; feeBps: number; repaid: bigint; settledTs: bigint; bump: number;
  docVotes: number; advancedTs: bigint; impaired: boolean; feePeriods: number; groupKey: Buffer; disputeVotes: number;
  debtorKey: Buffer; debtorConfirmed: boolean; permitKey: Buffer; line: number; paidVotes: number;
  bankCharge: bigint; paidOn: bigint; remitRef: Buffer; paidVotesOn: bigint; shortConsent: bigint;
  /** 질문 ①~⑦ 대조 서명 비트(번호가 곧 자리, 0번은 비움) */
  qVotes: Buffer; poHash: Buffer; loadingHash: Buffer; termsHash: Buffer; noticeHash: Buffer;
  approveVotes: number; approveUntil: bigint; noFinance: boolean;
  /** 0 없음, 1 입금 미배분, 2 보완 대기 */
  hold: number; holdSince: bigint;
  /**
   * 닫을 때 손실을 진 몫(업체 유보금·후순위·선순위)과 되돌아온 돈(`recovered`는 합, `recSenior`·`recJunior`는 칸별. 되사기는 후순위부터,
   * 상각 뒤 회수는 선순위부터 채운다). `debtorRecovered`는 상각 뒤 채무자에게서 받은 돈
   */
  lossReserve: bigint; lossJunior: bigint; lossSenior: bigint; recovered: bigint; debtorRecovered: bigint; debtBooked: boolean;
  recSenior: bigint; recJunior: bigint;
}
export interface Permit { permitKey: Buffer; vesselKey: Buffer; supplier: PublicKey; totalFace: bigint; allocated: bigint; lines: number; bump: number }
export interface SupplierReserve {
  supplier: PublicKey; balance: bigint; openNotes: number; bump: number; outstanding: bigint;
  /** 업체 부채(G-017)와 그중 선순위 몫, 열린 채권 액면 합(G-022) */
  debt: bigint; debtSenior: bigint; openFace: bigint;
}
export interface Group {
  groupKey: Buffer; outstanding: bigint; bump: number; onTime: number; late: number; shortPaid: number; overdueOpen: number; defaults: number; score: number;
  /** 상각 뒤 회수가 들어온 채권 수(G-042) */
  recovered: number;
  /** G-020 대형 채무자 표시와 신용등급 확인 자료 해시 */
  large: boolean; ratingHash: Buffer;
}
export interface JuniorPosition { owner: PublicKey; shares: bigint; bump: number }
export interface PairRecord {
  supplier: PublicKey; groupKey: Buffer; closedPaid: number; bump: number;
  /** P4 G-019: 쌍별 약정 한도(0 없음)와 이 쌍으로 나가 있는 원금 */
  limit: bigint; outstanding: bigint;
}
export interface Member { wallet: PublicKey; role: number; active: boolean; idHash: Buffer; bump: number }

export interface AccountTypes {
  Config: Config; Vessel: Vessel; PortCall: PortCall; Note: Note; Permit: Permit; SupplierReserve: SupplierReserve;
  Group: Group; JuniorPosition: JuniorPosition; PairRecord: PairRecord; Member: Member;
}

/** 계정 데이터(구분자 포함)를 해독한다. 구분자가 다르면 오류 */
export function decodeAccount<K extends keyof AccountTypes>(name: K, data: Uint8Array): AccountTypes[K] {
  const buf = Buffer.from(data);
  const d = ACCOUNT_DISC[name];
  if (!buf.subarray(0, 8).equals(d)) throw new Error(`${name} 계정이 아니다(구분자 불일치)`);
  // 짧은 데이터(칸이 붙기 전 판의 계정)는 읽다가 넘치기 전에 거절한다
  if (buf.length < accountSize(name)) throw new Error(`${name} 계정 데이터가 짧다(${buf.length} < ${accountSize(name)})`);
  let o = 8;
  const r: Record<string, unknown> = {};
  for (const [field, t] of SCHEMAS[name]) {
    switch (t) {
      case 'pk': r[field] = new PublicKey(buf.subarray(o, o + 32)); o += 32; break;
      case 'pk3': r[field] = [0, 1, 2].map((i) => new PublicKey(buf.subarray(o + 32 * i, o + 32 * i + 32))); o += 96; break;
      case 'pk6': r[field] = [0, 1, 2, 3, 4, 5].map((i) => new PublicKey(buf.subarray(o + 32 * i, o + 32 * i + 32))); o += 192; break;
      case 'b32': r[field] = Buffer.from(buf.subarray(o, o + 32)); o += 32; break;
      case 'b5': r[field] = Buffer.from(buf.subarray(o, o + 5)); o += 5; break;
      case 'b8': r[field] = Buffer.from(buf.subarray(o, o + 8)); o += 8; break;
      case 'bool': r[field] = buf[o] === 1; o += 1; break;
      case 'u8': r[field] = buf[o]; o += 1; break;
      case 'u16': r[field] = buf.readUInt16LE(o); o += 2; break;
      case 'u32': r[field] = buf.readUInt32LE(o); o += 4; break;
      case 'u64': r[field] = buf.readBigUInt64LE(o); o += 8; break;
      case 'i64': r[field] = buf.readBigInt64LE(o); o += 8; break;
      case 'i64x4': r[field] = [0, 1, 2, 3].map((i) => buf.readBigInt64LE(o + 8 * i)); o += 32; break;
      case 'u16x4': r[field] = [0, 1, 2, 3].map((i) => buf.readUInt16LE(o + 2 * i)); o += 8; break;
      case 'month4': r[field] = [0, 1, 2, 3].map((i) => decodeMonth(buf, o + MONTH_STAT_SIZE * i)); o += 4 * MONTH_STAT_SIZE; break;
      case 'top8': r[field] = Array.from({ length: 8 }, (_, i) => ({ groupKey: Buffer.from(buf.subarray(o + 40 * i, o + 40 * i + 32)), outstanding: buf.readBigUInt64LE(o + 40 * i + 32) })); o += 8 * TOP_ENTRY_SIZE; break;
    }
  }
  if (o > buf.length) throw new Error(`${name} 계정 데이터가 짧다(${buf.length} < ${o})`);
  return r as unknown as AccountTypes[K];
}

/** 해독에 필요한 최소 바이트 수(구분자 포함) */
export function accountSize(name: keyof AccountTypes): number {
  const w: Record<FieldType, number> = { pk: 32, pk3: 96, pk6: 192, b32: 32, b5: 5, b8: 8, bool: 1, u8: 1, u16: 2, u32: 4, u64: 8, i64: 8, i64x4: 32, u16x4: 8, month4: 4 * MONTH_STAT_SIZE, top8: 8 * TOP_ENTRY_SIZE };
  return 8 + SCHEMAS[name].reduce((a, [, t]) => a + w[t], 0);
}

/** 시험용: 같은 배치로 인코딩한다(해독의 역) */
export function encodeAccount<K extends keyof AccountTypes>(name: K, value: Partial<AccountTypes[K]>): Buffer {
  const parts: Buffer[] = [ACCOUNT_DISC[name]];
  const v = value as Record<string, unknown>;
  for (const [field, t] of SCHEMAS[name]) {
    const x = v[field];
    const b = (n: number) => Buffer.alloc(n);
    switch (t) {
      case 'pk': parts.push(x ? (x as PublicKey).toBuffer() : b(32)); break;
      case 'pk3': parts.push(Buffer.concat([0, 1, 2].map((i) => ((x as PublicKey[] | undefined)?.[i]?.toBuffer() ?? b(32))))); break;
      case 'pk6': parts.push(Buffer.concat([0, 1, 2, 3, 4, 5].map((i) => ((x as PublicKey[] | undefined)?.[i]?.toBuffer() ?? b(32))))); break;
      case 'b32': parts.push(x ? Buffer.from(x as Buffer) : b(32)); break;
      case 'b5': parts.push(x ? Buffer.from(x as Buffer) : b(5)); break;
      case 'b8': parts.push(x ? Buffer.from(x as Buffer) : b(8)); break;
      case 'bool': parts.push(Buffer.from([x ? 1 : 0])); break;
      case 'u8': parts.push(Buffer.from([Number(x ?? 0)])); break;
      case 'u16': { const q = b(2); q.writeUInt16LE(Number(x ?? 0)); parts.push(q); break; }
      case 'u32': { const q = b(4); q.writeUInt32LE(Number(x ?? 0)); parts.push(q); break; }
      case 'u64': { const q = b(8); q.writeBigUInt64LE(BigInt((x as bigint) ?? 0)); parts.push(q); break; }
      case 'i64': { const q = b(8); q.writeBigInt64LE(BigInt((x as bigint) ?? 0)); parts.push(q); break; }
      case 'i64x4': { const q = b(32); for (let i = 0; i < 4; i++) q.writeBigInt64LE(BigInt((x as bigint[] | undefined)?.[i] ?? 0), 8 * i); parts.push(q); break; }
      case 'u16x4': { const q = b(8); for (let i = 0; i < 4; i++) q.writeUInt16LE(Number((x as number[] | undefined)?.[i] ?? 0), 2 * i); parts.push(q); break; }
      case 'month4': parts.push(Buffer.concat([0, 1, 2, 3].map((i) => encodeMonth((x as Partial<MonthStat>[] | undefined)?.[i])))); break;
      case 'top8': {
        const q = b(8 * TOP_ENTRY_SIZE);
        for (let i = 0; i < 8; i++) {
          const t = (x as Partial<TopEntry>[] | undefined)?.[i];
          if (t?.groupKey) Buffer.from(t.groupKey).copy(q, 40 * i);
          q.writeBigUInt64LE(BigInt(t?.outstanding ?? 0), 40 * i + 32);
        }
        parts.push(q); break;
      }
    }
  }
  return Buffer.concat(parts);
}
