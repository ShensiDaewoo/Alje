import type { Money } from '@shared/types';

/** micro(달러 × 10^6) 정수에서 Money를 만든다 */
export function money(micro: number | bigint | string): Money {
  const m = typeof micro === 'bigint' ? micro : BigInt(typeof micro === 'number' ? Math.round(micro) : micro || '0');
  return { micro: m.toString(), usd: Number(m) / 1e6 };
}
export const usdToMicro = (usd: number) => Math.round(usd * 1e6);
export const ZERO: Money = { micro: '0', usd: 0 };
