// 합성 자료(HJ_SEED_HISTORY=1)의 입항 경보 예시: 연체가 남은 합성선 S-07 이 다시 들어와 입항이 확정되면 프로그램이 ArrivalAlert 를 남긴다.
// 운영자가 손대지 않아도 공개 배 화면에 경보가 보이게 한다. 운영자가 공개 입항 기록을 넣고 서명하는 흐름(3a 시험)은 그대로다.
//   start  : 합성선 S-07(제재 심사, 기항 두 번) → 업체 B–합성 선사 D 첫 거래(금융 없음) → 곧 만기가 되는 선지급 한 건
//   finish : 만기와 유예가 지나면 매입 금융회사가 연체 표시 → 합성 공개 입항 기록 한 줄 → 운영자(자리 0)·심사 담당 1 입항 서명 → 경보
// 상각까지는 하지 않는다(상각 기한이 만기 뒤 90일이라 시드 시간 안에 오지 않는다). 모두 합성이고, 실제 배(V-01)에는 경보를 만들지 않는다.
import { ST, bits, noteFingerprint, permitKey } from '@hangjeok/lib';
import { drive, vesselKeyOf, vesselSyntheticId, type NoteSpec } from './bootstrap.ts';
import { hex } from './chain.ts';
import type { Ctx } from './ctx.ts';
import { attestPortCall, attestScreening, noteAction } from './ops.ts';
import { DAY } from './params.ts';
import { debtorKeyOf, seedRecordName } from './records.ts';
import type { Log } from './validator.ts';

export const ALERT = {
  vessel: 'S-07',
  debtor: { name: '합성 선사 D', companyNo: 'SYN-COMPANY-D' },
  firstPermit: 'SYN-2026-030C0701-01',
  overduePermit: 'SYN-2026-030C0702-01',
  calls: [-35 * DAY, -3 * DAY],
};
const SRC = 'PORT-MIS 공개 자료 칸(합성 행)';

async function must<T extends { ok: boolean; error?: { code: string; message: string } }>(p: Promise<T> | T, what: string): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`입항 경보 예시(${what}): ${r.error?.code} ${r.error?.message}`);
  return r;
}

const overdueSpec = (spd: number): NoteSpec => ({
  permitNo: ALERT.overduePermit, supplier: 'supplierB', vessel: ALERT.vessel, debtor: ALERT.debtor.name, faceUsd: 4_400, dueDays: 7,
  recipient: 'buyer', invoiceNo: 'B-2026-0702', target: 'advanced', deliveryAgo: Math.max(2, 7 * spd - 25),
});

export async function alertSeedStart(ctx: Ctx, log: Log) {
  const { chain, store } = ctx;
  const vkey = vesselKeyOf(ALERT.vessel);
  store.upsertDebtor({ key: debtorKeyOf(ALERT.debtor.companyNo), name: ALERT.debtor.name, company_no: ALERT.debtor.companyNo, synthetic: 1 });
  const now0 = await chain.now();
  const prev = store.vessel(vkey);
  const arrivals: number[] = prev ? JSON.parse(prev.arrivals) : ALERT.calls.map((d) => now0 + d);
  store.upsertVessel({
    key: vkey, label: ALERT.vessel, name: `합성선 ${ALERT.vessel}`, synthetic_id: vesselSyntheticId(ALERT.vessel), flag: '파나마', flag_tier: 1,
    vessel_type: '일반화물선', group_key: null, sanction: 0, arrivals: JSON.stringify(arrivals), call_sign: 'SYN7X',
  });
  arrivals.forEach((a, k) => store.upsertPublicCall({ vessel_key: vkey, arrival: a, departure: null, entry_no: `2026-SYN-${ALERT.vessel}-${k + 1}`, berth: '감천 1부두(합성)', source: SRC }));
  let s = await chain.snapshot(0);
  const acc = s.vessels.get(vkey);
  if (!acc || bits(acc.screenVotes).length < 2) {
    await must(attestScreening(ctx, 'att0', vkey, { sanctionListed: false, flagTier: 1, groupKey: null }), 'S-07 제재 심사(자리 0)');
    await must(attestScreening(ctx, 'att1', vkey, { sanctionListed: false, flagTier: 1, groupKey: null }), 'S-07 제재 심사(자리 1)');
  }
  for (const a of [...arrivals].sort((x, y) => x - y)) {
    s = await chain.snapshot(0);
    const pc = s.calls.find((x) => hex(x.vkey) === vkey && Number(x.arrival) === a);
    if (!pc || !(pc.arrivalVotes & 1)) await must(attestPortCall(ctx, 'att0', vkey, { arrival: a }), 'S-07 입항 확인(자리 0)');
    s = await chain.snapshot(0);
    const pc2 = s.calls.find((x) => hex(x.vkey) === vkey && Number(x.arrival) === a);
    if (bits(pc2?.arrivalVotes ?? 0).length < 2) await must(attestPortCall(ctx, 'att1', vkey, { arrival: a }), 'S-07 입항 확인(자리 1)');
  }
  ctx.seeding = '입항 경보 예시(S-07)';
  await drive(ctx, {
    permitNo: ALERT.firstPermit, supplier: 'supplierB', vessel: ALERT.vessel, debtor: ALERT.debtor.name, faceUsd: 1_500, dueDays: 60,
    recipient: 'buyer', invoiceNo: 'B-2026-0701', target: 'firstDeal',
  }, log);
  await drive(ctx, overdueSpec(ctx.secondsPerDay), log);
}

export async function alertSeedFinish(ctx: Ctx, log: Log) {
  const { chain, store } = ctx;
  const vkey = vesselKeyOf(ALERT.vessel);
  if (!store.vessel(vkey)) return;
  ctx.seeding = '입항 경보 예시(S-07 재입항)';
  const fp = noteFingerprint(permitKey(ALERT.overduePermit, vesselSyntheticId(ALERT.vessel)), 1).toString('hex');
  let s = await chain.snapshot(0);
  let n = s.notes.get(fp);
  if (!n) { log('입항 경보 예시: S-07 채권이 없어 건너뛴다'); return; }
  if (n.status === ST.ADVANCED) {
    const t = Number(n.dueTs) + s.config!.grace;
    if (s.now <= t) {
      log(`입항 경보 예시: S-07 채권의 만기+유예를 기다린다(${t - s.now + 1}초)`);
      await chain.waitUntil(t + 1);
    }
    await must(noteAction(ctx, 'admin', fp, 'overdue'), 'S-07 연체 표시');
    s = await chain.snapshot(0);
    n = s.notes.get(fp)!;
  }
  if (n.status !== ST.OVERDUE) return;
  // 다시 들어온 기항: 합성 공개 입항 기록 한 줄(1시간 전) → 운영자(자리 0)와 심사 담당 1의 입항 서명. 확정되는 순간 경보가 나간다
  const pub = store.publicCalls(vkey);
  const last = Math.max(...pub.map((p) => p.arrival));
  let arrival = pub.find((p) => p.entry_no.endsWith('-re'))?.arrival;
  if (!arrival) {
    arrival = s.now - 3600;
    if (arrival < last + (s.config?.minCallGap ?? 6 * 3600)) { log('입항 경보 예시: 직전 입항과 너무 가까워 건너뛴다'); return; }
    store.upsertPublicCall({ vessel_key: vkey, arrival, departure: null, entry_no: `2026-SYN-${ALERT.vessel}-re`, berth: '감천 1부두(합성)', source: SRC });
    const v = store.vessel(vkey)!;
    store.upsertVessel({ ...v, arrivals: JSON.stringify([...JSON.parse(v.arrivals), arrival]) });
  }
  const pc = s.calls.find((x) => hex(x.vkey) === vkey && Number(x.arrival) === arrival);
  if (!pc || !(pc.arrivalVotes & 1)) await must(attestPortCall(ctx, 'att0', vkey, { arrival }), 'S-07 재입항 확인(자리 0)');
  s = await chain.snapshot(0);
  const pc2 = s.calls.find((x) => hex(x.vkey) === vkey && Number(x.arrival) === arrival);
  if (bits(pc2?.arrivalVotes ?? 0).length < 2) await must(attestPortCall(ctx, 'att1', vkey, { arrival }), 'S-07 재입항 확인(자리 1)');
  log('입항 경보 예시: 연체가 남은 합성선 S-07 의 재입항 확정(ArrivalAlert)');
  // 맞추지 못한 공개 기록 줄의 예(B-034): S-04 의 대조 대기 줄에 적힌 선명이 배 이름과 다르다(합성)
  const s04 = store.publicCalls(vesselKeyOf('S-04')).find((p) => p.entry_no.endsWith('-new'));
  if (s04) seedRecordName(ctx, vesselKeyOf('S-04'), s04.arrival, '합성선 S-4');
}
