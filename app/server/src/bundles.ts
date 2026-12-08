// 체인 밖 묶음과 장부(S2). app.ts 가 한 줄로 등록한다: registerBundles(route, ctx, { notSeeding, tx })
//   GET  /api/receivables[?supplier=]                 G-034 외상 장부(업체 자신의 장부, 앱 채권 + tools/reconcile.py)
//   POST /api/receivables { bank? }                   같은 장부를 업체가 넣은 은행 내역 CSV 로 맞춘다
//   GET  /api/receivables/zero-rate?format=csv|zip    G-036 영세율 첨부 서류 목록(원본 위치 칸) · 묶음(zip, 앱 서버의 사본 파일 포함)
//   GET  /api/receivables/overdue[?format=md]         G-037 연체 등록 신청 묶음(tools/overdue_bundle.py, 만기 뒤 90일)
//   GET  /api/notes/:fp/bundle?format=md|zip|json     G-038 일곱 질문 묶음(업체·매입 금융회사)
//   GET  /api/export/party[?supplier=]                G-050 당사자 기록 내보내기(tools/export_party.py 가 서버 없이 잔액을 다시 센다)
//   양도 통지서(notices.ts)와 입금 미배분(unallocated.ts)도 여기서 등록한다.
// 모두 체인에 거래를 보내지 않는다(입금 배분의 반영만 기존 상환 경로). 날짜는 시연 날짜(하루 = secondsPerDay 초)다.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import {
  BANK_FROM_APP, BANK_FROM_UPLOAD, OBJECTION_DAYS, OVERDUE_MIN_DAYS, OVERDUE_NOTE, PARTY_EXPORT_NOTE, RECEIVABLES_NOTE,
  demoDate, kstDate, makeZip, partyNoteOf, partyTotals, payCounts, receivableRow, reconcileInput, renderSevenMd, sevenBundleOf,
  sevenManifest, zeroRateMd, zeroRateRows, csvLine,
  type OverdueBundle, type PartyExport, type ReceivablesView, type ReconRow, type SevenBundle,
} from '../../shared/bundles.ts';
import type { NoteDetail, NoteX, PortCallView } from '../../shared/types.ts';
import { runPython } from './bank.ts';
import { hex } from './chain.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { registerNotices } from './notices.ts';
import { loadNote } from './ops.ts';
import { holdsOf, registerUnallocated } from './unallocated.ts';
import { noteDetail, noteView, vesselView } from './views.ts';

export type BReq = { params: Record<string, string>; query: URLSearchParams; body: any; role: RoleId; res: ServerResponse };
export type BRoute = (method: string, pattern: string, h: (r: BReq) => Promise<unknown>) => void;
export type BHelpers = { notSeeding: () => void; tx: (r: unknown) => unknown };

/** 장부·묶음을 볼 업체: 업체 역할은 자기, 매입 금융회사(관리자·심사 담당)는 ?supplier= 로 고른다 */
export function supplierScope(ctx: Ctx, role: RoleId, who: string | null, what: string): string {
  const kind = ctx.role(role).kind;
  if (kind === 'supplier') {
    const me = ctx.pubkey(role).toBase58();
    if (who && who !== role && who !== me) fail(403, 'RoleNotAllowed', `다른 업체의 ${what}은(는) 볼 수 없습니다.`);
    return me;
  }
  if (kind !== 'admin' && kind !== 'attestor') fail(403, 'RoleNotAllowed', `${what}은(는) 업체와 매입 금융회사가 봅니다.`, '화면 위에서 역할을 업체로 바꾸세요.');
  if (!who) fail(400, 'BadInput', 'supplier(업체 역할 id 나 공개 키)가 필요합니다.');
  return ctx.roleDefs().some((d) => d.id === who) ? ctx.pubkey(who as RoleId).toBase58() : who!;
}

/** 시연 날짜 변환기 */
export function dating(ctx: Ctx, chainNow: number) {
  const real = Date.now();
  return { asof: kstDate(real), dateOf: (ts: number) => demoDate(ts, chainNow, ctx.secondsPerDay, real) };
}

async function supplierNotes(ctx: Ctx, role: RoleId, sup: string) {
  const s = await ctx.chain.snapshot();
  const notes = [...s.notes.values()].filter((n) => n.supplier.toBase58() === sup)
    .sort((a, b) => Number(b.deliveryTs - a.deliveryTs) || a.line - b.line);
  return { s, views: notes.map((n) => noteView(ctx, s, n, role)) };
}

// ───────────── G-034 외상 장부 ─────────────
export async function receivables(ctx: Ctx, role: RoleId, who: string | null, bank?: string): Promise<ReceivablesView> {
  const sup = supplierScope(ctx, role, who, '외상 장부');
  const { s, views } = await supplierNotes(ctx, role, sup);
  const { asof, dateOf } = dating(ctx, s.now);
  const inp = reconcileInput(views, dateOf, bank);
  const recon = new Map<string, ReconRow>();
  if (views.some((v) => v.status !== 'cancelled')) {
    const out = runPython('ledger_json.py', { mode: 'reconcile', permits: inp.permits, invoices: inp.invoices, bank: inp.bank, aliases: '', asof, bank_charge: String(Number(s.config?.bankChargeMax ?? 0n) / 1e6) });
    for (const r of out.rows as { invoiceNo: string; status: string; reasons: string[] }[]) if (!recon.has(r.invoiceNo)) recon.set(r.invoiceNo, r);
  }
  const holds = holdsOf(ctx);
  const rows = views.map((n) => receivableRow(n, { dateOf, asof, recon: recon.get(n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`), hold: holds[n.fp] ?? null }));
  return { asof, secondsPerDay: ctx.secondsPerDay, rows, counts: payCounts(rows), bankSource: inp.fromApp ? BANK_FROM_APP : BANK_FROM_UPLOAD, source: 'app+tools/reconcile.py', note: RECEIVABLES_NOTE };
}

// ───────────── G-036 영세율 첨부 서류 목록 ─────────────
async function zeroRate(ctx: Ctx, r: BReq) {
  const view = await receivables(ctx, r.role, r.query.get('supplier'));
  const csv = '﻿' + zeroRateRows(view.rows, view.asof).map(csvLine).join('\r\n') + '\r\n';
  if ((r.query.get('format') ?? 'csv') === 'csv') return download(r.res, `영세율첨부목록_초안_${view.asof}.csv`, 'text/csv; charset=utf-8', Buffer.from(csv));
  // 묶음: 목록 + 앱 서버가 가진 사본(가린 허가서·인수증·발주서·송장). 원본은 업체가 보관한다
  const files: { name: string; sha256: string; data: Uint8Array }[] = [];
  const seen = new Set<string>();
  for (const row of view.rows) {
    if (row.status === 'cancelled') continue;
    const { s, n } = await loadNote(ctx, row.fp);
    for (const f of noteView(ctx, s, n, r.role).offchain?.files ?? []) {
      if (seen.has(f.sha256)) continue;
      seen.add(f.sha256);
      const fr = ctx.store.fileBySha(f.sha256);
      if (!fr?.path || !existsSync(fr.path)) continue;
      const ext = fr.mime.includes('png') ? '.png' : fr.mime.includes('jpeg') || fr.mime.includes('jpg') ? '.jpg' : fr.mime.includes('pdf') ? '.pdf' : '';
      files.push({ name: `files/${row.invoiceNo}_${f.kind}_${f.sha256.slice(0, 12)}${ext}`, sha256: f.sha256, data: readFileSync(fr.path) });
    }
  }
  const zip = makeZip([
    { name: '영세율첨부목록.csv', data: csv },
    { name: 'README.md', data: zeroRateMd(view.rows, view.asof, files) },
    ...files.map((f) => ({ name: f.name, data: f.data })),
  ]);
  return download(r.res, `영세율첨부묶음_초안_${view.asof}.zip`, 'application/zip', Buffer.from(zip));
}

// ───────────── G-037 연체 등록 신청 묶음 ─────────────
export async function overdue(ctx: Ctx, role: RoleId, who: string | null): Promise<OverdueBundle> {
  const sup = supplierScope(ctx, role, who, '연체 등록 신청 묶음');
  const { s, views } = await supplierNotes(ctx, role, sup);
  const { asof, dateOf } = dating(ctx, s.now);
  const live = views.filter((v) => v.status !== 'cancelled');
  const empty: OverdueBundle = { asof, minDays: OVERDUE_MIN_DAYS, objectionDays: OBJECTION_DAYS, items: [], excluded: [], markdown: '', note: OVERDUE_NOTE, source: 'tools/overdue_bundle.py' };
  if (!live.length) return { ...empty, markdown: `# 연체 등록 신청 묶음(초안) · 기준일 ${asof}\n\n${OVERDUE_NOTE}\n\n담은 송장 없음\n` };
  const inp = reconcileInput(live, dateOf);
  const evidence: { invoice_no: string; kind: string; file: string; sha256: string }[] = [];
  const disputes: { invoice_no: string; kind: string }[] = [];
  for (const n of live) {
    const inv = n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`;
    const add = (kind: string, file: string, sha: string) => evidence.push({ invoice_no: inv, kind, file, sha256: sha });
    for (const f of n.offchain?.files ?? []) {
      const k = { permit: '허가서', receipt: '인수 확인', invoice: '송장', po: '' }[f.kind];
      if (k) add(k, f.name, f.sha256);
    }
    const call = callFor(ctx, s, n);
    if (call) add('입항 기록', `체인 기항 계정(입항 ${kstDate(call.arrival * 1000)}, 자리 ${call.votes.join('·')})`, createHash('sha256').update(`portcall|${n.vessel.key}|${call.arrival}`).digest('hex'));
    if (n.status === 'disputed') disputes.push({ invoice_no: inv, kind: '분쟁' });
  }
  const out = runPython('bundles_json.py', {
    mode: 'overdue', permits: inp.permits, invoices: inp.invoices, bank: inp.bank, aliases: '', evidence, disputes, asof,
    bank_charge: String(Number(s.config?.bankChargeMax ?? 0n) / 1e6), min_days: OVERDUE_MIN_DAYS, objection_days: OBJECTION_DAYS, supplier: ctx.label(sup) ?? '공급업체',
  });
  const debtorOf = new Map(live.map((n) => [n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`, n]));
  return {
    asof, minDays: out.min_days, objectionDays: out.objection_days, note: OVERDUE_NOTE, source: 'tools/overdue_bundle.py', markdown: out.markdown,
    excluded: (out.excluded as { invoice_no: string; why: string }[]).map((x) => ({ invoiceNo: x.invoice_no, why: x.why })),
    items: (out.items as any[]).map((it) => ({
      invoiceNo: it.invoice_no, debtor: it.debtor, vessel: debtorOf.get(it.invoice_no)?.vessel.label ?? it.vessel, amount: it.amount, remaining: it.remaining,
      dueOn: it.due_on, daysPastDue: it.days_past_due, noticeDate: it.notice_date, objectionStart: it.objection_start, objectionEnd: it.objection_end,
      earliestFiling: it.earliest_filing, evidence: it.evidence.map((e: any) => ({ kind: e.kind, name: e.name, sha256: e.sha256 })),
    })),
  };
}

/** 그 납품의 확정 기항(납품 시각 이전의 마지막 확정 입항) */
function callFor(ctx: Ctx, s: Awaited<ReturnType<Ctx['chain']['snapshot']>>, n: NoteX): PortCallView | null {
  const v = vesselView(ctx, s, n.vessel.key);
  const calls = (v?.calls ?? []).filter((c) => c.confirmed && c.arrival <= n.deliveryTs);
  return calls.length ? calls[calls.length - 1] : null;
}

// ───────────── G-038 일곱 질문 묶음 ─────────────
export async function sevenBundle(ctx: Ctx, role: RoleId, fp: string): Promise<{ b: SevenBundle; d: NoteDetail }> {
  const { s, n } = await loadNote(ctx, fp);
  const kind = ctx.role(role).kind;
  const mine = kind === 'supplier' && ctx.pubkey(role).equals(n.supplier);
  if (!mine && kind !== 'admin' && kind !== 'attestor') fail(403, 'RoleNotAllowed', '일곱 질문 묶음은 그 채권의 업체와 매입 금융회사가 내려받습니다.', '역할을 업체나 매입 금융회사로 바꾸세요.');
  const d = noteDetail(ctx, s, n, role);
  const others = [...s.notes.values()].filter((x) => x.supplier.equals(n.supplier) && hex(x.fingerprint) !== d.fp).map((x) => noteView(ctx, s, x, role));
  return { b: sevenBundleOf(d, callFor(ctx, s, d), others, new Date().toISOString()), d };
}
async function sevenRoute(ctx: Ctx, r: BReq) {
  const { b, d } = await sevenBundle(ctx, r.role, r.params.fp);
  const fmt = r.query.get('format') ?? 'md';
  const md = renderSevenMd(b);
  const base = `일곱질문묶음_${b.note.invoiceNo.replace(/[^\w.-]/g, '_')}`;
  if (fmt === 'json') return b;
  if (fmt === 'md') return download(r.res, `${base}.md`, 'text/markdown; charset=utf-8', Buffer.from(md));
  if (fmt !== 'zip') fail(400, 'BadInput', 'format 은 md, zip, json 가운데 하나입니다.');
  const files: { name: string; data: Uint8Array }[] = [];
  for (const f of d.offchain?.files ?? []) {
    const fr = ctx.store.fileBySha(f.sha256);
    if (fr?.path && existsSync(fr.path)) files.push({ name: `files/${f.kind}_${f.sha256.slice(0, 12)}_${f.name.replace(/[\\/]/g, '_')}`, data: readFileSync(fr.path) });
  }
  const zip = makeZip([{ name: `${base}.md`, data: md }, { name: 'manifest.json', data: sevenManifest(b) }, ...files]);
  return download(r.res, `${base}.zip`, 'application/zip', Buffer.from(zip));
}

// ───────────── G-050 당사자 기록 내보내기 ─────────────
export async function partyExport(ctx: Ctx, role: RoleId, who: string | null): Promise<PartyExport> {
  const sup = supplierScope(ctx, role, who, '기록 내보내기');
  const s = await ctx.chain.snapshot();
  const notes = [...s.notes.values()].filter((n) => n.supplier.toBase58() === sup).sort((a, b) => Number(a.deliveryTs - b.deliveryTs) || a.line - b.line)
    .map((n) => partyNoteOf(noteDetail(ctx, s, n, role)));
  const d = ctx.role(role);
  return {
    kind: '항적 당사자 기록 내보내기', version: 1, exportedAt: new Date().toISOString(), chainTime: s.now,
    party: { role: d.kind === 'supplier' ? role : `${role}(업체 ${ctx.label(sup) ?? sup})`, label: ctx.label(sup) ?? sup, pubkey: sup },
    notes, totals: partyTotals(notes),
    notesSha256: createHash('sha256').update(JSON.stringify(notes)).digest('hex'),
    note: PARTY_EXPORT_NOTE,
  };
}

function download(res: ServerResponse, filename: string, mime: string, body: Buffer) {
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` });
  res.end(body);
  return { handled: true };
}

export function registerBundles(route: BRoute, ctx: Ctx, h: BHelpers) {
  route('GET', '/api/receivables', async (r) => receivables(ctx, r.role, r.query.get('supplier')));
  route('POST', '/api/receivables', async (r) => receivables(ctx, r.role, r.query.get('supplier') ?? r.body?.supplier ?? null, typeof r.body?.bank === 'string' ? r.body.bank : r.body?.csv));
  route('GET', '/api/receivables/zero-rate', async (r) => zeroRate(ctx, r));
  route('GET', '/api/receivables/overdue', async (r) => {
    const b = await overdue(ctx, r.role, r.query.get('supplier'));
    if (r.query.get('format') === 'md') return download(r.res, `연체등록신청묶음_초안_${b.asof}.md`, 'text/markdown; charset=utf-8', Buffer.from(b.markdown));
    return b;
  });
  route('GET', '/api/notes/:fp/bundle', async (r) => sevenRoute(ctx, r));
  route('GET', '/api/export/party', async (r) => {
    const doc = await partyExport(ctx, r.role, r.query.get('supplier'));
    return download(r.res, `당사자기록_${doc.exportedAt.slice(0, 10)}.json`, 'application/json; charset=utf-8', Buffer.from(JSON.stringify(doc, null, 2)));
  });
  registerNotices(route, ctx);
  registerUnallocated(route, ctx, h);
}

