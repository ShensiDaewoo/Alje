// 심사(체인 밖): 심사 담당 점검표(②③⑤⑦·외부 양도), 허가 지문 다시 맞추기, 매입 보류, 보완 요청, 운영 지표.
// 모두 앱 서버 저장소(node:sqlite)의 운영 기록이다. 프로그램의 ⑦ 칸·보류는 7회차 추가 설정(기본 꺼짐)으로 생겼지만 시연 원장은 켜지 않는다.
// 켠 원장에서는 행동 'attest-question'(q 7)·'hold' 가 체인에 남긴다(ops.ts). 이 점검표를 그 서명으로 바꾸는 연결은 아직 없다.
// 그래서 "매입 보류"는 화면이 선지급 단추를 막는 체인 밖 규칙이고, 프로그램이 거절하는 것이 아니다.
import { ST, bits, permitKey as permitKeyOf, type Note } from '@hangjeok/lib';
import type { TransactionInstruction, Keypair } from '@solana/web3.js';
import type {
  PermitCheckResult, ReviewChecks, ReviewInput, ReviewMetrics, ReviewRecord, ReviewView, SupplementDoc, SupplementInput, SupplementView, TxResult,
} from '../../shared/types.ts';
import { hex, type Snapshot } from './chain.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import type { Store } from './store.ts';
import { noteView } from './views.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS review_checks (
  fp TEXT NOT NULL, role TEXT NOT NULL, seat INTEGER NOT NULL, checks TEXT NOT NULL, permit_match INTEGER, memo TEXT, ts INTEGER NOT NULL,
  PRIMARY KEY (fp, role)
);
CREATE TABLE IF NOT EXISTS supplements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, fp TEXT NOT NULL, doc TEXT NOT NULL, reason TEXT NOT NULL, by_role TEXT NOT NULL, ts INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', answer TEXT, answered_ts INTEGER, answered_by TEXT
);
CREATE INDEX IF NOT EXISTS supplements_fp ON supplements(fp);
`;
type CheckRow = { fp: string; role: string; seat: number; checks: string; permit_match: number | null; memo: string | null; ts: number };
type SupRow = { id: number; fp: string; doc: string; reason: string; by_role: string; ts: number; status: string; answer: string | null; answered_ts: number | null; answered_by: string | null };

const ready = new WeakSet<Store>();
function db(ctx: Ctx) {
  const st = ctx.store;
  if (!ready.has(st)) {
    st.db.exec(SCHEMA);
    st.wipeHooks.push(() => st.db.exec('DELETE FROM review_checks; DELETE FROM supplements;'));
    ready.add(st);
  }
  return st.db;
}

export const DOC_LABEL: Record<SupplementDoc, string> = {
  permit: '적재허가서', receipt: '인수증', po: '발주서', invoice: '송장', debtor: '발주 회사 칸', other: '그 밖',
};
const REQUIRED: (keyof ReviewChecks)[] = ['q2', 'q3', 'q5', 'q7', 'ext'];

/** 심사 담당(검증 자리 1·2)만 점검표를 쓴다 */
function reviewerSeat(ctx: Ctx, role: RoleId): number {
  const d = ctx.role(role);
  if (d.kind !== 'attestor' || (d.attestorIndex !== 1 && d.attestorIndex !== 2)) {
    fail(403, 'RoleNotAllowed', '점검표와 보완 요청은 심사 담당(자리 1, 2)이 합니다.', '화면 위에서 심사 담당 역할로 바꾸세요.');
  }
  return d.attestorIndex!;
}

async function loadNote(ctx: Ctx, fp: string): Promise<{ s: Snapshot; n: Note; fp: string }> {
  if (!/^[0-9a-f]{64}$/i.test(fp)) fail(400, 'BadFingerprint', '채권 지문은 64자 16진수입니다.');
  const s = await ctx.chain.snapshot(0);
  const n = s.notes.get(fp.toLowerCase());
  if (!n) fail(404, 'NoteNotFound', '그런 채권이 체인에 없습니다.', '지문을 확인하세요.');
  return { s, n: n!, fp: fp.toLowerCase() };
}

// ───────────── 허가 지문 다시 맞추기(기획 3.5절, A-022) ─────────────
/** 원본 허가번호와 선박 번호로 허가 지문을 다시 만들어 채권의 허가 지문과 맞춘다. 원문은 저장하지 않는다 */
export function permitMatch(ctx: Ctx, n: Note, permitNo: string, vesselId: string): PermitCheckResult {
  const p = String(permitNo ?? '').trim();
  const raw = String(vesselId ?? '').trim();
  if (!p) fail(400, 'BadInput', '원본 허가번호(신청번호)를 넣으세요.');
  if (!raw) fail(400, 'BadInput', '선박 번호를 넣으세요(실무는 발주서의 IMO, 합성선은 합성 식별자).');
  // 합성선은 이름표(S-01)·이름(합성선 S-01)·호출부호로 넣어도 합성 식별자(SYN-S-01)로 바꿔 쓴다. 모르는 값은 그대로 쓴다(실무 IMO)
  const v = ctx.store.vesselByAny(raw)?.synthetic_id ?? raw;
  let computed: string;
  try { computed = permitKeyOf(p, v).toString('hex'); } catch (e) { return fail(400, 'BadInput', `허가 지문을 만들지 못했습니다: ${(e as Error).message}`); }
  const expected = hex(n.permitKey);
  const match = computed === expected;
  return {
    match, computed, expected, vesselIdUsed: v,
    note: match
      ? '다시 만든 허가 지문이 채권의 허가 지문과 같습니다.'
      : '다시 만든 허가 지문이 채권의 허가 지문과 다릅니다. 업체가 다른 지문을 적어 냈거나 원본 값이 다릅니다. 서명하지 않습니다.',
  };
}

export async function permitCheck(ctx: Ctx, _role: RoleId, fp: string, body: { permitNo?: string; vesselId?: string }) {
  const { n } = await loadNote(ctx, fp);
  return permitMatch(ctx, n, body?.permitNo ?? '', body?.vesselId ?? '');
}

// ───────────── 점검표 ─────────────
function parseChecks(b: Partial<ReviewInput> | undefined): ReviewChecks {
  const x = b ?? {};
  return {
    q2: x.q2 === true, q3: x.q3 === true, q5: x.q5 === true, q7: x.q7 === true, ext: x.ext === true,
    ...(x.notice !== undefined ? { notice: x.notice === true } : {}), ...(x.account !== undefined ? { account: x.account === true } : {}),
  };
}
function checksText(c: ReviewChecks, match: boolean | null): string {
  const done = REQUIRED.filter((k) => c[k]).map((k) => ({ q2: '②', q3: '③', q5: '⑤', q7: '⑦', ext: '외부 양도' }[k as string]));
  const miss = REQUIRED.filter((k) => !c[k]).map((k) => ({ q2: '②', q3: '③', q5: '⑤', q7: '⑦', ext: '외부 양도' }[k as string]));
  return `${done.length ? `확인 ${done.join(', ')}` : '확인 없음'}${miss.length ? `, 미확인 ${miss.join(', ')}` : ''}${match === null ? '' : match ? ', 허가 지문 같음' : ', 허가 지문 다름'}`;
}

function saveChecks(ctx: Ctx, role: RoleId, seat: number, fp: string, c: ReviewChecks, match: boolean | null, memo: string | undefined, ts: number) {
  const prev = db(ctx).prepare('SELECT permit_match FROM review_checks WHERE fp = ? AND role = ?').get(fp, role) as { permit_match: number | null } | undefined;
  // 지문을 이번에 맞춰 보지 않았으면 앞서 맞춘 결과를 둔다
  const pm = match === null ? (prev?.permit_match ?? null) : match ? 1 : 0;
  db(ctx).prepare(`INSERT INTO review_checks (fp, role, seat, checks, permit_match, memo, ts) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fp, role) DO UPDATE SET checks = excluded.checks, permit_match = excluded.permit_match, memo = excluded.memo, ts = excluded.ts`)
    .run(fp, role, seat, JSON.stringify(c), pm, memo ?? null, ts);
  return pm === null ? null : pm === 1;
}

async function offchainResult(ctx: Ctx, role: RoleId, fp: string, action: string, label: string): Promise<TxResult> {
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  ctx.store.audit({ ts, fp, subject: null, role, action, label, tx: null, ok: 1, error: null });
  ctx.emit({ type: 'note', fp });
  const s = await ctx.chain.snapshot(0);
  const n = s.notes.get(fp);
  return { ok: true, tx: '', ...(n ? { note: noteView(ctx, s, n, role) } : {}) } as TxResult;
}

/** POST /api/review/:fp/checks — 점검표만 저장한다(서명 전이나 서명 뒤에도) */
export async function saveReview(ctx: Ctx, role: RoleId, fp0: string, body: ReviewInput): Promise<TxResult> {
  const seat = reviewerSeat(ctx, role);
  const { n, fp } = await loadNote(ctx, fp0);
  const c = parseChecks(body);
  const pm = body?.permitNo || body?.vesselId ? permitMatch(ctx, n, body.permitNo ?? '', body.vesselId ?? '').match : null;
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  const m = saveChecks(ctx, role, seat, fp, c, pm, body?.memo, ts);
  return offchainResult(ctx, role, fp, 'review_checks', `점검표 저장(체인 밖, 자리 ${seat}): ${checksText(c, m)}`);
}

/**
 * 대조 서명(verify_document)과 함께 점검표를 남긴다. 본문에 review 가 있을 때만 체인 밖 규칙을 본다:
 * 다시 만든 허가 지문이 다르거나 보완 요청이 열려 있으면 서명을 보내지 않는다. 규칙의 나머지(정족수, 인수증)는 프로그램이 본다.
 */
export async function verifyWithReview(
  ctx: Ctx, role: RoleId, fp: string, n: Note, body: Record<string, unknown>,
  go: (action: string, label: string, ixs: TransactionInstruction[], signers: Keypair[]) => Promise<TxResult & { fp?: string }>,
  ixs: TransactionInstruction[], signers: Keypair[],
): Promise<TxResult & { fp?: string }> {
  const rv = body?.review as ReviewInput | undefined;
  const def = ctx.role(role);
  const seat = def.kind === 'attestor' ? def.attestorIndex : undefined;
  let match: boolean | null = null;
  let c: ReviewChecks | null = null;
  if (rv && typeof rv === 'object') {
    c = parseChecks(rv);
    if (rv.permitNo || rv.vesselId) {
      match = permitMatch(ctx, n, rv.permitNo ?? '', rv.vesselId ?? '').match;
      if (!match) {
        fail(409, 'PermitFingerprintMismatch', '다시 만든 허가 지문이 채권의 허가 지문과 다릅니다. 서명을 보내지 않았습니다(체인 밖 규칙).',
          '원본 허가번호와 선박 번호를 다시 보세요. 같다면 업체에 보완을 요청합니다.');
      }
    }
    if (openCount(ctx, fp) > 0) {
      fail(409, 'SupplementOpen', '보완 요청이 열려 있습니다. 업체가 다시 낼 때까지 서명하지 않습니다(체인 밖 규칙).', '채권 화면에서 업체의 회신을 기다리세요.');
    }
  }
  const empty = !n.debtorKey.some((b) => b !== 0);
  const label = `서류 대조 서명(인수증, 적재허가서, 발주서)${rv?.demoReject || (rv && empty) ? ', 발주 회사 칸 비움: 거절을 보이려는 서명(실무에서는 서명하지 않음)' : ''}`;
  const r = await go('verify_document', label, ixs, signers);
  if (r.ok && c && seat !== undefined && (seat === 1 || seat === 2)) {
    const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
    const m = saveChecks(ctx, role, seat, fp, c, match, rv?.memo, ts);
    ctx.store.audit({ ts, fp, subject: null, role, action: 'review_checks', label: `점검표 저장(체인 밖, 자리 ${seat}): ${checksText(c, m)}`, tx: null, ok: 1, error: null });
  }
  return r;
}

/** 합성 자료(bootstrap)가 대조 서명할 때 함께 넣는 점검표: 모두 확인. 허가 지문은 합성 자료가 같은 값으로 만들었다 */
export const SEED_REVIEW: ReviewInput = { q2: true, q3: true, q5: true, q7: true, ext: true, memo: '합성 자료' };

// ───────────── 보완 요청(A-138) ─────────────
function openCount(ctx: Ctx, fp: string): number {
  return (db(ctx).prepare("SELECT COUNT(*) AS c FROM supplements WHERE fp = ? AND status = 'open'").get(fp) as { c: number }).c;
}
const supView = (ctx: Ctx, r: SupRow): SupplementView => ({
  id: r.id, fp: r.fp, doc: r.doc as SupplementDoc, reason: r.reason, by: r.by_role, byLabel: ctx.role(r.by_role).short ?? ctx.role(r.by_role).label,
  ts: r.ts, status: r.status === 'answered' ? 'answered' : 'open',
  ...(r.answer !== null ? { answer: r.answer } : {}), ...(r.answered_ts !== null ? { answeredTs: r.answered_ts } : {}), ...(r.answered_by ? { answeredBy: r.answered_by } : {}),
});

/** POST /api/review/:fp/supplements { doc, reason } — 심사 담당이 사유를 적어 업체에 돌려준다 */
export async function requestSupplement(ctx: Ctx, role: RoleId, fp0: string, body: SupplementInput): Promise<TxResult> {
  reviewerSeat(ctx, role);
  const { n, fp } = await loadNote(ctx, fp0);
  if (n.status !== ST.REGISTERED) fail(409, 'BadStatus', '등록 상태(선지급 전)의 채권에만 보완을 요청합니다.');
  const doc = (Object.keys(DOC_LABEL) as SupplementDoc[]).includes(body?.doc) ? body.doc : 'other';
  const reason = String(body?.reason ?? '').trim().replace(/\s+/g, ' ');
  if (!reason) fail(400, 'BadInput', '사유를 적으세요(무엇이 원본과 맞지 않는지).');
  if (reason.length > 300) fail(400, 'BadInput', '사유는 300자까지입니다.');
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  db(ctx).prepare('INSERT INTO supplements (fp, doc, reason, by_role, ts) VALUES (?, ?, ?, ?, ?)').run(fp, doc, reason, role, ts);
  return offchainResult(ctx, role, fp, 'supplement_request', `보완 요청(체인 밖): ${DOC_LABEL[doc]} — ${reason}`);
}

/** POST /api/review/:fp/supplements/:id/answer { answer } — 그 채권의 업체가 고쳐 다시 냈다고 답하면 요청이 닫힌다 */
export async function answerSupplement(ctx: Ctx, role: RoleId, fp0: string, id: number, body: { answer?: string }): Promise<TxResult> {
  const { n, fp } = await loadNote(ctx, fp0);
  const d = ctx.role(role);
  if (d.kind !== 'supplier' || !ctx.pubkey(role).equals(n.supplier)) fail(403, 'RoleNotAllowed', '보완 회신은 이 채권을 올린 업체가 합니다.', '화면 위에서 그 업체 역할로 바꾸세요.');
  const row = db(ctx).prepare('SELECT * FROM supplements WHERE id = ? AND fp = ?').get(id, fp) as SupRow | undefined;
  if (!row) fail(404, 'SupplementNotFound', '그런 보완 요청이 없습니다.');
  if (row!.status !== 'open') fail(409, 'AlreadyAnswered', '이미 회신한 보완 요청입니다.');
  const answer = String(body?.answer ?? '').trim().replace(/\s+/g, ' ') || '고쳐서 다시 냈습니다';
  if (answer.length > 300) fail(400, 'BadInput', '회신은 300자까지입니다.');
  const ts = await ctx.chain.now().catch(() => Math.floor(Date.now() / 1000));
  db(ctx).prepare("UPDATE supplements SET status = 'answered', answer = ?, answered_ts = ?, answered_by = ? WHERE id = ?").run(answer, ts, role, id);
  return offchainResult(ctx, role, fp, 'supplement_answer', `보완 회신(체인 밖): ${DOC_LABEL[row!.doc as SupplementDoc] ?? row!.doc} — ${answer}`);
}

// ───────────── 보기 ─────────────
const STAGE: Record<ReviewView['stage'], string> = {
  received: '접수', supplement: '보완 대기', reviewing: '대조 중', reviewed: '대조 끝', done: '심사 끝',
};

export function reviewView(ctx: Ctx, s: Snapshot, n: Note): ReviewView {
  const fp = hex(n.fingerprint);
  const need = s.config?.threshold ?? 2;
  const docVotes = bits(n.docVotes);
  const rows = db(ctx).prepare('SELECT * FROM review_checks WHERE fp = ? ORDER BY seat').all(fp) as unknown as CheckRow[];
  const records: ReviewRecord[] = rows.map((r) => {
    let c: ReviewChecks;
    try { c = parseChecks(JSON.parse(r.checks)); } catch { c = parseChecks({}); }
    return {
      ...c, role: r.role, seat: r.seat, label: ctx.role(r.role).short, ts: r.ts,
      permitMatch: r.permit_match === null ? null : r.permit_match === 1, signed: docVotes.includes(r.seat), ...(r.memo ? { memo: r.memo } : {}),
    };
  });
  const sups = (db(ctx).prepare('SELECT * FROM supplements WHERE fp = ? ORDER BY id').all(fp) as unknown as SupRow[]).map((r) => supView(ctx, r));
  const open = sups.filter((x) => x.status === 'open').length;
  const q7Confirmed = records.filter((r) => r.q7 && r.ext).length;
  const registered = n.status === ST.REGISTERED;
  let hold: ReviewView['hold'] = { held: false };
  if (registered && open > 0) {
    hold = { held: true, code: 'SupplementOpen', reason: `보완 대기: 업체가 서류를 고쳐 다시 내야 합니다(열린 보완 요청 ${open}건, 체인 밖)` };
  } else if (registered && q7Confirmed < need) {
    hold = {
      held: true, code: 'PurchaseHold',
      reason: `매입 보류(⑦ 미확인): 심사 담당 ${need}명이 양도 가능성과 외부 양도를 확인해야 삽니다. 지금 ${q7Confirmed}명. 체인 밖 규칙이라 프로그램은 막지 않고 화면이 막습니다`,
    };
  }
  const stage: ReviewView['stage'] = !registered ? 'done' : open > 0 ? 'supplement' : docVotes.length >= need ? 'reviewed' : docVotes.length > 0 || records.length > 0 ? 'reviewing' : 'received';
  return { records, q7Confirmed, need, hold, stage, stageLabel: STAGE[stage], supplements: sups, openSupplements: open };
}

/** 역할에 맞춰 보인다. 보완 사유·회신과 점검표 메모는 매입 금융회사 쪽(심사 담당·관리자·운영자)과 그 채권의 업체만 본다 */
export function reviewFor(ctx: Ctx, s: Snapshot, n: Note, roleId: RoleId): ReviewView {
  const rv = reviewView(ctx, s, n);
  const d = ctx.role(roleId);
  const insider = d.kind === 'attestor' || d.kind === 'admin' || d.kind === 'operator' || (d.kind === 'supplier' && ctx.pubkey(roleId).equals(n.supplier));
  if (insider) return rv;
  return {
    ...rv,
    records: rv.records.map(({ memo: _m, ...r }) => r),
    supplements: rv.supplements.map(({ answer: _a, ...x }) => ({ ...x, reason: '(사유는 매입 금융회사와 그 업체만 봅니다)' })),
  };
}

// ───────────── 운영 지표(A-181) ─────────────
export async function metrics(ctx: Ctx): Promise<ReviewMetrics> {
  const s = await ctx.chain.snapshot();
  const sups = db(ctx).prepare('SELECT doc, status FROM supplements').all() as { doc: string; status: string }[];
  const byDoc: Record<string, number> = {};
  for (const x of sups) byDoc[DOC_LABEL[x.doc as SupplementDoc] ?? x.doc] = (byDoc[DOC_LABEL[x.doc as SupplementDoc] ?? x.doc] ?? 0) + 1;
  const need = s.config?.threshold ?? 2;
  const notes = [...s.notes.values()].filter((n) => n.status !== ST.CANCELLED);
  let before = 0;
  let purchaseHold = 0;
  let supplementOpen = 0;
  const prep: number[] = [];
  for (const n of notes) {
    const fp = hex(n.fingerprint);
    const audit = ctx.store.auditOf(fp);
    const verifies = audit.filter((a) => a.action === 'verify_document' && a.ok);
    if (verifies.length >= need && verifies[need - 1].ts <= Number(n.dueTs)) before++;
    const permit = ctx.store.permit(hex(n.permitKey));
    const receipt = audit.find((a) => a.action === 'attach_receipt' && a.ok);
    if (permit && receipt && receipt.ts >= permit.created_ts) prep.push(receipt.ts - permit.created_ts);
    if (n.status === ST.REGISTERED) {
      const h = reviewView(ctx, s, n).hold;
      if (h.code === 'PurchaseHold' && bits(n.docVotes).length >= need) purchaseHold++;
      if (h.code === 'SupplementOpen') supplementOpen++;
    }
  }
  prep.sort((a, b) => a - b);
  return {
    supplements: { total: sups.length, open: sups.filter((x) => x.status === 'open').length, answered: sups.filter((x) => x.status === 'answered').length, byDoc },
    notes: { registered: notes.length, reviewedBeforeDue: before, reviewedRatio: notes.length ? before / notes.length : null },
    holds: { purchaseHold, supplementOpen },
    prepSeconds: {
      median: prep.length ? prep[Math.floor(prep.length / 2)] : null, count: prep.length,
      note: '허가서 저장부터 인수증 첨부까지 체인 시각으로 잰 값입니다. 업체가 칸을 채우는 입력 시간은 재지 않았습니다(시간 기록 도구는 설계).',
    },
  };
}

// ───────────── 경로(app.ts 에서 한 줄로 붙인다) ─────────────
type RouteFn = (method: string, pattern: string, h: (r: { params: Record<string, string>; body: any; role: RoleId }) => Promise<unknown>) => void;
export function reviewRoutes(route: RouteFn, ctx: Ctx, notSeeding: () => void) {
  route('GET', '/api/review/metrics', async () => metrics(ctx));
  route('POST', '/api/review/:fp/permit-check', async (r) => permitCheck(ctx, r.role, r.params.fp, r.body ?? {}));
  route('POST', '/api/review/:fp/checks', async (r) => { notSeeding(); return saveReview(ctx, r.role, r.params.fp, r.body ?? {}); });
  route('POST', '/api/review/:fp/supplements', async (r) => { notSeeding(); return requestSupplement(ctx, r.role, r.params.fp, r.body ?? {}); });
  route('POST', '/api/review/:fp/supplements/:id/answer', async (r) => { notSeeding(); return answerSupplement(ctx, r.role, r.params.fp, Number(r.params.id), r.body ?? {}); });
}
