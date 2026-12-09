// 오프라인 모의의 관문 1 도구와 시연 측정. 서버(app/server/src/gate1.ts)와 같은 모양으로 답한다.
// 대조 규칙은 tools/reconcile.py 를 줄여 옮겼다(금액은 센트 정수). 실제 서버는 파이썬 도구를 그대로 부른다.
import {
  DEMO_KRW_PER_USD, LEDGER_NOTE, METRICS_NOTE, SCREEN_NOTE, ledgerSample, syntheticImo,
  type LedgerForm7, type LedgerInput, type LedgerResult, type LedgerRow, type LedgerState, type LedgerTemplate, type MetricsSummary,
  type MonthCount, type OutputKind, type RegistrationMetric, type ScreenResult, type SupplierMetrics,
} from '@shared/gate1';
import { parseCsv } from '../../lib/csv';
import { sha256Hex } from '../../lib/sha256';
import { ApiFailure } from '../types';
import type { Form7Row, Gate1Api } from '../gate1';
import { D, type MockChain } from './core';
import { sleep } from './util';

const kstDate = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
const kstMonth = (ms: number) => kstDate(ms).slice(0, 7);
const nextMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : Math.round((s[k - 1] + s[k]) / 2); };
const bad = (message: string, hint?: string): never => { throw new ApiFailure({ code: 'BadInput', message, hint }, 400); };

// 이 브라우저 탭 안에서만 남는 측정(새로 고치면 사라진다)
const M = {
  regs: [] as { supplier: string; ts: number; ms: number; synthetic: boolean; pasted: number }[],
  outputs: new Map<string, { supplier: string; ts: number }>(),
  downloads: [] as { supplier: string; kind: string; ts: number }[],
};

const SAMPLE_LIST = `"type","caption","imo","risk","countries","flag","mmsi","id","url","datasets","aliases"
"VESSEL","SAMPLE SANCTIONED (합성 예시)","IMO9321483","sanction","ru","ru","","sample-1","","us_ofac_sdn;eu_sanctions_map",""
"VESSEL","SAMPLE SANCTIONED (합성 예시)","IMO9321483","mare.shadow","ru","ru","","sample-1b","","ua_war_sanctions",""
"VESSEL","SAMPLE DETAINED ONLY (합성 예시)","IMO9000015","mare.detained;reg.warn","pa","pa","","sample-2","","tokyo_mou_detention",""
"ORGANIZATION","SAMPLE OWNER (합성 예시)","","sanction","ru","","","sample-3","","us_ofac_sdn",""`;

// ───────── tools/reconcile.py 줄여 옮김 ─────────
const norm = (s: string) => (s ?? '').replace(/[\s.,()]/g, '').toLowerCase();
const ikey = (s: string) => (s ?? '').replace(/[\s-]/g, '').toUpperCase();
const names = (memoKey: string, invKey: string) => new RegExp(`(?<![0-9A-Z])${invKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Z])`).test(memoKey);
const cents = (s: string) => { const t = (s ?? '').replace(/,/g, '').trim() || '0'; if (!/^-?\d+(\.\d+)?$/.test(t)) bad(`금액을 읽을 수 없다: ${s}`); return Math.round(Number(t) * 100); };
const fmt = (c: number) => (c % 100 === 0 ? (c / 100).toLocaleString('en-US') : (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const day = (s: string) => { const t = (s ?? '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) bad(`날짜를 읽을 수 없다: ${s}`); return t; };

type Inv = {
  no: string; key: string; permit: string; line: string; debtor: string; d: string; amount: number; issued: string; due: string;
  rem: number; charge: number; paid: { date: string; remitter: string; amount: number; memo: string; byAmount: boolean; byAlias: boolean; charge: number }[];
  hints: string[]; permitState: string; permitWhy: string[]; buyerState: string;
};

function reconcile(inp: { permits: string; invoices: string; bank: string; aliases: string; asof: string; bankCharge: string }): LedgerResult {
  const permits = parseCsv(inp.permits), invoices = parseCsv(inp.invoices), bank = parseCsv(inp.bank), aliases = parseCsv(inp.aliases);
  if (!invoices.length) bad('매출 장부(송장) CSV 가 비었다');
  const chargeMax = cents(inp.bankCharge || '0');
  const lines = new Map(permits.map((p) => [`${p.permit_no}|${p.line_no}`, p]));
  const totals = new Map<string, number>();
  for (const p of permits) if ((p.permit_total ?? '').trim()) {
    const v = cents(p.permit_total);
    if (totals.has(p.permit_no) && totals.get(p.permit_no) !== v) bad(`허가 ${p.permit_no}의 금액합계(permit_total)가 줄마다 다르다`);
    totals.set(p.permit_no, v);
  }
  const debtors = new Map(invoices.map((i) => [norm(i.debtor), i.debtor]));
  const alias = new Map(aliases.map((a) => [norm(a.remitter_alias), norm(a.debtor)]));
  const debtorOf = (r: string) => { const n = norm(r); return debtors.has(n) ? n : alias.get(n) ?? null; };
  const allow = (rem: number) => Math.min(chargeMax, rem / 200);
  const shortOk = (rem: number, amt: number) => rem - amt >= 0 && rem - amt <= allow(rem);
  const inv: Inv[] = invoices.map((i) => {
    const amt = cents(i.amount);
    return { no: i.invoice_no, key: ikey(i.invoice_no), permit: i.permit_no, line: i.line_no, debtor: i.debtor, d: norm(i.debtor), amount: amt, issued: day(i.issued_on), due: day(i.due_on), rem: amt, charge: 0, paid: [], hints: [], permitState: '', permitWhy: [], buyerState: '-' };
  });
  const usedLine = new Map<string, number>(), usedPermit = new Map<string, number>();
  for (const x of inv) { const k = `${x.permit}|${x.line}`; usedLine.set(k, (usedLine.get(k) ?? 0) + x.amount); usedPermit.set(x.permit, (usedPermit.get(x.permit) ?? 0) + x.amount); }
  for (const x of inv) {
    const p = lines.get(`${x.permit}|${x.line}`);
    const flags: string[] = [];
    if (!p) { flags.push('없음'); x.permitWhy.push('허가 줄 없음'); x.buyerState = '-'; } else {
      const la = cents(p.amount), u = usedLine.get(`${x.permit}|${x.line}`)!;
      if (u > la) { flags.push('송장 금액 초과'); x.permitWhy.push(`송장 금액 초과(허가 금액 ${fmt(la)}, 이 건의 송장 합계 ${fmt(u)})`); }
      x.buyerState = norm(p.buyer) === x.d ? '일치' : `불일치(발주서의 발주 회사 ${p.buyer})`;
    }
    const t = totals.get(x.permit);
    if (t !== undefined && usedPermit.get(x.permit)! > t) { flags.push('금액합계 초과'); x.permitWhy.push(`금액합계 초과(허가서 금액합계 ${fmt(t)}, 이 허가의 송장 합계 ${fmt(usedPermit.get(x.permit)!)})`); }
    x.permitState = flags.join(', ') || '맞음';
  }
  const take = (x: Inv, pay: { date: string; remitter: string; amount: number; memo: string }, byAmount: boolean, charge: number) => {
    x.rem -= pay.amount + charge; x.charge += charge; x.paid.push({ ...pay, byAmount, byAlias: norm(pay.remitter) !== x.d, charge });
  };
  const unmatched: { date: string; remitter: string; amount: number; memo: string; why: string }[] = [];
  for (const b of [...bank].sort((a, c) => day(a.paid_on).localeCompare(day(c.paid_on)))) {
    const pay = { date: day(b.paid_on), remitter: b.remitter, amount: cents(b.amount), memo: b.memo ?? '' };
    const d = debtorOf(pay.remitter), memo = ikey(pay.memo);
    const hits = inv.filter((x) => names(memo, x.key));
    if (pay.amount <= 0) { unmatched.push({ ...pay, why: '입금이 아니다(금액 0 이하)' }); continue; }
    if (hits.length > 1) { unmatched.push({ ...pay, why: '송장번호가 여럿(나눠 맞추지 않는다)' }); continue; }
    if (hits.length === 1) {
      const x = hits[0];
      let why: string;
      if (d !== x.d) why = `이름 불일치(송장 ${x.no}의 채무자는 ${x.debtor}, 송금인은 ${d === null ? '채무자 목록과 별칭에 없는 이름' : debtors.get(d)})`;
      else if (pay.amount > x.rem) why = `금액 불일치(송장 ${x.no}의 남은 금액 ${fmt(x.rem)}보다 많다)`;
      else { take(x, pay, false, shortOk(x.rem, pay.amount) ? x.rem - pay.amount : 0); continue; }
      unmatched.push({ ...pay, why }); x.hints.push(`송장번호가 적힌 ${pay.date} 입금 ${fmt(pay.amount)}을 맞추지 않았다: ${why}`);
      continue;
    }
    if (d === null) { unmatched.push({ ...pay, why: '송장번호 없음, 이름 불일치(채무자 목록과 별칭에 없는 송금인)' }); continue; }
    const same = inv.filter((x) => x.d === d && x.rem > 0 && shortOk(x.rem, pay.amount));
    if (same.length === 1) { take(same[0], pay, true, same[0].rem - pay.amount); continue; }
    unmatched.push({ ...pay, why: '송장번호 없음, ' + (same.length ? '같은 금액의 열린 송장이 여럿' : `금액 불일치(${debtors.get(d)}의 열린 송장 중 남은 금액이 같은 것이 없다)`) });
  }
  const link = (x: Inv, p: { remitter: string; amount: number; memo: string }) => names(ikey(p.memo), x.key) || (p.amount > 0 && debtorOf(p.remitter) === x.d && shortOk(x.rem, p.amount));
  const rows: LedgerRow[] = [];
  const bundle: string[] = [], hold: string[] = [];
  const counts: Record<LedgerState, number> = { paid: 0, paidLate: 0, partial: 0, unpaid: 0, overdue: 0 };
  let auto = 0, review = 0, waiting = 0, chargeN = 0;
  for (const x of inv) {
    const status = x.rem === 0 ? '전액' : inp.asof > x.due ? '만기 지남' : x.paid.length ? '부분' : '없음';
    const links = status === '만기 지남' ? unmatched.filter((p) => link(x, p)) : [];
    const reasons = [...x.permitWhy];
    if (x.buyerState.startsWith('불일치')) reasons.push('발주 회사와 채무자가 다르다');
    if (x.charge) reasons.push(`은행 수수료 차감 추정 ${fmt(x.charge)}(사람 확인)`);
    if (status === '만기 지남') reasons.push(`남은 ${fmt(x.rem)}, ` + (links.length ? '맞추지 못한 입금이 이 송장의 것일 수 있다(묶기 전에 볼 송장)' : '입금 미확인(다른 계좌 수금, 상계는 조사하지 않음)'));
    else if (status === '부분') reasons.push(`남은 ${fmt(x.rem)}`);
    reasons.push(...x.hints);
    const ok = x.permitState === '맞음' && x.buyerState === '일치';
    const kind = ok && status === '전액' && !x.charge ? '자동' : ok && status === '없음' ? '대기' : '사람';
    if (kind === '자동') auto++; else if (kind === '대기') waiting++; else review++;
    if (x.charge) chargeN++;
    const last = x.paid.reduce<string | null>((m, p) => (!m || p.date > m ? p.date : m), null);
    const state: LedgerState = status === '전액' ? (last && last > x.due ? 'paidLate' : 'paid') : status === '만기 지남' ? 'overdue' : status === '부분' ? 'partial' : 'unpaid';
    counts[state]++;
    if (status === '만기 지남') (links.length ? hold : bundle).push(x.no);
    rows.push({
      invoiceNo: x.no, permitNo: x.permit, lineNo: x.line, debtor: x.debtor, amount: fmt(x.amount), issuedOn: x.issued, dueOn: x.due, status, state, kind,
      permitCheck: x.permitState, buyerCheck: x.buyerState, remaining: fmt(x.rem), charge: fmt(x.charge), lastPaidOn: status === '전액' ? last : null, reasons,
      paid: x.paid.map((p) => ({ date: p.date, remitter: p.remitter, amount: fmt(p.amount), memo: p.memo, byAmount: p.byAmount, byAlias: p.byAlias, charge: fmt(p.charge) })),
    });
  }
  const summary = { invoices: inv.length, auto, review, waiting, unmatched: unmatched.length, bank_charge: chargeN, bundle: bundle.length, hold: hold.length };
  const md = [
    `# 수금 대조, 기준일 ${inp.asof} (오프라인 모의)`, '', '업체가 자기 장부를 맞춰 본 정리본이다. 은행, 세관, 매입 금융회사의 확인이 아니다.', '',
    '| 송장 | 채무자 | 액면 | 입금 상태 | 남은 금액 | 맞지 않은 이유 |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.invoiceNo} | ${r.debtor} | ${r.amount} | ${r.status} | ${r.remaining} | ${r.reasons.join(' / ') || '-'} |`),
    '', '## 청구 증빙 묶음(만기 지난 송장)', '', ...(bundle.length ? bundle.map((b) => `- 송장 ${b}, 입금 미확인(다른 계좌 수금, 상계는 조사하지 않음)`) : ['없음']),
    '', '## 요약', '', `송장 ${summary.invoices}건 중 자동으로 맞춘 것 ${auto}건, 사람이 볼 것 ${review}건, 만기 전이라 입금을 기다리는 것 ${waiting}건. 맞추지 못한 입금 ${unmatched.length}건. 청구 증빙 묶음 ${bundle.length}건, 묶기 전에 볼 송장 ${hold.length}건.`,
  ].join('\n');
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const csv = ['invoice_no,permit_no,line_no,permit_check,buyer_check,debtor,amount,status,matched,remaining,reason',
    ...rows.map((r) => [r.invoiceNo, r.permitNo, r.lineNo, r.permitCheck, r.buyerCheck, r.debtor, r.amount, r.status, r.paid.map((p) => `${p.date}, ${p.remitter}, ${p.amount}`).join('; ') || '-', r.remaining, r.reasons.join(' / ')].map(q).join(','))].join('\r\n') + '\r\n';
  return {
    asof: inp.asof, rows, unmatched: unmatched.map((p) => ({ date: p.date, remitter: p.remitter, amount: fmt(p.amount), memo: p.memo, why: p.why })),
    bundle, hold, summary, counts, markdown: md, csv, source: 'mock', note: LEDGER_NOTE,
  };
}

function chain(): MockChain {
  const m = (window as unknown as { __hangjeokMock?: { chain: MockChain } }).__hangjeokMock;
  if (!m) throw new ApiFailure({ code: 'NotReady', message: '모의 체인이 아직 없습니다.' });
  return m.chain;
}

export class MockGate1 implements Gate1Api {
  constructor(private roleId: string) {}
  private supplier(what: string): string {
    const r = chain().role(this.roleId);
    if (!r || r.kind !== 'supplier') throw new ApiFailure({ code: 'RoleNotAllowed', message: `${what}은(는) 업체 역할이 합니다.`, hint: '화면 위에서 역할을 업체로 바꾸세요.' }, 403);
    return r.pubkey!;
  }
  private today() { return kstDate(Date.now()); }
  private input(b: LedgerInput) {
    if (!b || typeof b.invoices !== 'string') bad('매출 장부(송장) CSV 가 필요합니다.');
    return { permits: b.permits ?? '', invoices: b.invoices, bank: b.bank ?? '', aliases: b.aliases ?? '', asof: b.asof && /^\d{4}-\d{2}-\d{2}$/.test(b.asof) ? b.asof : this.today(), bankCharge: String(b.bankCharge ?? '0') || '0' };
  }

  async ledgerSample() { await sleep(80); return ledgerSample(this.today()); }
  async ledgerFromApp(): Promise<LedgerTemplate> {
    await sleep(120);
    this.supplier('앱 기록으로 장부 만들기');
    const c = chain();
    const kst = (ts: number) => kstDate((ts - c.offset) * 1000);
    const q = (s: string | number) => { const t = String(s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const P = ['permit_no,line_no,vessel,loaded_on,amount,buyer,permit_total,source_file,source_page'];
    const I = ['invoice_no,permit_no,line_no,debtor,amount,issued_on,due_on'];
    const mine = c.notes.filter((n) => n.supplier === this.roleId).sort((a, b) => a.deliveryTs - b.deliveryTs || a.line - b.line);
    for (const n of mine) {
      const pm = c.permit(n.permitKey); if (!pm) continue;
      const v = c.vessel(n.vesselKey);
      P.push([pm.permitNo, n.line, v?.name ?? '', kst(n.deliveryTs), n.face / 1e6, n.debtorName, pm.totalFace / 1e6, `업체 보관 폴더/${pm.permitNo}.jpg`, 1].map(q).join(','));
      I.push([n.invoiceNo, pm.permitNo, n.line, n.debtorName, n.face / 1e6, kst(n.deliveryTs), kst(n.dueTs)].map(q).join(','));
    }
    return { permits: P.join('\n') + '\n', invoices: I.join('\n') + '\n', bank: 'paid_on,remitter,amount,memo\n', aliases: 'debtor,remitter_alias\n', asof: this.today(), bankCharge: '0', label: `앱에 올린 내 채권 ${mine.length}줄(모의, 은행 내역은 비어 있음)` };
  }
  async reconcileLedger(b: LedgerInput) { await sleep(250); this.supplier('내 장부 대조'); return reconcile(this.input(b)); }
  async ledgerForm7(b: LedgerInput): Promise<LedgerForm7> {
    await sleep(200);
    this.supplier('장부에서 양식 7 만들기');
    const inp = this.input(b);
    const permits = parseCsv(inp.permits);
    if (!permits.length) bad('허가 줄 CSV 가 비었다');
    const by = new Map<string, { date: string; sum: number; total: number | null; krw: number | null; src: string; page: string }>();
    for (const p of permits) {
      const g = by.get(p.permit_no) ?? { date: p.loaded_on, sum: 0, total: null, krw: null, src: '', page: '' };
      g.sum += cents(p.amount);
      if ((p.permit_total ?? '').trim()) g.total = cents(p.permit_total);
      if ((p.krw ?? '').trim()) g.krw = Math.round(cents(p.krw) / 100);
      g.src ||= p.source_file ?? ''; g.page ||= p.source_page ?? '';
      if (p.loaded_on && p.loaded_on < g.date) g.date = p.loaded_on;
      by.set(p.permit_no, g);
    }
    const start = new Date(Date.parse(inp.asof + 'T00:00:00Z') - 365 * 86_400_000).toISOString().slice(0, 10);
    const kept: LedgerForm7['kept'] = []; const dropped: [number, string][] = [];
    let i = 1; let rate = false, led = false;
    for (const [no, g] of by) {
      i++;
      if (!(g.date > start && g.date <= inp.asof)) { dropped.push([i, `기준일 ${inp.asof} 앞 1년 밖이다(${g.date})`]); continue; }
      if (!g.src.trim()) { dropped.push([i, '원본 파일 위치가 없다']); continue; }
      const usd = (g.total ?? g.sum) / 100;
      if (g.krw === null) rate = true; else led = true;
      kept.push({ date: g.date, no, krw: g.krw ?? Math.round(usd * DEMO_KRW_PER_USD), usd, src: g.src, page: g.page });
    }
    kept.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
    const csv = ['순번,적재 허가 일자,적재허가서 신청번호,금액(KRW),금액(USD),원본 위치', ...kept.map((k, n) => [n + 1, k.date, k.no, k.krw, k.usd.toFixed(2), k.page ? `${k.src} ${k.page}쪽` : k.src].join(',')), '',
      `선용품 선적 실적 확인서(양식 7) 초안, 기준일 ${inp.asof}, 업체 장부에서 만든 정리본이며 부산항만공사의 확인, 인증이 아니다(오프라인 모의)`].join('\r\n') + '\r\n';
    return { filename: `form7-ledger-${inp.asof}.csv`, csv: '﻿' + csv, markdown: '', kept, dropped, krwFrom: rate && led ? 'mixed' : rate ? 'demo-rate' : 'ledger' };
  }

  async screen(q: { vessel?: string; imo?: string }): Promise<ScreenResult> {
    await sleep(150);
    const c = chain();
    const extra = c.vessels.filter((v) => v.sanctionListed).map((v) => `"VESSEL","${v.name} (합성 예시)","IMO${String(syntheticImo(v.label)).padStart(7, '0')}","sanction","","","","app-${v.label}","","synthetic_app_list",""`);
    const text = [SAMPLE_LIST, ...extra].join('\n') + '\n';
    const listHash = await sha256Hex(new TextEncoder().encode(text));
    let imo: number | null = null;
    const query: ScreenResult['query'] = { imo: null };
    if (q.vessel) {
      const v = c.vessel(q.vessel) ?? c.vessel(q.vessel.replace(/^합성선\s*/, ''));
      if (!v) throw new ApiFailure({ code: 'VesselNotFound', message: `모르는 배입니다: ${q.vessel}`, hint: '배 목록에 있는 이름(예: 합성선 S-03)이나 IMO 번호를 넣으세요.' }, 404);
      imo = syntheticImo(v.label); Object.assign(query, { vessel: v.name, vesselKey: v.key, syntheticImo: true });
    } else if (q.imo && q.imo.trim()) {
      const digits = q.imo.replace(/[^0-9]/g, '');
      if (digits.length !== 7) bad('IMO 번호는 숫자 7자리입니다(예: IMO 9321483).');
      imo = Number(digits);
    }
    query.imo = imo;
    let result: ScreenResult['result'] = null;
    if (imo !== null) {
      const hits = parseCsv(text).filter((r) => (r.type || 'VESSEL') === 'VESSEL' && Number((r.imo ?? '').replace(/[^0-9]/g, '')) === imo);
      const risks = [...new Set(hits.flatMap((h) => (h.risk ?? '').split(';').filter(Boolean)))].sort();
      result = {
        imo, listed: risks.some((r) => r.startsWith('sanction')), detained: risks.includes('mare.detained'), shadow_fleet: risks.includes('mare.shadow'), risks,
        sources: [...new Set(hits.flatMap((h) => (h.datasets ?? '').split(';').filter(Boolean)))].sort(), names: [...new Set(hits.map((h) => h.caption))].slice(0, 3),
      };
    }
    const now = Math.floor(Date.now() / 1000);
    return { listName: '합성 제재 명단(시연)', listHash, listRows: text.trim().split('\n').length - 1, asOf: now, screenedAt: now, query, result, note: SCREEN_NOTE, source: 'mock' };
  }

  async form7Rows(supplier: string): Promise<{ rows: Form7Row[]; krwPerUsd?: number }> {
    await sleep(100);
    const c = chain();
    const s = c.roles.find((r) => r.pubkey === supplier || r.id === supplier);
    if (!s) throw new ApiFailure({ code: 'NotFound', message: '업체를 찾지 못했습니다.' }, 404);
    // 모의 체인은 하루가 D초다. 지난 체인 시각을 실제 날짜로 펴서 적는다(모의 양식 7 과 같은 규칙)
    const date = (ts: number) => kstDate(Date.now() - ((c.now() - ts) / D) * 86_400_000);
    const rows = c.permits.filter((p) => p.supplier === s.id && p.lines > 0).sort((a, b) => a.createdTs - b.createdTs).map((p) => {
      const pd = (p.fields as { permitDate?: string }).permitDate;
      return { date: pd && /^\d{4}-\d{2}-\d{2}$/.test(pd) ? pd : date(p.createdTs), no: p.permitNo, krw: Math.round((p.totalFace / 1e6) * DEMO_KRW_PER_USD), usd: p.totalFace / 1e6, src: `업체 보관 폴더/${p.permitNo}.jpg`, page: '1' };
    });
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
    return { rows, krwPerUsd: DEMO_KRW_PER_USD };
  }

  async recordRegistration(m: RegistrationMetric): Promise<SupplierMetrics> {
    await sleep(60);
    const sup = this.supplier('등록 시간 기록');
    const now = Date.now();
    M.regs.push({ supplier: sup, ts: now, ms: Math.max(0, Math.round(m.ms)), synthetic: !!m.synthetic, pasted: m.pastedFields || 0 });
    for (const fp of m.fps ?? []) if (!M.outputs.has(fp) && chain().note(fp)?.supplier === this.roleId) M.outputs.set(fp, { supplier: sup, ts: now });
    return this.metricsOf(sup);
  }
  async recordOutput(kind: OutputKind) { await sleep(30); M.downloads.push({ supplier: this.supplier('내려받기 기록'), kind, ts: Date.now() }); }

  private metricsOf(sup: string): SupplierMetrics {
    const regs = M.regs.filter((r) => r.supplier === sup);
    const outs = [...M.outputs.values()].filter((o) => o.supplier === sup);
    const dls = M.downloads.filter((d) => d.supplier === sup);
    const months = new Map<string, MonthCount>();
    const at = (ts: number) => { const k = kstMonth(ts); if (!months.has(k)) months.set(k, { month: k, outputs: 0, registrations: 0, downloads: 0 }); return months.get(k)!; };
    regs.forEach((r) => at(r.ts).registrations++); outs.forEach((o) => at(o.ts).outputs++); dls.forEach((d) => at(d.ts).downloads++);
    const byMonth = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    const firstMonth = byMonth.find((x) => x.outputs > 0 || x.registrations > 0)?.month ?? null;
    const secondMonth = firstMonth ? nextMonth(firstMonth) : null;
    const secondMonthOutputs = secondMonth && kstMonth(Date.now()) >= secondMonth ? (months.get(secondMonth)?.outputs ?? 0) : null;
    return {
      supplier: sup, label: chain().roles.find((r) => r.pubkey === sup)?.label, registrations: regs.length, medianMs: median(regs.map((r) => r.ms)),
      lastMs: regs.length ? regs[regs.length - 1].ms : null, syntheticRuns: regs.filter((r) => r.synthetic).length, pastedRuns: regs.filter((r) => r.pasted > 0).length,
      outputs: outs.length, downloads: dls.length, byMonth, firstMonth, secondMonth, secondMonthOutputs,
    };
  }
  async supplierMetrics(supplier?: string): Promise<SupplierMetrics> {
    await sleep(60);
    const c = chain(); const me = c.role(this.roleId);
    const sup = supplier ? (c.roles.find((r) => r.id === supplier || r.pubkey === supplier)?.pubkey ?? supplier) : me?.kind === 'supplier' ? me.pubkey! : '';
    if (!sup) bad('supplier(업체 역할 id 나 공개 키)가 필요합니다.');
    if (!(me?.kind === 'admin' || me?.kind === 'operator' || me?.kind === 'attestor' || me?.pubkey === sup)) throw new ApiFailure({ code: 'RoleNotAllowed', message: '다른 업체의 측정은 운영자, 심사 담당만 봅니다.' }, 403);
    return this.metricsOf(sup);
  }
  async metricsSummary(): Promise<MetricsSummary> {
    await sleep(80);
    const c = chain(); const me = c.role(this.roleId);
    if (!(me?.kind === 'admin' || me?.kind === 'operator' || me?.kind === 'attestor')) throw new ApiFailure({ code: 'RoleNotAllowed', message: '측정 합계는 운영자, 심사 담당이 봅니다.', hint: '역할을 운영자로 바꾸세요.' }, 403);
    const suppliers = c.roles.filter((r) => r.kind === 'supplier').map((r) => this.metricsOf(r.pubkey!));
    return {
      suppliers,
      total: {
        registrations: M.regs.length, medianMs: median(M.regs.map((r) => r.ms)), outputs: M.outputs.size, downloads: M.downloads.length,
        suppliersInSecondMonth: suppliers.filter((s) => (s.secondMonthOutputs ?? 0) > 0).length,
        notesRegistered: c.notes.length, registrationsRejected: c.rejectedRegistrations,
      },
      note: METRICS_NOTE,
    };
  }
}
