// 시연 장면의 모의판(오프라인). 서버의 app/server/src/demoScene.ts 와 같은 숫자다.
// 합성선 S-08, 허가서 한 장(금액합계 8,000)에 송장 A 4,800, 송장 B 3,200. 셋째 송장, 같은 송장 다시 올리기는 거절.
// 선지급 3,360 / 2,240(70%, 1.2%). B는 만기 전 입금, A는 만기+유예가 지나도 입금 미확인(연체 표시).
// 지난 일은 같은 명령을 지난 체인 시각으로 돌려 만든다(seed.ts 와 같은 방식).
import type { DemoScene } from '@shared/types';
import { usdToMicro } from '../money';
import { D, MockChain, type MCall } from './core';
import { hex64 } from './util';

const $ = usdToMicro;
export const SCENE = {
  vessel: 'S-08',
  supplier: 'supplierA',
  permitNo: 'SYN-2026-030C0801-01',
  totalUsd: 8_000,
  debtorA: '발주 회사 A(합성 외국 선박관리회사)',
  debtorB: '외국 법인 B(합성)',
  lines: [
    { who: 'A' as const, line: 1, faceUsd: 4_800, invoiceNo: 'S08-A-0801' },
    { who: 'B' as const, line: 2, faceUsd: 3_200, invoiceNo: 'S08-B-0802' },
  ],
  firstDeals: [
    { who: 'A' as const, permitNo: 'SYN-2026-030C0811-01', faceUsd: 1_000, invoiceNo: 'S08-A-0711' },
    { who: 'B' as const, permitNo: 'SYN-2026-030C0812-01', faceUsd: 1_000, invoiceNo: 'S08-B-0712' },
  ],
  dwellHours: 21.9,
};
const STEPS = [
  ['vessel', '합성선 S-08: 제재 심사와 기항 두 번'],
  ['first', '앞선 거래 두 건(A 앞, B 앞): 금융 없이 기록, 심사 담당 두 사람의 입금 확인 서명(합성)'],
  ['lines', '허가서 한 장(금액합계 8,000), 송장 A 4,800, 송장 B 3,200'],
  ['reject', '셋째 줄과 같은 줄 다시 올리기: 프로그램이 거절'],
  ['verify', '심사 담당 두 사람의 서류 대조'],
  ['advance', '두 줄 선지급(같은 날, 같은 조건)'],
  ['repayB', 'B 입금: 은행 내역에서 송금인을 맞춰 반영(만기 전)'],
  ['wait', 'A의 만기와 유예가 지나기를 기다림'],
  ['overdueA', 'A 연체 표시(지정 계좌 입금 미확인)'],
] as const;

const nameOf = (who: 'A' | 'B') => (who === 'A' ? SCENE.debtorA : SCENE.debtorB);
const permitKeyOf = (no: string) => hex64('PERMIT|' + no + '|' + SCENE.vessel);
const fpOf = (no: string, line: number) => hex64('NOTE|' + permitKeyOf(no) + '|' + line);
export const sceneVesselKey = () => hex64('VESSEL|' + SCENE.vessel);

/** 장면이 끝까지 서 있나(B 닫힘, A 연체 또는 늦게 닫힘) */
export function sceneReady(c: MockChain): boolean {
  const a = c.note(fpOf(SCENE.permitNo, 1));
  const b = c.note(fpOf(SCENE.permitNo, 2));
  return Boolean(a && b && b.status === 'repaid' && (a.status === 'overdue' || a.status === 'repaid'));
}

export function sceneView(c: MockChain): DemoScene {
  const ready = sceneReady(c);
  return {
    phase: ready ? 'ready' : c.note(fpOf(SCENE.permitNo, 1)) ? 'partial' : 'none',
    steps: STEPS.map(([id, label]) => ({ id, label, done: ready })),
    error: null, startedAt: null, elapsedMs: 0, fresh: false, canReset: true,
    supplier: SCENE.supplier,
    vessel: { key: sceneVesselKey(), label: SCENE.vessel },
    permit: { key: permitKeyOf(SCENE.permitNo), totalUsd: SCENE.totalUsd },
    notes: SCENE.lines.map((l) => ({
      who: l.who, line: l.line, fp: fpOf(SCENE.permitNo, l.line), debtorKey: c.debtorKeyFor(nameOf(l.who)), debtorName: nameOf(l.who),
      invoiceNo: l.invoiceNo, faceUsd: l.faceUsd,
    })),
    firstDeals: SCENE.firstDeals.map((f) => ({ who: f.who, fp: fpOf(f.permitNo, 1), invoiceNo: f.invoiceNo })),
    realCall: { label: 'V-01', kind: '부산 신항 컨테이너선', dwellHours: SCENE.dwellHours, source: 'PORT-MIS 공개 기록' },
  };
}

/** 장면을 지난 시각으로 세운다. T = 기준 체인 시각(기본은 지금). 이미 있으면 아무것도 하지 않는다 */
export function buildScene(c: MockChain, T = c.now()) {
  if (c.note(fpOf(SCENE.permitNo, 1))) return;
  const at = (d: number) => T + Math.round(d * D);
  const must = (r: { ok: boolean; error?: { code: string } }, what: string) => { if (!r.ok) throw new Error(`scene ${what} ${r.error?.code}`); };
  for (const n of [SCENE.debtorA, SCENE.debtorB]) c.ensureGroup(n);

  // 배: 컨테이너선, 우선특권 인정 선적국, 확정 기항 두 번(공개 입항 기록은 칸 모양만 따른 합성 행)
  let v = c.vessel(SCENE.vessel);
  if (!v) {
    const name = '합성선 ' + SCENE.vessel;
    const mk = (d: number): MCall => ({
      arrival: at(d), departure: at(d + 1), votes: [0, 1], confirmed: true,
      publicRecord: { source: 'PORT-MIS 공개 자료 칸(합성 행)', vesselName: name, callSign: 'SYN8X', entryNo: `2026-SYN-${SCENE.vessel}-${d}`, arrival: at(d), departure: at(d + 1), berth: '신항 합성 선석' },
    });
    v = {
      key: sceneVesselKey(), label: SCENE.vessel, name, flag: '라이베리아', flagTier: 1, sanctionListed: false, screenedAsOf: at(-30),
      screeningVotes: [], calls: [mk(-30), mk(-17)], h: { onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 },
      disputesOpen: 0, lifetimeFace: 0, confirmedGroup: null, callSign: 'SYN8X',
    };
    c.vessels.push(v);
  }
  const vessel = v;
  const permit = (permitNo: string, total: number, d: number) => {
    const pk = permitKeyOf(permitNo);
    if (c.permit(pk)) return pk;
    const masked = permitNo.slice(0, -5) + '*****';
    c.permits.push({
      permitKey: pk, permitNo, permitNoMasked: masked, supplier: SCENE.supplier, vesselKey: vessel.key, totalFace: $(total), allocated: 0, lines: 0, createdTs: at(d),
      fields: {
        permitNoMasked: masked, bizRegNo: '000-00-00011(합성)', entryNo: `2026-SYN-${SCENE.vessel}`, vesselName: vessel.name, nationality: vessel.flag,
        totalFace: { micro: String($(total)), usd: total }, master: { title: '선장', name: `MASTER ${SCENE.vessel}(합성)`, receivedAt: at(d), stamp: true },
      },
    });
    return pk;
  };
  const sup = SCENE.supplier;
  const receipt = (fp: string, d: number) => must(c.attachFile(sup, fp, { kind: 'receipt', name: '인수증(합성).jpg', sha256: hex64('receipt|' + fp), masked: false }, at(d)), 'receipt');
  const run = (id: Parameters<MockChain['run']>[0], role: string, fp: string, d: number, body: Record<string, unknown> = {}) => must(c.run(id, role, fp, body, at(d)), id);

  // 앞선 거래(쌍마다 하나, 금융 없음): 입금 날 대조 → 수금 신고 → 입금 확인 두 사람
  for (const f of SCENE.firstDeals) {
    const pk = permit(f.permitNo, f.faceUsd, -16);
    const r = c.registerNote(sup, { permitKey: pk, line: 1, debtorName: nameOf(f.who), face: $(f.faceUsd), dueDays: 60, recipient: 'buyer', invoiceNo: f.invoiceNo, deliveryTs: at(-16) }, at(-16));
    must(r, 'first');
    const fp = (r as { fp: string }).fp;
    receipt(fp, -16);
    run('verifyDocument', 'att1', fp, -16); run('verifyDocument', 'att2', fp, -16);
    run('recordPayment', sup, fp, -15, { amountUsd: f.faceUsd });
    run('attestPaid', 'att1', fp, -15); run('attestPaid', 'att2', fp, -15);
  }

  // 허가서 한 장, 두 줄(같은 만기 7일)
  const pk = permit(SCENE.permitNo, SCENE.totalUsd, -14);
  const fps: string[] = [];
  for (const l of SCENE.lines) {
    const r = c.registerNote(sup, { permitKey: pk, line: l.line, debtorName: nameOf(l.who), face: $(l.faceUsd), dueDays: 7, recipient: 'buyer', invoiceNo: l.invoiceNo, deliveryTs: at(-14) }, at(-14));
    must(r, 'line');
    fps.push((r as { fp: string }).fp);
  }
  const [fpA, fpB] = fps;
  // 거절 두 가지: 프로그램과 같은 이름으로 거절하고, 두 줄의 시간선에 남긴다
  const r3 = c.registerNote(sup, { permitKey: pk, line: 3, debtorName: '', face: $(1_000), dueDays: 7, recipient: 'buyer', deliveryTs: at(-14) }, at(-14));
  const r2 = c.registerNote(sup, { permitKey: pk, line: 2, debtorName: SCENE.debtorB, face: $(3_200), dueDays: 7, recipient: 'buyer', deliveryTs: at(-14) }, at(-14));
  const who = c.role(sup)?.short ?? sup;
  if (!r3.ok) c.note(fpA)!.timeline.push({ ts: at(-14), role: who, action: 'register_note', label: '같은 허가서에 셋째 송장(액면 $1,000)을 더 붙이려는 시도: 금액합계 8,000을 넘어 프로그램이 받지 않음', ok: false, error: r3.error });
  if (!r2.ok) c.note(fpB)!.timeline.push({ ts: at(-14), role: who, action: 'register_note', label: '같은 허가서의 송장 B를 한 번 더 올리려는 시도: 프로그램이 받지 않음', ok: false, error: r2.error });

  for (const fp of fps) { receipt(fp, -14); run('verifyDocument', 'att1', fp, -14); run('verifyDocument', 'att2', fp, -14); }
  for (const fp of fps) run('advance', 'admin', fp, -14);
  // B: 만기 전 전액 입금(은행 내역 대조로 반영)
  must(c.repay('admin', fpB, $(3_200), at(-9), 0, at(-9)), 'repayB');
  // A: 만기(−7일)와 유예 5일이 지나도 지정 계좌 입금이 없다 → 운영자가 연체 표시
  run('markOverdue', 'admin', fpA, -1);
}
