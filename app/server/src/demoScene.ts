// 시연 장면(발표 대본 3분 판 2~3장). 합성선 S-08, 허가서 한 장에 발주 회사가 다른 두 줄, 셋째 줄 거절, B 정상 입금, A 입금 미확인(연체).
// 숫자는 실행 기록 장면 8·9와 같다: 허가서 금액합계 8,000, 송장 A 4,800, 송장 B 3,200, 선지급 3,360 / 2,240(70%, 1.2%).
// 모두 합성이다. 실제 배(V-01)는 체류 시간만 보이고, 실제 배에는 연체·경보를 만들지 않는다.
// 이미 된 단계는 건너뛴다(몇 번이든 다시 불러도 된다). 새 원장에서 빨리 세우려면 fresh 로 부른다.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ST, bits, groupKey, noteFingerprint, permitKey } from '@hangjeok/lib';
import type { DemoScene, DemoSceneStep } from '../../shared/types.ts';
import * as bank from './bank.ts';
import { bootstrap, vesselKeyOf, vesselSyntheticId } from './bootstrap.ts';
import { hex } from './chain.ts';
import { REPO_ROOT, type AppConfig } from './config.ts';
import { fail, type Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { attachFile, attestPortCall, attestScreening, createPermit, noteAction, registerNote } from './ops.ts';
import { DAY } from './params.ts';
import { startValidator, type Log } from './validator.ts';

export const SCENE = {
  vessel: 'S-08',
  supplier: 'supplierA' as RoleId,
  permitNo: 'SYN-2026-030C0801-01',
  totalUsd: 8_000,
  debtorA: { name: '발주 회사 A(합성 외국 선박관리회사)', companyNo: 'SYN-COMPANY-A' },
  // bootstrap.ts 의 DEBTORS.B 와 같은 회사(외국 법인 B). 서로 부르는 모듈이라 여기 다시 적는다
  debtorB: { name: '외국 법인 B(합성)', companyNo: 'SYN-COMPANY-B' },
  lines: [
    { who: 'A' as const, line: 1, faceUsd: 4_800, invoiceNo: 'S08-A-0801' },
    { who: 'B' as const, line: 2, faceUsd: 3_200, invoiceNo: 'S08-B-0802' },
  ],
  firstDeals: [
    { who: 'A' as const, permitNo: 'SYN-2026-030C0811-01', faceUsd: 1_000, invoiceNo: 'S08-A-0711' },
    { who: 'B' as const, permitNo: 'SYN-2026-030C0812-01', faceUsd: 1_000, invoiceNo: 'S08-B-0712' },
  ],
  /** 입항 시각: 처음 넣을 때의 체인 시각에서 뺀 실제 시간 */
  calls: [-10 * DAY, -1 * DAY],
};

const STEPS: { id: string; label: string }[] = [
  { id: 'vessel', label: '합성선 S-08: 제재 심사와 기항 두 번' },
  { id: 'first', label: '앞선 거래 두 건(A 앞, B 앞): 금융 없이 기록, 심사 담당 두 사람의 입금 확인 서명(합성)' },
  { id: 'lines', label: '허가서 한 장(금액합계 8,000), 송장 A 4,800, 송장 B 3,200' },
  { id: 'reject', label: '셋째 줄과 같은 줄 다시 올리기: 프로그램이 거절' },
  { id: 'verify', label: '심사 담당 두 사람의 서류 대조' },
  { id: 'advance', label: '두 줄 선지급(같은 날, 같은 조건)' },
  { id: 'repayB', label: 'B 입금: 은행 내역에서 송금인을 맞춰 반영(만기 전)' },
  { id: 'wait', label: 'A의 만기와 유예가 지나기를 기다림' },
  { id: 'overdueA', label: 'A 연체 표시(지정 계좌 입금 미확인)' },
];

type State = { running: boolean; step: string | null; done: Set<string>; startedAt: number | null; finishedAt: number | null; error: string | null; fresh: boolean };
const states = new WeakMap<Ctx, State>();
const stateOf = (ctx: Ctx): State => {
  let s = states.get(ctx);
  if (!s) { s = { running: false, step: null, done: new Set(), startedAt: null, finishedAt: null, error: null, fresh: false }; states.set(ctx, s); }
  return s;
};

/** 시연 장면의 발주 회사 A·B를 저장소에 미리 넣는다(체인에는 아무것도 보내지 않는다).
 *  업체가 허가서 마법사의 합성 예시(발주 회사 A)를 먼저 써도 같은 지문을 쓰게 해, 뒤에 장면을 세울 때 이름이 겹치지 않게 한다 */
export function ensureSceneDebtors(store: { upsertDebtor(d: { key: string; name: string; company_no: string; synthetic: number }): void }) {
  for (const d of [SCENE.debtorA, SCENE.debtorB]) store.upsertDebtor({ key: groupKey(d.companyNo).toString('hex'), name: d.name, company_no: d.companyNo, synthetic: 1 });
}
const debtorKeyA = () => groupKey(SCENE.debtorA.companyNo).toString('hex');
const debtorKeyB = () => groupKey(SCENE.debtorB.companyNo).toString('hex');
const keyOf = (who: 'A' | 'B') => (who === 'A' ? debtorKeyA() : debtorKeyB());
const nameOf = (who: 'A' | 'B') => (who === 'A' ? SCENE.debtorA.name : SCENE.debtorB.name);
const permitOf = (no: string) => permitKey(no, vesselSyntheticId(SCENE.vessel));
const fpOf = (no: string, line: number) => noteFingerprint(permitOf(no), line).toString('hex');

/** 실제 기록 한 줄(V-01): PORT-MIS 공개 기록의 첫 기항에서 체류 시간만 계산한다. 날짜·선석·선명은 내보내지 않는다 */
let dwellCache: number | null = null;
export function realDwellHours(): number {
  if (dwellCache !== null) return dwellCache;
  dwellCache = 21.9;
  try {
    const text = readFileSync(join(REPO_ROOT, 'data', 'portmis', 'calls.csv'), 'utf8');
    const lines = text.split('\n');
    const head = lines[0].split(',');
    const iv = head.indexOf('vessel');
    const ia = head.indexOf('arr');
    const id = head.indexOf('dep');
    const row = lines.slice(1).map((l) => l.split(',')).find((c) => c[iv] === 'HOJY');
    if (row) {
      const h = (Date.parse(row[id].replace(' ', 'T') + ':00Z') - Date.parse(row[ia].replace(' ', 'T') + ':00Z')) / 3_600_000;
      if (Number.isFinite(h) && h > 0) dwellCache = Math.round(h * 10) / 10;
    }
  } catch { /* 기록 파일이 없으면 기록 값 그대로 */ }
  return dwellCache;
}

export async function sceneView(ctx: Ctx): Promise<DemoScene> {
  const st = stateOf(ctx);
  const s = ctx.chain;
  let present = false;
  let complete = false;
  try {
    const snap = await s.snapshot();
    const a = snap.notes.get(fpOf(SCENE.permitNo, 1));
    const b = snap.notes.get(fpOf(SCENE.permitNo, 2));
    present = Boolean(a || b);
    complete = Boolean(a && b && b.status === ST.REPAID && (a.status === ST.OVERDUE || a.status === ST.REPAID));
  } catch { /* 검증기가 아직 없다 */ }
  const phase: DemoScene['phase'] = st.running ? 'building' : complete ? 'ready' : st.error ? 'failed' : present ? 'partial' : 'none';
  const steps: DemoSceneStep[] = STEPS.map((x) => ({ ...x, done: complete || st.done.has(x.id), current: st.running && st.step === x.id }));
  return {
    phase, steps, error: st.error,
    startedAt: st.startedAt, elapsedMs: st.startedAt ? (st.finishedAt ?? Date.now()) - st.startedAt : null,
    fresh: st.fresh, canReset: Boolean(ctx.validator?.managed),
    supplier: SCENE.supplier,
    vessel: { key: vesselKeyOf(SCENE.vessel), label: SCENE.vessel },
    permit: { key: permitOf(SCENE.permitNo).toString('hex'), totalUsd: SCENE.totalUsd },
    notes: SCENE.lines.map((l) => ({
      who: l.who, line: l.line, fp: fpOf(SCENE.permitNo, l.line), debtorKey: keyOf(l.who), debtorName: nameOf(l.who), invoiceNo: l.invoiceNo, faceUsd: l.faceUsd,
    })),
    firstDeals: SCENE.firstDeals.map((f) => ({ who: f.who, fp: fpOf(f.permitNo, 1), invoiceNo: f.invoiceNo })),
    realCall: { label: 'V-01', kind: '부산 신항 컨테이너선', dwellHours: realDwellHours(), source: 'PORT-MIS 공개 기록' },
  };
}

/** 장면을 세운다. 이미 돌고 있으면 그대로 둔다. 끝날 때까지 기다리지 않으려면 결과 약속을 버린다 */
export function startScene(ctx: Ctx, log: Log, opts: { fresh?: boolean; cfg?: AppConfig } = {}): Promise<void> {
  const st = stateOf(ctx);
  if (st.running) return Promise.resolve();
  st.running = true; st.error = null; st.done = new Set(); st.step = null; st.startedAt = Date.now(); st.finishedAt = null; st.fresh = Boolean(opts.fresh);
  return (async () => {
    try {
      if (opts.fresh) {
        if (!ctx.validator?.managed || !opts.cfg) throw new Error('서버가 띄운 검증기가 아니라 원장을 새로 시작할 수 없습니다.');
        st.step = 'ledger';
        ctx.seeded = false;
        ctx.seeding = '원장 새로 시작(시연 장면)';
        await ctx.validator.stop();
        ctx.chain.invalidate();
        ctx.validator = await startValidator(opts.cfg, log, { reset: true });
        ctx.seeding = null;
        // 설정·풀·회원만 먼저 넣고 장면을 세운다. 나머지 합성 자료(S-01~S-05, 관리회사 M 등)는 A의 만기를 기다리는 동안 넣는다
        await bootstrap(ctx, log, { seed: false });
      }
      const rest = opts.fresh ? () => bootstrap(ctx, log, { history: false }) : undefined;
      await buildScene(ctx, log, (id) => { if (st.step) st.done.add(st.step); st.step = id; ctx.emit({ type: 'changed' }); }, rest);
      if (st.step) st.done.add(st.step);
      log(`시연 장면 준비 끝(${((Date.now() - st.startedAt!) / 1000).toFixed(1)}초)`);
    } catch (e) {
      st.error = e instanceof Error ? e.message : String(e);
      ctx.seeding = null;
      log(`시연 장면 준비 실패: ${st.error}`);
    } finally {
      st.running = false; st.step = null; st.finishedAt = Date.now();
      ctx.emit({ type: 'seed', message: st.error ?? 'scene' });
      ctx.emit({ type: 'changed' });
    }
  })();
}

async function must<T extends { ok: boolean; error?: { code: string; message: string } }>(p: Promise<T> | T, what: string): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`시연 장면(${what}): ${r.error?.code} ${r.error?.message}`);
  return r;
}

/** 장면 세우기. 단계마다 체인을 다시 읽고 이미 된 것은 건너뛴다 */
export async function buildScene(ctx: Ctx, log: Log, onStep: (id: string) => void = () => {}, duringWait?: () => Promise<void>) {
  const { chain, store } = ctx;
  const sup = SCENE.supplier;
  const spd = ctx.secondsPerDay;

  // ── 채무자(발주 회사) ──
  store.upsertDebtor({ key: debtorKeyA(), name: SCENE.debtorA.name, company_no: SCENE.debtorA.companyNo, synthetic: 1 });
  store.upsertDebtor({ key: debtorKeyB(), name: SCENE.debtorB.name, company_no: SCENE.debtorB.companyNo, synthetic: 1 });

  // ── 배 ──
  onStep('vessel');
  const vkey = vesselKeyOf(SCENE.vessel);
  const now0 = await chain.now();
  const prev = store.vessel(vkey);
  const arrivals: number[] = prev ? JSON.parse(prev.arrivals) : SCENE.calls.map((d) => now0 + d);
  store.upsertVessel({
    key: vkey, label: SCENE.vessel, name: `합성선 ${SCENE.vessel}`, synthetic_id: vesselSyntheticId(SCENE.vessel), flag: '라이베리아', flag_tier: 1,
    vessel_type: '컨테이너선', group_key: null, sanction: 0, arrivals: JSON.stringify(arrivals), call_sign: 'SYN8X',
  });
  arrivals.forEach((a, k) => store.upsertPublicCall({
    vessel_key: vkey, arrival: a, departure: null, entry_no: `2026-SYN-${SCENE.vessel}-${k + 1}`, berth: '신항 합성 선석', source: 'PORT-MIS 공개 자료 칸(합성 행)',
  }));
  let s = await chain.snapshot(0);
  const acc = s.vessels.get(vkey);
  if (!acc || bits(acc.screenVotes).length < 2) {
    await must(attestScreening(ctx, 'att0', vkey, { sanctionListed: false, flagTier: 1, groupKey: null }), 'S-08 제재 심사(자리 0)');
    await must(attestScreening(ctx, 'att1', vkey, { sanctionListed: false, flagTier: 1, groupKey: null }), 'S-08 제재 심사(자리 1)');
  }
  const callOf = (snap: typeof s, a: number) => snap.calls.find((x) => hex(x.vkey) === vkey && Number(x.arrival) === a);
  s = await chain.snapshot(0);
  // 입항은 이른 것부터 차례로 확정한다(나란히 보내면 늦은 기항이 먼저 확정돼 BadArrivalOrder 가 날 수 있다)
  for (const a of [...arrivals].sort((x, y) => x - y)) {
    if (!((callOf(s, a)?.arrivalVotes ?? 0) & 1)) await must(attestPortCall(ctx, 'att0', vkey, { arrival: a }), 'S-08 입항 확인(자리 0)');
    s = await chain.snapshot(0);
    if (bits(callOf(s, a)?.arrivalVotes ?? 0).length < 2) await must(attestPortCall(ctx, 'att1', vkey, { arrival: a }), 'S-08 입항 확인(자리 1)');
  }
  s = await chain.snapshot(0);

  const v = store.vessel(vkey)!;
  const permit = async (permitNo: string, totalUsd: number) => {
    const r = await createPermit(ctx, sup, {
      permitNo, bizRegNo: '000-00-00011(합성)', entryNo: `2026-SYN-${SCENE.vessel}`, vesselName: v.name, vesselId: v.synthetic_id, nationality: v.flag,
      totalUsd, master: { title: '선장', name: `MASTER ${SCENE.vessel}(합성)`, receivedAt: s.now, stamp: true }, maskConfirmed: true,
    });
    if (!r.ok) throw new Error(`시연 장면: 허가서 저장 실패 ${r.error.code}`);
    return r.permitKey;
  };
  const receipt = (fp: string, no: string) =>
    must(attachFile(ctx, sup, fp, { kind: 'receipt', name: `인수증 ${no}(합성).jpg`, sha256: createHash('sha256').update(`합성 인수증 ${no}`).digest('hex') }), `인수증 ${no}`);
  const noReceipt = (fp: string) => { const n = s.notes.get(fp); return n && n.status === ST.REGISTERED && n.receiptHash.every((b) => b === 0); };
  const verifyAll = async (fps: string[]) => {
    s = await chain.snapshot(0);
    const jobs: Promise<unknown>[] = [];
    for (const fp of fps) {
      const n = s.notes.get(fp);
      if (!n || n.status !== ST.REGISTERED) continue;
      if (!(n.docVotes & 0b010)) jobs.push(must(noteAction(ctx, 'att1', fp, 'verify'), '대조 1'));
      if (!(n.docVotes & 0b100)) jobs.push(must(noteAction(ctx, 'att2', fp, 'verify'), '대조 2'));
    }
    await Promise.all(jobs);
  };

  // ── 앞선 거래(쌍마다 하나, 금융 없음) ──
  onStep('first');
  const firsts = SCENE.firstDeals.map((f) => ({ ...f, fp: fpOf(f.permitNo, 1) }));
  s = await chain.snapshot(0);
  for (const f of firsts) {
    if (s.notes.get(f.fp)) continue;
    const pk = await permit(f.permitNo, f.faceUsd);
    await must(registerNote(ctx, sup, {
      permitKey: pk, line: 1, debtorName: nameOf(f.who), debtorKey: keyOf(f.who), faceUsd: f.faceUsd, dueDays: 60, recipient: 'buyer', invoiceNo: f.invoiceNo,
    }), `앞선 거래 등록 ${f.who}`);
  }
  s = await chain.snapshot(0);
  await Promise.all(firsts.filter((f) => noReceipt(f.fp)).map((f) => receipt(f.fp, f.permitNo)));
  await verifyAll(firsts.map((f) => f.fp));
  s = await chain.snapshot(0);
  await Promise.all(firsts.filter((f) => s.notes.get(f.fp)?.status === ST.REGISTERED).map((f) => must(noteAction(ctx, sup, f.fp, 'payment'), `수금 신고 ${f.who}`)));
  for (const seat of ['att1', 'att2'] as const) {
    const bit = seat === 'att1' ? 0b010 : 0b100;
    s = await chain.snapshot(0);
    await Promise.all(firsts.filter((f) => { const n = s.notes.get(f.fp); return n && n.status === ST.REPAID && !(n.paidVotes & bit); })
      .map((f) => must(noteAction(ctx, seat, f.fp, 'attest-paid'), `입금 확인 ${seat} ${f.who}`)));
  }

  // ── 허가서 한 장, 두 줄 ──
  onStep('lines');
  const pk = await permit(SCENE.permitNo, SCENE.totalUsd);
  const lines = SCENE.lines.map((l) => ({ ...l, fp: fpOf(SCENE.permitNo, l.line) }));
  s = await chain.snapshot(0);
  const c = s.config!;
  const tenorDays = Math.ceil(c.minTenor / spd);
  const tenor = tenorDays * spd;
  // 납품 시각을 앞당겨 만기가 선지급 직후에 오게 한다(대조·선지급에 10초쯤 남긴다). 입항 뒤, 정박 기간 안이어야 한다
  const delivery = Math.max(arrivals[arrivals.length - 1] + 60, s.now - Math.max(2, tenor - 10));
  for (const l of lines) {
    if (s.notes.get(l.fp)) continue;
    await must(registerNote(ctx, sup, {
      permitKey: pk, line: l.line, debtorName: nameOf(l.who), debtorKey: keyOf(l.who), faceUsd: l.faceUsd, dueDays: tenorDays, recipient: 'buyer',
      invoiceNo: l.invoiceNo, deliveryTs: delivery,
    }), `송장 ${l.line} 등록`);
  }

  // ── 거절 두 가지(시간선에 남긴다) ──
  onStep('reject');
  const fpA = lines[0].fp;
  const fpB = lines[1].fp;
  const tried = (fp: string) => store.auditOf(fp).some((r) => r.action === 'register_note' && !r.ok);
  const note = (fp: string, label: string, r: { ok: boolean; error?: unknown }) => store.audit({
    ts: s.now, fp, subject: pk, role: sup, action: 'register_note', label, tx: null, ok: r.ok ? 1 : 0, error: r.ok ? null : JSON.stringify(r.error),
  });
  if (!tried(fpA) || !tried(fpB)) {
    const [r3, r2] = await Promise.all([
      registerNote(ctx, sup, { permitKey: pk, line: 3, debtorName: '', faceUsd: 1_000, dueDays: tenorDays, recipient: 'buyer', invoiceNo: 'S08-X-0803', deliveryTs: delivery }),
      registerNote(ctx, sup, { permitKey: pk, line: 2, debtorName: nameOf('B'), debtorKey: keyOf('B'), faceUsd: 3_200, dueDays: tenorDays, recipient: 'buyer', invoiceNo: 'S08-B-0802', deliveryTs: delivery }),
    ]);
    if (r3.ok || r2.ok) throw new Error('시연 장면: 거절돼야 할 줄이 들어갔습니다');
    note(fpA, '같은 허가서에 셋째 송장(액면 $1,000)을 더 붙이려는 시도: 금액합계 8,000을 넘어 프로그램이 받지 않음', r3);
    note(fpB, '같은 허가서의 송장 B를 한 번 더 올리려는 시도: 프로그램이 받지 않음', r2);
  }

  // ── 대조, 선지급 ──
  onStep('verify');
  s = await chain.snapshot(0);
  await Promise.all(lines.filter((l) => noReceipt(l.fp)).map((l) => receipt(l.fp, `${SCENE.permitNo}, 송장 ${l.line}`)));
  await verifyAll(lines.map((l) => l.fp));
  onStep('advance');
  s = await chain.snapshot(0);
  await Promise.all(lines.filter((l) => s.notes.get(l.fp)?.status === ST.REGISTERED).map((l) => must(noteAction(ctx, 'admin', l.fp, 'advance'), `선지급 송장 ${l.line}`)));

  // ── B: 만기 전 입금(은행 내역) ──
  onStep('repayB');
  s = await chain.snapshot(0);
  const nB = s.notes.get(fpB)!;
  if (nB.status === ST.ADVANCED) {
    const csv = `paid_on,remitter,amount,memo,ref\n${s.now},${SCENE.debtorB.name},${(Number(nB.face - nB.repaid) / 1e6).toFixed(2)},${lines[1].invoiceNo},SYN-S08-B-${s.now}\n`;
    const res = await bank.statements(ctx, 'admin', csv);
    const mine = res.proposals.filter((p) => p.fp === fpB && !p.alreadyApplied);
    if (!mine.length) throw new Error('시연 장면: 은행 내역에서 B의 송금을 맞추지 못했습니다');
    const out = await bank.apply(ctx, 'admin', mine);
    if (!out.every((x) => x.result.ok)) throw new Error(`시연 장면: B 입금 반영 실패 ${JSON.stringify(out.map((x) => x.result.ok ? 'ok' : x.result.error.code))}`);
  }

  // ── A: 만기+유예가 지나도 지정 계좌에 입금이 없다 → 연체 표시(운영자) ──
  onStep('wait');
  s = await chain.snapshot(0);
  const nA = s.notes.get(fpA)!;
  const t = Number(nA.dueTs) + c.grace;
  if (nA.status === ST.ADVANCED) log(`시연 장면: A의 만기+유예를 기다린다(${Math.max(0, t - s.now)}초)`);
  await Promise.all([nA.status === ST.ADVANCED ? chain.waitUntil(t + 1) : null, duringWait?.()]);
  if (nA.status === ST.ADVANCED) {
    onStep('overdueA');
    await must(noteAction(ctx, 'admin', fpA, 'overdue'), 'A 연체 표시');
  }
  onStep('overdueA');
}

type Route = (method: string, pattern: string, h: (r: { body: any; role: RoleId }) => Promise<unknown>) => void;
/** GET /api/demo/scene, POST /api/demo/scene { fresh?: boolean } */
export function registerDemoScene(route: Route, ctx: Ctx, cfg: AppConfig, log: Log, track: (p: Promise<void>) => void) {
  route('GET', '/api/demo/scene', async () => sceneView(ctx));
  route('POST', '/api/demo/scene', async (r) => {
    const fresh = Boolean(r.body?.fresh);
    const st = stateOf(ctx);
    if (!st.running) {
      if (ctx.seeding) fail(503, 'Seeding', `시연 자료를 넣는 중입니다(${ctx.seeding}).`, '잠시 뒤 다시 하세요.');
      if (fresh && !ctx.validator?.managed) fail(409, 'NotManaged', '서버가 띄운 검증기가 아니라 원장을 새로 시작할 수 없습니다.', '원장을 그대로 두고 장면만 준비하세요.');
      const view = await sceneView(ctx);
      if (fresh || view.phase !== 'ready') track(startScene(ctx, log, { fresh, cfg }));
    }
    return sceneView(ctx);
  });
}
