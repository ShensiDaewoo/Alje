// 명령 50개: 계정 수·서명·쓰기 표시를 lib.rs 의 #[derive(Accounts)] 와, 데이터 길이를 함수 인자와 맞춰 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, type TransactionInstruction } from '@solana/web3.js';
import { ix, INSTRUCTION_NAMES, encodeParams, encodeConfigExt, CONFIG_EXT_SIZE, PROGRAM_ID, disc, noteFingerprint, notePda, pairPda, permitPda, CONFIG, type Params } from '../src/index.ts';
import { accountsStructs, instructionSigs } from './rust-parse.ts';

const k = () => Keypair.generate().publicKey;
const b32 = (n: number) => Buffer.alloc(32, n);
export const DEMO_PARAMS: Params = {
  minTenor: 20, maxTenor: 3600, grace: 5, writeoff: 15, screeningMaxAge: 3600, maxStay: 3600, registerWindow: 3600,
  protocolFeeShareBps: 3000, reserveBps: 50, vesselCapBps: 3000, docOnlyHaircutBps: 1000,
  flagHaircutBps: 500, ownerHaircutBps: 500, minCallsForAdvance: 2, supplierHoldBps: 200,
  supplierCapBps: 3000, recurrenceWindow: 3600, minCallGap: 10, feePeriod: 600, groupCapBps: 3000, juniorMinBps: 1500,
  unknownDebtorHaircutBps: 500, minPaidDealsBeforeAdvance: 1, portAttestorMask: 0b001, feeTierBps: [80, 120, 180, 0], requireConfirmedDebtor: true,
  bankChargeMax: 30_000_000n, postingLag: 8,
};

const close = { authority: k(), supplier: k(), vesselKey: b32(1), fp: b32(2), mint: k(), supplierToken: k(), group: b32(3), permitKey: b32(4) };
const BUILT: Record<string, TransactionInstruction> = {
  initialize: ix.initialize({ admin: k(), mint: k(), attestors: [k(), k(), k()], threshold: 2, params: DEMO_PARAMS }),
  init_pool: ix.initPool({ admin: k(), mint: k() }),
  register_member: ix.registerMember({ admin: k(), wallet: k(), role: 1 }),
  set_member_active: ix.setMemberActive({ admin: k(), wallet: k(), active: false, investorShare: k() }),
  set_investor_approved: ix.setInvestorApproved({ admin: k(), owner: k(), investorShare: k(), approved: true }),
  set_paused: ix.setPaused({ admin: k(), paused: true }),
  set_attestor: ix.setAttestor({ admin: k(), index: 1, attestor: k() }),
  propose_admin: ix.proposeAdmin({ admin: k(), newAdmin: k() }),
  accept_admin: ix.acceptAdmin({ newAdmin: k() }),
  open_vessel: ix.openVessel({ attestor: k(), vesselKey: b32(1) }),
  attest_screening: ix.attestScreening({ attestor: k(), vesselKey: b32(1), listed: false, listHash: b32(9), asOf: 100, flagTier: 1, groupKey: b32(3) }),
  attest_port_call: ix.attestPortCall({ attestor: k(), vesselKey: b32(1), arrival: 100 }),
  attest_departure: ix.attestDeparture({ attestor: k(), vesselKey: b32(1), arrival: 100, departure: 200 }),
  enroll_master_key: ix.enrollMasterKey({ attestor: k(), vesselKey: b32(1), arrival: 100, master: k() }),
  register_note: ix.registerNote({ supplier: k(), vesselKey: b32(1), arrival: 100, permitKey: b32(4), line: 1, permitTotal: 10n, face: 10n, deliveryTs: 101, dueTs: 200, ownerOrdered: true, debtorKey: b32(3) }),
  countersign_note: ix.countersignNote({ master: k(), vesselKey: b32(1), arrival: 100, fp: b32(2) }),
  attach_receipt: ix.attachReceipt({ supplier: k(), fp: b32(2), receiptHash: b32(5) }),
  verify_document: ix.verifyDocument({ attestor: k(), fp: b32(2) }),
  record_payment: ix.recordPayment({ supplier: k(), vesselKey: b32(1), fp: b32(2), amount: 5n, group: b32(3) }),
  attest_paid: ix.attestPaid({ attestor: k(), supplier: k(), fp: b32(2), group: b32(3) }),
  mark_overdue: ix.markOverdue({ caller: k(), vesselKey: b32(1), fp: b32(2), group: b32(3) }),
  open_dispute: ix.openDispute({ attestor: k(), vesselKey: b32(1), fp: b32(2), group: b32(3) }),
  resolve_dispute: ix.resolveDispute({ ...close, upheld: true }),
  cancel_unadvanced: ix.cancelUnadvanced({ authority: k(), supplier: k(), vesselKey: b32(1), fp: b32(2), permitKey: b32(4) }),
  dismiss_unadvanced_dispute: ix.dismissUnadvancedDispute({ authority: k(), supplier: k(), vesselKey: b32(1), fp: b32(2), permitKey: b32(4) }),
  deposit: ix.deposit({ investor: k(), mint: k(), investorToken: k(), investorShare: k(), amount: 1n }),
  withdraw: ix.withdraw({ investor: k(), mint: k(), investorToken: k(), investorShare: k(), shares: 1n }),
  advance: ix.advance({ supplier: k(), vesselKey: b32(1), fp: b32(2), group: b32(3), mint: k(), supplierToken: k() }),
  repay_note: ix.repayNote({ payer: k(), supplier: k(), vesselKey: b32(1), fp: b32(2), group: b32(3), mint: k(), payerToken: k(), supplierToken: k(), amount: 1n, paidOn: 100, remitRef: b32(6), bankCharge: 0n }),
  settle_short: ix.resolveDispute({ ...close, upheld: false }),
  write_off: ix.resolveDispute({ ...close, upheld: false }),
  junior_deposit: ix.juniorDeposit({ provider: k(), mint: k(), providerToken: k(), amount: 1n }),
  junior_withdraw: ix.juniorWithdraw({ provider: k(), mint: k(), providerToken: k(), shares: 1n }),
  write_down_worthless: ix.writeDownWorthless({ juniorOwner: k(), holderShare: k() }),
  release_supplier_reserve: ix.releaseSupplierReserve({ supplier: k(), mint: k(), supplierToken: k() }),
  init_config_ext: ix.initConfigExt({ admin: k(), ext: { docAttestorMask: 0b110, overdueAdminOnly: true } }),
  attest_paid_on: ix.attestPaidOn({ attestor: k(), supplier: k(), fp: b32(2), group: b32(3), paidOn: 100, remitRef: b32(6) }),
  set_debtor_key: ix.setDebtorKey({ attestor: k(), fp: b32(2), debtorKey: b32(3) }),
  consent_settle_short: ix.consentSettleShort({ supplier: k(), fp: b32(2), minRepaid: 5n }),
  attach_question_doc: ix.attachQuestionDoc({ supplier: k(), fp: b32(2), q: 5, hash: b32(7) }),
  attest_question: ix.attestQuestion({ attestor: k(), fp: b32(2), q: 7 }),
  approve_purchase: ix.approvePurchase({ attestor: k(), fp: b32(2), validSecs: 3600 }),
  revoke_purchase_approval: ix.revokePurchaseApproval({ authority: k(), fp: b32(2) }),
  mark_no_finance: ix.markNoFinance({ authority: k(), fp: b32(2) }),
  set_hold: ix.setHold({ admin: k(), fp: b32(2), kind: 1 }),
  clear_hold: ix.clearHold({ admin: k(), fp: b32(2) }),
  receive_buyback: ix.receiveBuyback({ supplier: k(), admin: k(), fp: b32(2), mint: k(), supplierToken: k(), amount: 5n, refHash: b32(8) }),
  book_supplier_debt: ix.bookSupplierDebt({ admin: k(), supplier: k(), fp: b32(2) }),
  withdraw_fees: ix.withdrawFees({ admin: k(), mint: k(), recipientToken: k(), amount: 5n }),
  check_stop: ix.checkStop({ caller: k() }),
  recompute_top: ix.recomputeTop({ caller: k(), groups: [] }),
  set_group_large: ix.setGroupLarge({ admin: k(), group: b32(3), large: true, ratingHash: b32(7) }),
  clear_stop: ix.clearStop({ admin: k(), evidenceHash: b32(9) }),
  set_pair_limit: ix.setPairLimit({ admin: k(), supplier: k(), group: b32(3), limit: 5n }),
  recover_written_off: ix.recoverWrittenOff({ payer: k(), supplier: k(), fp: b32(2), group: b32(3), mint: k(), payerToken: k(), supplierToken: k(), amount: 5n, paidOn: 100, remitRef: b32(6) }),
};
// settle_short·write_off 는 permit 자리를 비우므로 따로 만든다(계정 묶음은 resolve_dispute 와 같다)
BUILT.settle_short = ix.settleShort(close);
BUILT.write_off = ix.writeOff(close);

test('명령은 55개이고 lib.rs 의 #[program] 함수와 같다', () => {
  const sigs = instructionSigs(undefined, encodeParams(DEMO_PARAMS).length, CONFIG_EXT_SIZE);
  assert.equal(INSTRUCTION_NAMES.length, 55);
  for (const name of INSTRUCTION_NAMES) assert.ok(sigs[name], `lib.rs 에 ${name} 이 없다`);
  const extra = Object.keys(sigs).filter((n) => !(INSTRUCTION_NAMES as readonly string[]).includes(n));
  assert.deepEqual(extra, [], `클라이언트에 없는 명령: ${extra.join(', ')}`);
});

test('추가 설정 인코딩은 273바이트이고 프로그램이 적는 칸(set, 물러난 키)은 0으로 보낸다', () => {
  const b = encodeConfigExt({ docAttestorMask: 0b110, requireSupplierConsent: true });
  assert.equal(b.length, CONFIG_EXT_SIZE);
  assert.equal(b.length, 273);
  assert.deepEqual([...b.subarray(0, 7)], [0, 0b110, 0, 0, 1, 0, 0]);
  assert.ok(b.subarray(7).every((x) => x === 0));
  // P3 끝 35바이트: 유보금 상한(u16), 업체 부채 상계, 수수료 수령인
  const r = k();
  const c = encodeConfigExt({ supplierHoldCapBps: 500, debtOffset: true, feeRecipient: r });
  assert.equal(c.readUInt16LE(211), 500);
  assert.equal(c[213], 1);
  assert.deepEqual(c.subarray(214, 246), r.toBuffer());
  // P4 끝 1바이트: 쌍별 약정 한도 필수(G-019)
  assert.equal(c[246], 0);
  assert.equal(encodeConfigExt({ pairLimitRequired: true })[246], 1);
  // G-021 멈춤 기준 16바이트: u16 넷, u64 하나
  const st = encodeConfigExt({ stopOverdueBps: 500, stopDilutionBps: 300, stopCollectDays: 90, stopNewDropBps: 5000, stopMinNav: 7n });
  assert.deepEqual([247, 249, 251, 253].map((o) => st.readUInt16LE(o)), [500, 300, 90, 5000]);
  assert.equal(st.readBigUInt64LE(255), 7n);
  // G-020 한도 셋(u16)
  const lg = encodeConfigExt({ largeCapBps: 1000, largeTotalBps: 5000, top5Bps: 3000 });
  assert.deepEqual([263, 265, 267].map((o) => lg.readUInt16LE(o)), [1000, 5000, 3000]);
  // G-024 적립 기간(u32)
  assert.equal(encodeConfigExt({ incomeUnlockSecs: 5_184_000 }).readUInt32LE(269), 5_184_000);
});

test('상위 캐시 다시 세기: 그룹 계정을 remaining_accounts 로 읽기 전용으로 붙인다(G-020)', () => {
  const t = ix.recomputeTop({ caller: k(), groups: [b32(1), b32(2)] });
  assert.equal(t.keys.length, 4);
  assert.ok(t.keys.slice(2).every((x) => !x.isWritable && !x.isSigner));
});

test('닫는 명령: pair 를 주면 쌍 기록을 remaining_accounts 첫 자리(쓰기 가능)로 붙인다(G-019)', () => {
  const plain = ix.writeOff(close);
  const withPair = ix.writeOff({ ...close, pair: true });
  assert.equal(withPair.keys.length, plain.keys.length + 1);
  const last = withPair.keys[withPair.keys.length - 1];
  assert.ok(last.pubkey.equals(pairPda(close.supplier, close.group)));
  assert.equal(last.isWritable, true);
  assert.equal(last.isSigner, false);
});

test('보류 풀기: 새 만기가 없으면 Option 꼬리 1바이트, 있으면 9바이트', () => {
  const none = ix.clearHold({ admin: k(), fp: b32(2) });
  const some = ix.clearHold({ admin: k(), fp: b32(2), newDueTs: 1_700_000_000 });
  assert.deepEqual([...none.data.subarray(8)], [0]);
  assert.equal(some.data.length, 8 + 9);
  assert.equal(some.data[8], 1);
  assert.equal(some.data.readBigInt64LE(9), 1_700_000_000n);
});

test('설정값 인코딩은 88바이트(Params 필드 28개)', () => {
  assert.equal(encodeParams(DEMO_PARAMS).length, 88);
});

for (const name of INSTRUCTION_NAMES) {
  test(`${name}: 구분자, 계정 목록(서명·쓰기), 인자 길이`, () => {
    const structs = accountsStructs();
    const sigs = instructionSigs(undefined, encodeParams(DEMO_PARAMS).length, CONFIG_EXT_SIZE);
    const built = BUILT[name];
    assert.ok(built, `${name} 시험 입력이 없다`);
    assert.ok(built.programId.equals(PROGRAM_ID));
    const expectedDisc = createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
    assert.deepEqual(built.data.subarray(0, 8), expectedDisc);
    assert.deepEqual(disc(name), expectedDisc);
    const sig = sigs[name];
    assert.equal(built.data.length, 8 + sig.argBytes, '인자 바이트 수');
    const fields = structs[sig.accounts];
    assert.equal(built.keys.length, fields.length, `${sig.accounts} 계정 수`);
    fields.forEach((f, i) => {
      const meta = built.keys[i];
      const placeholder = f.optional && meta.pubkey.equals(PROGRAM_ID);
      // advance 의 준비금 금고는 프로그램이 쓰기를 요구하지 않지만(계정 목록을 바꾸지 않으려고) 업체 부채 상계(G-017)가 그리로 보내므로 쓰기로 넘긴다
      const writable = f.writable || (name === 'advance' && f.name === 'reserve_vault');
      assert.equal(meta.isSigner, f.signer, `${f.name} 서명 표시`);
      assert.equal(meta.isWritable, placeholder ? false : writable, `${f.name} 쓰기 표시`);
    });
  });
}

test('register_note 데이터: 지문 = sha256(허가 지문 ‖ 줄), 순서대로 들어간다', () => {
  const permit = b32(4);
  const i = ix.registerNote({ supplier: k(), vesselKey: b32(1), arrival: 100, permitKey: permit, line: 3, permitTotal: 9n, face: 7n, deliveryTs: 101, dueTs: 200, ownerOrdered: false, debtorKey: b32(3) });
  const fp = noteFingerprint(permit, 3);
  assert.deepEqual(i.data.subarray(8, 40), fp);
  assert.deepEqual(i.data.subarray(40, 72), permit);
  assert.equal(i.data.readUInt16LE(72), 3);
  assert.equal(i.data.readBigUInt64LE(74), 9n);
  assert.equal(i.data.readBigUInt64LE(82), 7n);
  assert.equal(i.data.readBigInt64LE(90), 101n);
  assert.equal(i.data.readBigInt64LE(98), 200n);
  assert.equal(i.data[138], 0); // owner_ordered
  assert.deepEqual(i.data.subarray(139, 171), b32(3));
  assert.ok(i.keys[6].pubkey.equals(notePda(fp)));
  assert.ok(i.keys[7].pubkey.equals(permitPda(permit)));
  assert.ok(i.keys[2].pubkey.equals(CONFIG));
});

test('repay_note 데이터: 금액, 입금일, 송금 참조, 은행 수수료', () => {
  const i = ix.repayNote({ payer: k(), supplier: k(), vesselKey: b32(1), fp: b32(2), group: b32(3), mint: k(), payerToken: k(), supplierToken: k(), amount: 5_975_000_000n, paidOn: 1_700_000_000, remitRef: b32(6), bankCharge: 25_000_000n });
  assert.equal(i.data.readBigUInt64LE(8), 5_975_000_000n);
  assert.equal(i.data.readBigInt64LE(16), 1_700_000_000n);
  assert.deepEqual(i.data.subarray(24, 56), b32(6));
  assert.equal(i.data.readBigUInt64LE(56), 25_000_000n);
});

test('선택 계정을 비우면 프로그램 주소로 채운다', () => {
  const i = ix.markOverdue({ caller: k(), vesselKey: b32(1), fp: b32(2), group: null });
  assert.ok(i.keys[4].pubkey.equals(PROGRAM_ID));
  assert.equal(i.keys[4].isWritable, false);
  const s = ix.setMemberActive({ admin: k(), wallet: k(), active: true });
  assert.ok(s.keys.slice(3).every((m) => m.pubkey.equals(PROGRAM_ID)));
  assert.ok(new PublicKey(PROGRAM_ID).equals(PROGRAM_ID));
});

test('attest_paid: 배 PDA 를 붙이면 다섯째 계정(쓰기)으로 들어간다', () => {
  const vk = b32(1);
  const withVessel = ix.attestPaid({ attestor: k(), supplier: k(), fp: b32(2), group: b32(3), vesselKey: vk });
  assert.equal(withVessel.keys.length, 5);
  assert.ok(withVessel.keys[4].isWritable && !withVessel.keys[4].isSigner);
  assert.equal(BUILT.attest_paid.keys.length, 4);
});
