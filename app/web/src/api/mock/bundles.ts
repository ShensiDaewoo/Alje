// 오프라인 모의의 묶음과 장부. 서버(app/server/src/bundles.ts·notices.ts·unallocated.ts)와 같은 모양으로 답한다.
// 장부의 입금 상태는 관문 1 모의의 reconcile(tools/reconcile.py 를 줄여 옮김)로, 연체 묶음은 tools/overdue_bundle.py 규칙을 줄여 옮겼다.
// 입금 미배분은 이 브라우저 탭 안에서만 남는다(새로 고치면 사라진다).
import {
  BANK_FROM_APP, BANK_FROM_UPLOAD, NOTICE_AFTER_NOTE, OBJECTION_DAYS, OVERDUE_MIN_DAYS, OVERDUE_NOTE, PARTY_EXPORT_NOTE, RECEIVABLES_NOTE,
  UNALLOC_HOLD_NOTE, UNALLOC_NOTE, addDays, batchesOf, csvLine, demoDate, groupNotices, holdLabel, kstDate, makeZip, moneyOf, pairYear,
  partyNoteOf, partyTotals, payCounts, receivableRow, reconcileInput, renderNoticeMd, renderSevenMd, sevenBundleOf, sevenManifest,
  usdToMicroBig, zeroRateMd, zeroRateRows,
  type Notice, type NoticeBatch, type NoticeBatchView, type OverdueBundle, type OverdueItem, type PartyExport, type ReceivablesView, type ReconRow,
  type SevenBundle, type UnallocApplyResult, type UnallocItem, type UnallocParkInput, type UnallocParkResult, type UnallocSplitInput, type UnallocView,
} from '@shared/bundles';
import type { NoteX, RoleX } from '@shared/types';
import { parseCsv } from '../../lib/csv';
import { sha256Hex } from '../../lib/sha256';
import { ApiFailure, type Api } from '../types';
import type { BundlesApi, Dl } from '../bundles';
import { MockGate1 } from './gate1';

const fail = (status: number, code: string, message: string, hint?: string): never => { throw new ApiFailure({ code, message, hint }, status); };
const enc = new TextEncoder();
const sha = (s: string) => sha256Hex(enc.encode(s));
const blob = (filename: string, data: string | Uint8Array, type: string): Dl => ({ filename, blob: new Blob([typeof data === 'string' ? '﻿' + data : (data as BlobPart)], { type }) });
const invOf = (n: NoteX) => n.invoiceNo ?? `HJ-${n.fp.slice(0, 8).toUpperCase()}`;

// 이 탭 안의 입금 미배분
type MSplit = { fp: string; micro: bigint; applied: boolean; tx?: string; error?: { code: string; message: string } };
type MItem = { id: number; paidOn: string; remitter: string; micro: bigint; memo: string; ref: string; remitRef: string; status: UnallocItem['status']; splits: MSplit[]; createdTs: number };
const U = { items: [] as MItem[], next: 1, remits: new Set<string>() };
// 이 탭 안의 통지서 보낸 날(체인 밖 기록)
const NS = new Map<string, { on: string; ts: number }>();

export class MockBundles implements BundlesApi {
  constructor(private api: Api, private roleId: string) {}

  private async me(): Promise<RoleX> {
    const r = (await this.api.roles()).find((x) => x.id === this.roleId);
    if (!r) fail(403, 'RoleNotAllowed', '역할을 찾지 못했습니다.');
    return r!;
  }
  private async scope(who: string | undefined, what: string): Promise<RoleX> {
    const roles = await this.api.roles();
    const me = roles.find((x) => x.id === this.roleId)!;
    if (me.kind === 'supplier') {
      if (who && who !== me.id && who !== me.pubkey) fail(403, 'RoleNotAllowed', `다른 업체의 ${what}은(는) 볼 수 없습니다.`);
      return me;
    }
    if (me.kind !== 'admin' && me.kind !== 'attestor') fail(403, 'RoleNotAllowed', `${what}은(는) 업체와 매입 금융회사가 봅니다.`, '화면 위에서 역할을 업체로 바꾸세요.');
    const sup = roles.find((x) => x.kind === 'supplier' && (x.id === who || x.pubkey === who));
    if (!sup) fail(400, 'BadInput', 'supplier(업체 역할 id 나 공개 키)가 필요합니다.');
    return sup!;
  }
  private async dating() {
    const h = await this.api.health();
    const real = Date.now();
    return { asof: kstDate(real), now: h.chainTime, spd: h.demo.secondsPerDay, dateOf: (ts: number) => demoDate(ts, h.chainTime, h.demo.secondsPerDay, real) };
  }
  private holds(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const it of U.items) if (it.status === 'open' || it.status === 'partial') for (const s of it.splits) if (!s.applied && !out[s.fp]) out[s.fp] = holdLabel(it.id);
    return out;
  }

  // ───────── G-034 외상 장부 ─────────
  async receivables(supplier?: string, bank?: string): Promise<ReceivablesView> {
    const sup = await this.scope(supplier, '외상 장부');
    const views = await this.api.notes({ supplier: sup.id });
    const { asof, dateOf, spd } = await this.dating();
    const inp = reconcileInput(views, dateOf, bank);
    const recon = new Map<string, ReconRow>();
    if (views.some((v) => v.status !== 'cancelled')) {
      const r = await new MockGate1(sup.id).reconcileLedger({ permits: inp.permits, invoices: inp.invoices, bank: inp.bank, aliases: '', asof, bankCharge: '0' });
      for (const x of r.rows) if (!recon.has(x.invoiceNo)) recon.set(x.invoiceNo, { invoiceNo: x.invoiceNo, status: x.status, reasons: x.reasons });
    }
    const holds = this.holds();
    const rows = views.map((n) => receivableRow(n, { dateOf, asof, recon: recon.get(invOf(n)), hold: holds[n.fp] ?? null }));
    return { asof, secondsPerDay: spd, rows, counts: payCounts(rows), bankSource: inp.fromApp ? BANK_FROM_APP : BANK_FROM_UPLOAD, source: 'mock', note: RECEIVABLES_NOTE };
  }

  // ───────── G-036 영세율 첨부 서류 목록 ─────────
  async zeroRate(format: 'csv' | 'zip', supplier?: string): Promise<Dl> {
    const v = await this.receivables(supplier);
    const csv = zeroRateRows(v.rows, v.asof).map(csvLine).join('\r\n') + '\r\n';
    if (format === 'csv') return blob(`영세율첨부목록_초안_${v.asof}.csv`, csv, 'text/csv;charset=utf-8');
    const zip = makeZip([{ name: '영세율첨부목록.csv', data: '﻿' + csv }, { name: 'README.md', data: zeroRateMd(v.rows, v.asof, []) + '\n(모의: 사본 파일은 묶음에 넣지 않았습니다.)\n' }]);
    return blob(`영세율첨부묶음_초안_${v.asof}.zip`, zip, 'application/zip');
  }

  // ───────── G-037 연체 등록 신청 묶음(모의: 장부 값으로 규칙만) ─────────
  async overdue(supplier?: string): Promise<OverdueBundle> {
    const sup = await this.scope(supplier, '연체 등록 신청 묶음');
    const v = await this.receivables(sup.id);
    const items: OverdueItem[] = [];
    const excluded: OverdueBundle['excluded'] = [];
    for (const r of v.rows) {
      if (r.status === 'cancelled' || BigInt(r.remaining.micro) <= 0n || r.daysPastDue < 0) continue;
      if (r.disputed) { excluded.push({ invoiceNo: r.invoiceNo, why: '분쟁 중(분쟁, 소송 중인 채권은 등록하지 않는다)' }); continue; }
      if (r.daysPastDue < OVERDUE_MIN_DAYS) { excluded.push({ invoiceNo: r.invoiceNo, why: `만기 뒤 ${r.daysPastDue}일(${OVERDUE_MIN_DAYS}일 전)` }); continue; }
      const n = await this.api.note(r.fp);
      const f = (k: string) => n.offchain?.files?.find((x) => x.kind === k);
      const ev = (kind: OverdueItem['evidence'][number]['kind'], x?: { name: string; sha256: string }) => ({ kind, name: x?.name ?? '없음', sha256: x?.sha256 ?? null });
      const end = addDays(v.asof, OBJECTION_DAYS);
      items.push({
        invoiceNo: r.invoiceNo, debtor: r.debtor, vessel: r.vessel, amount: r.face.usd.toLocaleString('en-US'), remaining: r.remaining.usd.toLocaleString('en-US'),
        dueOn: r.dueDate, daysPastDue: r.daysPastDue, noticeDate: v.asof, objectionStart: addDays(v.asof, 1), objectionEnd: end, earliestFiling: addDays(end, 1),
        evidence: [ev('허가서', f('permit')), ev('입항 기록'), ev('인수 확인', f('receipt')), ev('송장', f('invoice')), ev('입금 내역')],
      });
    }
    const L = [`# 연체 등록 신청 묶음(초안), 기준일 ${v.asof}`, '', OVERDUE_NOTE, '', `만기 뒤 ${OVERDUE_MIN_DAYS}일 이상 남은 금액이 있고 분쟁, 소송 중이 아닌 송장만 담았다(모의).`, ''];
    if (!items.length) L.push('담은 송장 없음', '');
    for (const it of items) {
      L.push(`## 송장 ${it.invoiceNo}, ${it.debtor}`, '', `- 배 ${it.vessel}, 금액 ${it.amount}, 남은 금액 ${it.remaining}, 만기 ${it.dueOn}, 만기 뒤 ${it.daysPastDue}일`, '',
        '| 증빙 | 파일 이름 | sha256 |', '|---|---|---|', ...it.evidence.map((e) => `| ${e.kind} | ${e.name} | ${e.sha256 ?? '없음'} |`), '',
        `- 사전 통지일(초안): ${it.noticeDate}`, `- 이의 기간: ${it.objectionStart} ~ ${it.objectionEnd}(${OBJECTION_DAYS}일. 조회회사마다 다르다)`, `- 등록 신청이 가장 이른 날: ${it.earliestFiling}`, '');
    }
    L.push('## 뺀 송장', '', ...(excluded.length ? excluded.map((x) => `- ${x.invoiceNo}: ${x.why}`) : ['없음']));
    return { asof: v.asof, minDays: OVERDUE_MIN_DAYS, objectionDays: OBJECTION_DAYS, items, excluded, markdown: L.join('\n') + '\n', note: OVERDUE_NOTE, source: 'mock' };
  }
  async overdueMd(supplier?: string): Promise<Dl> {
    const b = await this.overdue(supplier);
    return blob(`연체등록신청묶음_초안_${b.asof}.md`, b.markdown, 'text/markdown;charset=utf-8');
  }

  // ───────── G-038 일곱 질문 묶음 ─────────
  async seven(fp: string): Promise<SevenBundle> {
    const me = await this.me();
    const d = await this.api.note(fp);
    const mine = me.kind === 'supplier' && me.pubkey === d.supplier.pubkey;
    if (!mine && me.kind !== 'admin' && me.kind !== 'attestor') fail(403, 'RoleNotAllowed', '일곱 질문 묶음은 그 채권의 업체와 매입 금융회사가 내려받습니다.', '역할을 업체나 매입 금융회사로 바꾸세요.');
    const v = await this.api.vessel(d.vessel.key).catch(() => null);
    const calls = (v?.calls ?? []).filter((c) => c.confirmed && c.arrival <= d.deliveryTs);
    const others = (await this.api.notes({ supplier: d.supplier.pubkey })).filter((x) => x.fp !== fp);
    return sevenBundleOf(d, calls.length ? calls[calls.length - 1] : null, others, new Date().toISOString());
  }
  async sevenFile(fp: string, format: 'md' | 'zip'): Promise<Dl> {
    const b = await this.seven(fp);
    const base = `일곱질문묶음_${b.note.invoiceNo.replace(/[^\w.-]/g, '_')}`;
    const md = renderSevenMd(b);
    if (format === 'md') return blob(`${base}.md`, md, 'text/markdown;charset=utf-8');
    return blob(`${base}.zip`, makeZip([{ name: `${base}.md`, data: md }, { name: 'manifest.json', data: sevenManifest(b) }]), 'application/zip');
  }

  // ───────── G-050 당사자 기록 내보내기 ─────────
  async partyExport(supplier?: string): Promise<Dl> {
    const sup = await this.scope(supplier, '기록 내보내기');
    const views = (await this.api.notes({ supplier: sup.id })).sort((a, b) => a.deliveryTs - b.deliveryTs || a.line - b.line);
    const notes = await Promise.all(views.map(async (n) => partyNoteOf(await this.api.note(n.fp))));
    const h = await this.api.health();
    const doc: PartyExport = {
      kind: '항적 당사자 기록 내보내기', version: 1, exportedAt: new Date().toISOString(), chainTime: h.chainTime,
      party: { role: this.roleId === sup.id ? sup.id : `${this.roleId}(업체 ${sup.label})`, label: sup.label, pubkey: sup.pubkey },
      notes, totals: partyTotals(notes), notesSha256: await sha(JSON.stringify(notes)), note: PARTY_EXPORT_NOTE + ' (모의)',
    };
    return blob(`당사자기록_${doc.exportedAt.slice(0, 10)}.json`, JSON.stringify(doc, null, 2), 'application/json');
  }

  // ───────── G-051 양도 통지서 ─────────
  private async allNotices() {
    const me = await this.me();
    if (me.kind !== 'admin' && me.kind !== 'attestor' && me.kind !== 'supplier') fail(403, 'RoleNotAllowed', '양도 통지서는 매입 금융회사와 그 업체가 봅니다.', '역할을 매입 금융회사(관리자)로 바꾸세요.');
    const views = await this.api.notes(me.kind === 'supplier' ? { supplier: me.id } : {});
    const { dateOf } = await this.dating();
    const admin = (await this.api.roles()).find((r) => r.kind === 'admin');
    return groupNotices(views, dateOf, admin?.label ?? '매입 금융회사');
  }
  async notices(): Promise<{ batches: NoticeBatch[]; note: string }> {
    return { batches: batchesOf(await this.allNotices()), note: NOTICE_AFTER_NOTE };
  }
  async noticeBatch(batch: string): Promise<NoticeBatchView> {
    const xs = await this.allNotices();
    const sel = xs.filter((x) => x.batch === batch);
    if (!sel.length) fail(404, 'NotFound', `${batch} 묶음에 양도한 채권이 없습니다.`, '선지급(양도)이 끝난 채권만 통지서에 들어갑니다.');
    const notices: Notice[] = await Promise.all(sel.map(async (x) => { const markdown = renderNoticeMd(x); return { ...x, markdown, sha256: await sha(markdown), sent: NS.get(x.id) ?? null }; }));
    return { batch, notices, note: NOTICE_AFTER_NOTE, pairYear: pairYear(xs) };
  }
  async noticeSent(ids: string[]): Promise<{ ok: boolean; sent: number; on: string }> {
    const me = await this.me();
    if (me.kind !== 'admin') fail(403, 'RoleNotAllowed', '보낸 날은 매입 금융회사(관리자)가 적습니다.', '역할을 매입 금융회사로 바꾸세요.');
    if (!ids.length) fail(400, 'BadInput', 'ids(통지서 id 목록)가 필요합니다.');
    const known = new Set((await this.allNotices()).map((x) => x.id));
    if (ids.some((i) => !known.has(i))) fail(404, 'NotFound', '없는 통지서입니다.');
    const d = await this.dating();
    const on = d.dateOf(d.now);
    let n = 0;
    for (const id of ids) if (!NS.has(id)) { NS.set(id, { on, ts: Math.floor(Date.now() / 1000) }); n++; }
    return { ok: true, sent: n, on };
  }
  async noticeMd(batch: string): Promise<Dl> {
    const v = await this.noticeBatch(batch);
    return blob(`양도통지서_${batch}.md`, v.notices.map((n) => `${n.markdown}\n<!-- sha256 ${n.sha256} -->\n`).join('\n---\n\n'), 'text/markdown;charset=utf-8');
  }

  // ───────── G-035 입금 미배분 ─────────
  private async admin() {
    if ((await this.me()).kind !== 'admin') fail(403, 'RoleNotAllowed', '입금 배분은 매입 금융회사(관리자)가 합니다.', '화면 위에서 역할을 매입 금융회사(관리자)로 바꾸세요.');
  }
  private item(id: number): MItem {
    const it = U.items.find((x) => x.id === Number(id));
    if (!it) fail(404, 'NotFound', `미배분 ${id}번이 없습니다.`);
    return it!;
  }
  async unallocated(): Promise<UnallocView> {
    const me = await this.me();
    if (me.kind !== 'admin' && me.kind !== 'attestor') fail(403, 'RoleNotAllowed', '입금 미배분은 매입 금융회사가 봅니다.', '역할을 매입 금융회사(관리자)로 바꾸세요.');
    const views = new Map((await this.api.notes()).map((v) => [v.fp, v]));
    const label = (fp: string) => { const v = views.get(fp); return v ? `${invOf(v)}, ${v.debtor.label ?? '발주 회사 칸 비움'}` : fp.slice(0, 12); };
    const remOf = (fp: string) => { const v = views.get(fp); return v ? moneyOf(BigInt(v.face.micro) - BigInt(v.repaid.micro)) : undefined; };
    const items: UnallocItem[] = [...U.items].reverse().map((it) => {
      const sum = it.splits.reduce((a, s) => a + s.micro, 0n);
      return {
        id: it.id, paidOn: it.paidOn, remitter: it.remitter, amount: moneyOf(it.micro), memo: it.memo, ref: it.ref, remitRef: it.remitRef, status: it.status,
        createdTs: it.createdTs, sum: moneyOf(sum), diff: moneyOf(it.micro - sum),
        splits: it.splits.map((s) => ({ fp: s.fp, invoiceNo: views.get(s.fp)?.invoiceNo, noteLabel: label(s.fp), amount: moneyOf(s.micro), remaining: remOf(s.fp), applied: s.applied, tx: s.tx, error: s.error })),
      };
    });
    const candidates = [...views.values()].filter((v) => (v.status === 'advanced' || v.status === 'overdue') && BigInt(v.face.micro) > BigInt(v.repaid.micro))
      .map((v) => ({ fp: v.fp, label: label(v.fp), invoiceNo: invOf(v), debtor: v.debtor.label ?? '발주 회사 칸 비움', remaining: remOf(v.fp)!, status: v.status }))
      .sort((a, b) => a.debtor.localeCompare(b.debtor) || a.invoiceNo.localeCompare(b.invoiceNo));
    return { items, candidates, holds: this.holds(), note: UNALLOC_NOTE, holdNote: UNALLOC_HOLD_NOTE + ' (모의: 이 탭 안에서만 남습니다)' };
  }
  async park(input: UnallocParkInput): Promise<UnallocParkResult> {
    await this.admin();
    type L = { row: number | null; paidOn: string; remitter: string; amount: string; memo: string; ref: string };
    let lines: L[];
    if (input.csv?.trim()) {
      const rows = parseCsv(input.csv);
      if (!rows.length) fail(400, 'BadCsv', '은행 내역 CSV 가 비었습니다.');
      const pick = (r: Record<string, string>, ...ks: string[]) => ks.map((k) => r[k]).find((x) => x !== undefined) ?? '';
      lines = rows.map((r, i) => ({ row: i + 1, paidOn: pick(r, 'paid_on', '입금일'), remitter: pick(r, 'remitter', '송금인'), amount: pick(r, 'amount', '금액'), memo: pick(r, 'memo', '적요'), ref: pick(r, 'ref', '참조') }));
    } else {
      if (!input.paidOn || !/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) fail(400, 'BadInput', 'paidOn(입금일 YYYY-MM-DD)이 필요합니다.');
      if (!input.remitter?.trim()) fail(400, 'BadInput', 'remitter(송금인)가 필요합니다.');
      lines = [{ row: null, paidOn: input.paidOn!, remitter: input.remitter!.trim(), amount: String(input.amountUsd ?? ''), memo: (input.memo ?? '').trim(), ref: (input.ref ?? '').trim() }];
    }
    const added: number[] = [];
    const skipped: { row: number; why: string }[] = [];
    for (const l of lines) {
      let micro = 0n;
      try { micro = usdToMicroBig(l.amount); } catch (e) { if (l.row == null) fail(400, 'BadInput', (e as Error).message); skipped.push({ row: l.row ?? 0, why: (e as Error).message }); continue; }
      if (micro <= 0n) { if (l.row == null) fail(400, 'BadInput', '입금액은 0보다 커야 합니다.'); skipped.push({ row: l.row ?? 0, why: '입금액이 0 이하' }); continue; }
      const ref = await sha(l.ref ? `REF|${l.ref}` : `ROW|${l.paidOn}|${l.remitter}|${l.amount}|${l.memo}`);
      const dup = U.remits.has(ref) ? '이 송금은 이미 반영했습니다.' : U.items.find((x) => x.remitRef === ref && x.status !== 'cancelled') ? '이 송금은 이미 미배분으로 묶었습니다.' : null;
      if (dup) { if (l.row == null) fail(409, 'AlreadyApplied', dup, '같은 송금 참조는 한 번만 반영합니다.'); skipped.push({ row: l.row ?? 0, why: dup }); continue; }
      const id = U.next++;
      U.items.push({ id, paidOn: l.paidOn, remitter: l.remitter, micro, memo: l.memo, ref: l.ref, remitRef: ref, status: 'open', splits: [], createdTs: Math.floor(Date.now() / 1000) });
      added.push(id);
    }
    return { added, skipped, view: await this.unallocated() };
  }
  async split(id: number, input: UnallocSplitInput): Promise<UnallocView> {
    await this.admin();
    const it = this.item(id);
    if (it.status !== 'open') fail(409, 'BadState', `미배분 ${it.id}번은 나눔을 바꿀 수 없습니다.`);
    const seen = new Set<string>();
    const out: MSplit[] = [];
    const holds = this.holds();
    for (const x of input.items ?? []) {
      if (seen.has(x.fp)) fail(400, 'BadInput', '같은 송장을 두 번 적었습니다.');
      seen.add(x.fp);
      let micro = 0n;
      try { micro = usdToMicroBig(x.amountUsd); } catch (e) { fail(400, 'BadInput', (e as Error).message); }
      if (micro <= 0n) fail(400, 'BadInput', '나눈 금액은 0보다 커야 합니다.');
      const n = await this.api.note(x.fp);
      if (n.status !== 'advanced' && n.status !== 'overdue') fail(409, 'BadState', '선지급했거나 연체 표시된 채권에만 입금을 나눕니다.');
      if (micro > BigInt(n.face.micro) - BigInt(n.repaid.micro)) fail(400, 'TooMuch', '나눈 금액이 남은 액면보다 큽니다.');
      if (holds[x.fp] && holds[x.fp] !== holdLabel(it.id)) fail(409, 'OnHold', `이 송장은 이미 ${holds[x.fp]}입니다.`);
      out.push({ fp: x.fp, micro, applied: false });
    }
    it.splits = out;
    return this.unallocated();
  }
  async apply(id: number): Promise<UnallocApplyResult> {
    await this.admin();
    const it = this.item(id);
    if (it.status !== 'open' && it.status !== 'partial') fail(409, 'BadState', `미배분 ${it.id}번은 이미 끝났습니다.`);
    if (!it.splits.length) fail(400, 'BadInput', '먼저 송장별 금액을 나눠 적으세요.');
    const sum = it.splits.reduce((a, s) => a + s.micro, 0n);
    if (sum !== it.micro) fail(400, 'SumMismatch', `나눈 합($${Number(sum) / 1e6})이 입금액($${Number(it.micro) / 1e6})과 다릅니다. 합이 같을 때만 반영합니다.`, `차이 $${Number(it.micro - sum) / 1e6}`);
    if (it.status === 'open' && U.remits.has(it.remitRef)) fail(409, 'AlreadyApplied', '이 송금은 이미 반영했습니다.');
    const { now, spd } = await this.dating();
    const back = Math.max(0, Math.round((Date.parse(kstDate(Date.now()) + 'T00:00:00Z') - Date.parse(it.paidOn + 'T00:00:00Z')) / 86_400_000));
    let ok = true;
    for (const s of it.splits) {
      if (s.applied) continue;
      const n = await this.api.note(s.fp);
      const paidOn = Math.min(now, Math.max(n.advancedTs ?? 0, now - back * spd));
      const r = await this.api.act(s.fp, 'repay', { amountUsd: Number(s.micro) / 1e6, paidOn, ref: it.ref });
      if (r.ok) { s.applied = true; s.tx = r.tx; s.error = undefined; } else { ok = false; s.error = r.error; }
    }
    const done = it.splits.every((s) => s.applied);
    it.status = done ? 'applied' : 'partial';
    if (done) U.remits.add(it.remitRef);
    const item = (await this.unallocated()).items.find((x) => x.id === it.id)!;
    return ok ? { ok: true, item } : { ok: false, item, error: it.splits.find((s) => s.error)?.error };
  }
  async cancel(id: number): Promise<UnallocView> {
    await this.admin();
    const it = this.item(id);
    if (it.status !== 'open') fail(409, 'BadState', '반영을 시작한 미배분은 거둘 수 없습니다.');
    it.status = 'cancelled';
    return this.unallocated();
  }
}
