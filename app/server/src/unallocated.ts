// G-035 입금 미배분(체인 밖). bundles.ts 가 등록한다.
//   GET  /api/unallocated                 미배분 입금·나눔·후보 채권·화면 보류(매입 금융회사)
//   POST /api/unallocated { csv } | { paidOn, remitter, amountUsd, memo, ref }   은행 내역 줄을 "미배분"으로 묶는다(관리자)
//   POST /api/unallocated/:id/split { items: [{ fp, amountUsd }] }               송장별 금액을 나눠 적는다(관리자)
//   POST /api/unallocated/:id/apply       합이 입금액과 같을 때만 송장마다 repay_note(같은 입금일·같은 송금 참조)
//   POST /api/unallocated/:id/cancel      반영 전이면 미배분을 거둔다
// 나누는 동안 그 송장들은 이 앱 화면에서만 "입금 배분 중"으로 보류한다(앱 서버 표시. 프로그램의 set_hold 는 설계).
// 같은 송금 참조는 한 번만 반영한다(은행 내역 대조와 같은 remits 표를 본다).
import { ST, sha256 } from '@hangjeok/lib';
import {
  UNALLOC_HOLD_NOTE, UNALLOC_NOTE, holdLabel, moneyOf, usdToMicroBig,
  type UnallocApplyResult, type UnallocCandidate, type UnallocItem, type UnallocParkInput, type UnallocParkResult, type UnallocSplit, type UnallocSplitInput, type UnallocStatus, type UnallocView,
} from '../../shared/bundles.ts';
import type { ApiError } from '../../shared/types.ts';
import { paidOnOf, readStatement } from './bank.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { HEX64, loadNote, repay } from './ops.ts';
import type { BHelpers, BRoute } from './bundles.ts';
import { noteView } from './views.ts';

const TABLES = `
CREATE TABLE IF NOT EXISTS unalloc_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, genesis TEXT NOT NULL, paid_on TEXT NOT NULL, remitter TEXT NOT NULL, amount TEXT NOT NULL,
  memo TEXT NOT NULL, ref TEXT NOT NULL, remit_ref TEXT NOT NULL, row INTEGER, status TEXT NOT NULL, splits TEXT NOT NULL, created_ts INTEGER NOT NULL
);
`;
type Row = { id: number; genesis: string; paid_on: string; remitter: string; amount: string; memo: string; ref: string; remit_ref: string; row: number | null; status: UnallocStatus; splits: string; created_ts: number };
type StoredSplit = { fp: string; micro: string; applied: boolean; tx?: string; error?: ApiError };

const ready = new WeakSet<Ctx>();
function genesis(ctx: Ctx): string {
  if (!ready.has(ctx)) { ctx.store.db.exec(TABLES); ready.add(ctx); }
  return ctx.store.getMeta('genesis') ?? '';
}
// genesis() 가 표를 만든다. prepare 보다 먼저 불러야 한다
const rows = (ctx: Ctx) => { const g = genesis(ctx); return ctx.store.db.prepare('SELECT * FROM unalloc_items WHERE genesis = ? ORDER BY id DESC').all(g) as Row[]; };
function rowOf(ctx: Ctx, id: string | number): Row {
  const g = genesis(ctx);
  const r = ctx.store.db.prepare('SELECT * FROM unalloc_items WHERE genesis = ? AND id = ?').get(g, Number(id)) as Row | undefined;
  if (!r) fail(404, 'NotFound', `미배분 ${id}번이 없습니다.`);
  return r!;
}
const save = (ctx: Ctx, id: number, status: UnallocStatus, splits: StoredSplit[]) =>
  ctx.store.db.prepare('UPDATE unalloc_items SET status = ?, splits = ? WHERE id = ?').run(status, JSON.stringify(splits), id);

/** 은행 내역 대조와 같은 송금 참조 해시(참조가 있으면 참조, 없으면 줄 전체) */
const refOf = (l: { paid_on: string; remitter: string; amount: string; memo: string; ref: string }) =>
  sha256(Buffer.from(l.ref ? `REF|${l.ref}` : `ROW|${l.paid_on}|${l.remitter}|${l.amount}|${l.memo}`)).toString('hex');

function admin(ctx: Ctx, role: RoleId) {
  if (ctx.role(role).kind !== 'admin') fail(403, 'RoleNotAllowed', '입금 배분은 매입 금융회사(관리자)가 합니다.', '화면 위에서 역할을 매입 금융회사(관리자)로 바꾸세요.');
}

/** 화면 보류: 반영 전 나눔에 들어간 송장 → "입금 배분 중(미배분 N번)" */
export function holdsOf(ctx: Ctx): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows(ctx)) {
    if (r.status !== 'open' && r.status !== 'partial') continue;
    for (const sp of JSON.parse(r.splits) as StoredSplit[]) if (!sp.applied && !out[sp.fp]) out[sp.fp] = holdLabel(r.id);
  }
  return out;
}

async function view(ctx: Ctx, role: RoleId): Promise<UnallocView> {
  const kind = ctx.role(role).kind;
  if (kind !== 'admin' && kind !== 'attestor') fail(403, 'RoleNotAllowed', '입금 미배분은 매입 금융회사가 봅니다.', '역할을 매입 금융회사(관리자)로 바꾸세요.');
  const s = await ctx.chain.snapshot();
  const views = new Map([...s.notes.values()].map((n) => { const v = noteView(ctx, s, n, role); return [v.fp, v] as const; }));
  const label = (fp: string) => { const v = views.get(fp); return v ? `${v.invoiceNo ?? `HJ-${fp.slice(0, 8).toUpperCase()}`} · ${v.debtor.label ?? '발주 회사 칸 비움'}` : fp.slice(0, 12); };
  const items: UnallocItem[] = rows(ctx).map((r) => {
    const sp = JSON.parse(r.splits) as StoredSplit[];
    const sum = sp.reduce((a, x) => a + BigInt(x.micro), 0n);
    return {
      id: r.id, paidOn: r.paid_on, remitter: r.remitter, amount: moneyOf(BigInt(r.amount)), memo: r.memo, ref: r.ref, remitRef: r.remit_ref,
      status: r.status, createdTs: r.created_ts, sum: moneyOf(sum), diff: moneyOf(BigInt(r.amount) - sum),
      splits: sp.map((x): UnallocSplit => {
        const v = views.get(x.fp);
        return {
          fp: x.fp, invoiceNo: v?.invoiceNo ?? undefined, noteLabel: label(x.fp), amount: moneyOf(BigInt(x.micro)), applied: x.applied, tx: x.tx, error: x.error,
          remaining: v ? moneyOf(BigInt(v.face.micro) - BigInt(v.repaid.micro)) : undefined,
        };
      }),
    };
  });
  const candidates: UnallocCandidate[] = [...views.values()]
    .filter((v) => (v.status === 'advanced' || v.status === 'overdue') && BigInt(v.face.micro) > BigInt(v.repaid.micro))
    .map((v) => ({ fp: v.fp, label: label(v.fp), invoiceNo: v.invoiceNo ?? `HJ-${v.fp.slice(0, 8).toUpperCase()}`, debtor: v.debtor.label ?? '발주 회사 칸 비움', remaining: moneyOf(BigInt(v.face.micro) - BigInt(v.repaid.micro)), status: v.status }))
    .sort((a, b) => a.debtor.localeCompare(b.debtor) || a.invoiceNo.localeCompare(b.invoiceNo));
  return { items, candidates, holds: holdsOf(ctx), note: UNALLOC_NOTE, holdNote: UNALLOC_HOLD_NOTE };
}

async function park(ctx: Ctx, role: RoleId, body: UnallocParkInput): Promise<UnallocParkResult> {
  admin(ctx, role);
  const g = genesis(ctx);
  let lines: { row: number | null; paid_on: string; remitter: string; amount: string; memo: string; ref: string; micro: bigint }[];
  if (typeof body?.csv === 'string' && body.csv.trim()) lines = readStatement(body.csv);
  else {
    if (!body?.paidOn || !/^\d{4}-\d{2}-\d{2}$/.test(body.paidOn)) fail(400, 'BadInput', 'paidOn(입금일 YYYY-MM-DD)이 필요합니다.');
    if (!body.remitter?.trim()) fail(400, 'BadInput', 'remitter(송금인)가 필요합니다.');
    let micro = 0n;
    try { micro = usdToMicroBig(body.amountUsd ?? ''); } catch (e) { fail(400, 'BadInput', (e as Error).message); }
    const amount = String(body.amountUsd).replace(/[,$\s]/g, '');
    lines = [{ row: null, paid_on: body.paidOn!, remitter: body.remitter!.trim(), amount, memo: (body.memo ?? '').trim(), ref: (body.ref ?? '').trim(), micro }];
  }
  const added: number[] = [];
  const skipped: { row: number; why: string }[] = [];
  const now = Math.floor(Date.now() / 1000);
  for (const l of lines) {
    const why = (w: string) => { if (l.row == null) fail(409, 'AlreadyApplied', w, '같은 송금 참조는 한 번만 반영합니다.'); skipped.push({ row: l.row ?? 0, why: w }); };
    if (l.micro <= 0n) { if (l.row == null) fail(400, 'BadInput', '입금액은 0보다 커야 합니다.'); skipped.push({ row: l.row ?? 0, why: '입금액이 0 이하' }); continue; }
    const ref = refOf(l);
    if (ctx.store.remit(ref)) { why('이 송금은 이미 반영했습니다.'); continue; }
    const dup = ctx.store.db.prepare("SELECT id FROM unalloc_items WHERE genesis = ? AND remit_ref = ? AND status != 'cancelled'").get(g, ref) as { id: number } | undefined;
    if (dup) { why(`이 송금은 이미 미배분 ${dup.id}번으로 묶었습니다.`); continue; }
    const r = ctx.store.db.prepare('INSERT INTO unalloc_items (genesis, paid_on, remitter, amount, memo, ref, remit_ref, row, status, splits, created_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(g, l.paid_on, l.remitter, String(l.micro), l.memo, l.ref, ref, l.row, 'open', '[]', now);
    added.push(Number(r.lastInsertRowid));
  }
  if (added.length) ctx.store.audit({ ts: now, fp: null, subject: 'bank', role, action: 'unalloc_park', label: `입금 미배분으로 묶음(${added.map((i) => `${i}번`).join(', ')})`, tx: null, ok: 1, error: null });
  return { added, skipped, view: await view(ctx, role) };
}

async function split(ctx: Ctx, role: RoleId, id: string, body: UnallocSplitInput): Promise<UnallocView> {
  admin(ctx, role);
  const r = rowOf(ctx, id);
  if (r.status !== 'open') fail(409, 'BadState', `미배분 ${r.id}번은 ${r.status === 'cancelled' ? '거뒀습니다' : '이미 반영을 시작했습니다'}. 나눔을 바꿀 수 없습니다.`);
  const items = Array.isArray(body?.items) ? body.items : null;
  if (!items) fail(400, 'BadInput', 'items([{ fp, amountUsd }])가 필요합니다.');
  const seen = new Set<string>();
  const out: StoredSplit[] = [];
  for (const it of items!) {
    if (!it || !HEX64.test(it.fp ?? '')) fail(400, 'BadFingerprint', '채권 지문은 64자 16진수입니다.');
    const fp = it.fp.toLowerCase();
    if (seen.has(fp)) fail(400, 'BadInput', '같은 송장을 두 번 적었습니다.');
    seen.add(fp);
    let micro = 0n;
    try { micro = usdToMicroBig(it.amountUsd); } catch (e) { fail(400, 'BadInput', (e as Error).message); }
    if (micro <= 0n) fail(400, 'BadInput', '나눈 금액은 0보다 커야 합니다.');
    const { n } = await loadNote(ctx, fp);
    if (n.status !== ST.ADVANCED && n.status !== ST.OVERDUE) fail(409, 'BadState', '선지급했거나 연체 표시된 채권에만 입금을 나눕니다.');
    if (micro > n.face - n.repaid) fail(400, 'TooMuch', `나눈 금액이 남은 액면($${Number(n.face - n.repaid) / 1e6})보다 큽니다.`);
    const other = holdsOf(ctx)[fp];
    if (other && other !== holdLabel(r.id)) fail(409, 'OnHold', `이 송장은 이미 ${other}입니다.`);
    out.push({ fp, micro: String(micro), applied: false });
  }
  save(ctx, r.id, 'open', out);
  ctx.emit({ type: 'pool' });
  return view(ctx, role);
}

async function applyItem(ctx: Ctx, role: RoleId, id: string): Promise<UnallocApplyResult> {
  admin(ctx, role);
  const r = rowOf(ctx, id);
  if (r.status !== 'open' && r.status !== 'partial') fail(409, 'BadState', `미배분 ${r.id}번은 ${r.status === 'applied' ? '이미 반영했습니다' : '거뒀습니다'}.`);
  const sp = JSON.parse(r.splits) as StoredSplit[];
  if (!sp.length) fail(400, 'BadInput', '먼저 송장별 금액을 나눠 적으세요.');
  const total = BigInt(r.amount);
  const sum = sp.reduce((a, x) => a + BigInt(x.micro), 0n);
  if (sum !== total) fail(400, 'SumMismatch', `나눈 합($${Number(sum) / 1e6})이 입금액($${Number(total) / 1e6})과 다릅니다. 합이 같을 때만 반영합니다.`, `차이 $${Number(total - sum) / 1e6}`);
  if (r.status === 'open' && ctx.store.remit(r.remit_ref)) fail(409, 'AlreadyApplied', '이 송금은 이미 반영했습니다.', '같은 송금 참조는 한 번만 반영합니다.');
  // 보내기 전에 모두 다시 본다(하나라도 안 되면 아무것도 보내지 않는다)
  const s = await ctx.chain.snapshot(0);
  const notes = new Map<string, Awaited<ReturnType<typeof loadNote>>['n']>();
  for (const x of sp.filter((x) => !x.applied)) {
    const { n } = await loadNote(ctx, x.fp);
    if (n.status !== ST.ADVANCED && n.status !== ST.OVERDUE) fail(409, 'BadState', `${x.fp.slice(0, 8)} 채권이 이제 열려 있지 않습니다. 나눔을 고치세요.`);
    if (BigInt(x.micro) > n.face - n.repaid) fail(400, 'TooMuch', `${x.fp.slice(0, 8)} 채권의 남은 액면보다 큽니다. 나눔을 고치세요.`);
    notes.set(x.fp, n);
  }
  let ok = true;
  for (const x of sp) {
    if (x.applied) continue;
    const n = notes.get(x.fp)!;
    const paidOn = paidOnOf(r.paid_on, Number(n.advancedTs), s.now).ts;
    const amount = BigInt(x.micro);
    try {
      const t = await repay(ctx, role, n, {
        amount, paidOn, remitRef: Buffer.from(r.remit_ref, 'hex'), bankCharge: 0n, row: r.row,
        label: `입금 미배분 ${r.id}번 배분 상환 $${(Number(amount) / 1e6).toLocaleString('en-US')}(송금인 ${r.remitter}, 입금 $${(Number(total) / 1e6).toLocaleString('en-US')})`,
      });
      if (t.ok) { x.applied = true; x.tx = t.tx; delete x.error; } else { ok = false; x.error = t.error; }
    } catch (e) {
      ok = false;
      x.error = (e as { error?: ApiError }).error ?? { code: 'Failed', message: String(e) };
    }
  }
  const done = sp.every((x) => x.applied);
  save(ctx, r.id, done ? 'applied' : 'partial', sp);
  if (done) ctx.store.addRemit(r.remit_ref, sp[0].fp, r.row, sp[sp.length - 1].tx ?? null, Math.floor(Date.now() / 1000));
  ctx.emit({ type: 'pool' });
  const item = (await view(ctx, role)).items.find((i) => i.id === r.id)!;
  return ok ? { ok: true, item } : { ok: false, item, error: sp.find((x) => x.error)?.error };
}

async function cancel(ctx: Ctx, role: RoleId, id: string): Promise<UnallocView> {
  admin(ctx, role);
  const r = rowOf(ctx, id);
  if (r.status !== 'open') fail(409, 'BadState', r.status === 'cancelled' ? '이미 거뒀습니다.' : '반영을 시작한 미배분은 거둘 수 없습니다.');
  save(ctx, r.id, 'cancelled', JSON.parse(r.splits));
  ctx.emit({ type: 'pool' });
  return view(ctx, role);
}

export function registerUnallocated(route: BRoute, ctx: Ctx, h: BHelpers) {
  route('GET', '/api/unallocated', async (r) => view(ctx, r.role));
  route('POST', '/api/unallocated', async (r) => { h.notSeeding(); return park(ctx, r.role, r.body); });
  route('POST', '/api/unallocated/:id/split', async (r) => { h.notSeeding(); return split(ctx, r.role, r.params.id, r.body); });
  route('POST', '/api/unallocated/:id/apply', async (r) => { h.notSeeding(); return applyItem(ctx, r.role, r.params.id); });
  route('POST', '/api/unallocated/:id/cancel', async (r) => { h.notSeeding(); return cancel(ctx, r.role, r.params.id); });
}
