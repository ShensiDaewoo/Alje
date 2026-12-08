// 초기화와 합성 자료 넣기. 몇 번이든 다시 불러도 된다(체인에 이미 있는 것은 건너뛴다). 새로 시작하려면 원장을 지운다(npm run reset).
// 자료는 모두 합성이다: 합성선 S-01~S-05, 관리회사 M(합성) 등. 실제 배·회사·허가번호가 아니다.
import { createHash } from 'node:crypto';
import { LAMPORTS_PER_SOL, SystemProgram, type TransactionInstruction } from '@solana/web3.js';
import {
  MINT_SIZE, createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToCheckedInstruction,
} from '@solana/spl-token';
import { CONFIG, EVIDENCE, PROGRAM_ID, SHARE, ST, TOKEN, USD, bits, confirmSignature, groupKey, ix, noteFingerprint, permitKey, vesselKey } from '@hangjeok/lib';
import { hex } from './chain.ts';
import type { Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { attachFile, attestPortCall, attestScreening, createPermit, members, noteAction, poolMove, registerNote } from './ops.ts';
import { SEED_REVIEW } from './review.ts';
import { DAY, demoParams, inferSecondsPerDay } from './params.ts';
import { ensureRegistry } from './registry.ts';
import { ensureSceneDebtors, startScene } from './demoScene.ts';
import { alertSeedFinish, alertSeedStart } from './seedAlert.ts';
import type { Log } from './validator.ts';

type VesselSpec = {
  label: string; type: string; flag: string; tier: number; group?: string; sanction?: boolean;
  calls: number[]; pending?: number; berth: string;
};
// 입항 시각은 처음 넣을 때의 체인 시각에서 뺀 실제 시간이다(정박·등록 기간은 실제 시간으로 둔다)
const VESSELS: VesselSpec[] = [
  { label: 'S-01', type: '벌크선', flag: '라이베리아', tier: 1, group: 'M', calls: [-40 * DAY, -2 * DAY], berth: '신선대 3선석(합성)' },
  { label: 'S-02', type: '컨테이너선', flag: '파나마', tier: 2, calls: [-41 * DAY, -2 * DAY - 3600], berth: '감만 2선석(합성)' },
  { label: 'S-03', type: '일반화물선', flag: '마셜제도', tier: 1, calls: [-30 * DAY, -1 * DAY], berth: '자성대 1선석(합성)' },
  { label: 'S-04', type: '유조선', flag: '몰타', tier: 1, calls: [-3 * DAY], pending: -3 * 3600, berth: '북항 5부두(합성)' },
  { label: 'S-05', type: '자동차운반선', flag: '그 밖(합성)', tier: 2, sanction: true, calls: [-20 * DAY], berth: '남항 묘박지(합성)' },
];
export const DEBTORS: Record<string, { name: string; companyNo: string; aliases?: string[] }> = {
  M: { name: '관리회사 M(합성)', companyNo: 'SYN-COMPANY-M', aliases: ['M 해운대리점(합성)'] },
  B: { name: '외국 법인 B(합성)', companyNo: 'SYN-COMPANY-B' },
  C: { name: '용선사 C(합성)', companyNo: 'SYN-COMPANY-C' },
};
export const vesselSyntheticId = (label: string) => `SYN-${label}`;
export const vesselKeyOf = (label: string) => vesselKey(vesselSyntheticId(label)).toString('hex');

type Target = 'awaitVerify' | 'oneVerify' | 'firstDeal' | 'advanced' | 'repaid' | 'late';
export type NoteSpec = {
  permitNo: string; supplier: RoleId; vessel: string; debtor: string; faceUsd: number; dueDays: number; recipient: 'owner' | 'buyer' | 'charterer';
  invoiceNo: string; target: Target; deliveryAgo?: number;
};

export async function bootstrap(ctx: Ctx, log: Log, opts: { seed?: boolean; history?: boolean } = {}) {
  const { chain, store, keys } = ctx;
  const conn = chain.conn;
  ctx.seeding = '시작';
  // 원장이 바뀌었으면(새 검증기) 체인 밖 기록도 비운다
  const genesis = await chain.genesisHash();
  if (store.getMeta('genesis') !== genesis) {
    if (store.getMeta('genesis')) log('원장이 새로 시작됐다. 체인 밖 기록을 비운다');
    store.wipe();
    store.setMeta('genesis', genesis);
  }
  const admin = keys.admin;

  // ── SOL ──
  ctx.seeding = 'SOL 나누기';
  const solOf = async (pk: import('@solana/web3.js').PublicKey) => conn.getBalance(pk, 'confirmed');
  if ((await solOf(admin.publicKey)) < 100 * LAMPORTS_PER_SOL) {
    const sig = await conn.requestAirdrop(admin.publicKey, 1000 * LAMPORTS_PER_SOL);
    await confirmSignature(conn, sig);
  }
  const want: [RoleId | string, number][] = [
    ['att0', 10], ['att1', 10], ['att2', 10], ['supplierA', 10], ['supplierB', 10], ['investor', 5], ['investor2', 5], ['junior', 5], ['public', 5],
  ];
  const tops: TransactionInstruction[] = [];
  for (const [id, sol] of want) {
    const pk = keys.get(id).publicKey;
    if ((await solOf(pk)) < (sol / 2) * LAMPORTS_PER_SOL) tops.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pk, lamports: sol * LAMPORTS_PER_SOL }));
  }
  if (tops.length) await must(chain.send(tops, [admin]), 'SOL 나누기');

  // ── 설정·달러 토큰 ──
  ctx.seeding = '설정';
  // 관리자 키(매입 금융회사)와 운영자의 자리 0 키는 다른 키여야 한다(기획 3.5절). 같으면 시작하지 않는다
  if ([keys.att0, keys.att1, keys.att2].some((k) => k.publicKey.equals(admin.publicKey))) throw new Error('관리자 키가 검증 자리 키와 같습니다. app/.data 의 키 파일을 지우고 다시 시작하세요.');
  let cfgAcc = await chain.config();
  if (cfgAcc) {
    ctx.mint = cfgAcc.mint;
    if (!cfgAcc.admin.equals(admin.publicKey)) {
      ctx.seedError = '체인 설정의 관리자가 서버의 관리자 키(매입 금융회사)와 다릅니다. 이 앱이 만든 원장이 아니면 npm run reset 으로 새로 시작하세요.';
      ctx.seeding = null;
      log(ctx.seedError);
      return;
    }
    const spd = store.getMeta('secondsPerDay');
    ctx.secondsPerDay = spd ? Number(spd) : inferSecondsPerDay(cfgAcc);
  } else {
    const mintKp = keys.get('usd-mint');
    if (!(await chain.exists(mintKp.publicKey))) {
      // 시험 달러 민트(Token-2022, 확장 없음, 소수 6자리). 민트 권한은 운영자, 동결 권한은 없다
      const rent = await conn.getMinimumBalanceForRentExemption(MINT_SIZE);
      await must(chain.send([
        SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mintKp.publicKey, space: MINT_SIZE, lamports: rent, programId: TOKEN }),
        createInitializeMint2Instruction(mintKp.publicKey, 6, admin.publicKey, null, TOKEN),
      ], [admin, mintKp]), '시험 달러 민트 만들기');
    }
    ctx.mint = mintKp.publicKey;
    const params = demoParams(ctx.cfg.secondsPerDay);
    await must(chain.send([ix.initialize({
      admin: admin.publicKey, mint: ctx.mint, attestors: [keys.att0.publicKey, keys.att1.publicKey, keys.att2.publicKey], threshold: 2, params,
    })], [admin]), '설정 만들기');
    ctx.secondsPerDay = ctx.cfg.secondsPerDay;
    store.setMeta('secondsPerDay', String(ctx.cfg.secondsPerDay));
    cfgAcc = await chain.config();
    audit(ctx, 'admin', 'initialize', `설정: 검증 키 3자리 중 2(입항 확정에는 자리 0 필수), 하루 = ${ctx.cfg.secondsPerDay}초, 관문 2 켬`);
  }
  if (cfgAcc!.vault.equals(PROGRAM_ID) || cfgAcc!.vault.toBase58() === '11111111111111111111111111111111') {
    // 7회차 추가 설정(HJ_CONFIG_EXT). 풀을 만들기 전에 한 번만 넣을 수 있다. 넣지 않으면 모두 꺼짐(지금까지와 같다)
    if (ctx.cfg.ext && !cfgAcc!.extSet) {
      await must(chain.send([ix.initConfigExt({ admin: admin.publicKey, ext: ctx.cfg.ext })], [admin]), '추가 설정 넣기');
      const on = Object.entries(ctx.cfg.ext).filter(([, v]) => v).map(([k, v]) => (typeof v === 'boolean' ? k : `${k}=${v}`));
      audit(ctx, 'admin', 'init_config_ext', `추가 설정(7회차): ${on.join(', ') || '모두 꺼짐'}`);
    }
    await must(chain.send([ix.initPool({ admin: admin.publicKey, mint: ctx.mint! })], [admin]), '금고 만들기');
    audit(ctx, 'admin', 'init_pool', '금고 3개와 선순위 지분 토큰(기본 동결) 만들기');
  }
  store.setMeta('mint', ctx.mint!.toBase58());

  // ── 계좌 ──
  ctx.seeding = '계좌';
  const ataIxs: TransactionInstruction[] = [];
  for (const r of ctx.roleDefs()) {
    const pk = ctx.pubkey(r.id);
    ataIxs.push(createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, chain.ata(pk, ctx.mint!), pk, ctx.mint!, TOKEN));
    if (r.kind === 'investor') ataIxs.push(createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, chain.ata(pk, SHARE), pk, SHARE, TOKEN));
  }
  for (let i = 0; i < ataIxs.length; i += 6) await must(chain.send(ataIxs.slice(i, i + 6), [admin]), '토큰 계좌 만들기');

  // ── 회원 ──
  ctx.seeding = '회원';
  const s0 = await chain.snapshot(0);
  for (const r of ctx.roleDefs()) {
    if (r.memberRole && !s0.members.has(ctx.pubkey(r.id).toBase58())) await mustTx(members(ctx, 'admin', { op: 'register', roleId: r.id }), `회원 등록 ${r.id}`);
  }
  // 시험 달러(합성): 투자자·후순위에게 발행. 운영자의 수금 계좌는 상환 때마다 은행 입금액만큼 발행한다
  const fund: [RoleId, bigint][] = [['investor', 3_000_000n], ['investor2', 100_000n], ['junior', 700_000n], ['public', 1_000n]];
  const mintIxs: TransactionInstruction[] = [];
  for (const [id, amount] of fund) {
    const ata = ctx.usdAta(ctx.pubkey(id));
    if ((await chain.tokenBalance(ata)) === 0n) mintIxs.push(createMintToCheckedInstruction(ctx.mint!, ata, admin.publicKey, amount * USD, 6, [], TOKEN));
  }
  if (mintIxs.length) await must(chain.send(mintIxs, [admin]), '시험 달러 발행');

  // ── 풀 ──
  ctx.seeding = '풀';
  if ((await chain.tokenFrozen(chain.ata(ctx.pubkey('investor'), SHARE))) === true) {
    await mustTx(members(ctx, 'admin', { op: 'setInvestorApproved', roleId: 'investor', approved: true }), '투자자 승인');
  }
  if ((await chain.shareSupply()) === 0n) await mustTx(poolMove(ctx, 'investor', 'deposit', { amountUsd: 2_400_000 }), '선순위 예치');
  if ((await chain.config())!.juniorSharesTotal === 0n) await mustTx(poolMove(ctx, 'junior', 'junior-deposit', { amountUsd: 600_000 }), '후순위 예치');

  await ensureRegistry(ctx, log).catch((e) => log(`공용 등록부 준비 실패(시연만 막힌다): ${e}`));

  ensureSceneDebtors(store); // 시연 장면의 발주 회사 A·B(저장소 행만)
  if (opts.seed === false) { ctx.seeding = null; ctx.seeded = true; return; }

  // ── 채무자 ──
  for (const d of Object.values(DEBTORS)) {
    const key = groupKey(d.companyNo).toString('hex');
    store.upsertDebtor({ key, name: d.name, company_no: d.companyNo, synthetic: 1 });
    for (const a of d.aliases ?? []) store.addAlias(a, key);
  }

  // ── 배 ──
  ctx.seeding = '배';
  const now0 = await chain.now();
  const full = opts.history ?? ctx.cfg.seedHistory;
  for (const [i, v] of VESSELS.entries()) {
    if (!full && !['S-01', 'S-02', 'S-03', 'S-05'].includes(v.label)) continue;
    const key = vesselKeyOf(v.label);
    const prev = store.vessel(key);
    const arrivals: number[] = prev ? JSON.parse(prev.arrivals) : v.calls.map((d) => now0 + d);
    const g = v.group ? groupKey(DEBTORS[v.group].companyNo).toString('hex') : null;
    store.upsertVessel({
      key, label: v.label, name: `합성선 ${v.label}`, synthetic_id: vesselSyntheticId(v.label), flag: v.flag, flag_tier: v.tier, vessel_type: v.type,
      group_key: g, sanction: v.sanction ? 1 : 0, arrivals: JSON.stringify(arrivals), call_sign: `SYN${i + 1}X`,
    });
    arrivals.forEach((a, k) => store.upsertPublicCall({
      vessel_key: key, arrival: a, departure: null, entry_no: `2026-SYN-${v.label}-${k + 1}`, berth: v.berth, source: 'PORT-MIS 공개 자료 칸(합성 행)',
    }));
    if (v.pending && !prev) {
      store.upsertPublicCall({ vessel_key: key, arrival: now0 + v.pending, departure: null, entry_no: `2026-SYN-${v.label}-new`, berth: v.berth, source: 'PORT-MIS 공개 자료 칸(합성 행)' });
    }
    const s = await chain.snapshot(0);
    const acc = s.vessels.get(key);
    if (!acc || bits(acc.screenVotes).length < 2) {
      await mustTx(attestScreening(ctx, 'att0', key, { sanctionListed: Boolean(v.sanction), flagTier: v.tier, groupKey: g }), `${v.label} 제재 심사(자리 0)`);
      await mustTx(attestScreening(ctx, 'att1', key, { sanctionListed: Boolean(v.sanction), flagTier: v.tier, groupKey: g }), `${v.label} 제재 심사(자리 1)`);
    }
    for (const a of arrivals) {
      const s2 = await chain.snapshot(0);
      const pc = s2.calls.find((x) => hex(x.vkey) === key && Number(x.arrival) === a);
      if (!pc || !(pc.arrivalVotes & 1)) await mustTx(attestPortCall(ctx, 'att0', key, { arrival: a }), `${v.label} 입항 확인(자리 0)`);
      if (!pc || bits(pc.arrivalVotes).length < 2) await mustTx(attestPortCall(ctx, 'att1', key, { arrival: a }), `${v.label} 입항 확인(자리 1)`);
    }
  }

  // ── 채권 ──
  const P = (n: number) => `SYN-2026-030C${String(n).padStart(4, '0')}-01`;
  const firstDeals: NoteSpec[] = [
    { permitNo: P(101), supplier: 'supplierA', vessel: 'S-01', debtor: 'M', faceUsd: 4_000, dueDays: 60, recipient: 'buyer', invoiceNo: 'A-2026-0101', target: 'firstDeal' },
    { permitNo: P(102), supplier: 'supplierA', vessel: 'S-02', debtor: 'C', faceUsd: 1_800, dueDays: 60, recipient: 'buyer', invoiceNo: 'A-2026-0102', target: 'firstDeal' },
    { permitNo: P(103), supplier: 'supplierA', vessel: 'S-03', debtor: 'B', faceUsd: 2_200, dueDays: 60, recipient: 'buyer', invoiceNo: 'A-2026-0103', target: 'firstDeal' },
    { permitNo: P(201), supplier: 'supplierB', vessel: 'S-01', debtor: 'M', faceUsd: 2_500, dueDays: 60, recipient: 'buyer', invoiceNo: 'B-2026-0201', target: 'firstDeal' },
    { permitNo: P(202), supplier: 'supplierB', vessel: 'S-03', debtor: 'B', faceUsd: 1_500, dueDays: 60, recipient: 'buyer', invoiceNo: 'B-2026-0202', target: 'firstDeal' },
  ];
  ctx.seeding = '첫 거래';
  if (!full) {
    await drive(ctx, firstDeals[0], log);
    ctx.seeding = null; ctx.seeded = true;
    return;
  }
  // 늦게 갚는 한 건(용선사 C, 합성선 S-02)을 먼저 선지급해 두고, 만기+유예가 지나는 동안 나머지를 넣는다
  await drive(ctx, firstDeals[1], log);
  const spd = ctx.secondsPerDay;
  const late: NoteSpec = { permitNo: P(110), supplier: 'supplierA', vessel: 'S-02', debtor: 'C', faceUsd: 6_000, dueDays: 7, recipient: 'charterer', invoiceNo: 'A-2026-0110', target: 'advanced', deliveryAgo: Math.max(2, 7 * spd - 15) };
  await drive(ctx, late, log);
  await alertSeedStart(ctx, log); // 입항 경보 예시(합성선 S-07): 첫 거래와 곧 만기가 되는 선지급 한 건(seedAlert.ts)
  for (const fd of [firstDeals[0], firstDeals[2], firstDeals[3], firstDeals[4]]) await drive(ctx, fd, log);
  ctx.seeding = '지난 거래';
  const history: NoteSpec[] = [8_000, 12_000, 6_500, 9_000, 15_000].map((face, i) => ({
    permitNo: P(120 + i), supplier: 'supplierA' as const, vessel: 'S-01', debtor: 'M', faceUsd: face, dueDays: 60, recipient: 'buyer' as const,
    invoiceNo: `A-2026-012${i}`, target: 'repaid' as const,
  }));
  for (const h of history) await drive(ctx, h, log);
  ctx.seeding = '지난 거래(지연)';
  await drive(ctx, { ...late, target: 'late' }, log);
  await alertSeedFinish(ctx, log); // S-07 연체 표시 → 다시 입항 확정 → ArrivalAlert(seedAlert.ts)
  ctx.seeding = '열린 채권';
  const open: NoteSpec[] = [
    { permitNo: P(130), supplier: 'supplierA', vessel: 'S-02', debtor: 'C', faceUsd: 7_200, dueDays: 120, recipient: 'buyer', invoiceNo: 'A-2026-0130', target: 'advanced' },
    { permitNo: P(131), supplier: 'supplierA', vessel: 'S-01', debtor: 'M', faceUsd: 9_800, dueDays: 60, recipient: 'buyer', invoiceNo: 'A-2026-0131', target: 'oneVerify' },
    { permitNo: P(210), supplier: 'supplierB', vessel: 'S-03', debtor: 'B', faceUsd: 3_400, dueDays: 45, recipient: 'buyer', invoiceNo: 'B-2026-0210', target: 'awaitVerify' },
  ];
  for (const o of open) await drive(ctx, o, log);
  ctx.seeding = null;
  ctx.seeded = true;
  store.setMeta('seeded', 'full');
  log('합성 자료 넣기 끝');
  await startScene(ctx, log); // 시연 장면(합성선 S-08). 실패해도 다른 합성 자료는 그대로 쓴다
}

/** 채권 하나를 목표 상태까지 몬다. 이미 된 단계는 건너뛴다 */
export async function drive(ctx: Ctx, n: NoteSpec, log: Log) {
  const { chain } = ctx;
  const v = ctx.store.vessel(vesselKeyOf(n.vessel))!;
  const pk = permitKey(n.permitNo, v.synthetic_id);
  const fp = noteFingerprint(pk, 1).toString('hex');
  const debtor = DEBTORS[n.debtor]?.name ?? n.debtor; // 키(M·B·C)가 아니면 이름 그대로(seedAlert.ts)
  let s = await chain.snapshot(0);
  let note = s.notes.get(fp);
  if (!note) {
    const pr = await createPermit(ctx, n.supplier, {
      permitNo: n.permitNo, bizRegNo: n.supplier === 'supplierA' ? '000-00-00011(합성)' : '000-00-00022(합성)', entryNo: `2026-SYN-${n.vessel}`,
      vesselName: v.name, vesselId: v.synthetic_id, nationality: v.flag, totalUsd: n.faceUsd,
      master: { title: '선장', name: `MASTER ${n.vessel}(합성)`, receivedAt: s.now, stamp: true }, maskConfirmed: true,
    });
    if (!pr.ok) throw new Error(`시연 자료: 허가서 저장 실패 ${pr.error.code}`);
    const deliveryTs = n.deliveryAgo ? s.now - n.deliveryAgo : undefined;
    await mustTx(registerNote(ctx, n.supplier, {
      permitKey: pk.toString('hex'), line: 1, debtorName: debtor, faceUsd: n.faceUsd, dueDays: n.dueDays, recipient: n.recipient, invoiceNo: n.invoiceNo, deliveryTs,
    }), `등록 ${n.permitNo}`);
    s = await chain.snapshot(0);
    note = s.notes.get(fp)!;
  }
  if (note.status === ST.REGISTERED && note.receiptHash.every((b) => b === 0)) {
    const sha = createHash('sha256').update(`합성 인수증 ${n.permitNo}`).digest('hex');
    await mustTx(attachFile(ctx, n.supplier, fp, { kind: 'receipt', name: `인수증 ${n.permitNo}(합성).jpg`, sha256: sha }), `인수증 ${n.permitNo}`);
  }
  if (n.target === 'awaitVerify') return;
  const step = async () => { s = await chain.snapshot(0); note = s.notes.get(fp)!; };
  await step();
  // 7회차 추가 설정 debtor_key_by_financier: 업체는 발주 회사 이름만 냈다. 대조 서명 전에 매입 금융회사가 지문을 넣는다(G-013)
  if (s.config!.debtorKeyByFinancier && note!.status === ST.REGISTERED && note!.docVotes === 0 && note!.debtorKey.every((b) => b === 0)) {
    await mustTx(noteAction(ctx, 'att1', fp, 'debtor-key'), `발주 회사 지문 ${n.permitNo}`);
    await step();
  }
  if (note!.status === ST.REGISTERED && !(note!.docVotes & 0b010)) await mustTx(noteAction(ctx, 'att1', fp, 'verify', { review: { ...SEED_REVIEW, permitNo: n.permitNo, vesselId: v.synthetic_id } }), `대조 1 ${n.permitNo}`);
  if (n.target === 'oneVerify') return;
  await step();
  if (note!.status === ST.REGISTERED && !(note!.docVotes & 0b100)) await mustTx(noteAction(ctx, 'att2', fp, 'verify', { review: { ...SEED_REVIEW, permitNo: n.permitNo, vesselId: v.synthetic_id } }), `대조 2 ${n.permitNo}`);
  await step();
  if (n.target === 'firstDeal') {
    if (note!.status === ST.REGISTERED) await mustTx(noteAction(ctx, n.supplier, fp, 'payment'), `수금 신고 ${n.permitNo}`);
    await step();
    if (note!.status === ST.REPAID && !(note!.paidVotes & 0b010)) await mustTx(noteAction(ctx, 'att1', fp, 'attest-paid'), `입금 확인 1 ${n.permitNo}`);
    await step();
    if (note!.status === ST.REPAID && !(note!.paidVotes & 0b100)) await mustTx(noteAction(ctx, 'att2', fp, 'attest-paid'), `입금 확인 2 ${n.permitNo}`);
    return;
  }
  if (note!.status === ST.REGISTERED && note!.evidence !== EVIDENCE.NONE) await mustTx(noteAction(ctx, 'admin', fp, 'advance'), `선지급 ${n.permitNo}`);
  if (n.target === 'advanced') return;
  await step();
  if (note!.status === ST.ADVANCED || note!.status === ST.OVERDUE) {
    if (n.target === 'late') {
      const c = s.config!;
      const t = Number(note!.dueTs) + c.grace;
      log(`지연 상환을 만들려고 체인 시각이 만기+유예를 넘기를 기다린다(${Math.max(0, t - s.now)}초)`);
      await chain.waitUntil(t + 1);
    }
    const left = Number(note!.face - note!.repaid) / 1e6;
    await mustTx(noteAction(ctx, 'admin', fp, 'repay', { amountUsd: left, ref: `SYN-BANK|${n.permitNo}` }), `상환 ${n.permitNo}`);
  }
}

function audit(ctx: Ctx, role: string, action: string, label: string) {
  ctx.store.audit({ ts: Math.floor(Date.now() / 1000), fp: null, subject: 'config', role, action, label, tx: null, ok: 1, error: null });
}

async function must(p: Promise<{ ok: boolean; error?: { code: string; message: string; logs?: string[] } }> | { ok: boolean }, what: string) {
  const r = (await p) as { ok: boolean; error?: { code: string; message: string; logs?: string[] } };
  if (!r.ok) throw new Error(`시연 준비 실패(${what}): ${r.error?.code} ${r.error?.message}\n${(r.error?.logs ?? []).slice(-8).join('\n')}`);
  return r;
}
const mustTx = must;
export { CONFIG };
