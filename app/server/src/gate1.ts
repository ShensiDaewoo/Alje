// 관문 1(금융 없음) 업체 도구와 시연 측정. 모두 체인 밖이다. 체인에 거래를 보내지 않고 점수에도 들어가지 않는다.
//   업체 장부 대조   POST /api/gate1/ledger           허가 줄·매출 장부·은행 내역 CSV → tools/reconcile.py → 송장별 입금됨·대기·만기 지남
//                    POST /api/gate1/ledger/form7     같은 허가 줄 CSV → tools/form7.py → 양식 7 초안
//                    GET  /api/gate1/ledger/sample    합성 장부 표본(오늘 기준 날짜)
//                    GET  /api/gate1/ledger/from-app  이 업체가 앱에 올린 허가서·채권에서 허가 줄·매출 장부 CSV 를 만든다
//   제재·억류 대조   GET|POST /api/gate1/screen?vessel=&imo=   tools/screen.py 를 합성 명단으로 돌려 명단 해시·결과를 준다
//                    GET  /api/gate1/screen/list      합성 명단의 이름·해시·줄 수·기준 시각(심사 서명 값으로 쓸 수 있다)
//   시연 측정        POST /api/metrics/registration   마법사 등록 시간(브라우저가 잼)과 등록된 줄
//                    POST /api/metrics/output         내려받은 출력(양식 7·장부 대조)
//                    GET  /api/metrics/supplier?supplier=   업체별(업체 자신·운영자)
//                    GET  /api/metrics/summary        모든 업체 합계(운영자·심사 담당)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import {
  DEMO_KRW_PER_USD, LEDGER_NOTE, METRICS_NOTE, SCREEN_NOTE, ledgerSample, syntheticImo,
  type LedgerForm7, type LedgerInput, type LedgerResult, type LedgerTemplate, type MetricsSummary, type MonthCount, type OutputKind,
  type RegistrationMetric, type ScreenResult, type SupplierMetrics,
} from '../../shared/gate1.ts';
import { hex } from './chain.ts';
import { REPO_ROOT, SERVER_DIR } from './config.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';

type Req = { query: URLSearchParams; body: any; role: RoleId };
type Route = (method: string, pattern: string, h: (r: any) => Promise<unknown>) => void;

const kstDate = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
const kstMonth = (ms: number) => kstDate(ms).slice(0, 7);
const nextMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : Math.round((s[k - 1] + s[k]) / 2); };
const csvCell = (x: string | number) => { const s = String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function py(script: string, input: unknown, what: string): any {
  const r = spawnSync('python3', ['-I', '-B', join(SERVER_DIR, 'py', script)], { input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000 });
  let out: any = null;
  try { out = JSON.parse(r.stdout || 'null'); } catch { out = null; }
  if (out?.error) fail(400, 'BadInput', `${what}가 입력을 받지 않았습니다: ${out.error}`, 'CSV 의 칸 이름과 날짜(YYYY-MM-DD), 금액을 확인하세요.');
  if (r.status !== 0 || !out) fail(500, 'ToolFailed', `파이썬 도구가 실패했습니다(${script}).`, (r.stderr || '').slice(-400));
  return out;
}

const TABLES = `
CREATE TABLE IF NOT EXISTS gate1_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, genesis TEXT NOT NULL, supplier TEXT NOT NULL, ts INTEGER NOT NULL, ms INTEGER NOT NULL,
  permit_key TEXT, lines INTEGER NOT NULL, ok_lines INTEGER NOT NULL, pasted INTEGER NOT NULL, typed INTEGER NOT NULL, synthetic INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gate1_outputs (genesis TEXT NOT NULL, fp TEXT NOT NULL, supplier TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (genesis, fp));
CREATE TABLE IF NOT EXISTS gate1_downloads (id INTEGER PRIMARY KEY AUTOINCREMENT, genesis TEXT NOT NULL, supplier TEXT NOT NULL, kind TEXT NOT NULL, ts INTEGER NOT NULL);
`;

export class Gate1 {
  private ready = false;
  constructor(readonly ctx: Ctx) {}
  /** 원장이 새로 시작되면(genesis 가 바뀌면) 지난 측정은 세지 않는다 */
  private genesis() {
    if (!this.ready) { this.ctx.store.db.exec(TABLES); this.ready = true; }
    return this.ctx.store.getMeta('genesis') ?? '';
  }
  private supplierOf(role: RoleId, what: string): string {
    if (this.ctx.role(role).kind !== 'supplier') fail(403, 'RoleNotAllowed', `${what}은(는) 업체 역할이 합니다.`, '화면 위에서 역할을 업체로 바꾸세요.');
    return this.ctx.pubkey(role).toBase58();
  }
  private today() { return kstDate(Date.now()); }

  // ───────────── 장부 대조 ─────────────
  sample(): LedgerTemplate { return ledgerSample(this.today()); }

  async fromApp(role: RoleId): Promise<LedgerTemplate> {
    const sup = this.supplierOf(role, '앱 기록으로 장부 만들기');
    const s = await this.ctx.chain.snapshot(0);
    const kst = (ts: number) => kstDate(ts * 1000);
    const P = ['permit_no,line_no,vessel,loaded_on,amount,buyer,permit_total,source_file,source_page'];
    const I = ['invoice_no,permit_no,line_no,debtor,amount,issued_on,due_on'];
    const notes = [...s.notes.values()].filter((n) => n.supplier.toBase58() === sup).sort((a, b) => Number(a.deliveryTs - b.deliveryTs) || a.line - b.line);
    for (const n of notes) {
      const fp = n.fingerprint.toString('hex');
      const row = this.ctx.store.note(fp);
      const prow = this.ctx.store.permit(n.permitKey.toString('hex'));
      if (!prow) continue;
      const vname = this.ctx.store.vessel(hex(n.vesselKey))?.name ?? '';
      const debtor = row?.debtor_name ?? (n.debtorKey ? this.ctx.store.debtor(n.debtorKey.toString('hex'))?.name : '') ?? '';
      const face = (Number(n.face) / 1e6).toFixed(2).replace(/\.00$/, '');
      const total = (Number(BigInt(prow.total_micro)) / 1e6).toFixed(2).replace(/\.00$/, '');
      const srcFile = prow.image_sha ? `앱 서버 저장소 가린 사진 ${prow.image_sha.slice(0, 12)}` : '';
      P.push([prow.permit_no, n.line, vname, kst(Number(n.deliveryTs)), face, debtor, total, srcFile, prow.image_sha ? '1' : ''].map(csvCell).join(','));
      I.push([row?.invoice_no || `HJ-${fp.slice(0, 8).toUpperCase()}`, prow.permit_no, n.line, debtor, face, kst(Number(n.deliveryTs)), kst(Number(n.dueTs))].map(csvCell).join(','));
    }
    return {
      permits: P.join('\n') + '\n', invoices: I.join('\n') + '\n', bank: 'paid_on,remitter,amount,memo\n', aliases: 'debtor,remitter_alias\n',
      asof: kst(s.now), bankCharge: '0', label: `앱에 올린 내 채권 ${notes.length}줄(체인 시각 기준 날짜, 은행 내역은 비어 있음)`,
    };
  }

  private input(b: LedgerInput) {
    if (!b || typeof b.invoices !== 'string') fail(400, 'BadInput', '매출 장부(송장) CSV 가 필요합니다.', 'invoices, permits, bank 칸에 CSV 글을 넣으세요.');
    const asof = b.asof && /^\d{4}-\d{2}-\d{2}$/.test(b.asof) ? b.asof : this.today();
    const charge = String(b.bankCharge ?? '0').replace(/[,$\s]/g, '') || '0';
    if (!/^\d+(\.\d+)?$/.test(charge)) fail(400, 'BadInput', `은행 수수료 상한을 읽을 수 없습니다: ${b.bankCharge}`);
    for (const k of ['permits', 'invoices', 'bank', 'aliases'] as const) {
      if ((b[k] ?? '').length > 2_000_000) fail(413, 'TooLarge', 'CSV 가 너무 큽니다(2MB까지).');
    }
    return { permits: b.permits ?? '', invoices: b.invoices, bank: b.bank ?? '', aliases: b.aliases ?? '', asof, bank_charge: charge };
  }

  reconcile(role: RoleId, b: LedgerInput): LedgerResult {
    this.supplierOf(role, '내 장부 대조');
    const out = py('ledger_json.py', { mode: 'reconcile', ...this.input(b) }, '대조 도구(tools/reconcile.py)');
    return { ...out, source: 'tools/reconcile.py', note: LEDGER_NOTE };
  }

  ledgerForm7(role: RoleId, b: LedgerInput): LedgerForm7 {
    this.supplierOf(role, '장부에서 양식 7 만들기');
    const inp = this.input(b);
    const out = py('ledger_json.py', { mode: 'form7', ...inp, krw_per_usd: DEMO_KRW_PER_USD }, '양식 7 도구(tools/form7.py)');
    const kept = out.kept as LedgerForm7['kept'];
    const total = kept.reduce((a, k) => a + k.krw, 0);
    const lines = [
      ['순번', '적재 허가 일자', '적재허가서 신청번호', '금액(KRW)', '금액(USD)', '원본 위치'].join(','),
      ...kept.map((k, i) => [i + 1, k.date, k.no, k.krw, k.usd.toFixed(2), k.page ? `${k.src} ${k.page}쪽` : k.src].map(csvCell).join(',')),
      '',
      csvCell(`합계 ${kept.length}건, ${total.toLocaleString('en-US')}원, ${kept.reduce((a, k) => a + k.usd, 0).toFixed(2)}달러`),
      csvCell(`자격 기준(최근 1년 ${out.min_count}건 이상, ${Number(out.min_krw).toLocaleString('en-US')}원 이상): 건수 ${kept.length >= out.min_count ? '충족' : '미달'}, 금액 ${total >= out.min_krw ? '충족' : '미달'}`),
      csvCell(`선용품 선적 실적 확인서(양식 7) 초안, 기준일 ${inp.asof}, 업체 장부에서 만든 정리본이며 부산항만공사의 확인, 인증이 아니다, 원본 적재허가서를 붙인다`),
      csvCell(out.krw_from === 'ledger' ? '원화: 장부의 krw 칸' : `원화: 장부의 krw 칸이 빈 줄은 시연 환율 1 USD = ${DEMO_KRW_PER_USD} KRW(합성)`),
      ...(out.dropped as [number, string][]).map(([i, why]) => csvCell(`빠진 ${i}행: ${why}`)),
    ];
    return { filename: `form7-ledger-${inp.asof}.csv`, csv: '﻿' + lines.join('\r\n') + '\r\n', markdown: out.markdown, kept, dropped: out.dropped, krwFrom: out.krw_from };
  }

  // ───────────── 제재·억류 대조 ─────────────
  /** 합성 명단: tools/sample/maritime_sample.csv 의 합성 예시 줄 + 저장소에서 제재 표시가 있는 합성선(합성 IMO) */
  syntheticList(): { path: string; rows: number; hash: string } {
    const sample = readFileSync(join(REPO_ROOT, 'tools', 'sample', 'maritime_sample.csv'), 'utf8').replace(/^﻿/, '').trimEnd();
    const extra = this.ctx.store.vessels().filter((v) => v.sanction).map((v) =>
      ['VESSEL', `${v.name} (합성 예시)`, `IMO${String(syntheticImo(v.label)).padStart(7, '0')}`, 'sanction', '', '', '', `app-${v.label}`, '', 'synthetic_app_list', '']
        .map((c) => `"${c}"`).join(','));
    const text = [sample, ...extra].join('\n') + '\n';
    const dir = join(this.ctx.cfg.dataDir, 'gate1');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'synthetic_sanctions.csv');
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text);
    return { path, rows: text.trim().split('\n').length - 1, hash: createHash('sha256').update(text).digest('hex') };
  }

  screen(q: { vessel?: string; imo?: string | number }): ScreenResult {
    const list = this.syntheticList();
    let imo: number | null = null;
    const query: ScreenResult['query'] = { imo: null };
    if (q.vessel) {
      const v = this.ctx.store.vesselByAny(String(q.vessel)) ?? this.ctx.store.vesselByAny(String(q.vessel).replace(/^합성선\s*/, ''));
      if (!v) fail(404, 'VesselNotFound', `모르는 배입니다: ${q.vessel}`, '배 목록에 있는 이름(예: 합성선 S-01)이나 IMO 번호를 넣으세요.');
      imo = syntheticImo(v!.label);
      Object.assign(query, { vessel: v!.name, vesselKey: v!.key, syntheticImo: true });
    } else if (q.imo !== undefined && String(q.imo).trim() !== '') {
      const digits = String(q.imo).replace(/[^0-9]/g, '');
      if (digits.length !== 7) fail(400, 'BadInput', 'IMO 번호는 숫자 7자리입니다(예: IMO 9321483).');
      imo = Number(digits);
    }
    query.imo = imo;
    const out = py('screen_json.py', { list: list.path, imos: imo !== null ? [imo] : [] }, '제재 대조 도구(tools/screen.py)');
    const r = out.results?.[0];
    return {
      listName: '합성 제재 명단(시연)', listHash: out.summary.list_hash, listRows: list.rows, asOf: r?.as_of ?? Math.floor(Date.now() / 1000), screenedAt: out.screened_at,
      query,
      result: r ? { imo: r.imo, listed: r.listed, detained: r.detained, shadow_fleet: r.shadow_fleet, risks: r.risks, sources: r.sources, names: r.names } : null,
      note: SCREEN_NOTE, source: 'tools/screen.py',
    };
  }

  // ───────────── 시연 측정 ─────────────
  recordRegistration(role: RoleId, m: RegistrationMetric) {
    const sup = this.supplierOf(role, '등록 시간 기록');
    const g = this.genesis();
    const ms = Math.round(Number(m?.ms));
    if (!Number.isFinite(ms) || ms < 0 || ms > 24 * 3600_000) fail(400, 'BadInput', '걸린 시간(ms)이 맞지 않습니다.');
    const fps = Array.isArray(m.fps) ? m.fps.filter((x) => /^[0-9a-f]{64}$/i.test(String(x))).map((x) => String(x).toLowerCase()) : [];
    const now = Date.now();
    this.ctx.store.db.prepare(`INSERT INTO gate1_registrations (genesis, supplier, ts, ms, permit_key, lines, ok_lines, pasted, typed, synthetic) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(g, sup, now, ms, m.permitKey ?? null, Math.max(0, Number(m.lines) || 0), fps.length, Math.max(0, Number(m.pastedFields) || 0), Math.max(0, Number(m.typedFields) || 0), m.synthetic ? 1 : 0);
    // 첫 완성 출력: 그 채권(송장 줄)이 처음 등록된 때만 센다. 체인에 있고 이 업체의 것인 지문만
    const owned = fps.filter((fp) => this.ctx.store.note(fp)?.supplier === sup);
    for (const fp of owned) this.ctx.store.db.prepare('INSERT OR IGNORE INTO gate1_outputs (genesis, fp, supplier, ts) VALUES (?, ?, ?, ?)').run(g, fp, sup, now);
    return this.supplierMetrics(role, sup);
  }

  recordOutput(role: RoleId, kind: OutputKind) {
    const sup = this.supplierOf(role, '내려받기 기록');
    if (!['form7', 'ledger-csv', 'ledger-md', 'ledger-form7'].includes(kind)) fail(400, 'BadInput', `모르는 출력입니다: ${kind}`);
    this.ctx.store.db.prepare('INSERT INTO gate1_downloads (genesis, supplier, kind, ts) VALUES (?, ?, ?, ?)').run(this.genesis(), sup, kind, Date.now());
    return { ok: true };
  }

  private metricsOf(sup: string): SupplierMetrics {
    const g = this.genesis();
    const db = this.ctx.store.db;
    const regs = db.prepare('SELECT ts, ms, synthetic, pasted FROM gate1_registrations WHERE genesis = ? AND supplier = ? ORDER BY id').all(g, sup) as { ts: number; ms: number; synthetic: number; pasted: number }[];
    const outs = db.prepare('SELECT ts FROM gate1_outputs WHERE genesis = ? AND supplier = ?').all(g, sup) as { ts: number }[];
    const dls = db.prepare('SELECT ts FROM gate1_downloads WHERE genesis = ? AND supplier = ?').all(g, sup) as { ts: number }[];
    const months = new Map<string, MonthCount>();
    const at = (ts: number) => { const m = kstMonth(ts); if (!months.has(m)) months.set(m, { month: m, outputs: 0, registrations: 0, downloads: 0 }); return months.get(m)!; };
    regs.forEach((r) => at(r.ts).registrations++);
    outs.forEach((o) => at(o.ts).outputs++);
    dls.forEach((d) => at(d.ts).downloads++);
    const byMonth = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    const firstMonth = byMonth.find((m) => m.outputs > 0 || m.registrations > 0)?.month ?? null;
    const secondMonth = firstMonth ? nextMonth(firstMonth) : null;
    const thisMonth = kstMonth(Date.now());
    const secondMonthOutputs = secondMonth && thisMonth >= secondMonth ? (months.get(secondMonth)?.outputs ?? 0) : null;
    let label: string | undefined;
    try { label = this.ctx.label(new PublicKey(sup)); } catch { label = undefined; }
    return {
      supplier: sup, label, registrations: regs.length, medianMs: median(regs.map((r) => r.ms)), lastMs: regs.length ? regs[regs.length - 1].ms : null,
      syntheticRuns: regs.filter((r) => r.synthetic).length, pastedRuns: regs.filter((r) => r.pasted > 0).length,
      outputs: outs.length, downloads: dls.length, byMonth, firstMonth, secondMonth, secondMonthOutputs,
    };
  }

  supplierMetrics(role: RoleId, who?: string | null): SupplierMetrics {
    const kind = this.ctx.role(role).kind;
    let sup = who ?? '';
    if (sup && this.ctx.roleDefs().some((d) => d.id === sup)) sup = this.ctx.pubkey(sup as RoleId).toBase58();
    if (!sup) sup = kind === 'supplier' ? this.ctx.pubkey(role).toBase58() : '';
    if (!sup) fail(400, 'BadInput', 'supplier(업체 역할 id 나 공개 키)가 필요합니다.');
    const mine = kind === 'supplier' && this.ctx.pubkey(role).toBase58() === sup;
    if (!mine && kind !== 'admin' && kind !== 'operator' && kind !== 'attestor') fail(403, 'RoleNotAllowed', '다른 업체의 측정은 운영자, 심사 담당만 봅니다.', '역할을 운영자로 바꾸세요.');
    return this.metricsOf(sup);
  }

  summary(role: RoleId): MetricsSummary {
    const kind = this.ctx.role(role).kind;
    if (kind !== 'admin' && kind !== 'operator' && kind !== 'attestor') fail(403, 'RoleNotAllowed', '측정 합계는 운영자, 심사 담당이 봅니다.', '역할을 운영자로 바꾸세요.');
    const g = this.genesis();
    const db = this.ctx.store.db;
    const seen = new Set<string>(this.ctx.roleDefs().filter((d) => d.kind === 'supplier').map((d) => this.ctx.pubkey(d.id).toBase58()));
    for (const t of ['gate1_registrations', 'gate1_outputs', 'gate1_downloads']) {
      (db.prepare(`SELECT DISTINCT supplier FROM ${t} WHERE genesis = ?`).all(g) as { supplier: string }[]).forEach((r) => seen.add(r.supplier));
    }
    const suppliers = [...seen].map((s) => this.metricsOf(s));
    const allMs = (db.prepare('SELECT ms FROM gate1_registrations WHERE genesis = ?').all(g) as { ms: number }[]).map((r) => r.ms);
    return {
      suppliers,
      total: {
        registrations: allMs.length, medianMs: median(allMs), outputs: suppliers.reduce((a, s) => a + s.outputs, 0), downloads: suppliers.reduce((a, s) => a + s.downloads, 0),
        suppliersInSecondMonth: suppliers.filter((s) => (s.secondMonthOutputs ?? 0) > 0).length,
        ...this.registerCounts(),
      },
      note: METRICS_NOTE,
    };
  }
  /** 거래 기록(audit)의 채권 등록: 받은 것과 프로그램이 거절한 것 */
  private registerCounts() {
    const rows = this.ctx.store.db.prepare("SELECT ok, COUNT(*) AS n FROM audit WHERE action = 'register_note' GROUP BY ok").all() as { ok: number; n: number }[];
    return { notesRegistered: rows.find((r) => r.ok === 1)?.n ?? 0, registrationsRejected: rows.find((r) => r.ok === 0)?.n ?? 0 };
  }
}

/** app.ts 에서 한 줄로 부른다: gate1Routes(ctx, route) */
export function gate1Routes(ctx: Ctx, route: Route) {
  const g = new Gate1(ctx);
  const screenQ = (r: Req) => ({ vessel: r.query.get('vessel') ?? r.body?.vessel ?? undefined, imo: r.query.get('imo') ?? r.body?.imo ?? undefined });
  route('GET', '/api/gate1/ledger/sample', async () => g.sample());
  route('GET', '/api/gate1/ledger/from-app', async (r: Req) => g.fromApp(r.role));
  route('POST', '/api/gate1/ledger', async (r: Req) => g.reconcile(r.role, r.body));
  route('POST', '/api/gate1/ledger/form7', async (r: Req) => g.ledgerForm7(r.role, r.body));
  route('GET', '/api/gate1/screen/list', async () => { const l = g.syntheticList(); return { listName: '합성 제재 명단(시연)', listHash: l.hash, listRows: l.rows, note: SCREEN_NOTE }; });
  route('GET', '/api/gate1/screen', async (r: Req) => g.screen(screenQ(r)));
  route('POST', '/api/gate1/screen', async (r: Req) => g.screen(screenQ(r)));
  route('POST', '/api/metrics/registration', async (r: Req) => g.recordRegistration(r.role, r.body));
  route('POST', '/api/metrics/output', async (r: Req) => g.recordOutput(r.role, r.body?.kind));
  route('GET', '/api/metrics/supplier', async (r: Req) => g.supplierMetrics(r.role, r.query.get('supplier')));
  route('GET', '/api/metrics/summary', async (r: Req) => g.summary(r.role));
  return g;
}
