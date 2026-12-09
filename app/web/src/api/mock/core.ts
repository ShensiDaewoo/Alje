// 오프라인 모의: 이 브라우저 안에서 도는 가짜 체인·서버. 프로그램 규칙(lib.rs)의 순서와 오류 이름을 따라 하지만
// 체인에 아무것도 보내지 않는다. 금액은 micro(달러 × 10^6) 정수, 시각은 체인 시각(초)이다.
import type { ActionId, ActionState, ApiError, NoteStatus, ReviewChecks, ReviewView, RoleKind, SupplementView, TimelineItem } from '@shared/types';
import { errorInfo } from '../errors';
import * as R from '../rules';
import type { FileRefX, PermitFields, PublicCallRecord } from '../types';
import { fakeSig, hex64, normName } from './util';
import { MockRecords } from './records';

/** 시연 배속: 하루 = 3초 */
export const D = 3;

export const P = {
  minTenorDays: 7, maxTenorDays: 120, graceDays: 5, writeoffDays: 30, postingLagDays: 20,
  registerWindowDays: 30, screeningMaxAgeDays: 1200, feePeriodDays: 60,
  protocolFeeShareBps: 3000, reserveBps: 50, vesselCapBps: 200, supplierCapBps: 500, groupCapBps: 200,   // 서버 params.ts 와 같은 값(순자산 대비)
  juniorMinBps: 1500, minCallsForAdvance: 2, supplierHoldBps: 200, minPaidDealsBeforeAdvance: 1, threshold: 2,
  bankChargeMax: 30_000_000,
  rules: { ...R.DEFAULT_RULES } as R.RuleParams,
};

export type MRole = {
  id: string; kind: RoleKind; label: string; short: string; pubkey: string | null; attestorIndex?: number;
  active: boolean; investorApproved: boolean; usd: number; seniorShares: number; juniorShares: number;
};
export type MCall = { arrival: number; departure: number | null; votes: number[]; confirmed: boolean; publicRecord: PublicCallRecord };
export type MVessel = {
  key: string; label: string; name: string; flag: string; flagTier: number; sanctionListed: boolean; screenedAsOf: number;
  screeningVotes: number[]; calls: MCall[]; h: R.History; disputesOpen: number; lifetimeFace: number; confirmedGroup: string | null;
  callSign: string;
};
export type MGroup = { key: string; label: string; h: R.History };
export type MPermit = {
  permitKey: string; permitNo: string; permitNoMasked: string; supplier: string; vesselKey: string; totalFace: number;
  allocated: number; lines: number; createdTs: number; fields: PermitFields; image?: FileRefX & { dataUrl?: string };
};
export type MNote = {
  fp: string; permitKey: string; line: number; status: NoteStatus; prevStatus: NoteStatus; supplier: string; vesselKey: string;
  debtorKey: string | null; debtorName: string; debtorConfirmed: boolean; face: number; advance: number; repaid: number;
  bankCharge: number; feeBps: number; advanceRateBps?: number; recipient: 'buyer' | 'owner' | 'charterer'; evidence: number;
  receipt: (FileRefX & { dataUrl?: string }) | null; docVotes: number[]; paidVotes: number[]; disputeVotes: number[];
  deliveryTs: number; dueTs: number; advancedTs: number | null; settledTs: number | null; paidOn: number | null;
  impaired: boolean; invoiceNo: string; files: (FileRefX & { dataUrl?: string })[]; timeline: TimelineItem[];
};
export type MPool = {
  paused: boolean; poolCash: number; seniorLossTotal: number; juniorCash: number; seniorSharesTotal: number;
  juniorSharesTotal: number; feeVault: number; supplierReserve: Record<string, number>; backdated: number; noteCount: number;
};

/** 심사 담당 한 사람의 점검표(체인 밖) */
export type MReview = ReviewChecks & { role: string; seat: number; ts: number; permitMatch: boolean | null; memo?: string };

export type OpResult = { ok: true; tx: string; fp?: string } | { ok: false; error: ApiError };

const STATUS_CODE_OF: Record<NoteStatus, number> = { registered: 0, advanced: 1, repaid: 2, overdue: 3, disputed: 4, defaulted: 5, cancelled: 6 };
export const statusCode = (s: NoteStatus) => STATUS_CODE_OF[s];

export function fail(code: string, detail?: string): { ok: false; error: ApiError } {
  const e = errorInfo(code);
  return {
    ok: false,
    error: {
      code, number: e.number, message: e.message, hint: detail ? (e.hint ? `${detail} ${e.hint}` : detail) : e.hint,
      logs: [`Program log: AnchorError occurred. Error Code: ${code}.${e.number ? ' Error Number: ' + e.number + '.' : ''} (오프라인 모의)`],
    },
  };
}

const days = (secs: number) => Math.round((secs / D) * 10) / 10;
const usdStr = (micro: number) => '$' + (micro / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 });

export class MockChain {
  offset = 0;
  roles: MRole[] = [];
  /** 지갑 공개 키로 등록한 회원(회원 추가). 역할 목록 밖이다(서버 wallet_members 와 같음) */
  walletMembers: { pubkey: string; roleId: string; label: string; active: boolean }[] = [];
  /** 프로그램이 거절한 채권 등록 수(시연 측정, 이 탭 안) */
  rejectedRegistrations = 0;
  vessels: MVessel[] = [];
  groups: MGroup[] = [];
  permits: MPermit[] = [];
  notes: MNote[] = [];
  pairs: Record<string, number> = {};
  aliases: Record<string, string> = {}; // 송금인 별칭(정규화 이름) → 채무자 지문
  // 심사(체인 밖): 채권 지문 → 역할 → 점검표, 보완 요청. 프로그램 상태가 아니다
  reviews: Record<string, Record<string, MReview>> = {};
  supplements: SupplementView[] = [];
  supSeq = 0;
  /** 체인 밖 기록(점수 이력·고객확인·감액 동의·등록 연체정보). records.ts */
  rec = new MockRecords();
  pool: MPool = {
    paused: false, poolCash: 0, seniorLossTotal: 0, juniorCash: 0, seniorSharesTotal: 0, juniorSharesTotal: 0, feeVault: 0,
    supplierReserve: {}, backdated: 0, noteCount: 0,
  };

  now(): number { return Math.floor(Date.now() / 1000) + this.offset; }

  role(id: string): MRole | undefined { return this.roles.find((r) => r.id === id); }
  vessel(key: string): MVessel | undefined { return this.vessels.find((v) => v.key === key || v.label === key || v.name === key); }
  group(key: string | null): MGroup | undefined { return key ? this.groups.find((g) => g.key === key) : undefined; }
  note(fp: string): MNote | undefined { return this.notes.find((n) => n.fp === fp); }
  permit(key: string): MPermit | undefined { return this.permits.find((p) => p.permitKey === key); }

  debtorKeyFor(name: string): string { return hex64('DEBTOR|' + normName(name)); }
  ensureGroup(name: string): MGroup {
    const key = this.debtorKeyFor(name);
    let g = this.group(key);
    if (!g) { g = { key, label: name.trim(), h: { onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 } }; this.groups.push(g); }
    return g;
  }

  // ───────── 장부에서 세는 값 ─────────
  unrecovered(n: MNote) { return n.advance - Math.min(n.repaid, n.advance); }
  isOpenAdvance(n: MNote) { return n.advance > 0 && (n.status === 'advanced' || n.status === 'overdue'); }
  outstanding(filter: (n: MNote) => boolean = () => true) {
    return this.notes.filter((n) => this.isOpenAdvance(n) && filter(n)).reduce((a, n) => a + this.unrecovered(n), 0);
  }
  impaired() { return this.notes.filter((n) => n.impaired && (this.isOpenAdvance(n) || (n.advance > 0 && n.status === 'disputed'))).reduce((a, n) => a + this.unrecovered(n), 0); }
  navFull() { return this.pool.poolCash + this.outstanding(); }
  navWithdraw() { return this.navFull() - this.impaired(); }
  callsConfirmed(v: MVessel) { return v.calls.filter((c) => c.confirmed).length; }
  vesselScore(v: MVessel) { return R.score(v.h); }
  groupScore(g: MGroup | undefined) { return g ? R.score(g.h) : R.SCORE_START; }
  pairKey(supplier: string, debtorKey: string | null) { return supplier + '|' + (debtorKey ?? '0'); }
  supplierReserve(id: string) { return this.pool.supplierReserve[id] ?? 0; }

  private log(n: MNote, roleId: string, action: string, label: string, ts: number, r: OpResult) {
    const who = this.role(roleId)?.short ?? roleId;
    n.timeline.push(r.ok ? { ts, role: who, action, label, tx: r.tx, ok: true } : { ts, role: who, action, label, ok: false, error: r.error });
    if (r.ok) this.rec.track(this, ts, label, r.tx);
  }
  private ok(fp?: string): OpResult { return { ok: true, tx: fakeSig(), fp }; }

  // ───────── 회원·배 ─────────
  attestorSlot(roleId: string): number | null {
    const r = this.role(roleId);
    if (!r) return null;
    // 자리 0은 운영자, 1·2는 심사 담당. 관리자 키(매입 금융회사)는 검증 자리가 아니다
    if ((r.kind === 'attestor' || r.kind === 'operator') && r.attestorIndex !== undefined) return r.attestorIndex;
    return null;
  }

  // ───────── 등록 ─────────
  registerNote(roleId: string, a: {
    permitKey: string; line: number; debtorName: string; face: number; dueDays: number; recipient: MNote['recipient'];
    invoiceNo?: string; deliveryTs?: number;
  }, at = this.now()): OpResult {
    const r = this.role(roleId);
    if (!r || r.kind !== 'supplier') return fail('WrongRole', '송장 줄은 업체 역할로 올립니다.');
    if (this.pool.paused) return fail('Paused');
    if (!r.active) return fail('MemberInactive');
    const pm = this.permit(a.permitKey);
    if (!pm) return fail('AccountMismatch', '먼저 허가서를 올려 허가 지문을 받아야 합니다.');
    if (pm.supplier !== roleId && pm.allocated > 0) return fail('PermitMismatch', '이 허가 건은 다른 업체가 먼저 올렸습니다.');
    const v = this.vessel(pm.vesselKey)!;
    if (v.sanctionListed) return fail('VesselSanctioned');
    if (at > v.screenedAsOf + P.screeningMaxAgeDays * D) return fail('ScreeningStale');
    if (this.callsConfirmed(v) === 0) return fail('PortCallUnattested');
    const delivery = a.deliveryTs ?? at;
    if (delivery > at || at - delivery > P.registerWindowDays * D) return fail('BadDeliveryTime', `등록은 인수 뒤 ${P.registerWindowDays}일(시연 ${P.registerWindowDays * D}초) 안에 합니다.`);
    if (!(a.face > 0)) return fail('ZeroAmount');
    if (a.dueDays < P.minTenorDays || a.dueDays > P.maxTenorDays) return fail('BadTenor', `만기는 ${P.minTenorDays}~${P.maxTenorDays}일입니다.`);
    if (!Number.isInteger(a.line) || a.line < 1) return fail('BadFingerprint', '순번은 1부터 셉니다.');
    const fp = hex64('NOTE|' + a.permitKey + '|' + a.line);
    if (this.note(fp)) return fail('NoteExists', `허가 건의 송장 ${a.line}은 이미 등록돼 있습니다.`);
    if (pm.allocated + a.face > pm.totalFace) {
      return fail('PermitOverAllocated', `금액합계 ${usdStr(pm.totalFace)} 중 ${usdStr(pm.allocated)}이 이미 붙어 있어 ${usdStr(pm.totalFace - pm.allocated)}까지만 됩니다.`);
    }
    const name = a.debtorName.trim();
    const g = name ? this.ensureGroup(name) : null;
    pm.allocated += a.face;
    pm.lines = Math.max(pm.lines, a.line);
    pm.supplier = roleId;
    v.lifetimeFace += a.face;
    const n: MNote = {
      fp, permitKey: a.permitKey, line: a.line, status: 'registered', prevStatus: 'registered', supplier: roleId, vesselKey: v.key,
      debtorKey: g ? g.key : null, debtorName: name, debtorConfirmed: false, face: a.face, advance: 0, repaid: 0, bankCharge: 0,
      feeBps: 0, recipient: a.recipient, evidence: R.EVIDENCE_NONE, receipt: null, docVotes: [], paidVotes: [], disputeVotes: [],
      deliveryTs: delivery, dueTs: delivery + a.dueDays * D, advancedTs: null, settledTs: null, paidOn: null, impaired: false,
      invoiceNo: a.invoiceNo || `INV-${pm.permitNo.slice(-5)}-${a.line}`, files: [], timeline: [],
    };
    this.notes.push(n);
    this.pool.noteCount++;
    const res = this.ok(fp);
    this.log(n, roleId, 'register', `채권 등록 송장 ${a.line}, 액면 ${usdStr(a.face)}, 만기 ${a.dueDays}일`, at, res);
    return res;
  }

  attachFile(roleId: string, fp: string, f: FileRefX & { dataUrl?: string }, at = this.now()): OpResult {
    const n = this.note(fp);
    if (!n) return fail('AccountMismatch', '채권을 찾지 못했습니다.');
    if (roleId !== n.supplier) return fail('Unauthorized', '서류는 그 채권을 올린 업체가 붙입니다.');
    if (f.kind !== 'receipt') {
      n.files.push({ ...f, ts: at });
      const res = this.ok(fp);
      this.log(n, roleId, 'file', `${f.kind === 'po' ? '발주서' : '송장'} 저장(체인 밖), ${f.name}`, at, res);
      return { ok: true, tx: '', fp };
    }
    if (n.status !== 'registered') { const r = fail('BadStatus', '인수증은 등록 상태에서만 붙입니다.'); this.log(n, roleId, 'attachReceipt', '인수증 붙이기', at, r); return r; }
    const changed = !!n.receipt && n.receipt.sha256 !== f.sha256;
    if (!n.receipt || changed) {
      n.docVotes = []; n.debtorConfirmed = false;
      if (n.evidence === R.EVIDENCE_DOC) n.evidence = R.EVIDENCE_NONE;
    }
    n.receipt = { ...f, ts: at };
    n.files = n.files.filter((x) => x.kind !== 'receipt');
    n.files.push({ ...f, ts: at });
    const res = this.ok(fp);
    this.log(n, roleId, 'attachReceipt', changed ? '인수증 바꿈, 앞선 대조 서명은 무효' : '인수증 해시를 채권에 붙임', at, res);
    return res;
  }

  // ───────── 행동 점검(화면의 actions와 실행이 같은 점검을 쓴다) ─────────
  check(id: ActionId, n: MNote, roleId: string, at = this.now()): { code: string; reason: string } | null {
    const r = this.role(roleId);
    const c = (code: string, reason?: string) => ({ code, reason: reason ?? errorInfo(code).message });
    if (!r) return c('WrongRole');
    const slot = this.attestorSlot(roleId);
    const v = this.vessel(n.vesselKey)!;
    const overdueAt = n.dueTs + P.graceDays * D;
    switch (id) {
      case 'attachReceipt':
        if (roleId !== n.supplier) return c('Unauthorized', '그 채권을 올린 업체만 붙입니다');
        if (n.status !== 'registered') return c('BadStatus', '등록 상태에서만 붙입니다');
        return null;
      case 'verifyDocument':
        if (r.kind !== 'attestor') return c('NotAttestor', '심사 담당(자리 1, 2)만 대조 서명합니다');
        if (n.status !== 'registered') return c('BadStatus', '등록 상태의 채권만 대조합니다');
        if (!n.receipt) return c('DocNotAttached', '업체가 인수증을 아직 붙이지 않았습니다');
        if (slot !== null && n.docVotes.includes(slot)) return c('AlreadySigned', `이미 서명했습니다(자리 ${slot})`);
        return null;
      case 'advance': {
        if (r.kind !== 'admin') return c('Unauthorized', '매입 금융회사(관리자)만 선지급합니다');
        if (this.pool.paused) return c('Paused');
        if (!this.role(n.supplier)?.active) return c('MemberInactive');
        if (n.status !== 'registered') return c('BadStatus', '등록 상태의 채권만 삽니다');
        if (n.evidence === R.EVIDENCE_NONE) return c('NoEvidence', `증빙이 없습니다. 대조 서명 ${n.docVotes.length}/${P.threshold}`);
        if (at > n.dueTs) return c('BadStatus', '만기가 지난 채권은 사지 않습니다');
        if (this.callsConfirmed(v) < P.minCallsForAdvance) return c('VesselNotRecurring', `이 배의 확정 기항이 ${this.callsConfirmed(v)}회입니다(${P.minCallsForAdvance}회부터)`);
        if (!(n.debtorConfirmed && n.debtorKey)) return c('DebtorNotConfirmed', n.debtorKey ? '돈 낼 회사가 대조로 확인되지 않았습니다' : '발주 회사 칸이 비어 돈 낼 회사를 확인할 수 없습니다');
        if ((this.pairs[this.pairKey(n.supplier, n.debtorKey)] ?? 0) < P.minPaidDealsBeforeAdvance) return c('FirstDealNotClosed', '이 업체–채무자의 첫 거래가 아직 입금으로 닫히지 않았습니다');
        const q = this.price(n);
        if (q.bps === null) return c('DebtorNotEligible');
        const amt = R.mulBps(n.face, q.bps);
        if (amt <= 0) return c('ZeroAmount');
        if (amt > this.pool.poolCash) return c('InsufficientLiquidity', `풀 현금 ${usdStr(this.pool.poolCash)} < 선지급 ${usdStr(amt)}`);
        const nav = this.navFull();
        const cap = (bps: number) => R.mulBps(nav, bps);
        if (this.outstanding((x) => x.vesselKey === n.vesselKey) + amt > cap(P.vesselCapBps)) return c('VesselCapExceeded', `한 배 한도 ${usdStr(cap(P.vesselCapBps))}`);
        if (this.outstanding((x) => x.supplier === n.supplier) + amt > cap(P.supplierCapBps)) return c('SupplierCapExceeded', `한 업체 한도 ${usdStr(cap(P.supplierCapBps))}`);
        if (this.outstanding((x) => x.debtorKey === n.debtorKey) + amt > cap(P.groupCapBps)) return c('GroupCapExceeded', `한 채무자 한도 ${usdStr(cap(P.groupCapBps))}`);
        if (this.pool.juniorCash < R.mulBps(this.outstanding() + amt, P.juniorMinBps)) return c('JuniorBelowMinimum');
        return null;
      }
      case 'recordPayment':
        if (roleId !== n.supplier) return c('Unauthorized', '그 채권을 올린 업체만 신고합니다');
        if (n.advance !== 0) return c('BadStatus', '선지급한 채권은 매입 금융회사가 은행 내역으로 상환을 넣습니다');
        if (n.status !== 'registered' && n.status !== 'overdue') return c('BadStatus', '등록, 연체 상태에서만 신고합니다');
        if (!(n.debtorConfirmed && n.debtorKey)) return c('DebtorNotConfirmed', '대조로 돈 낼 회사를 확인한 송장만 신고를 받습니다(입금 날 대조 먼저)');
        return null;
      case 'attestPaid': {
        if (r.kind !== 'attestor') return c('NotAttestor', '심사 담당(자리 1, 2)만 입금 확인 서명을 합니다');
        if (!(n.debtorConfirmed && n.debtorKey)) return c('DebtorNotConfirmed');
        if (!(n.advance === 0 && n.status === 'repaid')) return c('BadStatus', '업체가 수금 신고한 금융 없는 채권에만 서명합니다');
        if (n.repaid + R.bankChargeAllowMicro(n.face, P.bankChargeMax) < n.face) return c('BadStatus', '액면 전액을 받았다는 신고만 셉니다');
        if ((n.settledTs ?? 0) > n.dueTs + P.graceDays * D) return c('BadStatus', '늦게 받았다는 신고는 첫 거래로 세지 않습니다');
        if (slot !== null && n.paidVotes.includes(slot)) return c('AlreadySigned', `이미 서명했습니다(자리 ${slot})`);
        if (n.paidVotes.length >= P.threshold) return c('AlreadySigned', '정족수가 이미 모였습니다');
        return null;
      }
      case 'repay':
        if (r.kind !== 'admin') return c('Unauthorized', '상환은 매입 금융회사만 넣습니다');
        if (!this.isOpenAdvance(n)) return c('BadStatus', '선지급한 열린 채권에만 넣습니다');
        return null;
      case 'markOverdue':
        // 누구나 부른다(공개 조회 포함). 분쟁 중인 선지급 채권은 연체 원금에만 넣는다(한 번)
        if (n.status === 'disputed') return n.advance > 0 && !n.impaired ? null : c('BadStatus', '분쟁 중인 채권은 선지급 원금을 연체 원금에 한 번만 넣습니다');
        if (n.status !== 'registered' && n.status !== 'advanced') return c('BadStatus', '등록, 선지급 상태에서만 표시합니다');
        if (at <= overdueAt) return c('NotYetDue', `만기와 유예(${P.graceDays}일)가 지나야 합니다, ${Math.max(0, days(overdueAt - at))}일 남음`);
        if (n.advance === 0 && n.evidence === R.EVIDENCE_NONE) return c('NoEvidence', '증빙 없는 채권은 연체로 남기지 않습니다');
        // 입금 반영 기간 안의 남: 첫 호출은 연체 원금에만 넣고(상태 그대로), 두 번째는 거절
        if (n.advance > 0 && r.kind !== 'admin' && at <= overdueAt + P.postingLagDays * D && n.impaired) {
          return c('PostingLagNotOver', `입금 반영 기간 ${P.postingLagDays}일 동안은 매입 금융회사(관리자)만 연체로 표시합니다. 연체 원금에는 이미 넣었습니다, ${days(overdueAt + P.postingLagDays * D - at)}일 남음`);
        }
        return null;
      case 'openDispute':
        if (r.kind !== 'attestor') return c('NotAttestor', '심사 담당(자리 1, 2)만 분쟁 서명을 합니다');
        if (!['registered', 'advanced', 'overdue'].includes(n.status)) return c('BadStatus');
        if (slot !== null && n.disputeVotes.includes(slot)) return c('AlreadySigned', `이미 서명했습니다(자리 ${slot})`);
        return null;
      case 'resolveDispute':
        if (r.kind !== 'admin') return c('Unauthorized', '분쟁 판정은 매입 금융회사(관리자)만 합니다');
        if (n.status !== 'disputed') return c('BadStatus');
        return null;
      case 'cancelUnadvanced':
        if (r.kind !== 'admin') return c('Unauthorized', '취소는 매입 금융회사(관리자)만 합니다');
        if (n.advance !== 0 || (n.status !== 'registered' && n.status !== 'disputed')) return c('BadStatus', '선지급 전 등록, 분쟁 상태만 취소합니다');
        return null;
      case 'dismissDispute':
        if (r.kind !== 'admin') return c('Unauthorized');
        if (n.status !== 'disputed' || n.advance !== 0) return c('BadStatus', '선지급 전 분쟁만 기각합니다');
        return null;
      case 'settleShort':
        if (r.kind !== 'admin') return c('Unauthorized', '감액 종결은 매입 금융회사(관리자)만 합니다');
        if (!this.isOpenAdvance(n)) return c('BadStatus');
        if (n.repaid === 0) return c('NothingPaid', '들어온 돈이 없습니다');
        return null;
      case 'writeOff':
        if (r.kind !== 'admin') return c('Unauthorized', '상각은 매입 금융회사(관리자)만 합니다');
        if (!this.isOpenAdvance(n)) return c('BadStatus', '선지급한 열린 채권만 상각합니다');
        if (at <= n.dueTs + P.writeoffDays * D) return c('NotYetDue', `만기 뒤 ${P.writeoffDays}일이 지나야 합니다, ${days(n.dueTs + P.writeoffDays * D - at)}일 남음`);
        return null;
      case 'countersign':
        return c('BadMasterKey', '관문 2에서는 선장 서명 경로를 쓰지 않습니다(선장 키 미등록)');
    }
    return null;
  }

  actionsFor(n: MNote, roleId: string, at = this.now()): ActionState[] {
    const r = this.role(roleId);
    if (!r) return [];
    const out: ActionState[] = [];
    const add = (id: ActionId, label: string) => {
      const chk = this.check(id, n, roleId, at);
      out.push({ id, label, enabled: !chk, reason: chk ? chk.reason : undefined, code: chk?.code });
    };
    const s = n.status;
    // 연체 표시의 이름: 반영 기간 안의 남이나 분쟁 중이면 연체 원금에만 넣는다
    const overdueLabel = () => {
      if (s === 'disputed') return '분쟁 중 선지급 원금을 연체 원금에 넣기';
      const lagEnd = n.dueTs + (P.graceDays + P.postingLagDays) * D;
      if (n.advance > 0 && r.kind !== 'admin' && !n.impaired && at > n.dueTs + P.graceDays * D && at <= lagEnd) return '연체 원금에만 넣기(입금 반영 기간 안)';
      return '연체 표시';
    };
    if (r.kind === 'supplier') {
      if (roleId === n.supplier) {
        if (s === 'registered') add('attachReceipt', n.receipt ? '인수증 바꾸기' : '인수증 붙이기');
        if (n.advance === 0 && (s === 'registered' || s === 'overdue')) add('recordPayment', '수금 신고');
      }
      if (s === 'registered' || s === 'advanced') add('markOverdue', overdueLabel());
    } else if (r.kind === 'attestor') {
      if (s === 'registered') add('verifyDocument', '서류 대조 서명');
      if (s === 'repaid' && n.advance === 0) add('attestPaid', '입금 확인 서명');
      if (s === 'registered' || s === 'advanced' || s === 'overdue') add('openDispute', n.advance > 0 ? '분쟁 제기 서명(선지급 원금은 연체 원금으로 잡힘)' : '분쟁 제기 서명');
      if (s === 'registered' || s === 'advanced') add('markOverdue', overdueLabel());
    } else if (r.kind === 'admin') {
      if (s === 'registered') {
        add('advance', '선지급');
        // 프로그램이 받을 줄이라도 매입 보류(체인 밖 규칙)면 화면이 막는다
        const a = out[out.length - 1];
        const h = a.enabled ? this.reviewView(n).hold : ({ held: false } as ReviewView['hold']);
        if (h.held) Object.assign(a, { enabled: false, code: h.code, reason: h.reason, hint: h.code === 'SupplementOpen' ? '업체가 보완 서류를 다시 내면 풀립니다.' : '심사 담당이 심사 화면에서 ⑦과 외부 양도를 확인하고 점검표를 저장하면 풀립니다.' });
      }
      if (s === 'advanced' || s === 'overdue') { add('repay', '은행 내역으로 상환'); add('settleShort', '감액 종결'); out.push(this.rec.consentGate(n, out.pop()!)); add('writeOff', '상각'); }
      if (s === 'registered' || s === 'advanced') add('markOverdue', overdueLabel());
      if (s === 'disputed') { add('resolveDispute', '분쟁 판정'); if (n.advance === 0) add('dismissDispute', '분쟁 기각'); }
      if ((s === 'registered' || s === 'disputed') && n.advance === 0) add('cancelUnadvanced', '선지급 전 취소');
    } else {
      if (s === 'registered' || s === 'advanced') add('markOverdue', overdueLabel());
    }
    if (s === 'disputed' && n.advance > 0 && !n.impaired) add('markOverdue', overdueLabel());
    return out;
  }

  // ───────── 심사(체인 밖) ─────────
  saveReview(fp: string, roleId: string, c: ReviewChecks, permitMatch: boolean | null, memo: string | undefined, at = this.now()) {
    const seat = this.attestorSlot(roleId) ?? -1;
    const prev = this.reviews[fp]?.[roleId];
    (this.reviews[fp] ??= {})[roleId] = { ...c, role: roleId, seat, ts: at, permitMatch: permitMatch ?? prev?.permitMatch ?? null, ...(memo ? { memo } : {}) };
    return this.reviews[fp][roleId];
  }
  openSupplements(fp: string) { return this.supplements.filter((x) => x.fp === fp && x.status === 'open').length; }
  reviewView(n: MNote): ReviewView {
    const recs = Object.values(this.reviews[n.fp] ?? {}).sort((a, b) => a.seat - b.seat);
    const records = recs.map((r) => ({ ...r, label: this.role(r.role)?.short, signed: n.docVotes.includes(r.seat) }));
    const sups = this.supplements.filter((x) => x.fp === n.fp);
    const open = sups.filter((x) => x.status === 'open').length;
    const q7Confirmed = recs.filter((r) => r.q7 && r.ext).length;
    const reg = n.status === 'registered';
    let hold: ReviewView['hold'] = { held: false };
    if (reg && open > 0) hold = { held: true, code: 'SupplementOpen', reason: `보완 대기: 업체가 서류를 고쳐 다시 내야 합니다(열린 보완 요청 ${open}건, 체인 밖)` };
    else if (reg && q7Confirmed < P.threshold) hold = { held: true, code: 'PurchaseHold', reason: `매입 보류(⑦ 미확인): 심사 담당 ${P.threshold}명이 양도 가능성과 외부 양도를 확인해야 삽니다. 지금 ${q7Confirmed}명. 체인 밖 규칙이라 프로그램은 막지 않고 화면이 막습니다` };
    const stage: ReviewView['stage'] = !reg ? 'done' : open > 0 ? 'supplement' : n.docVotes.length >= P.threshold ? 'reviewed' : n.docVotes.length > 0 || recs.length > 0 ? 'reviewing' : 'received';
    const label = { received: '접수', supplement: '보완 대기', reviewing: '대조 중', reviewed: '대조 끝', done: '심사 끝' }[stage];
    return { records, q7Confirmed, need: P.threshold, hold, stage, stageLabel: label, supplements: sups.map((x) => ({ ...x })), openSupplements: open };
  }
  /** 체인 밖 기록을 채권 시간선에 남긴다(서명 없음) */
  offLog(n: MNote, roleId: string, action: string, label: string, at = this.now()) {
    n.timeline.push({ ts: at, role: this.role(roleId)?.short ?? roleId, action, label, ok: true });
  }

  /** 이 채권을 지금 사면 몇 %인가(채무자 그룹 점수, 서류 대조, 수신인, 선적국) */
  price(n: MNote) {
    const v = this.vessel(n.vesselKey)!;
    const g = this.group(n.debtorKey);
    const sc = this.groupScore(g);
    const t = R.tier(sc);
    const { bps, steps } = R.advanceSteps(t, Math.max(n.evidence, R.EVIDENCE_DOC), n.recipient === 'owner', v.flagTier === 1, true, P.rules);
    return { score: sc, grade: t, bps, steps, fee: R.feeBps(t, P.rules) };
  }

  /** 행동 실행. 점검에 걸리면 같은 이유로 거절한다 */
  run(id: ActionId, roleId: string, fp: string, body: Record<string, unknown> = {}, at = this.now()): OpResult {
    const n = this.note(fp);
    if (!n) return fail('AccountMismatch', '채권을 찾지 못했습니다.');
    const LABEL: Partial<Record<ActionId, string>> = {
      verifyDocument: '서류 대조 서명', advance: '선지급', recordPayment: '수금 신고', attestPaid: '입금 확인 서명',
      markOverdue: '연체 표시', openDispute: '분쟁 제기 서명', resolveDispute: '분쟁 판정', cancelUnadvanced: '선지급 전 취소',
      dismissDispute: '분쟁 기각', settleShort: '감액 종결', writeOff: '상각', countersign: '선장 서명',
    };
    const chk = this.check(id, n, roleId, at);
    if (chk) {
      const code = chk.code === 'AlreadySigned' ? 'BadStatus' : chk.code;
      const r = fail(code, chk.code === 'AlreadySigned' ? chk.reason + '.' : undefined);
      if (chk.code !== 'AlreadySigned' && chk.reason && chk.reason !== r.error.message) r.error.hint = `${chk.reason}. ${r.error.hint ?? ''}`.trim();
      this.log(n, roleId, id, LABEL[id] ?? id, at, r);
      return r;
    }
    const slot = this.attestorSlot(roleId) ?? -1;
    const v = this.vessel(n.vesselKey)!;
    const g = this.group(n.debtorKey);
    const res = this.ok(fp);
    let label = LABEL[id] ?? id;
    switch (id) {
      case 'verifyDocument': {
        n.docVotes = [...n.docVotes, slot].sort();
        if (n.docVotes.length >= P.threshold) {
          n.debtorConfirmed = true;
          if (n.evidence < R.EVIDENCE_DOC) n.evidence = R.EVIDENCE_DOC;
          label = `서류 대조 서명(자리 ${slot}), ${n.docVotes.length}/${P.threshold} 정족수, ${n.debtorKey ? '돈 낼 회사 확정: ' + n.debtorName : '발주 회사 칸이 비어 채무자 미확정'}`;
        } else label = `서류 대조 서명(자리 ${slot}), ${n.docVotes.length}/${P.threshold}`;
        break;
      }
      case 'advance': {
        const q = this.price(n);
        const amt = R.mulBps(n.face, q.bps!);
        n.advance = amt; n.advanceRateBps = q.bps!; n.feeBps = q.fee; n.advancedTs = at; n.status = 'advanced';
        this.pool.poolCash -= amt;
        const sup = this.role(n.supplier)!; sup.usd += amt;
        label = `선지급 ${usdStr(amt)}, ${q.bps! / 100}%, 수수료 ${q.fee / 100}% (${q.grade}등급 ${q.score}점, 채무자 ${n.debtorName}의 이력)`;
        break;
      }
      case 'recordPayment': {
        const amt = Math.round(Number(body.amountUsd ?? n.face / 1e6) * 1e6);
        if (!(amt > 0)) { const r = fail('ZeroAmount'); this.log(n, roleId, id, '수금 신고', at, r); return r; }
        if (n.status === 'overdue') v.h.overdueOpen = Math.max(0, v.h.overdueOpen - 1);
        n.repaid = Math.min(amt, n.face); n.settledTs = at; n.status = 'repaid';
        label = `수금 신고 ${usdStr(n.repaid)}, 업체 신고라 점수에는 들어가지 않음`;
        break;
      }
      case 'attestPaid': {
        n.paidVotes = [...n.paidVotes, slot].sort();
        if (n.paidVotes.length === P.threshold) {
          const k = this.pairKey(n.supplier, n.debtorKey);
          this.pairs[k] = (this.pairs[k] ?? 0) + 1;
          label = `입금 확인 서명(자리 ${slot}), ${P.threshold}/${P.threshold}, 이 업체–채무자의 첫 거래가 닫힘`;
        } else label = `입금 확인 서명(자리 ${slot}), ${n.paidVotes.length}/${P.threshold}`;
        break;
      }
      case 'markOverdue': {
        const who = this.role(roleId)!;
        if (n.status === 'disputed' || (n.advance > 0 && who.kind !== 'admin' && at <= n.dueTs + (P.graceDays + P.postingLagDays) * D)) {
          // 상태·점수는 그대로 두고 돌아오지 않은 원금만 연체 원금(손상)에 넣는다
          n.impaired = true;
          label = `연체 원금에 넣음, 손상 원금 ${usdStr(this.unrecovered(n))}, 상태는 ${n.status === 'disputed' ? '분쟁' : '선지급됨'} 그대로`;
          break;
        }
        if (n.advance > 0 && !n.impaired) n.impaired = true;
        n.prevStatus = n.status; n.status = 'overdue';
        v.h.overdueOpen++;
        if (n.advance > 0 && g) g.h.overdueOpen++;
        label = `연체 표시, 배 점수 ${this.vesselScore(v)}점${n.advance > 0 && g ? `, ${g.label} ${this.groupScore(g)}점` : ''}${n.impaired ? `, 손상 원금 ${usdStr(this.unrecovered(n))}` : ''}`;
        break;
      }
      case 'openDispute': {
        n.disputeVotes = [...n.disputeVotes, slot].sort();
        if (n.disputeVotes.length >= P.threshold) {
          if (n.status === 'overdue') { v.h.overdueOpen = Math.max(0, v.h.overdueOpen - 1); if (n.advance > 0 && g) g.h.overdueOpen = Math.max(0, g.h.overdueOpen - 1); }
          v.disputesOpen++;
          n.prevStatus = n.status; n.status = 'disputed';
          // 선지급한 채권은 판정까지 돌아오지 않은 원금을 연체 원금(손상)으로 본다
          if (n.advance > 0) n.impaired = true;
          label = `분쟁 제기 서명(자리 ${slot}), ${P.threshold}/${P.threshold}, 분쟁 상태${n.advance > 0 ? `, 손상 원금 ${usdStr(this.unrecovered(n))}` : ''}`;
        } else label = `분쟁 제기 서명(자리 ${slot}), ${n.disputeVotes.length}/${P.threshold}`;
        break;
      }
      case 'resolveDispute': {
        const upheld = body.upheld === true;
        n.disputeVotes = []; v.disputesOpen = Math.max(0, v.disputesOpen - 1);
        if (upheld) {
          const loss = this.unrecovered(n);
          const split = loss > 0 ? this.coverLoss(n, loss) : null;
          n.status = 'cancelled'; n.impaired = false;
          this.permit(n.permitKey)!.allocated -= n.face;
          label = `분쟁 인용, 채권 취소${split ? `, 손실 ${usdStr(loss)}: 유보금 ${usdStr(split[0])} → 후순위 ${usdStr(split[1])} → 선순위 ${usdStr(split[2])}` : ''}`;
        } else {
          n.status = n.prevStatus;
          // 만기+유예 전에 기각되면 연체 원금에서 뺀다(그 뒤면 그대로 둔다)
          if (n.impaired && n.status !== 'overdue' && at <= n.dueTs + P.graceDays * D) n.impaired = false;
          if (n.status === 'overdue') { v.h.overdueOpen++; if (n.advance > 0 && g) g.h.overdueOpen++; }
          label = `분쟁 기각, ${n.status === 'overdue' ? '연체' : n.status === 'advanced' ? '선지급' : '등록'} 상태로 되돌림`;
        }
        break;
      }
      case 'cancelUnadvanced': {
        if (n.status === 'disputed') v.disputesOpen = Math.max(0, v.disputesOpen - 1);
        n.status = 'cancelled';
        this.permit(n.permitKey)!.allocated -= n.face;
        label = `선지급 전 취소, 돈은 움직이지 않음, 허가 건 배정액에서 ${usdStr(n.face)} 뺌`;
        break;
      }
      case 'dismissDispute': {
        v.disputesOpen = Math.max(0, v.disputesOpen - 1);
        n.disputeVotes = [];
        n.status = n.prevStatus === 'overdue' ? 'overdue' : 'registered';
        if (n.status === 'overdue') v.h.overdueOpen++;
        label = '분쟁 기각(선지급 전), 이전 상태로 되돌림';
        break;
      }
      case 'settleShort': {
        const wasOverdue = n.status === 'overdue';
        const loss = this.unrecovered(n);
        const split = loss > 0 ? this.coverLoss(n, loss) : null;
        this.distribute(n, n.repaid);
        n.status = 'repaid'; n.settledTs = at;
        v.h.shortPaid++; if (g) g.h.shortPaid++;
        if (wasOverdue) { v.h.overdueOpen = Math.max(0, v.h.overdueOpen - 1); if (g) g.h.overdueOpen = Math.max(0, g.h.overdueOpen - 1); }
        n.impaired = false;
        label = `감액 종결, 받은 돈 ${usdStr(n.repaid)} / 액면 ${usdStr(n.face)}${split ? `, 원금 손실 ${usdStr(loss)}: 유보금 ${usdStr(split[0])} → 후순위 ${usdStr(split[1])} → 선순위 ${usdStr(split[2])}` : ''}`;
        break;
      }
      case 'writeOff': {
        const wasOverdue = n.status === 'overdue';
        const loss = this.unrecovered(n);
        const split = this.coverLoss(n, loss);
        n.status = 'defaulted'; n.settledTs = at; n.impaired = false;
        v.h.defaults++; if (g) g.h.defaults++;
        if (wasOverdue) { v.h.overdueOpen = Math.max(0, v.h.overdueOpen - 1); if (g) g.h.overdueOpen = Math.max(0, g.h.overdueOpen - 1); }
        label = `상각, 손실 ${usdStr(loss)}: 업체 유보금 ${usdStr(split[0])} → 후순위 ${usdStr(split[1])} → 선순위 ${usdStr(split[2])}`;
        break;
      }
      default:
        return fail('WrongRole');
    }
    this.log(n, roleId, id, label, at, res);
    return res;
  }

  /** 손실을 그 업체 유보금 → 공동 준비금(후순위) → 선순위로 메운다. 메운 돈은 풀 현금으로 들어온다 */
  coverLoss(n: MNote, loss: number): [number, number, number] {
    const split = R.coverLossLayers(loss, this.supplierReserve(n.supplier), this.pool.juniorCash);
    this.pool.supplierReserve[n.supplier] = this.supplierReserve(n.supplier) - split[0];
    this.pool.juniorCash -= split[1];
    this.pool.poolCash += split[0] + split[1];
    this.pool.seniorLossTotal += split[2];
    // 선지급 원금은 이제 장부에서 빠진다(상태를 바꾸는 쪽이 처리)
    return split;
  }

  /** 닫힐 때 원금을 넘는 돈을 수수료 → 준비금 → 업체(유보 포함) 순으로 나눈다 */
  distribute(n: MNote, received: number) {
    const left0 = Math.max(0, received - n.advance);
    const periods = n.advancedTs !== null ? Math.min(12, 1 + Math.floor(Math.max(0, (n.paidOn ?? this.now()) - n.advancedTs) / (P.feePeriodDays * D))) : 1;
    let left = left0;
    const fee = Math.min(left, R.mulBps(n.face, n.feeBps) * periods); left -= fee;
    const protocol = R.mulBps(fee, P.protocolFeeShareBps);
    this.pool.poolCash += fee - protocol;
    this.pool.feeVault += protocol;
    const reserve = Math.min(left, R.mulBps(n.face, P.reserveBps)); left -= reserve;
    this.pool.juniorCash += reserve;
    const hold = Math.min(left, R.mulBps(n.face, P.supplierHoldBps));
    this.pool.supplierReserve[n.supplier] = this.supplierReserve(n.supplier) + hold;
    const sup = this.role(n.supplier); if (sup) sup.usd += left - hold;
    return { fee, protocol, reserve, hold, toSupplier: left - hold };
  }

  /** 금고 상환(매입 금융회사). 은행 입금일·송금 참조·은행 수수료를 함께 적는다 */
  repay(roleId: string, fp: string, amount: number, paidOn: number, bankCharge: number, at = this.now()): OpResult {
    const n = this.note(fp);
    if (!n) return fail('AccountMismatch', '채권을 찾지 못했습니다.');
    const r = this.role(roleId);
    const logIt = (res: OpResult, label: string) => { this.log(n, roleId, 'repay', label, at, res); return res; };
    if (!r || r.kind !== 'admin') return logIt(fail('Unauthorized', '상환은 매입 금융회사만 넣습니다.'), '금고 상환');
    if (!(amount > 0)) return logIt(fail('ZeroAmount'), '금고 상환');
    if (!this.isOpenAdvance(n)) return logIt(fail('BadStatus', '선지급한 열린 채권에만 넣습니다.'), '금고 상환');
    if (paidOn < (n.advancedTs ?? 0) || paidOn > at) return logIt(fail('BadPaidOn'), '금고 상환');
    const remaining = n.face - n.repaid;
    const amt = Math.min(amount, remaining);
    const allow = R.bankChargeAllowMicro(n.face, P.bankChargeMax);
    if (bankCharge > 0 && (bankCharge > allow || n.repaid + amt + bankCharge < n.face)) {
      return logIt(fail('BankChargeExceeded', `허용폭은 ${usdStr(allow)}입니다(설정값 $30과 액면의 0.5% 중 작은 쪽).`), `금고 상환 ${usdStr(amt)}, 은행 수수료 ${usdStr(bankCharge)}`);
    }
    const principalLeft = this.unrecovered(n);
    const principalPart = Math.min(amt, principalLeft);
    this.pool.poolCash += principalPart;
    n.repaid += amt;
    n.paidOn = Math.max(n.paidOn ?? 0, paidOn);
    const res = this.ok(fp);
    if (n.repaid + bankCharge >= n.face) {
      n.bankCharge = bankCharge;
      const wasOverdue = n.status === 'overdue';
      const v = this.vessel(n.vesselKey)!; const g = this.group(n.debtorKey);
      const onTime = n.paidOn <= n.dueTs + P.graceDays * D;
      const d = this.distribute(n, n.repaid);
      n.status = 'repaid'; n.settledTs = at; n.impaired = false;
      if (onTime) { v.h.onTime++; if (g) g.h.onTime++; } else { v.h.late++; if (g) g.h.late++; }
      if (wasOverdue) {
        v.h.overdueOpen = Math.max(0, v.h.overdueOpen - 1); if (g) g.h.overdueOpen = Math.max(0, g.h.overdueOpen - 1);
        if (onTime) this.pool.backdated++;
      }
      const k = this.pairKey(n.supplier, n.debtorKey); this.pairs[k] = (this.pairs[k] ?? 0) + 1;
      return logIt(res, `금고 상환 ${usdStr(amt)}${bankCharge ? ` + 은행 수수료 ${usdStr(bankCharge)}` : ''}, 닫힘(${onTime ? '제때' : '지연'}), 수수료 ${usdStr(d.fee)}, 준비금 ${usdStr(d.reserve)}, 업체 유보 ${usdStr(d.hold)}, 업체에 ${usdStr(d.toSupplier)}`);
    }
    return logIt(res, `금고 상환 ${usdStr(amt)}, 남은 액면 ${usdStr(n.face - n.repaid)}`);
  }
}
