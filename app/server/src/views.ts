// 체인 계정 + 체인 밖 기록 → 화면이 쓰는 모양(app/shared/types.ts).
// actions·quote 는 프로그램과 같은 조건을 읽기 전용으로 계산한다(화면에 미리 보이려고). 규칙의 원본은 프로그램이다.
import { PublicKey } from '@solana/web3.js';
import {
  EVIDENCE, HINTS, ST, advanceBps, apiErrorFor, bankChargeAllow, bits, callsWithin, isZero, lockedIncomeAt, mulBps, score as scoreOf, tier,
  type Config, type Group, type Note, type Vessel,
} from '@hangjeok/lib';
import {
  STATUS_CODE, type ActionId, type ActionState, type DebtorX, type FileRef, type Grade, type Money, type NoteDetail, type NoteX,
  type PermitFields, type PoolView, type PortCallView, type Quote, type QuoteQuery, type Recipient, type RoleX, type TimelineItem, type VesselX,
  type DebtorS3, type PortCallX, type VesselS3,
} from '../../shared/types.ts';
import { hex, pairOf, type Snapshot } from './chain.ts';
import type { Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import type { AuditRow, VesselRow } from './store.ts';
import { reviewFor, reviewView } from './review.ts';
import { consentGate } from './records.ts';

export const money = (micro: bigint | number | string): Money => {
  const m = BigInt(micro);
  return { micro: m.toString(), usd: Number(m) / 1e6 };
};
const hexOrNull = (b: Buffer) => (isZero(b) ? null : hex(b));
const FLAG_NAMES = ['미확인', '우선특권 인정 선적국', '그 밖의 선적국'];
const START = scoreOf({ onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 });

export const groupScore = (g?: Group) => (g ? scoreOf(g) : START);
// G-024: 프로그램과 같이 아직 잠긴 선순위 수익을 뺀다(끈 설정이면 잠김이 없어 그대로). 시각은 서버 시계로 본다(검증기 시각과 몇 초 다를 수 있다)
export const navFull = (c: Config) => {
  const gross = c.poolCash + c.outstandingPrincipal;
  const locked = lockedIncomeAt(c, BigInt(Math.floor(Date.now() / 1000)));
  return gross > locked ? gross - locked : 0n;
};
export const navExit = (c: Config) => { const n = navFull(c); return n > c.impairedPrincipal ? n - c.impairedPrincipal : 0n; };
export const debtorGroup = (n: Note, v?: Vessel): Buffer => (n.debtorConfirmed && !isZero(n.debtorKey) ? n.debtorKey : v?.confirmedGroup ?? Buffer.alloc(32));

// ───────────── 선지급 조건(프로그램 advance 와 같은 순서) ─────────────
export type Check = { ok: boolean; code?: string; message?: string; bps?: number; amount?: bigint; fee?: number; grade?: Grade; score?: number };

function stop(code: string, message?: string): Check {
  const e = apiErrorFor(code);
  return { ok: false, code, message: message ?? e.message };
}

/** 선지급 화면·actions 용. supplierActive 는 업체 회원이 켜져 있는가 */
export function advanceCheck(s: Snapshot, n: Note, opts: { ignoreStatus?: boolean } = {}): Check {
  const c = s.config;
  if (!c) return stop('NotReady', '설정 계정이 없습니다.');
  const now = s.now;
  if (c.paused) return stop('Paused');
  const m = s.members.get(n.supplier.toBase58());
  if (!m?.active) return stop('MemberInactive');
  if (!opts.ignoreStatus && n.status !== ST.REGISTERED) return stop('BadStatus', '등록 상태의 채권만 선지급합니다.');
  if (n.evidence === EVIDENCE.NONE) return stop('NoEvidence');
  if (now > Number(n.dueTs)) return stop('BadStatus', '만기가 지난 채권은 선지급하지 않습니다.');
  const v = s.vessels.get(hex(n.vesselKey));
  if (!v) return stop('AccountMismatch', '배 계정이 없습니다.');
  const sc = screeningCheck(c, v, now);
  if (sc) return sc;
  if (callsWithin(v.recentArrivals, now, c.recurrenceWindow) < c.minCallsForAdvance) return stop('VesselNotRecurring');
  const gk = debtorGroup(n, v);
  const known = !isZero(gk);
  const confirmed = n.debtorConfirmed && !isZero(n.debtorKey);
  if (c.requireConfirmedDebtor && !confirmed) return stop('DebtorNotConfirmed');
  if (known && (pairOf(s, n.supplier, gk)?.closedPaid ?? 0) < c.minPaidDealsBeforeAdvance) return stop('FirstDealNotClosed');
  const g = known ? s.groups.get(hex(gk)) : undefined;
  const sc2 = known ? groupScore(g) : v.score;
  const t = tier(sc2);
  const extra = (n.ownerOrdered ? 0 : c.ownerHaircutBps) + (v.flagTier === 1 ? 0 : c.flagHaircutBps) + (confirmed ? 0 : c.unknownDebtorHaircutBps);
  const ev = c.requireConfirmedDebtor ? Math.min(n.evidence, EVIDENCE.DOC) : n.evidence;
  const bps = advanceBps(t, ev, c.docOnlyHaircutBps, extra);
  if (bps === null) return { ...stop(known ? 'DebtorNotEligible' : 'VesselNotEligible'), grade: t, score: sc2 };
  const amount = mulBps(n.face, bps);
  const base = { bps, amount, fee: c.feeTierBps[{ A: 0, B: 1, C: 2, D: 3 }[t]], grade: t, score: sc2 };
  const capCheck = capsCheck(s, c, amount, v.outstanding, n.supplier, g?.outstanding ?? 0n);
  if (capCheck) return { ...capCheck, ...base, ok: false };
  return { ok: true, ...base };
}

function screeningCheck(c: Config, v: Vessel, now: number): Check | null {
  if (bits(v.screenVotes).length < c.threshold || now - Number(v.screenedAsOf) > c.screeningMaxAge) return stop('ScreeningStale');
  if (v.sanctionListed) return stop('VesselSanctioned');
  return null;
}

function capsCheck(s: Snapshot, c: Config, amount: bigint, vesselOut: bigint, supplier: PublicKey | null, groupOut: bigint): Check | null {
  if (amount === 0n) return stop('ZeroAmount');
  if (amount > c.poolCash) return stop('InsufficientLiquidity');
  const nav = navFull(c);
  if (vesselOut + amount > mulBps(nav, c.vesselCapBps)) return stop('VesselCapExceeded');
  const supOut = supplier ? s.sres.get(supplier.toBase58())?.outstanding ?? 0n : 0n;
  if (supOut + amount > mulBps(nav, c.supplierCapBps)) return stop('SupplierCapExceeded');
  if (groupOut + amount > mulBps(nav, c.groupCapBps)) return stop('GroupCapExceeded');
  if (c.juniorCash < mulBps(c.outstandingPrincipal + amount, c.juniorMinBps)) return stop('JuniorBelowMinimum');
  return null;
}

// ───────────── 행동 예측 ─────────────
const LABELS: Record<ActionId, string> = {
  attachReceipt: '인수증 붙이기', countersign: '선장 서명 받기', verifyDocument: '서류 대조 서명', advance: '선지급 실행',
  recordPayment: '수금 신고', attestPaid: '입금 확인 서명', repay: '상환 반영', markOverdue: '연체 표시', openDispute: '분쟁 제기',
  resolveDispute: '분쟁 판정', cancelUnadvanced: '선지급 전 취소', dismissDispute: '분쟁 기각(선지급 전)', settleShort: '감액 종결', writeOff: '상각',
};
const act = (id: ActionId, enabled: boolean, why?: { code?: string; message?: string; hint?: string }, label?: string): ActionState => ({
  id, label: label ?? LABELS[id], enabled,
  ...(enabled ? {} : { reason: why?.message, code: why?.code, hint: why?.hint ?? (why?.code ? HINTS[why.code] : undefined) }),
});
const why = (code: string, message?: string) => ({ code, message: message ?? apiErrorFor(code).message });

/**
 * 고른 역할이 이 채권에서 지금 부를 수 있는 행동. 상태 조건이 맞지 않는 행동은 빼고, 다른 까닭으로 막힌 행동은 이유와 함께 넣는다.
 * 선지급한 채권은 만기+유예 뒤 반영 기간 안에 남이 부르면 연체 원금에만 들어가고 상태는 '선지급됨'으로 남는다(impaired=true).
 */
export function actionsFor(ctx: Ctx, s: Snapshot, n: Note, roleId: RoleId): ActionState[] {
  const c = s.config;
  if (!c) return [];
  const def = ctx.role(roleId);
  const me = ctx.pubkey(roleId);
  const out: ActionState[] = [];
  const now = s.now;
  const st = n.status;
  const isOwner = def.kind === 'supplier' && n.supplier.equals(me);
  const isAdmin = def.kind === 'admin';
  const isOperator = def.kind === 'operator';
  const seat = def.kind === 'attestor' || isOperator ? def.attestorIndex! : -1;
  const isReviewer = seat === 1 || seat === 2;
  const mine = (votes: number) => seat >= 0 && ((votes >> seat) & 1) === 1;
  const confirmed = n.debtorConfirmed && !isZero(n.debtorKey);
  const overdueAt = Number(n.dueTs) + c.grace;

  if (isOwner && st === ST.REGISTERED) {
    out.push(act('attachReceipt', true, undefined, isZero(n.receiptHash) ? '인수증 붙이기' : '인수증 바꾸기(대조 서명이 지워짐)'));
  }
  if (isOwner && n.advance === 0n && (st === ST.REGISTERED || st === ST.OVERDUE)) {
    const ok = !c.requireConfirmedDebtor || confirmed;
    out.push(act('recordPayment', ok, ok ? undefined : why('DebtorNotConfirmed', '심사 담당 두 사람이 서류를 대조하기 전에는 수금 신고를 받지 않습니다.')));
  }
  if ((isReviewer || isAdmin || isOperator) && st === ST.REGISTERED && n.evidence < EVIDENCE.MASTER) {
    const call = s.calls.find((pc) => pc.vkey.equals(n.vesselKey) && pc.arrival === BigInt(ctx.store.note(hex(n.fingerprint))?.arrival ?? -1));
    const left = call ? Number(call.arrival) + c.maxStay - now : -1;
    const departed = call && call.departure !== 0n && bits(call.departureVotes).length >= c.threshold && (call.departureVotes & c.portAttestorMask) !== 0;
    const ok = Boolean(call) && left >= 0 && !departed;
    out.push(act('countersign', ok, ok ? undefined : why('VesselDeparted'), '선장 서명 받기(관문 2에서는 비율을 올리지 않음)'));
  }
  if (isReviewer && st === ST.REGISTERED) {
    if (isZero(n.receiptHash)) out.push(act('verifyDocument', false, why('DocNotAttached')));
    else if (mine(n.docVotes)) out.push(act('verifyDocument', false, { code: 'AlreadySigned', message: '이 자리는 이미 대조 서명을 했습니다.', hint: '다른 심사 담당이 서명해야 합니다.' }));
    else out.push(act('verifyDocument', true));
  }
  if ((isAdmin || isOwner) && st === ST.REGISTERED) {
    const ck = advanceCheck(s, n);
    // 프로그램 조건을 먼저 본다. 프로그램이 받을 줄이라도 심사 담당의 ⑦·외부 양도 확인이 모자라거나 보완 요청이 열려 있으면
    // 화면이 선지급 단추를 막는다(매입 보류, 체인 밖 규칙. 프로그램은 막지 않는다)
    const hold = ck.ok ? reviewView(ctx, s, n).hold : { held: false as const, code: undefined, reason: undefined };
    const label = ck.ok && ck.bps !== undefined ? `선지급 실행(${(ck.bps / 100).toFixed(0)}%, $${(Number(ck.amount) / 1e6).toLocaleString('en-US')})` : undefined;
    if (hold.held) {
      out.push(act('advance', false, {
        code: hold.code, message: hold.reason,
        hint: hold.code === 'SupplementOpen' ? '업체가 보완 서류를 다시 내면 풀립니다.' : '심사 담당이 심사 화면에서 ⑦과 외부 양도를 확인하고 점검표를 저장하면 풀립니다.',
      }, label));
    } else {
      out.push(act('advance', ck.ok, ck.ok ? undefined : { code: ck.code, message: ck.message }, label));
    }
  }
  // 입금 확인: 제때 받은 건은 첫 거래로 센다. 연체로 표시된 뒤 받은 건은 배의 미결 연체를 풀 때만 서명한다(정족수가 모이면 풀린다)
  const wasOverdue = n.prevStatus === ST.OVERDUE;
  const quorum = bits(n.paidVotes).length >= c.threshold;
  if (isReviewer && n.advance === 0n && st === ST.REPAID && (!quorum || wasOverdue)) {
    let w: { code: string; message: string } | null = null;
    if (c.requireConfirmedDebtor && (!confirmed || !n.groupKey.equals(n.debtorKey))) w = why('DebtorNotConfirmed');
    else if (n.repaid + bankChargeAllow(n.face, c.bankChargeMax) < n.face) w = why('BadStatus', '액면 전액을 받았다고 신고한 건만 입금 확인합니다.');
    else if (Number(n.settledTs) > overdueAt && !wasOverdue) w = why('BadStatus', '늦게 받았다고 신고한 건은 첫 거래로 세지 않습니다.');
    else if (mine(n.paidVotes) && !quorum) w = { code: 'AlreadySigned', message: '이 자리는 이미 입금 확인 서명을 했습니다.' };
    out.push(act('attestPaid', !w, w ?? undefined, wasOverdue ? '입금 확인 서명(배의 미결 연체 풀기)' : undefined));
  }
  if (isAdmin && n.advance > 0n && (st === ST.ADVANCED || st === ST.OVERDUE)) {
    out.push(act('repay', true, undefined, '상환 반영(은행 내역 대조 또는 수동)'));
  }
  // 연체 표시: 누구나(조건)
  if (st === ST.DISPUTED) {
    if (n.advance > 0n && !n.impaired) out.push(act('markOverdue', true, undefined, '분쟁 중 선지급 원금을 연체 원금에 넣기'));
  } else if (st === ST.REGISTERED || st === ST.ADVANCED) {
    let w: { code: string; message: string; hint?: string } | null = null;
    let label: string | undefined;
    if (now <= overdueAt) w = why('NotYetDue', `만기와 유예가 지나야 합니다(${Math.max(0, Math.ceil((overdueAt - now) / ctx.secondsPerDay))}일 남음).`);
    else if (n.advance === 0n && n.evidence === EVIDENCE.NONE) w = why('NoEvidence', '증빙 없는 채권은 연체로 남기지 않습니다.');
    else if (n.advance > 0n && !isAdmin && now <= overdueAt + c.postingLag) {
      if (n.impaired) w = why('PostingLagNotOver');
      else label = '연체 원금에만 넣기(입금 반영 기간 안)';
    }
    out.push(act('markOverdue', !w, w ?? undefined, label));
  }
  if (isReviewer && (st === ST.REGISTERED || st === ST.ADVANCED || st === ST.OVERDUE)) {
    out.push(mine(n.disputeVotes)
      ? act('openDispute', false, { code: 'AlreadySigned', message: '이 자리는 이미 분쟁에 서명했습니다.' })
      : act('openDispute', true, undefined, n.advance > 0n ? '분쟁 제기(선지급 원금은 연체 원금으로 잡힘)' : undefined));
  }
  if (isAdmin && st === ST.DISPUTED) {
    if (n.advance > 0n) out.push(act('resolveDispute', true));
    else { out.push(act('dismissDispute', true)); out.push(act('cancelUnadvanced', true, undefined, '분쟁 인용(선지급 전 취소)')); }
  }
  if (isAdmin && st === ST.REGISTERED && n.advance === 0n) out.push(act('cancelUnadvanced', true));
  if (isAdmin && n.advance > 0n && (st === ST.ADVANCED || st === ST.OVERDUE)) {
    out.push(consentGate(ctx, n, act('settleShort', n.repaid > 0n, n.repaid > 0n ? undefined : why('NothingPaid')))); // 업체 동의(체인 밖, records.ts)
  }
  if (isAdmin && st === ST.OVERDUE) {
    const due = Number(n.dueTs) + c.writeoff;
    if (n.advance === 0n) out.push(act('writeOff', false, why('BadStatus', '선지급하지 않은 줄은 상각하지 않습니다.')));
    else out.push(act('writeOff', now > due, now > due ? undefined : why('NotYetDue', `상각 기한까지 ${Math.ceil((due - now) / ctx.secondsPerDay)}일 남았습니다.`)));
  }
  return out;
}

// ───────────── 채권 ─────────────
export function noteView(ctx: Ctx, s: Snapshot, n: Note, roleId: RoleId): NoteX {
  const c = s.config;
  const fp = hex(n.fingerprint);
  const row = ctx.store.note(fp);
  const permit = ctx.store.permit(hex(n.permitKey));
  const v = s.vessels.get(hex(n.vesselKey));
  const vrow = ctx.store.vessel(hex(n.vesselKey));
  const dk = hexOrNull(n.debtorKey);
  const drow = dk ? ctx.store.debtor(dk) : undefined;
  const g = dk ? s.groups.get(dk) : undefined;
  const dscore = dk ? groupScore(g) : undefined;
  let advanceRateBps: number | undefined;
  if (n.advance > 0n) advanceRateBps = Number((n.advance * 10_000n) / n.face);
  else if (n.status === ST.REGISTERED) {
    const ck = advanceCheck(s, n, { ignoreStatus: true });
    if (ck.bps !== undefined) advanceRateBps = ck.bps;
  }
  const files: FileRef[] = ctx.store.filesOf(fp, hex(n.permitKey)).map((f) => ({
    kind: f.kind as FileRef['kind'], name: f.name, sha256: f.sha256, masked: Boolean(f.masked), ts: f.ts,
    ...(f.path ? { url: `/api/files/${f.sha256}` } : {}),
  }));
  let permitFields: PermitFields | undefined;
  try { permitFields = permit ? JSON.parse(permit.fields) : undefined; } catch { permitFields = undefined; }
  const spd = ctx.secondsPerDay;
  return {
    fp, permitKey: hex(n.permitKey), line: n.line,
    status: STATUS_CODE[n.status], statusCode: n.status,
    supplier: { pubkey: n.supplier.toBase58(), label: ctx.label(n.supplier) },
    vessel: { key: hex(n.vesselKey), label: vrow?.name ?? undefined, grade: v ? tier(v.score) : undefined, score: v?.score },
    debtor: { key: dk, label: drow?.name ?? row?.debtor_name ?? undefined, confirmed: n.debtorConfirmed, grade: dscore !== undefined ? tier(dscore) : undefined, score: dscore },
    face: money(n.face), advance: money(n.advance), repaid: money(n.repaid), bankCharge: money(n.bankCharge),
    feeBps: n.feeBps, advanceRateBps,
    ownerOrdered: n.ownerOrdered, evidence: n.evidence,
    docVotes: bits(n.docVotes), paidVotes: bits(n.paidVotes), disputeVotes: bits(n.disputeVotes),
    deliveryTs: Number(n.deliveryTs), dueTs: Number(n.dueTs),
    advancedTs: n.advancedTs > 0n ? Number(n.advancedTs) : null,
    settledTs: n.settledTs > 0n ? Number(n.settledTs) : null,
    paidOn: n.paidOn > 0n ? Number(n.paidOn) : null,
    dueInDays: Math.round(((Number(n.dueTs) - s.now) / spd) * 10) / 10,
    impaired: n.impaired,
    recipient: (row?.recipient as Recipient | undefined) ?? (n.ownerOrdered ? 'owner' : undefined),
    receiptAttached: !isZero(n.receiptHash),
    invoiceNo: row?.invoice_no ?? undefined,
    permitNo: permit?.permit_no_masked,
    offchain: {
      permitNoMasked: permit?.permit_no_masked, vesselName: vrow?.name, debtorName: drow?.name ?? row?.debtor_name ?? undefined,
      files, permitFields, invoiceNo: row?.invoice_no ?? undefined,
    },
    actions: c ? actionsFor(ctx, s, n, roleId) : [],
    review: reviewFor(ctx, s, n, roleId),
  };
}

export function timelineOf(rows: AuditRow[]): TimelineItem[] {
  return rows.map((a) => ({
    ts: a.ts, role: a.role, action: a.action, label: a.label, tx: a.tx ?? undefined, ok: Boolean(a.ok),
    ...(a.error ? { error: JSON.parse(a.error) } : {}),
  }));
}

export function noteDetail(ctx: Ctx, s: Snapshot, n: Note, roleId: RoleId): NoteDetail {
  const fp = hex(n.fingerprint);
  return { ...noteView(ctx, s, n, roleId), timeline: timelineOf(ctx.store.auditOf(fp)) };
}

// ───────────── 배 ─────────────
export function vesselView(ctx: Ctx, s: Snapshot, key: string, row?: VesselRow): VesselS3 | null {
  const v = s.vessels.get(key);
  row = row ?? ctx.store.vessel(key);
  if (!v && !row) return null;
  const c = s.config;
  const th = c?.threshold ?? 2;
  const mask = c?.portAttestorMask ?? 1;
  const onChain = s.calls.filter((pc) => hex(pc.vkey) === key);
  const pub = ctx.store.publicCalls(key);
  const calls: PortCallX[] = [];
  for (const pc of onChain) {
    const votes = bits(pc.arrivalVotes);
    const confirmed = votes.length >= th && (pc.arrivalVotes & mask) !== 0;
    const pr = pub.find((p) => p.arrival === Number(pc.arrival));
    const dv = bits(pc.departureVotes);
    calls.push({
      arrival: Number(pc.arrival), departure: pc.departure > 0n ? Number(pc.departure) : null, votes, confirmed, onChain: true,
      needsSlot0: votes.length >= th && (pc.arrivalVotes & mask) === 0,
      // 입항이 확정되는 순간 프로그램이 남긴 그 배의 열린 연체와 나가 있던 원금(입항 경보)
      overdueAtArrival: pc.overdueAtArrival, outstandingAtArrival: money(pc.outstandingAtArrival),
      departureVotes: dv, departureConfirmed: pc.departure > 0n && dv.length >= th && (pc.departureVotes & mask) !== 0,
      ...(pr ? { publicRecord: publicRecord(row, pr) } : {}),
    });
  }
  for (const pr of pub) {
    if (calls.some((x) => x.arrival === pr.arrival)) continue;
    calls.push({ arrival: pr.arrival, departure: pr.departure, votes: [], confirmed: false, onChain: false, publicRecord: publicRecord(row, pr) });
  }
  calls.sort((a, b) => a.arrival - b.arrival);
  const gk = v ? hexOrNull(v.confirmedGroup) : row?.group_key ?? null;
  const sc = v?.score ?? START;
  return {
    key, label: row?.label, name: row?.name, flag: row?.flag, vesselType: row?.vessel_type,
    flagTier: v?.flagTier ?? row?.flag_tier ?? 0, sanctionListed: v?.sanctionListed ?? false, screenedAsOf: Number(v?.screenedAsOf ?? 0),
    callsConfirmed: v?.callsConfirmed ?? 0, score: sc, grade: tier(sc),
    onTime: v?.onTime ?? 0, late: v?.late ?? 0, shortPaid: v?.shortPaid ?? 0, overdueOpen: v?.overdueOpen ?? 0, defaults: v?.defaults ?? 0,
    disputesOpen: v?.disputesOpen ?? 0, outstanding: money(v?.outstanding ?? 0n), lifetimeFace: money(v?.lifetimeFace ?? 0n),
    confirmedGroup: gk, groupLabel: gk ? ctx.store.debtor(gk)?.name : undefined,
    groupSince: v && !isZero(v.confirmedGroup) && v.groupSince > 0n ? Number(v.groupSince) : null,
    recentArrivals: (v?.recentArrivals ?? []).map(Number).filter((x) => x > 0),
    screeningVotes: v ? bits(v.screenVotes) : [], calls,
    pendingScreening: v && v.pendingVotes ? { listed: v.pendingListed, asOf: Number(v.pendingAsOf), flagTier: v.pendingFlagTier, votes: bits(v.pendingVotes) } : null,
  };
}

function publicRecord(row: VesselRow | undefined, pr: { arrival: number; departure: number | null; entry_no: string; berth: string; source: string }) {
  return { source: pr.source, vesselName: row?.name ?? '', callSign: row?.call_sign, entryNo: pr.entry_no, arrival: pr.arrival, departure: pr.departure, berth: pr.berth };
}

export function vesselsView(ctx: Ctx, s: Snapshot): VesselS3[] {
  const keys = new Set([...ctx.store.vessels().map((r) => r.key), ...s.vessels.keys()]);
  return [...keys].map((k) => vesselView(ctx, s, k)!).filter(Boolean).sort((a, b) => (a.label ?? a.key).localeCompare(b.label ?? b.key));
}

// ───────────── 채무자 ─────────────
export function debtorView(ctx: Ctx, s: Snapshot, key: string): DebtorS3 | null {
  const g = s.groups.get(key);
  const row = ctx.store.debtor(key);
  if (!g && !row) return null;
  const sc = groupScore(g);
  const c = s.config;
  return {
    key, label: row?.name, score: sc, grade: tier(sc),
    onTime: g?.onTime ?? 0, late: g?.late ?? 0, shortPaid: g?.shortPaid ?? 0, overdueOpen: g?.overdueOpen ?? 0, defaults: g?.defaults ?? 0,
    outstanding: money(g?.outstanding ?? 0n), capUsed: money(g?.outstanding ?? 0n), capLimit: money(c ? mulBps(navFull(c), c.groupCapBps) : 0n),
    synthetic: row ? Boolean(row.synthetic) : undefined, exists: Boolean(g),
    aliases: ctx.store.aliases().filter((a) => a.debtor_key === key).map((a) => a.alias),
    noHistory: !g || g.onTime + g.late + g.shortPaid + g.overdueOpen + g.defaults === 0,
    // 이 그룹을 확정 관리회사로 둔 배와 그 그룹이 정해진 시각(group_since)
    vessels: [...s.vessels.values()].filter((v) => hex(v.confirmedGroup) === key)
      .map((v) => ({ key: hex(v.vkey), name: ctx.store.vessel(hex(v.vkey))?.name, groupSince: v.groupSince > 0n ? Number(v.groupSince) : null })),
  };
}
export function debtorsView(ctx: Ctx, s: Snapshot): DebtorS3[] {
  const keys = new Set([...ctx.store.debtors().map((d) => d.key), ...s.groups.keys()]);
  return [...keys].map((k) => debtorView(ctx, s, k)!).filter(Boolean).sort((a, b) => (a.label ?? '~' + a.key).localeCompare(b.label ?? '~' + b.key));
}

// ───────────── 풀 ─────────────
export function poolView(s: Snapshot): PoolView {
  const c = s.config;
  const z = money(0);
  if (!c) {
    return { paused: false, poolCash: z, outstandingPrincipal: z, impairedPrincipal: z, seniorLossTotal: z, juniorCash: z, juniorSharesTotal: '0',
      seniorSharesTotal: '0', seniorSharePrice: 1, juniorSharePrice: null, reserveVault: z, feeVault: z, supplierReserveTotal: z, backdatedRepayments: 0, noteCount: 0 };
  }
  const supply = s.vaults.shareSupply;
  const jPriced = c.juniorCash > c.impairedPrincipal ? c.juniorCash - c.impairedPrincipal : 0n;
  return {
    paused: c.paused,
    poolCash: money(c.poolCash), outstandingPrincipal: money(c.outstandingPrincipal), impairedPrincipal: money(c.impairedPrincipal),
    seniorLossTotal: money(c.seniorLossTotal), juniorCash: money(c.juniorCash), juniorSharesTotal: c.juniorSharesTotal.toString(),
    seniorSharesTotal: supply.toString(),
    seniorSharePrice: supply > 0n ? Number(navExit(c)) / Number(supply) : 1,
    juniorSharePrice: c.juniorSharesTotal > 0n ? Number(jPriced) / Number(c.juniorSharesTotal) : null,
    reserveVault: money(s.vaults.reserve), feeVault: money(s.vaults.fee), supplierReserveTotal: money(c.supplierReserveTotal),
    backdatedRepayments: Number(c.backdatedRepayments), noteCount: Number(c.noteCount),
  };
}

// ───────────── 역할 ─────────────
export async function rolesView(ctx: Ctx, s: Snapshot): Promise<RoleX[]> {
  const mint = ctx.mint;
  return Promise.all(ctx.roleDefs().map(async (r): Promise<RoleX> => {
    const pk = ctx.pubkey(r.id);
    const [lamports, usd, share] = await Promise.all([
      ctx.chain.conn.getBalance(pk, 'confirmed').catch(() => 0),
      mint ? ctx.chain.tokenBalance(ctx.chain.ata(pk, mint)) : Promise.resolve(0n),
      r.kind === 'investor' && s.config ? ctx.chain.tokenBalance(ctx.chain.ata(pk, s.config.shareMint)) : Promise.resolve(0n),
    ]);
    const m = s.members.get(pk.toBase58());
    const sr = s.sres.get(pk.toBase58());
    let investorApproved: boolean | undefined;
    if (r.kind === 'investor' && s.config) {
      const frozen = await ctx.chain.tokenFrozen(ctx.chain.ata(pk, s.config.shareMint));
      investorApproved = frozen === null ? false : !frozen;
    }
    const j = s.juniors.get(pk.toBase58());
    return {
      id: r.id, kind: r.kind, label: r.label, short: r.short, note: r.note,
      pubkey: r.kind === 'public' ? null : pk.toBase58(),
      ...(r.attestorIndex !== undefined ? { attestorIndex: r.attestorIndex } : {}),
      balances: {
        sol: lamports / 1e9, usd: money(usd),
        ...(r.kind === 'investor' ? { seniorShares: share.toString() } : {}),
        ...(r.kind === 'junior' ? { juniorShares: (j?.shares ?? 0n).toString() } : {}),
      },
      ...(m ? { member: {
        active: m.active, ...(investorApproved !== undefined ? { investorApproved } : {}),
        ...(sr ? { reserve: money(sr.balance), openNotes: sr.openNotes, outstanding: money(sr.outstanding) } : {}),
      } } : {}),
    };
  }));
}

// ───────────── 미리보기(지금 사면) ─────────────
export function quote(ctx: Ctx, s: Snapshot, q: QuoteQuery): Quote {
  const c = s.config;
  if (!c) return { buyable: false, blockers: [{ code: 'NotReady', message: '설정 계정이 없습니다.' }], source: 'api' };
  const blockers: NonNullable<Quote['blockers']> = [];
  const add = (code: string, message?: string) => { const e = apiErrorFor(code); blockers.push({ code, message: message ?? e.message, hint: e.hint }); };
  const name = (q.debtorName ?? '').trim();
  const drow = q.debtor ? ctx.store.debtor(q.debtor) : name ? ctx.store.debtorByName(name) : undefined;
  const dkey = drow?.key ?? (q.debtor && /^[0-9a-f]{64}$/i.test(q.debtor) ? q.debtor.toLowerCase() : null);
  const vrow = q.vessel ? ctx.store.vesselByAny(q.vessel) : undefined;
  const v = vrow ? s.vessels.get(vrow.key) : undefined;
  const supplier = q.supplier ? safePk(q.supplier) ?? (ctx.roleDefs().some((r) => r.id === q.supplier) ? ctx.pubkey(q.supplier as RoleId) : null) : null;
  if (c.paused) add('Paused');
  if (!dkey && !name) add('DebtorNotConfirmed', '발주 회사 칸이 비면 돈 낼 회사를 확인할 수 없어 사지 않습니다.');
  if (v) {
    const sc = screeningCheck(c, v, s.now);
    if (sc) add(sc.code!);
    if (callsWithin(v.recentArrivals, s.now, c.recurrenceWindow) < c.minCallsForAdvance) {
      add('VesselNotRecurring', `이 배의 최근 확정 기항이 ${callsWithin(v.recentArrivals, s.now, c.recurrenceWindow)}회입니다(선지급은 ${c.minCallsForAdvance}회부터).`);
    }
  }
  const g = dkey ? s.groups.get(dkey) : undefined;
  if (supplier && dkey && (pairOf(s, supplier, Buffer.from(dkey, 'hex'))?.closedPaid ?? 0) < c.minPaidDealsBeforeAdvance) {
    add('FirstDealNotClosed', '이 업체와 이 회사의 첫 거래입니다. 금융 없이 기록만 하고, 입금으로 닫힌 뒤부터 삽니다.');
  }
  const sc = groupScore(g);
  const t = tier(sc);
  const owner = q.recipient === 'owner';
  const flagOk = v ? v.flagTier === 1 : (vrow?.flag_tier ?? 1) === 1;
  const steps: { label: string; bps: number }[] = [];
  const base = { A: 9000, B: 8500, C: 8000, D: null }[t];
  let bps: number | null = null;
  if (base !== null) {
    steps.push({ label: `기본(${t}등급, ${sc}점)`, bps: base });
    steps.push({ label: '서류 대조(관문 2는 선장 서명이 있어도 이 비율)', bps: -c.docOnlyHaircutBps });
    if (!owner) steps.push({ label: '수신인이 "선장 및 선주"가 아님', bps: -c.ownerHaircutBps });
    if (!flagOk) steps.push({ label: '우선특권 인정 선적국이 아님', bps: -c.flagHaircutBps });
    bps = advanceBps(t, EVIDENCE.DOC, c.docOnlyHaircutBps, (owner ? 0 : c.ownerHaircutBps) + (flagOk ? 0 : c.flagHaircutBps));
  } else {
    add(dkey ? 'DebtorNotEligible' : 'VesselNotEligible');
  }
  const face = BigInt(Math.round((Number(q.faceUsd) || 0) * 1e6));
  const fee = c.feeTierBps[{ A: 0, B: 1, C: 2, D: 3 }[t]];
  const amount = bps !== null ? mulBps(face, bps) : 0n;
  if (bps !== null && face > 0n) {
    const cap = capsCheck(s, c, amount, v?.outstanding ?? 0n, supplier, g?.outstanding ?? 0n);
    if (cap) add(cap.code!);
  }
  return {
    buyable: blockers.length === 0 && bps !== null, grade: t, score: sc,
    priceSource: g || drow ? (g ? 'debtor' : 'new-debtor') : name ? 'new-debtor' : 'none',
    advanceRateBps: bps ?? 0, feeBps: fee, advance: money(amount), fee: money(mulBps(face, fee)), steps, blockers, source: 'api',
  };
}

function safePk(s: string): PublicKey | null { try { return new PublicKey(s); } catch { return null; } }
export { FLAG_NAMES };
