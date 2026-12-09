// 오프라인 모의 API. 서버(app/server)와 같은 모양으로 답하지만 이 브라우저 안에서만 돈다.
import type {
  ActionId, BankLine, DebtorX, FileInput, MatchProposal, NoteView, PermitCheckResult, PoolView, ReviewChecks, ReviewInput, ReviewMetrics,
  SupplementDoc, SupplementInput, TxResult,
} from '@shared/types';
import { errorInfo } from '../errors';
import { money, usdToMicro } from '../money';
import * as R from '../rules';
import type {
  Api, BankApplyResult, BankStatementResult, HealthX, MemberOp, NoteActionPath, NoteDetail, NoteInput, NoteQuery, NoteX, ParamItem,
  PermitInput, PermitResult, PoolMoveKind, Quote, QuoteQuery, RoleX, VesselX,
} from '../types';
import { ApiFailure } from '../types';
import { D, MockChain, P, fail, statusCode, type MNote, type MVessel, type OpResult } from './core';
import { seed } from './seed';
import { MockExtra } from './extra';
import { buildScene, sceneView } from './scene';
import { hex64, normName, sleep } from './util';
import { parseCsv } from '../../lib/csv';
import { renderSamplePermit } from '../../lib/samplePermit';

const DOC_LABEL: Record<SupplementDoc, string> = { permit: '적재허가서', receipt: '인수증', po: '발주서', invoice: '송장', debtor: '발주 회사 칸', other: '그 밖' };

// 'debtor-key'·'consent-short'(P1), 질문별 서명·매입 승인·금융 미사용·보류(P2), 되사기·업체 부채·상각 뒤 회수(P3)는 7회차 추가 설정 행동이라 오프라인 모의는 흉내 내지 않는다
type ExtPath = 'debtor-key' | 'consent-short' | 'question-doc' | 'attest-question' | 'approve' | 'revoke-approval' | 'no-finance' | 'hold' | 'clear-hold' | 'buyback' | 'book-debt' | 'recover';
const EXT_PATHS: readonly string[] = ['debtor-key', 'consent-short', 'question-doc', 'attest-question', 'approve', 'revoke-approval', 'no-finance', 'hold', 'clear-hold', 'buyback', 'book-debt', 'recover'];
const isExtPath = (p: NoteActionPath): p is ExtPath => EXT_PATHS.includes(p);
const PATH_TO_ACTION: Record<Exclude<NoteActionPath, ExtPath>, ActionId> = {
  countersign: 'countersign', verify: 'verifyDocument', advance: 'advance', payment: 'recordPayment', 'attest-paid': 'attestPaid',
  overdue: 'markOverdue', dispute: 'openDispute', resolve: 'resolveDispute', cancel: 'cancelUnadvanced', dismiss: 'dismissDispute',
  'settle-short': 'settleShort', 'write-off': 'writeOff', repay: 'repay',
};

export class MockApi implements Api {
  readonly kind = 'mock' as const;
  private c = new MockChain();
  private roleId = 'public';
  private listeners = new Set<(ev: { type: string; fp?: string }) => void>();
  private seededImages = new Map<string, string>();
  private x: MockExtra;

  constructor() {
    seed(this.c);
    this.x = new MockExtra(this.c, (t) => this.emit(t));
    // 시험 도구용: 체인 시각을 건너뛴다(화면에는 없는 기능. 오프라인 모의에서만)
    (window as unknown as { __hangjeokMock?: unknown }).__hangjeokMock = {
      skipDays: (n: number) => { this.c.offset += Math.round(n * D); this.emit('time'); },
      chain: this.c,
      extra: this.x,
    };
  }

  setRole(roleId: string) { this.roleId = roleId; }
  private emit(type: string, fp?: string) { this.listeners.forEach((l) => l({ type, fp })); }
  /** 부른 순간의 역할로 처리한다(지연 사이에 화면이 역할을 바꿔도 앞 요청은 앞 역할로 서명) */
  private as<T>(who: string, f: () => T): T {
    const cur = this.roleId; this.roleId = who;
    try { return f(); } finally { this.roleId = cur; }
  }
  private async read<T>(f: () => T): Promise<T> {
    const who = this.roleId;
    await sleep(60 + Math.random() * 90);
    return this.as(who, f);
  }
  private async write(f: () => OpResult, fp?: string, who = this.roleId): Promise<TxResult> {
    await sleep(280 + Math.random() * 220);
    return this.as(who, () => {
      const r = f();
      if (!r.ok) { this.emit('rejected', fp ?? r.error.code); return r; }
      this.emit('tx', r.fp ?? fp);
      const id = r.fp ?? fp;
      const n = id ? this.c.note(id) : undefined;
      return { ok: true as const, tx: r.tx, note: n ? (this.noteView(n) as unknown as NoteView) : undefined };
    });
  }

  // ───────── 보기 ─────────
  private noteView(n: MNote): NoteX {
    const c = this.c; const now = c.now();
    const v = c.vessel(n.vesselKey)!; const g = c.group(n.debtorKey); const sup = c.role(n.supplier)!;
    const pm = c.permit(n.permitKey)!;
    const price = n.status === 'registered' ? c.price(n) : null;
    const files = [
      ...(pm.image ? [{ ...pm.image, dataUrl: undefined, url: pm.image.dataUrl }] : [{ kind: 'permit' as const, name: '허가서(가린 사진, 합성).jpg', sha256: hex64('permitimg|' + pm.permitKey), masked: true, url: this.seedImage(pm.permitKey) }]),
      ...n.files.map((f) => ({ ...f, dataUrl: undefined, url: f.dataUrl })),
    ];
    return {
      fp: n.fp, permitKey: n.permitKey, line: n.line, status: n.status, statusCode: statusCode(n.status),
      supplier: { pubkey: sup.pubkey!, label: sup.label },
      vessel: { key: v.key, label: v.name, grade: R.tier(c.vesselScore(v)), score: c.vesselScore(v) },
      debtor: { key: n.debtorKey, label: n.debtorName || undefined, confirmed: n.debtorConfirmed && !!n.debtorKey, grade: g ? R.tier(c.groupScore(g)) : undefined, score: g ? c.groupScore(g) : undefined },
      face: money(n.face), advance: money(n.advance), repaid: money(n.repaid), bankCharge: money(n.bankCharge),
      feeBps: n.feeBps || (price ? price.fee : 0), advanceRateBps: n.advanceRateBps ?? (price && price.bps !== null ? price.bps : undefined),
      ownerOrdered: n.recipient === 'owner', evidence: n.evidence, docVotes: n.docVotes, paidVotes: n.paidVotes, disputeVotes: n.disputeVotes,
      deliveryTs: n.deliveryTs, dueTs: n.dueTs, advancedTs: n.advancedTs, settledTs: n.settledTs, paidOn: n.paidOn,
      dueInDays: Math.round(((n.dueTs - now) / D) * 10) / 10, impaired: n.impaired,
      recipient: n.recipient, receiptAttached: !!n.receipt, invoiceNo: n.invoiceNo, permitNo: pm.permitNoMasked,
      offchain: { permitNoMasked: pm.permitNoMasked, vesselName: v.name, debtorName: n.debtorName || undefined, invoiceNo: n.invoiceNo, files, permitFields: pm.fields },
      actions: c.actionsFor(n, this.roleId, now),
      review: this.reviewFor(n),
    };
  }
  /** 보완 사유·회신과 점검표 메모는 매입 금융회사 쪽과 그 채권의 업체만 본다(서버 reviewFor 와 같음) */
  private reviewFor(n: MNote) {
    const rv = this.c.reviewView(n);
    const r = this.c.role(this.roleId);
    const insider = !!r && (r.kind === 'attestor' || r.kind === 'admin' || r.kind === 'operator' || (r.kind === 'supplier' && r.id === n.supplier));
    if (insider) return rv;
    return { ...rv, records: rv.records.map(({ memo: _m, ...x }) => x), supplements: rv.supplements.map(({ answer: _a, ...x }) => ({ ...x, reason: '(사유는 매입 금융회사와 그 업체만 봅니다)' })) };
  }
  private seedImage(pk: string): string | undefined {
    if (this.seededImages.has(pk)) return this.seededImages.get(pk);
    const pm = this.c.permit(pk);
    if (!pm || typeof document === 'undefined') return undefined;
    try {
      const { canvas } = renderSamplePermit({
        permitNo: pm.permitNo, bizRegNo: pm.fields.bizRegNo ?? '', entryNo: pm.fields.entryNo ?? '', vesselName: pm.fields.vesselName ?? '',
        nationality: pm.fields.nationality ?? '', totalUsd: pm.totalFace / 1e6, supplierLabel: this.c.role(pm.supplier)?.label ?? '',
      }, { masked: true, scale: 0.6 });
      const url = canvas.toDataURL('image/jpeg', 0.8);
      this.seededImages.set(pk, url);
      return url;
    } catch { return undefined; }
  }
  private vesselView(v: MVessel): VesselX {
    const c = this.c; const s = c.vesselScore(v);
    return {
      key: v.key, label: v.name, name: v.name, flag: v.flag, flagTier: v.flagTier, sanctionListed: v.sanctionListed, screenedAsOf: v.screenedAsOf,
      callsConfirmed: c.callsConfirmed(v), score: s, grade: R.tier(s), onTime: v.h.onTime, late: v.h.late, shortPaid: v.h.shortPaid,
      overdueOpen: v.h.overdueOpen, defaults: v.h.defaults, disputesOpen: v.disputesOpen,
      outstanding: money(c.outstanding((n) => n.vesselKey === v.key)), lifetimeFace: money(v.lifetimeFace),
      confirmedGroup: v.confirmedGroup, recentArrivals: v.calls.filter((x) => x.confirmed).map((x) => x.arrival),
      screeningVotes: v.screeningVotes, ...this.x.vesselFields(v),
      calls: v.calls.map((x) => ({ arrival: x.arrival, departure: x.departure, votes: x.votes, confirmed: x.confirmed, needsSlot0: !x.confirmed && x.votes.length >= P.threshold && !x.votes.includes(0), onChain: x.votes.length > 0 || x.confirmed, publicRecord: x.publicRecord, ...this.x.callFields(v, x) })),
    };
  }
  private debtorView(key: string): DebtorX {
    const c = this.c; const g = c.group(key)!; const s = c.groupScore(g);
    const used = c.outstanding((n) => n.debtorKey === key);
    return {
      key: g.key, label: g.label, score: s, grade: R.tier(s), onTime: g.h.onTime, late: g.h.late, shortPaid: g.h.shortPaid,
      overdueOpen: g.h.overdueOpen, defaults: g.h.defaults, outstanding: money(used), capUsed: money(used), capLimit: money(R.mulBps(c.navFull(), P.groupCapBps)),
      ...this.x.debtorFields(key),
    };
  }

  // ───────── 읽기 ─────────
  health(): Promise<HealthX> {
    return this.read(() => ({
      rpc: '(오프라인 모의: 이 브라우저 안)', cluster: 'other', validatorUp: true, programDeployed: true, configReady: true,
      chainTime: this.c.now(), demo: { secondsPerDay: D, signing: 'server-demo-keys', mock: true }, programId: '(모의) HJ' + hex64('program').slice(0, 30),
      adminMatches: true, adminNotAttestor: true,
    } as HealthX));
  }
  roles(): Promise<RoleX[]> {
    return this.read(() => this.c.roles.map((r) => ({
      id: r.id, kind: r.kind, label: r.label, pubkey: r.pubkey, attestorIndex: r.attestorIndex,
      balances: { sol: r.kind === 'public' ? 0 : 4.2, usd: money(r.usd), seniorShares: String(r.seniorShares), juniorShares: String(r.juniorShares) },
      member: {
        active: r.active, investorApproved: r.investorApproved, reserve: money(this.c.supplierReserve(r.id)),
        openNotes: this.c.notes.filter((n) => n.supplier === r.id && (this.c.isOpenAdvance(n) || n.status === 'registered')).length,
      },
    })));
  }
  pool(): Promise<PoolView> {
    return this.read(() => {
      const c = this.c; const p = c.pool;
      const navW = c.navWithdraw();
      return {
        paused: p.paused, poolCash: money(p.poolCash), outstandingPrincipal: money(c.outstanding()), impairedPrincipal: money(c.impaired()),
        seniorLossTotal: money(p.seniorLossTotal), juniorCash: money(p.juniorCash), juniorSharesTotal: String(p.juniorSharesTotal),
        seniorSharesTotal: String(p.seniorSharesTotal), seniorSharePrice: p.seniorSharesTotal ? navW / p.seniorSharesTotal : 1,
        juniorSharePrice: p.juniorSharesTotal ? p.juniorCash / p.juniorSharesTotal : null,
        reserveVault: money(p.juniorCash + Object.values(p.supplierReserve).reduce((a, b) => a + b, 0)), feeVault: money(p.feeVault),
        supplierReserveTotal: money(Object.values(p.supplierReserve).reduce((a, b) => a + b, 0)), backdatedRepayments: p.backdated, noteCount: p.noteCount,
      };
    });
  }
  params(): Promise<ParamItem[]> {
    const d = (n: number) => `${n}일(시연 ${n * D >= 60 ? Math.round((n * D) / 6) / 10 + '분' : n * D + '초'})`;
    const pct = (bps: number) => `${bps / 100}%`;
    const rules = P.rules;
    return this.read(() => [
      { key: 'secondsPerDay', label: '시연 배속', value: D, unit: '초/일', display: `하루 = ${D}초`, group: '시간' },
      { key: 'tenor', label: '만기 범위', value: `${P.minTenorDays}-${P.maxTenorDays}`, unit: '일', display: `${P.minTenorDays}~${P.maxTenorDays}일`, group: '시간' },
      { key: 'grace', label: '만기 뒤 유예', value: P.graceDays, unit: '일', display: d(P.graceDays), group: '시간', note: '이 기간이 지나야 연체로 표시합니다' },
      { key: 'postingLag', label: '입금 반영 기간', value: P.postingLagDays, unit: '일', display: d(P.postingLagDays), group: '시간', note: '이 기간 동안 선지급한 채권은 매입 금융회사(관리자)만 연체로 표시합니다' },
      { key: 'writeoff', label: '상각까지', value: P.writeoffDays, unit: '일', display: '만기 뒤 ' + d(P.writeoffDays), group: '시간' },
      { key: 'registerWindow', label: '등록 가능 기간', value: P.registerWindowDays, unit: '일', display: '인수 뒤 ' + d(P.registerWindowDays), group: '시간' },
      { key: 'screeningMaxAge', label: '제재 심사 유효 기간', value: P.screeningMaxAgeDays, unit: '일', display: d(P.screeningMaxAgeDays), group: '시간' },
      { key: 'baseAdvanceBps', label: '기본 선지급 비율(A, B, C)', value: `${R.BASE_BPS.A},${R.BASE_BPS.B},${R.BASE_BPS.C}`, unit: 'bps', display: `A ${pct(R.BASE_BPS.A!)}, B ${pct(R.BASE_BPS.B!)}, C ${pct(R.BASE_BPS.C!)}, D 사지 않음`, group: '값 매기기', note: '프로그램 상수. 아래 삭감을 빼고 삽니다' },
      { key: 'docOnlyHaircutBps', label: '서류 대조(선장 서명 없음) 삭감', value: rules.docOnlyHaircutBps, unit: 'bps', display: `${rules.docOnlyHaircutBps / 100}%p`, group: '값 매기기' },
      { key: 'ownerHaircutBps', label: '수신인이 "선장 및 선주"가 아닐 때 삭감', value: rules.ownerHaircutBps, unit: 'bps', display: `${rules.ownerHaircutBps / 100}%p`, group: '값 매기기' },
      { key: 'flagHaircutBps', label: '우선특권 인정 선적국이 아닐 때 삭감', value: rules.flagHaircutBps, unit: 'bps', display: `${rules.flagHaircutBps / 100}%p`, group: '값 매기기' },
      { key: 'unknownDebtorHaircutBps', label: '채무자 미확인 삭감', value: rules.unknownDebtorHaircutBps, unit: 'bps', display: `${rules.unknownDebtorHaircutBps / 100}%p`, group: '값 매기기', note: '관문 2 설정에서는 미확인 송장을 아예 사지 않습니다' },
      { key: 'feeTierBps', label: '등급별 수수료(A, B, C, D)', value: rules.feeTierBps.join(','), unit: 'bps', display: `A ${pct(rules.feeTierBps[0])}, B ${pct(rules.feeTierBps[1])}, C ${pct(rules.feeTierBps[2])}, D 사지 않음`, group: '값 매기기' },
      { key: 'requireConfirmedDebtor', label: '돈 낼 회사 확인 필수(관문 2)', value: true, display: '켬', group: '매입 규칙' },
      { key: 'minCallsForAdvance', label: '다시 오는 배(확정 기항)', value: P.minCallsForAdvance, unit: '회', display: `${P.minCallsForAdvance}회 이상`, group: '매입 규칙' },
      { key: 'minPaidDealsBeforeAdvance', label: '첫 거래 규칙(입금으로 닫힌 거래)', value: P.minPaidDealsBeforeAdvance, unit: '건', display: `${P.minPaidDealsBeforeAdvance}건 이상`, group: '매입 규칙' },
      { key: 'threshold', label: '검증 정족수', value: P.threshold, unit: '자리', display: '3자리 중 2, 입항 확정에는 자리 0(운영자) 필수', group: '매입 규칙' },
      { key: 'bankChargeMax', label: '은행 수수료 허용폭', value: P.bankChargeMax / 1e6, unit: 'US$', display: '$30과 액면의 0.5% 중 작은 쪽', group: '정산' },
      { key: 'reserveBps', label: '상환 때 준비금 적립', value: P.reserveBps, unit: 'bps', display: pct(P.reserveBps) + '(액면 기준)', group: '정산' },
      { key: 'supplierHoldBps', label: '업체 유보금', value: P.supplierHoldBps, unit: 'bps', display: pct(P.supplierHoldBps) + '(액면 기준)', group: '정산' },
      { key: 'protocolFeeShareBps', label: '수수료 중 운영 몫', value: P.protocolFeeShareBps, unit: 'bps', display: pct(P.protocolFeeShareBps), group: '정산' },
      { key: 'vesselCapBps', label: '한 배 한도', value: P.vesselCapBps, unit: 'bps', display: '순자산의 ' + pct(P.vesselCapBps), group: '한도' },
      { key: 'supplierCapBps', label: '한 업체 한도', value: P.supplierCapBps, unit: 'bps', display: '순자산의 ' + pct(P.supplierCapBps), group: '한도' },
      { key: 'groupCapBps', label: '한 채무자 한도', value: P.groupCapBps, unit: 'bps', display: '순자산의 ' + pct(P.groupCapBps), group: '한도' },
      { key: 'juniorMinBps', label: '후순위 최소 비율', value: P.juniorMinBps, unit: 'bps', display: '미상환 원금의 ' + pct(P.juniorMinBps), group: '한도' },
    ]);
  }
  notes(q: NoteQuery = {}): Promise<NoteX[]> {
    return this.read(() => {
      const supplierRole = q.supplier ? this.c.roles.find((r) => r.pubkey === q.supplier || r.id === q.supplier)?.id : undefined;
      return this.c.notes
        .filter((n) => (!q.supplier || n.supplier === supplierRole) && (!q.status || q.status.split(',').includes(n.status))
          && (!q.debtor || n.debtorKey === q.debtor) && (!q.vessel || n.vesselKey === q.vessel))
        .slice().reverse().map((n) => this.noteView(n));
    });
  }
  note(fp: string): Promise<NoteDetail> {
    return this.read(() => {
      const n = this.c.note(fp);
      if (!n) throw new ApiFailure({ code: 'NotFound', message: '이 지문의 채권이 없습니다.', hint: '목록에서 다시 고르세요.' }, 404);
      return { ...this.noteView(n), timeline: n.timeline.slice() };
    });
  }
  quote(q: QuoteQuery): Promise<Quote> {
    return this.read(() => {
      const c = this.c;
      const supplier = c.roles.find((r) => r.pubkey === q.supplier || r.id === q.supplier)?.id ?? this.roleId;
      const name = (q.debtorName ?? '').trim();
      const g = name ? c.group(c.debtorKeyFor(name)) : undefined;
      const v = q.vessel ? c.vessel(q.vessel) : undefined;
      const blockers: NonNullable<Quote['blockers']> = [];
      const b = (code: string, message?: string) => blockers.push({ code, message: message ?? errorInfo(code).message });
      if (c.pool.paused) b('Paused');
      if (!name) b('DebtorNotConfirmed', '발주 회사 칸이 비면 돈 낼 회사를 확인할 수 없어 사지 않습니다');
      else if ((c.pairs[c.pairKey(supplier, c.debtorKeyFor(name))] ?? 0) < P.minPaidDealsBeforeAdvance) b('FirstDealNotClosed', '이 회사와는 첫 거래입니다. 이번 송장은 기록만 하고, 입금 날 대조 → 수금 신고 → 입금 확인 서명으로 닫은 뒤부터 삽니다');
      if (v?.sanctionListed) b('VesselSanctioned');
      if (v && c.callsConfirmed(v) < P.minCallsForAdvance) b('VesselNotRecurring', `이 배의 확정 기항이 ${c.callsConfirmed(v)}회입니다(선지급은 ${P.minCallsForAdvance}회부터)`);
      const sc = c.groupScore(g); const t = R.tier(sc);
      const { bps, steps } = R.advanceSteps(t, R.EVIDENCE_DOC, q.recipient === 'owner', v ? v.flagTier === 1 : true, true, P.rules);
      if (bps === null) b('DebtorNotEligible');
      const face = usdToMicro(q.faceUsd || 0); const fee = R.feeBps(t, P.rules);
      return {
        buyable: blockers.length === 0, grade: t, score: sc, priceSource: g ? 'debtor' : name ? 'new-debtor' : 'none',
        advanceRateBps: bps ?? 0, feeBps: fee, advance: money(R.mulBps(face, bps ?? 0)), fee: money(R.mulBps(face, fee)), steps, blockers, source: 'mock',
      };
    });
  }

  // ───────── 업체 ─────────
  async createPermit(input: PermitInput): Promise<PermitResult> {
    const who = this.roleId;
    await sleep(300);
    const c = this.c; const r = c.role(who);
    if (!r || r.kind !== 'supplier') return fail('WrongRole', '허가서는 업체 역할로 올립니다.');
    if (!input.maskConfirmed) return fail('MaskNotConfirmed');
    if (!input.maskedImage) return { ok: false, error: { code: 'PhotoMissing', message: '가린 허가서 사진이 없습니다', hint: '사진 단계에서 사진을 고르고 가린 뒤 다시 하세요.' } };
    const v = c.vessel(input.vesselId || '') ?? c.vessel(input.vesselName.replace(/^합성선\s*/, '')) ?? c.vessel(input.vesselName);
    if (!v) return { ok: false, error: { code: 'VesselUnknown', message: '이 선명의 선박 계정이 없습니다', hint: '오프라인 모의에는 합성선 S-02~S-09만 있습니다. 실제 서버는 IMO 번호로 선박 계정을 엽니다(open_vessel).' } };
    const permitNo = input.permitNo.trim().toUpperCase();
    if (!permitNo) return { ok: false, error: { code: 'BadPermitNo', message: '신청번호가 비었습니다' } };
    const pk = hex64('PERMIT|' + permitNo + '|' + v.label);
    const total = usdToMicro(input.totalUsd);
    const ex = c.permit(pk);
    const masked = permitNo.length > 5 ? permitNo.slice(0, -5) + '*****' : '*****';
    if (ex) {
      if (ex.allocated > 0 && (ex.supplier !== who || ex.totalFace !== total)) return fail('PermitMismatch', ex.supplier !== who ? '다른 업체가 먼저 올린 허가 건입니다.' : `먼저 올린 금액합계는 $${(ex.totalFace / 1e6).toLocaleString('en-US')}입니다.`);
      if (ex.allocated === 0) ex.totalFace = total;
      ex.image = { kind: 'permit', name: '허가서(가린 사진).jpg', sha256: input.maskedImage.sha256, masked: true, dataUrl: input.maskedImage.dataUrl };
      this.emit('permit');
      return { ok: true, permitKey: pk, permitNoMasked: masked, vesselKey: v.key, existingLines: ex.lines, allocated: money(ex.allocated), totalFace: money(ex.totalFace) };
    }
    c.permits.push({
      permitKey: pk, permitNo, permitNoMasked: masked, supplier: who, vesselKey: v.key, totalFace: total, allocated: 0, lines: 0, createdTs: c.now(),
      fields: {
        permitNoMasked: masked, bizRegNo: input.bizRegNo, entryNo: input.entryNo, vesselName: input.vesselName, nationality: input.nationality,
        totalFace: money(total), master: input.master,
        ...(input.callSign?.trim() ? { callSign: input.callSign.trim().toUpperCase().slice(0, 16) } : {}),
        ...(input.permitDate && /^\d{4}-\d{2}-\d{2}$/.test(input.permitDate) ? { permitDate: input.permitDate } : {}),
        ...(input.loadingDone === 'yes' || input.loadingDone === 'no' ? { loadingDone: input.loadingDone } : {}),
      },
      image: { kind: 'permit', name: '허가서(가린 사진).jpg', sha256: input.maskedImage.sha256, masked: true, dataUrl: input.maskedImage.dataUrl },
    });
    this.emit('permit');
    return { ok: true, permitKey: pk, permitNoMasked: masked, vesselKey: v.key, existingLines: 0, allocated: money(0), totalFace: money(total) };
  }
  async registerNote(input: NoteInput): Promise<TxResult> {
    const r = await this.registerNote0(input);
    if (!r.ok) this.c.rejectedRegistrations++;
    return r;
  }
  private registerNote0(input: NoteInput): Promise<TxResult> {
    return this.write(() => this.c.registerNote(this.roleId, {
      permitKey: input.permitKey, line: input.line ?? this.c.notes.filter((n) => n.permitKey === input.permitKey).reduce((m, n) => Math.max(m, n.line), 0) + 1, debtorName: input.debtorName, face: usdToMicro(input.faceUsd), dueDays: input.dueDays,
      recipient: input.recipient, invoiceNo: input.invoiceNo, deliveryTs: input.deliveryTs,
    }));
  }
  attachFile(fp: string, file: FileInput): Promise<TxResult> {
    return this.write(() => this.c.attachFile(this.roleId, fp, { kind: file.kind, name: file.name, sha256: file.sha256 ?? hex64(file.name + (file.dataUrl ?? '')), dataUrl: file.dataUrl }), fp);
  }
  act(fp: string, path: NoteActionPath, body: Record<string, unknown> = {}): Promise<TxResult> {
    if (path === 'repay') {
      const amt = usdToMicro(Number(body.amountUsd ?? 0));
      const chg = usdToMicro(Number(body.bankChargeUsd ?? 0));
      return this.write(() => this.c.repay(this.roleId, fp, amt, Number(body.paidOn ?? this.c.now()), chg), fp);
    }
    if (path === 'verify' && body.review && typeof body.review === 'object') return this.verifyWithReview(fp, body.review as ReviewInput);
    if (isExtPath(path)) {
      return Promise.resolve(this.offFail('FeatureOff', '오프라인 모의에서는 7회차 추가 설정의 명령을 흉내 내지 않습니다.', '실제 서버(HJ_CONFIG_EXT)로 보세요.'));
    }
    return this.write(() => this.c.run(PATH_TO_ACTION[path], this.roleId, fp, body), fp);
  }

  // ───────── 심사(체인 밖, 서버 review.ts 와 같은 규칙) ─────────
  private permitMatch(pk: string, permitNo: string, vesselId: string): PermitCheckResult {
    const raw = vesselId.trim();
    // 합성선은 SYN-S-02 · S-02 · 합성선 S-02 어느 것으로 넣어도 같은 배로 본다. 모르는 값은 그대로 쓴다(실무 IMO)
    const v = this.c.vessel(raw) ?? this.c.vessel(raw.replace(/^SYN-/i, '')) ?? this.c.vessel(raw.replace(/^합성선\s*/, ''));
    const used = v ? 'SYN-' + v.label : raw;
    const computed = hex64('PERMIT|' + permitNo.trim().toUpperCase() + '|' + (v ? v.label : raw));
    const match = computed === pk;
    return {
      match, computed, expected: pk, vesselIdUsed: used,
      note: match ? '다시 만든 허가 지문이 채권의 허가 지문과 같습니다.' : '다시 만든 허가 지문이 채권의 허가 지문과 다릅니다. 업체가 다른 지문을 적어 냈거나 원본 값이 다릅니다. 서명하지 않습니다.',
    };
  }
  private checksOf(b: Partial<ReviewInput>): ReviewChecks {
    return { q2: b.q2 === true, q3: b.q3 === true, q5: b.q5 === true, q7: b.q7 === true, ext: b.ext === true, ...(b.notice !== undefined ? { notice: !!b.notice } : {}), ...(b.account !== undefined ? { account: !!b.account } : {}) };
  }
  private reviewer(): string | null {
    const r = this.c.role(this.roleId);
    return r && r.kind === 'attestor' && (r.attestorIndex === 1 || r.attestorIndex === 2) ? null : '점검표와 보완 요청은 심사 담당(자리 1, 2)이 합니다.';
  }
  private offFail(code: string, message: string, hint?: string): { ok: false; error: { code: string; message: string; hint?: string } } {
    return { ok: false, error: { code, message, ...(hint ? { hint } : {}) } };
  }
  async permitCheck(fp: string, body: { permitNo: string; vesselId: string }): Promise<PermitCheckResult> {
    await sleep(120);
    const n = this.c.note(fp);
    if (!n) throw new ApiFailure({ code: 'NoteNotFound', message: '그런 채권이 없습니다.' }, 404);
    if (!body.permitNo?.trim() || !body.vesselId?.trim()) throw new ApiFailure({ code: 'BadInput', message: '원본 허가번호와 선박 번호를 넣으세요.' }, 400);
    return this.permitMatch(n.permitKey, body.permitNo, body.vesselId);
  }
  private checksText(c: ReviewChecks, m: boolean | null) {
    const L: [keyof ReviewChecks, string][] = [['q2', '②'], ['q3', '③'], ['q5', '⑤'], ['q7', '⑦'], ['ext', '외부 양도']];
    const done = L.filter(([k]) => c[k]).map(([, l]) => l); const miss = L.filter(([k]) => !c[k]).map(([, l]) => l);
    return `${done.length ? '확인 ' + done.join(', ') : '확인 없음'}${miss.length ? ', 미확인 ' + miss.join(', ') : ''}${m === null ? '' : m ? ', 허가 지문 같음' : ', 허가 지문 다름'}`;
  }
  private async verifyWithReview(fp: string, rv: ReviewInput): Promise<TxResult> {
    const who = this.roleId;
    const n = this.c.note(fp);
    if (n && (rv.permitNo || rv.vesselId)) {
      const m = this.permitMatch(n.permitKey, rv.permitNo ?? '', rv.vesselId ?? '');
      if (!m.match) { await sleep(200); return this.offFail('PermitFingerprintMismatch', '다시 만든 허가 지문이 채권의 허가 지문과 다릅니다. 서명을 보내지 않았습니다(체인 밖 규칙).', '원본 허가번호와 선박 번호를 다시 보세요. 같다면 업체에 보완을 요청합니다.'); }
    }
    if (n && this.c.openSupplements(fp) > 0) { await sleep(200); return this.offFail('SupplementOpen', '보완 요청이 열려 있습니다. 업체가 다시 낼 때까지 서명하지 않습니다(체인 밖 규칙).', '채권 화면에서 업체의 회신을 기다리세요.'); }
    const empty = n && !n.debtorKey;
    return this.write(() => {
      const r = this.c.run('verifyDocument', who, fp, {});
      if (r.ok && n) {
        if (empty || rv.demoReject) { const last = n.timeline[n.timeline.length - 1]; if (last) last.label += ', 발주 회사 칸 비움: 거절을 보이려는 서명(실무에서는 서명하지 않음)'; }
        const c = this.checksOf(rv);
        const m = rv.permitNo || rv.vesselId ? true : null;
        const rec = this.c.saveReview(fp, who, c, m, rv.memo);
        this.c.offLog(n, who, 'review_checks', `점검표 저장(체인 밖, 자리 ${rec.seat}): ${this.checksText(c, rec.permitMatch)}`);
      }
      return r;
    }, fp, who);
  }
  saveReview(fp: string, body: ReviewInput): Promise<TxResult> {
    return this.write(() => {
      const bad = this.reviewer(); if (bad) return this.offFail('RoleNotAllowed', bad, '화면 위에서 심사 담당 역할로 바꾸세요.');
      const n = this.c.note(fp); if (!n) return this.offFail('NoteNotFound', '그런 채권이 없습니다.');
      const c = this.checksOf(body);
      const m = body.permitNo || body.vesselId ? this.permitMatch(n.permitKey, body.permitNo ?? '', body.vesselId ?? '').match : null;
      const rec = this.c.saveReview(fp, this.roleId, c, m, body.memo);
      this.c.offLog(n, this.roleId, 'review_checks', `점검표 저장(체인 밖, 자리 ${rec.seat}): ${this.checksText(c, rec.permitMatch)}`);
      return { ok: true, tx: '', fp };
    }, fp);
  }
  requestSupplement(fp: string, body: SupplementInput): Promise<TxResult> {
    return this.write(() => {
      const bad = this.reviewer(); if (bad) return this.offFail('RoleNotAllowed', bad, '화면 위에서 심사 담당 역할로 바꾸세요.');
      const n = this.c.note(fp); if (!n) return this.offFail('NoteNotFound', '그런 채권이 없습니다.');
      if (n.status !== 'registered') return this.offFail('BadStatus', '등록 상태(선지급 전)의 채권에만 보완을 요청합니다.');
      const reason = String(body.reason ?? '').trim().replace(/\s+/g, ' ');
      if (!reason) return this.offFail('BadInput', '사유를 적으세요(무엇이 원본과 맞지 않는지).');
      if (reason.length > 300) return this.offFail('BadInput', '사유는 300자까지입니다.');
      const doc: SupplementDoc = (Object.keys(DOC_LABEL) as SupplementDoc[]).includes(body.doc) ? body.doc : 'other';
      const me = this.c.role(this.roleId)!;
      this.c.supplements.push({ id: ++this.c.supSeq, fp, doc, reason, by: me.id, byLabel: me.short, ts: this.c.now(), status: 'open' });
      this.c.offLog(n, this.roleId, 'supplement_request', `보완 요청(체인 밖): ${DOC_LABEL[doc]} — ${reason}`);
      return { ok: true, tx: '', fp };
    }, fp);
  }
  answerSupplement(fp: string, id: number, answer: string): Promise<TxResult> {
    return this.write(() => {
      const n = this.c.note(fp); if (!n) return this.offFail('NoteNotFound', '그런 채권이 없습니다.');
      if (this.roleId !== n.supplier) return this.offFail('RoleNotAllowed', '보완 회신은 이 채권을 올린 업체가 합니다.', '화면 위에서 그 업체 역할로 바꾸세요.');
      const s = this.c.supplements.find((x) => x.id === id && x.fp === fp);
      if (!s) return this.offFail('SupplementNotFound', '그런 보완 요청이 없습니다.');
      if (s.status !== 'open') return this.offFail('AlreadyAnswered', '이미 회신한 보완 요청입니다.');
      const a = String(answer ?? '').trim().replace(/\s+/g, ' ') || '고쳐서 다시 냈습니다';
      Object.assign(s, { status: 'answered', answer: a, answeredTs: this.c.now(), answeredBy: this.roleId });
      this.c.offLog(n, this.roleId, 'supplement_answer', `보완 회신(체인 밖): ${DOC_LABEL[s.doc]} — ${a}`);
      return { ok: true, tx: '', fp };
    }, fp);
  }
  reviewMetrics(): Promise<ReviewMetrics> {
    return this.read(() => {
      const c = this.c;
      const byDoc: Record<string, number> = {};
      for (const x of c.supplements) byDoc[DOC_LABEL[x.doc]] = (byDoc[DOC_LABEL[x.doc]] ?? 0) + 1;
      const notes = c.notes.filter((n) => n.status !== 'cancelled');
      let before = 0, purchaseHold = 0, supplementOpen = 0;
      const prep: number[] = [];
      for (const n of notes) {
        const v = n.timeline.filter((t) => t.action === 'verifyDocument' && t.ok);
        if (v.length >= P.threshold && v[P.threshold - 1].ts <= n.dueTs) before++;
        const pm = c.permit(n.permitKey); const rc = n.timeline.find((t) => t.action === 'attachReceipt' && t.ok);
        if (pm && rc && rc.ts >= pm.createdTs) prep.push(rc.ts - pm.createdTs);
        if (n.status === 'registered') {
          const h = c.reviewView(n).hold;
          if (h.code === 'PurchaseHold' && n.docVotes.length >= P.threshold) purchaseHold++;
          if (h.code === 'SupplementOpen') supplementOpen++;
        }
      }
      prep.sort((a, b) => a - b);
      return {
        supplements: { total: c.supplements.length, open: c.supplements.filter((x) => x.status === 'open').length, answered: c.supplements.filter((x) => x.status === 'answered').length, byDoc },
        notes: { registered: notes.length, reviewedBeforeDue: before, reviewedRatio: notes.length ? before / notes.length : null },
        holds: { purchaseHold, supplementOpen },
        prepSeconds: { median: prep.length ? prep[Math.floor(prep.length / 2)] : null, count: prep.length, note: '허가서 저장부터 인수증 첨부까지 체인 시각으로 잰 값입니다. 업체가 칸을 채우는 입력 시간은 재지 않았습니다(시간 기록 도구는 설계).' },
      };
    });
  }

  // ───────── 은행 내역 대조(tools/reconcile.py의 규칙을 줄여 옮김) ─────────
  async bankStatements(csv: string): Promise<BankStatementResult> {
    await sleep(350);
    const c = this.c; const now = c.now();
    const rows = parseCsv(csv);
    if (!rows.length) throw new ApiFailure({ code: 'BadCsv', message: '은행 내역에서 줄을 읽지 못했습니다', hint: '첫 줄은 칸 이름(paid_on, remitter, amount, memo)이어야 합니다.' });
    const pick = (r: Record<string, string>, ...ks: string[]) => { for (const k of ks) if (r[k] !== undefined) return r[k]; return ''; };
    const lines: BankLine[] = rows.map((r, i) => {
      const amt = Number(pick(r, 'amount', '금액', 'Amount').replace(/[,$\s]/g, ''));
      return { row: i + 2, date: pick(r, 'paid_on', '입금일', 'date', 'Date'), amount: money(usdToMicro(isNaN(amt) ? 0 : amt)), remitter: pick(r, 'remitter', '송금인', 'Remitter'), ref: pick(r, 'memo', '적요', 'ref', 'Memo') };
    });
    const used = new Set<string>();
    const open = c.notes.filter((n) => c.isOpenAdvance(n));
    const proposals: MatchProposal[] = lines.map((l) => {
      const paidOn = this.parsePaidOn(l.date, now);
      const remitRef = hex64('REMIT|' + l.date + '|' + l.remitter + '|' + l.amount.micro + '|' + l.ref);
      const base = { row: l.row, amount: l.amount, paidOn, remitRef, bankCharge: money(0), date: l.date, remitter: l.remitter, memo: l.ref };
      const rk = c.aliases[normName(l.remitter)] ?? c.debtorKeyFor(l.remitter);
      const memo = l.ref.replace(/[\s-]/g, '').toUpperCase();
      const byMemo = open.filter((n) => memo.includes(n.invoiceNo.replace(/[\s-]/g, '').toUpperCase()) && !used.has(n.fp));
      const amt = Number(l.amount.micro);
      // 돈 보낸 회사가 계약상 채무자와 다르면 줄 이름에 "지급 대리인 확인"을 붙인다(G-044, 체인 밖)
      const judge = (n: MNote, how: string): MatchProposal => { const p = judge0(n, how); return { ...p, label: p.label + c.rec.payerHint(n, l.remitter) }; };
      const judge0 = (n: MNote, how: string): MatchProposal => {
        const rem = n.face - n.repaid; const allow = R.bankChargeAllowMicro(n.face, P.bankChargeMax);
        used.add(n.fp);
        const info = { noteLabel: `${c.vessel(n.vesselKey)?.name ?? '배'}, 송장 ${n.line}`, invoiceNo: n.invoiceNo, remaining: money(rem) };
        if (amt === rem) return { ...base, ...info, fp: n.fp, label: how, confidence: 'exact' };
        if (amt < rem && rem - amt <= allow) return { ...base, ...info, fp: n.fp, label: '은행 수수료 허용폭 안', bankCharge: money(rem - amt), confidence: 'charge', why: `모자란 $${((rem - amt) / 1e6).toLocaleString('en-US')}를 중개 은행 수수료로 봅니다(허용폭 $${(allow / 1e6).toLocaleString('en-US')})` };
        return { ...base, ...info, fp: n.fp, label: amt < rem ? `금액 다름(일부 입금, 남은 액면 $${((rem - amt) / 1e6).toLocaleString('en-US')})` : '금액 다름(액면 초과)', confidence: 'manual', why: '사람이 확인한 뒤 넣습니다. 일부 입금이면 상환으로 넣고 채권은 열린 채로 둡니다' };
      };
      if (byMemo.length === 1) {
        const n = byMemo[0];
        if (n.debtorKey !== rk) { used.add(n.fp); return { ...base, fp: null, label: `못 찾음(적요의 송장 ${n.invoiceNo}의 채무자와 송금인이 다름)`, confidence: 'none' }; }
        return judge(n, '금액, 송장번호 일치(확인 필요)');
      }
      const same = open.filter((n) => n.debtorKey === rk && !used.has(n.fp));
      const cand = same.filter((n) => { const rem = n.face - n.repaid; return amt === rem || (amt < rem && rem - amt <= R.bankChargeAllowMicro(n.face, P.bankChargeMax)); });
      if (cand.length === 1) return judge(cand[0], '금액만 일치(송장번호 없음, 확인 필요)');
      return { ...base, fp: null, label: same.length ? '못 찾음(같은 채무자의 송장이 여럿이거나 금액이 맞지 않음)' : '못 찾음(송금인이 확인된 채무자가 아님)', confidence: 'none' };
    });
    return { lines, proposals, allowance: { maxUsd: P.bankChargeMax / 1e6, bps: 50 } };
  }
  private parsePaidOn(s: string, now: number): number {
    const t = s.trim();
    if (/^\d{9,11}$/.test(t)) return Number(t);
    const d = new Date(t.length <= 10 ? t + 'T23:59:59' : t);
    if (isNaN(d.getTime())) return now;
    return Math.min(now, Math.floor(d.getTime() / 1000) + this.c.offset);
  }
  async bankApply(items: MatchProposal[]): Promise<BankApplyResult> {
    const out: BankApplyResult = [];
    const who = this.roleId;
    for (const it of items) {
      if (!it.fp) { out.push({ row: it.row, fp: null, result: { ok: false, error: { code: 'NoMatch', message: '맞춘 채권이 없어 넣지 않았습니다' } } }); continue; }
      const r = await this.write(() => this.c.repay(this.roleId, it.fp!, Number(it.amount.micro), it.paidOn, Number(it.bankCharge.micro)), it.fp, who);
      out.push({ row: it.row, fp: it.fp, result: r });
    }
    return out;
  }

  // ───────── 배·채무자 ─────────
  vessels() { return this.read(() => this.c.vessels.map((v) => this.vesselView(v))); }
  vessel(key: string) {
    return this.read(() => {
      const v = this.c.vessel(key);
      if (!v) throw new ApiFailure({ code: 'NotFound', message: '이 선박 지문의 계정이 없습니다.', hint: '이 배에는 아직 기록이 없습니다. 첫 거래는 500점(B등급)에서 시작합니다.' }, 404);
      return this.vesselView(v);
    });
  }
  attestScreening(key: string, body: { sanctionListed: boolean }): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const v = c.vessel(key); const slot = c.attestorSlot(this.roleId);
      if (!v) return fail('AccountMismatch');
      if (slot === null) return fail('NotAttestor');
      if (v.screeningVotes.includes(slot)) return fail('BadStatus', `이미 서명했습니다(자리 ${slot}).`);
      v.screeningVotes = [...v.screeningVotes, slot].sort();
      if (v.screeningVotes.length >= P.threshold) { v.screenedAsOf = c.now(); v.sanctionListed = body.sanctionListed; v.screeningVotes = []; }
      return { ok: true, tx: this.sig() };
    });
  }
  attestPortCall(key: string, body: { arrival: number }): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const v = c.vessel(key); const slot = c.attestorSlot(this.roleId);
      if (!v) return fail('AccountMismatch');
      if (slot === null) return fail('NotAttestor');
      const call = v.calls.find((x) => x.arrival === body.arrival);
      if (!call) return fail('BadArrivalOrder', '그 입항 시각의 기항이 없습니다.');
      if (call.confirmed) return fail('BadArrivalOrder', '이미 확정된 기항입니다. 같은 정박을 두 번 세지 않습니다.');
      if (call.votes.includes(slot)) return fail('BadStatus', `이미 서명했습니다(자리 ${slot}).`);
      call.votes = [...call.votes, slot].sort();
      if (call.votes.length >= P.threshold && call.votes.includes(0)) { call.confirmed = true; call.departure = call.departure ?? null; this.x.callConfirmed(v, call); }
      return { ok: true, tx: this.sig() };
    });
  }
  private sig() { return hex64('sig' + Math.random()).slice(0, 44) + hex64('s' + Date.now()).slice(0, 44); }
  debtors() { return this.read(() => this.c.groups.map((g) => this.debtorView(g.key))); }
  debtor(key: string) {
    return this.read(() => {
      if (!this.c.group(key)) throw new ApiFailure({ code: 'NotFound', message: '이 채무자 지문의 기록이 없습니다.' }, 404);
      return this.debtorView(key);
    });
  }

  // ───────── 풀 ─────────
  poolMove(kind: PoolMoveKind, body: { amountUsd?: number; shares?: string }): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const r = c.role(this.roleId); const p = c.pool;
      const senior = kind === 'deposit' || kind === 'withdraw';
      if (!r || r.kind !== (senior ? 'investor' : 'junior')) return fail('WrongRole', senior ? '선순위 예치, 환매는 투자자 역할로 합니다.' : '후순위 예치, 환매는 후순위 역할로 합니다.');
      if (!r.active) return fail('MemberInactive');
      if (!r.investorApproved) return fail('AccountFrozen');
      if (kind === 'deposit' || kind === 'junior-deposit') {
        if (p.paused) return fail('Paused');
        const amt = usdToMicro(body.amountUsd ?? 0);
        if (!(amt > 0)) return fail('ZeroAmount');
        if (amt > r.usd) return { ok: false, error: { code: 'InsufficientFunds', message: '달러 토큰 잔액이 모자랍니다', hint: `지금 잔액은 $${(r.usd / 1e6).toLocaleString('en-US')}입니다.` } };
        r.usd -= amt;
        if (kind === 'deposit') {
          const nav = c.navFull(); const sh = p.seniorSharesTotal && nav ? Math.floor((amt * p.seniorSharesTotal) / nav) : amt;
          p.poolCash += amt; p.seniorSharesTotal += sh; r.seniorShares += sh;
        } else {
          if (p.juniorSharesTotal > 0 && p.juniorCash === 0) return fail('JuniorWipedOut');
          const sh = p.juniorSharesTotal && p.juniorCash ? Math.floor((amt * p.juniorSharesTotal) / p.juniorCash) : amt;
          p.juniorCash += amt; p.juniorSharesTotal += sh; r.juniorShares += sh; this.x.junior('dep', amt);
        }
        return { ok: true, tx: this.sig() };
      }
      const sh = Math.floor(Number(body.shares ?? 0));
      if (!(sh > 0)) return fail('ZeroAmount');
      if (kind === 'withdraw') {
        if (sh > r.seniorShares) return fail('Overpayment', '가진 지분보다 많이 환매할 수 없습니다.');
        const amt = Math.floor((sh * c.navWithdraw()) / p.seniorSharesTotal);
        if (amt > p.poolCash) return fail('InsufficientLiquidity', `지금 풀 현금은 $${(p.poolCash / 1e6).toLocaleString('en-US')}입니다.`);
        p.poolCash -= amt; p.seniorSharesTotal -= sh; r.seniorShares -= sh; r.usd += amt;
      } else {
        if (sh > r.juniorShares) return fail('Overpayment', '가진 지분보다 많이 환매할 수 없습니다.');
        const amt = Math.floor((sh * p.juniorCash) / p.juniorSharesTotal);
        if (p.juniorCash - amt < R.mulBps(c.outstanding(), P.juniorMinBps)) return fail('JuniorLocked', `미상환 원금의 ${P.juniorMinBps / 100}%($${(R.mulBps(c.outstanding(), P.juniorMinBps) / 1e6).toLocaleString('en-US')})는 남아야 합니다.`);
        p.juniorCash -= amt; p.juniorSharesTotal -= sh; r.juniorShares -= sh; r.usd += amt; this.x.junior('wd', amt);
      }
      return { ok: true, tx: this.sig() };
    });
  }
  releaseReserve(pubkey: string): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const me = c.role(this.roleId);
      if (!me || me.kind !== 'admin') return fail('Unauthorized');
      const s = c.roles.find((r) => r.pubkey === pubkey || r.id === pubkey);
      if (!s) return fail('AccountMismatch');
      const open = c.notes.filter((n) => n.supplier === s.id && (c.isOpenAdvance(n) || n.status === 'registered' || n.status === 'disputed'));
      if (open.length) return fail('ReserveLocked', `열린 채권 ${open.length}건이 남아 있습니다.`);
      const bal = c.supplierReserve(s.id);
      if (bal <= 0) return fail('NothingToRelease');
      c.pool.supplierReserve[s.id] = 0; s.usd += bal;
      return { ok: true, tx: this.sig() };
    });
  }
  members(op: MemberOp): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const me = c.role(this.roleId);
      if (!me || me.kind !== 'admin') return fail('Unauthorized');
      const r = c.role(op.roleId);
      if (!r) return fail('AccountMismatch');
      if (op.op === 'setActive') r.active = op.active;
      else if (op.op === 'setInvestorApproved') r.investorApproved = op.approved;
      else r.active = true;
      return { ok: true, tx: this.sig() };
    });
  }
  addMember(input: { wallet: string; roleId: string }): Promise<TxResult> {
    return this.write(() => {
      const c = this.c; const me = c.role(this.roleId);
      if (!me || me.kind !== 'admin') return fail('Unauthorized');
      const wallet = String(input.wallet ?? '').trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return { ok: false, error: { code: 'BadInput', message: '지갑 공개 키가 이상합니다.', hint: 'base58 공개 키(32~44자)를 넣으세요.' } };
      const seat = c.role(input.roleId);
      if (!seat || !['supplier', 'investor', 'junior'].includes(seat.kind)) return { ok: false, error: { code: 'BadInput', message: '업체, 투자자, 후순위 자리로만 등록합니다.' } };
      if (c.roles.some((r) => r.pubkey === wallet) || c.walletMembers.some((m) => m.pubkey === wallet)) {
        return { ok: false, error: { code: 'BadInput', message: '이미 회원인 지갑입니다.', hint: '회원 계정은 지갑마다 하나입니다.' } };
      }
      c.walletMembers.push({ pubkey: wallet, roleId: seat.id, label: `${seat.label.replace(/\(합성[^)]*\)/, '')}, 지갑 ${wallet.slice(0, 4)}…`, active: true });
      return { ok: true, tx: this.sig() };
    });
  }
  walletMembers() {
    return this.read(() => this.c.walletMembers.map((m) => ({ ...m, onChain: true })));
  }
  pause(paused: boolean): Promise<TxResult> {
    return this.write(() => {
      const me = this.c.role(this.roleId);
      if (!me || me.kind !== 'admin') return fail('Unauthorized');
      this.c.pool.paused = paused;
      return { ok: true, tx: this.sig() };
    });
  }
  async form7(supplierPubkey: string) {
    await sleep(200);
    const c = this.c;
    const s = c.roles.find((r) => r.pubkey === supplierPubkey || r.id === supplierPubkey);
    if (!s) throw new ApiFailure({ code: 'NotFound', message: '업체를 찾지 못했습니다.' }, 404);
    const rows = c.permits.filter((p) => p.supplier === s.id).sort((a, b) => a.createdTs - b.createdTs);
    const head = ['순번', '적재 허가 일자', '적재허가서 신청번호', 'KRW(원)', 'USD($)', '원본 위치'];
    const today = new Date();
    const date = (ts: number) => { const d = new Date(today.getTime() - (c.now() - ts) / D * 86400_000); return d.toISOString().slice(0, 10); };
    const pdate = (p: (typeof rows)[number]) => { const d = (p.fields as { permitDate?: string }).permitDate; return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : date(p.createdTs); };
    const body = rows.map((p, i) => [String(i + 1), pdate(p), p.permitNo, String(Math.round((p.totalFace / 1e6) * 1400)), (p.totalFace / 1e6).toFixed(2), `업체 보관 폴더/${p.permitNo}.jpg 1쪽`]);
    const note = ['선용품 선적 실적 확인서(양식 7) 초안, 업체가 스스로 만든 정리본이며 부산항만공사의 확인, 인증이 아니다, 원본 적재허가서를 붙인다, 시연 환율 1 USD = 1400 KRW(합성, 오프라인 모의)'];
    const csv = [head, ...body, [], note].map((r) => r.map((x) => /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x).join(',')).join('\n') + '\n';
    return { filename: `form7-${s.id}-합성.csv`, csv };
  }
  subscribe(cb: (ev: { type: string; fp?: string }) => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  demoScene() { return this.read(() => sceneView(this.c)); }
  /** 모의에서는 장면이 처음 자료에 들어 있다. fresh 면 처음 자료로 돌아가고, 없으면 지금 시각 기준으로 세운다 */
  async demoScenePrepare(opts: { fresh?: boolean } = {}) {
    if (opts.fresh) await this.demoReset();
    else { await sleep(300); buildScene(this.c); this.emit('changed'); }
    return sceneView(this.c);
  }
  async demoReset() {
    await sleep(200);
    this.c = new MockChain(); seed(this.c); this.seededImages.clear();
    (window as unknown as { __hangjeokMock: { chain: MockChain } }).__hangjeokMock.chain = this.c;
    this.x = new MockExtra(this.c, (t) => this.emit(t)); (window as unknown as { __hangjeokMock: { extra: MockExtra } }).__hangjeokMock.extra = this.x;
    this.emit('reset');
    return { ok: true };
  }
}

