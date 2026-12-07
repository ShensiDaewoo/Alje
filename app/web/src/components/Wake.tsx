import type { NoteX, TimelineItem } from '../api/types';
import { chainTime, relDays, short } from '../lib/format';
import { SHORT } from './Shell';

export type Planned = { who: string; what: string };

/** 채권 상태에서 남은 길(다음 할 일)을 만든다. 첫 줄이 "다음 할 일"이다 */
export function plannedSteps(n: NoteX): Planned[] {
  const adv = n.actions.find((a) => a.id === 'advance');
  const votes = n.docVotes.length;
  const firstDeal = adv && !adv.enabled && /첫 거래/.test(adv.reason ?? '');
  switch (n.status) {
    case 'registered': {
      const out: Planned[] = [];
      if (!n.receiptAttached && votes < 2) out.push({ who: '업체', what: '인수증(선장 서명·본선 스탬프)을 붙입니다' });
      if ((n.review?.openSupplements ?? 0) > 0) out.push({ who: '업체', what: `보완 요청 ${n.review!.openSupplements}건: 서류를 고쳐 다시 내고 회신합니다(체인 밖)` });
      if (votes < 2) out.push({ who: '심사 담당', what: `두 사람이 원본과 대조해 서명합니다 · 지금 ${votes}/2` });
      if (votes >= 2 && !n.debtor.confirmed) {
        out.push({ who: '매입 금융회사', what: '발주 회사 칸이 비어 사지 않습니다. 이 줄을 취소하고 업체가 칸을 채워 다시 올립니다' });
        return out;
      }
      if (firstDeal) {
        out.push({ who: '업체', what: '첫 거래라 사지 않습니다. 입금이 들어온 날 수금 신고를 합니다' });
        out.push({ who: '심사 담당', what: '은행 입금을 확인하고 두 사람이 입금 확인 서명을 합니다' });
        out.push({ who: '체인', what: '이 업체–채무자 쌍의 첫 거래가 닫히고, 다음 송장부터 선지급 후보가 됩니다' });
        return out;
      }
      if (votes >= 2 && adv?.code === 'PurchaseHold') out.push({ who: '심사 담당', what: '⑦ 양도 제한과 외부 양도를 확인해 점검표를 저장합니다(체인 밖). 두 사람이 확인하면 매입 보류가 풀립니다' });
      out.push({ who: '매입 금융회사', what: adv && !adv.enabled && votes >= 2 ? `지금 사지 않음: ${adv.reason}` : '선지급합니다' });
      out.push({ who: '채무자', what: '만기에 송금합니다' });
      out.push({ who: '매입 금융회사', what: '은행 내역과 맞춰 금고에 상환을 넣습니다' });
      out.push({ who: '체인', what: '수수료 → 준비금 → 업체 몫으로 나누고 닫습니다' });
      return out;
    }
    case 'advanced':
      return [
        n.impaired
          ? { who: '매입 금융회사', what: '만기와 유예가 지나 연체 원금에 넣었습니다. 입금 반영 기간이 끝나면 연체 표시를 합니다. 그 전에 입금이 들어오면 상환을 넣습니다' }
          : { who: '채무자', what: n.dueInDays !== undefined && n.dueInDays < 0 ? '만기가 지났습니다. 입금을 기다립니다' : '만기에 송금합니다' },
        { who: '매입 금융회사', what: '은행 내역과 맞춰 금고에 상환을 넣습니다(입금일로 제때·지연을 셉니다)' },
        { who: '체인', what: '수수료 → 준비금 → 업체 몫으로 나누고 닫습니다' },
      ];
    case 'overdue':
      return [
        { who: '매입 금융회사', what: n.advance.usd > 0 ? '입금이 들어오면 상환을 넣습니다. 일부만 들어오면 업체 동의를 받아 감액 종결, 안 들어오면 상각합니다' : '업체가 수금 신고를 하거나 분쟁으로 갑니다' },
      ];
    case 'disputed':
      return [{ who: '매입 금융회사', what: '분쟁을 판정합니다(인용이면 취소, 기각이면 이전 상태)' }];
    case 'repaid':
      if (n.advance.usd === 0 && n.paidVotes.length < 2) return [{ who: '심사 담당', what: `은행 입금을 확인하고 입금 확인 서명을 합니다 · 지금 ${n.paidVotes.length}/2` }];
      return [];
    default:
      return [];
  }
}

export function nextStepText(n: NoteX): string {
  const p = plannedSteps(n)[0];
  if (p) return `${p.who}: ${p.what}`;
  if (n.status === 'repaid') return n.advance.usd > 0 ? '닫혔습니다. 결제 이력이 채무자와 배에 쌓였습니다.' : '닫혔습니다. 이 업체–채무자 쌍의 첫 거래로 셉니다.';
  if (n.status === 'defaulted') return '상각됐습니다. 손실은 업체 유보금 → 후순위 → 선순위로 메웠습니다.';
  if (n.status === 'cancelled') return '취소됐습니다. 허가 건 배정액에서 이 줄의 액면이 빠졌습니다.';
  return '';
}

/** 항적: 지나온 길은 자홍 실선과 위치 표시(⊙), 거절은 항로 밖의 ✕, 남은 길은 점선 */
export function Wake({ items, plan, now, spd, txHref }: { items: TimelineItem[]; plan: Planned[]; now: number; spd: number; txHref?: (tx: string) => string | undefined }) {
  const lastOk = items.map((x) => x.ok).lastIndexOf(true);
  return (
    <ol className="wake" aria-label="채권의 항적">
      {items.map((it, i) => (
        <li key={i} className={`${it.ok ? '' : 'rej'} ${i === lastOk && plan.length ? 'last-done' : ''} ${i === lastOk ? 'now' : ''}`}>
          <div className="wt">{chainTime(it.ts)}<span>{relDays(it.ts, now, spd)}</span></div>
          <div className="wm"><b aria-hidden="true" /></div>
          <div className="wb">
            <div className="l">{it.ok ? '' : '거절 · '}{it.label}</div>
            <div className="m">
              <span>{SHORT[it.role] ?? it.role}</span>
              {it.tx && (txHref?.(it.tx)
                ? <a className="mono" href={txHref(it.tx)} target="_blank" rel="noreferrer">서명 {short(it.tx, 8, 6)}</a>
                : <span className="mono" title={it.tx}>서명 {short(it.tx, 8, 6)}</span>)}
              {!it.ok && it.error && <span>{it.error.message} <code>{it.error.code}</code></span>}
            </div>
            {!it.ok && it.error?.hint && <div className="small sub" style={{ marginTop: 2 }}>다음: {it.error.hint}</div>}
          </div>
        </li>
      ))}
      {plan.map((p, i) => (
        <li key={'p' + i} className="plan">
          <div className="wt">{i === 0 ? '다음' : ''}</div>
          <div className="wm"><b aria-hidden="true" /></div>
          <div className="wb"><div className="l">{p.what}</div><div className="m"><span>{p.who}</span></div></div>
        </li>
      ))}
    </ol>
  );
}
