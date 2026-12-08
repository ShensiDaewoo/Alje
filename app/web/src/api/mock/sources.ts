// 오프라인 모의의 공개 원천 대역과 경보. 서버(app/server/src/sources.ts)와 같은 모양·같은 규칙으로 답한다.
// 규칙은 tools/portmis_import.py · portcall_match.py · own_alerts.py · berth_alert.py 를 줄여 옮겼다. 실제 서버는 파이썬 도구를 그대로 부른다.
// 가져온 줄은 이 브라우저 탭 안에만 남는다(모의 체인마다 따로, 새로 고치면 사라진다).
import {
  BERTH_CAVEAT, BERTH_SCHEDULE_SYNTH, DEBTOR_NOTE, DEBTOR_WINDOW_DAYS, IMPORT_NOTE, LIVE_NOTE, MATCH_NOTE, OWN_NOTE, REAL_HIDDEN,
  type LiveSourceStatus,
  type BerthAlert, type BerthAlertsView, type CallOrigin, type DebtorAlert, type DebtorAlertsView, type ImportInput, type ImportRefusal,
  type ImportedCall, type ImportedView, type MatchCandidate, type MatchResult, type MatchView, type OwnAlert, type OwnAlertsInput, type OwnAlertsView,
} from '@shared/sources';
import { parseCsv } from '../../lib/csv';
import { ApiFailure, type ApiError } from '../types';
import type { ImportReply, SourcesApi } from '../sources';
import { D, P, type MockChain, type MNote, type MVessel } from './core';
import { MockGate1 } from './gate1';
import { money } from '../money';
import { sleep } from './util';

type Row = {
  id: number; origin: CallOrigin; vessel: string; callsign: string; name: string; flag: string; arr: string; dep: string;
  arrUnix: number; depUnix: number | null; berth: string; agent: string; dwell: number | null; appVessel: string | null;
};
const store = new WeakMap<MockChain, { rows: Row[]; seq: number; lastFile: number | null; lastCount: LiveSourceStatus['lastCount'] }>();
const IMPORT_SOURCE = 'PORT-MIS 가져오기(합성 행)';
const ORIGINS: CallOrigin[] = ['실제', '합성'];

function chain(): MockChain {
  const m = (window as unknown as { __hangjeokMock?: { chain: MockChain } }).__hangjeokMock;
  if (!m) throw new ApiFailure({ code: 'NotReady', message: '모의 체인이 아직 없습니다.' });
  return m.chain;
}
const st = (c: MockChain) => { let s = store.get(c); if (!s) { s = { rows: [], seq: 0, lastFile: null, lastCount: null }; store.set(c, s); } return s; };
const deny = (message: string, hint: string): never => { throw new ApiFailure({ code: 'RoleNotAllowed', message, hint }, 403); };
const bad = (message: string, hint?: string): never => { throw new ApiFailure({ code: 'BadInput', message, hint }, 400); };
const norm = (s: string | null | undefined) => (s ?? '').replace(/[\s.,(), -]/g, '').toLowerCase();
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
const kst = (sec: number) => new Date(sec * 1000 + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const kstDay = (sec: number) => kst(sec).slice(0, 10);

/** 'YYYY-MM-DD HH:MM'(한국 시각) → 초. 모의에서는 체인 시각과 같은 눈금이다 */
function parseTime(s: string | undefined): number | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})()$/.exec(t);
  if (!m) throw new Error(`시각을 읽을 수 없다: '${t}'`);
  return Math.floor((Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - 9 * 3600_000) / 1000);
}

/** tools/portmis_import.py convert 를 줄여 옮김 */
function convert(rows: Record<string, string>[], origin: CallOrigin | null, since: string | null) {
  if (!rows.length) return { rows: [] as (Omit<Row, 'id' | 'appVessel'> & { line: number })[], rejected: [] as { line: number; reason: string }[] };
  const head = new Set(Object.keys(rows[0]));
  const missing = ['vessel', 'callsign', 'arr'].filter((c) => !head.has(c));
  if (missing.length) bad(`가져오기가 입력을 받지 않았습니다: 칸이 없다: ${missing.join(', ')}`);
  if (!head.has('origin') && !origin) bad('가져오기가 입력을 받지 않았습니다: origin 칸이 없다. 이 파일의 출처(실제|합성)를 정하세요.');
  const sinceTs = since ? parseTime(since + ' 00:00') : null;
  const out: (Omit<Row, 'id' | 'appVessel'> & { line: number })[] = [];
  const rejected: { line: number; reason: string }[] = [];
  const seen = new Set<string>();
  rows.forEach((r, k) => {
    const line = k + 2;
    if (r.origin && origin && r.origin !== origin) { rejected.push({ line, reason: `origin 칸(${r.origin})과 고른 출처(${origin})가 다르다` }); return; }
    const o = (r.origin || origin || '') as CallOrigin;
    if (!ORIGINS.includes(o)) { rejected.push({ line, reason: `origin 은 '실제' 또는 '합성'이다: '${o}'` }); return; }
    if (!r.vessel || !r.callsign || !r.arr) { rejected.push({ line, reason: 'vessel, callsign, arr 가운데 빈 칸이 있다' }); return; }
    let arr: number, dep: number | null;
    try { arr = parseTime(r.arr)!; dep = parseTime(r.dep); } catch (e) { rejected.push({ line, reason: (e as Error).message }); return; }
    if (dep !== null && dep < arr) { rejected.push({ line, reason: '출항이 입항보다 앞선다' }); return; }
    if (sinceTs !== null && arr < sinceTs) return;
    const key = `${r.vessel}|${arr}`;
    if (seen.has(key)) { rejected.push({ line, reason: '같은 배, 같은 입항 시각이 이미 있다' }); return; }
    seen.add(key);
    out.push({
      line, origin: o, vessel: r.vessel, callsign: r.callsign, name: r.name ?? '', flag: r.flag ?? '', arr: kst(arr), dep: dep ? kst(dep) : '',
      arrUnix: arr, depUnix: dep, berth: r.berth ?? '', agent: r.agent ?? '', dwell: dep ? Math.round((dep - arr) / 360) / 10 : null,
    });
  });
  return { rows: out, rejected };
}

const csvCell = (x: string) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
const ROW_COLS = ['vessel', 'callsign', 'name', 'flag', 'arr', 'dep', 'berth', 'agent', 'origin'] as const;

/** 열린 연체: 연체 상태이거나, 선지급된 채 만기와 유예가 지나도 닫히지 않은 채권 */
const openOverdue = (c: MockChain, n: MNote) => n.status === 'overdue' || (n.status === 'advanced' && c.now() > n.dueTs + P.graceDays * D);
const isConfirmed = (votes: number[]) => votes.length >= P.threshold && votes.includes(0);

export class MockSources implements SourcesApi {
  constructor(private roleId: string) {}
  private kind() { return chain().role(this.roleId)?.kind; }
  private realIds(c: MockChain) {
    const rows = st(c).rows.filter((r) => r.origin === '실제');
    return { cs: new Set(rows.map((r) => up(r.callsign))), ids: new Set(rows.map((r) => up(r.vessel))), names: new Set(rows.map((r) => norm(r.name)).filter(Boolean)) };
  }
  private isReal(c: MockChain, v: MVessel) {
    const r = this.realIds(c);
    return r.cs.has(up(v.callSign)) || r.ids.has(up(v.label)) || (Boolean(norm(v.name)) && r.names.has(norm(v.name)));
  }

  async importCalls(body: ImportInput): Promise<ImportReply> {
    await sleep(200);
    try {
      return this.doImport(body);
    } catch (e) {
      if (e instanceof ApiFailure) return { ok: false, error: e.error as ApiError };
      throw e;
    }
  }
  private doImport(body: ImportInput) {
    if (this.kind() !== 'operator') deny('공개 입항 기록 가져오기는 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
    const c = chain(); const s = st(c);
    let csv = String(body?.csv ?? '');
    if (!csv.trim() && Array.isArray(body?.rows)) {
      csv = [ROW_COLS.join(','), ...body.rows.map((r) => ROW_COLS.map((k) => csvCell(String((r as Record<string, unknown>)[k] ?? ''))).join(','))].join('\n') + '\n';
    }
    if (!csv.trim()) bad('CSV 글(csv)이나 줄 목록(rows)이 필요합니다.');
    const origin = body?.origin === '실제' || body?.origin === '합성' ? body.origin : null;
    const since = body?.since && /^\d{4}-\d{2}-\d{2}$/.test(body.since) ? body.since : null;
    const conv = convert(parseCsv(csv), origin, since);
    const app = { cs: new Set(c.vessels.map((v) => up(v.callSign)).filter(Boolean)), ids: new Set(c.vessels.map((v) => up(v.label))), names: new Set(c.vessels.map((v) => norm(v.name))) };
    const real = this.realIds(c);
    const refused: ImportRefusal[] = conv.rejected.map((r) => ({ line: r.line, code: 'BadRow', reason: r.reason }));
    const accepted: Record<CallOrigin, number> = { 실제: 0, 합성: 0 };
    let attached = 0;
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
      if (s.rows.some((x) => x.vessel === r.vessel && x.arrUnix === r.arrUnix)) {
        refused.push({ line: r.line, code: 'Duplicate', reason: '같은 배, 같은 입항 시각의 줄을 이미 가져왔습니다.' });
        continue;
      }
      const v = r.origin === '합성' ? c.vessels.find((x) => up(x.callSign) === cs && norm(x.name) === nm) : undefined;
      s.rows.push({ ...r, id: ++s.seq, appVessel: v?.key ?? null });
      if (r.origin === '실제') { real.cs.add(cs); real.ids.add(id); if (nm) real.names.add(nm); }
      accepted[r.origin]++;
      if (v && !v.calls.some((x) => x.arrival === r.arrUnix)) {
        v.calls = [...v.calls, {
          arrival: r.arrUnix, departure: null, votes: [], confirmed: false,
          publicRecord: { source: IMPORT_SOURCE, vesselName: v.name, callSign: v.callSign, entryNo: `IMPORT-${v.label}-${r.arr.replace(/\D/g, '').slice(2, 10)}`, arrival: r.arrUnix, departure: r.depUnix, berth: r.berth },
        }].sort((a, b) => a.arrival - b.arrival);
        attached++;
      }
    }
    const total = accepted.실제 + accepted.합성;
    if (accepted.실제) { s.lastFile = Math.floor(Date.now() / 1000); s.lastCount = { accepted: accepted.실제, updated: 0, read: conv.rows.length }; }
    if (!total && refused.some((x) => x.code === 'RealVesselSynthetic')) {
      throw new ApiFailure({ code: 'RealVesselSynthetic', message: '실제 기록의 배에는 합성 기록을 붙이지 않습니다. 받은 기록이 없습니다.', hint: refused.map((x) => `${x.line}행: ${x.reason}`).join(' / ') }, 409);
    }
    return {
      ok: true as const, tx: '' as const, accepted, attached, updated: 0, refused,
      message: `가져온 기록: 실제 ${accepted.실제}, 합성 ${accepted.합성}${attached ? `, 합성선에 붙인 공개 입항 기록 ${attached}` : ''}${refused.length ? `, 받지 않은 기록 ${refused.length}` : ''}. 체인에는 아무것도 보내지 않았습니다(오프라인 모의).`,
    };
  }

  async imported(): Promise<ImportedView> {
    await sleep(80);
    const c = chain(); const rows = [...st(c).rows].reverse();
    const counts = { 실제: rows.filter((r) => r.origin === '실제').length, 합성: rows.filter((r) => r.origin === '합성').length };
    let realNo = counts.실제;
    const out: ImportedCall[] = rows.map((r) => r.origin === '실제'
      ? { id: r.id, origin: '실제', label: `실제 기록 ${realNo--}`, dwellHours: r.dwell, hidden: REAL_HIDDEN }
      : { id: r.id, origin: '합성', vessel: r.vessel, callsign: r.callsign, name: r.name, flag: r.flag, arr: r.arr, dep: r.dep, arrUnix: r.arrUnix, depUnix: r.depUnix,
          berth: r.berth, agent: r.agent, dwellHours: r.dwell, appVessel: r.appVessel ? { key: r.appVessel, label: c.vessel(r.appVessel)?.label ?? '' } : null });
    return { rows: out, counts, note: IMPORT_NOTE };
  }

  /** tools/portcall_match.py match 를 줄여 옮김(체인 쪽은 합성) */
  async match(windowHours = 6): Promise<MatchView> {
    await sleep(150);
    const c = chain();
    type Pub = { callsign: string; name: string; arrUnix: number; dep: string; berth: string; entryNo: string; origin: CallOrigin; source: string };
    const pub: Pub[] = [];
    for (const v of c.vessels) for (const x of v.calls) {
      const pr = x.publicRecord; if (!pr) continue;
      pub.push({ callsign: up(v.callSign), name: v.name, arrUnix: pr.arrival, dep: pr.departure ? kst(pr.departure) : '', berth: pr.berth ?? '', entryNo: pr.entryNo ?? '', origin: '합성', source: pr.source });
    }
    const css = new Set(c.vessels.map((v) => up(v.callSign)).filter(Boolean));
    for (const r of st(c).rows) if (!r.appVessel && css.has(up(r.callsign))) pub.push({ callsign: up(r.callsign), name: r.name, arrUnix: r.arrUnix, dep: r.dep, berth: r.berth, entryNo: '', origin: r.origin, source: 'PORT-MIS 가져오기' });
    const win = windowHours * 3600;
    const results: MatchResult[] = [];
    for (const v of c.vessels) {
      const cs = up(v.callSign), name = v.name;
      const arrivals = new Set(v.calls.map((x) => x.arrival));
      for (const call of v.calls) {
        const arr = call.arrival;
        let same = pub.filter((r) => cs && r.callsign === cs);
        const excluded = same.filter((r) => r.origin === '실제');
        same = same.filter((r) => r.origin !== '실제');
        const taken = same.filter((r) => r.arrUnix !== arr && arrivals.has(r.arrUnix) && Math.abs(r.arrUnix - arr) <= win);
        same = same.filter((r) => !(r.arrUnix !== arr && arrivals.has(r.arrUnix)));
        const near = same.filter((r) => Math.abs(r.arrUnix - arr) <= win).sort((a, b) => Math.abs(a.arrUnix - arr) - Math.abs(b.arrUnix - arr));
        const reasons: string[] = [];
        if (excluded.length) reasons.push(`실제 기록 ${excluded.length}건은 합성 기항과 맞추지 않음(RealVesselSynthetic)`);
        if (taken.length) reasons.push(`같은 배의 다른 기항 기록 ${taken.length}건은 뺌`);
        if (!same.length) reasons.push('공개 기록 없음');
        else if (!near.length) reasons.push(`시각 창 밖(가장 가까운 기록 ${(Math.min(...same.map((r) => Math.abs(r.arrUnix - arr))) / 3600).toFixed(1)}시간 차, 창 ${windowHours}시간)`);
        const candidates: MatchCandidate[] = near.map((r) => ({
          arr: kst(r.arrUnix), arrUnix: r.arrUnix, dep: r.dep, name: r.name, callsign: r.callsign, berth: r.berth, entryNo: r.entryNo, origin: r.origin, source: r.source,
          diffHours: Math.round((r.arrUnix - arr) / 36) / 100,
          notes: norm(r.name) !== norm(name) ? [`선명 불일치(공개 기록 ${r.name || '-'}, 체인 쪽 ${name || '-'})`] : [],
        }));
        if (candidates.some((x) => x.notes.length)) reasons.push('선명 불일치');
        if (candidates.length > 1) reasons.push(`후보 ${candidates.length}건: 사람이 고릅니다`);
        results.push({
          vessel: v.key, label: v.label, name, callsign: cs, arrival: arr, confirmed: call.confirmed,
          result: candidates.length === 1 ? 'match' : candidates.length ? 'many' : 'none', candidates, reasons,
        });
      }
    }
    const summary = { match: 0, none: 0, many: 0 };
    for (const r of results) summary[r.result]++;
    return { windowHours, results, summary, note: MATCH_NOTE, source: 'mock' };
  }

  async ownAlerts(b: OwnAlertsInput): Promise<OwnAlertsView> {
    if (this.kind() !== 'supplier') deny('자기 채권 경보는 업체가 자기 장부로 봅니다.', '업체 역할로 바꾸세요.');
    const res = await new MockGate1(this.roleId).reconcileLedger(b);
    const c = chain();
    const permits = parseCsv(b?.permits ?? '');
    const vesselOf = new Map(permits.map((p) => [`${p.permit_no}|${p.line_no}`, p.vessel ?? '']));
    const wanted = new Set(permits.map((p) => norm(p.vessel)).filter(Boolean));
    // 모의 체인 시각에는 시연 배속 앞당김(offset)이 들어 있다. 장부 날짜(실제 날짜)와 맞추려고 뺀다
    const calls: { callsign: string; name: string; vessel: string; t: number; origin: CallOrigin; source: string }[] = [];
    for (const v of c.vessels) {
      if (!wanted.has(norm(v.name)) && !wanted.has(norm(v.callSign)) && !wanted.has(norm(v.label))) continue;
      for (const x of v.calls) if (x.publicRecord) calls.push({ callsign: v.callSign, name: v.name, vessel: v.label, t: x.publicRecord.arrival - c.offset, origin: '합성', source: x.publicRecord.source });
    }
    for (const r of st(c).rows) {
      if (r.appVessel) continue;
      if (!wanted.has(norm(r.name)) && !wanted.has(norm(r.callsign)) && !wanted.has(norm(r.vessel))) continue;
      calls.push({ callsign: r.callsign, name: r.name, vessel: r.vessel, t: r.arrUnix - c.offset, origin: r.origin, source: 'PORT-MIS 가져오기' });
    }
    const asof = res.asof;
    const asofEnd = parseTime(asof + ' 23:59')!;
    const alerts: (OwnAlert & { t: number })[] = [];
    const refused: OwnAlertsView['refused'] = [];
    for (const r of res.rows) {
      const vessel = (vesselOf.get(`${r.permitNo}|${r.lineNo}`) ?? '').trim();
      const rem = Number((r.remaining ?? '0').replace(/,/g, ''));
      if (!['만기 지남', '부분', '없음'].includes(r.status) || !(rem > 0) || !r.dueOn || !vessel || r.dueOn >= asof) continue;
      const dueEnd = parseTime(r.dueOn + ' 23:59')!;
      const after = calls.filter((x) => [norm(x.name), norm(x.callsign), norm(x.vessel)].includes(norm(vessel)) && x.t > dueEnd && x.t <= asofEnd).sort((a, b) => a.t - b.t);
      if (after.some((x) => x.origin === '실제')) refused.push({ invoice: r.invoiceNo, vessel, code: 'RealVesselSynthetic', reason: '실제 기록의 배에는 합성 장부의 경보를 붙이지 않습니다' });
      const ok = after.filter((x) => x.origin !== '실제');
      if (!ok.length) continue;
      const last = ok[ok.length - 1];
      const day = kstDay(last.t);
      alerts.push({
        invoice: r.invoiceNo, debtor: r.debtor, remaining: r.remaining, due: r.dueOn, vessel, arrival: day, origin: last.origin, source: last.source, t: last.t,
        text: `송장 ${r.invoiceNo}, ${r.debtor}, 남은 ${r.remaining}, 만기 ${r.dueOn}, ${vessel} 입항 ${day}(${last.origin} 기록)`,
      });
    }
    alerts.sort((a, b) => a.t - b.t || a.invoice.localeCompare(b.invoice));
    return { asof, alerts: alerts.map(({ t: _t, ...a }) => a), refused, note: OWN_NOTE, callsUsed: calls.length, source: 'mock' };
  }

  async debtorAlerts(): Promise<DebtorAlertsView> {
    await sleep(120);
    if (this.kind() !== 'admin') deny('채무자 단위 경보는 매입 금융회사 화면에만 보입니다.', '매입 금융회사(관리자) 역할로 바꾸세요.');
    const c = chain();
    const label = (k: string) => c.vessel(k)?.label ?? null;
    const idx = new Map<string, { name: string | null; vessels: Set<string>; overdue: number; principal: number; overdueVessels: Set<string> }>();
    for (const n of c.notes) {
      if (!n.debtorConfirmed || !n.debtorKey) continue; // 서류 대조로 확인된 채무자만. 대리점·배의 관리회사로 잇지 않는다
      const e = idx.get(n.debtorKey) ?? { name: c.group(n.debtorKey)?.label ?? n.debtorName ?? null, vessels: new Set(), overdue: 0, principal: 0, overdueVessels: new Set() };
      e.vessels.add(n.vesselKey);
      if (openOverdue(c, n)) { e.overdue++; e.principal += Math.max(0, n.advance - n.repaid); e.overdueVessels.add(n.vesselKey); }
      idx.set(n.debtorKey, e);
    }
    const since = c.now() - DEBTOR_WINDOW_DAYS * 86400;
    const alerts: DebtorAlert[] = [];
    for (const [dk, e] of idx) {
      if (!e.overdue) continue;
      for (const vk of e.vessels) {
        if (e.overdueVessels.has(vk)) continue;
        const v = c.vessel(vk);
        if (!v || this.isReal(c, v)) continue;
        const confirmed = v.calls.filter((x) => isConfirmed(x.votes) && x.arrival >= since).sort((a, b) => b.arrival - a.arrival);
        if (!confirmed.length) continue;
        alerts.push({
          debtorKey: dk, debtorName: e.name, overdueOpen: e.overdue, overdueOutstanding: money(e.principal),
          overdueVessels: [...e.overdueVessels].map((k) => ({ key: k, label: label(k) })),
          vessel: { key: vk, label: v.label, name: v.name }, arrival: confirmed[0].arrival,
          text: `${e.name ?? '확인된 채무자'}에 열린 연체 ${e.overdue}건. 그 채무자가 발주한 다른 배 ${v.name}의 입항이 확정됐습니다.`,
        });
      }
    }
    alerts.sort((a, b) => b.arrival - a.arrival);
    return {
      alerts, windowDays: DEBTOR_WINDOW_DAYS, note: DEBTOR_NOTE,
      index: [...idx].map(([dk, e]) => ({ debtorKey: dk, debtorName: e.name, vessels: [...e.vessels].map((k) => ({ key: k, label: label(k) })), overdueOpen: e.overdue }))
        .sort((a, b) => b.overdueOpen - a.overdueOpen || (a.debtorName ?? '').localeCompare(b.debtorName ?? '')),
    };
  }

  async source(): Promise<LiveSourceStatus> {
    await sleep(60);
    const s = st(chain());
    return {
      mode: '파일 갱신', lastUpdated: s.lastFile, lastFrom: s.lastFile ? '파일 갱신' : null, keyConfigured: false,
      lastError: '오프라인 모의는 실시간 조회를 하지 않습니다(키 없음).', lastCount: s.lastCount, intervalMin: 0, port: '부산(020)', fixture: false,
      fallbackFile: '(오프라인 모의: 운영자가 올린 파일만)', note: LIVE_NOTE,
    };
  }
  async refresh(): Promise<LiveSourceStatus> {
    if (this.kind() !== 'operator') deny('공개 입항 기록 갱신은 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
    return this.source();
  }

  async berthAlerts(days = 3): Promise<BerthAlertsView> {
    await sleep(120);
    const k = this.kind();
    if (k !== 'admin' && k !== 'operator') deny('선석 배정 단계 경보는 매입 금융회사와 운영자 화면에 보입니다.', '역할을 바꾸세요.');
    const c = chain();
    const open = new Map<string, number>();
    for (const n of c.notes) if (openOverdue(c, n)) open.set(n.vesselKey, (open.get(n.vesselKey) ?? 0) + 1);
    const watch = c.vessels.map((v) => ({ v, n: Math.max(open.get(v.key) ?? 0, v.h.overdueOpen) })).filter((x) => x.n > 0)
      .map(({ v, n }) => ({ callsign: up(v.callSign), name: v.name, label: v.label, overdue: n, origin: this.isReal(c, v) ? '실제' : '합성' }));
    const schedule = parseCsv(BERTH_SCHEDULE_SYNTH.split('\n').filter((l) => !l.startsWith('#')).join('\n'));
    const asof = c.now(); const horizon = asof + days * 86400;
    const alerts: BerthAlert[] = []; const skipped: BerthAlertsView['skipped'] = [];
    for (const r of schedule) {
      const eta = r.eta ? parseTime(r.eta)! : asof + Math.round(Number(r.eta_offset_h) * 3600);
      const cs = up(r.callsign);
      for (const w of watch) {
        const sameCs = Boolean(cs) && cs === w.callsign, sameNm = norm(r.name) === norm(w.name);
        if (!sameCs && !sameNm) continue;
        const who = w.label || w.name || cs;
        if (!(sameCs && sameNm)) { skipped.push({ vessel: who, code: 'NameOrCallsignMismatch', reason: `호출부호와 선명 가운데 하나만 같다(표 ${cs} ${r.name})` }); continue; }
        if ((r.origin || '합성') !== w.origin) { skipped.push({ vessel: who, code: 'RealVesselSynthetic', reason: '실제 배에는 합성 경보를 붙이지 않습니다' }); continue; }
        if (!(asof < eta && eta <= horizon)) continue;
        const hours = (eta - asof) / 3600;
        alerts.push({
          vessel: who, name: w.name, callsign: cs, berth: r.berth ?? '', eta: kst(eta), etaUnix: eta, hours: Math.round(hours * 10) / 10, overdueOpen: w.overdue, origin: r.origin || '합성',
          text: `${who}: ${hours.toFixed(0)}시간 뒤 ${r.berth || '선석 미상'} 입항 예정, 열린 연체 ${w.overdue}건, ${BERTH_CAVEAT}`,
        });
      }
    }
    alerts.sort((a, b) => a.etaUnix - b.etaUnix);
    return { asof: kst(asof), days, alerts, skipped, caveat: BERTH_CAVEAT, watched: watch.length, source: 'mock' };
  }
}
