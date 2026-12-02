// 항적 전체 흐름을 실제 검증기에서 돌린다.
//
//   node flow.mjs [RPC 주소]        기본값 http://127.0.0.1:8899
//
// 로컬 검증기에서는 SOL을 스스로 받는다. 그 밖의 클러스터(개발망 등)에서는 수도꼭지가 닫혀 있으므로
// PAYER_KEYPAIR=<SOL이 든 키 파일>을 줘야 한다. 전체 흐름에 약 0.5 SOL이 든다.
// 설정 계정은 프로그램당 하나라서, 처음 실행 때 만든 관리자·검증자 키와 시험용 달러 민트를
// runs/state-<클러스터>.json에 저장해 두고 다음 실행에서 다시 쓴다(이 파일은 저장소에 넣지 않는다).
// 선박 번호와 채권 지문은 실행마다 새로 뽑으므로 몇 번이든 다시 돌릴 수 있다.
//
// 시간을 건너뛸 수 없으므로 기간 설정을 초 단위로 짧게 잡는다(만기 25초, 유예 5초, 상각 15초).
// 실행 기록은 runs/ 아래 JSON으로 남는다.
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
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
const MEMBER_KEY = Buffer.from('hangjeok-demo-member-key');
const vesselKey = (imo) => createHmac('sha256', MEMBER_KEY).update(`VESSEL|${imo}`).digest();

const CONFIG = pda(Buffer.from('config'));
const VAULT = pda(Buffer.from('vault'));
const RESERVE = pda(Buffer.from('reserve'));
const FEE = pda(Buffer.from('fee'));
const SHARE = pda(Buffer.from('share'));
const memberPda = (w) => pda(Buffer.from('member'), pk(w));
const sresPda = (w) => pda(Buffer.from('sres'), pk(w));
const groupPda = (g) => pda(Buffer.from('group'), g);
const juniorPda = (w) => pda(Buffer.from('junior'), pk(w));
const permitPda = (k) => pda(Buffer.from('permit'), k);
// 허가 지문: 등록부 비밀키로 만든 HMAC(tools/fingerprint.py의 permit_key와 같은 방식). 시연용 키다.
const REGISTRY_KEY = Buffer.from('hangjeok-demo-registry-key');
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
    ['outstandingPrincipal', 'u64'], ['seniorLossTotal', 'u64'], ['noteCount', 'u64'], ['supplierReserveTotal', 'u64'], ['bump', 'u8'],
    ['poolCash', 'u64'], ['impairedPrincipal', 'u64'], ['paused', 'bool'], ['pendingAdmin', 'pk'], ['juniorSharesTotal', 'u64']],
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
    ['debtorKey', 'b32'], ['debtorConfirmed', 'bool'], ['permitKey', 'b32'], ['line', 'u16']],
  permit: [['permitKey', 'b32'], ['vesselKey', 'b32'], ['supplier', 'pk'], ['totalFace', 'u64'], ['allocated', 'u64'], ['lines', 'u16'], ['bump', 'u8']],
  sres: [['supplier', 'pk'], ['balance', 'u64'], ['openNotes', 'u32'], ['bump', 'u8'], ['outstanding', 'u64']],
  group: [['groupKey', 'b32'], ['outstanding', 'u64'], ['bump', 'u8'],
    ['onTime', 'u32'], ['late', 'u32'], ['shortPaid', 'u32'], ['overdueOpen', 'u32'], ['defaults', 'u32'], ['score', 'u16']],
  junior: [['owner', 'pk'], ['shares', 'u64'], ['bump', 'u8']],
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
    [acc(admin, true, true), acc(CONFIG, true), acc(mint), acc(SystemProgram.programId)],
    ...attestors.map(pk), u8(2), Buffer.from('KRPUS'),
    u32(p.minTenor), u32(p.maxTenor), u32(p.grace), u32(p.writeoff), u32(p.screeningMaxAge), u32(p.maxStay), u32(p.registerWindow),
    u16(p.protocolFeeShareBps), u16(p.reserveBps), u16(p.vesselCapBps), u16(p.docOnlyHaircutBps),
    u16(p.flagHaircutBps), u16(p.ownerHaircutBps), u16(p.minCallsForAdvance), u16(p.supplierHoldBps),
    u16(p.supplierCapBps), u32(p.recurrenceWindow), u32(p.minCallGap), u32(p.feePeriod), u16(p.groupCapBps), u16(p.juniorMinBps),
    u16(p.unknownDebtorHaircutBps)),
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
  recordPayment: (sup, vk, fp, amount) => ix('record_payment',
    [acc(sup, false, true), acc(CONFIG), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(sup), true)], u64(amount)),
  setPaused: (admin, paused) => ix('set_paused', [acc(admin, false, true), acc(CONFIG, true)], bool(paused)),
  // group: 선지급한 채권이면 그 채권의 채무자 그룹(필수). 선지급하지 않은 채권은 null(빈 자리는 프로그램 주소로 채운다).
  markOverdue: (vk, fp, group = null) => ix('mark_overdue',
    [acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), group ? acc(groupPda(group), true) : acc(PROGRAM_ID)]),
  pool: (name, inv, mint, invToken, invShare, amount) => ix(name,
    [acc(inv, false, true), acc(memberPda(inv)), acc(CONFIG, true), acc(mint), acc(SHARE, true), acc(VAULT, true), acc(invToken, true), acc(invShare, true), acc(TOKEN), acc(TOKEN)],
    u64(amount)),
  // group: 확인된 발주 회사가 있으면 그 회사, 없으면 배의 확정 그룹. 다른 그룹 계정을 넣으면 거절된다.
  advance: (sup, vk, group, fp, mint, supToken) => ix('advance',
    [acc(sup, true, true), acc(memberPda(sup)), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(sup), true),
      acc(groupPda(group), true), acc(mint), acc(VAULT, true), acc(supToken, true), acc(TOKEN), acc(SystemProgram.programId)]),
  junior: (name, provider, mint, provToken, amount) => ix(name,
    [acc(provider, true, true), acc(memberPda(provider)), acc(CONFIG, true), acc(juniorPda(provider), true), acc(mint), acc(RESERVE, true),
      acc(provToken, true), acc(TOKEN), acc(SystemProgram.programId)], u64(amount)),
  repay: (payer, supplier, vk, fp, mint, payerToken, supToken, amount, group = NO_GROUP) => ix('repay_note',
    [acc(payer, false, true), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(supplier), true), acc(groupPda(group), true), acc(mint),
      acc(payerToken, true), acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(supToken, true), acc(TOKEN)],
    u64(amount)),
  // 채권을 닫는 세 명령(상각, 감액 합의, 이의 판정)은 같은 계정 묶음을 쓴다.
  // 마지막 자리는 허가 건 계정이다. 이의가 받아들여져 취소할 때만 넣고, 이 흐름(상각)에서는 비워 둔다(프로그램 주소로 채운다).
  close: (name, authority, supplier, vk, fp, mint, supToken, group, ...data) => ix(name,
    [acc(authority, false, true), acc(CONFIG, true), acc(vesselPda(vk), true), acc(notePda(fp), true), acc(sresPda(supplier), true), acc(groupPda(group), true), acc(mint),
      acc(VAULT, true), acc(RESERVE, true), acc(FEE, true), acc(supToken, true), acc(TOKEN), acc(PROGRAM_ID)], ...data),
  release: (supplier, mint, supToken) => ix('release_supplier_reserve',
    [acc(supplier, false, true), acc(CONFIG, true), acc(sresPda(supplier), true), acc(mint), acc(RESERVE, true), acc(supToken, true), acc(TOKEN)]),
};

// ───────────── 시나리오 ─────────────
// 실행마다 새 선박 번호(체크섬이 맞는 가상의 IMO)와 새 지문을 쓴다. 실제 선박을 가리키지 않는다.
function randomImo() {
  const d = [9, ...Array.from({ length: 5 }, () => randomInt(10))];
  const check = d.reduce((a, x, i) => a + x * (7 - i), 0) % 10;
  return Number(d.join('') + check);
}
const IMOS = (() => { const s = new Set(); while (s.size < 7) s.add(randomImo()); return [...s]; })();
const [GOOD, ONCE, TRIO, LISTED, BAD, GOOD2, SHARED] = IMOS;
// 채권 n이 붙는 (허가 지문, 줄 번호). 0~8번은 허가 한 건에 채권 하나(줄 1)이고 허가 지문은 실행마다 새로 뽑는다.
// 9~11번은 장면 8의 허가 한 건(가상 허가번호 DEMO-PERMIT-01)의 줄 1~3이다.
const PERMIT8 = permitKey('DEMO-PERMIT-01', SHARED);
const REFS = [...Array.from({ length: 9 }, () => ({ permit: randomBytes(32), line: 1 })), ...[1, 2, 3].map((line) => ({ permit: PERMIT8, line }))];
const FPS = REFS.map((r) => noteFingerprint(r.permit, r.line));
const fp = (n) => FPS[n];
const noteRef = (f) => REFS[FPS.findIndex((x) => x.equals(f))];
const LIST_HASH = createHash('sha256').update('demo sanctions list 2026-12-02').digest();
const FLAG = { unknown: 0, favored: 1, unfavored: 2 };
const P = { minTenor: 20, maxTenor: 3600, grace: 5, writeoff: 15, screeningMaxAge: 3600, maxStay: 3600, registerWindow: 3600,
  protocolFeeShareBps: 3000, reserveBps: 100, vesselCapBps: 3000, docOnlyHaircutBps: 1000,
  flagHaircutBps: 500, ownerHaircutBps: 500, minCallsForAdvance: 2, supplierHoldBps: 200,
  supplierCapBps: 3000, recurrenceWindow: 3600, minCallGap: 10, feePeriod: 600, groupCapBps: 3000, juniorMinBps: 1500,
  unknownDebtorHaircutBps: 500 };

async function main() {
  console.log(`항적 전체 흐름 @ ${RPC}`);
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
  if (solBefore < 0.8 * LAMPORTS_PER_SOL) throw new Error(`수수료 지갑 잔액이 부족하다: ${solBefore / LAMPORTS_PER_SOL} SOL (0.8 이상 필요)`);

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
      || cfg.unknownDebtorHaircutBps !== P.unknownDebtorHaircutBps) {
      throw new Error('체인의 설정이 이 스크립트의 설정과 다르다(이전 버전으로 만든 설정이다). 새 검증기에서 다시 시작해야 한다');
    }
  } else {
    [admin, a0, a1, a2] = Array.from({ length: 4 }, () => Keypair.generate());
  }
  const [investor, supplier, supplier2, owner, master, stranger, junior] = Array.from({ length: 7 }, () => Keypair.generate());

  section('[0] 준비');
  const sol = (kp, amount) => SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: kp.publicKey, lamports: Math.round(amount * LAMPORTS_PER_SOL) });
  await send('참여자 지갑에 수수료용 SOL 배분', [
    sol(admin, configExists ? 0.02 : 0.08), ...[a0, a1, a2].map((k) => sol(k, 0.08)),
    ...[investor, supplier, supplier2, owner, master, stranger, junior].map((k) => sol(k, 0.04)),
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
  record.vessels = { good: GOOD, once: ONCE, trio: TRIO, listed: LISTED, bad: BAD, good2: GOOD2, shared: SHARED };
  record.vesselKeysOnChain = Object.fromEntries(Object.entries(record.vessels).map(([k, v]) => [k, vesselKey(v).toString('hex')]));

  section('[1] 풀 만들기');
  if (!configExists) {
    await send('설정: 검증자 3곳 중 2곳 합의, 선박 한도 30%, 다시 오는 배만(기항 2회), 공급업체 유보 2%', [I.initialize(admin.publicKey, mint, [a0, a1, a2].map((k) => k.publicKey), P)], [admin]);
    await send('금고 3개와 선순위 지분 토큰(Token-2022, 기본 동결)', [I.initPool(admin.publicKey, mint)], [admin]);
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
  const ownerToken = await tokenAcc(owner);
  const strangerToken = await tokenAcc(stranger);
  await give(strangerToken, 1n * USDC);
  await give(invToken, 100_000n * USDC);
  await give(jrToken, 10_000n * USDC);
  await give(ownerToken, 80_000n * USDC);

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
    const asOf = t - 5; // 두 검증자는 같은 명단·기준 시각·선적국 등급에 서명해야 표가 합쳐진다
    await send(`선박 계정 열기 (체인에는 선박 지문만: ${vk.toString('hex').slice(0, 12)}…)`, [I.openVessel(a0.publicKey, vk)], [a0]);
    await send(`제재 심사 2곳${listed ? '(명단에 있음)' : ''}, 선적국 등급 ${['미확인', '우대', '비우대'][flag]}`,
      [I.attestScreening(a0.publicKey, vk, listed, LIST_HASH, asOf, flag, group), I.attestScreening(a1.publicKey, vk, listed, LIST_HASH, asOf, flag, group)], [a0, a1]);
    const arrivals = [];
    for (let k = 0; k < calls; k++) {
      const arr = (await chainNow()) - 30 * (calls - k) - 5;
      arrivals.push(arr);
      await send(`부산 입항 증명 ${k + 1}/${calls}`, [I.attestPortCall(a0.publicKey, vk, arr), I.attestPortCall(a1.publicKey, vk, arr)], [a0, a1]);
    }
    return { vk, arrivals, last: arrivals[arrivals.length - 1], group };
  }
  const reg = async (sup, v, n, face, { dueIn = 25, ownerOrdered = true, label, debtor = NO_GROUP, total = face, expectError } = {}) => {
    const t = await chainNow();
    const arr = v.last;
    await send(label ?? `채권 등록: 액면 ${face / USDC}, 만기 ${dueIn}초, 수신인 ${ownerOrdered ? '선장 및 선주' : '용선자'}`,
      [I.registerNote(sup.publicKey, v.vk, arr, fp(n), face, t - 3, t + dueIn, ownerOrdered, debtor, total)], [sup], { expectError });
  };
  const verifyDoc = (n) =>
    send('검증자 2곳이 인수증·적재허가서를 원본과 대조', [I.verifyDocument(a0.publicKey, fp(n)), I.verifyDocument(a1.publicKey, fp(n))], [a0, a1]);
  const enrollMaster = (v) =>
    send('선장 서명 키 등록(검증자 2곳)', [I.enrollMasterKey(a0.publicKey, v.vk, v.last, master.publicKey), I.enrollMasterKey(a1.publicKey, v.vk, v.last, master.publicKey)], [a0, a1]);
  const payFull = (v, n, face, sup, supTok) =>
    send(`선주가 전액 상환(${face / USDC})`, [I.repay(owner.publicKey, sup.publicKey, v.vk, fp(n), mint, ownerToken, supTok, face, v.group)], [owner]);

  section('[2] 제때 갚는 배: 우대 선적국, 선장 서명, 소유자 명의');
  const OWNER_A = groupKey('IMO-COMPANY-0000001');   // 가상의 관리회사 번호
  const good = await setupVessel(GOOD, FLAG.favored, 2, { group: OWNER_A });
  await reg(supplier, good, 0, 10_000n * USDC);
  await send('검증자 한 곳만 선장 키를 올린다', [I.enrollMasterKey(a0.publicKey, good.vk, good.last, master.publicKey)], [a0]);
  await send('검증자 한 곳만 올린 키로 서명 시도', [I.countersign(master.publicKey, good.vk, good.last, fp(0))], [master], { expectError: 'BadMasterKey' });
  await send('두 번째 검증자가 같은 키에 서명', [I.enrollMasterKey(a1.publicKey, good.vk, good.last, master.publicKey)], [a1]);
  await send('같은 지문으로 다시 등록 시도', [I.registerNote(supplier.publicKey, good.vk, good.last, fp(0), 10_000n * USDC, (await chainNow()) - 3, (await chainNow()) + 25, true)], [supplier], { expectError: 'already in use' });
  await send('증빙 없이 선지급 시도', [I.advance(supplier.publicKey, good.vk, good.group, fp(0), mint, supToken)], [supplier], { expectError: 'NoEvidence' });
  await send('가짜 선장 키로 서명 시도', [I.countersign(stranger.publicKey, good.vk, good.last, fp(0))], [stranger], { expectError: 'BadMasterKey' });
  await send('선장 서명(정박 중)', [I.countersign(master.publicKey, good.vk, good.last, fp(0))], [master]);
  await send('선지급', [I.advance(supplier.publicKey, good.vk, good.group, fp(0), mint, supToken)], [supplier]);
  check('선지급(85%)', await bal(supToken), 8_500n * USDC);
  // 헐값 상환 공격: 아무나 0.000001만 넣고 채권을 닫아 손실을 풀에 넘기려 한다
  await send('외부인이 0.000001만 넣고 닫으려는 시도(돈은 받되 채권은 닫히지 않는다)', [I.repay(stranger.publicKey, supplier.publicKey, good.vk, fp(0), mint, strangerToken, supToken, 1n, good.group)], [stranger]);
  let n0 = await readNote(fp(0));
  check('채권은 여전히 열려 있다(상태 1 = 선지급됨)', n0.status, 1);
  check('선순위 손실 없음', (await readConfig()).seniorLossTotal - base.loss, 0n);
  const ownerBefore = await bal(ownerToken);
  await send('선주는 그 사실을 모른 채 액면 전액을 보낸다(남은 액면만 빠져나가고, 채우는 순간 닫힌다)', [I.repay(owner.publicKey, supplier.publicKey, good.vk, fp(0), mint, ownerToken, supToken, 10_000n * USDC, good.group)], [owner]);
  check('선주 계좌에서 실제로 나간 돈(액면 − 먼저 들어온 0.000001)', ownerBefore - (await bal(ownerToken)), 10_000n * USDC - 1n);
  check('공급업체가 받은 합계(선지급 8,500 + 잔액 1,220 − 유보 200)', await bal(supToken), 9_520n * USDC);
  check('공급업체 이름으로 쌓인 유보금', (await readSres(supplier.publicKey)).balance, 200n * USDC);
  check('수수료 금고(운영 몫 54)', (await bal(FEE)) - base.fee, 54n * USDC);
  check('풀 현금(원금 + 선순위 수익 126)', (await readConfig()).poolCash, 100_126n * USDC);
  check('금고 잔액 = 풀 현금 + 던져 넣은 5', await bal(VAULT), 100_126n * USDC + STRAY);
  let v = await readVessel(good.vk);
  check('선박 이력: 정상 상환 1건, 기항 2회, 점수', `${v.onTime}건 ${v.callsConfirmed}회 ${v.score}점`, '1건 2회 540점');

  section('[3] 다시 오는 배만: 한 번만 들어온 배는 선지급하지 않는다');
  const once = await setupVessel(ONCE, FLAG.favored, 1);
  await reg(supplier, once, 1, 10_000n * USDC, { dueIn: 90 });
  await send('직인된 인수증 해시 첨부', [I.attachReceipt(supplier.publicKey, fp(1))], [supplier]);
  await send('공급업체가 해시만 붙이고 선지급 시도(검증자 대조 전)', [I.advance(supplier.publicKey, once.vk, once.group, fp(1), mint, supToken)], [supplier], { expectError: 'NoEvidence' });
  await send('공급업체가 스스로 대조 서명 시도', [I.verifyDocument(supplier.publicKey, fp(1))], [supplier], { expectError: 'NotAttestor' });
  await verifyDoc(1);
  await send('기항이 1회뿐인 배에 선지급 시도', [I.advance(supplier.publicKey, once.vk, once.group, fp(1), mint, supToken)], [supplier], { expectError: 'VesselNotRecurring' });
  const splitArr = once.last + 3;
  await send('같은 정박을 3초 뒤 시각으로 한 번 더 올려 횟수를 부풀리려는 시도', [I.attestPortCall(a0.publicKey, once.vk, splitArr), I.attestPortCall(a1.publicKey, once.vk, splitArr)], [a0, a1], { expectError: 'BadArrivalOrder' });
  const onceArr2 = (await chainNow()) - 2;
  await send('같은 배가 다시 입항: 검증자 1', [I.attestPortCall(a0.publicKey, once.vk, onceArr2)], [a0]);
  check('한 곳만 서명한 입항은 세지 않는다', (await readVessel(once.vk)).callsConfirmed, 1);
  await send('같은 배가 다시 입항: 검증자 2', [I.attestPortCall(a1.publicKey, once.vk, onceArr2)], [a1]);
  check('입항이 확정되면 기항 2회', (await readVessel(once.vk)).callsConfirmed, 2);
  await send('선지급', [I.advance(supplier.publicKey, once.vk, once.group, fp(1), mint, supToken)], [supplier]);
  check('채무자를 모르는 건: 인수증만 75%에서 5%p 더 깎여 70%', (await readNote(fp(1))).advance, 7_000n * USDC);
  await payFull(once, 1, 10_000n * USDC, supplier, supToken);

  section('[4] 선적국과 수신인: 같은 증빙에서도 덜 준다');
  const trio = await setupVessel(TRIO, FLAG.unfavored, 2);
  await enrollMaster(trio);
  await reg(supplier, trio, 2, 10_000n * USDC, { dueIn: 90, ownerOrdered: false });
  await send('선장 서명(정박 중)', [I.countersign(master.publicKey, trio.vk, trio.last, fp(2))], [master]);
  await send('선지급', [I.advance(supplier.publicKey, trio.vk, trio.group, fp(2), mint, supToken)], [supplier]);
  const nTrio = await readNote(fp(2));
  check('선장 서명이 있어도 비우대 선적국(−5%p), 용선자 명의(−5%p), 채무자 미확인(−5%p)이면 70%', nTrio.advance, 7_000n * USDC);
  check('수신인이 선주가 아닌 주문으로 기록됨', nTrio.ownerOrdered, false);
  // 나눠 갚기: 4,000이 먼저 들어오면 그만큼 원금이 줄고, 나머지 6,000이 들어오는 순간 닫힌다
  await send('선주가 4,000 먼저 상환', [I.repay(owner.publicKey, supplier.publicKey, trio.vk, fp(2), mint, ownerToken, supToken, 4_000n * USDC, trio.group)], [owner]);
  check('돌아오지 않은 원금(7,000 − 4,000)', (await readVessel(trio.vk)).outstanding, 3_000n * USDC);
  check('채권은 아직 열려 있다', (await readNote(fp(2))).status, 1);
  await send('선주가 나머지 6,000 상환', [I.repay(owner.publicKey, supplier.publicKey, trio.vk, fp(2), mint, ownerToken, supToken, 6_000n * USDC, trio.group)], [owner]);
  check('채권이 닫혔다(상태 2 = 상환됨)', (await readNote(fp(2))).status, 2);
  check('공급업체 이름으로 쌓인 유보금(세 건)', (await readSres(supplier.publicKey)).balance, 600n * USDC);

  section('[5] 제재 명단에 오른 배');
  const listed = await setupVessel(LISTED, FLAG.unknown, 2, { listed: true });
  await send('제재 선박 채권 등록 시도', [I.registerNote(supplier.publicKey, listed.vk, listed.last, fp(3), 5_000n * USDC, (await chainNow()) - 3, (await chainNow()) + 25, true)], [supplier], { expectError: 'VesselSanctioned' });

  section('[6] 다른 공급업체의 유보금은 건드리지 않는다');
  const good2 = await setupVessel(GOOD2, FLAG.favored, 2, { group: OWNER_A });
  await enrollMaster(good2);
  await reg(supplier2, good2, 4, 10_000n * USDC, { dueIn: 90 });
  await send('선장 서명(정박 중)', [I.countersign(master.publicKey, good2.vk, good2.last, fp(4))], [master]);
  await send('선지급', [I.advance(supplier2.publicKey, good2.vk, good2.group, fp(4), mint, sup2Token)], [supplier2]);
  await payFull(good2, 4, 10_000n * USDC, supplier2, sup2Token);
  check('공급업체 2의 유보금', (await readSres(supplier2.publicKey)).balance, 200n * USDC);
  check('같은 관리회사의 두 배는 한 그룹으로 센다(갚은 뒤 그룹 미상환 0)', (await readGroup(OWNER_A)).outstanding, 0n);
  // 금융을 쓰지 않은 건의 수금 신고: 조회에는 보이지만 점수(선지급 조건)는 움직이지 않는다
  await reg(supplier2, good2, 7, 3_000n * USDC, { dueIn: 90, label: '금융을 쓰지 않는 채권 등록: 액면 3000' });
  const scoreBefore = (await readVessel(good2.vk)).score;
  await send('공급업체가 "받았다"고 신고', [I.recordPayment(supplier2.publicKey, good2.vk, fp(7), 3_000n * USDC)], [supplier2]);
  v = await readVessel(good2.vk);
  check('신고 이력 1건, 점수는 그대로', `${v.reportedPaid}건 ${v.score}점`, `1건 ${scoreBefore}점`);

  section('[7] 갚지 않는 배: 비우대 선적국, 용선자 명의, 인수증만');
  const bad = await setupVessel(BAD, FLAG.unfavored, 2, { group: groupKey('IMO-COMPANY-0000002') });
  await reg(supplier, bad, 5, 20_000n * USDC, { dueIn: 22, ownerOrdered: false });
  await send('직인된 인수증 해시 첨부(선장 서명 없음)', [I.attachReceipt(supplier.publicKey, fp(5))], [supplier]);
  await verifyDoc(5);
  await send('선지급', [I.advance(supplier.publicKey, bad.vk, bad.group, fp(5), mint, supToken)], [supplier]);
  const nBad = await readNote(fp(5));
  check('인수증만(−10%p) + 비우대 선적국(−5%p) + 용선자 명의(−5%p) = 65%', nBad.advance, 13_000n * USDC);
  await send('위험이 나가 있는 동안 후순위가 먼저 빠져나가려는 시도(미상환 원금의 15%는 남아야 한다)', [I.junior('junior_withdraw', junior.publicKey, mint, jrToken, 10_000n * USDC)], [junior], { expectError: 'JuniorLocked' });
  const dueBad = Number(nBad.dueTs);
  await send('만기 전 연체 표시 시도', [I.markOverdue(bad.vk, fp(5), bad.group)], [payer], { expectError: 'NotYetDue' });
  await waitUntil(dueBad + P.grace, '만기와 유예가 지나기를 기다린다');
  await send('연체 표시(누구나 호출 가능)', [I.markOverdue(bad.vk, fp(5), bad.group)], [payer]);
  v = await readVessel(bad.vk);
  check('선박 이력: 미결 연체, 점수', `${v.overdueOpen}건 ${v.score}점`, '1건 350점');
  let cfgO = await readConfig();
  check('연체 원금 13,000은 인출용 순자산에서 빠진다', cfgO.impairedPrincipal, 13_000n * USDC);
  check('인출용 순자산 = 풀 현금 + 미상환 원금 − 연체 원금', cfgO.poolCash + cfgO.outstandingPrincipal - cfgO.impairedPrincipal, cfgO.poolCash);

  const arrBack = (await chainNow()) - 2;
  await send('그 배가 다시 입항: 검증자 1', [I.attestPortCall(a0.publicKey, bad.vk, arrBack)], [a0]);
  check('한 곳만 서명하면 경보 없음', (await readCall(bad.vk, arrBack)).overdueAtArrival, 0);
  await send('그 배가 다시 입항: 검증자 2', [I.attestPortCall(a1.publicKey, bad.vk, arrBack)], [a1]);
  const call = await readCall(bad.vk, arrBack);
  check('입항 확정 순간의 경보: 연체 건수', call.overdueAtArrival, 1);
  check('입항 확정 순간의 경보: 미상환 원금', call.outstandingAtArrival, 13_000n * USDC);

  await waitUntil(dueBad + P.writeoff, '상각 기한이 지나기를 기다린다');
  // 손실 13,000은 3층으로 나뉜다: 그 공급업체의 유보금 → 풀 공동 준비금 → 선순위
  const R = await bal(RESERVE);
  const cfgB = await readConfig();
  const Sb = (await readSres(supplier.publicKey)).balance;
  const loss = 13_000n * USDC;
  const fromSup = min(loss, Sb);
  const fromPool = min(loss - fromSup, R - cfgB.supplierReserveTotal);
  const senior = loss - fromSup - fromPool;
  record.lossSplit = { total: String(loss), fromSupplierReserve: String(fromSup), fromSharedReserve: String(fromPool), senior: String(senior) };
  await send('상각(누구나 호출 가능)', [I.close('write_off', payer.publicKey, supplier.publicKey, bad.vk, fp(5), mint, supToken, bad.group)], [payer]);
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
  await send('부도 선박의 새 채권 등록(이력 기록은 허용)', [I.registerNote(supplier.publicKey, bad.vk, arrBack, fp(6), 5_000n * USDC, t3 - 1, t3 + 25, true), I.attachReceipt(supplier.publicKey, fp(6))], [supplier]);
  await verifyDoc(6);
  await send('부도를 낸 채무자(이 배의 관리회사)에 대한 선지급 시도', [I.advance(supplier.publicKey, bad.vk, bad.group, fp(6), mint, supToken)], [supplier], { expectError: 'DebtorNotEligible' });

  section('[8] 같은 배, 같은 기항, 허가 한 건, 다른 채무자');
  // 합성 거래다(실제 회사와 무관). 세관 적재허가 한 건(금액합계 8,000)에 발주 회사가 다른 품목 두 줄이 적혀 있다.
  // 줄 1은 4,800(채무자 A: 선박관리회사), 줄 2는 3,200(채무자 B: 정기선사의 한국법인). docs/demo-case.md와 같은 숫자다.
  // 채무자를 알면 배가 아니라 채무자의 이력으로 값을 매긴다.
  const DEBTOR_A = groupKey('DEMO-A');   // 가상의 식별자. 실제 회사 번호 형식을 흉내 내지 않는다
  const DEBTOR_B = groupKey('DEMO-B');
  const PERMIT_TOTAL = 8_000n * USDC;
  const short8 = (k) => k.toString('hex').slice(0, 8);
  const shared = await setupVessel(SHARED, FLAG.favored, 2);
  await reg(supplier2, shared, 9, 4_800n * USDC, { dueIn: 30, debtor: DEBTOR_A, total: PERMIT_TOTAL,
    label: `허가 건 ${short8(PERMIT8)}…(금액합계 8000)의 줄 1 등록: 액면 4800, 만기 30초, 발주 회사 A(지문 ${short8(DEBTOR_A)}…)` });
  await reg(supplier2, shared, 10, 3_200n * USDC, { dueIn: 150, debtor: DEBTOR_B, total: PERMIT_TOTAL,
    label: `같은 허가 건의 줄 2 등록: 액면 3200, 만기 150초, 발주 회사 B(지문 ${short8(DEBTOR_B)}…)` });
  await reg(supplier2, shared, 11, 1n * USDC, { dueIn: 150, total: PERMIT_TOTAL, expectError: 'PermitOverAllocated',
    label: '금액합계를 다 채운 허가 건에 줄 3(액면 1)을 더 붙이려는 시도' });
  await reg(supplier2, shared, 10, 3_200n * USDC, { dueIn: 150, debtor: DEBTOR_B, total: PERMIT_TOTAL, expectError: 'already in use',
    label: '같은 허가 건의 줄 2를 한 번 더 등록하려는 시도' });
  const pm = await readPermit(PERMIT8);
  check('허가 건 하나에 채권 두 줄: 금액합계, 배정액, 줄 수', `${pm.totalFace / USDC} ${pm.allocated / USDC} ${pm.lines}`, '8000 8000 2');
  await send('직인된 인수증 해시 첨부(두 줄)', [I.attachReceipt(supplier2.publicKey, fp(9)), I.attachReceipt(supplier2.publicKey, fp(10))], [supplier2]);
  check('검증자 대조 전에는 적어 낸 발주 회사를 채무자로 쓰지 않는다', (await readNote(fp(9))).debtorConfirmed, false);
  await verifyDoc(9);
  await verifyDoc(10);
  let nA = await readNote(fp(9));
  let nB = await readNote(fp(10));
  check('두 채권은 같은 배, 같은 기항, 같은 허가 건에 묶여 있다',
    nA.portCall.equals(nB.portCall) && nA.vesselKey.equals(nB.vesselKey) && nA.permitKey.equals(nB.permitKey) && `${nA.line}${nB.line}` === '12', true);
  check('검증자 2곳의 대조로 두 발주 회사가 확인됨', `${nA.debtorConfirmed} ${nB.debtorConfirmed}`, 'true true');
  await send('A의 채권(줄 1) 선지급', [I.advance(supplier2.publicKey, shared.vk, DEBTOR_A, fp(9), mint, sup2Token)], [supplier2]);
  nA = await readNote(fp(9));
  check('A: 처음 거래하는 확인된 채무자의 조건(선지급 금액, 비율, 수수료 bps)', `${nA.advance / USDC} ${nA.advance * 100n / nA.face}% ${nA.feeBps}`, '3600 75% 180');
  await waitUntil(Number(nA.dueTs) + P.grace, 'A의 만기와 유예가 지나기를 기다린다');
  await send('채무자 그룹 계정을 빼고 연체 표시 시도(채무자 이력을 빼먹지 못한다)', [I.markOverdue(shared.vk, fp(9))], [payer], { expectError: 'AccountMismatch' });
  await send('A의 채권 연체 표시', [I.markOverdue(shared.vk, fp(9), DEBTOR_A)], [payer]);
  let gA = await readGroup(DEBTOR_A);
  check('채무자 A의 이력: 미결 연체, 점수', `${gA.overdueOpen}건 ${gA.score}점`, '1건 350점');
  v = await readVessel(shared.vk);
  check('배의 기록에도 연체가 남는다(배 점수로 매긴다면 C등급)', `${v.overdueOpen}건 ${v.score}점`, '1건 350점');
  await send('B의 채권을 A의 그룹 계정으로 돌려 선지급 시도', [I.advance(supplier2.publicKey, shared.vk, DEBTOR_A, fp(10), mint, sup2Token)], [supplier2], { expectError: 'ConstraintSeeds' });
  await send('B의 채권(줄 2) 선지급', [I.advance(supplier2.publicKey, shared.vk, DEBTOR_B, fp(10), mint, sup2Token)], [supplier2]);
  nB = await readNote(fp(10));
  check('B: 같은 배·같은 기항·같은 허가 건이지만 처음 조건 그대로(선지급 금액, 비율, 수수료 bps)', `${nB.advance / USDC} ${nB.advance * 100n / nB.face}% ${nB.feeBps}`, '2400 75% 180');
  gA = await readGroup(DEBTOR_A);
  let gB = await readGroup(DEBTOR_B);
  check('미상환 선지급은 채무자별로 따로 센다(A, B)', `${gA.outstanding / USDC} ${gB.outstanding / USDC}`, '3600 2400');
  check('채무자 B의 이력에는 흠이 없다', `${gB.overdueOpen}건 ${gB.score}점`, '0건 500점');
  v = await readVessel(shared.vk);
  check('배의 기록에는 연체 1건이 남는다(미상환은 두 건 합계)', `${v.overdueOpen}건 ${v.outstanding / USDC}`, '1건 6000');
  await send('B는 만기 전에 전액 상환(3200)', [I.repay(owner.publicKey, supplier2.publicKey, shared.vk, fp(10), mint, ownerToken, sup2Token, 3_200n * USDC, DEBTOR_B)], [owner]);
  gB = await readGroup(DEBTOR_B);
  check('채무자 B의 이력: 정상 상환 1건, 점수', `${gB.onTime}건 ${gB.score}점`, '1건 540점');
  check('B의 채권이 닫혀도 허가 건의 배정액은 그대로다', (await readPermit(PERMIT8)).allocated, PERMIT_TOTAL);
  // 데모 화면용: B는 전액 들어와 닫혔고 A는 만기가 지난 채 입금이 없는 순간의 기록(체인에서 읽은 값 그대로)
  nA = await readNote(fp(9));
  nB = await readNote(fp(10));
  gA = await readGroup(DEBTOR_A);
  v = await readVessel(shared.vk);
  const callS = await readCall(shared.vk, shared.last);
  const pmS = await readPermit(PERMIT8);
  const votes = (x) => x.toString(2).replace(/0/g, '').length;
  const side = (who, n, g) => ({ who, line: n.line, permitKey: n.permitKey.toString('hex'), debtor: n.debtorKey.toString('hex'), debtorConfirmed: n.debtorConfirmed,
    face: String(n.face), repaid: String(n.repaid), advance: String(n.advance), feeBps: n.feeBps, status: n.status, dueTs: Number(n.dueTs),
    evidence: n.evidence, receiptAttached: !n.receiptHash.equals(Buffer.alloc(32)), docVotes: votes(n.docVotes),
    groupOutstanding: String(g.outstanding), groupOverdueOpen: g.overdueOpen, groupScore: g.score });
  const twoDebtors = { synthetic: true, asOf: await chainNow(), threshold: (await readConfig()).threshold,
    vessel: { imo: SHARED, key: v.vkey.toString('hex'), overdueOpen: v.overdueOpen, score: v.score, outstanding: String(v.outstanding) },
    call: { arrival: Number(callS.arrival), arrivalVotes: votes(callS.arrivalVotes) },
    permit: { key: pmS.permitKey.toString('hex'), totalFace: String(pmS.totalFace), allocated: String(pmS.allocated), lines: pmS.lines },
    notes: [side('A', nA, gA), side('B', nB, gB)] };
  // 풀을 온전히 돌려놓기 위해 A도 뒤늦게 갚는다(화면의 기록은 위 순간의 것이다)
  await send('A가 뒤늦게 전액 상환(4800)', [I.repay(owner.publicKey, supplier2.publicKey, shared.vk, fp(9), mint, ownerToken, sup2Token, 4_800n * USDC, DEBTOR_A)], [owner]);
  gA = await readGroup(DEBTOR_A);
  check('채무자 A의 이력: 지연 1건, 미결 연체 0건, 점수', `${gA.late}건 ${gA.overdueOpen}건 ${gA.score}점`, '1건 0건 440점');
  v = await readVessel(shared.vk);
  check('배의 이력: 정상 1건, 지연 1건, 미결 연체 0건, 점수', `${v.onTime}건 ${v.late}건 ${v.overdueOpen}건 ${v.score}점`, '1건 1건 0건 480점');

  section('[9] 공급업체 유보금 돌려받기');
  await send('열린 채권이 남은 공급업체의 유보금 반환 시도', [I.release(supplier.publicKey, mint, supToken)], [supplier], { expectError: 'ReserveLocked' });
  const before2 = await bal(sup2Token);
  await send('열린 채권이 없는 공급업체 2가 유보금 반환', [I.release(supplier2.publicKey, mint, sup2Token)], [supplier2]);
  check('공급업체 2가 돌려받은 유보금(세 건: 200 + 96 + 64)', (await bal(sup2Token)) - before2, 360n * USDC);
  check('공급업체 유보금 합계가 처음으로 돌아온다', (await readConfig()).supplierReserveTotal, base.supplyTotal);

  section('[10] 멈춤: 새 위험만 막고 돈은 가두지 않는다');
  await send('관리자가 아닌 사람이 멈춤 시도', [I.setPaused(stranger.publicKey, true)], [stranger], { expectError: 'Unauthorized' });
  await send('관리자가 운영을 멈춘다', [I.setPaused(admin.publicKey, true)], [admin]);
  const t4 = await chainNow();
  await send('멈춘 동안 새 채권 등록 시도', [I.registerNote(supplier2.publicKey, good2.vk, good2.last, fp(8), 1_000n * USDC, t4 - 1, t4 + 25, true)], [supplier2], { expectError: 'Paused' });

  section('[11] 투자자 인출(멈춘 상태에서도 된다)');
  const shares = await bal(invShare);
  const vaultBefore = await bal(VAULT);
  const invBefore = await bal(invToken);
  await send('지분 전량 소각', [I.pool('withdraw', investor.publicKey, mint, invToken, invShare, shares)], [investor]);
  const got = (await bal(invToken)) - invBefore;
  check('투자자 회수액 = 풀 현금(100,000 + 수익 − 선순위 손실)', got, vaultBefore - STRAY);
  check('회수액 = 100,000 + 선순위 수익 604.8(액면 1만 네 건 × 126 + 장면 8의 두 줄 60.48 + 40.32) − 선순위 손실 2,000', got,
    100_000n * USDC + 126n * 4n * USDC + 60_480_000n + 40_320_000n - (cfgA.seniorLossTotal - base.loss));
  check('지분 토큰 총량', (await getMint(conn, SHARE, 'confirmed', TOKEN)).supply, 0n);
  check('풀 현금(장부)', (await readConfig()).poolCash, 0n);
  check('금고에 남은 것은 던져 넣은 5뿐', await bal(VAULT), STRAY);
  await send('운영 재개', [I.setPaused(admin.publicKey, false)], [admin]);

  // 데모 화면용 스냅샷. 선박은 IMO가 아니라 선박 지문으로 적는다.
  const names = { good: '제때 갚는 배', once: '한 번만 들어온 배', trio: '비우대 선적국·용선자 명의 배', listed: '제재 명단에 오른 배', bad: '갚지 않은 배', good2: '다른 공급업체의 정상 건', shared: '채무자가 둘인 배(시연선 V-01)' };
  const vs = [];
  for (const [k, imo] of Object.entries(record.vessels)) {
    const st = await readVessel(vesselKey(imo));
    vs.push({ name: names[k], imo, key: st.vkey.toString('hex'), flagTier: st.flagTier, sanctionListed: st.sanctionListed, callsConfirmed: st.callsConfirmed,
      onTime: st.onTime, late: st.late, shortPaid: st.shortPaid, reportedPaid: st.reportedPaid, reportedLate: st.reportedLate, overdueOpen: st.overdueOpen, defaults: st.defaults, outstanding: String(st.outstanding),
      lifetimeFace: String(st.lifetimeFace), noteCount: st.noteCount, score: st.score });
  }
  const cfgEnd = await readConfig();
  record.snapshots = {
    memberKeyForDemo: MEMBER_KEY.toString(),
    vessels: vs,
    pool: { vault: String(await bal(VAULT)), reserve: String(await bal(RESERVE)), fee: String(await bal(FEE)),
      seniorLossTotal: String(cfgEnd.seniorLossTotal), supplierReserveTotal: String(cfgEnd.supplierReserveTotal), outstandingPrincipal: String(cfgEnd.outstandingPrincipal),
      poolCash: String(cfgEnd.poolCash), impairedPrincipal: String(cfgEnd.impairedPrincipal) },
    params: Object.fromEntries(Object.entries(P).map(([k, x]) => [k, x])),
    twoDebtors,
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
