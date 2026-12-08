// 계정 해독: state.rs 의 필드 형식 순서와 맞는지, 인코딩·해독이 되돌아오는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { SCHEMAS, accountSize, decodeAccount, encodeAccount, ACCOUNT_DISC, accountDisc, CONFIG_EXT_SIZE, CONFIG_EXT_KEYS, CONFIG_TAIL_SIZE } from '../src/index.ts';
import { stateLayouts, typeSize } from './rust-parse.ts';

const RUST_OF: Record<string, string> = {
  u8: 'u8', bool: 'bool', u16: 'u16', u32: 'u32', u64: 'u64', i64: 'i64', pk: 'Pubkey', pk3: '[Pubkey; 3]', pk6: '[Pubkey; 6]', b5: '[u8; 5]', b8: '[u8; 8]', b32: '[u8; 32]', i64x4: '[i64; 4]', u16x4: '[u16; 4]', month4: '[MonthStat; 4]', top8: '[TopEntry; 8]',
};

for (const name of Object.keys(SCHEMAS)) {
  test(`${name}: 필드 형식 순서가 state.rs 와 같다`, () => {
    const rust = stateLayouts()[name];
    assert.ok(rust, `state.rs 에 ${name} 이 없다`);
    const ours = SCHEMAS[name].map(([, t]) => RUST_OF[t]);
    assert.deepEqual(ours, rust);
    assert.equal(accountSize(name as never), 8 + rust.reduce((a, t) => a + typeSize(t), 0));
  });
}

test('MonthStat(G-021): state.rs 필드 형식 순서가 해독기와 같다(44바이트)', () => {
  assert.deepEqual(stateLayouts().MonthStat, ['u32', 'u64', 'u64', 'u64', 'u32', 'u64', 'u32']);
  assert.deepEqual(stateLayouts().TopEntry, ['[u8; 32]', 'u64']);
});

test('구분자 = sha256("account:이름")의 앞 8바이트', () => {
  assert.equal(ACCOUNT_DISC.Note.toString('hex'), accountDisc('Note').toString('hex'));
  assert.notDeepEqual(ACCOUNT_DISC.Note, ACCOUNT_DISC.Vessel);
});

test('Note: 인코딩 → 해독이 되돌아온다', () => {
  const supplier = Keypair.generate().publicKey;
  const v = {
    fingerprint: Buffer.alloc(32, 1), supplier, vesselKey: Buffer.alloc(32, 2), portCall: Keypair.generate().publicKey, face: 12_000_000_000n,
    deliveryTs: 1_700_000_000n, dueTs: 1_700_000_180n, docHash: Buffer.alloc(32, 3), receiptHash: Buffer.alloc(32, 4), evidence: 1, ownerOrdered: true,
    status: 1, prevStatus: 0, advance: 8_400_000_000n, feeBps: 120, repaid: 0n, settledTs: 0n, bump: 254, docVotes: 0b110, advancedTs: 1_700_000_010n,
    impaired: false, feePeriods: 0, groupKey: Buffer.alloc(32, 5), disputeVotes: 0, debtorKey: Buffer.alloc(32, 5), debtorConfirmed: true,
    permitKey: Buffer.alloc(32, 6), line: 2, paidVotes: 0, bankCharge: 0n, paidOn: 0n, remitRef: Buffer.alloc(32, 0),
  };
  const back = decodeAccount('Note', encodeAccount('Note', v));
  assert.ok(back.supplier.equals(supplier));
  assert.equal(back.face, 12_000_000_000n);
  assert.equal(back.docVotes, 0b110);
  assert.equal(back.line, 2);
  assert.equal(back.debtorConfirmed, true);
  assert.deepEqual(back.permitKey, Buffer.alloc(32, 6));
});

test('Config: 설정값과 장부가 제자리에 해독된다', () => {
  const admin = Keypair.generate().publicKey;
  const data = encodeAccount('Config', { admin, threshold: 2, minTenor: 21, postingLag: 9, feeTierBps: [80, 120, 180, 0], bankChargeMax: 30_000_000n,
    requireConfirmedDebtor: true, poolCash: 2_400_000_000_000n, juniorCash: 600_000_000_000n, backdatedRepayments: 3n, paused: true });
  const c = decodeAccount('Config', data);
  assert.ok(c.admin.equals(admin));
  assert.equal(c.threshold, 2);
  assert.equal(c.minTenor, 21);
  assert.equal(c.postingLag, 9);
  assert.deepEqual(c.feeTierBps, [80, 120, 180, 0]);
  assert.equal(c.bankChargeMax, 30_000_000n);
  assert.equal(c.poolCash, 2_400_000_000_000n);
  assert.equal(c.juniorCash, 600_000_000_000n);
  assert.equal(c.backdatedRepayments, 3n);
  assert.equal(c.paused, true);
});

test('Config: 추가 설정(273바이트)과 멈춤 통계·상위 캐시·잠긴 수익은 맨 끝이고 앞 칸의 자리는 그대로다', () => {
  // 7회차 전 Config 는 backdatedRepayments 로 끝났다. 그 길이 + 211 = 지금 길이
  const fields = SCHEMAS.Config.map(([f]) => f);
  const extStart = fields.indexOf('extSet');
  assert.equal(fields[extStart - 1], 'backdatedRepayments');
  assert.deepEqual(fields.slice(extStart, extStart + CONFIG_EXT_KEYS.length), CONFIG_EXT_KEYS);
  assert.deepEqual(fields.slice(extStart + CONFIG_EXT_KEYS.length), ['months', 'stopFlags', 'largeOutstanding', 'top', 'evictedMax', 'lockedIncome', 'unlockStart', 'unlockEnd']);
  const w = (t: string) => ({ pk: 32, pk3: 96, pk6: 192, b32: 32, b5: 5, b8: 8, bool: 1, u8: 1, u16: 2, u32: 4, u64: 8, i64: 8, i64x4: 32, u16x4: 8 } as Record<string, number>)[t];
  const before = 8 + SCHEMAS.Config.slice(0, extStart).reduce((a, [, t]) => a + w(t), 0);
  assert.equal(before, 496, '7회차 전 Config 길이(구분자 포함, 계정 크기 496바이트)');
  assert.equal(accountSize('Config'), before + CONFIG_EXT_SIZE + CONFIG_TAIL_SIZE);
  assert.equal(CONFIG_TAIL_SIZE, 177 + 8 + 320 + 8 + 24);
  // 추가 설정 칸이 끝에 제자리로 해독되고, 앞 칸은 영향을 받지 않는다
  const retired = [0, 1, 2, 3, 4, 5].map(() => Keypair.generate().publicKey);
  const data = encodeAccount('Config', { backdatedRepayments: 7n, extSet: true, docAttestorMask: 0b110, requireSupplierConsent: true, retiredAttestors: retired });
  assert.equal(data.length, accountSize('Config'));
  assert.equal(data[before], 1);
  assert.equal(data[before + 1], 0b110);
  assert.ok(data.subarray(before + 7, before + 7 + 32).equals(retired[0].toBuffer()));
  const c = decodeAccount('Config', data);
  assert.equal(c.backdatedRepayments, 7n);
  assert.equal(c.extSet, true);
  assert.equal(c.docAttestorMask, 0b110);
  assert.equal(c.requireSupplierConsent, true);
  assert.equal(c.overdueAdminOnly, false);
  assert.ok(c.retiredAttestors[5].equals(retired[5]));
  // P3 칸은 추가 설정의 맨 끝(P1 199 + P2 12 뒤)
  const fr = Keypair.generate().publicKey;
  const p3 = decodeAccount('Config', encodeAccount('Config', { supplierHoldCapBps: 500, debtOffset: true, feeRecipient: fr }));
  assert.equal(p3.supplierHoldCapBps, 500);
  assert.equal(p3.debtOffset, true);
  assert.ok(p3.feeRecipient.equals(fr));
  assert.ok(encodeAccount('Config', { feeRecipient: fr }).subarray(before + 211 + 3, before + 246).equals(fr.toBuffer()));
  // P4 칸(쌍별 약정 한도 필수, G-019)은 그 뒤 1바이트
  assert.equal(encodeAccount('Config', { pairLimitRequired: true })[before + 246], 1);
  assert.equal(decodeAccount('Config', encodeAccount('Config', { pairLimitRequired: true })).pairLimitRequired, true);
  // G-021 칸 통계(44바이트 × 4)와 멈춤 비트는 추가 설정 뒤
  const months = [{ month: 7, advancedFace: 1n, overduePrincipal: 2n, shortLoss: 3n, closed: 4, collectDays: 5n, newNotes: 6 }, {}, {}, { month: 9, newNotes: 1 }];
  const tail = encodeAccount('Config', { months: months as never, stopFlags: 18 });
  assert.equal(tail.readUInt32LE(before + CONFIG_EXT_SIZE), 7);
  assert.equal(tail[before + CONFIG_EXT_SIZE + 176], 18);
  const dc = decodeAccount('Config', tail);
  assert.deepEqual(dc.months[0], months[0]);
  assert.equal(dc.months[3].month, 9);
  assert.equal(dc.months[3].newNotes, 1);
  assert.equal(dc.stopFlags, 18);
  // G-020 상위 캐시(40바이트 × 8)와 앞뒤 u64
  const top = [{ groupKey: Buffer.alloc(32, 5), outstanding: 11n }];
  const tc = decodeAccount('Config', encodeAccount('Config', { largeOutstanding: 3n, top: top as never, evictedMax: 4n }));
  assert.equal(tc.largeOutstanding, 3n);
  assert.deepEqual(tc.top[0], top[0]);
  assert.equal(tc.top[7].outstanding, 0n);
  assert.equal(tc.evictedMax, 4n);
  // 추가 설정 칸이 없는 옛 길이의 데이터는 조용히 0으로 읽지 않고 거절한다(원장을 새로 시작해야 한다)
  assert.throws(() => decodeAccount('Config', data.subarray(0, before)), /짧다/);
});

test('Note: 7회차 칸(P1 입금일·감액 동의, P2 심사 칸, P3 손실 내역)은 맨 끝에 차례로 붙는다', () => {
  const fields = SCHEMAS.Note.map(([f]) => f);
  assert.deepEqual(fields.slice(-21), ['remitRef', 'paidVotesOn', 'shortConsent', 'qVotes', 'poHash', 'loadingHash', 'termsHash', 'noticeHash',
    'approveVotes', 'approveUntil', 'noFinance', 'hold', 'holdSince',
    'lossReserve', 'lossJunior', 'lossSenior', 'recovered', 'debtorRecovered', 'debtBooked', 'recSenior', 'recJunior']);
  const p3 = decodeAccount('Note', encodeAccount('Note', { lossJunior: 3n, lossSenior: 4n, recovered: 5n, debtorRecovered: 6n, debtBooked: true, holdSince: 7n, recSenior: 8n, recJunior: 9n }));
  assert.deepEqual([p3.recSenior, p3.recJunior], [8n, 9n]);
  assert.deepEqual([p3.lossReserve, p3.lossJunior, p3.lossSenior, p3.recovered, p3.debtorRecovered], [0n, 3n, 4n, 5n, 6n]);
  assert.equal(p3.debtBooked, true);
  assert.equal(p3.holdSince, 7n);
  const p2 = decodeAccount('Note', encodeAccount('Note', { qVotes: Buffer.from([0, 0, 0b110, 0b110, 0, 0b011, 0, 0]), approveUntil: 99n, hold: 2, holdSince: 5n, noFinance: true }));
  assert.equal(p2.qVotes[5], 0b011);
  assert.equal(p2.approveUntil, 99n);
  assert.equal(p2.hold, 2);
  assert.equal(p2.holdSince, 5n);
  assert.equal(p2.noFinance, true);
  const n = decodeAccount('Note', encodeAccount('Note', { line: 4, paidVotesOn: 1_700_000_000n, shortConsent: 4_000_000_000n }));
  assert.equal(n.line, 4);
  assert.equal(n.paidVotesOn, 1_700_000_000n);
  assert.equal(n.shortConsent, 4_000_000_000n);
});

test('다른 계정의 데이터는 거절한다', () => {
  assert.throws(() => decodeAccount('Vessel', encodeAccount('Note', {})), /구분자/);
});

test('SupplierReserve·Group: P3 칸(업체 부채, 열린 액면, 회수 건수)은 맨 끝에 붙는다', () => {
  assert.deepEqual(SCHEMAS.SupplierReserve.map(([f]) => f).slice(-4), ['outstanding', 'debt', 'debtSenior', 'openFace']);
  const sr = decodeAccount('SupplierReserve', encodeAccount('SupplierReserve', { outstanding: 1n, debt: 2n, debtSenior: 3n, openFace: 4n }));
  assert.deepEqual([sr.outstanding, sr.debt, sr.debtSenior, sr.openFace], [1n, 2n, 3n, 4n]);
  // P4 G-020(대형 표시, 신용등급 자료 해시)은 P3 칸 뒤에 붙는다
  assert.deepEqual(SCHEMAS.Group.map(([f]) => f).slice(-4), ['score', 'recovered', 'large', 'ratingHash']);
  const g = decodeAccount('Group', encodeAccount('Group', { score: 600, recovered: 2, large: true, ratingHash: Buffer.alloc(32, 7) }));
  assert.deepEqual([g.score, g.recovered, g.large, g.ratingHash[0]], [600, 2, true, 7]);
});

test('Vessel·PortCall: 7회차 P4 G-045 미확인 연체 칸은 맨 끝에 붙는다', () => {
  assert.equal(SCHEMAS.Vessel.map(([f]) => f).at(-1), 'overdueOpenUnconfirmed');
  assert.equal(SCHEMAS.PortCall.map(([f]) => f).at(-1), 'overdueUnconfirmedAtArrival');
  const v = decodeAccount('Vessel', encodeAccount('Vessel', { overdueOpen: 3, overdueOpenUnconfirmed: 2 }));
  assert.deepEqual([v.overdueOpen, v.overdueOpenUnconfirmed], [3, 2]);
  const pc = decodeAccount('PortCall', encodeAccount('PortCall', { overdueAtArrival: 3, overdueUnconfirmedAtArrival: 1 }));
  assert.deepEqual([pc.overdueAtArrival, pc.overdueUnconfirmedAtArrival], [3, 1]);
});
