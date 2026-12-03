// 서버에 미리보기 경로(/api/quote)가 없을 때 같은 규칙을 화면에서 계산한다(읽기 전용, "화면 계산"으로 표시)
import type { DebtorView } from '@shared/types';
import type { ParamItem, Quote, QuoteQuery, VesselX } from './types';
import { DEFAULT_RULES, EVIDENCE_DOC, advanceSteps, feeBps, mulBps, score, tier, type RuleParams } from './rules';
import { money } from './money';

function num(params: ParamItem[], keys: string[], fallback: number): number {
  for (const k of keys) {
    const p = params.find((x) => x.key === k);
    if (p && (typeof p.value === 'number' || (typeof p.value === 'string' && p.value.trim() !== '' && !isNaN(Number(p.value))))) return Number(p.value);
  }
  return fallback;
}

export function rulesFromParams(params: ParamItem[]): RuleParams {
  const ft = params.find((x) => x.key === 'feeTierBps')?.value;
  const tiers = typeof ft === 'string' ? ft.split(/[ ,/]+/).map(Number) : DEFAULT_RULES.feeTierBps;
  const rcd = params.find((x) => x.key === 'requireConfirmedDebtor')?.value;
  return {
    ...DEFAULT_RULES,
    docOnlyHaircutBps: num(params, ['docOnlyHaircutBps'], DEFAULT_RULES.docOnlyHaircutBps),
    flagHaircutBps: num(params, ['flagHaircutBps'], DEFAULT_RULES.flagHaircutBps),
    ownerHaircutBps: num(params, ['ownerHaircutBps'], DEFAULT_RULES.ownerHaircutBps),
    unknownDebtorHaircutBps: num(params, ['unknownDebtorHaircutBps'], DEFAULT_RULES.unknownDebtorHaircutBps),
    minCallsForAdvance: num(params, ['minCallsForAdvance'], DEFAULT_RULES.minCallsForAdvance),
    feeTierBps: (tiers.length === 4 && tiers.every((x) => !isNaN(x)) ? tiers : DEFAULT_RULES.feeTierBps) as RuleParams['feeTierBps'],
    requireConfirmedDebtor: rcd === undefined ? true : rcd === true || rcd === 'true',
  };
}

export function localQuote(q: QuoteQuery, params: ParamItem[], debtors: DebtorView[], vessels: VesselX[]): Quote {
  const p = rulesFromParams(params);
  const blockers: Quote['blockers'] = [];
  const name = (q.debtorName ?? '').trim();
  const d = debtors.find((x) => x.key === q.debtor || (name && x.label === name));
  const v = vessels.find((x) => x.key === q.vessel || x.label === q.vessel || x.name === q.vessel);
  if (!name && !q.debtor && p.requireConfirmedDebtor) {
    blockers.push({ code: 'DebtorNotConfirmed', message: '발주 회사 칸이 비면 돈 낼 회사를 확인할 수 없어 사지 않습니다' });
  }
  if (v && v.callsConfirmed < p.minCallsForAdvance) {
    blockers.push({ code: 'VesselNotRecurring', message: `이 배의 확정 기항이 ${v.callsConfirmed}회입니다(선지급은 ${p.minCallsForAdvance}회부터)` });
  }
  const s = d ? d.score : score({ onTime: 0, late: 0, shortPaid: 0, overdueOpen: 0, defaults: 0 });
  const g = tier(s);
  const flagOk = v ? v.flagTier === 1 : true;
  const { bps, steps } = advanceSteps(g, EVIDENCE_DOC, q.recipient === 'owner', flagOk, true, p);
  if (bps === null) blockers.push({ code: 'DebtorNotEligible', message: '이 채무자는 D등급이라 사지 않습니다' });
  const faceMicro = Math.round(q.faceUsd * 1e6);
  const fee = feeBps(g, p);
  return {
    buyable: blockers.length === 0,
    grade: g, score: s, priceSource: d ? 'debtor' : name ? 'new-debtor' : 'none',
    advanceRateBps: bps ?? 0, feeBps: fee,
    advance: money(mulBps(faceMicro, bps ?? 0)), fee: money(mulBps(faceMicro, fee)),
    steps: [...steps, { label: '대조 서명이 모이면(심사 담당 두 사람)', bps: 0 }].filter((x) => x.bps !== 0 || x.label.startsWith('대조')),
    blockers, source: 'screen',
  };
}
