// 프로그램(programs/hangjeok/src/logic.rs)의 순수 계산을 옮긴 것. 모의 서버와 "화면 계산" 미리보기만 쓴다.
// 실제 규칙은 프로그램에 있다. 서버 모드에서는 서버가 준 값을 그대로 보인다.
import type { Grade } from '@shared/types';

export type History = { onTime: number; late: number; shortPaid: number; overdueOpen: number; defaults: number };

export const SCORE_START = 500;
export function score(h: History): number {
  const bonus = Math.min(h.onTime * 40, 400);
  const s = SCORE_START + bonus - h.late * 60 - h.shortPaid * 40 - h.overdueOpen * 150 - h.defaults * 300;
  return Math.max(0, Math.min(1000, s));
}
export function tier(s: number): Grade {
  return s >= 700 ? 'A' : s >= 500 ? 'B' : s >= 300 ? 'C' : 'D';
}
export const BASE_BPS: Record<Grade, number | null> = { A: 9000, B: 8500, C: 8000, D: null };

export const EVIDENCE_NONE = 0;
export const EVIDENCE_DOC = 1;
export const EVIDENCE_MASTER = 2;

export type RuleParams = {
  docOnlyHaircutBps: number; flagHaircutBps: number; ownerHaircutBps: number; unknownDebtorHaircutBps: number;
  feeTierBps: [number, number, number, number]; requireConfirmedDebtor: boolean; minCallsForAdvance: number;
  reserveBps: number; supplierHoldBps: number; protocolFeeShareBps: number; bankChargeMaxUsd: number;
};

export const DEFAULT_RULES: RuleParams = {
  docOnlyHaircutBps: 1000, flagHaircutBps: 500, ownerHaircutBps: 500, unknownDebtorHaircutBps: 500,
  feeTierBps: [80, 120, 180, 0], requireConfirmedDebtor: true, minCallsForAdvance: 2,
  reserveBps: 50, supplierHoldBps: 200, protocolFeeShareBps: 3000, bankChargeMaxUsd: 30,
};

export function feeBps(g: Grade, p: RuleParams): number {
  return p.feeTierBps[{ A: 0, B: 1, C: 2, D: 3 }[g]];
}

/** 선지급 비율과 그 계산 단계. 관문 2 설정에서는 선장 서명이 있어도 서류 대조 비율이다 */
export function advanceSteps(
  g: Grade, evidence: number, ownerOrdered: boolean, flagOk: boolean, debtorConfirmed: boolean, p: RuleParams,
): { bps: number | null; steps: { label: string; bps: number }[] } {
  const base = BASE_BPS[g];
  if (base === null) return { bps: null, steps: [{ label: 'D등급(300점 미만)은 사지 않습니다', bps: 0 }] };
  const ev = p.requireConfirmedDebtor ? Math.min(evidence, EVIDENCE_DOC) : evidence;
  const steps: { label: string; bps: number }[] = [{ label: `기본(${g}등급)`, bps: base }];
  let r = base;
  if (ev === EVIDENCE_DOC) { r -= p.docOnlyHaircutBps; steps.push({ label: '서류 대조(선장 서명 없음)', bps: -p.docOnlyHaircutBps }); }
  if (!ownerOrdered) { r -= p.ownerHaircutBps; steps.push({ label: '수신인이 "선장 및 선주"가 아님', bps: -p.ownerHaircutBps }); }
  if (!flagOk) { r -= p.flagHaircutBps; steps.push({ label: '우선특권 인정 선적국이 아님', bps: -p.flagHaircutBps }); }
  if (!debtorConfirmed && !p.requireConfirmedDebtor) { r -= p.unknownDebtorHaircutBps; steps.push({ label: '채무자 미확인', bps: -p.unknownDebtorHaircutBps }); }
  return { bps: Math.max(0, r), steps };
}

export function mulBps(x: number, bps: number): number {
  return Math.floor((x * bps) / 10000);
}

/** 은행 수수료 허용폭: 설정값과 액면의 0.5% 중 작은 쪽(달러 단위 정수 micro로 계산) */
export function bankChargeAllowMicro(faceMicro: number, maxMicro: number): number {
  return Math.min(maxMicro, Math.floor(faceMicro / 200));
}

/** 손실 배분: 그 업체 유보금 → 공동 준비금(후순위) → 선순위 */
export function coverLossLayers(loss: number, supplierBalance: number, pooled: number): [number, number, number] {
  const a = Math.min(loss, supplierBalance);
  const b = Math.min(loss - a, pooled);
  return [a, b, loss - a - b];
}
