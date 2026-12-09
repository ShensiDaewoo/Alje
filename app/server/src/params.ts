// 시연 설정값. 하루를 secondsPerDay 초로 줄인다(기본 3초). 이유는 app/README.md "설정값" 절에 적었다.
import { USD, type Config, type Params } from '@hangjeok/lib';
import type { ParamItem } from '../../shared/types.ts';

export const DAY = 86_400;

/** 날짜로 정한 값(시연 배속으로 줄이는 것)과 실제 시간으로 두는 것 */
export const DEMO_DAYS = { minTenor: 7, maxTenor: 180, grace: 5, postingLag: 3, writeoff: 90, feePeriod: 60 } as const;
export const REAL_SECS = { maxStay: 14 * DAY, registerWindow: 14 * DAY, screeningMaxAge: 30 * DAY, recurrenceWindow: 365 * DAY, minCallGap: 6 * 3600 } as const;

export function demoParams(secondsPerDay: number): Params {
  const d = (days: number) => Math.max(1, Math.round(days * secondsPerDay));
  return {
    minTenor: d(DEMO_DAYS.minTenor), maxTenor: d(DEMO_DAYS.maxTenor), grace: d(DEMO_DAYS.grace), writeoff: d(DEMO_DAYS.writeoff),
    screeningMaxAge: REAL_SECS.screeningMaxAge, maxStay: REAL_SECS.maxStay, registerWindow: REAL_SECS.registerWindow,
    protocolFeeShareBps: 3000, reserveBps: 50,
    // 시범 운영 한도(기획의 시범 값): 한 배 2%, 한 업체 5%, 한 채무자 그룹 2%
    vesselCapBps: 200, docOnlyHaircutBps: 1000, flagHaircutBps: 500, ownerHaircutBps: 500,
    minCallsForAdvance: 2, supplierHoldBps: 200, supplierCapBps: 500,
    recurrenceWindow: REAL_SECS.recurrenceWindow, minCallGap: REAL_SECS.minCallGap, feePeriod: d(DEMO_DAYS.feePeriod),
    groupCapBps: 200, juniorMinBps: 1500, unknownDebtorHaircutBps: 500, minPaidDealsBeforeAdvance: 1,
    portAttestorMask: 0b001, feeTierBps: [80, 120, 180, 0], requireConfirmedDebtor: true,
    bankChargeMax: 30n * USD, postingLag: d(DEMO_DAYS.postingLag),
  };
}

/** 체인의 설정에서 시연 배속을 거꾸로 구한다(유예 5일 기준). 이 앱이 만든 설정이 아니면 대략값이다 */
export const inferSecondsPerDay = (c: Params) => Math.max(1, Math.round(c.grace / DEMO_DAYS.grace));

/** "60일(시연 3분)" */
export function dayText(secs: number, spd: number): string {
  const days = secs / spd;
  const dd = Number.isInteger(days) ? `${days}일` : `${days.toFixed(1)}일`;
  return `${dd}(시연 ${realText(secs)})`;
}
export function realText(secs: number): string {
  if (secs < 60) return `${secs}초`;
  if (secs < 3600) return secs % 60 ? `${Math.floor(secs / 60)}분 ${secs % 60}초` : `${secs / 60}분`;
  if (secs < DAY) return `${+(secs / 3600).toFixed(1)}시간`;
  return `${+(secs / DAY).toFixed(1)}일`;
}
const pct = (bps: number) => `${+(bps / 100).toFixed(2)}%`;

export function paramItems(c: Config, spd: number): ParamItem[] {
  const D = (k: string, label: string, secs: number, group: string, note?: string): ParamItem =>
    ({ key: k, label, value: secs, unit: '초', display: dayText(secs, spd), group, note });
  const R = (k: string, label: string, secs: number, group: string, note?: string): ParamItem =>
    ({ key: k, label, value: secs, unit: '초', display: `${realText(secs)}(실제 시간)`, group, note });
  const B = (k: string, label: string, bps: number, group: string, display?: string, note?: string): ParamItem =>
    ({ key: k, label, value: bps, unit: 'bps', display: display ?? pct(bps), group, note });
  return [
    { key: 'secondsPerDay', label: '시연 배속', value: spd, unit: '초/일', display: `하루 = ${spd}초`, group: '시간', note: '날짜로 정한 기간만 줄인다' },
    D('minTenor', '최소 만기', c.minTenor, '시간'),
    D('maxTenor', '최대 만기', c.maxTenor, '시간'),
    D('grace', '만기 뒤 유예', c.grace, '시간', '이 기간이 지나야 연체로 표시합니다'),
    D('postingLag', '입금 반영 기간', c.postingLag, '시간', '유예 뒤 이 기간 동안 선지급한 채권은 매입 금융회사(관리자)만 연체로 표시합니다. 다른 사람이 부르면 연체 원금에만 넣습니다'),
    D('writeoff', '상각까지', c.writeoff, '시간', '만기 뒤 이 기간이 지나야 상각합니다'),
    D('feePeriod', '수수료 기간', c.feePeriod, '시간', '선지급부터 닫힐 때까지 시작된 기간마다 수수료가 붙습니다'),
    R('maxStay', '최대 정박 시간', c.maxStay, '시간', '입항 기록과 맞춰 보므로 실제 시간으로 둡니다'),
    R('registerWindow', '등록 가능 기간', c.registerWindow, '시간', '납품 뒤 이 기간 안에 등록합니다(실제 시간)'),
    R('screeningMaxAge', '제재 심사 유효 기간', c.screeningMaxAge, '시간'),
    R('recurrenceWindow', '기항을 세는 기간', c.recurrenceWindow, '시간'),
    R('minCallGap', '기항 사이 최소 간격', c.minCallGap, '시간'),
    // 등급 기본 선지급 비율은 설정 계정이 아니라 프로그램 상수다(programs/hangjeok/src/logic.rs advance_bps)
    { key: 'baseAdvanceBps', label: '기본 선지급 비율(A, B, C)', value: '9000,8500,8000', unit: 'bps', display: 'A 90%, B 85%, C 80%, D 사지 않음', group: '값 매기기',
      note: '프로그램 상수. 아래 삭감을 빼고 삽니다' },
    B('docOnlyHaircutBps', '서류 대조(선장 서명 없음) 삭감', c.docOnlyHaircutBps, '값 매기기', `${c.docOnlyHaircutBps / 100}%p`),
    B('ownerHaircutBps', '수신인이 "선장 및 선주"가 아닐 때 삭감', c.ownerHaircutBps, '값 매기기', `${c.ownerHaircutBps / 100}%p`),
    B('flagHaircutBps', '우선특권 인정 선적국이 아닐 때 삭감', c.flagHaircutBps, '값 매기기', `${c.flagHaircutBps / 100}%p`),
    B('unknownDebtorHaircutBps', '채무자 미확인 삭감', c.unknownDebtorHaircutBps, '값 매기기', `${c.unknownDebtorHaircutBps / 100}%p`,
      c.requireConfirmedDebtor ? '관문 2 설정에서는 미확인 송장을 아예 사지 않습니다' : undefined),
    { key: 'feeTierBps', label: '등급별 수수료(A, B, C, D)', value: c.feeTierBps.join(','), unit: 'bps',
      display: `A ${pct(c.feeTierBps[0])}, B ${pct(c.feeTierBps[1])}, C ${pct(c.feeTierBps[2])}, D 사지 않음`, group: '값 매기기' },
    { key: 'requireConfirmedDebtor', label: '돈 낼 회사 확인 필수(관문 2)', value: c.requireConfirmedDebtor, display: c.requireConfirmedDebtor ? '켬' : '끔', group: '매입 규칙' },
    { key: 'minCallsForAdvance', label: '다시 오는 배(확정 기항)', value: c.minCallsForAdvance, unit: '회', display: `${c.minCallsForAdvance}회 이상`, group: '매입 규칙' },
    { key: 'minPaidDealsBeforeAdvance', label: '첫 거래 규칙(입금으로 닫힌 거래)', value: c.minPaidDealsBeforeAdvance, unit: '건', display: `${c.minPaidDealsBeforeAdvance}건 이상`, group: '매입 규칙' },
    { key: 'threshold', label: '검증 정족수', value: c.threshold, unit: '자리', display: `3자리 중 ${c.threshold}, 입항 확정에는 자리 0(입항 기록 대조) 필수`, group: '매입 규칙' },
    { key: 'portAttestorMask', label: '입항 확정에 꼭 필요한 자리', value: c.portAttestorMask, display: `자리 ${[0, 1, 2].filter((i) => (c.portAttestorMask >> i) & 1).join(', ')}`, group: '매입 규칙' },
    { key: 'bankChargeMax', label: '은행 수수료 허용폭', value: Number(c.bankChargeMax) / 1e6, unit: 'US$', display: `$${Number(c.bankChargeMax) / 1e6}과 액면의 0.5% 중 작은 쪽`, group: '정산' },
    B('reserveBps', '상환 때 준비금 적립', c.reserveBps, '정산', `${pct(c.reserveBps)}(액면 기준)`),
    B('supplierHoldBps', '업체 유보금', c.supplierHoldBps, '정산', `${pct(c.supplierHoldBps)}(액면 기준)`),
    B('protocolFeeShareBps', '수수료 중 운영 몫', c.protocolFeeShareBps, '정산'),
    B('vesselCapBps', '한 배 한도', c.vesselCapBps, '한도', `순자산의 ${pct(c.vesselCapBps)}`),
    B('supplierCapBps', '한 업체 한도', c.supplierCapBps, '한도', `순자산의 ${pct(c.supplierCapBps)}`),
    B('groupCapBps', '한 채무자 그룹 한도', c.groupCapBps, '한도', `순자산의 ${pct(c.groupCapBps)}`),
    B('juniorMinBps', '후순위 최소 비율', c.juniorMinBps, '한도', `미상환 원금의 ${pct(c.juniorMinBps)}`),
  ];
}
