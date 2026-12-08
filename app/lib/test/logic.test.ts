// logic.rs 시험과 같은 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score, tier, advanceBps, advanceAmount, waterfall, bankChargeAllow, feePeriods, callsWithin, bits } from '../src/index.ts';

test('점수와 등급', () => {
  const h = { onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 };
  assert.equal(score(h), 500);
  assert.equal(score({ ...h, onTime: 5 }), 700);
  assert.equal(tier(700), 'A');
  assert.equal(score({ ...h, onTime: 50 }), 900);
  assert.equal(score({ ...h, onTime: 50, overdueOpen: 1, late: 2 }), 900 - 150 - 120);
  assert.equal(score({ ...h, late: 1 }), 440);
  assert.equal(tier(440), 'C');
  assert.equal(tier(score({ ...h, defaults: 1 })), 'D');
});

test('선지급 비율', () => {
  assert.equal(advanceBps('B', 2, 1000, 0), 8500);
  assert.equal(advanceBps('B', 1, 1000, 0), 7500);
  assert.equal(advanceBps('A', 0, 1000, 0), null);
  assert.equal(advanceBps('B', 1, 1000, 1000), 6500);
  assert.equal(advanceBps('D', 2, 1000, 0), null);
  assert.equal(advanceAmount(10_000_000_000n, 7000), 7_000_000_000n);
});

test('워터폴: 전액 상환은 돈을 만들지도 잃지도 않는다', () => {
  const face = 10_000_000_000n;
  const adv = advanceAmount(face, 8500);
  const s = waterfall(face, adv, face, 180, 3000, 100);
  assert.equal(s.loss, 0n);
  assert.equal(s.protocolFee, 54_000_000n);
  assert.equal(s.poolPrincipal + s.seniorYield + s.protocolFee + s.reserve + s.toSupplier, face);
});

test('은행 수수료 허용폭, 수수료 기간, 최근 기항', () => {
  assert.equal(bankChargeAllow(10_000_000_000n, 30_000_000n), 30_000_000n);
  assert.equal(bankChargeAllow(1_000_000_000n, 30_000_000n), 5_000_000n);
  const p = 60 * 86_400;
  assert.equal(feePeriods(0, p), 1);
  assert.equal(feePeriods(60 * 86_400 + 1, p), 2);
  assert.equal(feePeriods(10_000 * 86_400, p), 12);
  const now = 1000 * 86_400;
  assert.equal(callsWithin([0n, BigInt(now - 400 * 86_400), BigInt(now - 300 * 86_400), BigInt(now - 86_400)], now, 365 * 86_400), 2);
  assert.deepEqual(bits(0b110), [1, 2]);
});

test('잠긴 수익(G-024): 적립 기간에 걸쳐 고르게 풀리고, 끝나면 0', async () => {
  const { lockedIncomeAt } = await import('../src/index.ts');
  const c = { lockedIncome: 600n, unlockStart: 1_000n, unlockEnd: 1_600n };
  assert.equal(lockedIncomeAt(c, 900n), 600n);
  assert.equal(lockedIncomeAt(c, 1_000n), 600n);
  assert.equal(lockedIncomeAt(c, 1_300n), 300n);
  assert.equal(lockedIncomeAt(c, 1_600n), 0n);
  assert.equal(lockedIncomeAt({ ...c, lockedIncome: 0n }, 1_300n), 0n);
});
