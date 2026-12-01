// 항적 전체 흐름을 실제 검증기에서 돌린다.
//
//   node flow.mjs [RPC 주소]        기본값 http://127.0.0.1:8899
//
// 프로그램은 미리 배포돼 있어야 한다. 시간을 건너뛸 수 없으므로 기간 설정을 초 단위로 짧게 잡는다
// (만기 25초, 유예 5초, 상각 15초). 실행 기록은 runs/ 아래 JSON으로 남는다.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  TOKEN_2022_PROGRAM_ID, createMint, createAccount, mintTo, getAccount, getMint,
} from '@solana/spl-token';

const HERE = dirname(fileURLToPath(import.meta.url));
const RPC = process.argv[2] ?? 'http://127.0.0.1:8899';
const PROGRAM_ID = new PublicKey('BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t');
const TOKEN = TOKEN_2022_PROGRAM_ID;
const USDC = 1_000_000n;
const conn = new Connection(RPC, 'confirmed');

// ───────────── 인코딩 ─────────────
const disc = (name) => createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
const u8 = (v) => Buffer.from([v]);
const bool = (v) => u8(v ? 1 : 0);
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const pk = (k) => k.toBuffer();
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const imoSeed = (imo) => u32(imo);

const CONFIG = pda(Buffer.from('config'));
const VAULT = pda(Buffer.from('vault'));
const RESERVE = pda(Buffer.from('reserve'));
const FEE = pda(Buffer.from('fee'));
const SHARE = pda(Buffer.from('share'));
const memberPda = (w) => pda(Buffer.from('member'), pk(w));
const vesselPda = (imo) => pda(Buffer.from('vessel'), imoSeed(imo));
const callPda = (imo, arrival) => pda(Buffer.from('call'), imoSeed(imo), i64(arrival));
const notePda = (fp) => pda(Buffer.from('note'), fp);

const acc = (pubkey, w = false, s = false) => ({ pubkey, isWritable: w, isSigner: s });
const ix = (name, keys, ...data) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([disc(name), ...data]) });

// ───────────── 실행 기록 ─────────────
const record = { rpc: RPC, program: PROGRAM_ID.toBase58(), startedAt: new Date().toISOString(), steps: [], checks: [] };
let stepNo = 0;

async function send(label, ixs, signers, { expectError } = {}) {
  const tx = new Transaction().add(...ixs);
  stepNo += 1;
  try {
    const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
    if (expectError) throw new Error(`"${label}"은 거절돼야 하는데 통과했다`);
    record.steps.push({ n: stepNo, label, ok: true, signature: sig });
    console.log(`  ✓ ${label}`);
    return sig;
  } catch (e) {
    if (!expectError) { console.error(`  ✗ ${label}\n`, e.logs?.join('\n') ?? e); throw e; }
    const logs = e.logs ?? e.transactionLogs ?? [];
    const text = `${e.message}\n${logs.join('\n')}`;
    const m = text.match(/Error Code: (\w+)/) ?? text.match(/custom program error: (0x[0-9a-f]+)/);
    const got = m ? m[1] : '알 수 없음';
    if (!text.includes(expectError)) throw new Error(`"${label}"의 거절 사유가 다르다: 기대 ${expectError}, 실제 ${got}\n${text}`);
    record.steps.push({ n: stepNo, label, ok: true, rejected: expectError });
    console.log(`  ✓ ${label} → 거절됨(${expectError})`);
    return null;
  }
}

function check(label, actual, expected) {
  const ok = String(actual) === String(expected);
  record.checks.push({ label, actual: String(actual), expected: String(expected), ok });
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${actual}${ok ? '' : ` (기대 ${expected})`}`);
  if (!ok) throw new Error(`확인 실패: ${label}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function chainNow() {
  const slot = await conn.getSlot('confirmed');
  return (await conn.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
}
async function waitUntil(ts, why) {
  process.stdout.write(`  … ${why}`);
  while ((await chainNow()) <= ts) { process.stdout.write('.'); await sleep(1500); }
  console.log();
}
const bal = async (a) => (await getAccount(conn, a, 'confirmed', TOKEN)).amount;

async function readVessel(imo) {
  const d = (await conn.getAccountInfo(vesselPda(imo), 'confirmed')).data;
  return {
    imo: d.readUInt32LE(8), sanctionListed: d[12] === 1, onTime: d.readUInt32LE(54), late: d.readUInt32LE(58),
    shortPaid: d.readUInt32LE(62), overdueOpen: d.readUInt32LE(66), defaults: d.readUInt32LE(70),
    outstanding: d.readBigUInt64LE(82), noteCount: d.readUInt32LE(98), score: d.readUInt16LE(102),
  };
}
async function readNote(fp) {
  const d = (await conn.getAccountInfo(notePda(fp), 'confirmed')).data;
  return { face: d.readBigUInt64LE(108), evidence: d[196], status: d[197], advance: d.readBigUInt64LE(199), feeBps: d.readUInt16LE(207), repaid: d.readBigUInt64LE(209) };
}
async function readCall(imo, arrival) {
  const d = (await conn.getAccountInfo(callPda(imo, arrival), 'confirmed')).data;
  return { arrivalVotes: d[20], overdueAtArrival: d.readUInt32LE(62), outstandingAtArrival: d.readBigUInt64LE(66) };
}
async function readConfig() {
  const d = (await conn.getAccountInfo(CONFIG, 'confirmed')).data;
  return { outstandingPrincipal: d.readBigUInt64LE(338), seniorLossTotal: d.readBigUInt64LE(346), noteCount: d.readBigUInt64LE(354) };
}

// ───────────── 명령 ─────────────
const I = {
  initialize: (admin, mint, attestors, p) => ix('initialize',
    [acc(admin, true, true), acc(CONFIG, true), acc(mint), acc(SystemProgram.programId)],
    ...attestors.map(pk), u8(2), Buffer.from('KRPUS'),
    u32(p.minTenor), u32(p.maxTenor), u32(p.grace), u32(p.writeoff), u32(p.screeningMaxAge), u32(p.maxStay), u32(p.registerWindow),
    u16(p.protocolFeeShareBps), u16(p.reserveBps), u16(p.vesselCapBps), u16(p.docOnlyHaircutBps)),
  initPool: (admin, mint) => ix('init_pool',
    [acc(admin, true, true), acc(CONFIG, true), acc(mint), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(SHARE, true),
      acc(TOKEN), acc(TOKEN), acc(SystemProgram.programId)]),
  registerMember: (admin, wallet, role) => ix('register_member',
    [acc(admin, true, true), acc(CONFIG), acc(memberPda(wallet), true), acc(SystemProgram.programId)],
    pk(wallet), u8(role), Buffer.alloc(32, 7)),
  setInvestorApproved: (admin, owner, share, approved) => ix('set_investor_approved',
    [acc(admin, false, true), acc(CONFIG), acc(memberPda(owner)), acc(SHARE), acc(share, true), acc(TOKEN)], bool(approved)),
  openVessel: (payer, imo) => ix('open_vessel',
    [acc(payer, true, true), acc(vesselPda(imo), true), acc(SystemProgram.programId)], u32(imo)),
  attestScreening: (att, imo, listed, listHash, asOf) => ix('attest_screening',
    [acc(att, false, true), acc(CONFIG), acc(vesselPda(imo), true)], bool(listed), listHash, i64(asOf)),
  attestPortCall: (att, imo, arrival) => ix('attest_port_call',
    [acc(att, true, true), acc(CONFIG), acc(vesselPda(imo)), acc(callPda(imo, arrival), true), acc(SystemProgram.programId)],
    u32(imo), i64(arrival)),
  enrollMasterKey: (att, imo, arrival, master) => ix('enroll_master_key',
    [acc(att, false, true), acc(CONFIG), acc(callPda(imo, arrival), true)], pk(master)),
  registerNote: (sup, imo, arrival, fp, face, delivery, due) => ix('register_note',
    [acc(sup, true, true), acc(memberPda(sup)), acc(CONFIG, true), acc(vesselPda(imo), true), acc(callPda(imo, arrival)), acc(notePda(fp), true), acc(SystemProgram.programId)],
    fp, u64(face), i64(delivery), i64(due), Buffer.alloc(32, 3)),
  countersign: (master, imo, arrival, fp) => ix('countersign_note',
    [acc(master, false, true), acc(CONFIG), acc(callPda(imo, arrival)), acc(notePda(fp), true)]),
  attachReceipt: (sup, fp) => ix('attach_receipt', [acc(sup, false, true), acc(notePda(fp), true)], Buffer.alloc(32, 5)),
  markOverdue: (imo, fp) => ix('mark_overdue', [acc(CONFIG), acc(vesselPda(imo), true), acc(notePda(fp), true)]),
  pool: (name, inv, mint, invToken, invShare, amount) => ix(name,
    [acc(inv, false, true), acc(memberPda(inv)), acc(CONFIG), acc(mint), acc(SHARE, true), acc(VAULT, true), acc(invToken, true), acc(invShare, true), acc(TOKEN), acc(TOKEN)],
    u64(amount)),
  advance: (sup, imo, fp, mint, supToken) => ix('advance',
    [acc(sup, false, true), acc(memberPda(sup)), acc(CONFIG, true), acc(vesselPda(imo), true), acc(notePda(fp), true), acc(mint), acc(VAULT, true), acc(supToken, true), acc(TOKEN)]),
  repay: (payer, imo, fp, mint, payerToken, supToken, amount) => ix('repay_note',
    [acc(payer, false, true), acc(CONFIG, true), acc(vesselPda(imo), true), acc(notePda(fp), true), acc(mint), acc(payerToken, true), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(supToken, true), acc(TOKEN)],
    u64(amount)),
  writeOff: (imo, fp, mint) => ix('write_off',
    [acc(CONFIG, true), acc(vesselPda(imo), true), acc(notePda(fp), true), acc(mint), acc(VAULT, true), acc(RESERVE, true), acc(TOKEN)]),
};

// ───────────── 시나리오 ─────────────
const GOOD = 9074729;   // 제때 갚는 배
const LISTED = 9321483; // 제재 명단에 오른 배
const BAD = 9000015;    // 갚지 않는 배
const fp = (n) => Buffer.alloc(32, n);
const LIST_HASH = createHash('sha256').update('demo sanctions list 2026-12-02').digest();
const P = { minTenor: 20, maxTenor: 3600, grace: 5, writeoff: 15, screeningMaxAge: 3600, maxStay: 3600, registerWindow: 3600,
  protocolFeeShareBps: 3000, reserveBps: 100, vesselCapBps: 3000, docOnlyHaircutBps: 1000 };

async function main() {
  console.log(`항적 전체 흐름 @ ${RPC}`);
  const info = await conn.getAccountInfo(PROGRAM_ID);
  if (!info?.executable) throw new Error('프로그램이 배포돼 있지 않다');

  const payer = Keypair.generate();
  const [admin, a0, a1, a2, investor, supplier, owner, master, stranger] = Array.from({ length: 9 }, () => Keypair.generate());
  const fund = async (kp, sol) => {
    const sig = await conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, 'confirmed');
  };
  console.log('\n[0] 준비');
  await fund(payer, 20);
  await send('참여자 지갑에 수수료용 SOL 배분', [admin, a0, a1, a2, investor, supplier, owner, master, stranger].map((k) =>
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: k.publicKey, lamports: 1 * LAMPORTS_PER_SOL })), [payer]);

  const mint = await createMint(conn, payer, admin.publicKey, null, 6, undefined, { commitment: 'confirmed' }, TOKEN);
  const tokenAcc = (ownerKp, m = mint) => createAccount(conn, payer, m, ownerKp.publicKey, Keypair.generate(), { commitment: 'confirmed' }, TOKEN);
  const give = (to, amount) => mintTo(conn, payer, mint, to, admin, amount, [], { commitment: 'confirmed' }, TOKEN);
  record.accounts = { mint: mint.toBase58(), config: CONFIG.toBase58(), vault: VAULT.toBase58(), reserve: RESERVE.toBase58(), fee: FEE.toBase58(), shareMint: SHARE.toBase58() };

  console.log('\n[1] 풀 만들기');
  await send('설정: 검증자 3곳 중 2곳 합의, 선박 한도 30%', [I.initialize(admin.publicKey, mint, [a0, a1, a2].map((k) => k.publicKey), P)], [admin]);
  await send('금고 3개와 선순위 지분 토큰(Token-2022, 기본 동결)', [I.initPool(admin.publicKey, mint)], [admin]);
  await send('회원 등록: 투자자, 공급업체', [I.registerMember(admin.publicKey, investor.publicKey, 2), I.registerMember(admin.publicKey, supplier.publicKey, 1)], [admin]);
  const invToken = await tokenAcc(investor);
  const invShare = await tokenAcc(investor, SHARE);
  const supToken = await tokenAcc(supplier);
  const ownerToken = await tokenAcc(owner);
  await give(invToken, 100_000n * USDC);
  await give(ownerToken, 50_000n * USDC);

  await send('승인 전 예치 시도', [I.pool('deposit', investor.publicKey, mint, invToken, invShare, 100_000n * USDC)], [investor], { expectError: '0x11' });
  await send('투자자 지분 계좌 승인(동결 해제)', [I.setInvestorApproved(admin.publicKey, investor.publicKey, invShare, true)], [admin]);
  await send('선순위 예치 100,000', [I.pool('deposit', investor.publicKey, mint, invToken, invShare, 100_000n * USDC)], [investor]);
  await give(RESERVE, 10_000n * USDC);
  console.log('  ✓ 후순위 선납 10,000 (준비금 금고)');
  check('금고 잔액', await bal(VAULT), 100_000n * USDC);
  check('선순위 지분', await bal(invShare), 100_000n * USDC);

  console.log('\n[2] 제때 갚는 배');
  let now = await chainNow();
  const arr1 = now - 60;
  await send('선박 계정 열기', [I.openVessel(payer.publicKey, GOOD)], [payer]);
  const asOf1 = now - 5; // 두 검증자는 같은 명단·같은 기준 시각에 서명해야 표가 합쳐진다
  await send('제재 심사: 검증자 1', [I.attestScreening(a0.publicKey, GOOD, false, LIST_HASH, asOf1)], [a0]);
  await send('입항 증명: 검증자 1', [I.attestPortCall(a0.publicKey, GOOD, arr1)], [a0]);
  now = await chainNow();
  await send('검증자 한 곳만 서명한 상태에서 등록 시도', [I.registerNote(supplier.publicKey, GOOD, arr1, fp(1), 10_000n * USDC, now - 3, now + 25)], [supplier], { expectError: 'ScreeningStale' });
  await send('제재 심사: 검증자 2', [I.attestScreening(a1.publicKey, GOOD, false, LIST_HASH, asOf1)], [a1]);
  await send('입항 증명: 검증자 2', [I.attestPortCall(a1.publicKey, GOOD, arr1)], [a1]);
  await send('선장 서명 키 등록', [I.enrollMasterKey(a0.publicKey, GOOD, arr1, master.publicKey)], [a0]);
  now = await chainNow();
  const due1 = now + 25;
  await send('채권 등록: 액면 10,000, 만기 25초', [I.registerNote(supplier.publicKey, GOOD, arr1, fp(1), 10_000n * USDC, now - 3, due1)], [supplier]);
  await send('같은 지문으로 다시 등록 시도', [I.registerNote(supplier.publicKey, GOOD, arr1, fp(1), 10_000n * USDC, now - 3, due1)], [supplier], { expectError: 'already in use' });
  await send('증빙 없이 선지급 시도', [I.advance(supplier.publicKey, GOOD, fp(1), mint, supToken)], [supplier], { expectError: 'NoEvidence' });
  await send('가짜 선장 키로 서명 시도', [I.countersign(stranger.publicKey, GOOD, arr1, fp(1))], [stranger], { expectError: 'BadMasterKey' });
  await send('선장 서명(정박 중)', [I.countersign(master.publicKey, GOOD, arr1, fp(1))], [master]);
  await send('선지급', [I.advance(supplier.publicKey, GOOD, fp(1), mint, supToken)], [supplier]);
  check('공급업체가 받은 선지급(85%)', await bal(supToken), 8_500n * USDC);
  await send('선주가 만기 전에 전액 상환', [I.repay(owner.publicKey, GOOD, fp(1), mint, ownerToken, supToken, 10_000n * USDC)], [owner]);
  check('공급업체 합계(8,500 + 1,220)', await bal(supToken), 9_720n * USDC);
  check('수수료 금고(운영 몫 54)', await bal(FEE), 54n * USDC);
  check('준비금(선납 10,000 + 적립 100)', await bal(RESERVE), 10_100n * USDC);
  check('금고(원금 + 선순위 수익 126)', await bal(VAULT), 100_126n * USDC);
  let v = await readVessel(GOOD);
  check('선박 이력: 정상 상환 1건, 점수', `${v.onTime}건 ${v.score}점`, '1건 540점');

  console.log('\n[3] 제재 명단에 오른 배');
  now = await chainNow();
  const arr2 = now - 60;
  await send('선박 계정 열기', [I.openVessel(payer.publicKey, LISTED)], [payer]);
  await send('제재 심사: 두 검증자 모두 "명단에 있음"', [I.attestScreening(a0.publicKey, LISTED, true, LIST_HASH, now - 5), I.attestScreening(a2.publicKey, LISTED, true, LIST_HASH, now - 5)], [a0, a2]);
  await send('입항 증명 2곳', [I.attestPortCall(a0.publicKey, LISTED, arr2), I.attestPortCall(a1.publicKey, LISTED, arr2)], [a0, a1]);
  now = await chainNow();
  await send('제재 선박 채권 등록 시도', [I.registerNote(supplier.publicKey, LISTED, arr2, fp(2), 5_000n * USDC, now - 3, now + 25)], [supplier], { expectError: 'VesselSanctioned' });

  console.log('\n[4] 갚지 않는 배');
  now = await chainNow();
  const arr3 = now - 60;
  await send('선박 계정 열기', [I.openVessel(payer.publicKey, BAD)], [payer]);
  await send('제재 심사 2곳', [I.attestScreening(a0.publicKey, BAD, false, LIST_HASH, now - 5), I.attestScreening(a1.publicKey, BAD, false, LIST_HASH, now - 5)], [a0, a1]);
  await send('입항 증명 2곳', [I.attestPortCall(a1.publicKey, BAD, arr3), I.attestPortCall(a2.publicKey, BAD, arr3)], [a1, a2]);
  now = await chainNow();
  const due3 = now + 22;
  await send('채권 등록: 액면 20,000', [I.registerNote(supplier.publicKey, BAD, arr3, fp(3), 20_000n * USDC, now - 3, due3)], [supplier]);
  await send('직인된 인수증 해시 첨부(선장 서명 없음)', [I.attachReceipt(supplier.publicKey, fp(3))], [supplier]);
  await send('선지급', [I.advance(supplier.publicKey, BAD, fp(3), mint, supToken)], [supplier]);
  check('서류만 있을 때 선지급(75%)', (await readNote(fp(3))).advance, 15_000n * USDC);
  await send('만기 전 연체 표시 시도', [I.markOverdue(BAD, fp(3))], [payer], { expectError: 'NotYetDue' });
  await waitUntil(due3 + P.grace, '만기와 유예가 지나기를 기다린다');
  await send('연체 표시(누구나 호출 가능)', [I.markOverdue(BAD, fp(3))], [payer]);
  v = await readVessel(BAD);
  check('선박 이력: 미결 연체, 점수', `${v.overdueOpen}건 ${v.score}점`, '1건 350점');

  now = await chainNow();
  const arr3b = now - 2;
  await send('그 배가 다시 입항: 검증자 1', [I.attestPortCall(a0.publicKey, BAD, arr3b)], [a0]);
  check('한 곳만 서명하면 경보 없음', (await readCall(BAD, arr3b)).overdueAtArrival, 0);
  await send('그 배가 다시 입항: 검증자 2', [I.attestPortCall(a1.publicKey, BAD, arr3b)], [a1]);
  const call = await readCall(BAD, arr3b);
  check('입항 확정 순간의 경보: 연체 건수', call.overdueAtArrival, 1);
  check('입항 확정 순간의 경보: 미상환 원금', call.outstandingAtArrival, 15_000n * USDC);

  await waitUntil(due3 + P.writeoff, '상각 기한이 지나기를 기다린다');
  await send('상각(누구나 호출 가능)', [I.writeOff(BAD, fp(3), mint)], [payer]);
  check('준비금이 먼저 손실을 받는다(10,100 → 0)', await bal(RESERVE), 0n);
  check('나머지 4,900은 선순위 손실', (await readConfig()).seniorLossTotal, 4_900n * USDC);
  v = await readVessel(BAD);
  check('선박 이력: 부도 1건, 점수', `${v.defaults}건 ${v.score}점`, '1건 200점');

  now = await chainNow();
  await send('부도 선박 재심사 2곳', [I.attestScreening(a0.publicKey, BAD, false, LIST_HASH, now - 1), I.attestScreening(a1.publicKey, BAD, false, LIST_HASH, now - 1)], [a0, a1]);
  now = await chainNow();
  await send('부도 선박의 새 채권 등록(이력 기록은 허용)', [I.registerNote(supplier.publicKey, BAD, arr3b, fp(4), 5_000n * USDC, now - 1, now + 25), I.attachReceipt(supplier.publicKey, fp(4))], [supplier]);
  await send('부도 선박에 대한 선지급 시도', [I.advance(supplier.publicKey, BAD, fp(4), mint, supToken)], [supplier], { expectError: 'VesselNotEligible' });

  console.log('\n[5] 투자자 인출');
  const shares = await bal(invShare);
  await send('지분 전량 소각', [I.pool('withdraw', investor.publicKey, mint, invToken, invShare, shares)], [investor]);
  check('투자자 회수액(100,000 + 126 − 4,900)', await bal(invToken), 95_226n * USDC);
  check('지분 토큰 총량', (await getMint(conn, SHARE, 'confirmed', TOKEN)).supply, 0n);
  check('금고 잔액', await bal(VAULT), 0n);

  record.finishedAt = new Date().toISOString();
  record.summary = { transactions: record.steps.length, rejected: record.steps.filter((s) => s.rejected).length, checks: record.checks.length };
  const dir = join(HERE, '..', 'runs');
  mkdirSync(dir, { recursive: true });
  const name = `${RPC.includes('devnet') ? 'devnet' : 'local'}-${record.startedAt.replace(/[:.]/g, '-')}.json`;
  writeFileSync(join(dir, name), JSON.stringify(record, null, 2));
  console.log(`\n완료: 트랜잭션 ${record.summary.transactions}건(그중 의도한 거절 ${record.summary.rejected}건), 확인 ${record.summary.checks}개 모두 일치`);
  console.log(`기록: runs/${name}`);
}

main().catch((e) => { console.error('\n실패:', e.message ?? e); process.exit(1); });
