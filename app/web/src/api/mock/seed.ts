// 모의 서버의 합성 자료. 실제 배·회사·허가번호가 아니다(합성선 S-02~S-09, 관리회사 M(합성) 등).
// 합성선 S-08 은 시연 장면(scene.ts)의 배다. 발주 회사 A·외국 법인 B의 이력은 그 장면에서만 생긴다.
// 지난 일은 같은 명령을 지난 체인 시각으로 돌려서 만든다(그래서 잔액·이력·지분 값이 서로 맞는다).
import { D, MockChain, P, type MCall, type MVessel } from './core';
import { base58, hex64 } from './util';
import { buildScene } from './scene';
import { usdToMicro } from '../money';

const $ = usdToMicro;

const ROLE_DEFS = [
  { id: 'supplierA', kind: 'supplier', label: '영도 선용품 A(합성)', short: '업체 A' },
  { id: 'supplierB', kind: 'supplier', label: '남항 선박용품 B(합성)', short: '업체 B' },
  { id: 'att1', kind: 'attestor', label: '심사 담당 1(매입 금융회사)', short: '심사 담당 1', attestorIndex: 1 },
  { id: 'att2', kind: 'attestor', label: '심사 담당 2(매입 금융회사)', short: '심사 담당 2', attestorIndex: 2 },
  // 관리자 키는 매입 금융회사가 쥔다. 검증 자리 0은 운영자(입항 기록 대조)의 다른 키다
  { id: 'admin', kind: 'admin', label: '매입 금융회사(관리자, 합성)', short: '매입 금융회사' },
  { id: 'att0', kind: 'operator', label: '운영자(검증 자리 0, 입항 기록 대조, 합성)', short: '운영자', attestorIndex: 0 },
  { id: 'investor', kind: 'investor', label: '선순위 투자자(합성)', short: '투자자' },
  { id: 'junior', kind: 'junior', label: '후순위 투자자(합성)', short: '후순위' },
  { id: 'public', kind: 'public', label: '공개 조회', short: '공개' },
] as const;

const VESSELS: { label: string; type: string; flag: string; tier: number; calls: number[]; pending?: { at: number; votes: number[] }; sanction?: boolean; group?: string }[] = [
  { label: 'S-02', type: '벌크선', flag: '라이베리아', tier: 1, calls: [-150, -110, -72, -24], group: '관리회사 M(합성)' },
  { label: 'S-03', type: '컨테이너선', flag: '마셜제도', tier: 1, calls: [-130, -60, -23] },
  { label: 'S-04', type: '유조선', flag: '파나마', tier: 1, calls: [-90, -5] },
  { label: 'S-05', type: '자동차운반선', flag: '몰타', tier: 2, calls: [-100, -4], pending: { at: -1, votes: [1] } },
  { label: 'S-06', type: '벌크선', flag: '라이베리아', tier: 1, calls: [-200], pending: { at: -3, votes: [] } },
  { label: 'S-07', type: '일반화물선', flag: '파나마', tier: 1, calls: [-160, -108, -60] },
  { label: 'S-09', type: '유조선', flag: '그 밖(합성)', tier: 2, calls: [-40], sanction: true },
];

export function seed(c: MockChain) {
  const T = c.now();
  const at = (d: number) => T + Math.round(d * D);

  c.roles = ROLE_DEFS.map((r) => ({
    id: r.id, kind: r.kind, label: r.label, short: r.short, attestorIndex: 'attestorIndex' in r ? r.attestorIndex : undefined,
    pubkey: r.kind === 'public' ? null : base58('role|' + r.id, 44),
    active: true, investorApproved: r.kind === 'investor' || r.kind === 'junior', usd: 0, seniorShares: 0, juniorShares: 0,
  }));
  c.role('investor')!.usd = $(200_000);
  c.role('junior')!.usd = $(80_000);

  // 채무자 그룹
  for (const name of ['관리회사 M(합성)', '용선사 C(합성)', '외국 법인 B(합성)', '합성 용선사 K', '합성 선사 D']) c.ensureGroup(name);
  c.aliases[normalize('M 해운대리점(합성)')] = c.debtorKeyFor('관리회사 M(합성)');

  // 배와 기항(공개 입항 기록은 PORT-MIS 공개 자료의 칸 모양만 따른 합성 행)
  c.vessels = VESSELS.map((v, i): MVessel => {
    const name = '합성선 ' + v.label;
    const callSign = 'SYN' + (i + 2) + 'X';
    const mk = (d: number, confirmed: boolean, votes: number[]): MCall => ({
      arrival: at(d), departure: confirmed ? at(d + 2) : null, votes, confirmed,
      publicRecord: {
        source: 'PORT-MIS 공개 자료 칸(합성 행)', vesselName: name, callSign, entryNo: `2026-${String(300 + i * 17 + Math.abs(d)).padStart(4, '0')}-SYN`,
        arrival: at(d), departure: confirmed ? at(d + 2) : null, berth: ['신선대 3선석', '감만 2선석', '자성대 1선석', '북항 5부두', '신항 2-4선석', '감천 1부두', '남항 묘박지'][i] + '(합성)',
      },
    });
    return {
      key: hex64('VESSEL|' + v.label), label: v.label, name, flag: v.flag, flagTier: v.tier, sanctionListed: !!v.sanction,
      screenedAsOf: at(-10), screeningVotes: [], calls: [...v.calls.map((d) => mk(d, true, [0, 1])), ...(v.pending ? [mk(v.pending.at, false, v.pending.votes)] : [])],
      h: { onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 }, disputesOpen: 0, lifetimeFace: 0,
      confirmedGroup: v.group ? c.debtorKeyFor(v.group) : null, callSign,
    };
  });

  // 풀: 선순위 2,400,000 · 후순위 600,000(서버 bootstrap 과 같은 크기. 한도 2%·5%가 같은 금액으로 보인다)
  c.pool.poolCash = $(2_400_000); c.pool.seniorSharesTotal = $(2_400_000); c.role('investor')!.seniorShares = $(2_400_000);
  c.pool.juniorCash = $(600_000); c.pool.juniorSharesTotal = $(600_000); c.role('junior')!.juniorShares = $(600_000);

  let permitSeq = 100;
  const permit = (supplier: string, vessel: string, total: number, d: number) => {
    permitSeq++;
    const permitNo = `2026-030C${String(permitSeq).padStart(4, '0')}-01-${String(40000 + permitSeq * 7).padStart(5, '0')}`;
    const v = c.vessel(vessel)!;
    const pk = hex64('PERMIT|' + permitNo + '|' + v.label);
    c.permits.push({
      permitKey: pk, permitNo, permitNoMasked: permitNo.slice(0, -5) + '*****', supplier, vesselKey: v.key, totalFace: $(total), allocated: 0, lines: 0,
      createdTs: at(d),
      fields: {
        permitNoMasked: permitNo.slice(0, -5) + '*****', bizRegNo: supplier === 'supplierA' ? '000-00-00011(합성)' : '000-00-00022(합성)',
        entryNo: `2026-${String(permitSeq * 3).padStart(4, '0')}-SYN`, vesselName: v.name, nationality: v.flag,
        totalFace: { micro: String($(total)), usd: total }, master: { title: '선장', name: 'MASTER ' + v.label + '(합성)', receivedAt: at(d), stamp: true },
      },
    });
    return pk;
  };
  const note = (supplier: string, pk: string, line: number, debtor: string, face: number, tenor: number, d: number) => {
    const r = c.registerNote(supplier, { permitKey: pk, line, debtorName: debtor, face: $(face), dueDays: tenor, recipient: 'buyer', deliveryTs: at(d) }, at(d));
    if (!r.ok) throw new Error('seed register ' + r.error.code);
    const fp = r.fp!;
    return fp;
  };
  const receipt = (supplier: string, fp: string, d: number) => {
    const r = c.attachFile(supplier, fp, { kind: 'receipt', name: '인수증(합성).jpg', sha256: hex64('receipt|' + fp), masked: false }, at(d));
    if (!r.ok) throw new Error('seed receipt ' + r.error.code);
  };
  const run = (id: Parameters<MockChain['run']>[0], role: string, fp: string, d: number, body: Record<string, unknown> = {}) => {
    const r = c.run(id, role, fp, body, at(d));
    if (!r.ok) throw new Error(`seed ${id} ${r.error.code} ${r.error.hint ?? ''}`);
  };
  // 대조 서명과 함께 점검표(체인 밖)를 남긴다. 합성 자료는 모두 확인한 것으로 둔다
  const ALL = { q2: true, q3: true, q5: true, q7: true, ext: true };
  const verify1 = (role: string, fp: string, d: number) => { run('verifyDocument', role, fp, d); c.saveReview(fp, role, ALL, true, '합성 자료', at(d)); };
  const verify2 = (fp: string, d: number) => { verify1('att1', fp, d); verify1('att2', fp, d); };
  // 첫 거래: 입금 날 대조 → 업체 수금 신고 → 입금 확인 서명(금융 없음)
  const firstDeal = (supplier: string, vessel: string, debtor: string, face: number, d: number, paidD: number) => {
    const pk = permit(supplier, vessel, face, d);
    const fp = note(supplier, pk, 1, debtor, face, 60, d);
    receipt(supplier, fp, d);
    verify2(fp, paidD);
    run('recordPayment', supplier, fp, paidD, { amountUsd: face });
    run('attestPaid', 'att1', fp, paidD); run('attestPaid', 'att2', fp, paidD);
  };

  firstDeal('supplierB', 'S-07', '합성 선사 D', 1500, -140, -100);
  firstDeal('supplierA', 'S-02', '관리회사 M(합성)', 4000, -118, -70);
  firstDeal('supplierB', 'S-03', '관리회사 M(합성)', 2500, -115, -66);
  firstDeal('supplierA', 'S-03', '외국 법인 B(합성)', 1800, -112, -64);
  firstDeal('supplierA', 'S-02', '용선사 C(합성)', 2200, -110, -62);

  // 채무자가 갚지 않은 배(상각까지): 업체 B · 합성선 S-07 · 합성 선사 D
  {
    const pk = permit('supplierB', 'S-07', 4400, -95);
    const fp = note('supplierB', pk, 1, '합성 선사 D', 4400, 55, -95);
    receipt('supplierB', fp, -95); verify2(fp, -94); run('advance', 'admin', fp, -94);
    run('markOverdue', 'admin', fp, -34); run('writeOff', 'admin', fp, -9);
  }
  // 제때 갚은 두 건(관리회사 M)
  {
    const pk = permit('supplierA', 'S-02', 12500, -60);
    const fp = note('supplierA', pk, 1, '관리회사 M(합성)', 12500, 60, -60);
    receipt('supplierA', fp, -60); verify2(fp, -59); run('advance', 'admin', fp, -58);
    const r = c.repay('admin', fp, $(12500), at(-30), 0, at(-30)); if (!r.ok) throw new Error('seed repay ' + r.error.code);
  }
  {
    const pk = permit('supplierA', 'S-03', 10000, -56);
    const fp = note('supplierA', pk, 1, '관리회사 M(합성)', 10000, 60, -56);
    receipt('supplierA', fp, -56); verify2(fp, -55); run('advance', 'admin', fp, -55);
    const r = c.repay('admin', fp, $(9975), at(-26), $(25), at(-26)); if (!r.ok) throw new Error('seed repay2 ' + r.error.code);
  }
  // 만기가 지났고 입금이 없는 선지급(연체 표시 대상): 용선사 C(합성)
  {
    const pk = permit('supplierA', 'S-02', 9800, -63);
    const fp = note('supplierA', pk, 1, '용선사 C(합성)', 9800, 57, -63);
    receipt('supplierA', fp, -63); verify2(fp, -62); run('advance', 'admin', fp, -61);
  }
  // 같은 배, 다른 채무자: 허가 한 건의 두 줄
  {
    const pk = permit('supplierA', 'S-03', 12000, -21);
    const f1 = note('supplierA', pk, 1, '관리회사 M(합성)', 8000, 60, -21);
    const f2 = note('supplierA', pk, 2, '외국 법인 B(합성)', 4000, 60, -21);
    receipt('supplierA', f1, -21); receipt('supplierA', f2, -21);
    verify2(f1, -20); verify2(f2, -20); run('advance', 'admin', f1, -20); run('advance', 'admin', f2, -20);
  }
  // 진행 중: 대조 서명 1/2
  {
    const pk = permit('supplierA', 'S-04', 6000, -2);
    const fp = note('supplierA', pk, 1, '관리회사 M(합성)', 6000, 60, -2);
    receipt('supplierA', fp, -2); verify1('att1', fp, -1);
  }
  // 첫 거래(합성 용선사 K): 사지 않고 기록만
  {
    const pk = permit('supplierA', 'S-05', 5200, -3);
    const fp = note('supplierA', pk, 1, '합성 용선사 K', 5200, 45, -3);
    receipt('supplierA', fp, -3);
  }
  // 발주 회사 칸을 비운 줄: 대조돼도 돈 낼 회사 미확인
  {
    const pk = permit('supplierA', 'S-04', 2000, -4);
    const fp = note('supplierA', pk, 1, '', 2000, 30, -4);
    receipt('supplierA', fp, -4); verify2(fp, -3);
  }
  // 업체 B: 다시 오지 않은 배(기항 1회) · 분쟁 중인 줄
  {
    const pk = permit('supplierB', 'S-06', 3500, -2);
    const fp = note('supplierB', pk, 1, '관리회사 M(합성)', 3500, 60, -2);
    receipt('supplierB', fp, -2); verify2(fp, -1);
  }
  {
    const pk = permit('supplierB', 'S-03', 7300, -12);
    const fp = note('supplierB', pk, 1, '관리회사 M(합성)', 7300, 60, -12);
    receipt('supplierB', fp, -12); run('openDispute', 'att1', fp, -6); run('openDispute', 'att2', fp, -6);
  }
  // 시연 장면(합성선 S-08): 허가서 한 장, 발주 회사 A·B 두 줄
  buildScene(c, T);
  void P;
}

function normalize(s: string) { return s.replace(/[\s.,(), ]/g, '').toLowerCase(); }
