// programs/hangjeok/src/logic.rs 와 같은 순수 계산. 화면의 미리보기(지금 사면 몇 %)와 행동 예측에만 쓴다.
// 규칙의 원본은 프로그램이다. 여기 값이 프로그램과 다르면 프로그램이 맞다.
export const BPS = 10_000n;

export type History = { onTime: number; late: number; shortPaid: number; overdueOpen: number; defaults: number };

export function score(h: History): number {
  const bonus = Math.min(h.onTime * 40, 400);
  const s = 500 + bonus - h.late * 60 - h.shortPaid * 40 - h.overdueOpen * 150 - h.defaults * 300;
  return Math.max(0, Math.min(1000, s));
}

export type Tier = 'A' | 'B' | 'C' | 'D';
export const tier = (s: number): Tier => (s >= 700 ? 'A' : s >= 500 ? 'B' : s >= 300 ? 'C' : 'D');
export const tierIndex = (t: Tier) => ({ A: 0, B: 1, C: 2, D: 3 })[t];

/** 선지급 비율(bps). 선지급할 수 없으면 null */
export function advanceBps(t: Tier, evidence: number, docOnlyHaircutBps: number, extraHaircutBps: number): number | null {
  const base = { A: 9000, B: 8500, C: 8000, D: null }[t];
  if (base === null) return null;
  let rate: number;
  if (evidence === 2) rate = base;
  else if (evidence === 1) rate = Math.max(0, base - docOnlyHaircutBps);
  else return null;
  return Math.max(0, rate - extraHaircutBps);
}

export const feeBps = (t: Tier, table: number[]) => table[tierIndex(t)];
export const mulBps = (x: bigint, bps: number | bigint) => (x * BigInt(bps)) / BPS;
export const advanceAmount = (face: bigint, bps: number) => mulBps(face, bps);
export const bankChargeAllow = (face: bigint, max: bigint) => (max < face / 200n ? max : face / 200n);

export function feePeriods(elapsedSecs: number, periodSecs: number): number {
  const p = Math.max(periodSecs, 1);
  const e = Math.max(elapsedSecs, 0);
  return Math.min(Math.max(Math.ceil(e / p), 1), 12);
}

export const callsWithin = (arrivals: (bigint | number)[], now: number, windowSecs: number) =>
  arrivals.filter((a) => Number(a) > 0 && now - Number(a) <= windowSecs).length;

export type Split = { poolPrincipal: bigint; seniorYield: bigint; protocolFee: bigint; reserve: bigint; toSupplier: bigint; loss: bigint };
export function waterfall(face: bigint, advance: bigint, repaid: bigint, feeBpsTotal: number, protocolFeeShareBps: number, reserveBps: number): Split {
  let left = repaid;
  const poolPrincipal = left < advance ? left : advance;
  left -= poolPrincipal;
  const loss = advance - poolPrincipal;
  const feeMax = mulBps(face, feeBpsTotal);
  const fee = left < feeMax ? left : feeMax;
  left -= fee;
  const protocolFee = mulBps(fee, protocolFeeShareBps);
  const seniorYield = fee - protocolFee;
  const resMax = mulBps(face, reserveBps);
  const reserve = left < resMax ? left : resMax;
  left -= reserve;
  return { poolPrincipal, seniorYield, protocolFee, reserve, toSupplier: left, loss };
}

/** 비트맵의 켜진 자리 번호 */
export const bits = (v: number): number[] => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (v >> i) & 1);
export const popcount = (v: number) => bits(v).length;

/** G-024 지금 아직 잠긴 선순위 수익(lib.rs 의 locked_income_at). 잠김은 unlockStart 부터 unlockEnd 까지 고르게 풀린다 */
export function lockedIncomeAt(c: { lockedIncome: bigint; unlockStart: bigint; unlockEnd: bigint }, now: bigint): bigint {
  if (c.lockedIncome === 0n || now >= c.unlockEnd) return 0n;
  const span = c.unlockEnd - c.unlockStart > 0n ? c.unlockEnd - c.unlockStart : 1n;
  const left = c.unlockEnd - (now > c.unlockStart ? now : c.unlockStart);
  return (c.lockedIncome * left) / span;
}
