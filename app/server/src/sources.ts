// 공개 원천 대역과 경보(체인 밖, 7회차 S3). app.ts 가 한 줄로 등록한다(registerSources).
//   POST /api/public-calls/import    운영자: PORT-MIS 내려받기 CSV(또는 줄 목록) → tools/portmis_import.py. 줄마다 origin 실제|합성
//   GET  /api/public-calls/imported  가져온 줄. 실제 줄은 체류 시간만(날짜·선석·선명·대리점은 내보내지 않는다)
//   GET  /api/public-calls/match     체인 기항마다 공개 줄 후보와 이유(tools/portcall_match.py). 서명은 하지 않는다
//   POST /api/sources/own-alerts     업체: 자기 장부(tools/reconcile.py)의 만기 지난 송장 + 그 배 입항 → 한 줄(tools/own_alerts.py)
//   GET  /api/alerts/debtor          매입 금융회사(관리자)만: 확인된 채무자에 열린 연체가 있을 때 그 채무자가 발주한 다른 배의 입항
//   GET  /api/alerts/berth           매입 금융회사·운영자: 합성 선석 표에서 연체가 남은 배의 입항 예정(tools/berth_alert.py)
//   GET  /api/public-calls/source    실제 줄의 출처: 실시간(PORT-MIS OpenAPI) 또는 파일 갱신, 마지막 갱신 시각(portmisLive.ts)
//   POST /api/public-calls/refresh   운영자: 지금 한 번 갱신
// 규칙: 실제 기록의 배에는 합성 채권·연체·경보를 붙이지 않는다(RealVesselSynthetic). 앱의 배는 모두 합성이다.
//       채무자 단위 경보는 서류 대조로 확인된 채무자의 채권만 잇는다. 대리점이 같다는 것만으로 잇지 않는다(대리점 칸을 쓰지 않는다).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ST, bits, isZero } from '@hangjeok/lib';
import {
  BERTH_CAVEAT, DEBTOR_NOTE, DEBTOR_WINDOW_DAYS, IMPORT_NOTE, OWN_NOTE, REAL_HIDDEN,
  type BerthAlertsView, type CallOrigin, type DebtorAlert, type DebtorAlertsView, type ImportInput, type ImportRefusal, type ImportResult,
  type ImportedCall, type ImportedView, type MatchView, type OwnAlertsInput, type OwnAlertsView,
} from '../../shared/sources.ts';
import { hex, type Snapshot } from './chain.ts';
import { REPO_ROOT, SERVER_DIR } from './config.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import type { Store, VesselRow } from './store.ts';
import { money, vesselsView } from './views.ts';
import { liveStatus, markFileImport, refreshLive, startLivePoller } from './portmisLive.ts';

type Req = { query: URLSearchParams; body: any; role: RoleId };
type Route = (method: string, pattern: string, h: (r: any) => Promise<unknown>) => void;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS source_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, origin TEXT NOT NULL, vessel TEXT NOT NULL, callsign TEXT NOT NULL, name TEXT NOT NULL, flag TEXT NOT NULL,
  arr TEXT NOT NULL, dep TEXT NOT NULL, arr_unix INTEGER NOT NULL, dep_unix INTEGER, berth TEXT NOT NULL, agent TEXT NOT NULL,
  dwell REAL, app_vessel TEXT, ts INTEGER NOT NULL, UNIQUE (vessel, arr_unix)
);
CREATE INDEX IF NOT EXISTS source_calls_cs ON source_calls(callsign);
`;
type SourceRow = {
  id: number; origin: CallOrigin; vessel: string; callsign: string; name: string; flag: string; arr: string; dep: string; arr_unix: number;
  dep_unix: number | null; berth: string; agent: string; dwell: number | null; app_vessel: string | null; ts: number;
};
const IMPORT_SOURCE = 'PORT-MIS 가져오기(합성 행)';

const ready = new WeakSet<Store>();
function db(ctx: Ctx) {
  const st = ctx.store;
  if (!ready.has(st)) {
    st.db.exec(SCHEMA);
    st.wipeHooks.push(() => st.db.exec('DELETE FROM source_calls;'));
    ready.add(st);
  }
  return st.db;
}

function py(input: unknown, what: string): any {
  const r = spawnSync('python3', ['-I', '-B', join(SERVER_DIR, 'py', 'sources_json.py')], { input: JSON.stringify(input), encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  let out: any = null;
  try { out = JSON.parse(r.stdout || 'null'); } catch { out = null; }
  if (out?.error) fail(400, 'BadInput', `${what}가 입력을 받지 않았습니다: ${out.error}`, 'CSV 칸 이름(vessel, callsign, arr …, origin)과 시각(YYYY-MM-DD HH:MM)을 확인하세요.');
  if (r.status !== 0 || !out) fail(500, 'ToolFailed', `파이썬 도구가 실패했습니다(${what}).`, (r.stderr || '').slice(-400));
  return out;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/[\s.,(), -]/g, '').toLowerCase();
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
const kindOf = (ctx: Ctx, role: RoleId) => ctx.role(role).kind;
const kstDate = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
const kstTime = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

/** 앱 배(모두 합성)의 이름표 모음: 호출부호, 합성 식별자, 선명 */
function appIds(ctx: Ctx) {
  const vs = ctx.store.vessels();
  return { vs, cs: new Set(vs.map((v) => up(v.call_sign)).filter(Boolean)), ids: new Set(vs.map((v) => up(v.synthetic_id))), names: new Set(vs.map((v) => norm(v.name))) };
}
/** 실제 줄로 들어온 배의 이름표 */
function realIds(ctx: Ctx) {
  const rows = db(ctx).prepare("SELECT callsign, vessel, name FROM source_calls WHERE origin = '실제'").all() as { callsign: string; vessel: string; name: string }[];
  return { cs: new Set(rows.map((r) => up(r.callsign))), ids: new Set(rows.map((r) => up(r.vessel))), names: new Set(rows.map((r) => norm(r.name)).filter(Boolean)) };
}
/** 이 배가 실제 줄에서 온 배인가(호출부호·합성 식별자·선명 가운데 하나라도 같다) */
export function isRealVessel(ctx: Ctx, v: Pick<VesselRow, 'call_sign' | 'synthetic_id' | 'name'>): boolean {
  const r = realIds(ctx);
  return r.cs.has(up(v.call_sign)) || r.ids.has(up(v.synthetic_id)) || (Boolean(norm(v.name)) && r.names.has(norm(v.name)));
}
/** 합성 기록(공개 입항 줄·채권·연체·경보)을 붙이기 전에 부른다. 실제 줄의 배면 거절한다 */
export function assertNotRealVessel(ctx: Ctx, vesselKey: string) {
  const v = ctx.store.vessel(vesselKey);
  if (v && isRealVessel(ctx, v)) {
    fail(409, 'RealVesselSynthetic', '실제 공개 기록으로 들어온 배에는 합성 입항 줄, 채권, 연체, 경보를 붙이지 않습니다.', '합성선에만 합성 기록을 붙입니다.');
  }
}

// ───────────── 가져오기 ─────────────
const csvCell = (x: string) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
const ROW_COLS = ['vessel', 'callsign', 'name', 'flag', 'arr', 'dep', 'berth', 'agent', 'origin'] as const;

/** system: 서버 자신의 갱신(실시간 조회·파일 갱신). 역할을 보지 않고, 받은 줄이 없어도 거절하지 않는다 */
export function importCalls(ctx: Ctx, role: RoleId | null, body: ImportInput, opts: { system?: boolean } = {}): ImportResult {
  if (!opts.system && (!role || kindOf(ctx, role) !== 'operator')) fail(403, 'RoleNotAllowed', '공개 입항 기록 가져오기는 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
  let csv = String(body?.csv ?? '');
  if (!csv.trim() && Array.isArray(body?.rows)) {
    csv = [ROW_COLS.join(','), ...body.rows.map((r) => ROW_COLS.map((c) => csvCell(String((r as Record<string, unknown>)[c] ?? ''))).join(','))].join('\n') + '\n';
  }
  if (!csv.trim()) fail(400, 'BadInput', 'CSV 글(csv)이나 줄 목록(rows)이 필요합니다.');
  const origin = body?.origin === '실제' || body?.origin === '합성' ? body.origin : null;
  const since = body?.since && /^\d{4}-\d{2}-\d{2}$/.test(body.since) ? body.since : null;
  const conv = py({ mode: 'import', csv, origin, since }, 'PORT-MIS 가져오기(tools/portmis_import.py)') as {
    rows: { line: number; vessel: string; callsign: string; name: string; flag: string; arr: string; dep: string; arr_unix: number; dep_unix: number | null; berth: string; agent: string; origin: CallOrigin; dwell_hours: number | null }[];
    rejected: { line: number; reason: string }[];
  };
  const d = db(ctx);
  const app = appIds(ctx);
  const real = realIds(ctx);
  const refused: ImportRefusal[] = conv.rejected.map((r) => ({ line: r.line, code: 'BadRow', reason: r.reason }));
  const accepted: Record<CallOrigin, number> = { 실제: 0, 합성: 0 };
  let attached = 0;
  const now = Math.floor(Date.now() / 1000);
  const ins = d.prepare(`INSERT INTO source_calls (origin, vessel, callsign, name, flag, arr, dep, arr_unix, dep_unix, berth, agent, dwell, app_vessel, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const exists = d.prepare('SELECT id, dep_unix FROM source_calls WHERE vessel = ? AND arr_unix = ?');
  const setDep = d.prepare('UPDATE source_calls SET dep = ?, dep_unix = ?, dwell = ?, ts = ? WHERE id = ?');
  let updated = 0;
  const touched = new Set<string>();
  for (const r of conv.rows) {
    const cs = up(r.callsign), id = up(r.vessel), nm = norm(r.name);
    if (r.origin === '실제') {
      if (app.cs.has(cs) || app.ids.has(id) || (nm && app.names.has(nm))) {
        refused.push({ line: r.line, code: 'RealVesselSynthetic', reason: '이 배는 앱의 합성선(합성 채권이 붙은 배)과 호출부호, 선명이 같습니다. 실제 줄을 합성선에 잇지 않습니다.' });
        continue;
      }
    } else if (real.cs.has(cs) || real.ids.has(id) || (nm && real.names.has(nm))) {
      refused.push({ line: r.line, code: 'RealVesselSynthetic', reason: '실제 줄로 들어온 배입니다. 합성 줄, 채권, 연체, 경보를 붙이지 않습니다.' });
      continue;
    }
    const had = exists.get(r.vessel, r.arr_unix) as { id: number; dep_unix: number | null } | undefined;
    if (had && had.dep_unix == null && r.dep_unix != null) {
      // 정박 중이던 배가 떠났다: 출항 시각만 채운다(같은 줄)
      setDep.run(r.dep, r.dep_unix, r.dwell_hours ?? null, now, had.id);
      updated++;
      continue;
    }
    if (had) {
      refused.push({ line: r.line, code: 'Duplicate', reason: '같은 배, 같은 입항 시각의 줄을 이미 가져왔습니다.' });
      continue;
    }
    // 합성 줄이 앱의 합성선(호출부호와 선명이 둘 다 같다)이면 그 배의 공개 입항 기록 줄로 붙인다(배 심사 화면의 입항 확인 대기에 보인다)
    const v = r.origin === '합성' ? app.vs.find((x) => up(x.call_sign) === cs && norm(x.name) === nm) : undefined;
    ins.run(r.origin, r.vessel, r.callsign, r.name ?? '', r.flag ?? '', r.arr, r.dep ?? '', r.arr_unix, r.dep_unix ?? null, r.berth ?? '', r.agent ?? '',
      r.dwell_hours ?? null, v?.key ?? null, now);
    if (r.origin === '실제') { real.cs.add(cs); real.ids.add(id); if (nm) real.names.add(nm); }
    accepted[r.origin]++;
    if (v && !ctx.store.publicCalls(v.key).some((p) => p.arrival === r.arr_unix)) {
      ctx.store.upsertPublicCall({ vessel_key: v.key, arrival: r.arr_unix, departure: r.dep_unix ?? null, entry_no: `IMPORT-${v.label}-${r.arr.replace(/\D/g, '').slice(2, 10)}`, berth: r.berth ?? '', source: IMPORT_SOURCE });
      attached++;
      touched.add(v.key);
    }
  }
  for (const k of touched) ctx.emit({ type: 'vessel', key: k });
  ctx.emit({ type: 'changed' });
  const total = accepted.실제 + accepted.합성;
  if (accepted.실제 + updated && !opts.system) markFileImport(ctx, { accepted: accepted.실제, updated, read: conv.rows.length });
  if (!total && !updated && !opts.system && refused.some((x) => x.code === 'RealVesselSynthetic')) {
    fail(409, 'RealVesselSynthetic', '실제 기록의 배에는 합성 기록을 붙이지 않습니다. 받은 기록이 없습니다.', refused.map((x) => `${x.line}행: ${x.reason}`).join(' / '));
  }
  return {
    ok: true, tx: '', accepted, attached, updated, refused,
    message: `가져온 기록: 실제 ${accepted.실제}, 합성 ${accepted.합성}${updated ? `, 출항 시각을 채운 기록 ${updated}` : ''}${attached ? `, 합성선에 붙인 공개 입항 기록 ${attached}` : ''}${refused.length ? `, 받지 않은 기록 ${refused.length}` : ''}. 체인에는 아무것도 보내지 않았습니다.`,
  };
}

export function importedView(ctx: Ctx): ImportedView {
  const d = db(ctx);
  const rows = d.prepare('SELECT * FROM source_calls ORDER BY id DESC LIMIT 300').all() as unknown as SourceRow[];
  const counts = Object.fromEntries((['실제', '합성'] as CallOrigin[]).map((o) => [o, Number((d.prepare('SELECT COUNT(*) AS n FROM source_calls WHERE origin = ?').get(o) as { n: number }).n)])) as Record<CallOrigin, number>;
  let realNo = counts.실제;
  const out: ImportedCall[] = rows.map((r) => r.origin === '실제'
    ? { id: r.id, origin: '실제', label: `실제 기록 ${realNo--}`, dwellHours: r.dwell, hidden: REAL_HIDDEN }
    : {
      id: r.id, origin: '합성', vessel: r.vessel, callsign: r.callsign, name: r.name, flag: r.flag, arr: r.arr, dep: r.dep, arrUnix: r.arr_unix, depUnix: r.dep_unix,
      berth: r.berth, agent: r.agent, dwellHours: r.dwell, appVessel: r.app_vessel ? { key: r.app_vessel, label: ctx.store.vessel(r.app_vessel)?.label ?? '' } : null,
    });
  return { rows: out, counts, note: IMPORT_NOTE };
}

// ───────────── 대조 후보(자리 0) ─────────────
export async function matchView(ctx: Ctx, windowHours: number): Promise<MatchView> {
  const s = await ctx.chain.snapshot();
  const rows = ctx.store.vessels();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const chain = vesselsView(ctx, s).map((v) => ({
    key: v.key, label: v.label ?? '', name: v.name ?? '', callsign: byKey.get(v.key)?.call_sign ?? '',
    calls: (v.calls ?? []).map((c) => ({ arrival: c.arrival, confirmed: c.confirmed })),
  }));
  const pub: Record<string, unknown>[] = [];
  for (const r of rows) {
    for (const p of ctx.store.publicCalls(r.key)) {
      pub.push({ callsign: r.call_sign, name: r.name, arr_unix: p.arrival, dep: p.departure ? kstTime(p.departure * 1000) : '', berth: p.berth, entry_no: p.entry_no, origin: '합성', source: p.source });
    }
  }
  const css = [...new Set(rows.map((r) => up(r.call_sign)).filter(Boolean))];
  if (css.length) {
    const q = db(ctx).prepare(`SELECT * FROM source_calls WHERE app_vessel IS NULL AND callsign IN (${css.map(() => '?').join(',')})`).all(...css) as unknown as SourceRow[];
    for (const r of q) pub.push({ callsign: r.callsign, name: r.name, arr_unix: r.arr_unix, dep: r.dep, berth: r.berth, entry_no: '', origin: r.origin, source: 'PORT-MIS 가져오기' });
  }
  const out = py({ mode: 'match', chain, public: pub, window_hours: windowHours }, '대조 스크립트(tools/portcall_match.py)');
  return { ...out, source: 'tools/portcall_match.py' };
}

// ───────────── 업체 자기 채권 경보 ─────────────
/** CSV 글에서 칸 하나의 값들(따옴표 칸 지원, 줄바꿈 든 칸은 없다고 본다) */
function csvColumn(text: string, col: string): string[] {
  const lines = (text ?? '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const split = (l: string) => [...l.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"').trim()).slice(0, -1);
  const head = split(lines[0] ?? '');
  const i = head.indexOf(col);
  return i < 0 ? [] : lines.slice(1).map((l) => split(l)[i] ?? '').filter(Boolean);
}

export function ownAlerts(ctx: Ctx, role: RoleId, b: OwnAlertsInput): OwnAlertsView {
  if (kindOf(ctx, role) !== 'supplier') fail(403, 'RoleNotAllowed', '자기 채권 경보는 업체가 자기 장부로 봅니다.', '업체 역할로 바꾸세요.');
  const asof = b?.asof && /^\d{4}-\d{2}-\d{2}$/.test(b.asof) ? b.asof : kstDate(Date.now());
  const wanted = new Set(csvColumn(b?.permits ?? '', 'vessel').map(norm));
  const calls: Record<string, unknown>[] = [];
  for (const r of ctx.store.vessels()) {
    if (!wanted.has(norm(r.name)) && !wanted.has(norm(r.call_sign)) && !wanted.has(norm(r.label))) continue;
    for (const p of ctx.store.publicCalls(r.key)) calls.push({ callsign: r.call_sign, name: r.name, vessel: r.synthetic_id, arr_unix: p.arrival, origin: '합성', source: p.source });
  }
  for (const r of db(ctx).prepare('SELECT * FROM source_calls').all() as unknown as SourceRow[]) {
    if (r.app_vessel) continue; // 합성선에 붙인 줄은 위 공개 입항 기록으로 이미 들어 있다
    if (!wanted.has(norm(r.name)) && !wanted.has(norm(r.callsign)) && !wanted.has(norm(r.vessel))) continue;
    calls.push({ callsign: r.callsign, name: r.name, vessel: r.vessel, arr_unix: r.arr_unix, origin: r.origin, source: 'PORT-MIS 가져오기' });
  }
  const out = py({ mode: 'own', ledger: { permits: b?.permits, invoices: b?.invoices, bank: b?.bank, aliases: b?.aliases, asof, bank_charge: b?.bankCharge || '0' }, calls },
    '자기 채권 경보(tools/own_alerts.py)');
  return {
    asof: out.asof, note: OWN_NOTE, callsUsed: calls.length, source: 'tools/own_alerts.py',
    alerts: out.alerts.map((a: any) => ({ invoice: a.invoice, debtor: a.debtor, remaining: a.remaining, due: a.due, vessel: a.vessel, arrival: a.arrival, origin: a.origin, source: a.source, text: a.text })),
    refused: out.refused,
  };
}

// ───────────── 채무자 단위 경보(매입 금융회사만) ─────────────
const isConfirmed = (s: Snapshot, votes: number) => {
  const th = s.config?.threshold ?? 2;
  const mask = s.config?.portAttestorMask ?? 1;
  return bits(votes).length >= th && (votes & mask) !== 0;
};
/** 열린 연체: 연체 상태이거나, 선지급된 채 만기와 유예가 지나도 닫히지 않은 채권 */
const openOverdue = (s: Snapshot, n: { status: number; dueTs: bigint }) =>
  n.status === ST.OVERDUE || (n.status === ST.ADVANCED && s.now > Number(n.dueTs) + (s.config?.grace ?? 0));

export async function debtorAlerts(ctx: Ctx, role: RoleId): Promise<DebtorAlertsView> {
  if (kindOf(ctx, role) !== 'admin') fail(403, 'RoleNotAllowed', '채무자 단위 경보는 매입 금융회사 화면에만 보입니다.', '매입 금융회사(관리자) 역할로 바꾸세요.');
  const s = await ctx.chain.snapshot();
  const label = (k: string) => ctx.store.vessel(k)?.label ?? null;
  const idx = new Map<string, { vessels: Set<string>; overdue: number; principal: bigint; overdueVessels: Set<string> }>();
  for (const n of s.notes.values()) {
    if (!n.debtorConfirmed || isZero(n.debtorKey)) continue; // 서류 대조로 확인된 채무자만. 대리점·배의 관리회사로 잇지 않는다
    const dk = hex(n.debtorKey);
    const e = idx.get(dk) ?? { vessels: new Set(), overdue: 0, principal: 0n, overdueVessels: new Set() };
    const vk = hex(n.vesselKey);
    e.vessels.add(vk);
    if (openOverdue(s, n)) { e.overdue++; e.principal += n.advance > n.repaid ? n.advance - n.repaid : 0n; e.overdueVessels.add(vk); }
    idx.set(dk, e);
  }
  const since = s.now - DEBTOR_WINDOW_DAYS * 86400;
  const alerts: DebtorAlert[] = [];
  for (const [dk, e] of idx) {
    if (!e.overdue) continue;
    const dname = ctx.store.debtor(dk)?.name ?? null;
    for (const vk of e.vessels) {
      if (e.overdueVessels.has(vk)) continue; // 연체가 걸린 배 자체는 배 단위 입항 경보(ArrivalAlert)가 본다
      const row = ctx.store.vessel(vk);
      if (row && isRealVessel(ctx, row)) continue;
      const confirmed = s.calls.filter((pc) => hex(pc.vkey) === vk && isConfirmed(s, pc.arrivalVotes) && Number(pc.arrival) >= since)
        .sort((a, b) => Number(b.arrival) - Number(a.arrival));
      if (!confirmed.length) continue;
      const arrival = Number(confirmed[0].arrival);
      const vname = row?.name ?? null;
      alerts.push({
        debtorKey: dk, debtorName: dname, overdueOpen: e.overdue, overdueOutstanding: money(e.principal),
        overdueVessels: [...e.overdueVessels].map((k) => ({ key: k, label: label(k) })),
        vessel: { key: vk, label: label(vk), name: vname }, arrival,
        text: `${dname ?? '확인된 채무자'}에 열린 연체 ${e.overdue}건. 그 채무자가 발주한 다른 배 ${vname ?? label(vk) ?? vk.slice(0, 8)}의 입항이 확정됐습니다.`,
      });
    }
  }
  alerts.sort((a, b) => b.arrival - a.arrival);
  return {
    alerts, windowDays: DEBTOR_WINDOW_DAYS, note: DEBTOR_NOTE,
    index: [...idx].map(([dk, e]) => ({ debtorKey: dk, debtorName: ctx.store.debtor(dk)?.name ?? null, vessels: [...e.vessels].map((k) => ({ key: k, label: label(k) })), overdueOpen: e.overdue }))
      .sort((a, b) => b.overdueOpen - a.overdueOpen || (a.debtorName ?? '').localeCompare(b.debtorName ?? '')),
  };
}

// ───────────── 선석 배정 단계 경보(합성 선석 표) ─────────────
export const BERTH_FILE = join(REPO_ROOT, 'data', 'portis', 'berth_schedule_synth.csv');

export async function berthAlerts(ctx: Ctx, role: RoleId, days: number): Promise<BerthAlertsView> {
  const k = kindOf(ctx, role);
  if (k !== 'admin' && k !== 'operator') fail(403, 'RoleNotAllowed', '선석 배정 단계 경보는 매입 금융회사와 운영자 화면에 보입니다.', '역할을 바꾸세요.');
  const s = await ctx.chain.snapshot();
  const open = new Map<string, number>();
  for (const n of s.notes.values()) if (openOverdue(s, n)) open.set(hex(n.vesselKey), (open.get(hex(n.vesselKey)) ?? 0) + 1);
  const watch = ctx.store.vessels()
    .map((r) => ({ r, n: Math.max(open.get(r.key) ?? 0, s.vessels.get(r.key)?.overdueOpen ?? 0) }))
    .filter((x) => x.n > 0)
    .map(({ r, n }) => ({ callsign: r.call_sign, name: r.name, label: r.label, overdue_open: n, origin: isRealVessel(ctx, r) ? '실제' : '합성' }));
  const out = py({ mode: 'berth', schedule: readFileSync(BERTH_FILE, 'utf8'), watch, asof: s.now, days }, '선석 경보(tools/berth_alert.py)');
  return {
    asof: out.asof, days: out.days, caveat: BERTH_CAVEAT, watched: watch.length, source: 'tools/berth_alert.py', skipped: out.skipped,
    alerts: out.alerts.map((a: any) => ({ vessel: a.vessel, name: a.name, callsign: a.callsign, berth: a.berth, eta: a.eta, etaUnix: a.eta_unix, hours: a.hours, overdueOpen: a.overdue_open, origin: a.origin, text: a.text })),
  };
}

export function registerSources(route: Route, ctx: Ctx, notSeeding: () => void) {
  route('POST', '/api/public-calls/import', async (r: Req) => { notSeeding(); return importCalls(ctx, r.role, r.body ?? {}); });
  route('GET', '/api/public-calls/source', async () => liveStatus(ctx));
  route('POST', '/api/public-calls/refresh', async (r: Req) => {
    if (kindOf(ctx, r.role) !== 'operator') fail(403, 'RoleNotAllowed', '공개 입항 기록 갱신은 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
    notSeeding();
    return refreshLive(ctx);
  });
  startLivePoller(ctx);
  route('GET', '/api/public-calls/imported', async () => importedView(ctx));
  route('GET', '/api/public-calls/match', async (r: Req) => {
    const w = Number(r.query.get('window') ?? 6);
    return matchView(ctx, Number.isFinite(w) && w > 0 && w <= 72 ? w : 6);
  });
  route('POST', '/api/sources/own-alerts', async (r: Req) => ownAlerts(ctx, r.role, r.body ?? {}));
  route('GET', '/api/alerts/debtor', async (r: Req) => debtorAlerts(ctx, r.role));
  route('GET', '/api/alerts/berth', async (r: Req) => {
    const d = Number(r.query.get('days') ?? 3);
    return berthAlerts(ctx, r.role, Number.isFinite(d) && d > 0 && d <= 14 ? d : 3);
  });
}
