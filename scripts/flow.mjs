// 알제 전체 흐름을 실제 검증기에서 돌린다.
//
//   node flow.mjs [RPC 주소]        기본값 http://127.0.0.1:8899
//
// 로컬 검증기에서는 SOL을 스스로 받는다. 그 밖의 클러스터(개발망 등)에서는 수도꼭지가 닫혀 있으므로
// PAYER_KEYPAIR=<SOL이 든 키 파일>을 줘야 한다. 전체 흐름에 약 0.75 SOL이 든다.
// 설정 계정은 프로그램당 하나라서, 처음 실행 때 만든 관리자·검증자 키와 시험용 달러 민트를
// runs/state-<클러스터>.json에 저장해 두고 다음 실행에서 다시 쓴다(이 파일은 저장소에 넣지 않는다).
// 합성 선박 식별자와 채권 지문은 실행마다 새로 뽑으므로 몇 번이든 다시 돌릴 수 있다.
//
// 시간을 건너뛸 수 없으므로 기간 설정을 초 단위로 짧게 잡는다(만기 25초, 유예 5초, 입금 반영 기간 8초, 상각 15초).
// 실행 기록은 runs/ 아래 JSON으로 남는다.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  TOKEN_2022_PROGRAM_ID, createMint, createAccount, createAssociatedTokenAccount, mintTo, getAccount, getMint,
} from '@solana/spl-token';

const HERE = dirname(fileURLToPath(import.meta.url));
const RPC = process.argv[2] ?? 'http://127.0.0.1:8899';
const PROGRAM_ID = new PublicKey('BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t');
const TOKEN = TOKEN_2022_PROGRAM_ID;
const USDC = 1_000_000n;
const conn = new Connection(RPC, 'confirmed');
const LOCAL = /127\.0\.0\.1|localhost/.test(RPC);
const CLUSTER = LOCAL ? 'local' : RPC.includes('devnet') ? 'devnet' : 'other';
const RUNS = join(HERE, '..', 'runs');
const STATE_FILE = join(RUNS, `state-${CLUSTER}.json`);
const loadKey = (path) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))));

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

// 선박 지문: 체인에는 IMO가 아니라 HMAC만 올라간다(tools/fingerprint.py --vessel과 같은 방식).
const MEMBER_KEY = Buffer.from('68616e676a656f6b2d64656d6f2d6d656d6265722d6b6579', 'hex') /* 시연용 고정 키. 기록된 실행과 같은 바이트 */;
const vesselKey = (imo) => createHmac('sha256', MEMBER_KEY).update(`VESSEL|${imo}`).digest();

const CONFIG = pda(Buffer.from('config'));
// 이 프로그램의 프로그램 데이터 계정(업그레이드 로더의 PDA). 초기화는 그 업그레이드 권한자만 한다(G-015)
const PROGRAM_DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0];
const VAULT = pda(Buffer.from('vault'));
const RESERVE = pda(Buffer.from('reserve'));
const FEE = pda(Buffer.from('fee'));
const SHARE = pda(Buffer.from('share'));
const memberPda = (w) => pda(Buffer.from('member'), pk(w));
const sresPda = (w) => pda(Buffer.from('sres'), pk(w));
const groupPda = (g) => pda(Buffer.from('group'), g);
const juniorPda = (w) => pda(Buffer.from('junior'), pk(w));
const permitPda = (k) => pda(Buffer.from('permit'), k);
// 공급업체–채무자 쌍의 거래 기록(첫 거래는 기록만 하는 규칙)
const pairPda = (w, g) => pda(Buffer.from('pair'), pk(w), g);
// 허가 지문: 등록부 비밀키로 만든 HMAC(tools/fingerprint.py의 permit_key와 같은 방식). 시연용 키다.
// 실제로는 매입 금융회사가 원본 허가서의 허가번호와 IMO로 계산해 업체에 건네거나, 업체가 낸 값을 다시 계산해 대조한다.
const REGISTRY_KEY = Buffer.from('68616e676a656f6b2d64656d6f2d72656769737472792d6b6579', 'hex') /* 시연용 고정 키. 기록된 실행과 같은 바이트 */;
const permitKey = (permitNo, imo) => createHmac('sha256', REGISTRY_KEY).update(`${permitNo.toUpperCase().replace(/[^0-9A-Z]/g, '')}|${imo}`).digest();
// 채권 지문 = sha256(허가 지문 ‖ 줄 번호). 프로그램이 같은 값을 다시 계산해 대조한다.
const noteFingerprint = (permit, line) => createHash('sha256').update(Buffer.concat([permit, u16(line)])).digest();
// 채무자 그룹 지문: 관리회사·실소유 회사 번호의 HMAC. 체인에는 이 값만 올라간다.
const groupKey = (companyNo) => createHmac('sha256', MEMBER_KEY).update(`GROUP|${companyNo}`).digest();
const NO_GROUP = Buffer.alloc(32);
const vesselPda = (vk) => pda(Buffer.from('vessel'), vk);
const callPda = (vk, arrival) => pda(Buffer.from('call'), vk, i64(arrival));
const notePda = (fp) => pda(Buffer.from('note'), fp);

const acc = (pubkey, w = false, s = false) => ({ pubkey, isWritable: w, isSigner: s });
const ix = (name, keys, ...data) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([disc(name), ...data]) });

// ───────────── 계정 해독 ─────────────
const SCHEMAS = {
  config: [['admin', 'pk'], ['attestors', 'pk3'], ['threshold', 'u8'], ['portCode', 'b5'], ['mint', 'pk'], ['shareMint', 'pk'],
    ['vault', 'pk'], ['reserveVault', 'pk'], ['feeVault', 'pk'],
    ['minTenor', 'u32'], ['maxTenor', 'u32'], ['grace', 'u32'], ['writeoff', 'u32'], ['screeningMaxAge', 'u32'], ['maxStay', 'u32'], ['registerWindow', 'u32'],
    ['protocolFeeShareBps', 'u16'], ['reserveBps', 'u16'], ['vesselCapBps', 'u16'], ['docOnlyHaircutBps', 'u16'], ['flagHaircutBps', 'u16'],
    ['ownerHaircutBps', 'u16'], ['minCallsForAdvance', 'u16'], ['supplierHoldBps', 'u16'],
    ['supplierCapBps', 'u16'], ['recurrenceWindow', 'u32'], ['minCallGap', 'u32'], ['feePeriod', 'u32'], ['groupCapBps', 'u16'], ['juniorMinBps', 'u16'], ['unknownDebtorHaircutBps', 'u16'],
    ['minPaidDealsBeforeAdvance', 'u16'], ['portAttestorMask', 'u8'], ['feeTierBps', 'u16x4'], ['requireConfirmedDebtor', 'bool'],
    ['bankChargeMax', 'u64'], ['postingLag', 'u32'],
    ['outstandingPrincipal', 'u64'], ['seniorLossTotal', 'u64'], ['noteCount', 'u64'], ['supplierReserveTotal', 'u64'], ['bump', 'u8'],
    ['poolCash', 'u64'], ['impairedPrincipal', 'u64'], ['paused', 'bool'], ['pendingAdmin', 'pk'], ['juniorSharesTotal', 'u64'], ['juniorCash', 'u64'],
    ['backdatedRepayments', 'u64']],
  vessel: [['vkey', 'b32'], ['sanctionListed', 'bool'], ['listHash', 'b32'], ['screenedAsOf', 'i64'], ['screenVotes', 'u8'], ['flagTier', 'u8'],
    ['callsConfirmed', 'u32'], ['onTime', 'u32'], ['late', 'u32'], ['shortPaid', 'u32'], ['overdueOpen', 'u32'], ['defaults', 'u32'],
    ['disputesOpen', 'u32'], ['totalDaysLate', 'u32'], ['outstanding', 'u64'], ['lifetimeFace', 'u64'], ['noteCount', 'u32'], ['score', 'u16'], ['bump', 'u8'],
    ['reportedPaid', 'u32'], ['reportedLate', 'u32'], ['recentArrivals', 'i64x4'], ['groupKey', 'b32'], ['confirmedGroup', 'b32'], ['groupSince', 'i64']],
  call: [['vkey', 'b32'], ['arrival', 'i64'], ['arrivalVotes', 'u8'], ['departure', 'i64'], ['departureVotes', 'u8'], ['masterKey', 'pk'],
    ['overdueAtArrival', 'u32'], ['outstandingAtArrival', 'u64'], ['bump', 'u8'], ['masterVotes', 'u8']],
  note: [['fingerprint', 'b32'], ['supplier', 'pk'], ['vesselKey', 'b32'], ['portCall', 'pk'], ['face', 'u64'], ['deliveryTs', 'i64'], ['dueTs', 'i64'],
    ['docHash', 'b32'], ['receiptHash', 'b32'], ['evidence', 'u8'], ['ownerOrdered', 'bool'], ['status', 'u8'], ['prevStatus', 'u8'],
    ['advance', 'u64'], ['feeBps', 'u16'], ['repaid', 'u64'], ['settledTs', 'i64'], ['bump', 'u8'],
    ['docVotes', 'u8'], ['advancedTs', 'i64'], ['impaired', 'bool'], ['feePeriods', 'u8'], ['groupKey', 'b32'], ['disputeVotes', 'u8'],
    ['debtorKey', 'b32'], ['debtorConfirmed', 'bool'], ['permitKey', 'b32'], ['line', 'u16'], ['paidVotes', 'u8'],
    ['bankCharge', 'u64'], ['paidOn', 'i64'], ['remitRef', 'b32']],
  permit: [['permitKey', 'b32'], ['vesselKey', 'b32'], ['supplier', 'pk'], ['totalFace', 'u64'], ['allocated', 'u64'], ['lines', 'u16'], ['bump', 'u8']],
  sres: [['supplier', 'pk'], ['balance', 'u64'], ['openNotes', 'u32'], ['bump', 'u8'], ['outstanding', 'u64']],
  group: [['groupKey', 'b32'], ['outstanding', 'u64'], ['bump', 'u8'],
    ['onTime', 'u32'], ['late', 'u32'], ['shortPaid', 'u32'], ['overdueOpen', 'u32'], ['defaults', 'u32'], ['score', 'u16']],
  junior: [['owner', 'pk'], ['shares', 'u64'], ['bump', 'u8']],
  pair: [['supplier', 'pk'], ['groupKey', 'b32'], ['closedPaid', 'u32'], ['bump', 'u8']],
};
function decode(buf, name) {
  let o = 8;
  const r = {};
  for (const [field, t] of SCHEMAS[name]) {
    switch (t) {
      case 'pk': r[field] = new PublicKey(buf.subarray(o, o + 32)); o += 32; break;
      case 'pk3': r[field] = [0, 1, 2].map((i) => new PublicKey(buf.subarray(o + 32 * i, o + 32 * i + 32))); o += 96; break;
      case 'b32': r[field] = Buffer.from(buf.subarray(o, o + 32)); o += 32; break;
      case 'b5': r[field] = Buffer.from(buf.subarray(o, o + 5)); o += 5; break;
      case 'bool': r[field] = buf[o] === 1; o += 1; break;
      case 'u8': r[field] = buf[o]; o += 1; break;
      case 'u16': r[field] = buf.readUInt16LE(o); o += 2; break;
      case 'u32': r[field] = buf.readUInt32LE(o); o += 4; break;
      case 'u64': r[field] = buf.readBigUInt64LE(o); o += 8; break;
      case 'i64': r[field] = buf.readBigInt64LE(o); o += 8; break;
      case 'i64x4': r[field] = [0, 1, 2, 3].map((i) => buf.readBigInt64LE(o + 8 * i)); o += 32; break;
      case 'u16x4': r[field] = [0, 1, 2, 3].map((i) => buf.readUInt16LE(o + 2 * i)); o += 8; break;
      default: throw new Error(`알 수 없는 형식 ${t}`);
    }
  }
  return r;
}
const read = async (addr, name) => decode((await conn.getAccountInfo(addr, 'confirmed')).data, name);
const readConfig = () => read(CONFIG, 'config');
const readVessel = (vk) => read(vesselPda(vk), 'vessel');
const readNote = (fp) => read(notePda(fp), 'note');
const readCall = (vk, arrival) => read(callPda(vk, arrival), 'call');
const readSres = (w) => read(sresPda(w), 'sres');
const readGroup = (g) => read(groupPda(g), 'group');
const readJunior = (w) => read(juniorPda(w), 'junior');
const readPermit = (k) => read(permitPda(k), 'permit');
const readPair = (w, g) => read(pairPda(w, g), 'pair');

// ───────────── 실행 기록 ─────────────
const record = { rpc: RPC, cluster: CLUSTER, program: PROGRAM_ID.toBase58(), startedAt: new Date().toISOString(), steps: [], checks: [] };
let stepNo = 0;
let scene = '';
const section = (title) => { scene = title; console.log(`\n${title}`); };

async function send(label, ixs, signers, { expectError } = {}) {
  const tx = new Transaction().add(...ixs);
  stepNo += 1;
  try {
    const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
    if (expectError) throw new Error(`"${label}"은 거절돼야 하는데 통과했다`);
    record.steps.push({ n: stepNo, scene, label, ok: true, signature: sig });
    console.log(`  ✓ ${label}`);
    return sig;
  } catch (e) {
    if (!expectError) { console.error(`  ✗ ${label}\n`, e.logs?.join('\n') ?? e); throw e; }
    const logs = e.logs ?? e.transactionLogs ?? [];
    const text = `${e.message}\n${logs.join('\n')}`;
    const m = text.match(/Error Code: (\w+)/) ?? text.match(/custom program error: (0x[0-9a-f]+)/);
    const got = m ? m[1] : '알 수 없음';
    if (!text.includes(expectError)) throw new Error(`"${label}"의 거절 사유가 다르다: 기대 ${expectError}, 실제 ${got}\n${text}`);
    record.steps.push({ n: stepNo, scene, label, ok: true, rejected: expectError });
    console.log(`  ✓ ${label} → 거절됨(${expectError})`);
    return null;
  }
}

function check(label, actual, expected) {
  const ok = String(actual) === String(expected);
  record.checks.push({ scene, label, actual: String(actual), expected: String(expected), ok });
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
const min = (a, b) => (a < b ? a : b);

// ───────────── 명령 ─────────────
const I = {
  initialize: (admin, mint, attestors, p) => ix('initialize',
    [acc(admin, true, true), acc(CONFIG, true), acc(mint), acc(SystemProgram.programId), acc(PROGRAM_DATA)],
    ...attestors.map(pk), u8(2), Buffer.from('KRPUS'),
    u32(p.minTenor), u32(p.maxTenor), u32(p.grace), u32(p.writeoff), u32(p.screeningMaxAge), u32(p.maxStay), u32(p.registerWindow),
    u16(p.protocolFeeShareBps), u16(p.reserveBps), u16(p.vesselCapBps), u16(p.docOnlyHaircutBps),
    u16(p.flagHaircutBps), u16(p.ownerHaircutBps), u16(p.minCallsForAdvance), u16(p.supplierHoldBps),
    u16(p.supplierCapBps), u32(p.recurrenceWindow), u32(p.minCallGap), u32(p.feePeriod), u16(p.groupCapBps), u16(p.juniorMinBps),
    u16(p.unknownDebtorHaircutBps), u16(p.minPaidDealsBeforeAdvance), u8(p.portAttestorMask), ...p.feeTierBps.map(u16), bool(p.requireConfirmedDebtor),
    u64(p.bankChargeMax), u32(p.postingLag)),
  initPool: (admin, mint) => ix('init_pool',
    [acc(admin, true, true), acc(CONFIG, true), acc(mint), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(SHARE, true),
      acc(TOKEN), acc(TOKEN), acc(SystemProgram.programId)]),
  registerMember: (admin, wallet, role) => ix('register_member',
    [acc(admin, true, true), acc(CONFIG), acc(memberPda(wallet), true), acc(SystemProgram.programId)],
    pk(wallet), u8(role), Buffer.alloc(32, 7)),
  setInvestorApproved: (admin, owner, share, approved) => ix('set_investor_approved',
    [acc(admin, false, true), acc(CONFIG), acc(memberPda(owner)), acc(SHARE), acc(share, true), acc(TOKEN)], bool(approved)),
  openVessel: (att, vk) => ix('open_vessel',
    [acc(att, true, true), acc(CONFIG), acc(vesselPda(vk), true), acc(SystemProgram.programId)], vk),
  attestScreening: (att, vk, listed, listHash, asOf, flag, group = NO_GROUP) => ix('attest_screening',
    [acc(att, false, true), acc(CONFIG), acc(vesselPda(vk), true)], bool(listed), listHash, i64(asOf), u8(flag), group),
  attestPortCall: (att, vk, arrival) => ix('attest_port_call',
    [acc(att, true, true), acc(CONFIG), acc(vesselPda(vk), true), acc(callPda(vk, arrival), true), acc(SystemProgram.programId)],
    vk, i64(arrival)),
  enrollMasterKey: (att, vk, arrival, master) => ix('enroll_master_key',
    [acc(att, false, true), acc(CONFIG), acc(callPda(vk, arrival), true)], pk(master)),
  // debtor: 발주 회사(돈 낼 회사)의 지문. 0이면 모름. 검증자 정족수가 서류를 대조해야 채무자로 쓰인다.
  // total: 허가서의 금액합계. 주지 않으면 허가 한 건에 채권 하나(금액합계 = 액면)다.
  registerNote: (sup, vk, arrival, fp, face, delivery, due, ownerOrdered, debtor = NO_GROUP, total = face) => {
    const { permit, line } = noteRef(fp);
    return ix('register_note',
      [acc(sup, true, true), acc(memberPda(sup)), acc(CONFIG, true), acc(vesselPda(vk), true), acc(callPda(vk, arrival)),
        acc(sresPda(sup), true), acc(notePda(fp), true), acc(permitPda(permit), true), acc(SystemProgram.programId)],
      fp, permit, u16(line), u64(total), u64(face), i64(delivery), i64(due), Buffer.alloc(32, 3), bool(ownerOrdered), debtor);
  },
  countersign: (master, vk, arrival, fp) => ix('countersign_note',
    [acc(master, false, true), acc(CONFIG), acc(callPda(vk, arrival)), acc(notePda(fp), true)]),
  attachReceipt: (sup, fp) => ix('attach_receipt', [acc(sup, false, true), acc(notePda(fp), true)], Buffer.alloc(32, 5)),
  verifyDocument: (att, fp) => ix('verify_document', [acc(att, false, true), acc(CONFIG), acc(notePda(fp), true)]),
  // 금융을 쓰지 않은 채권의 은행 입금 확인(검증 키 서명). group: 수금 신고 때 정해진 공급업체–채무자 쌍의 채무자.
  // 정족수가 모여야 그 쌍의 '입금으로 닫힌 거래'가 된다. 업체 자신의 신고만으로는 세지 않는다.
  attestPaid: (att, supplier, fp, group) => ix('attest_paid', [acc(att, false, true), acc(CONFIG), acc(notePda(fp), true), acc(pairPda(supplier, group), true)]),
  // group: 이 채권의 채무자 그룹(확인된 발주 회사, 없으면 배의 확정 그룹). 공급업체–채무자 쌍 기록을 찾는 데 쓴다.
  recordPayment: (sup, vk, fp, amount, group = NO_GROUP) => ix('record_payment',
    [acc(sup, true, true), acc(CONFIG), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(sup), true),
      acc(pairPda(sup, group), true), acc(SystemProgram.programId)], u64(amount)),
  setPaused: (admin, paused) => ix('set_paused', [acc(admin, false, true), acc(CONFIG, true)], bool(paused)),
  // caller: 표시하는 사람(서명). 선지급한 채권은 입금 반영 기간 동안 관리자(매입 금융회사)만 표시한다.
  // group: 선지급한 채권이면 그 채권의 채무자 그룹(필수). 선지급하지 않은 채권은 null(빈 자리는 프로그램 주소로 채운다).
  markOverdue: (caller, vk, fp, group = null) => ix('mark_overdue',
    [acc(caller, false, true), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), group ? acc(groupPda(group), true) : acc(PROGRAM_ID)]),
  pool: (name, inv, mint, invToken, invShare, amount) => ix(name,
    [acc(inv, false, true), acc(memberPda(inv)), acc(CONFIG, true), acc(mint), acc(SHARE, true), acc(VAULT, true), acc(invToken, true), acc(invShare, true), acc(TOKEN), acc(TOKEN)],
    u64(amount)),
  // group: 확인된 발주 회사가 있으면 그 회사, 없으면 배의 확정 그룹. 다른 그룹 계정을 넣으면 거절된다.
  advance: (sup, vk, group, fp, mint, supToken) => ix('advance',
    [acc(sup, true, true), acc(memberPda(sup)), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(sup), true),
      acc(groupPda(group), true), acc(pairPda(sup, group), true), acc(mint), acc(VAULT, true), acc(RESERVE), acc(supToken, true), acc(TOKEN),
      acc(SystemProgram.programId)]),
  junior: (name, provider, mint, provToken, amount) => ix(name,
    [acc(provider, true, true), acc(memberPda(provider)), acc(CONFIG, true), acc(juniorPda(provider), true), acc(mint), acc(RESERVE, true),
      acc(provToken, true), acc(TOKEN), acc(SystemProgram.programId)], u64(amount)),
  // 상환은 관리자(매입 금융회사)만 넣는다. paidOn: 은행 입금일(선지급 시각 이후, 지금 이전). remitRef: 송금 참조의 해시(둘 다 채권 계정에 남는다).
  // bankCharge: 은행 내역에서 확인한 중계·수취 은행 수수료로 빠진 부족분. 허용폭 안이고 액면을 채우는 마지막 입금에만 적는다
  repay: (payer, supplier, vk, fp, mint, payerToken, supToken, amount, group, paidOn, remitRef, bankCharge = 0n) => ix('repay_note',
    [acc(payer, false, true), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(supplier), true), acc(groupPda(group), true),
      acc(pairPda(supplier, group), true), acc(mint), acc(payerToken, true), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(supToken, true), acc(TOKEN)],
    u64(amount), i64(paidOn), remitRef, u64(bankCharge)),
  // 선지급 전 채권의 취소(관리자만). 허가 건 배정액에서 액면을 빼므로 같은 허가 건에 바로잡은 줄을 다시 올릴 수 있다
  cancelUnadvanced: (admin, vk, fp, supplier, permit) => ix('cancel_unadvanced',
    [acc(admin, false, true), acc(CONFIG), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(supplier), true), acc(permitPda(permit), true)]),
  // 채권을 닫는 세 명령(상각, 감액 합의, 이의 판정)은 같은 계정 묶음을 쓴다.
  // 마지막 자리는 허가 건 계정이다. 이의가 받아들여져 취소할 때만 넣고, 이 흐름(상각)에서는 비워 둔다(프로그램 주소로 채운다).
  close: (name, authority, supplier, vk, fp, mint, supToken, group, ...data) => ix(name,
    [acc(authority, false, true), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(supplier), true), acc(groupPda(group), true), acc(mint),
      acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(supToken, true), acc(TOKEN), acc(PROGRAM_ID)], ...data),
  release: (supplier, mint, supToken) => ix('release_supplier_reserve',
    [acc(supplier, false, true), acc(CONFIG, true), acc(sresPda(supplier), true), acc(mint), acc(RESERVE, true), acc(supToken, true), acc(TOKEN)]),
};

// ───────────── 시나리오 ─────────────
// 배는 합성선 S-02~S-08(장면 번호)이다. IMO 번호를 쓰지 않는다(체크섬이 맞는 임의 번호는 실제 배와 겹칠 수 있다).
// 지문의 재료는 IMO 형식이 아닌 합성 식별자(이름 + 실행마다 새로 뽑는 값)라 같은 검증기에서 몇 번이든 다시 돌릴 수 있다.
// 실행 기록과 화면에는 이름만 남긴다.
const LABELS = { good: 'S-02', once: 'S-03', trio: 'S-04', listed: 'S-05', good2: 'S-06', bad: 'S-07', shared: 'S-08' };
const RUN_NONCE = randomBytes(6).toString('hex');
const synthetic = (label) => `SYN-${label}-${RUN_NONCE}`;
const [GOOD, ONCE, TRIO, LISTED, BAD, GOOD2, SHARED] = ['good', 'once', 'trio', 'listed', 'bad', 'good2', 'shared'].map((k) => synthetic(LABELS[k]));
// 채권 n이 붙는 (허가 지문, 줄 번호). 0~8번과 12~16번은 허가 한 건에 채권 하나(줄 1)이고 허가 지문은 실행마다 새로 뽑는다.
// 9~11번은 장면 8의 허가 한 건(가상 허가번호 DEMO-PERMIT-01)의 줄 1~3, 17~19번은 장면 9의 다음 기항 허가 건(DEMO-PERMIT-02)의 줄 1~3,
// 20번은 그 허가 건에서 취소한 줄 3 대신 다시 올리는 줄 4다.
const PERMIT8 = permitKey('DEMO-PERMIT-01', SHARED);
const PERMIT9 = permitKey('DEMO-PERMIT-02', SHARED);
const oneLine = (k) => Array.from({ length: k }, () => ({ permit: randomBytes(32), line: 1 }));
const REFS = [...oneLine(9), ...[1, 2, 3].map((line) => ({ permit: PERMIT8, line })), ...oneLine(5), ...[1, 2, 3, 4].map((line) => ({ permit: PERMIT9, line }))];
// 첫 거래(금융 없이 기록만 하고 입금으로 닫는 건)와 거절 시도에 쓰는 채권 번호
const N = { first2: 12, first7: 13, fake7: 14, firstA: 15, firstB: 16, nextA: 17, nextB: 18, nextU: 19, nextFix: 20 };
const FPS = REFS.map((r) => noteFingerprint(r.permit, r.line));
const fp = (n) => FPS[n];
const noteRef = (f) => REFS[FPS.findIndex((x) => x.equals(f))];
const LIST_HASH = createHash('sha256').update('demo sanctions list 2026-12-02').digest();
const FLAG = { unknown: 0, favored: 1, unfavored: 2 };
// 수수료는 낮춘 조건(A 0.8%, B 1.2%, C 1.8%)과 준비금 적립 0.5%로 돈다. 입항·출항 확정에는 0번 자리(공개 입항 기록 대조)가
// 꼭 들어가야 하고, 공급업체–채무자 쌍의 첫 거래는 기록만 한다(검증 키 정족수가 은행 입금을 확인한 거래 1건이 있어야 선지급).
// 관문 2 설정: 돈 낼 회사(발주 회사)를 서류 대조로 확인하지 못한 송장은 사지 않는다(첫 거래의 수금 신고와 입금 확인도).
// 은행 수수료 허용폭 30(액면의 0.5%가 더 작으면 그쪽), 입금 반영 기간 8초(그동안 선지급한 채권은 매입 금융회사만 연체로 표시한다).
const P = { minTenor: 20, maxTenor: 3600, grace: 5, writeoff: 15, screeningMaxAge: 3600, maxStay: 3600, registerWindow: 3600,
  protocolFeeShareBps: 3000, reserveBps: 50, vesselCapBps: 3000, docOnlyHaircutBps: 1000,
  flagHaircutBps: 500, ownerHaircutBps: 500, minCallsForAdvance: 2, supplierHoldBps: 200,
  supplierCapBps: 3000, recurrenceWindow: 3600, minCallGap: 10, feePeriod: 600, groupCapBps: 3000, juniorMinBps: 1500,
  unknownDebtorHaircutBps: 500, minPaidDealsBeforeAdvance: 1, portAttestorMask: 0b001, feeTierBps: [80, 120, 180, 0], requireConfirmedDebtor: true,
  bankChargeMax: 30_000_000, postingLag: 8 };
const tierOf = (score) => (score >= 700 ? 'A' : score >= 500 ? 'B' : score >= 300 ? 'C' : 'D');

async function main() {
  console.log(`알제 전체 흐름 @ ${RPC}`);
  const info = await conn.getAccountInfo(PROGRAM_ID);
  if (!info?.executable) throw new Error('프로그램이 배포돼 있지 않다');

  mkdirSync(RUNS, { recursive: true });
  let payer;
  if (process.env.PAYER_KEYPAIR) {
    payer = loadKey(process.env.PAYER_KEYPAIR);
  } else if (LOCAL) {
    payer = Keypair.generate();
    const sig = await conn.requestAirdrop(payer.publicKey, 20 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, 'confirmed');
  } else {
    throw new Error('이 클러스터에서는 PAYER_KEYPAIR=<SOL이 든 키 파일>이 필요하다');
  }
  const solBefore = await conn.getBalance(payer.publicKey);
  if (solBefore < 1.0 * LAMPORTS_PER_SOL) throw new Error(`수수료 지갑 잔액이 부족하다: ${solBefore / LAMPORTS_PER_SOL} SOL (1.0 이상 필요)`);

  // 설정 계정은 프로그램당 하나다. 이미 있으면 저장해 둔 키로 이어서 쓴다.
  const configExists = (await conn.getAccountInfo(CONFIG, 'confirmed')) !== null;
  let admin, a0, a1, a2, mint;
  if (configExists) {
    if (!existsSync(STATE_FILE)) throw new Error(`설정 계정이 이미 있는데 ${STATE_FILE}이 없다. 처음 실행한 쪽의 상태 파일이 필요하다`);
    const st = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    [admin, a0, a1, a2] = [st.admin, ...st.attestors].map((k) => Keypair.fromSecretKey(Uint8Array.from(k)));
    mint = new PublicKey(st.mint);
    const cfg = await readConfig();
    if (!cfg.admin.equals(admin.publicKey) || !cfg.mint.equals(mint)) throw new Error('상태 파일이 체인의 설정 계정과 맞지 않는다');
    if (cfg.minCallsForAdvance !== P.minCallsForAdvance || cfg.supplierHoldBps !== P.supplierHoldBps || cfg.feePeriod !== P.feePeriod
      || cfg.unknownDebtorHaircutBps !== P.unknownDebtorHaircutBps || cfg.minPaidDealsBeforeAdvance !== P.minPaidDealsBeforeAdvance
      || cfg.portAttestorMask !== P.portAttestorMask || cfg.feeTierBps.join() !== P.feeTierBps.join() || cfg.reserveBps !== P.reserveBps
      || cfg.requireConfirmedDebtor !== P.requireConfirmedDebtor || cfg.bankChargeMax !== BigInt(P.bankChargeMax) || cfg.postingLag !== P.postingLag) {
      throw new Error('체인의 설정이 이 스크립트의 설정과 다르다(이전 버전으로 만든 설정이다). 새 검증기에서 다시 시작해야 한다');
    }
  } else {
    [admin, a0, a1, a2] = Array.from({ length: 4 }, () => Keypair.generate());
    // 관리자는 프로그램의 업그레이드 권한자여야 초기화한다(G-015). scripts/local.sh 는 배포한 키를 ADMIN_KEYPAIR 로 넘긴다
    if (process.env.ADMIN_KEYPAIR) admin = loadKey(process.env.ADMIN_KEYPAIR);
    else console.log('ADMIN_KEYPAIR 가 없다: 새 관리자 키는 업그레이드 권한자가 아니라 초기화가 NotUpgradeAuthority 로 거절된다');
  }
  const [investor, supplier, supplier2, master, stranger, junior] = Array.from({ length: 6 }, () => Keypair.generate());

  section('[0] 준비');
  const sol = (kp, amount) => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: kp.publicKey, lamports: Math.round(amount * LAMPORTS_PER_SOL) });
  await send('참여자 지갑에 수수료용 SOL 배분', [
    sol(admin, configExists ? 0.02 : 0.08), ...[a0, a1, a2].map((k) => sol(k, 0.08)),
    ...[investor, master, stranger, junior].map((k) => sol(k, 0.04)), ...[supplier, supplier2].map((k) => sol(k, 0.1)),
  ], [payer]);

  if (!configExists) {
    mint = await createMint(conn, payer, admin.publicKey, null, 6, undefined, { commitment: 'confirmed' }, TOKEN);
    writeFileSync(STATE_FILE, JSON.stringify({
      note: '시험용 키. 저장소에 넣지 않는다.',
      admin: [...admin.secretKey], attestors: [a0, a1, a2].map((k) => [...k.secretKey]), mint: mint.toBase58(),
    }));
  }
  const tokenAcc = (ownerKp, m = mint) => createAccount(conn, payer, m, ownerKp.publicKey, Keypair.generate(), { commitment: 'confirmed' }, TOKEN);
  const give = (to, amount) => mintTo(conn, payer, mint, to, admin, amount, [], { commitment: 'confirmed' }, TOKEN);
  record.accounts = { mint: mint.toBase58(), config: CONFIG.toBase58(), vault: VAULT.toBase58(), reserve: RESERVE.toBase58(), fee: FEE.toBase58(), shareMint: SHARE.toBase58() };
  record.vessels = Object.fromEntries(Object.entries(LABELS).map(([k, label]) => [k, `합성선 ${label}`]));
  record.vesselKeysOnChain = Object.fromEntries(Object.keys(LABELS).map((k) => [k, vesselKey(synthetic(LABELS[k])).toString('hex')]));

  section('[1] 풀 만들기');
  if (!configExists) {
    await send('설정: 검증 키 3개 중 2개 서명(입항·출항은 공개 기록 대조 자리 포함), 선박 한도 30%, 다시 오는 배만(기항 2회), 공급업체 유보 2%, 첫 거래는 기록만, 돈 낼 회사를 확인한 송장만 매입(첫 거래 포함), 수수료 A 0.8%·B 1.2%·C 1.8%, 준비금 0.5%, 은행 수수료 허용폭 30, 입금 반영 기간 8초', [I.initialize(admin.publicKey, mint, [a0, a1, a2].map((k) => k.publicKey), P)], [admin]);
    await send('금고 3개와 선순위 지분 토큰(Token-2022, 기본 동결, 순자산 0일 때 남은 지분을 정리하는 영구 위임)', [I.initPool(admin.publicKey, mint)], [admin]);
  } else {
    console.log('  · 설정과 금고는 이전 실행에서 만든 것을 그대로 쓴다');
  }
  const base = { vault: await bal(VAULT), reserve: await bal(RESERVE), fee: await bal(FEE), loss: (await readConfig()).seniorLossTotal,
    supplyTotal: (await readConfig()).supplierReserveTotal, supply: (await getMint(conn, SHARE, 'confirmed', TOKEN)).supply };
  if (base.supply !== 0n || (await readConfig()).poolCash !== 0n) throw new Error('이전 실행의 선순위 예치가 남아 있다. 금액 확인이 맞지 않으므로 중단한다');
  record.base = Object.fromEntries(Object.entries(base).map(([k, x]) => [k, String(x)]));

  await send('회원 등록: 선순위 투자자, 후순위 제공자, 공급업체 2곳', [
    I.registerMember(admin.publicKey, investor.publicKey, 2), I.registerMember(admin.publicKey, junior.publicKey, 3),
    I.registerMember(admin.publicKey, supplier.publicKey, 1), I.registerMember(admin.publicKey, supplier2.publicKey, 1)], [admin]);
  const invToken = await tokenAcc(investor);
  // 지분 계좌는 지갑 주소별 기본 계좌(소유자 고정 확장이 붙는다)여야 승인된다
  const plainShare = await tokenAcc(investor, SHARE);
  const invShare = await createAssociatedTokenAccount(conn, payer, SHARE, investor.publicKey, { commitment: 'confirmed' }, TOKEN);
  const jrToken = await tokenAcc(junior);
  const supToken = await tokenAcc(supplier);
  const sup2Token = await tokenAcc(supplier2);
  // 매입 금융회사(관리자)의 수금 계좌: 채무자가 보낸 돈을 은행 내역과 맞춘 뒤 이 계좌에서 금고로 상환한다
  const adminToken = await tokenAcc(admin);
  const strangerToken = await tokenAcc(stranger);
  // 공급업체가 자기 돈으로 자기 채권을 갚으려는 시도에 쓰는 계좌(받는 계좌와 따로)
  const supOwnToken = await tokenAcc(supplier);
  await give(strangerToken, 1n * USDC);
  await give(supOwnToken, 10_000n * USDC);
  await give(invToken, 100_000n * USDC);
  await give(jrToken, 10_000n * USDC);
  await give(adminToken, 80_000n * USDC);

  await send('승인 전 예치 시도', [I.pool('deposit', investor.publicKey, mint, invToken, invShare, 100_000n * USDC)], [investor], { expectError: '0x11' });
  await send('소유자를 바꿀 수 있는 지분 계좌의 승인 시도', [I.setInvestorApproved(admin.publicKey, investor.publicKey, plainShare, true)], [admin], { expectError: 'OwnerNotImmutable' });
  await send('투자자 지분 계좌 승인(동결 해제)', [I.setInvestorApproved(admin.publicKey, investor.publicKey, invShare, true)], [admin]);
  await send('선순위 예치 100,000', [I.pool('deposit', investor.publicKey, mint, invToken, invShare, 100_000n * USDC)], [investor]);
  await send('투자자 역할로 후순위 예치 시도', [I.junior('junior_deposit', investor.publicKey, mint, invToken, 1n * USDC)], [investor], { expectError: 'WrongRole' });
  await send('후순위 예치 10,000 (손실을 선순위보다 먼저 진다)', [I.junior('junior_deposit', junior.publicKey, mint, jrToken, 10_000n * USDC)], [junior]);
  check('후순위 지분 장부', (await readJunior(junior.publicKey)).shares, 10_000n * USDC);
  check('금고 잔액', await bal(VAULT), 100_000n * USDC);
  // 누군가 금고에 돈을 그냥 보내도 순자산(지분 값)은 장부 기준이라 움직이지 않는다
  await give(VAULT, 5n * USDC);
  check('금고에 5를 던져 넣어도 풀 현금(장부)은 그대로', (await readConfig()).poolCash, 100_000n * USDC);
  const STRAY = 5n * USDC;

  // 선박 하나를 열고, 제재 심사(선적국 등급 포함)와 입항 증명을 마친다. 입항을 `calls`번 증명한다.
  async function setupVessel(imo, flag, calls, { listed = false, group = NO_GROUP } = {}) {
    const vk = vesselKey(imo);
    const t = await chainNow();
    const asOf = t - 5; // 두 자리는 같은 명단·기준 시각·선적국 등급에 서명해야 표가 합쳐진다
    await send(`선박 계정 열기 (체인에는 선박 지문만: ${vk.toString('hex').slice(0, 12)}…)`, [I.openVessel(a0.publicKey, vk)], [a0]);
    await send(`제재 심사 2곳${listed ? '(명단에 있음)' : ''}, 선적국 등급 ${['미확인', '우선특권 인정', '그 밖'][flag]}`,
      [I.attestScreening(a0.publicKey, vk, listed, LIST_HASH, asOf, flag, group), I.attestScreening(a1.publicKey, vk, listed, LIST_HASH, asOf, flag, group)], [a0, a1]);
    const arrivals = [];
    for (let k = 0; k < calls; k++) {
      const arr = (await chainNow()) - 30 * (calls - k) - 5;
      arrivals.push(arr);
      await send(`부산 입항 증명 ${k + 1}/${calls}`, [I.attestPortCall(a0.publicKey, vk, arr), I.attestPortCall(a1.publicKey, vk, arr)], [a0, a1]);
    }
    return { vk, arrivals, last: arrivals[arrivals.length - 1], group };
  }
  // receipt: 등록과 같은 거래에서 직인된 인수증 해시도 붙인다(선장 서명 건도 발주 회사 확인에는 서류 대조가 필요하다)
  const reg = async (sup, v, n, face, { dueIn = 25, due, ownerOrdered = true, label, debtor = NO_GROUP, total = face, receipt = false, expectError } = {}) => {
    const t = await chainNow();
    const arr = v.last;
    await send(label ?? `채권 등록: 액면 ${face / USDC}, 만기 ${dueIn}초, 수신인 ${ownerOrdered ? '선장 및 선주' : '용선자'}`,
      [I.registerNote(sup.publicKey, v.vk, arr, fp(n), face, t - 3, due ?? t + dueIn, ownerOrdered, debtor, total), ...(receipt ? [I.attachReceipt(sup.publicKey, fp(n))] : [])],
      [sup], { expectError });
  };
  // 매입 금융회사 심사 담당 두 사람(검증 키 자리 1·2)이 금융을 쓰지 않은 채권들의 은행 입금을 확인한다. [채권 번호, 채무자 그룹] 목록
  const attestPaid = (sup, items, label = '매입 금융회사 심사 담당 두 사람(자리 1·2)이 그 거래의 은행 입금을 확인') =>
    send(label, items.flatMap(([n, g]) => [I.attestPaid(a1.publicKey, sup.publicKey, fp(n), g), I.attestPaid(a2.publicKey, sup.publicKey, fp(n), g)]), [a1, a2]);
  // 공급업체–채무자 쌍의 첫 거래(V7 3.5의 순서): 금융 없이 발주 회사(배의 확정 그룹)를 적어 등록하고 인수증 해시를 붙인다.
  // 입금이 들어온 날 심사 담당 두 사람이 서류(발주 회사 포함)를 원본과 대조하고, 같은 날 업체가 받았다고 신고한 뒤,
  // 심사 담당 두 사람이 은행 입금을 확인한다. 관문 2에서는 대조하지 않은 송장의 신고와 입금 확인을 받지 않는다.
  const firstDeal = async (sup, v, n, face, label) => {
    const t = await chainNow();
    await send(label, [I.registerNote(sup.publicKey, v.vk, v.last, fp(n), face, t - 3, t + 90, true, v.group), I.attachReceipt(sup.publicKey, fp(n))], [sup]);
    await send('입금이 들어온 날: 매입 금융회사 심사 담당 두 사람(자리 1·2)이 서류(발주 회사 포함)를 원본과 대조',
      [I.verifyDocument(a1.publicKey, fp(n)), I.verifyDocument(a2.publicKey, fp(n))], [a1, a2]);
    await send('같은 날 업체가 받았다고 신고', [I.recordPayment(sup.publicKey, v.vk, fp(n), face, v.group)], [sup]);
    await attestPaid(sup, [[n, v.group]]);
  };
  // 서류 대조(= 매입 승인)는 매입 금융회사 심사 담당 두 사람(검증 키 자리 1·2)이 한다. 자리 0(운영자의 공개 입항 기록 대조)은 서명하지 않는다
  const verifyDoc = (n, what = '인수증·적재허가서') =>
    send(`매입 금융회사 심사 담당 두 사람(자리 1·2)이 ${what}를 원본과 대조`, [I.verifyDocument(a1.publicKey, fp(n)), I.verifyDocument(a2.publicKey, fp(n))], [a1, a2]);
  // 상환: 매입 금융회사(관리자)가 송금인(채무자)을 은행 내역과 맞춘 뒤 금고에 넣는다. 은행 입금일은 보내는 순간의 체인 시각(장면의 이야기대로 그때 들어왔다)
  const remitRef = (n) => createHash('sha256').update(`DEMO-REMIT|${RUN_NONCE}|${n}`).digest();
  const repayIx = async (sup, vk, n, amount, group, supTok, bankCharge = 0n) =>
    I.repay(admin.publicKey, sup.publicKey, vk, fp(n), mint, adminToken, supTok, amount, group, await chainNow(), remitRef(n), bankCharge);
  const REPAY = '매입 금융회사가 송금인(채무자)을 은행 내역과 맞춘 뒤 금고에 상환';
  const payFull = async (v, n, face, sup, supTok, group = v.group) =>
    send(`${REPAY}(전액 ${face / USDC})`, [await repayIx(sup, v.vk, n, face, group, supTok)], [admin]);

  section('[2] 제때 갚는 배: 우선특권 인정 선적국, 서류 대조, 소유자 명의');
  const OWNER_M = groupKey('IMO-COMPANY-0000001');   // 가상의 관리회사 번호(합성 관리회사 M)
  const good = await setupVessel(GOOD, FLAG.favored, 2, { group: OWNER_M });
  await firstDeal(supplier, good, N.first2, 2_000n * USDC, '이 공급업체와 관리회사 M(합성)의 첫 거래: 금융 없이 발주 회사 관리회사 M(합성)을 적어 등록하고 인수증 해시를 붙인다(액면 2000)');
  await reg(supplier, good, 0, 10_000n * USDC, { debtor: OWNER_M, receipt: true,
    label: '채권 등록과 인수증 해시 첨부: 액면 10000, 만기 25초, 수신인 선장 및 선주, 발주 회사 관리회사 M(합성)' });
  // 선장 서명 키는 관문 2에서 쓰지 않는다. 정족수와 가짜 키 거절만 보이고, 선지급은 서류 대조로 한다
  const MASTER = '관문 2에서는 쓰지 않는 경로(선장 서명)';
  await send(`${MASTER}: 한 자리(자리 0)만 선장 키를 올린다`, [I.enrollMasterKey(a0.publicKey, good.vk, good.last, master.publicKey)], [a0]);
  await send(`${MASTER}: 한 자리만 올린 키로 서명 시도`, [I.countersign(master.publicKey, good.vk, good.last, fp(0))], [master], { expectError: 'BadMasterKey' });
  await send(`${MASTER}: 두 번째 자리(자리 1)가 같은 키에 서명`, [I.enrollMasterKey(a1.publicKey, good.vk, good.last, master.publicKey)], [a1]);
  await send('같은 지문으로 다시 등록 시도', [I.registerNote(supplier.publicKey, good.vk, good.last, fp(0), 10_000n * USDC, (await chainNow()) - 3, (await chainNow()) + 25, true)], [supplier], { expectError: 'already in use' });
  await send('증빙 없이 선지급 시도', [I.advance(supplier.publicKey, good.vk, good.group, fp(0), mint, supToken)], [supplier], { expectError: 'NoEvidence' });
  await send(`${MASTER}: 가짜 선장 키로 서명 시도`, [I.countersign(stranger.publicKey, good.vk, good.last, fp(0))], [stranger], { expectError: 'BadMasterKey' });
  await verifyDoc(0, '인수증·적재허가서·발주서');
  await send('선지급', [I.advance(supplier.publicKey, good.vk, good.group, fp(0), mint, supToken)], [supplier]);
  check('선지급(서류 대조, 발주 회사 확인 = 75%)', await bal(supToken), 7_500n * USDC);
  // 헐값 상환 공격: 아무나 0.000001만 넣고 채권을 닫아 손실을 풀에 넘기려 한다. 상환은 매입 금융회사만 넣는다
  await send('외부인이 0.000001만 넣고 닫으려는 시도', [I.repay(stranger.publicKey, supplier.publicKey, good.vk, fp(0), mint, strangerToken, supToken, 1n, good.group, await chainNow(), remitRef(0))], [stranger], { expectError: 'Unauthorized' });
  // 업체가 자기 돈으로 자기 채권을 갚아 채무자의 정시 상환 기록을 만들려 한다
  await send('공급업체가 자기 돈으로 자기 채권을 갚으려는 시도(채무자 기록을 업체가 만들지 못한다)', [I.repay(supplier.publicKey, supplier.publicKey, good.vk, fp(0), mint, supOwnToken, supToken, 10_000n * USDC, good.group, await chainNow(), remitRef(0))], [supplier], { expectError: 'Unauthorized' });
  let n0 = await readNote(fp(0));
  check('채권은 여전히 열려 있다(상태 1 = 선지급됨)', n0.status, 1);
  check('선순위 손실 없음', (await readConfig()).seniorLossTotal - base.loss, 0n);
  const adminBefore = await bal(adminToken);
  await send(`${REPAY}(전액 10000)`, [await repayIx(supplier, good.vk, 0, 10_000n * USDC, good.group, supToken)], [admin]);
  check('매입 금융회사 수금 계좌에서 금고로 나간 돈(액면 전액)', adminBefore - (await bal(adminToken)), 10_000n * USDC);
  check('공급업체가 받은 합계(선지급 7,500 + 잔액 2,330 − 유보 200)', await bal(supToken), 9_630n * USDC);
  check('공급업체 이름으로 쌓인 유보금', (await readSres(supplier.publicKey)).balance, 200n * USDC);
  check('수수료 금고(B등급 1.2% = 120 중 운영 몫 36)', (await bal(FEE)) - base.fee, 36n * USDC);
  check('풀 현금(원금 + 선순위 수익 84)', (await readConfig()).poolCash, 100_084n * USDC);
  check('금고 잔액 = 풀 현금 + 던져 넣은 5', await bal(VAULT), 100_084n * USDC + STRAY);
  let v = await readVessel(good.vk);
  check('선박 이력: 정상 상환 1건, 기항 2회, 점수', `${v.onTime}건 ${v.callsConfirmed}회 ${v.score}점`, '1건 2회 540점');

  section('[3] 다시 오는 배만: 한 번만 들어온 배는 선지급하지 않는다');
  const once = await setupVessel(ONCE, FLAG.favored, 1);
  await reg(supplier, once, 1, 10_000n * USDC, { dueIn: 90, debtor: OWNER_M, label: '채권 등록: 액면 10000, 만기 90초, 수신인 선장 및 선주, 발주 회사 관리회사 M(합성)' });
  await send('직인된 인수증 해시 첨부', [I.attachReceipt(supplier.publicKey, fp(1))], [supplier]);
  await send('공급업체가 해시만 붙이고 선지급 시도(서류 대조 전)', [I.advance(supplier.publicKey, once.vk, once.group, fp(1), mint, supToken)], [supplier], { expectError: 'NoEvidence' });
  await send('공급업체가 스스로 대조 서명 시도', [I.verifyDocument(supplier.publicKey, fp(1))], [supplier], { expectError: 'NotAttestor' });
  await verifyDoc(1, '인수증·적재허가서·발주서');
  await send('기항이 1회뿐인 배에 선지급 시도', [I.advance(supplier.publicKey, once.vk, OWNER_M, fp(1), mint, supToken)], [supplier], { expectError: 'VesselNotRecurring' });
  const splitArr = once.last + 3;
  await send('같은 정박을 3초 뒤 시각으로 한 번 더 올려 횟수를 부풀리려는 시도', [I.attestPortCall(a0.publicKey, once.vk, splitArr), I.attestPortCall(a1.publicKey, once.vk, splitArr)], [a0, a1], { expectError: 'BadArrivalOrder' });
  const onceArr2 = (await chainNow()) - 2;
  await send('같은 배가 다시 입항: 자리 0(공개 입항 기록 대조)', [I.attestPortCall(a0.publicKey, once.vk, onceArr2)], [a0]);
  check('한 곳만 서명한 입항은 세지 않는다', (await readVessel(once.vk)).callsConfirmed, 1);
  await send('같은 배가 다시 입항: 자리 1', [I.attestPortCall(a1.publicKey, once.vk, onceArr2)], [a1]);
  check('입항이 확정되면 기항 2회', (await readVessel(once.vk)).callsConfirmed, 2);
  await send('선지급', [I.advance(supplier.publicKey, once.vk, OWNER_M, fp(1), mint, supToken)], [supplier]);
  check('서류 대조(인수증 해시 + 정족수) 75%, 발주 회사(관리회사 M(합성)) 확인', (await readNote(fp(1))).advance, 7_500n * USDC);
  await payFull(once, 1, 10_000n * USDC, supplier, supToken, OWNER_M);

  section('[4] 선적국과 수신인: 같은 증빙에서도 덜 준다');
  const trio = await setupVessel(TRIO, FLAG.unfavored, 2);
  await reg(supplier, trio, 2, 10_000n * USDC, { dueIn: 90, ownerOrdered: false, debtor: OWNER_M, receipt: true,
    label: '채권 등록과 인수증 해시 첨부: 액면 10000, 만기 90초, 수신인 관리회사 M(합성)(선장 및 선주가 아니다)' });
  await verifyDoc(2, '인수증·적재허가서·발주서');
  await send('선지급', [I.advance(supplier.publicKey, trio.vk, OWNER_M, fp(2), mint, supToken)], [supplier]);
  const nTrio = await readNote(fp(2));
  check('서류 대조(−10%p)에 그 밖의 선적국(−5%p), 수신인이 선장 및 선주가 아니면(−5%p) 65%', nTrio.advance, 6_500n * USDC);
  check('수신인이 선주가 아닌 주문으로 기록됨', nTrio.ownerOrdered, false);
  // 나눠 갚기: 4,000이 먼저 들어오면 그만큼 원금이 줄고, 나머지 6,000이 들어오는 순간 닫힌다
  await send(`${REPAY}: 관리회사 M(합성)이 보낸 4,000 먼저`, [await repayIx(supplier, trio.vk, 2, 4_000n * USDC, OWNER_M, supToken)], [admin]);
  check('돌아오지 않은 원금(6,500 − 4,000)', (await readVessel(trio.vk)).outstanding, 2_500n * USDC);
  check('채권은 아직 열려 있다', (await readNote(fp(2))).status, 1);
  // 나머지 6,000은 중계 은행이 수수료 25를 떼고 5,975로 들어왔다. 허용폭(설정 30과 액면의 0.5% 50 중 작은 쪽 30) 안이다
  await send(`${REPAY}: 허용폭(30)을 넘는 부족분 31을 은행 수수료로 적으려는 시도`, [await repayIx(supplier, trio.vk, 2, 5_969n * USDC, OWNER_M, supToken, 31n * USDC)], [admin], { expectError: 'BankChargeExceeded' });
  const supBefore4 = await bal(supToken);
  await send(`${REPAY}: 중계 은행 수수료 25가 빠진 입금(5,975): 허용폭 안이라 전액 입금으로 닫고 부족분은 업체 몫에서 뺀다`, [await repayIx(supplier, trio.vk, 2, 5_975n * USDC, OWNER_M, supToken, 25n * USDC)], [admin]);
  const nTrio2 = await readNote(fp(2));
  check('채권이 닫혔다(상태 2 = 상환됨)', nTrio2.status, 2);
  check('받은 돈과 은행 수수료로 적은 부족분', `${nTrio2.repaid / USDC} ${nTrio2.bankCharge / USDC}`, '9975 25');
  check('업체가 받은 잔액(액면이 다 들어왔을 때의 3,330 − 은행 수수료 25 − 유보 200)', (await bal(supToken)) - supBefore4, 3_105n * USDC);
  check('감액이 아니라 전액 입금으로 닫혔다(관리회사 M(합성)의 감액 0건)', (await readGroup(OWNER_M)).shortPaid, 0);
  check('공급업체 이름으로 쌓인 유보금(세 건)', (await readSres(supplier.publicKey)).balance, 600n * USDC);

  section('[5] 제재 명단에 오른 배');
  const listed = await setupVessel(LISTED, FLAG.unknown, 2, { listed: true });
  await send('제재 선박 채권 등록 시도', [I.registerNote(supplier.publicKey, listed.vk, listed.last, fp(3), 5_000n * USDC, (await chainNow()) - 3, (await chainNow()) + 25, true)], [supplier], { expectError: 'VesselSanctioned' });

  section('[6] 다른 공급업체의 유보금은 건드리지 않는다');
  const good2 = await setupVessel(GOOD2, FLAG.favored, 2, { group: OWNER_M });
  // 금융을 쓰지 않은 건의 수금 신고: 조회에는 보이지만 점수(선지급 조건)는 움직이지 않는다.
  // 공급업체 2와 관리회사 M(합성)의 첫 거래라서 기록만 하고, 이 거래가 입금으로 닫혀야 다음 건을 매입한다.
  // 관문 2에서는 서류 대조로 돈 낼 회사를 확인한 송장만 신고를 받는다(신고한 송장은 더는 대조할 수 없다)
  await reg(supplier2, good2, 7, 3_000n * USDC, { dueIn: 90, debtor: OWNER_M, receipt: true,
    label: '금융을 쓰지 않는 채권 등록과 인수증 해시 첨부(공급업체 2와 관리회사 M(합성)의 첫 거래): 액면 3000, 발주 회사 관리회사 M(합성)' });
  const scoreBefore = (await readVessel(good2.vk)).score;
  await send('서류 대조 전에 "받았다"고 신고하려는 시도', [I.recordPayment(supplier2.publicKey, good2.vk, fp(7), 3_000n * USDC, good2.group)], [supplier2], { expectError: 'DebtorNotConfirmed' });
  await send('입금이 들어온 날: 매입 금융회사 심사 담당 두 사람(자리 1·2)이 서류(발주 회사 포함)를 원본과 대조',
    [I.verifyDocument(a1.publicKey, fp(7)), I.verifyDocument(a2.publicKey, fp(7))], [a1, a2]);
  await send('같은 날 공급업체가 "받았다"고 신고', [I.recordPayment(supplier2.publicKey, good2.vk, fp(7), 3_000n * USDC, good2.group)], [supplier2]);
  v = await readVessel(good2.vk);
  check('신고 이력 1건, 점수는 그대로', `${v.reportedPaid}건 ${v.score}점`, `1건 ${scoreBefore}점`);
  await attestPaid(supplier2, [[7, good2.group]]);
  await reg(supplier2, good2, 4, 10_000n * USDC, { dueIn: 90, debtor: OWNER_M, receipt: true,
    label: '채권 등록과 인수증 해시 첨부: 액면 10000, 만기 90초, 수신인 선장 및 선주, 발주 회사 관리회사 M(합성)' });
  await verifyDoc(4, '인수증·적재허가서·발주서');
  await send('선지급', [I.advance(supplier2.publicKey, good2.vk, good2.group, fp(4), mint, sup2Token)], [supplier2]);
  check('선지급(서류 대조, 발주 회사 확인 = 75%)', (await readNote(fp(4))).advance, 7_500n * USDC);
  await payFull(good2, 4, 10_000n * USDC, supplier2, sup2Token);
  check('공급업체 2의 유보금', (await readSres(supplier2.publicKey)).balance, 200n * USDC);
  check('같은 관리회사의 두 배는 한 그룹으로 센다(갚은 뒤 그룹 미상환 0)', (await readGroup(OWNER_M)).outstanding, 0n);

  // 이름표만 고쳤다("인수증만" → 서류 대조. 기획서는 이 장면을 확인된 채무자 앞 송장의 서류 대조로 적는다). 2026-12-03 기록의 옛 이름표는 재생 화면이 바꿔 보인다
  section('[7] 갚지 않는 배(합성 극단 사례): 그 밖의 선적국, 용선자 명의, 서류 대조(인수증 해시 + 정족수)');
  const bad = await setupVessel(BAD, FLAG.unfavored, 2, { group: groupKey('IMO-COMPANY-0000002') });
  // 첫 거래 규칙: 이 공급업체와 이 배의 관리회사는 처음 거래한다. 증빙이 있어도 첫 건은 매입하지 않고 기록만 한다
  const t7 = await chainNow();
  await send('이 공급업체와 이 배 관리회사의 첫 거래 등록(액면 2000, 발주 회사 관리회사)과 인수증 해시 첨부',
    [I.registerNote(supplier.publicKey, bad.vk, bad.last, fp(N.first7), 2_000n * USDC, t7 - 3, t7 + 90, true, bad.group), I.attachReceipt(supplier.publicKey, fp(N.first7))], [supplier]);
  await verifyDoc(N.first7, '인수증·적재허가서·발주서');
  await send('첫 거래 선지급 시도(증빙은 있지만 이 쌍의 입금으로 닫힌 거래가 없다)', [I.advance(supplier.publicKey, bad.vk, bad.group, fp(N.first7), mint, supToken)], [supplier], { expectError: 'FirstDealNotClosed' });
  await send('첫 거래는 기록만: 업체가 제때 받았다고 신고한다', [I.recordPayment(supplier.publicKey, bad.vk, fp(N.first7), 2_000n * USDC, bad.group)], [supplier]);
  check('업체 자신의 신고만으로는 입금으로 닫힌 거래가 아니다', (await readPair(supplier.publicKey, bad.group)).closedPaid, 0);
  await attestPaid(supplier, [[N.first7, bad.group]]);
  check('이 공급업체–관리회사 쌍의 입금으로 닫힌 거래', (await readPair(supplier.publicKey, bad.group)).closedPaid, 1);
  await reg(supplier, bad, 5, 20_000n * USDC, { dueIn: 22, ownerOrdered: false, debtor: bad.group,
    label: '채권 등록: 액면 20000, 만기 22초, 수신인 이 배의 관리회사(선장 및 선주가 아니다)' });
  await send('직인된 인수증 해시 첨부(선장 서명 없음)', [I.attachReceipt(supplier.publicKey, fp(5))], [supplier]);
  await verifyDoc(5, '인수증·적재허가서·발주서');
  await send('선지급', [I.advance(supplier.publicKey, bad.vk, bad.group, fp(5), mint, supToken)], [supplier]);
  const nBad = await readNote(fp(5));
  check('서류 대조(선장 서명 없음, −10%p) + 그 밖의 선적국(−5%p) + 수신인이 선장 및 선주가 아님(−5%p) = 65%', nBad.advance, 13_000n * USDC);
  await send('위험이 나가 있는 동안 후순위가 먼저 빠져나가려는 시도(미상환 원금의 15%는 남아야 한다)', [I.junior('junior_withdraw', junior.publicKey, mint, jrToken, 10_000n * USDC)], [junior], { expectError: 'JuniorLocked' });
  const dueBad = Number(nBad.dueTs);
  await send('만기 전 연체 표시 시도', [I.markOverdue(payer.publicKey, bad.vk, fp(5), bad.group)], [payer], { expectError: 'NotYetDue' });
  await waitUntil(dueBad + P.grace, '만기와 유예가 지나기를 기다린다');
  // 둘째 길에서는 은행 입금이 들어왔어도 상환 입력이 늦을 수 있다. 입금 반영 기간 동안 선지급한 채권의 상태·점수는 매입 금융회사만
  // 연체로 바꾼다. 다른 사람이 부르면 돌아오지 않은 원금만 연체 원금(인출용 순자산에서 빠지는 돈)에 들어간다(먼저 빠져나간 투자자가
  // 손실을 남에게 넘기지 못하게)
  const vLag = await readVessel(bad.vk);
  await send(`입금 반영 기간(${P.postingLag}초) 안에 다른 사람이 연체 표시: 연체 원금만 반영(상태·점수는 그대로)`, [I.markOverdue(payer.publicKey, bad.vk, fp(5), bad.group)], [payer]);
  v = await readVessel(bad.vk);
  check('반영 기간 안의 다른 사람 표시: 채권은 선지급 상태(1), 선박 이력(미결 연체, 점수)은 그대로',
    `${(await readNote(fp(5))).status} ${v.overdueOpen}건 ${v.score}점`, `1 ${vLag.overdueOpen}건 ${vLag.score}점`);
  check('그래도 연체 원금 13,000은 바로 인출용 순자산에서 빠진다', (await readConfig()).impairedPrincipal, 13_000n * USDC);
  await send(`입금 반영 기간 안에 다른 사람이 다시 연체 표시 시도`, [I.markOverdue(payer.publicKey, bad.vk, fp(5), bad.group)], [payer], { expectError: 'PostingLagNotOver' });
  await send('매입 금융회사가 연체 표시(자기 수금 계좌에 입금이 없는 것을 안다)', [I.markOverdue(admin.publicKey, bad.vk, fp(5), bad.group)], [admin]);
  v = await readVessel(bad.vk);
  check('선박 이력: 미결 연체, 점수', `${v.overdueOpen}건 ${v.score}점`, '1건 350점');
  let cfgO = await readConfig();
  check('연체 원금 13,000은 인출용 순자산에서 빠진다(두 번 넣지 않는다)', cfgO.impairedPrincipal, 13_000n * USDC);
  check('인출용 순자산 = 풀 현금 + 미상환 원금 − 연체 원금', cfgO.poolCash + cfgO.outstandingPrincipal - cfgO.impairedPrincipal, cfgO.poolCash);

  // 입항 확정에는 공개 입항 기록을 대조하는 자리 0이 꼭 들어가야 한다. 매입 금융회사 심사 담당 두 사람(자리 1·2)만으로는 확정되지 않는다
  const fakeArr = bad.last + 7;
  await send('공개 입항 기록 대조 자리(자리 0) 없이 매입 금융회사 심사 담당 두 사람(자리 1·2)만 입항에 서명',
    [I.attestPortCall(a1.publicKey, bad.vk, fakeArr), I.attestPortCall(a2.publicKey, bad.vk, fakeArr)], [a1, a2]);
  check('공개 기록 대조가 빠진 입항은 두 곳이 서명해도 세지 않는다(기항 2회 그대로)', (await readVessel(bad.vk)).callsConfirmed, 2);
  const t7b = await chainNow();
  await send('그 입항으로 채권 등록 시도', [I.registerNote(supplier.publicKey, bad.vk, fakeArr, fp(N.fake7), 1_000n * USDC, t7b - 1, t7b + 25, true)], [supplier], { expectError: 'PortCallUnattested' });

  const arrBack = (await chainNow()) - 2;
  await send('그 배가 다시 입항: 자리 0(공개 입항 기록 대조)', [I.attestPortCall(a0.publicKey, bad.vk, arrBack)], [a0]);
  check('한 곳만 서명하면 경보 없음', (await readCall(bad.vk, arrBack)).overdueAtArrival, 0);
  await send('그 배가 다시 입항: 자리 1', [I.attestPortCall(a1.publicKey, bad.vk, arrBack)], [a1]);
  const call = await readCall(bad.vk, arrBack);
  check('입항 확정 순간의 경보: 연체 건수', call.overdueAtArrival, 1);
  check('입항 확정 순간의 경보: 미상환 원금', call.outstandingAtArrival, 13_000n * USDC);

  await waitUntil(dueBad + P.writeoff, '상각 기한이 지나기를 기다린다');
  // 손실 13,000은 3층으로 나뉜다: 그 공급업체의 유보금 → 풀 공동 준비금(후순위 장부) → 선순위
  const R = await bal(RESERVE);
  const cfgB = await readConfig();
  const Sb = (await readSres(supplier.publicKey)).balance;
  const loss = 13_000n * USDC;
  const fromSup = min(loss, Sb);
  check('후순위 장부 = 준비금 금고 − 공급업체 유보금 합계(금고 잔액이 아니라 장부로 나눈다)', cfgB.juniorCash, R - cfgB.supplierReserveTotal);
  const fromPool = min(loss - fromSup, cfgB.juniorCash);
  const senior = loss - fromSup - fromPool;
  record.lossSplit = { total: String(loss), fromSupplierReserve: String(fromSup), fromSharedReserve: String(fromPool), senior: String(senior) };
  await send('상각(관리자인 매입 금융회사만 한다)', [I.close('write_off', admin.publicKey, supplier.publicKey, bad.vk, fp(5), mint, supToken, bad.group)], [admin]);
  const cfgA = await readConfig();
  check('공급업체 자기 유보금이 먼저 쓰인다(600)', (await readSres(supplier.publicKey)).balance, Sb - fromSup);
  check('준비금 금고에서 나간 돈 = 공급업체 유보금 + 공동 준비금', R - (await bal(RESERVE)), fromSup + fromPool);
  check('나머지가 선순위 손실', cfgA.seniorLossTotal - cfgB.seniorLossTotal, senior);
  check('공급업체 2의 유보금은 그대로', (await readSres(supplier2.publicKey)).balance, 200n * USDC);
  v = await readVessel(bad.vk);
  check('선박 이력: 부도 1건, 점수', `${v.defaults}건 ${v.score}점`, '1건 200점');
  const gBad = await readGroup(bad.group);
  check('채무자(이 배의 관리회사) 이력: 부도 1건, 점수', `${gBad.defaults}건 ${gBad.score}점`, '1건 200점');

  const t2 = await chainNow();
  await send('부도 선박 재심사 2곳', [I.attestScreening(a0.publicKey, bad.vk, false, LIST_HASH, t2 - 1, FLAG.unfavored, bad.group), I.attestScreening(a1.publicKey, bad.vk, false, LIST_HASH, t2 - 1, FLAG.unfavored, bad.group)], [a0, a1]);
  const t3 = await chainNow();
  await send('부도 선박의 새 채권 등록(이력 기록은 허용)', [I.registerNote(supplier.publicKey, bad.vk, arrBack, fp(6), 5_000n * USDC, t3 - 1, t3 + 25, true, bad.group), I.attachReceipt(supplier.publicKey, fp(6))], [supplier]);
  await verifyDoc(6, '인수증·적재허가서·발주서');
  await send('부도를 낸 채무자(이 배의 관리회사)에 대한 선지급 시도', [I.advance(supplier.publicKey, bad.vk, bad.group, fp(6), mint, supToken)], [supplier], { expectError: 'DebtorNotEligible' });

  section('[8] 같은 배, 같은 기항, 허가 한 건, 다른 채무자');
  // 합성 거래다(실제 회사와 무관). 세관 적재허가 한 건(금액합계 8,000)에 발주 회사가 다른 품목 두 줄이 적혀 있다.
  // 줄 1은 4,800(채무자 A: 외국 선박관리회사(합성)), 줄 2는 3,200(채무자 B: 외국 법인(합성)). docs/demo-case.md와 같은 숫자다.
  // 송장은 각 채무자 앞으로 나갔고(수신인이 "선장 및 선주"가 아니다) 만기가 같다. 채무자를 알면 배가 아니라 채무자의 이력으로 값을 매긴다.
  const DEBTOR_A = groupKey('DEMO-A');   // 가상의 식별자. 실제 회사 번호 형식을 흉내 내지 않는다
  const DEBTOR_B = groupKey('DEMO-B');
  const PERMIT_TOTAL = 8_000n * USDC;
  const short8 = (k) => k.toString('hex').slice(0, 8);
  const shared = await setupVessel(SHARED, FLAG.favored, 2);
  // 앞선 기항의 첫 거래: 쌍(공급업체 2×A, 공급업체 2×B)마다 한 건씩 금융 없이 기록만 하고, 업체가 제때 받았다고 신고한 뒤
  // 심사 담당 두 사람이 은행 입금을 확인해야 입금으로 닫힌 거래로 센다
  const t8 = await chainNow();
  const earlier = (n, debtor) => I.registerNote(supplier2.publicKey, shared.vk, shared.arrivals[0], fp(n), 1_000n * USDC, t8 - 3, t8 + 90, false, debtor);
  await send('앞선 기항의 첫 거래 두 건 등록(금융 없음): A 앞 1000, B 앞 1000, 인수증 해시 첨부',
    [earlier(N.firstA, DEBTOR_A), I.attachReceipt(supplier2.publicKey, fp(N.firstA)), earlier(N.firstB, DEBTOR_B), I.attachReceipt(supplier2.publicKey, fp(N.firstB))], [supplier2]);
  await send('매입 금융회사 심사 담당 두 사람(자리 1·2)이 첫 거래 두 건의 서류(발주 회사 포함)를 원본과 대조',
    [N.firstA, N.firstB].flatMap((n) => [I.verifyDocument(a1.publicKey, fp(n)), I.verifyDocument(a2.publicKey, fp(n))]), [a1, a2]);
  await send('첫 거래 두 건은 업체가 제때 받았다고 신고한다',
    [I.recordPayment(supplier2.publicKey, shared.vk, fp(N.firstA), 1_000n * USDC, DEBTOR_A), I.recordPayment(supplier2.publicKey, shared.vk, fp(N.firstB), 1_000n * USDC, DEBTOR_B)], [supplier2]);
  await attestPaid(supplier2, [[N.firstA, DEBTOR_A], [N.firstB, DEBTOR_B]], '매입 금융회사 심사 담당 두 사람(자리 1·2)이 두 건의 은행 입금을 확인');
  check('쌍마다 입금으로 닫힌 거래(공급업체 2×A, 공급업체 2×B)',
    `${(await readPair(supplier2.publicKey, DEBTOR_A)).closedPaid} ${(await readPair(supplier2.publicKey, DEBTOR_B)).closedPaid}`, '1 1');

  const due8 = (await chainNow()) + 40;
  await reg(supplier2, shared, 9, 4_800n * USDC, { due: due8, debtor: DEBTOR_A, total: PERMIT_TOTAL, ownerOrdered: false,
    label: `허가 건 ${short8(PERMIT8)}…(금액합계 8000)의 줄 1 등록: 액면 4800, 만기 40초, 수신 A(지문 ${short8(DEBTOR_A)}…)` });
  await reg(supplier2, shared, 10, 3_200n * USDC, { due: due8, debtor: DEBTOR_B, total: PERMIT_TOTAL, ownerOrdered: false,
    label: `같은 허가 건의 줄 2 등록: 액면 3200, 같은 만기, 수신 B(지문 ${short8(DEBTOR_B)}…)` });
  await reg(supplier2, shared, 11, 1n * USDC, { due: due8, total: PERMIT_TOTAL, ownerOrdered: false, expectError: 'PermitOverAllocated',
    label: '금액합계를 다 채운 허가 건에 줄 3(액면 1)을 더 붙이려는 시도' });
  await reg(supplier2, shared, 10, 3_200n * USDC, { due: due8, debtor: DEBTOR_B, total: PERMIT_TOTAL, ownerOrdered: false, expectError: 'already in use',
    label: '같은 허가 건의 줄 2를 한 번 더 등록하려는 시도' });
  const pm = await readPermit(PERMIT8);
  check('허가 건 하나에 채권 두 줄: 금액합계, 배정액, 줄 수', `${pm.totalFace / USDC} ${pm.allocated / USDC} ${pm.lines}`, '8000 8000 2');
  await send('직인된 인수증 해시 첨부(두 줄)', [I.attachReceipt(supplier2.publicKey, fp(9)), I.attachReceipt(supplier2.publicKey, fp(10))], [supplier2]);
  check('서류 대조 전에는 적어 낸 발주 회사를 채무자로 쓰지 않는다', (await readNote(fp(9))).debtorConfirmed, false);
  await send('매입 금융회사 심사 담당 두 사람(자리 1·2)이 두 줄의 인수증·적재허가서·발주서를 원본과 대조',
    [9, 10].flatMap((n) => [I.verifyDocument(a1.publicKey, fp(n)), I.verifyDocument(a2.publicKey, fp(n))]), [a1, a2]);
  let nA = await readNote(fp(9));
  let nB = await readNote(fp(10));
  check('두 채권은 같은 배, 같은 기항, 같은 허가 건, 같은 만기에 묶여 있다',
    nA.portCall.equals(nB.portCall) && nA.vesselKey.equals(nB.vesselKey) && nA.permitKey.equals(nB.permitKey) && `${nA.line}${nB.line}` === '12' && nA.dueTs === nB.dueTs, true);
  check('심사 담당 두 사람의 대조로 두 발주 회사가 확인됨', `${nA.debtorConfirmed} ${nB.debtorConfirmed}`, 'true true');
  await send('B의 채권을 A의 그룹 계정으로 돌려 선지급 시도', [I.advance(supplier2.publicKey, shared.vk, DEBTOR_A, fp(10), mint, sup2Token)], [supplier2], { expectError: 'ConstraintSeeds' });
  const advanceBoth = [I.advance(supplier2.publicKey, shared.vk, DEBTOR_A, fp(9), mint, sup2Token), I.advance(supplier2.publicKey, shared.vk, DEBTOR_B, fp(10), mint, sup2Token)];
  // 장면 7의 상각으로 공동 준비금(후순위)이 바닥났다. 미상환 원금의 15%가 받쳐 주지 않으면 새 선지급을 하지 않는다
  await send('후순위가 바닥난 채로 두 줄 선지급 시도', advanceBoth, [supplier2], { expectError: 'JuniorBelowMinimum' });
  // 바닥난 옛 지분이 남아 있으면 새 예치를 받지 않는다(가치 0인 지분이 새 돈을 나눠 갖지 않게). 먼저 0원에 소각한다
  const jrBefore = await bal(jrToken);
  await send('바닥난 옛 후순위 지분 소각(돌려받는 돈 0)', [I.junior('junior_withdraw', junior.publicKey, mint, jrToken, (await readJunior(junior.publicKey)).shares)], [junior]);
  check('옛 지분 소각 뒤 지분 장부와 돌려받은 돈', `${(await readJunior(junior.publicKey)).shares} ${(await bal(jrToken)) - jrBefore}`, '0 0');
  await give(jrToken, 1_000n * USDC);
  await send('후순위 보충 예치 1,000', [I.junior('junior_deposit', junior.publicKey, mint, jrToken, 1_000n * USDC)], [junior]);
  await send('A와 B의 채권을 함께 선지급(같은 날, 같은 만기)', advanceBoth, [supplier2]);
  nA = await readNote(fp(9));
  nB = await readNote(fp(10));
  const terms = (n) => `${n.advance / USDC} ${n.advance * 100n / n.face}% ${n.feeBps}`;
  check('A와 B: 둘 다 금융 이력이 없는 확인된 채무자라 같은 조건(선지급 금액, 비율, 수수료 bps)', `${terms(nA)} / ${terms(nB)}`, '3360 70% 120 / 2240 70% 120');
  let gA = await readGroup(DEBTOR_A);
  let gB = await readGroup(DEBTOR_B);
  check('미상환 선지급은 채무자별로 따로 센다(A, B)', `${gA.outstanding / USDC} ${gB.outstanding / USDC}`, '3360 2240');
  check('배의 미상환은 두 건 합계', (await readVessel(shared.vk)).outstanding, 5_600n * USDC);
  await send(`${REPAY}: B가 만기 전에 보낸 전액(3200)`, [await repayIx(supplier2, shared.vk, 10, 3_200n * USDC, DEBTOR_B, sup2Token)], [admin]);
  gB = await readGroup(DEBTOR_B);
  check('채무자 B의 이력: 정상 상환 1건, 점수', `${gB.onTime}건 ${gB.score}점`, '1건 540점');
  check('B의 채권이 닫혀도 허가 건의 배정액은 그대로다', (await readPermit(PERMIT8)).allocated, PERMIT_TOTAL);
  await waitUntil(Number(nA.dueTs) + P.grace + P.postingLag, 'A의 만기, 유예, 입금 반영 기간이 지나기를 기다린다');
  await send('채무자 그룹 계정을 빼고 연체 표시 시도(채무자 이력을 빼먹지 못한다)', [I.markOverdue(payer.publicKey, shared.vk, fp(9))], [payer], { expectError: 'AccountMismatch' });
  await send('A의 채권 연체 표시(입금 반영 기간이 지나면 누구나 호출 가능)', [I.markOverdue(payer.publicKey, shared.vk, fp(9), DEBTOR_A)], [payer]);
  gA = await readGroup(DEBTOR_A);
  check('채무자 A의 이력: 미결 연체, 점수', `${gA.overdueOpen}건 ${gA.score}점`, '1건 350점');
  gB = await readGroup(DEBTOR_B);
  check('채무자 B의 이력에는 흠이 없다', `${gB.overdueOpen}건 ${gB.score}점`, '0건 540점');
  v = await readVessel(shared.vk);
  check('배의 기록에는 연체가 열려 있는 동안 남는다(B의 정상 1건 +40, A의 미결 연체 −150, 미상환은 A의 몫)', `${v.overdueOpen}건 ${v.score}점 ${v.outstanding / USDC}`, '1건 390점 3360');
  // 데모 화면용: B는 전액 들어와 닫혔고 A는 만기가 지난 채 입금이 없는 순간의 기록(체인에서 읽은 값 그대로)
  nA = await readNote(fp(9));
  nB = await readNote(fp(10));
  const callS = await readCall(shared.vk, shared.last);
  const pmS = await readPermit(PERMIT8);
  const votes = (x) => x.toString(2).replace(/0/g, '').length;
  const side = (who, n, g) => ({ who, line: n.line, permitKey: n.permitKey.toString('hex'), debtor: n.debtorKey.toString('hex'), debtorConfirmed: n.debtorConfirmed,
    face: String(n.face), repaid: String(n.repaid), advance: String(n.advance), feeBps: n.feeBps, status: n.status, dueTs: Number(n.dueTs),
    evidence: n.evidence, receiptAttached: !n.receiptHash.equals(Buffer.alloc(32)), docVotes: votes(n.docVotes),
    groupOutstanding: String(g.outstanding), groupOverdueOpen: g.overdueOpen, groupScore: g.score });
  const twoDebtors = { synthetic: true, asOf: await chainNow(), threshold: (await readConfig()).threshold,
    vessel: { label: LABELS.shared, key: v.vkey.toString('hex'), overdueOpen: v.overdueOpen, score: v.score, outstanding: String(v.outstanding) },
    call: { arrival: Number(callS.arrival), arrivalVotes: votes(callS.arrivalVotes) },
    permit: { key: pmS.permitKey.toString('hex'), totalFace: String(pmS.totalFace), allocated: String(pmS.allocated), lines: pmS.lines },
    notes: [side('A', nA, gA), side('B', nB, gB)] };
  await send(`${REPAY}: A가 만기 뒤에 보낸 전액(4800)`, [await repayIx(supplier2, shared.vk, 9, 4_800n * USDC, DEBTOR_A, sup2Token)], [admin]);
  gA = await readGroup(DEBTOR_A);
  check('채무자 A의 이력: 지연 1건, 미결 연체 0건, 점수', `${gA.late}건 ${gA.overdueOpen}건 ${gA.score}점`, '1건 0건 440점');
  v = await readVessel(shared.vk);
  check('배의 이력: 정상 1건, 지연 1건, 미결 연체 0건, 점수', `${v.onTime}건 ${v.late}건 ${v.overdueOpen}건 ${v.score}점`, '1건 1건 0건 480점');

  section('[9] 같은 배의 다음 송장: A 앞, B 앞, 돈 낼 회사를 모를 때');
  // 같은 배가 다시 들어와 같은 공급업체가 새 허가 건(DEMO-PERMIT-02, 금액합계 9,000)으로 세 줄을 납품했다.
  // 줄마다 액면 3,000, 수신인은 선주가 아니다. A 앞, B 앞, 그리고 발주 회사 칸을 비운 줄.
  // 관문 2 설정에서는 돈 낼 회사를 확인하지 못한 셋째 줄을 사지 않는다.
  // 납품 시각은 등록 시각 − 3초로 적으므로, 입항 시각을 그보다 넉넉히 앞에 둔다(빠른 환경에서 정박 시간 밖으로 떨어지지 않게).
  const nextArr = (await chainNow()) - 10;
  await send('같은 배가 다시 입항(자리 0·1)', [I.attestPortCall(a0.publicKey, shared.vk, nextArr), I.attestPortCall(a1.publicKey, shared.vk, nextArr)], [a0, a1]);
  const next = { ...shared, last: nextArr };
  const LINE9 = 3_000n * USDC;
  const due9 = (await chainNow()) + 60;
  const lines9 = [[N.nextA, DEBTOR_A, 'A 앞'], [N.nextB, DEBTOR_B, 'B 앞'], [N.nextU, NO_GROUP, '발주 회사 칸 비움']];
  for (const [n, debtor, who] of lines9) {
    await reg(supplier2, next, n, LINE9, { due: due9, debtor, total: 3n * LINE9, ownerOrdered: false,
      label: `허가 건 ${short8(PERMIT9)}…(금액합계 9000)의 줄 ${noteRef(fp(n)).line} 등록: 액면 3000, ${who}` });
  }
  await send('인수증 해시 첨부(세 줄)', lines9.map(([n]) => I.attachReceipt(supplier2.publicKey, fp(n))), [supplier2]);
  await send('매입 금융회사 심사 담당 두 사람(자리 1·2)이 세 줄의 서류를 원본과 대조(셋째 줄은 발주 회사 칸이 비어 있다. 흐름은 거절 사유를 보이려고 이 줄에도 대조 서명을 했다. 실무에서는 발주 회사 칸이 빈 줄에 서명하지 않는다)',
    lines9.flatMap(([n]) => [I.verifyDocument(a1.publicKey, fp(n)), I.verifyDocument(a2.publicKey, fp(n))]), [a1, a2]);
  const known9 = lines9.filter(([, debtor]) => !debtor.equals(NO_GROUP));
  const [nU, , whoU] = lines9.find(([, debtor]) => debtor.equals(NO_GROUP));
  await send('A 앞과 B 앞 두 줄을 함께 선지급', known9.map(([n, debtor]) => I.advance(supplier2.publicKey, next.vk, debtor, fp(n), mint, sup2Token)), [supplier2]);
  await send('관문 2 설정에서는 돈 낼 회사를 확인하지 못한 송장을 사지 않는다', [I.advance(supplier2.publicKey, next.vk, next.group, fp(nU), mint, sup2Token)], [supplier2], { expectError: 'DebtorNotConfirmed' });
  const nextInvoices = [];
  for (const [n, debtor, who] of known9) {
    const nt = await readNote(fp(n));
    const score = (await readGroup(debtor)).score;
    nextInvoices.push({ who, debtorKnown: true, priceSource: 'debtor', score, tier: tierOf(score),
      face: String(nt.face), advance: String(nt.advance), feeBps: nt.feeBps, groupKey: nt.groupKey.toString('hex') });
    check(`${who}: 값을 매긴 이력의 점수, 등급, 선지급 비율, 수수료 bps`, `${score}점 ${tierOf(score)} ${nt.advance * 100n / nt.face}% ${nt.feeBps}`,
      { 'A 앞': '440점 C 65% 180', 'B 앞': '540점 B 70% 120' }[who]);
  }
  const ntU = await readNote(fp(nU));
  nextInvoices.push({ who: whoU, debtorKnown: false, refused: 'DebtorNotConfirmed', cancelled: true, face: String(ntU.face), advance: String(ntU.advance), feeBps: ntU.feeBps });
  check(`${whoU}: 사지 않았다(상태 0 = 등록됨, 선지급 0)`, `${ntU.status} ${ntU.advance}`, '0 0');
  // 발주 회사 칸을 비운 줄은 선지급 전에 관리자가 취소한다. 허가 건 배정액에서 그 액면이 빠져 같은 허가 건에 바로잡은 줄을 다시 올릴 수 있다
  await send('매입 금융회사(관리자)가 사지 않은 셋째 줄을 취소(선지급 전에만 된다. 허가 건 배정액에서 3000을 뺀다)', [I.cancelUnadvanced(admin.publicKey, next.vk, fp(nU), supplier2.publicKey, PERMIT9)], [admin]);
  let pm9 = await readPermit(PERMIT9);
  check('셋째 줄은 취소됨(상태 6), 허가 건 배정액과 줄 수', `${(await readNote(fp(nU))).status} ${pm9.allocated / USDC} ${pm9.lines}`, '6 6000 3');
  await reg(supplier2, next, N.nextFix, LINE9, { due: due9, debtor: DEBTOR_B, total: 3n * LINE9, ownerOrdered: false,
    label: `발주 회사 칸을 채운 줄을 같은 허가 건의 줄 ${noteRef(fp(N.nextFix)).line}로 다시 등록: 액면 3000, B 앞` });
  pm9 = await readPermit(PERMIT9);
  check('다시 등록한 뒤 허가 건 배정액과 줄 수', `${pm9.allocated / USDC} ${pm9.lines}`, '9000 4');
  // 풀을 온전히 돌려놓기 위해 산 두 줄은 만기 전에 갚고, 다시 올린 줄은 이 시연에서는 사지 않고 업체가 직접 받는다
  await send(`${REPAY}: A 앞과 B 앞 두 줄, 만기 전에 보낸 전액`, await Promise.all(known9.map(([n, debtor]) => repayIx(supplier2, next.vk, n, LINE9, debtor, sup2Token))), [admin]);
  // 관문 2에서는 금융을 쓰지 않는 줄도 서류 대조로 돈 낼 회사를 확인한 뒤에만 수금 신고를 받는다
  await send('인수증 해시 첨부(넷째 줄)', [I.attachReceipt(supplier2.publicKey, fp(N.nextFix))], [supplier2]);
  await send('입금이 들어온 날: 매입 금융회사 심사 담당 두 사람(자리 1·2)이 넷째 줄의 서류(발주 회사 B 포함)를 원본과 대조',
    [I.verifyDocument(a1.publicKey, fp(N.nextFix)), I.verifyDocument(a2.publicKey, fp(N.nextFix))], [a1, a2]);
  await send('다시 올린 넷째 줄은 이 시연에서는 사지 않는다. 업체가 직접 받았다고 신고한다(금융 없음)', [I.recordPayment(supplier2.publicKey, next.vk, fp(N.nextFix), LINE9, DEBTOR_B)], [supplier2]);
  check('네 줄의 끝(줄 1·2는 금고 상환, 줄 3은 취소, 줄 4는 업체 신고. 상태 2 = 닫힘, 6 = 취소)',
    (await Promise.all([...lines9.map(([n]) => n), N.nextFix].map(async (n) => (await readNote(fp(n))).status))).join(' '), '2 2 6 2');

  section('[10] 공급업체 유보금 돌려받기');
  await send('열린 채권이 남은 공급업체의 유보금 반환 시도', [I.release(supplier.publicKey, mint, supToken)], [supplier], { expectError: 'ReserveLocked' });
  const before2 = await bal(sup2Token);
  await send('열린 채권이 없는 공급업체 2가 유보금 반환', [I.release(supplier2.publicKey, mint, sup2Token)], [supplier2]);
  check('공급업체 2가 돌려받은 유보금(다섯 건: 200 + 96 + 64 + 60 × 2)', (await bal(sup2Token)) - before2, 480n * USDC);
  check('공급업체 유보금 합계가 처음으로 돌아온다', (await readConfig()).supplierReserveTotal, base.supplyTotal);

  section('[11] 멈춤: 새 위험만 막고 돈은 가두지 않는다');
  await send('관리자가 아닌 사람이 멈춤 시도', [I.setPaused(stranger.publicKey, true)], [stranger], { expectError: 'Unauthorized' });
  await send('관리자가 운영을 멈춘다', [I.setPaused(admin.publicKey, true)], [admin]);
  const t4 = await chainNow();
  await send('멈춘 동안 새 채권 등록 시도', [I.registerNote(supplier2.publicKey, good2.vk, good2.last, fp(8), 1_000n * USDC, t4 - 1, t4 + 25, true)], [supplier2], { expectError: 'Paused' });

  section('[12] 투자자 인출(멈춘 상태에서도 된다)');
  const shares = await bal(invShare);
  const vaultBefore = await bal(VAULT);
  const invBefore = await bal(invToken);
  await send('지분 전량 소각', [I.pool('withdraw', investor.publicKey, mint, invToken, invShare, shares)], [investor]);
  const got = (await bal(invToken)) - invBefore;
  check('투자자 회수액 = 풀 현금(100,000 + 수익 − 선순위 손실)', got, vaultBefore - STRAY);
  check('회수액 = 100,000 + 선순위 수익 466.2(액면 1만 네 건 × 84 + 장면 8의 두 줄 40.32 + 26.88 + 장면 9의 두 줄 37.8 + 25.2) − 선순위 손실 2,200', got,
    100_000n * USDC + 84n * 4n * USDC + 40_320_000n + 26_880_000n + 37_800_000n + 25_200_000n - (cfgA.seniorLossTotal - base.loss));
  check('지분 토큰 총량', (await getMint(conn, SHARE, 'confirmed', TOKEN)).supply, 0n);
  check('풀 현금(장부)', (await readConfig()).poolCash, 0n);
  check('금고에 남은 것은 던져 넣은 5뿐', await bal(VAULT), STRAY);
  await send('운영 재개', [I.setPaused(admin.publicKey, false)], [admin]);

  // 데모 화면용 스냅샷. 선박은 합성선 이름과 선박 지문으로 적는다(IMO 번호는 쓰지 않는다).
  const names = { good: '제때 갚는 배', once: '한 번만 들어온 배', trio: '그 밖의 선적국·용선자 명의 배', listed: '제재 명단에 오른 배', bad: '갚지 않은 배', good2: '다른 공급업체의 정상 건', shared: '채무자가 둘인 배' };
  const vs = [];
  for (const [k, label] of Object.entries(LABELS)) {
    const st = await readVessel(vesselKey(synthetic(label)));
    vs.push({ name: names[k], label, key: st.vkey.toString('hex'), flagTier: st.flagTier, sanctionListed: st.sanctionListed, callsConfirmed: st.callsConfirmed,
      onTime: st.onTime, late: st.late, shortPaid: st.shortPaid, reportedPaid: st.reportedPaid, reportedLate: st.reportedLate, overdueOpen: st.overdueOpen, defaults: st.defaults, outstanding: String(st.outstanding),
      lifetimeFace: String(st.lifetimeFace), noteCount: st.noteCount, score: st.score });
  }
  const cfgEnd = await readConfig();
  record.snapshots = {
    memberKeyForDemo: MEMBER_KEY.toString(),
    vessels: vs,
    pool: { vault: String(await bal(VAULT)), reserve: String(await bal(RESERVE)), fee: String(await bal(FEE)),
      seniorLossTotal: String(cfgEnd.seniorLossTotal), supplierReserveTotal: String(cfgEnd.supplierReserveTotal), outstandingPrincipal: String(cfgEnd.outstandingPrincipal),
      poolCash: String(cfgEnd.poolCash), impairedPrincipal: String(cfgEnd.impairedPrincipal),
      // 연체로 표시된 뒤 들어온 상환 중 입금일이 만기+유예 안이라 정상으로 센 건수(입금일 소급)
      backdatedRepayments: String(cfgEnd.backdatedRepayments) },
    params: Object.fromEntries(Object.entries(P).map(([k, x]) => [k, x])),
    twoDebtors,
    nextInvoices,
  };
  record.finishedAt = new Date().toISOString();
  record.solSpent = (solBefore - (await conn.getBalance(payer.publicKey))) / LAMPORTS_PER_SOL;
  record.summary = { transactions: record.steps.length, rejected: record.steps.filter((x) => x.rejected).length, checks: record.checks.length };
  if (CLUSTER === 'devnet') {
    record.explorer = `https://explorer.solana.com/address/${PROGRAM_ID.toBase58()}?cluster=devnet`;
    for (const st of record.steps) if (st.signature) st.explorer = `https://explorer.solana.com/tx/${st.signature}?cluster=devnet`;
  }
  const name = `${CLUSTER}-${record.startedAt.replace(/[:.]/g, '-')}.json`;
  writeFileSync(join(RUNS, name), JSON.stringify(record, null, 2));
  console.log(`\n완료: 트랜잭션 ${record.summary.transactions}건(그중 의도한 거절 ${record.summary.rejected}건), 확인 ${record.summary.checks}개 모두 일치, 수수료 ${record.solSpent.toFixed(4)} SOL`);
  console.log(`기록: runs/${name}`);
}

main().catch((e) => { console.error('\n실패:', e.message ?? e); process.exit(1); });
