// 계정 해독: state.rs 의 필드 형식 순서와 맞는지, 인코딩·해독이 되돌아오는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { SCHEMAS, accountSize, decodeAccount, encodeAccount, ACCOUNT_DISC, accountDisc } from '../src/index.ts';
import { stateLayouts, typeSize } from './rust-parse.ts';

const RUST_OF: Record<string, string> = {
  u8: 'u8', bool: 'bool', u16: 'u16', u32: 'u32', u64: 'u64', i64: 'i64', pk: 'Pubkey', pk3: '[Pubkey; 3]', b5: '[u8; 5]', b32: '[u8; 32]', i64x4: '[i64; 4]', u16x4: '[u16; 4]',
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

test('다른 계정의 데이터는 거절한다', () => {
  assert.throws(() => decodeAccount('Vessel', encodeAccount('Note', {})), /구분자/);
});
