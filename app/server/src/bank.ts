// 은행 내역 대조. 규칙은 tools/reconcile.py 를 그대로 부른다(python3 -I -B). 결과를 MatchProposal[] 로 바꾸고,
// 고른 것마다 repay_note(paid_on, remit_ref = sha256(은행 참조), bank_charge)를 보낸다.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ST, sha256 } from '@hangjeok/lib';
import type { BankApplyResult, BankLine, BankStatementResult, MatchProposal } from '../../shared/types.ts';
import { SERVER_DIR } from './config.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { HEX64, loadNote, repay } from './ops.ts';
import { payerHint } from './records.ts';
import { money } from './views.ts';

/** 따옴표를 아는 작은 CSV 읽기(BOM·CRLF·"" 처리) */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const HEADERS: Record<'paid_on' | 'remitter' | 'amount' | 'memo' | 'ref', string[]> = {
  paid_on: ['paid_on', 'date', 'paidon', '입금일', '거래일', '거래일자', '일자', '날짜'],
  remitter: ['remitter', '송금인', '보낸사람', '입금자', '의뢰인'],
  amount: ['amount', '금액', '입금액', '입금금액'],
  memo: ['memo', '적요', '메모', '내용', '받는분통장표시'],
  ref: ['ref', 'reference', '참조', '거래번호', '송금참조', '참조번호'],
};

export type RawLine = { row: number; paid_on: string; remitter: string; amount: string; memo: string; ref: string; micro: bigint };

export function readStatement(csv: string): RawLine[] {
  const rows = parseCsv(csv ?? '');
  if (rows.length < 2) fail(400, 'BadCsv', '은행 내역 CSV 가 비었습니다.', '첫 줄은 칸 이름(paid_on, remitter, amount, memo, ref)이고 다음 줄부터 입금입니다.');
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s_]/g, ''));
  const col = (k: keyof typeof HEADERS) => head.findIndex((h) => HEADERS[k].map((x) => x.replace(/[\s_]/g, '')).includes(h));
  const idx = { paid_on: col('paid_on'), remitter: col('remitter'), amount: col('amount'), memo: col('memo'), ref: col('ref') };
  if (idx.paid_on < 0 || idx.remitter < 0 || idx.amount < 0) {
    fail(400, 'BadCsv', '은행 내역에 입금일, 송금인, 금액 칸이 없습니다.', '칸 이름: paid_on, remitter, amount, memo, ref (입금일, 송금인, 금액, 적요, 참조도 됩니다).');
  }
  return rows.slice(1).map((r, i) => {
    const amt = (r[idx.amount] ?? '').replace(/[,$\s]|USD/gi, '');
    if (!/^-?\d+(\.\d{1,6})?$/.test(amt)) fail(400, 'BadCsv', `${i + 2}번째 줄의 금액을 읽을 수 없습니다: ${r[idx.amount]}`);
    const [w, f = ''] = amt.replace('-', '').split('.');
    const micro = (BigInt(w) * 1_000_000n + BigInt((f + '000000').slice(0, 6))) * (amt.startsWith('-') ? -1n : 1n);
    return {
      row: i + 1, paid_on: (r[idx.paid_on] ?? '').trim(), remitter: (r[idx.remitter] ?? '').trim(), amount: amt,
      memo: idx.memo >= 0 ? (r[idx.memo] ?? '').trim() : '', ref: idx.ref >= 0 ? (r[idx.ref] ?? '').trim() : '', micro,
    };
  });
}

const kstDate = (ts: number) => new Date((ts + 9 * 3600) * 1000).toISOString().slice(0, 10);
const microText = (m: bigint) => { const w = m / 1_000_000n; const f = (m % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, ''); return f ? `${w}.${f}` : `${w}`; };
const toMicro = (dec: string) => { const [w, f = ''] = dec.replace('-', '').split('.'); return BigInt(w) * 1_000_000n + BigInt((f + '000000').slice(0, 6)); };

/** 입금일 칸 → unix 초. 날짜만 있으면 그날 끝(KST)으로 보고, 선지급 시각~체인 시각 범위로 맞춘다 */
export function paidOnOf(text: string, lo: number, hi: number): { ts: number; adjusted: boolean } {
  const t = text.trim();
  let ts: number;
  let dateOnly = false;
  if (/^\d{9,11}$/.test(t)) ts = Number(t);
  else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) { ts = Math.floor(Date.parse(`${t}T23:59:59+09:00`) / 1000); dateOnly = true; }
  else ts = Math.floor(Date.parse(t) / 1000);
  if (!Number.isFinite(ts)) fail(400, 'BadCsv', `입금일을 읽을 수 없습니다: ${text}`);
  if (!dateOnly) return { ts, adjusted: false };
  const c = Math.min(Math.max(ts, lo), hi);
  return { ts: c, adjusted: c !== ts };
}

function runPython(script: string, input: unknown): any {
  const r = spawnSync('python3', ['-I', '-B', join(SERVER_DIR, 'py', script)], { input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000 });
  let out: any = null;
  try { out = JSON.parse(r.stdout || 'null'); } catch { out = null; }
  if (out?.error) fail(400, 'BadInput', `대조 도구가 입력을 받지 않았습니다: ${out.error}`);
  if (r.status !== 0 || !out) fail(500, 'ToolFailed', `파이썬 도구가 실패했습니다(${script}).`, (r.stderr || '').slice(-400));
  return out;
}
export { runPython };

export async function statements(ctx: Ctx, role: RoleId, csv: string): Promise<BankStatementResult> {
  const lines = readStatement(csv);
  const s = await ctx.chain.snapshot(0);
  const c = s.config;
  if (!c) fail(503, 'NotReady', '설정 계정이 아직 없습니다.');
  // 대조할 송장: 선지급한 뒤 아직 닫히지 않은 채권(남은 액면)
  const open = [...s.notes.values()].filter((n) => n.advance > 0n && (n.status === ST.ADVANCED || n.status === ST.OVERDUE) && n.face > n.repaid);
  const byInvoice = new Map<string, { fp: string; n: (typeof open)[number]; name: string; label: string }>();
  const permits: Record<string, string>[] = [];
  const invoices: Record<string, string>[] = [];
  for (const n of open) {
    const fp = n.fingerprint.toString('hex');
    const row = ctx.store.note(fp);
    const dkey = n.debtorKey.toString('hex');
    const debtor = ctx.store.debtor(dkey)?.name ?? row?.debtor_name;
    if (!debtor) continue;
    const no = row?.invoice_no || `HJ-${fp.slice(0, 8).toUpperCase()}`;
    const permitNo = `P-${n.permitKey.toString('hex').slice(0, 10)}`;
    const rem = microText(n.face - n.repaid);
    permits.push({ permit_no: permitNo, line_no: String(n.line), vessel: n.vesselKey.toString('hex').slice(0, 8), loaded_on: kstDate(Number(n.deliveryTs)), amount: rem, buyer: debtor });
    invoices.push({ invoice_no: no, permit_no: permitNo, line_no: String(n.line), debtor, amount: rem, issued_on: kstDate(Number(n.deliveryTs)), due_on: kstDate(Number(n.dueTs)) });
    byInvoice.set(no, { fp, n, name: debtor, label: `${no}, ${debtor}` });
  }
  const aliases = ctx.store.aliases().map((a) => ({ debtor: ctx.store.debtor(a.debtor_key)?.name ?? '', remitter_alias: a.alias })).filter((a) => a.debtor);
  const bank = lines.map((l) => ({ paid_on: /^\d{4}-\d{2}-\d{2}/.test(l.paid_on) ? l.paid_on.slice(0, 10) : kstDate(paidOnOf(l.paid_on, 0, Number.MAX_SAFE_INTEGER).ts), remitter: l.remitter, amount: l.amount, memo: l.memo }));
  const res = runPython('reconcile_json.py', { permits, invoices, bank, aliases, asof: kstDate(s.now), bank_charge: microText(c!.bankChargeMax) });

  const used = new Set<number>();
  const findLine = (p: { date: string; remitter: string; amount: string; memo: string }) => {
    const i = lines.findIndex((l, k) => !used.has(k) && bank[k].paid_on === p.date && l.remitter === p.remitter && l.micro === toMicro(p.amount) && l.memo === p.memo);
    if (i >= 0) used.add(i);
    return i;
  };
  const refOf = (l: RawLine) => sha256(Buffer.from(l.ref ? `REF|${l.ref}` : `ROW|${l.paid_on}|${l.remitter}|${l.amount}|${l.memo}`)).toString('hex');
  const proposals: MatchProposal[] = [];
  for (const r of res.rows as any[]) {
    const inv = byInvoice.get(r.no);
    if (!inv) continue;
    let rem = inv.n.face - inv.n.repaid;
    for (const p of r.paid as any[]) {
      const i = findLine(p);
      if (i < 0) continue;
      const l = lines[i];
      const charge = toMicro(p.charge);
      const po = paidOnOf(l.paid_on, Number(inv.n.advancedTs), s.now);
      const remitRef = refOf(l);
      const label = (charge > 0n ? '은행 수수료 허용폭 안(사람 확인)' : p.by_amount ? '금액만 일치(송장번호 없음, 확인 필요)' : '금액, 송장번호 일치(확인 필요)') + (p.by_alias ? ', 별칭 송금' : '') + payerHint(ctx, inv.fp, l.remitter);
      proposals.push({
        row: l.row, fp: inv.fp, label, amount: money(l.micro), paidOn: po.ts, remitRef, bankCharge: money(charge),
        confidence: charge > 0n ? 'charge' : p.by_amount ? 'manual' : 'exact',
        date: l.paid_on, remitter: l.remitter, memo: l.memo, ref: l.ref || undefined, invoiceNo: r.no, noteLabel: inv.label,
        why: (r.reasons as string[]).join(' / ') || undefined, paidOnAdjusted: po.adjusted, remaining: money(rem),
        alreadyApplied: Boolean(ctx.store.remit(remitRef)),
      });
      rem -= l.micro + charge;
    }
  }
  for (const u of res.unmatched as any[]) {
    const i = findLine(u);
    if (i < 0) continue;
    const l = lines[i];
    proposals.push({
      row: l.row, fp: null, label: '못 찾음', amount: money(l.micro), paidOn: 0, remitRef: refOf(l), bankCharge: money(0), confidence: 'none',
      date: l.paid_on, remitter: l.remitter, memo: l.memo, ref: l.ref || undefined, why: u.why,
    });
  }
  proposals.sort((a, b) => a.row - b.row);
  const bankLines: BankLine[] = lines.map((l) => ({ row: l.row, date: l.paid_on, amount: money(l.micro), remitter: l.remitter, ref: l.ref }));
  const id = ctx.store.addStatement(csv, { proposals }, s.now);
  ctx.store.audit({ ts: s.now, fp: null, subject: 'bank', role, action: 'bank_statement', label: `은행 내역 ${lines.length}줄 대조(맞춤 ${proposals.filter((p) => p.fp).length})`, tx: null, ok: 1, error: null });
  return { statementId: id, lines: bankLines, proposals, allowance: { maxUsd: Number(c!.bankChargeMax) / 1e6, bps: 50 } };
}

export async function apply(ctx: Ctx, role: RoleId, items: MatchProposal[]): Promise<BankApplyResult> {
  if (!Array.isArray(items) || items.length === 0) fail(400, 'BadInput', 'items(반영할 대조 결과)가 비었습니다.');
  const out: BankApplyResult = [];
  for (const it of items) {
    if (!it.fp || !HEX64.test(it.fp)) {
      out.push({ row: it.row, fp: null, result: { ok: false, error: { code: 'Unmatched', message: '맞춘 채권이 없는 입금입니다.', hint: '채권을 골라 수동 상환하거나 그대로 두세요.' } } });
      continue;
    }
    if (!HEX64.test(it.remitRef ?? '')) { out.push({ row: it.row, fp: it.fp, result: { ok: false, error: { code: 'BadInput', message: 'remitRef 가 없습니다.' } } }); continue; }
    if (ctx.store.remit(it.remitRef)) {
      out.push({ row: it.row, fp: it.fp, result: { ok: false, error: { code: 'AlreadyApplied', message: '이 송금은 이미 반영했습니다.', hint: '같은 은행 내역을 두 번 반영하지 않습니다.' } } });
      continue;
    }
    try {
      const { n } = await loadNote(ctx, it.fp);
      const amount = BigInt(it.amount.micro);
      const charge = BigInt(it.bankCharge?.micro ?? '0');
      const r = await repay(ctx, role, n, {
        amount, paidOn: Math.floor(it.paidOn), remitRef: Buffer.from(it.remitRef, 'hex'), bankCharge: charge, row: it.row,
        label: `은행 내역 대조 상환 $${(Number(amount) / 1e6).toLocaleString('en-US')}${charge > 0n ? ` + 은행 수수료 $${Number(charge) / 1e6}` : ''}(행 ${it.row}${it.remitter ? `, 송금인 ${it.remitter}` : ''})`,
      });
      if (r.ok) ctx.store.addRemit(it.remitRef, it.fp, it.row, r.tx, Math.floor(Date.now() / 1000));
      out.push({ row: it.row, fp: it.fp, result: r });
    } catch (e) {
      const err = (e as { error?: { code: string; message: string } }).error ?? { code: 'Failed', message: String(e) };
      out.push({ row: it.row, fp: it.fp, result: { ok: false, error: err } });
    }
  }
  ctx.emit({ type: 'pool' });
  return out;
}
