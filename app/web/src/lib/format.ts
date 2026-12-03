import type { Money } from '@shared/types';

const usdInt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdFmt = { format: (v: number) => (Math.abs(v - Math.round(v)) < 0.005 ? usdInt : usdCents).format(v) };
/** $12,345 · $12,345.60 모양(센트가 있으면 두 자리). Money나 달러 숫자를 받는다 */
export function usd(m: Money | number | null | undefined): string {
  if (m === null || m === undefined) return '-';
  const v = typeof m === 'number' ? m : m.usd;
  if (!isFinite(v)) return '-';
  return (v < 0 ? '−$' : '$') + usdFmt.format(Math.abs(v));
}
/** bps → "70%" · "1.2%" */
export function pct(bps: number | null | undefined, digits = 1): string {
  if (bps === null || bps === undefined) return '-';
  const v = bps / 100;
  return (Number.isInteger(v) ? String(v) : v.toFixed(digits).replace(/\.0$/, '')) + '%';
}
/** 시연 시간 길이: "60일(시연 3분)" */
export function daysLabel(days: number, secondsPerDay: number): string {
  const secs = Math.abs(days) * secondsPerDay;
  const demo = secs >= 3600 ? `${+(secs / 3600).toFixed(1)}시간` : secs >= 60 ? `${+(secs / 60).toFixed(1)}분` : `${Math.round(secs)}초`;
  return `${+Math.abs(days).toFixed(1)}일(시연 ${demo})`;
}
/** 체인 시각(unix 초)을 "12-03 17:42:08" */
export function chainTime(ts: number | null | undefined, withDate = true): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return withDate ? `${p(d.getMonth() + 1)}-${p(d.getDate())} ${t}` : t;
}
/** 지금과의 차이를 시연 일수로: "3.2일 전" / "12일 뒤" */
export function relDays(ts: number | null | undefined, now: number, secondsPerDay: number): string {
  if (!ts) return '-';
  const d = (ts - now) / secondsPerDay;
  const a = Math.abs(d);
  const s = a < 1 ? (a * 24 < 1 ? '방금' : `${Math.round(a * 24)}시간`) : `${+a.toFixed(a < 10 ? 1 : 0)}일`;
  if (s === '방금') return s;
  return d < 0 ? `${s} 전` : `${s} 뒤`;
}
/** 실제 시간으로 잰 차이: "3분 전" / "2시간 전" / "28일 전". 입항·제재 심사처럼 시연 배속으로 줄이지 않는 값에 쓴다 */
export function realAgo(ts: number | null | undefined, now: number): string {
  if (!ts) return '-';
  const d = now - ts;
  const a = Math.abs(d);
  const s = a < 60 ? '방금' : a < 3600 ? `${Math.round(a / 60)}분` : a < 86_400 ? `${+(a / 3600).toFixed(a < 36_000 ? 1 : 0)}시간` : `${+(a / 86_400).toFixed(a < 864_000 ? 1 : 0)}일`;
  if (s === '방금') return s;
  return d >= 0 ? `${s} 전` : `${s} 뒤`;
}
export function short(s: string | null | undefined, head = 6, tail = 4): string {
  if (!s) return '-';
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}
export const fmtShares = (raw: string | number | undefined) => {
  const n = Number(raw ?? 0) / 1e6;
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
