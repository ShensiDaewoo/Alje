// 체인 밖 기록(S7). 앱 서버 저장소(node:sqlite)의 운영 기록이고, 프로그램은 이 칸을 읽지 않는다(설계).
//   점수 이력        거래가 들어간 뒤 서버가 배·채무자 계정을 읽어 점수가 바뀌었으면 한 줄 남긴다(체인 계정에는 지금 점수만 있다)
//   채무자 고객확인   매입 금융회사가 채무자당 한 번(기획 7.5절). 날짜·자료 이름·제재 대조 결과. 없으면 화면이 표시만 한다(막지 않는다)
//   감액 종결 동의    업체의 서면 동의가 있을 때만 감액 종결한다(운영 규칙). 동의가 없으면 화면이 감액 종결 단추를 막는다.
//                    프로그램의 settle_short 는 동의를 보지 않는다(업체 서명 명령은 설계)
//   등록 연체정보     업체가 기존 조회회사에 90일 연체를 직접 등록했다고 적어 두는 칸. 항적은 등록하지 않는다
//   배의 당사자       신고 대리점(채무자 아님) · 선주 · 관리회사(확정 그룹) · 계약 채무자(송장의 발주 회사). 모두 합성
//   기항 한 줄 출처   출처 · 기준 시각 · 선박 식별자 · 맞춘 결과(못 맞췄으면 까닭)
//
// 경로(app.ts 가 registerRecordRoutes 한 줄로 등록한다)
//   GET  /api/records/score-history?kind=vessel|debtor&key=
//   GET  /api/records/kyc                 모든 채무자의 고객확인(매입 금융회사 쪽이 아니면 날짜만)
//   GET  /api/records/debtor/:key         고객확인 + 이 회사가 계약 채무자인 배
//   POST /api/records/kyc/:key            고객확인 적기(매입 금융회사)
//   GET  /api/records/consent/:fp · POST  감액 종결 업체 동의 읽기·하기(그 채권의 업체)
//   GET  /api/records/credit/:fp  · POST  등록 연체정보 칸 읽기·적기(그 채권의 업체)
//   GET  /api/records/vessel/:key         배의 당사자와 기항 줄의 출처 표시
//   GET  /api/records/parties/:fp · POST  채권 한 건의 다섯 이름(G-044)
//   POST /api/records/group-basis/:key    채무자 그룹 근거(A-010, 매입 금융회사 쪽)
//   GET  /api/records/views/:fp · POST    심사 화면 첫 열람 기록(B-038)
//   GET  /api/records/biz-check/:fp       허가서 ⑥ 해시 ↔ 회원 등록 해시(A-023)
//   GET  /api/records/debtor-cases · POST /api/records/debtor-case/:key  채무자 여섯 경우(A-104, 매입 금융회사 쪽)
//   GET  /api/records/account-consent · POST  수납 계좌 조회 동의(A-047)
//   GET  /api/records/invoice-versions/:fp     송장 판본 장부(A-059)
//   GET  /api/records/measures            측정 세 지표(둘째 달 등록, 보완 요청, 만기까지 대조 끝 비율)
//   GET  /api/masters/:key · DELETE       배의 선장 이름 보기·지우기(G-047, 체인 키는 남음)
import { createHash } from 'node:crypto';
import { ST, groupKey, isZero, tier, type Note } from '@hangjeok/lib';
import type {
  CallMatchView, CreditRegInput, CreditRegView, CreditRegistration, DebtorKyc, DebtorRecords, KycInput, KycSanctions, ScoreHistory, ScorePoint,
  AccountConsent, AccountConsentInput, BizCheck, CaseNo, DebtorCase, DebtorCaseInput, DocView, InvoiceVersion, InvoiceVersions, FiveNames, GroupBasis, GroupBasisInput, MasterNames, Measures, NoteParties, ShortConsent, ShortConsentInput, VesselParties, VesselRecords,
} from '../../shared/records.ts';
import {
  CASE_NOS, DEBTOR_CASES, INVOICE_VERSIONS_NOTE, STATUS_NAME_KO,
  CONSENT_HINT, CONSENT_MISSING, CONSENT_STALE, CREDIT_REG_DAYS, SUPPLIER_BIZ, bizMaterial, FIVE_KEYS, MASTER_ERASED, MEASURES_METHOD, PAYER_HINT, differentPayer, invoiceToOf, partiesOf,
} from '../../shared/records.ts';
import type { ActionState } from '../../shared/types.ts';
import { hex, type Snapshot } from './chain.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import type { Store } from './store.ts';
import { groupScore, money, vesselView } from './views.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS score_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL, score INTEGER NOT NULL, label TEXT NOT NULL, tx TEXT
);
CREATE INDEX IF NOT EXISTS score_history_key ON score_history(kind, key);
CREATE TABLE IF NOT EXISTS debtor_kyc (
  debtor_key TEXT PRIMARY KEY, checked_on TEXT NOT NULL, material TEXT NOT NULL, sanctions TEXT NOT NULL, by_role TEXT NOT NULL, ts INTEGER NOT NULL, memo TEXT
);
CREATE TABLE IF NOT EXISTS short_consents (
  fp TEXT PRIMARY KEY, by_role TEXT NOT NULL, ts INTEGER NOT NULL, repaid_micro TEXT NOT NULL, face_micro TEXT NOT NULL, memo TEXT, sha256 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_regs (fp TEXT PRIMARY KEY, by_role TEXT NOT NULL, ts INTEGER NOT NULL, bureau TEXT NOT NULL, memo TEXT);
CREATE TABLE IF NOT EXISTS call_meta (
  vessel_key TEXT NOT NULL, arrival INTEGER NOT NULL, as_of INTEGER NOT NULL, record_name TEXT, PRIMARY KEY (vessel_key, arrival)
);
CREATE TABLE IF NOT EXISTS note_parties (
  fp TEXT PRIMARY KEY, owner TEXT NOT NULL, orderer TEXT NOT NULL, contract_debtor TEXT NOT NULL, invoice_to TEXT NOT NULL, remitter TEXT NOT NULL,
  by_role TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_basis (debtor_key TEXT PRIMARY KEY, material TEXT NOT NULL, dated TEXT NOT NULL, by_role TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS doc_views (fp TEXT NOT NULL, role TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (fp, role));
CREATE TABLE IF NOT EXISTS master_names (vessel_key TEXT PRIMARY KEY, erased_ts INTEGER NOT NULL, by_role TEXT NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS debtor_cases (debtor_key TEXT PRIMARY KEY, kase INTEGER NOT NULL, basis TEXT NOT NULL, by_role TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS account_consents (supplier TEXT PRIMARY KEY, dated TEXT NOT NULL, scope TEXT NOT NULL, by_role TEXT NOT NULL, ts INTEGER NOT NULL);
`;
const TABLES = ['score_history', 'debtor_kyc', 'short_consents', 'credit_regs', 'call_meta', 'note_parties', 'group_basis', 'master_names', 'doc_views', 'debtor_cases', 'account_consents'];

const ready = new WeakSet<Store>();
const lastScores = new WeakMap<Store, Map<string, number>>();
function db(ctx: Ctx) {
  const st = ctx.store;
  if (!ready.has(st)) {
    st.db.exec(SCHEMA);
    st.wipeHooks.push(() => { for (const t of TABLES) st.db.exec(`DELETE FROM ${t};`); lastScores.delete(st); });
    ready.add(st);
  }
  return st.db;
}

const START = 500;
const nowSec = () => Math.floor(Date.now() / 1000);
const staffKinds = new Set(['admin', 'attestor', 'operator']);
const isStaff = (ctx: Ctx, role: RoleId) => staffKinds.has(ctx.role(role).kind);

// ───────────── 점수 이력 ─────────────
function lastOf(ctx: Ctx): Map<string, number> {
  let m = lastScores.get(ctx.store);
  if (!m) {
    m = new Map();
    const rows = db(ctx).prepare('SELECT kind, key, score FROM score_history ORDER BY id').all() as { kind: string; key: string; score: number }[];
    for (const r of rows) m.set(`${r.kind}|${r.key}`, r.score);
    lastScores.set(ctx.store, m);
  }
  return m;
}

/** 거래 뒤(ops.run) 스냅숏에서 배·채무자 점수가 바뀌었으면 남긴다. 처음 보는 계정은 시작 점수(500)를 먼저 남긴다. 실패해도 거래에는 영향이 없다 */
export function recordScores(ctx: Ctx, s: Snapshot, label: string, tx: string | null) {
  try {
    const d = db(ctx);
    const last = lastOf(ctx);
    const ins = d.prepare('INSERT INTO score_history (kind, key, ts, score, label, tx) VALUES (?, ?, ?, ?, ?, ?)');
    const put = (kind: 'vessel' | 'debtor', key: string, score: number) => {
      const k = `${kind}|${key}`;
      const prev = last.get(k);
      if (prev === score) return;
      if (prev === undefined) {
        ins.run(kind, key, s.now, START, '시작 점수', null);
        last.set(k, START);
        if (score === START) return;
      }
      ins.run(kind, key, s.now, score, label, tx);
      last.set(k, score);
    };
    for (const [k, v] of s.vessels) put('vessel', k, v.score);
    for (const [k, g] of s.groups) put('debtor', k, groupScore(g));
  } catch { /* 기록 실패는 거래에 영향이 없다 */ }
}

export function scoreHistory(ctx: Ctx, kind: string, key: string): ScoreHistory {
  if (kind !== 'vessel' && kind !== 'debtor') fail(400, 'BadInput', 'kind 는 vessel 이나 debtor 입니다.');
  const k = (key ?? '').toLowerCase();
  const rows = db(ctx).prepare('SELECT ts, score, label, tx FROM score_history WHERE kind = ? AND key = ? ORDER BY id').all(kind, k) as { ts: number; score: number; label: string; tx: string | null }[];
  const points: ScorePoint[] = rows.map((r) => ({ ts: r.ts, score: r.score, grade: tier(r.score), label: r.label, tx: r.tx }));
  return {
    kind: kind as ScoreHistory['kind'], key: k, points,
    method: '거래가 들어갈 때마다 서버가 계정을 읽어 점수가 바뀐 때만 남긴 체인 밖 기록입니다. 체인 계정에는 지금 점수만 있습니다.',
  };
}

// ───────────── 채무자 고객확인 ─────────────
type KycRow = { debtor_key: string; checked_on: string; material: string; sanctions: string; by_role: string; ts: number; memo: string | null };
/** 합성 채무자(시드)의 고객확인. 신규 회사(업체가 마법사에서 새로 적은 이름)는 기록이 없어 화면에 "고객확인 기록 없음"이 보인다 */
const SEED_KYC: Record<string, { daysAgo: number; material: string }> = {
  'SYN-COMPANY-M': { daysAgo: 40, material: '국외기업 신용조사 보고서(합성 견본)' },
  'SYN-COMPANY-B': { daysAgo: 35, material: '국외기업 신용조사 보고서(합성 견본)' },
  'SYN-COMPANY-C': { daysAgo: 30, material: '국외기업 신용조사 보고서(합성 견본)' },
  'SYN-COMPANY-A': { daysAgo: 20, material: '국외기업 신용조사 보고서(합성 견본)' },
  'SYN-COMPANY-D': { daysAgo: 25, material: '국외기업 신용조사 보고서(합성 견본)' },
};
const dateAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
function ensureKycSeed(ctx: Ctx) {
  const d = db(ctx);
  const ins = d.prepare('INSERT OR IGNORE INTO debtor_kyc (debtor_key, checked_on, material, sanctions, by_role, ts, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const row of ctx.store.debtors()) {
    const s = SEED_KYC[row.company_no];
    if (s) ins.run(row.key, dateAgo(s.daysAgo), s.material, 'clear', 'admin', nowSec() - s.daysAgo * 86_400, '합성 자료(시드)');
  }
}
function kycView(ctx: Ctx, r: KycRow, role: RoleId): DebtorKyc {
  const full: DebtorKyc = {
    debtorKey: r.debtor_key, checkedOn: r.checked_on, material: r.material, sanctions: r.sanctions as KycSanctions,
    by: r.by_role, byLabel: ctx.roleDefs().find((x) => x.id === r.by_role)?.label, ts: r.ts, ...(r.memo ? { memo: r.memo } : {}),
  };
  if (isStaff(ctx, role)) return full;
  // 매입 금융회사 쪽이 아니면 했는지와 날짜만 보인다(자료 이름·제재 대조 결과는 금융회사 내부 기록)
  return { debtorKey: full.debtorKey, checkedOn: full.checkedOn, material: '', sanctions: 'unchecked', by: '', ts: full.ts, limited: true };
}
export function kycAll(ctx: Ctx, role: RoleId): DebtorKyc[] {
  ensureKycSeed(ctx);
  return (db(ctx).prepare('SELECT * FROM debtor_kyc').all() as KycRow[]).map((r) => kycView(ctx, r, role));
}
function kycOne(ctx: Ctx, key: string, role: RoleId): DebtorKyc | null {
  ensureKycSeed(ctx);
  const r = db(ctx).prepare('SELECT * FROM debtor_kyc WHERE debtor_key = ?').get(key.toLowerCase()) as KycRow | undefined;
  return r ? kycView(ctx, r, role) : null;
}
export function saveKyc(ctx: Ctx, role: RoleId, key: string, body: KycInput): { ok: true; tx: string; kyc: DebtorKyc } {
  if (ctx.role(role).kind !== 'admin') fail(403, 'RoleNotAllowed', '고객확인은 매입 금융회사(관리자)가 적습니다.', '매입 금융회사 역할로 바꾸세요.');
  const k = (key ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(k)) fail(400, 'BadInput', '채무자 지문은 64자 16진수입니다.');
  if (!ctx.store.debtor(k)) fail(404, 'DebtorNotFound', '그런 채무자가 없습니다.');
  const material = String(body?.material ?? '').trim().slice(0, 120);
  if (!material) fail(400, 'BadInput', '확인 자료 이름을 적으세요(예: 신용조사 보고서).');
  const sanctions = body?.sanctions;
  if (sanctions !== 'clear' && sanctions !== 'hit' && sanctions !== 'unchecked') fail(400, 'BadInput', '제재 대조 결과는 clear, hit, unchecked 중 하나입니다.');
  const checkedOn = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.checkedOn ?? '')) ? String(body.checkedOn) : dateAgo(0);
  const memo = String(body?.memo ?? '').trim().slice(0, 200) || null;
  ensureKycSeed(ctx);
  db(ctx).prepare(`INSERT INTO debtor_kyc (debtor_key, checked_on, material, sanctions, by_role, ts, memo) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(debtor_key) DO UPDATE SET checked_on = excluded.checked_on, material = excluded.material, sanctions = excluded.sanctions,
      by_role = excluded.by_role, ts = excluded.ts, memo = excluded.memo`).run(k, checkedOn, material, sanctions!, role, nowSec(), memo);
  ctx.emit({ type: 'changed' });
  return { ok: true, tx: '', kyc: kycOne(ctx, k, role)! };
}

// ───────────── 감액 종결 업체 동의 ─────────────
type ConsentRow = { fp: string; by_role: string; ts: number; repaid_micro: string; face_micro: string; memo: string | null; sha256: string };
function consentRow(ctx: Ctx, fp: string): ConsentRow | undefined {
  return db(ctx).prepare('SELECT * FROM short_consents WHERE fp = ?').get(fp) as ConsentRow | undefined;
}
function consentView(ctx: Ctx, r: ConsentRow): ShortConsent {
  return {
    fp: r.fp, by: r.by_role, byLabel: ctx.roleDefs().find((x) => x.id === r.by_role)?.label, ts: r.ts,
    repaid: money(r.repaid_micro), face: money(r.face_micro), sha256: r.sha256, ...(r.memo ? { memo: r.memo } : {}),
  };
}
/** 동의가 지금 받은 돈과 맞는가(동의한 뒤 돈이 더 들어오면 다시 동의받는다) */
function consentValid(r: ConsentRow | undefined, n: Note) { return Boolean(r && BigInt(r.repaid_micro) === n.repaid); }

async function loadNote(ctx: Ctx, fp: string) {
  if (!/^[0-9a-f]{64}$/i.test(fp ?? '')) fail(400, 'BadFingerprint', '채권 지문은 64자 16진수입니다.');
  const s = await ctx.chain.snapshot(0);
  const n = s.notes.get(fp.toLowerCase());
  if (!n) fail(404, 'NoteNotFound', '그런 채권이 체인에 없습니다.');
  return { s, n: n!, fp: fp.toLowerCase() };
}
function ownerOrStaff(ctx: Ctx, role: RoleId, n: Note, what: string) {
  const own = ctx.role(role).kind === 'supplier' && ctx.pubkey(role).equals(n.supplier);
  if (!own && !isStaff(ctx, role)) fail(403, 'RoleNotAllowed', `${what}은(는) 그 채권의 업체와 매입 금융회사 쪽만 봅니다.`);
  return own;
}

export async function getConsent(ctx: Ctx, role: RoleId, fp: string): Promise<ShortConsent | null> {
  const { n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '감액 종결 동의');
  const r = consentRow(ctx, f);
  return r ? { ...consentView(ctx, r), valid: consentValid(r, n) } : null;
}
export async function giveConsent(ctx: Ctx, role: RoleId, fp: string, body: ShortConsentInput) {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  if (!ownerOrStaff(ctx, role, n, '감액 종결 동의')) fail(403, 'RoleNotAllowed', '감액 종결 동의는 그 채권을 올린 업체가 합니다.', '업체 역할로 바꾸세요.');
  if (n.advance === 0n || (n.status !== ST.ADVANCED && n.status !== ST.OVERDUE)) fail(409, 'BadStatus', '선지급한 열린 채권에만 감액 종결 동의를 합니다.');
  if (n.repaid === 0n) fail(409, 'NothingPaid', '들어온 돈이 없어 감액 종결을 할 수 없습니다.');
  const memo = String(body?.memo ?? '').trim().slice(0, 200) || null;
  const ts = s.now;
  // 동의서 한 장의 지문(체인 밖). 채권·받은 돈·액면·업체·시각을 묶는다
  const sha = createHash('sha256').update(['short-consent', f, n.repaid.toString(), n.face.toString(), role, ts, memo ?? ''].join('|')).digest('hex');
  db(ctx).prepare(`INSERT INTO short_consents (fp, by_role, ts, repaid_micro, face_micro, memo, sha256) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fp) DO UPDATE SET by_role = excluded.by_role, ts = excluded.ts, repaid_micro = excluded.repaid_micro, face_micro = excluded.face_micro,
      memo = excluded.memo, sha256 = excluded.sha256`).run(f, role, ts, n.repaid.toString(), n.face.toString(), memo, sha);
  ctx.store.audit({ ts, fp: f, subject: null, role, action: 'short_consent', label: `감액 종결 업체 동의(체인 밖, 받은 돈 $${(Number(n.repaid) / 1e6).toLocaleString('en-US')})`, tx: null, ok: 1, error: null });
  ctx.emit({ type: 'note', fp: f });
  return { ok: true as const, tx: '', consent: { ...consentView(ctx, consentRow(ctx, f)!), valid: true } };
}

/** views.actionsFor 가 부른다: 프로그램이 받을 감액 종결이라도 업체 동의가 없거나 낡았으면 화면이 막는다(체인 밖 운영 규칙) */
export function consentGate(ctx: Ctx, n: Note, a: ActionState): ActionState {
  if (!a.enabled) return a;
  try {
    const r = consentRow(ctx, hex(n.fingerprint));
    if (consentValid(r, n)) return { ...a, label: '감액 종결(업체 동의 있음)' };
    return {
      ...a, enabled: false, code: 'ShortConsentMissing',
      reason: r ? CONSENT_STALE : CONSENT_MISSING, hint: CONSENT_HINT,
    };
  } catch { return a; }
}

// ───────────── 등록 연체정보 ─────────────
const REG_DAYS = CREDIT_REG_DAYS;
type CreditRow = { fp: string; by_role: string; ts: number; bureau: string; memo: string | null };
export async function creditView(ctx: Ctx, role: RoleId, fp: string): Promise<CreditRegView> {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '등록 연체정보 칸');
  return creditOf(ctx, s, n, f);
}
function creditOf(ctx: Ctx, s: Snapshot, n: Note, f: string): CreditRegView {
  const spd = ctx.secondsPerDay;
  const open = n.status === ST.ADVANCED || n.status === ST.OVERDUE || n.status === ST.DEFAULTED || n.status === ST.REGISTERED;
  const days = open && s.now > Number(n.dueTs) ? Math.floor((s.now - Number(n.dueTs)) / spd) : null;
  const reasons: string[] = [];
  if (!open) reasons.push(n.status === ST.DISPUTED ? '분쟁 중인 건은 등록하지 않습니다' : '닫힌 채권입니다');
  if (n.status === ST.DISPUTED && reasons.length === 0) reasons.push('분쟁 중인 건은 등록하지 않습니다');
  if (open && n.repaid >= n.face) reasons.push('남은 돈이 없습니다');
  if (open && (days ?? -1) < REG_DAYS) reasons.push(`만기 뒤 ${REG_DAYS}일이 지나야 합니다(지금 ${days === null ? '만기 전' : `${days}일`}, 시연 날짜)`);
  const r = db(ctx).prepare('SELECT * FROM credit_regs WHERE fp = ?').get(f) as CreditRow | undefined;
  return {
    fp: f, daysPastDue: days, needDays: REG_DAYS, eligible: reasons.length === 0, reasons,
    record: r ? { fp: r.fp, by: r.by_role, ts: r.ts, bureau: r.bureau, ...(r.memo ? { memo: r.memo } : {}) } as CreditRegistration : null,
  };
}
export async function saveCredit(ctx: Ctx, role: RoleId, fp: string, body: CreditRegInput & { notified?: boolean; objectionClosed?: boolean }) {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  if (!ownerOrStaff(ctx, role, n, '등록 연체정보 칸')) fail(403, 'RoleNotAllowed', '등록 연체정보는 그 채권의 업체가 조회회사에 직접 등록하고 여기 적어 둡니다.');
  const v = creditOf(ctx, s, n, f);
  if (!v.eligible) fail(409, 'NotEligible', `아직 등록할 수 없습니다: ${v.reasons.join(', ')}.`);
  if (!body?.notified || !body?.objectionClosed) fail(400, 'BadInput', '사전 통지를 보냈고 이의 기간이 끝났는지 확인해야 적습니다.');
  const bureau = String(body?.bureau ?? '').trim().slice(0, 80);
  if (!bureau) fail(400, 'BadInput', '등록한 조회회사 이름을 적으세요.');
  const memo = String(body?.memo ?? '').trim().slice(0, 200) || null;
  db(ctx).prepare(`INSERT INTO credit_regs (fp, by_role, ts, bureau, memo) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(fp) DO UPDATE SET by_role = excluded.by_role, ts = excluded.ts, bureau = excluded.bureau, memo = excluded.memo`).run(f, role, s.now, bureau, memo);
  ctx.store.audit({ ts: s.now, fp: f, subject: null, role, action: 'credit_reg', label: `등록 연체정보 기록(업체가 ${bureau}에 직접 등록, 체인 밖)`, tx: null, ok: 1, error: null });
  ctx.emit({ type: 'note', fp: f });
  return { ok: true as const, tx: '', credit: creditOf(ctx, s, n, f) };
}

// ───────────── 배의 당사자와 기항 줄 출처 ─────────────

function vesselParties(ctx: Ctx, s: Snapshot, key: string): VesselParties {
  const row = ctx.store.vessel(key);
  const v = s.vessels.get(key);
  const p = partiesOf(row?.label);
  const gk = v && !isZero(v.confirmedGroup) ? hex(v.confirmedGroup) : row?.group_key ?? null;
  const debtors = new Map<string, string>();
  for (const n of s.notes.values()) {
    if (hex(n.vesselKey) !== key || n.status === ST.CANCELLED) continue;
    const dk = !isZero(n.debtorKey) ? hex(n.debtorKey) : ctx.store.note(hex(n.fingerprint))?.debtor_key ?? null;
    if (!dk) continue;
    const name = ctx.store.debtor(dk)?.name ?? ctx.store.note(hex(n.fingerprint))?.debtor_name ?? null;
    if (name) debtors.set(dk, name);
  }
  return { vesselKey: key, owner: p.owner, agent: p.agent, manager: gk ? ctx.store.debtor(gk)?.name ?? null : null, debtors: [...debtors].map(([k, name]) => ({ key: k, name })) };
}

export async function vesselRecords(ctx: Ctx, keyIn: string): Promise<VesselRecords> {
  const key = (ctx.store.vesselByAny(keyIn)?.key ?? keyIn ?? '').toLowerCase();
  const s = await ctx.chain.snapshot();
  const v = vesselView(ctx, s, key);
  if (!v) fail(404, 'VesselNotFound', '그런 배가 없습니다.');
  const d = db(ctx);
  const row = ctx.store.vessel(key);
  const parties = vesselParties(ctx, s, key);
  const th = s.config?.threshold ?? 2;
  const gap = s.config?.minCallGap ?? 6 * 3600;
  const meta = new Map((d.prepare('SELECT * FROM call_meta WHERE vessel_key = ?').all(key) as { arrival: number; as_of: number; record_name: string | null }[]).map((m) => [m.arrival, m]));
  const insMeta = d.prepare('INSERT OR IGNORE INTO call_meta (vessel_key, arrival, as_of, record_name) VALUES (?, ?, ?, NULL)');
  const confirmed = (v!.calls ?? []).filter((c) => c.confirmed).map((c) => c.arrival);
  const calls: CallMatchView[] = (v!.calls ?? []).map((c) => {
    let m = meta.get(c.arrival);
    if (!m) { insMeta.run(key, c.arrival, nowSec()); m = { arrival: c.arrival, as_of: nowSec(), record_name: null }; }
    const pr = c.publicRecord;
    const recName = m.record_name ?? pr?.vesselName ?? '';
    const prevConfirmed = Math.max(0, ...confirmed.filter((a) => a < c.arrival));
    let matched = false;
    let reason: string;
    if (c.confirmed && pr) { matched = true; reason = '맞춤: 공개 기록 줄의 선명, 호출부호, 입항 시각으로 운영자(자리 0)가 서명'; }
    else if (c.confirmed) { matched = false; reason = '공개 기록에 맞는 줄 없음(입항신고번호를 찾지 못함). 서명은 있음'; }
    else if (pr && row && recName && recName !== row.name) reason = `못 맞춤: 선명 불일치(공개 기록 "${recName}", 배 "${row.name}")`;
    else if (c.arrival > s.now) reason = '못 맞춤: 시각 밖(아직 오지 않은 입항 시각)';
    else if (prevConfirmed && c.arrival < prevConfirmed + gap) reason = `못 맞춤: 시각 밖(직전 확정 입항과 ${Math.round(gap / 3600)}시간 안, BadArrivalOrder)`;
    else if (c.needsSlot0) reason = '못 맞춤: 자리 0(공개 기록 대조) 서명 없음';
    else if ((c.votes ?? []).length > 0) reason = `맞추는 중: 서명 ${(c.votes ?? []).length}/${th}(자리 0 포함)`;
    else reason = '아직 맞추지 않음: 운영자(자리 0)의 입항 서명 대기';
    return {
      arrival: c.arrival, source: pr?.source ?? '체인 기항 계정(공개 기록 줄 없음)', asOf: m.as_of,
      idType: pr ? '입항신고번호, 호출부호' : '체인 기항 계정', idValue: pr ? `${pr.entryNo ?? '-'}, ${pr.callSign ?? row?.call_sign ?? '-'}` : '-',
      agent: pr ? parties.agent : undefined, matched, reason,
    };
  });
  return { parties, calls };
}

/** 시드: 공개 기록 줄에 적힌 선명이 배 이름과 다른 예(선명 불일치) */
export function seedRecordName(ctx: Ctx, vesselKey: string, arrival: number, name: string) {
  db(ctx).prepare(`INSERT INTO call_meta (vessel_key, arrival, as_of, record_name) VALUES (?, ?, ?, ?)
    ON CONFLICT(vessel_key, arrival) DO UPDATE SET record_name = excluded.record_name`).run(vesselKey, arrival, nowSec(), name);
}

export async function debtorRecords(ctx: Ctx, role: RoleId, key: string): Promise<DebtorRecords> {
  const k = (key ?? '').toLowerCase();
  const s = await ctx.chain.snapshot();
  const vessels: DebtorRecords['vessels'] = [];
  const seen = new Set<string>();
  for (const n of s.notes.values()) {
    const dk = !isZero(n.debtorKey) ? hex(n.debtorKey) : ctx.store.note(hex(n.fingerprint))?.debtor_key ?? null;
    const vk = hex(n.vesselKey);
    if (dk !== k || seen.has(vk) || n.status === ST.CANCELLED) continue;
    seen.add(vk);
    const row = ctx.store.vessel(vk);
    const p = partiesOf(row?.label);
    vessels.push({ key: vk, name: row?.name ?? vk.slice(0, 8), agent: p.agent, owner: p.owner });
  }
  return { kyc: kycOne(ctx, k, role), groupBasis: isStaff(ctx, role) ? basisOne(ctx, k) : null, debtorCase: isStaff(ctx, role) ? caseOne(ctx, k) : null, vessels: vessels.sort((a, b) => a.name.localeCompare(b.name)) };
}

// ───────────── 다섯 이름(G-044) ─────────────
type PartiesRow = { fp: string; owner: string; orderer: string; contract_debtor: string; invoice_to: string; remitter: string; by_role: string; ts: number };
export async function noteParties(ctx: Ctx, role: RoleId, fp: string): Promise<NoteParties> {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '다섯 이름');
  return partiesOfNote(ctx, s, n, f);
}
function partiesOfNote(ctx: Ctx, _s: Snapshot, n: Note, f: string): NoteParties {
  const r = db(ctx).prepare('SELECT * FROM note_parties WHERE fp = ?').get(f) as PartiesRow | undefined;
  const row = ctx.store.note(f);
  const debtor = row?.debtor_name ?? '';
  const v = ctx.store.vessel(hex(n.vesselKey));
  const names: FiveNames = r
    ? { owner: r.owner, orderer: r.orderer, contractDebtor: r.contract_debtor, invoiceTo: r.invoice_to, remitter: r.remitter }
    : { owner: partiesOf(v?.label).owner, orderer: debtor, contractDebtor: debtor, invoiceTo: invoiceToOf(row?.recipient ?? 'buyer', debtor), remitter: '' };
  return { fp: f, names, saved: Boolean(r), ...(r ? { by: r.by_role, ts: r.ts } : {}), payingAgent: differentPayer(names.remitter, names.contractDebtor) };
}
export async function saveNoteParties(ctx: Ctx, role: RoleId, fp: string, body: Partial<FiveNames>) {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  const own = ownerOrStaff(ctx, role, n, '다섯 이름');
  if (!own && ctx.role(role).kind !== 'admin') fail(403, 'RoleNotAllowed', '다섯 이름은 그 채권의 업체나 매입 금융회사가 적습니다.');
  const cur = partiesOfNote(ctx, s, n, f).names;
  const v: FiveNames = { ...cur };
  for (const k of FIVE_KEYS) if (typeof body[k] === 'string') v[k] = String(body[k]).trim().slice(0, 120);
  if (!v.contractDebtor) fail(400, 'BadInput', '계약상 채무자 칸은 비울 수 없습니다.');
  db(ctx).prepare(`INSERT INTO note_parties (fp, owner, orderer, contract_debtor, invoice_to, remitter, by_role, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fp) DO UPDATE SET owner = excluded.owner, orderer = excluded.orderer, contract_debtor = excluded.contract_debtor,
    invoice_to = excluded.invoice_to, remitter = excluded.remitter, by_role = excluded.by_role, ts = excluded.ts`)
    .run(f, v.owner, v.orderer, v.contractDebtor, v.invoiceTo, v.remitter, role, s.now);
  const out = partiesOfNote(ctx, s, n, f);
  ctx.store.audit({ ts: s.now, fp: f, subject: 'note', role, action: 'note_parties', label: `다섯 이름 적기(체인 밖)${out.payingAgent ? ', 돈 보낸 회사가 채무자와 다름: 지급 대리인 확인' : ''}`, tx: null, ok: 1, error: null });
  return { ok: true as const, tx: '', parties: out };
}

/** 은행 줄의 송금인이 계약상 채무자(다섯 이름, 없으면 송장의 발주 회사)와 다르면 줄 이름에 붙이는 말. bank.ts 가 부른다 */
export function payerHint(ctx: Ctx, fp: string, remitter: string): string {
  const r = db(ctx).prepare('SELECT contract_debtor FROM note_parties WHERE fp = ?').get(fp) as { contract_debtor: string } | undefined;
  const debtor = r?.contract_debtor ?? ctx.store.note(fp)?.debtor_name ?? '';
  return debtor && differentPayer(remitter, debtor) ? PAYER_HINT : '';
}

// ───────────── 채무자 그룹 근거(A-010) ─────────────
type BasisRow = { debtor_key: string; material: string; dated: string; by_role: string; ts: number };
function ensureBasisSeed(ctx: Ctx) {
  const ins = db(ctx).prepare('INSERT OR IGNORE INTO group_basis (debtor_key, material, dated, by_role, ts) VALUES (?, ?, ?, ?, ?)');
  for (const [companyNo, x] of Object.entries(SEED_KYC)) ins.run(debtorKeyOf(companyNo), '그룹 관계 확인서(등기 사항, 지분 관계, 합성 견본)', dateAgo(x.daysAgo + 3), 'att1', nowSec() - (x.daysAgo + 3) * 86_400);
}
function basisOne(ctx: Ctx, key: string): GroupBasis | null {
  ensureBasisSeed(ctx);
  const r = db(ctx).prepare('SELECT * FROM group_basis WHERE debtor_key = ?').get(key) as BasisRow | undefined;
  if (!r) return null;
  return { debtorKey: r.debtor_key, material: r.material, dated: r.dated, by: r.by_role, byLabel: ctx.role(r.by_role as RoleId)?.label, ts: r.ts };
}
export function saveGroupBasis(ctx: Ctx, role: RoleId, key: string, body: GroupBasisInput) {
  if (!isStaff(ctx, role)) fail(403, 'RoleNotAllowed', '그룹 근거는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 적습니다.');
  const k = (key ?? '').toLowerCase();
  if (!ctx.store.debtor(k)) fail(404, 'DebtorNotFound', '그런 채무자가 없습니다.');
  const material = String(body?.material ?? '').trim().slice(0, 120);
  if (!material) fail(400, 'BadInput', '근거 서류 이름을 적으세요.');
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(body?.dated ?? '') ? body.dated! : dateAgo(0);
  ensureBasisSeed(ctx);
  db(ctx).prepare(`INSERT INTO group_basis (debtor_key, material, dated, by_role, ts) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(debtor_key) DO UPDATE SET material = excluded.material, dated = excluded.dated, by_role = excluded.by_role, ts = excluded.ts`).run(k, material, dated, role, nowSec());
  return { ok: true as const, tx: '', groupBasis: basisOne(ctx, k)! };
}

// ───────────── 선장 이름 지우기(G-047) ─────────────
export function masterNames(ctx: Ctx, role: RoleId, vesselKey: string): MasterNames {
  if (!isStaff(ctx, role)) fail(403, 'RoleNotAllowed', '선장 이름은 매입 금융회사 쪽만 봅니다.');
  const v = ctx.store.vessel(vesselKey) ?? ctx.store.vessels().find((x) => x.label === vesselKey);
  if (!v) fail(404, 'VesselNotFound', '그런 배가 없습니다.');
  const names = new Set<string>();
  let permits = 0;
  for (const p of ctx.store.permits()) {
    if (p.vessel_key !== v!.key) continue;
    permits++;
    try { const nm = JSON.parse(p.fields)?.master?.name; if (nm && nm !== MASTER_ERASED) names.add(nm); } catch { /* 칸 없음 */ }
  }
  const e = db(ctx).prepare('SELECT erased_ts FROM master_names WHERE vessel_key = ?').get(v!.key) as { erased_ts: number } | undefined;
  return { vesselKey: v!.key, names: [...names], permits, erasedTs: e?.erased_ts ?? null };
}
export function eraseMasterNames(ctx: Ctx, role: RoleId, vesselKey: string) {
  if (ctx.role(role).kind !== 'admin') fail(403, 'RoleNotAllowed', '선장 이름 지우기는 매입 금융회사(관리자)가 합니다.');
  const before = masterNames(ctx, role, vesselKey);
  const upd = ctx.store.db.prepare('UPDATE permits SET fields = ? WHERE permit_key = ?');
  for (const p of ctx.store.permits()) {
    if (p.vessel_key !== before.vesselKey) continue;
    try {
      const f = JSON.parse(p.fields);
      if (f?.master?.name && f.master.name !== MASTER_ERASED) { f.master.name = MASTER_ERASED; upd.run(JSON.stringify(f), p.permit_key); }
    } catch { /* 칸 없음 */ }
  }
  const ts = nowSec();
  db(ctx).prepare(`INSERT INTO master_names (vessel_key, erased_ts, by_role, count) VALUES (?, ?, ?, ?)
    ON CONFLICT(vessel_key) DO UPDATE SET erased_ts = excluded.erased_ts, by_role = excluded.by_role, count = master_names.count + excluded.count`).run(before.vesselKey, ts, role, before.names.length);
  ctx.store.audit({ ts, fp: null, subject: 'vessel', role, action: 'master_erase', label: `선장 이름 ${before.names.length}개 지움(체인 밖, 체인 키는 남음)`, tx: null, ok: 1, error: null });
  return { ok: true as const, tx: '', masters: masterNames(ctx, role, before.vesselKey) };
}

// ───────────── 서류 열람(B-038) ─────────────
/** 심사 화면을 처음 연 시각을 남긴다(역할마다 한 번). 매입 금융회사 쪽만 */
export async function docViews(ctx: Ctx, role: RoleId, fp: string, mark: boolean): Promise<DocView[]> {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '서류 열람 기록');
  if (mark && isStaff(ctx, role)) db(ctx).prepare('INSERT OR IGNORE INTO doc_views (fp, role, ts) VALUES (?, ?, ?)').run(f, role, s.now);
  return (db(ctx).prepare('SELECT * FROM doc_views WHERE fp = ? ORDER BY ts').all(f) as { fp: string; role: string; ts: number }[])
    .map((r) => ({ fp: r.fp, role: r.role, roleLabel: ctx.role(r.role as RoleId)?.label, ts: r.ts }));
}

// ───────────── ⑥ 사업자등록번호 ↔ 회원 등록 해시(A-023) ─────────────
const bizHash = (s: string) => createHash('sha256').update(bizMaterial(s)).digest();
/** 합성 업체의 회원 등록 해시(id_hash). 모르는 역할이면 null(프로그램의 자리 채움 값이 들어간다) */
export function supplierIdHash(roleId: string): Buffer | null {
  const b = SUPPLIER_BIZ[roleId];
  return b ? bizHash(b) : null;
}
export async function bizCheck(ctx: Ctx, role: RoleId, fp: string): Promise<BizCheck> {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '사업자등록번호 대조');
  const row = ctx.store.note(f);
  const permit = row ? ctx.store.permit(row.permit_key) : undefined;
  let written: string | null = null;
  try { written = permit ? (JSON.parse(permit.fields)?.bizRegNo ?? null) : null; } catch { written = null; }
  const m = s.members.get(n.supplier.toBase58());
  const memberHash = m ? m.idHash.toString('hex') : null;
  const writtenHash = written && /\d/.test(written) ? bizHash(written).toString('hex') : null;
  const match = writtenHash && memberHash ? writtenHash === memberHash : null;
  return {
    fp: f, written, writtenHash, memberHash, match,
    note: match === null ? '대조할 값이 없습니다(⑥ 비어 있음 또는 회원 계정 없음).' : match ? '허가서 ⑥의 해시가 회원 등록 해시와 같습니다.' : '허가서 ⑥의 해시가 회원 등록 해시와 다릅니다. 원본 사업자등록증을 확인하세요.',
  };
}

// ───────────── 채무자 여섯 경우(A-104) ─────────────
type CaseRow = { debtor_key: string; kase: number; basis: string; by_role: string; ts: number };
const caseView = (ctx: Ctx, r: CaseRow): DebtorCase => ({ debtorKey: r.debtor_key, kase: r.kase as CaseNo, basis: r.basis, by: r.by_role, byLabel: ctx.role(r.by_role as RoleId)?.label, ts: r.ts });
function caseOne(ctx: Ctx, key: string): DebtorCase | null {
  const r = db(ctx).prepare('SELECT * FROM debtor_cases WHERE debtor_key = ?').get(key) as CaseRow | undefined;
  return r ? caseView(ctx, r) : null;
}
export function debtorCases(ctx: Ctx, role: RoleId): DebtorCase[] {
  if (!isStaff(ctx, role)) fail(403, 'RoleNotAllowed', '채무자 분류는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 봅니다.');
  return (db(ctx).prepare('SELECT * FROM debtor_cases').all() as CaseRow[]).map((r) => caseView(ctx, r));
}
export function saveDebtorCase(ctx: Ctx, role: RoleId, key: string, body: DebtorCaseInput) {
  if (!isStaff(ctx, role)) fail(403, 'RoleNotAllowed', '채무자 분류는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 적습니다.');
  const k = (key ?? '').toLowerCase();
  if (!ctx.store.debtor(k)) fail(404, 'DebtorNotFound', '그런 채무자가 없습니다.');
  const kase = Number(body?.kase);
  if (!CASE_NOS.includes(kase as CaseNo)) fail(400, 'BadInput', '경우는 1~6 가운데 하나입니다(기획 4.3절).');
  const basis = String(body?.basis ?? '').trim().slice(0, 160);
  if (!basis) fail(400, 'BadInput', '무엇을 보고 나눴는지(서류 이름) 적으세요.');
  db(ctx).prepare(`INSERT INTO debtor_cases (debtor_key, kase, basis, by_role, ts) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(debtor_key) DO UPDATE SET kase = excluded.kase, basis = excluded.basis, by_role = excluded.by_role, ts = excluded.ts`).run(k, kase, basis, role, nowSec());
  ctx.store.audit({ ts: nowSec(), fp: null, subject: k, role, action: 'debtor_case', label: `채무자 분류: ${DEBTOR_CASES[kase as CaseNo].name}(체인 밖)`, tx: null, ok: 1, error: null });
  return { ok: true as const, tx: '', debtorCase: caseOne(ctx, k)! };
}

// ───────────── 수납 계좌 조회 동의(A-047) ─────────────
type AcctRow = { supplier: string; dated: string; scope: string; by_role: string; ts: number };
const acctView = (ctx: Ctx, r: AcctRow): AccountConsent => ({
  supplier: r.supplier, supplierLabel: ctx.label(r.supplier), dated: r.dated, scope: r.scope, by: r.by_role, byLabel: ctx.role(r.by_role as RoleId)?.label, ts: r.ts,
});
/** 업체는 자기 것, 매입 금융회사 쪽은 전부 */
export function accountConsents(ctx: Ctx, role: RoleId): AccountConsent[] {
  const kind = ctx.role(role).kind;
  const rows = db(ctx).prepare('SELECT * FROM account_consents ORDER BY ts').all() as AcctRow[];
  if (isStaff(ctx, role)) return rows.map((r) => acctView(ctx, r));
  if (kind === 'supplier') { const me = ctx.pubkey(role).toBase58(); return rows.filter((r) => r.supplier === me).map((r) => acctView(ctx, r)); }
  return fail(403, 'RoleNotAllowed', '수납 계좌 조회 동의는 그 업체와 매입 금융회사 쪽만 봅니다.');
}
/** 업체가 자기 계좌에 대해 적거나, 관리자가 받은 동의서를 보고 적는다 */
export function saveAccountConsent(ctx: Ctx, role: RoleId, body: AccountConsentInput) {
  const kind = ctx.role(role).kind;
  let supplier: string;
  if (kind === 'supplier') supplier = ctx.pubkey(role).toBase58();
  else if (kind === 'admin') {
    const t = String(body?.supplier ?? '');
    const r = ctx.roleDefs().find((x) => x.kind === 'supplier' && (x.id === t || ctx.pubkey(x.id as RoleId).toBase58() === t));
    if (!r) fail(400, 'BadInput', 'supplier(업체 역할 id 나 공개 키)가 필요합니다.');
    supplier = ctx.pubkey(r!.id as RoleId).toBase58();
  } else return fail(403, 'RoleNotAllowed', '수납 계좌 조회 동의는 업체나 매입 금융회사(관리자)가 적습니다.');
  const scope = String(body?.scope ?? '').trim().slice(0, 160);
  if (!scope) fail(400, 'BadInput', '조회 범위(계좌, 기간, 건)를 적으세요.');
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(body?.dated ?? '') ? body.dated! : dateAgo(0);
  db(ctx).prepare(`INSERT INTO account_consents (supplier, dated, scope, by_role, ts) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(supplier) DO UPDATE SET dated = excluded.dated, scope = excluded.scope, by_role = excluded.by_role, ts = excluded.ts`).run(supplier, dated, scope, role, nowSec());
  ctx.store.audit({ ts: nowSec(), fp: null, subject: supplier, role, action: 'account_consent', label: `수납 계좌 조회 동의 기록: ${dated}, ${scope}(체인 밖)`, tx: null, ok: 1, error: null });
  const r = db(ctx).prepare('SELECT * FROM account_consents WHERE supplier = ?').get(supplier) as AcctRow;
  return { ok: true as const, tx: '', consent: acctView(ctx, r) };
}

// ───────────── 송장 판본 장부(A-059) ─────────────
const CLOSE_WHY: Record<string, string> = { cancel_unadvanced: '선지급 전 취소', resolve_dispute: '분쟁 인용(채권 취소)', dismiss_unadvanced_dispute: '분쟁 기각(선지급 전)' };
export async function invoiceVersions(ctx: Ctx, role: RoleId, fp: string): Promise<InvoiceVersions> {
  const { s, n, fp: f } = await loadNote(ctx, fp);
  ownerOrStaff(ctx, role, n, '송장 판본');
  const row = ctx.store.note(f);
  const invoiceNo = row?.invoice_no ?? '';
  const supplier = n.supplier.toBase58();
  const same = ctx.store.notes().filter((r) => r.supplier === supplier && (r.invoice_no ?? '') === invoiceNo && s.notes.has(r.fp))
    .sort((a, b) => a.created_ts - b.created_ts || a.fp.localeCompare(b.fp));
  let prev: InvoiceVersion | null = null;
  const versions: InvoiceVersion[] = [];
  for (const [i, r] of same.entries()) {
    const cn = s.notes.get(r.fp)!;
    const status = STATUS_NAME_KO(cn.status);
    const sha = ctx.store.filesOf(r.fp).filter((x) => x.kind === 'invoice').at(-1)?.sha256 ?? null;
    const closing = ctx.store.auditOf(r.fp).filter((a) => a.ok && CLOSE_WHY[a.action]).at(-1);
    const cancelled = cn.status === ST.CANCELLED;
    const reason = i === 0 ? '첫 등록' : prev && prev.closedTs ? `재등록(앞 판본 ${prev.closedWhy ?? '닫힘'} 뒤)` : '재등록(앞 판본이 아직 열려 있음)';
    const v: InvoiceVersion = {
      no: i + 1, fp: r.fp, status, registeredTs: r.created_ts, invoiceSha: sha, prevSha: prev?.invoiceSha ?? null, reason,
      closedTs: cancelled ? (closing?.ts ?? null) : null, closedWhy: cancelled ? (closing ? CLOSE_WHY[closing.action] : '취소') : null, current: false,
    };
    versions.push(v); prev = v;
  }
  const live = versions.filter((v) => !v.closedWhy);
  const cur = live.at(-1) ?? versions.at(-1);
  if (cur) cur.current = true;
  return { invoiceNo, supplier, versions, note: INVOICE_VERSIONS_NOTE };
}

// ───────────── 측정 세 지표 ─────────────
export async function measures(ctx: Ctx, role: RoleId): Promise<Measures> {
  if (!isStaff(ctx, role)) fail(403, 'RoleNotAllowed', '측정 지표는 매입 금융회사 쪽(관리자, 운영자, 심사 담당)이 봅니다.');
  const s = await ctx.chain.snapshot(0);
  const day = ctx.secondsPerDay;
  const st = ctx.store;
  const rows = st.db.prepare('SELECT supplier, created_ts FROM notes ORDER BY created_ts').all() as { supplier: string; created_ts: number }[];
  const by = new Map<string, number[]>();
  for (const r of rows) { const l = by.get(r.supplier) ?? []; l.push(r.created_ts); by.set(r.supplier, l); }
  const labelOf = (pk: string) => ctx.roleDefs().find((d) => d.kind === 'supplier' && ctx.pubkey(d.id).toBase58() === pk)?.label;
  const suppliers = [...by].map(([supplier, ts]) => {
    const first = ts[0];
    return { supplier, label: labelOf(supplier), first, secondMonthNotes: ts.filter((t) => t >= first + 30 * day && t < first + 60 * day).length };
  });
  let sup = { total: 0, open: 0, answered: 0, notes: 0 };
  try {
    const r = st.db.prepare("SELECT COUNT(*) AS total, SUM(status = 'open') AS open, COUNT(DISTINCT fp) AS notes FROM supplements").get() as { total: number; open: number | null; notes: number };
    sup = { total: r.total, open: r.open ?? 0, answered: r.total - (r.open ?? 0), notes: r.notes };
  } catch { /* 심사 표가 아직 없다 */ }
  const verifyTs = st.db.prepare("SELECT ts FROM audit WHERE fp = ? AND action = 'verify_document' AND ok = 1 ORDER BY ts");
  let due = 0; let verified = 0;
  for (const n of s.notes.values()) {
    if (n.status === ST.CANCELLED || Number(n.dueTs) > s.now) continue;
    due++;
    const ts = (verifyTs.all(hex(n.fingerprint)) as { ts: number }[]).map((x) => x.ts);
    if (ts.length >= 2 && ts[1] <= Number(n.dueTs)) verified++;
  }
  return {
    secondMonth: { notes: suppliers.reduce((a, x) => a + x.secondMonthNotes, 0), suppliers },
    supplements: sup,
    verifiedByDue: { due, verified, ratio: due ? verified / due : null },
    method: MEASURES_METHOD,
  };
}

/** 합성 채무자 지문(시드와 시험에서 쓴다) */
export const debtorKeyOf = (companyNo: string) => groupKey(companyNo).toString('hex');

// ───────────── 경로 ─────────────
type Req = { params: Record<string, string>; query: URLSearchParams; body: any; role: RoleId };
type RouteFn = (method: string, pattern: string, h: (r: Req) => Promise<unknown>) => void;
export function registerRecordRoutes(route: RouteFn, ctx: Ctx) {
  route('GET', '/api/records/score-history', async (r) => scoreHistory(ctx, r.query.get('kind') ?? '', r.query.get('key') ?? ''));
  route('GET', '/api/records/kyc', async (r) => kycAll(ctx, r.role));
  route('POST', '/api/records/kyc/:key', async (r) => saveKyc(ctx, r.role, r.params.key, r.body ?? {}));
  route('GET', '/api/records/debtor/:key', async (r) => debtorRecords(ctx, r.role, r.params.key));
  route('GET', '/api/records/vessel/:key', async (r) => vesselRecords(ctx, r.params.key));
  route('GET', '/api/records/consent/:fp', async (r) => getConsent(ctx, r.role, r.params.fp));
  route('POST', '/api/records/consent/:fp', async (r) => giveConsent(ctx, r.role, r.params.fp, r.body ?? {}));
  route('GET', '/api/records/credit/:fp', async (r) => creditView(ctx, r.role, r.params.fp));
  route('POST', '/api/records/credit/:fp', async (r) => saveCredit(ctx, r.role, r.params.fp, r.body ?? {}));
  route('GET', '/api/records/parties/:fp', async (r) => noteParties(ctx, r.role, r.params.fp));
  route('POST', '/api/records/parties/:fp', async (r) => saveNoteParties(ctx, r.role, r.params.fp, r.body ?? {}));
  route('POST', '/api/records/group-basis/:key', async (r) => saveGroupBasis(ctx, r.role, r.params.key, r.body ?? {}));
  route('GET', '/api/records/views/:fp', async (r) => docViews(ctx, r.role, r.params.fp, false));
  route('POST', '/api/records/views/:fp', async (r) => ({ ok: true, tx: '', views: await docViews(ctx, r.role, r.params.fp, true) }));
  route('GET', '/api/records/biz-check/:fp', async (r) => bizCheck(ctx, r.role, r.params.fp));
  route('GET', '/api/records/measures', async (r) => measures(ctx, r.role));
  route('GET', '/api/records/debtor-cases', async (r) => debtorCases(ctx, r.role));
  route('POST', '/api/records/debtor-case/:key', async (r) => saveDebtorCase(ctx, r.role, r.params.key, r.body ?? {}));
  route('GET', '/api/records/account-consent', async (r) => accountConsents(ctx, r.role));
  route('POST', '/api/records/account-consent', async (r) => saveAccountConsent(ctx, r.role, r.body ?? {}));
  route('GET', '/api/records/invoice-versions/:fp', async (r) => invoiceVersions(ctx, r.role, r.params.fp));
  route('GET', '/api/masters/:key', async (r) => masterNames(ctx, r.role, r.params.key));
  route('DELETE', '/api/masters/:key', async (r) => eraseMasterNames(ctx, r.role, r.params.key));
}
