// 오프라인 모의: 체인 밖 기록(서버 records.ts 와 같은 모양). 점수 이력, 채무자 고객확인, 감액 종결 업체 동의, 등록 연체정보 칸,
// 배의 당사자(신고 대리점·선주·계약 채무자), 기항 줄의 출처 표시. 상태는 MockChain 에 붙어 있어 처음 자료로 돌리면 함께 비워진다.
import {
  CONSENT_HINT, CONSENT_MISSING, CONSENT_STALE, CREDIT_REG_DAYS, FIVE_KEYS, MASTER_ERASED, differentPayer, invoiceToOf, partiesOf,
  MEASURES_METHOD, PAYER_HINT, SUPPLIER_BIZ, bizMaterial, type BizCheck, type DocView, type FiveNames, type Measures, type GroupBasis, type MasterNames, type NoteParties,
  type CallMatchView, type CreditRegView, type CreditRegistration, type DebtorKyc, type DebtorRecords, type KycSanctions, type ScorePoint,
  type ShortConsent, type VesselRecords,
  CASE_NOS, INVOICE_VERSIONS_NOTE, STATUS_NAME_KO, type AccountConsent, type CaseNo, type DebtorCase, type InvoiceVersion,
} from '@shared/records';
import type { ActionState, ApiError } from '@shared/types';
import { money } from '../money';
import * as R from '../rules';
import type { RecordsApi } from '../records';
import { ApiFailure } from '../types';
import { D, P, statusCode, type MNote, type MockChain } from './core';
import { hex64, sleep } from './util';

type Row = { kind: 'vessel' | 'debtor'; key: string; ts: number; score: number; label: string; tx: string | null };
const err = (code: string, message: string, hint?: string): { ok: false; error: ApiError } => ({ ok: false, error: { code, message, hint } });
const STAFF = new Set(['admin', 'attestor', 'operator']);
/** 합성 채무자(시드)의 고객확인. 업체가 새로 적은 회사에는 기록이 없다 */
const SEED_KYC: Record<string, number> = {
  '관리회사 M(합성)': 40, '외국 법인 B(합성)': 35, '용선사 C(합성)': 30, '발주 회사 A(합성 외국 선박관리회사)': 20, '합성 선사 D': 25,
};
const dateAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export class MockRecords {
  rows: Row[] = [];
  private last = new Map<string, number>();
  kyc: Record<string, DebtorKyc> = {};
  consents: Record<string, ShortConsent> = {};
  credit: Record<string, CreditRegistration> = {};
  /** 공개 기록 줄에 적힌 선명(배 이름과 다르면 "선명 불일치") · 기준 시각 */
  recordName: Record<string, string> = {};
  asOf: Record<string, number> = {};
  parties: Record<string, FiveNames & { by: string; ts: number }> = {};
  views: Record<string, DocView[]> = {};
  basis: Record<string, GroupBasis> = {};
  erased: Record<string, number> = {};
  cases: Record<string, DebtorCase> = {};
  acct: Record<string, AccountConsent> = {};
  private kycSeeded = false;

  // ── MockChain 이 부르는 고리 ──
  /** 행동 뒤 배·채무자 점수가 바뀌었으면 남긴다(서버와 같은 규칙: 처음 보는 계정은 시작 점수 500 을 먼저) */
  track(c: MockChain, at: number, label: string, tx: string | null) {
    const put = (kind: Row['kind'], key: string, score: number) => {
      const k = `${kind}|${key}`;
      const prev = this.last.get(k);
      if (prev === score) return;
      if (prev === undefined) {
        this.rows.push({ kind, key, ts: at, score: R.SCORE_START, label: '시작 점수', tx: null });
        this.last.set(k, R.SCORE_START);
        if (score === R.SCORE_START) return;
      }
      this.rows.push({ kind, key, ts: at, score, label, tx });
      this.last.set(k, score);
    };
    for (const v of c.vessels) put('vessel', v.key, c.vesselScore(v));
    for (const g of c.groups) put('debtor', g.key, c.groupScore(g));
  }
  private consentValid(n: MNote) { const x = this.consents[n.fp]; return Boolean(x && Number(x.repaid.micro) === n.repaid); }
  /** 관리자의 감액 종결 단추: 업체 동의가 없거나 낡았으면 화면이 막는다(체인 밖 운영 규칙) */
  consentGate(n: MNote, a: ActionState): ActionState {
    if (!a.enabled) return a;
    if (this.consentValid(n)) return { ...a, label: '감액 종결(업체 동의 있음)' };
    return { ...a, enabled: false, code: 'ShortConsentMissing', reason: this.consents[n.fp] ? CONSENT_STALE : CONSENT_MISSING, hint: CONSENT_HINT };
  }
  private ensureKyc(c: MockChain) {
    if (this.kycSeeded) return;
    this.kycSeeded = true;
    for (const g of c.groups) {
      const d = SEED_KYC[g.label];
      if (d !== undefined && !this.kyc[g.key]) {
        this.kyc[g.key] = { debtorKey: g.key, checkedOn: dateAgo(d), material: '국외기업 신용조사 보고서(합성 견본)', sanctions: 'clear', by: 'admin', byLabel: '매입 금융회사(관리자, 합성)', ts: c.now() - d * D, memo: '합성 자료(시드)' };
      }
    }
  }

  /** 은행 줄의 송금인이 계약상 채무자와 다르면 붙이는 말 */
  payerHint(n: MNote, remitter: string): string {
    const debtor = this.parties[n.fp]?.contractDebtor ?? n.debtorName;
    return differentPayer(remitter, debtor) ? PAYER_HINT : '';
  }
  private ensureBasis(c: MockChain) {
    for (const g of c.groups) {
      const d = SEED_KYC[g.label];
      if (d !== undefined && !this.basis[g.key]) {
        this.basis[g.key] = { debtorKey: g.key, material: '그룹 관계 확인서(등기 사항, 지분 관계, 합성 견본)', dated: dateAgo(d + 3), by: 'att1', byLabel: c.role('att1')?.label, ts: c.now() - (d + 3) * D };
      }
    }
  }
  private notePartiesOf(c: MockChain, n: MNote): NoteParties {
    const r = this.parties[n.fp];
    const names: FiveNames = r
      ? { owner: r.owner, orderer: r.orderer, contractDebtor: r.contractDebtor, invoiceTo: r.invoiceTo, remitter: r.remitter }
      : { owner: partiesOf(c.vessel(n.vesselKey)?.label).owner, orderer: n.debtorName, contractDebtor: n.debtorName, invoiceTo: invoiceToOf(n.recipient, n.debtorName), remitter: '' };
    return { fp: n.fp, names, saved: Boolean(r), ...(r ? { by: r.by, ts: r.ts } : {}), payingAgent: differentPayer(names.remitter, names.contractDebtor) };
  }
  private mastersOf(c: MockChain, key: string): MasterNames {
    const v = c.vessel(key);
    if (!v) throw new ApiFailure({ code: 'VesselNotFound', message: '그런 배가 없습니다.' }, 404);
    const names = new Set<string>();
    let permits = 0;
    for (const p of c.permits) {
      if (p.vesselKey !== v.key) continue;
      permits++;
      const nm = p.fields?.master?.name;
      if (nm && nm !== MASTER_ERASED) names.add(nm);
    }
    return { vesselKey: v.key, names: [...names], permits, erasedTs: this.erased[v.key] ?? null };
  }

  // ── 화면이 부르는 길 ──
  client(c: MockChain, roleId: string): RecordsApi {
    const role = () => c.role(roleId);
    const staff = () => STAFF.has(role()?.kind ?? '');
    const kycView = (k: DebtorKyc): DebtorKyc => (staff() ? { ...k } : { debtorKey: k.debtorKey, checkedOn: k.checkedOn, material: '', sanctions: 'unchecked', by: '', ts: k.ts, limited: true });
    const note = (fp: string) => {
      const n = c.note(fp);
      if (!n) throw new ApiFailure({ code: 'NoteNotFound', message: '그런 채권이 없습니다.' }, 404);
      return n;
    };
    const owner = (n: MNote) => role()?.kind === 'supplier' && roleId === n.supplier;
    const creditOf = (n: MNote): CreditRegView => {
      const now = c.now();
      const open = ['registered', 'advanced', 'overdue', 'defaulted'].includes(n.status);
      const days = open && now > n.dueTs ? Math.floor((now - n.dueTs) / D) : null;
      const reasons: string[] = [];
      if (!open) reasons.push(n.status === 'disputed' ? '분쟁 중인 건은 등록하지 않습니다' : '닫힌 채권입니다');
      if (open && n.repaid >= n.face) reasons.push('남은 돈이 없습니다');
      if (open && (days ?? -1) < CREDIT_REG_DAYS) reasons.push(`만기 뒤 ${CREDIT_REG_DAYS}일이 지나야 합니다(지금 ${days === null ? '만기 전' : `${days}일`}, 시연 날짜)`);
      return { fp: n.fp, daysPastDue: days, needDays: CREDIT_REG_DAYS, eligible: reasons.length === 0, reasons, record: this.credit[n.fp] ?? null };
    };
    const later = async <T,>(f: () => T): Promise<T> => { await sleep(60 + Math.random() * 80); return f(); };
    return {
      scoreHistory: (kind, key) => later(() => ({
        kind, key,
        points: this.rows.filter((r) => r.kind === kind && r.key === key).map((r): ScorePoint => ({ ts: r.ts, score: r.score, grade: R.tier(r.score), label: r.label, tx: r.tx })),
        method: '행동이 들어갈 때마다 점수가 바뀐 때만 남긴 체인 밖 기록입니다(오프라인 모의).',
      })),
      kycAll: () => later(() => { this.ensureKyc(c); return Object.values(this.kyc).map(kycView); }),
      saveKyc: (key, body) => later(() => {
        if (role()?.kind !== 'admin') return err('RoleNotAllowed', '고객확인은 매입 금융회사(관리자)가 적습니다.', '매입 금융회사 역할로 바꾸세요.');
        const g = c.group(key);
        if (!g) return err('DebtorNotFound', '그런 채무자가 없습니다.');
        const material = String(body.material ?? '').trim().slice(0, 120);
        if (!material) return err('BadInput', '확인 자료 이름을 적으세요(예: 신용조사 보고서).');
        const sanctions = body.sanctions as KycSanctions;
        if (!['clear', 'hit', 'unchecked'].includes(sanctions)) return err('BadInput', '제재 대조 결과를 고르세요.');
        this.ensureKyc(c);
        const checkedOn = /^\d{4}-\d{2}-\d{2}$/.test(body.checkedOn ?? '') ? body.checkedOn! : dateAgo(0);
        this.kyc[g.key] = { debtorKey: g.key, checkedOn, material, sanctions, by: roleId, byLabel: role()?.label, ts: c.now(), ...(body.memo ? { memo: body.memo.slice(0, 200) } : {}) };
        return { ok: true as const, tx: '', kyc: { ...this.kyc[g.key] } };
      }),
      debtor: (key) => later((): DebtorRecords => {
        this.ensureKyc(c);
        const seen = new Map<string, DebtorRecords['vessels'][number]>();
        for (const n of c.notes) {
          if (n.debtorKey !== key || n.status === 'cancelled' || seen.has(n.vesselKey)) continue;
          const v = c.vessel(n.vesselKey);
          const p = partiesOf(v?.label);
          seen.set(n.vesselKey, { key: n.vesselKey, name: v?.name ?? n.vesselKey.slice(0, 8), agent: p.agent, owner: p.owner });
        }
        this.ensureBasis(c);
        return { kyc: this.kyc[key] ? kycView(this.kyc[key]) : null, groupBasis: staff() ? this.basis[key] ?? null : null, debtorCase: staff() ? this.cases[key] ?? null : null, vessels: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)) };
      }),
      vessel: (key) => later((): VesselRecords => {
        const v = c.vessel(key);
        if (!v) throw new ApiFailure({ code: 'VesselNotFound', message: '그런 배가 없습니다.' }, 404);
        const p = partiesOf(v.label);
        const debtors = new Map<string, string>();
        for (const n of c.notes) if (n.vesselKey === v.key && n.debtorKey && n.status !== 'cancelled') debtors.set(n.debtorKey, c.group(n.debtorKey)?.label ?? n.debtorName);
        const confirmed = v.calls.filter((x) => x.confirmed).map((x) => x.arrival);
        const now = c.now();
        const calls: CallMatchView[] = [...v.calls].sort((a, b) => a.arrival - b.arrival).map((x) => {
          const id = `${v.key}|${x.arrival}`;
          this.asOf[id] ??= now;
          const pr = x.publicRecord;
          const recName = this.recordName[id] ?? pr?.vesselName ?? '';
          const prev = Math.max(0, ...confirmed.filter((a) => a < x.arrival));
          let matched = false; let reason: string;
          if (x.confirmed && pr) { matched = true; reason = '맞춤: 공개 기록 줄의 선명, 호출부호, 입항 시각으로 운영자(자리 0)가 서명'; }
          else if (pr && recName && recName !== v.name) reason = `못 맞춤: 선명 불일치(공개 기록 "${recName}", 배 "${v.name}")`;
          else if (x.arrival > now) reason = '못 맞춤: 시각 밖(아직 오지 않은 입항 시각)';
          else if (prev && x.arrival < prev + 6 * 3600) reason = '못 맞춤: 시각 밖(직전 확정 입항과 6시간 안, BadArrivalOrder)';
          else if (x.votes.length > 0 && !x.votes.includes(0)) reason = '못 맞춤: 자리 0(공개 기록 대조) 서명 없음';
          else if (x.votes.length > 0) reason = `맞추는 중: 서명 ${x.votes.length}/${P.threshold}(자리 0 포함)`;
          else reason = '아직 맞추지 않음: 운영자(자리 0)의 입항 서명 대기';
          return {
            arrival: x.arrival, source: pr?.source ?? '체인 기항 계정(공개 기록 줄 없음)', asOf: this.asOf[id], idType: pr ? '입항신고번호, 호출부호' : '체인 기항 계정',
            idValue: pr ? `${pr.entryNo ?? '-'}, ${pr.callSign ?? v.callSign}` : '-', agent: pr ? p.agent : undefined, matched, reason,
          };
        });
        return {
          parties: { vesselKey: v.key, owner: p.owner, agent: p.agent, manager: v.confirmedGroup ? c.group(v.confirmedGroup)?.label ?? null : null, debtors: [...debtors].map(([k, name]) => ({ key: k, name })) },
          calls,
        };
      }),
      consent: (fp) => later(() => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '감액 종결 동의는 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        const x = this.consents[fp];
        return x ? { ...x, valid: this.consentValid(n) } : null;
      }),
      giveConsent: (fp, body) => later(() => {
        const n = c.note(fp);
        if (!n) return err('NoteNotFound', '그런 채권이 없습니다.');
        if (!owner(n)) return err('RoleNotAllowed', '감액 종결 동의는 그 채권을 올린 업체가 합니다.', '업체 역할로 바꾸세요.');
        if (!(n.advance > 0 && (n.status === 'advanced' || n.status === 'overdue'))) return err('BadStatus', '선지급한 열린 채권에만 감액 종결 동의를 합니다.');
        if (n.repaid === 0) return err('NothingPaid', '들어온 돈이 없어 감액 종결을 할 수 없습니다.');
        const ts = c.now();
        const memo = String(body.memo ?? '').trim().slice(0, 200);
        this.consents[fp] = {
          fp, by: roleId, byLabel: role()?.label, ts, repaid: money(n.repaid), face: money(n.face), sha256: hex64(['short-consent', fp, n.repaid, n.face, roleId, ts, memo].join('|')),
          ...(memo ? { memo } : {}),
        };
        c.offLog(n, roleId, 'short_consent', `감액 종결 업체 동의(체인 밖, 받은 돈 $${(n.repaid / 1e6).toLocaleString('en-US')})`, ts);
        return { ok: true as const, tx: '', consent: { ...this.consents[fp], valid: true } };
      }),
      credit: (fp) => later(() => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '등록 연체정보 칸은 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        return creditOf(n);
      }),
      saveCredit: (fp, body) => later(() => {
        const n = c.note(fp);
        if (!n) return err('NoteNotFound', '그런 채권이 없습니다.');
        if (!owner(n)) return err('RoleNotAllowed', '등록 연체정보는 그 채권의 업체가 조회회사에 직접 등록하고 여기 적어 둡니다.');
        const v = creditOf(n);
        if (!v.eligible) return err('NotEligible', `아직 등록할 수 없습니다: ${v.reasons.join(', ')}.`);
        if (!body.notified || !body.objectionClosed) return err('BadInput', '사전 통지를 보냈고 이의 기간이 끝났는지 확인해야 적습니다.');
        const bureau = String(body.bureau ?? '').trim().slice(0, 80);
        if (!bureau) return err('BadInput', '등록한 조회회사 이름을 적으세요.');
        this.credit[fp] = { fp, by: roleId, ts: c.now(), bureau, ...(body.memo ? { memo: body.memo.slice(0, 200) } : {}) };
        c.offLog(n, roleId, 'credit_reg', `등록 연체정보 기록(업체가 ${bureau}에 직접 등록, 체인 밖)`);
        return { ok: true as const, tx: '', credit: creditOf(n) };
      }),
      parties: (fp) => later(() => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '다섯 이름은 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        return this.notePartiesOf(c, n);
      }),
      saveParties: (fp, body) => later(() => {
        const n = c.note(fp);
        if (!n) return err('NoteNotFound', '그런 채권이 없습니다.');
        if (!owner(n) && role()?.kind !== 'admin') return err('RoleNotAllowed', '다섯 이름은 그 채권의 업체나 매입 금융회사가 적습니다.');
        const v: FiveNames = { ...this.notePartiesOf(c, n).names };
        for (const k of FIVE_KEYS) if (typeof body[k] === 'string') v[k] = String(body[k]).trim().slice(0, 120);
        if (!v.contractDebtor) return err('BadInput', '계약상 채무자 칸은 비울 수 없습니다.');
        this.parties[fp] = { ...v, by: roleId, ts: c.now() };
        const out = this.notePartiesOf(c, n);
        c.offLog(n, roleId, 'note_parties', `다섯 이름 적기(체인 밖)${out.payingAgent ? ', 돈 보낸 회사가 채무자와 다름: 지급 대리인 확인' : ''}`);
        return { ok: true as const, tx: '', parties: out };
      }),
      saveGroupBasis: (key, body) => later(() => {
        if (!staff()) return err('RoleNotAllowed', '그룹 근거는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 적습니다.');
        const g = c.group(key);
        if (!g) return err('DebtorNotFound', '그런 채무자가 없습니다.');
        const material = String(body.material ?? '').trim().slice(0, 120);
        if (!material) return err('BadInput', '근거 서류 이름을 적으세요.');
        this.ensureBasis(c);
        const dated = /^\d{4}-\d{2}-\d{2}$/.test(body.dated ?? '') ? body.dated! : dateAgo(0);
        this.basis[g.key] = { debtorKey: g.key, material, dated, by: roleId, byLabel: role()?.label, ts: c.now() };
        return { ok: true as const, tx: '', groupBasis: { ...this.basis[g.key] } };
      }),
      views: (fp) => later(() => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '서류 열람 기록은 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        return [...(this.views[fp] ?? [])];
      }),
      markViewed: (fp) => later(() => {
        const n = c.note(fp);
        if (!n) return err('NoteNotFound', '그런 채권이 없습니다.');
        const l = (this.views[fp] ??= []);
        if (staff() && !l.some((x) => x.role === roleId)) l.push({ fp, role: roleId, roleLabel: role()?.label, ts: c.now() });
        return { ok: true as const, tx: '', views: [...l] };
      }),
      bizCheck: (fp) => later((): BizCheck => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '사업자등록번호 대조는 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        const written = c.permit(n.permitKey)?.fields?.bizRegNo ?? null;
        const biz = SUPPLIER_BIZ[n.supplier];
        const memberHash = biz ? hex64(bizMaterial(biz)) : null;
        const writtenHash = written && /\d/.test(written) ? hex64(bizMaterial(written)) : null;
        const match = writtenHash && memberHash ? writtenHash === memberHash : null;
        return {
          fp, written, writtenHash, memberHash, match,
          note: (match === null ? '대조할 값이 없습니다(⑥ 비어 있음 또는 회원 계정 없음).' : match ? '허가서 ⑥의 해시가 회원 등록 해시와 같습니다.' : '허가서 ⑥의 해시가 회원 등록 해시와 다릅니다. 원본 사업자등록증을 확인하세요.') + ' (오프라인 모의: 해시는 모양만 흉내)',
        };
      }),
      measures: () => later((): Measures => {
        if (!staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '측정 지표는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 봅니다.' }, 403);
        const now = c.now();
        const by = new Map<string, number[]>();
        for (const n of c.notes) {
          const t = n.timeline.find((x) => x.action === 'register' && x.ok)?.ts ?? n.deliveryTs;
          const l = by.get(n.supplier) ?? []; l.push(t); by.set(n.supplier, l);
        }
        const suppliers = [...by].map(([supplier, ts]) => {
          ts.sort((a, b) => a - b);
          const first = ts[0];
          return { supplier, label: c.role(supplier)?.label, first, secondMonthNotes: ts.filter((t) => t >= first + 30 * D && t < first + 60 * D).length };
        });
        const open = c.supplements.filter((x) => x.status === 'open').length;
        let due = 0; let verified = 0;
        for (const n of c.notes) {
          if (n.status === 'cancelled' || n.dueTs > now) continue;
          due++;
          const ts = n.timeline.filter((x) => x.action === 'verifyDocument' && x.ok).map((x) => x.ts).sort((a, b) => a - b);
          if (ts.length >= 2 && ts[1] <= n.dueTs) verified++;
        }
        return {
          secondMonth: { notes: suppliers.reduce((a, x) => a + x.secondMonthNotes, 0), suppliers },
          supplements: { total: c.supplements.length, open, answered: c.supplements.length - open, notes: new Set(c.supplements.map((x) => x.fp)).size },
          verifiedByDue: { due, verified, ratio: due ? verified / due : null },
          method: MEASURES_METHOD + ' (오프라인 모의)',
        };
      }),
      debtorCases: () => later(() => {
        if (!staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '채무자 분류는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 봅니다.' }, 403);
        return Object.values(this.cases).map((x) => ({ ...x }));
      }),
      saveDebtorCase: (key, body) => later(() => {
        if (!staff()) return err('RoleNotAllowed', '채무자 분류는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 적습니다.');
        const g = c.group(key);
        if (!g) return err('DebtorNotFound', '그런 채무자가 없습니다.');
        const kase = Number(body.kase);
        if (!CASE_NOS.includes(kase as CaseNo)) return err('BadInput', '경우는 1~6 가운데 하나입니다(기획 4.3절).');
        const basis = String(body.basis ?? '').trim().slice(0, 160);
        if (!basis) return err('BadInput', '무엇을 보고 나눴는지(서류 이름) 적으세요.');
        this.cases[g.key] = { debtorKey: g.key, kase: kase as CaseNo, basis, by: roleId, byLabel: role()?.label, ts: c.now() };
        return { ok: true as const, tx: '', debtorCase: { ...this.cases[g.key] } };
      }),
      accountConsents: () => later(() => {
        const all = Object.values(this.acct).sort((a, b) => a.ts - b.ts);
        if (staff()) return all.map((x) => ({ ...x }));
        if (role()?.kind === 'supplier') return all.filter((x) => x.supplier === role()?.pubkey).map((x) => ({ ...x }));
        throw new ApiFailure({ code: 'RoleNotAllowed', message: '수납 계좌 조회 동의는 그 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
      }),
      saveAccountConsent: (body) => later(() => {
        const k = role()?.kind;
        let sup = k === 'supplier' ? role() : undefined;
        if (k === 'admin') {
          const t = String(body.supplier ?? '');
          sup = c.roles.find((r) => r.kind === 'supplier' && (r.id === t || r.pubkey === t));
          if (!sup) return err('BadInput', 'supplier(업체 역할 id 나 공개 키)가 필요합니다.');
        } else if (k !== 'supplier') return err('RoleNotAllowed', '수납 계좌 조회 동의는 업체나 매입 금융회사(관리자)가 적습니다.');
        const scope = String(body.scope ?? '').trim().slice(0, 160);
        if (!scope) return err('BadInput', '조회 범위(계좌, 기간, 건)를 적으세요.');
        const dated = /^\d{4}-\d{2}-\d{2}$/.test(body.dated ?? '') ? body.dated! : dateAgo(0);
        const pk = sup!.pubkey ?? sup!.id;
        this.acct[pk] = { supplier: pk, supplierLabel: sup!.label, dated, scope, by: roleId, byLabel: role()?.label, ts: c.now() };
        return { ok: true as const, tx: '', consent: { ...this.acct[pk] } };
      }),
      invoiceVersions: (fp) => later(() => {
        const n = note(fp);
        if (!owner(n) && !staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '송장 판본은 그 채권의 업체와 매입 금융회사 쪽만 봅니다.' }, 403);
        const WHY: Record<string, string> = { cancelUnadvanced: '선지급 전 취소', resolveDispute: '분쟁 인용(채권 취소)', dismissDispute: '분쟁 기각(선지급 전)' };
        const regTs = (m: MNote) => m.timeline.find((x) => x.action === 'register' && x.ok)?.ts ?? m.deliveryTs;
        const same = c.notes.filter((m) => m.supplier === n.supplier && m.invoiceNo === n.invoiceNo).sort((a, b) => regTs(a) - regTs(b) || a.fp.localeCompare(b.fp));
        const versions: InvoiceVersion[] = [];
        let prev: InvoiceVersion | null = null;
        for (const [i, m] of same.entries()) {
          const cancelled = m.status === 'cancelled';
          const closing = m.timeline.filter((x) => x.ok && WHY[x.action]).at(-1);
          const v: InvoiceVersion = {
            no: i + 1, fp: m.fp, status: STATUS_NAME_KO(statusCode(m.status)), registeredTs: regTs(m), invoiceSha: m.files.filter((f) => f.kind === 'invoice').at(-1)?.sha256 ?? null, prevSha: prev?.invoiceSha ?? null,
            reason: i === 0 ? '첫 등록' : prev && prev.closedTs ? `재등록(앞 판본 ${prev.closedWhy ?? '닫힘'} 뒤)` : '재등록(앞 판본이 아직 열려 있음)',
            closedTs: cancelled ? closing?.ts ?? null : null, closedWhy: cancelled ? (closing ? WHY[closing.action] : '취소') : null, current: false,
          };
          versions.push(v); prev = v;
        }
        const cur = versions.filter((v) => !v.closedWhy).at(-1) ?? versions.at(-1);
        if (cur) cur.current = true;
        return { invoiceNo: n.invoiceNo, supplier: c.role(n.supplier)?.pubkey ?? n.supplier, versions, note: INVOICE_VERSIONS_NOTE + ' (오프라인 모의)' };
      }),
      masters: (key) => later(() => {
        if (!staff()) throw new ApiFailure({ code: 'RoleNotAllowed', message: '선장 이름은 매입 금융회사 쪽만 봅니다.' }, 403);
        return this.mastersOf(c, key);
      }),
      eraseMasters: (key) => later(() => {
        if (role()?.kind !== 'admin') return err('RoleNotAllowed', '선장 이름 지우기는 매입 금융회사(관리자)가 합니다.');
        const v = c.vessel(key);
        if (!v) return err('VesselNotFound', '그런 배가 없습니다.');
        for (const p of c.permits) if (p.vesselKey === v.key && p.fields?.master?.name) p.fields = { ...p.fields, master: { ...p.fields.master, name: MASTER_ERASED } };
        this.erased[v.key] = c.now();
        return { ok: true as const, tx: '', masters: this.mastersOf(c, v.key) };
      }),
    };
  }
}
