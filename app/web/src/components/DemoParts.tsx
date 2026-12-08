// 시연 장면에 쓰는 조각들. 실제 기록 한 줄, 다음 송장 값 비교, 입금 미확인 표시, 연결표 한 줄, 시범 풀 손실표(모의).
// 말 규칙(부록_하지않는말): 실제 배는 체류 시간만, ④는 늘 미확인, 합성·모의·시연을 적는다.
import { useEffect, useState } from 'react';
import type { DebtorX, NoteX, Quote } from '../api/types';
import { chainTime, pct, usd } from '../lib/format';
import { useSession } from '../lib/session';
import { Panel, Tag } from './ui';

/** 지정 계좌에 맞는 입금이 없는 채 만기가 지났다(선지급한 채권만) */
export function isUnpaid(n: Pick<NoteX, 'status' | 'advance' | 'repaid' | 'face' | 'dueTs'>, now: number): boolean {
  return (n.status === 'advanced' || n.status === 'overdue') && n.advance.usd > 0 && n.repaid.usd < n.face.usd && now > n.dueTs;
}
export const UNPAID_TITLE = '만기가 지났는데 지정 계좌에 맞는 입금이 없습니다. 다른 계좌 수금, 상계는 조사하지 않았습니다.';

export function UnpaidChip({ n, now }: { n: NoteX; now: number }) {
  if (!isUnpaid(n, now)) return null;
  return <span className="chip warn" data-unpaid title={UNPAID_TITLE}>입금 미확인</span>;
}

/** 실제 기록 한 줄(V-01). 체류 시간만 보인다. 날짜·시각·선석·선명·대리점·톤수·항로는 보이지 않는다 */
export function RealCallCard({ dwellHours, kind = '부산 신항 컨테이너선', source = 'PORT-MIS 공개 기록', label = 'V-01' }: {
  dwellHours: number; kind?: string; source?: string; label?: string;
}) {
  return (
    <Panel title={<>실제 기록 한 줄 <span className="chip ok plain">실제</span></>} meta={`${source}, 시연선 ${label}`} className="real-call">
      <div className="row" style={{ alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <span className="sub">{kind}</span>
        <b className="num" style={{ fontSize: 28 }} data-dwell>체류 {dwellHours.toFixed(1)}시간</b>
      </div>
      <p className="small sub" style={{ margin: '8px 0 0' }}>
        여기까지가 실제 기록입니다. 날짜, 시각, 선석, 선명, 대리점은 보이지 않습니다. 실제 배에는 연체, 경보를 만들지 않습니다.
        아래 거래는 합성입니다.
      </p>
    </Panel>
  );
}

export type CompareRow = { who: string; debtorName: string; debtorKey?: string };
/** 같은 배의 다음 송장 값: A 앞, B 앞, 발주 회사 칸 비움. 서버(또는 모의)의 미리보기로 계산한다 */
export function NextInvoiceCompare({ vessel, supplier, rows, faceUsd = 3_000 }: { vessel: string; supplier: string; rows: CompareRow[]; faceUsd?: number }) {
  const { api, version } = useSession();
  const all: CompareRow[] = [...rows, { who: '발주 회사 칸 비움', debtorName: '' }];
  const [qs, setQs] = useState<(Quote | null)[]>(all.map(() => null));
  const [ds, setDs] = useState<DebtorX[]>([]);
  const key = all.map((r) => r.debtorName).join('|');
  useEffect(() => {
    let alive = true;
    Promise.all(all.map((r) => api.quote({ supplier, vessel, faceUsd, recipient: 'buyer', debtorName: r.debtorName || undefined, debtor: r.debtorKey }).catch(() => null)))
      .then((x) => { if (alive) setQs(x); });
    api.debtors().then((x) => { if (alive) setDs(x); }, () => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, vessel, supplier, faceUsd, key, version]);
  return (
    <div className="tbl-wrap">
      <table className="tbl" data-compare style={{ minWidth: 600 }}>
        <thead><tr><th>송장 앞(각 {usd(faceUsd)})</th><th>값의 근거</th><th className="r">점수</th><th>등급</th><th className="r">선지급</th><th className="r">수수료</th></tr></thead>
        <tbody>
          {all.map((r, i) => {
            const q = qs[i];
            const refused = q?.blockers?.some((b) => b.code === 'DebtorNotConfirmed') || !r.debtorName;
            if (refused) {
              return (
                <tr key={r.who} data-row="none">
                  <td>{r.who}</td><td>돈 낼 회사 미확인</td><td className="r">-</td><td>-</td>
                  <td className="r" colSpan={2}><span className="chip bad plain">사지 않음</span> <code className="small">DebtorNotConfirmed</code></td>
                </tr>
              );
            }
            const other = q && !q.buyable ? (q.blockers ?? []).map((x) => x.code) : [];
            return (
              <tr key={r.who} data-row={r.who}>
                <td>{r.who}</td>
                <td>
                  {r.debtorName}
                  {q && <RuleLine q={q} d={ds.find((d) => (r.debtorKey && d.key === r.debtorKey) || d.label === r.debtorName)} />}
                </td>
                <td className="r num">{q?.score ?? '…'}</td>
                <td>{q?.grade ?? '…'}</td>
                <td className="r num" data-rate>
                  {q ? <>{pct(q.advanceRateBps)} <span className="sub">({usd(q.advance)})</span></> : '…'}
                  {other.length > 0 && <span className="small sub" style={{ display: 'block' }} title={(q?.blockers ?? []).map((x) => x.message).join(' / ')}>지금은 막힘: {other.join(', ')}</span>}
                </td>
                <td className="r num" data-fee>{q ? pct(q.feeBps) : '…'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small sub" style={{ margin: '8px 0 0' }}>
        수신인은 각 발주 회사(선장 및 선주가 아님), 서류 대조 기준. 막는 까닭이 있으면 사지 않습니다. 회사별 값은 합성 이력으로 매겼습니다.
        「규칙상」은 프로그램 규칙으로 센 값이라는 뜻입니다. 지금 이 송장을 사 줄 금융회사가 있다는 뜻은 아닙니다.
      </p>
    </div>
  );
}

/** 다음 송장 한 줄의 규칙 요약(B-014 15번): "규칙상 매입 가능 · C등급 · 미결 연체 1건" */
function RuleLine({ q, d }: { q: Quote; d?: DebtorX }) {
  const open = d?.overdueOpen ?? 0;
  return (
    <span className="small" style={{ display: 'block' }} data-rule-line>
      {q.buyable ? '규칙상 매입 가능' : '규칙상 매입 안 됨'}{q.grade ? `, ${q.grade}등급` : ''}{d ? `, 미결 연체 ${open}건` : ''}
    </span>
  );
}

/** 거래 한 건의 연결표: 입항·허가 → 발주 법인 → 인수 확인 → ④ 적재 완료 → 송장과 약정 만기 → 감액·입금 → 잔액. 서류가 빠진 칸은 미확인 */
export function LinkTable({ n, now, hideUnpaid = false }: { n: NoteX; now: number; hideUnpaid?: boolean }) {
  const miss = <span className="sub" data-miss>미확인</span>;
  const closedGone = n.status === 'cancelled';
  const left = closedGone ? 0 : Math.max(0, n.face.usd - n.repaid.usd);
  const paid = n.repaid.usd > 0
    ? <>입금 {usd(n.repaid)}{n.paidOn ? <span className="sub">, {chainTime(n.paidOn)}</span> : null}{n.status === 'repaid' && n.repaid.usd < n.face.usd ? ', 감액' : ''}</>
    : isUnpaid(n, now) ? (hideUnpaid ? <span className="sub">만기 지남</span> : <span className="chip warn" title={UNPAID_TITLE}>입금 미확인</span>)
    : n.status === 'repaid' ? '업체 수금 신고' : now <= n.dueTs ? <span className="sub">만기 전</span> : miss;
  const cells: [string, React.ReactNode][] = [
    ['입항, 허가', <>{n.vessel.label ?? '배'} 입항 확인, 허가 {n.offchain?.permitNoMasked ?? n.permitKey.slice(0, 10)} 송장 {n.line}</>],
    ['발주 법인', n.debtor.label ? <>{n.debtor.label}{n.debtor.confirmed ? '' : <span className="sub"> (대조 전)</span>}</> : miss],
    ['인수 확인', n.receiptAttached || n.offchain?.files?.some((f) => f.kind === 'receipt') ? <>인수증 첨부{n.docVotes.length >= 2 ? ', 대조 2' : ''}</> : miss],
    ['④ 적재 완료', <span className="sub" data-miss>미확인(프로그램에 칸이 없음)</span>],
    ['송장과 약정 만기', n.invoiceNo ? <>{n.invoiceNo}, 만기 {chainTime(n.dueTs)}</> : miss],
    ['감액, 입금', paid],
    ['잔액', <span className="num">{usd(left)}</span>],
  ];
  return (
    <Panel title="연결표 한 줄" meta="서류가 빠진 칸은 미확인으로 둡니다. ④ 적재 완료는 프로그램에 칸이 없어 늘 미확인입니다.">
      <div className="tbl-wrap">
        <table className="tbl" data-linktable style={{ minWidth: 760 }}>
          <thead><tr>{cells.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody><tr>{cells.map(([h, v]) => <td key={h}>{v}</td>)}</tr></tbody>
        </table>
      </div>
    </Panel>
  );
}

/** 시범 풀 손실표(모의). 기획서 6.2 / sim/results/pilot_v6.md 1-2절 값 그대로 */
const LOSS_ROWS: [string, string, string, string, string][] = [
  ['그 밖의 채무자 1곳(2%)', '4,800만 원', '4,800만 원', '0', '5.52억 원'],
  ['공급업체 1곳의 채권이 전부 허위(5%)', '1.2억 원', '1.2억 원', '0', '4.8억 원'],
  ['대형 채무자 1곳(10%)', '2.4억 원', '2.4억 원', '0', '3.6억 원'],
  ['허위 1곳 + 대형 1곳', '3.6억 원', '3.6억 원', '0', '2.4억 원'],
  ['대형 채무자 2곳(20%)', '4.8억 원', '4.8억 원', '0', '1.2억 원'],
  ['대형 채무자 3곳(30%)', '7.2억 원', '6억 원(소진)', '1.2억 원(선순위 24억 원의 5.0%)', '0'],
];
export function PilotLossTable() {
  return (
    <Panel title={<>손실 순서: 시범 풀 <Tag kind="demo">모의</Tag></>} meta="풀 30억 원(모의, 약정 자금 0원) = 선순위 24억 원 + 후순위 6억 원(20%). 한도는 선순위 순자산 24억 원 기준.">
      <div className="tbl-wrap">
        <table className="tbl" data-losstable style={{ minWidth: 620 }}>
          <thead><tr><th>일어난 일</th><th className="r">잃은 선지급 원금</th><th className="r">후순위</th><th className="r">선순위</th><th className="r">남는 후순위</th></tr></thead>
          <tbody>
            {LOSS_ROWS.map((r) => (
              <tr key={r[0]}>{r.map((c, i) => <td key={i} className={i ? 'r num' : undefined}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small sub" style={{ margin: '8px 0 0' }}>
        회수 0, 상환청구 없음, 첫 회전이라 유보금 0으로 본 가장 나쁜 경우입니다. 손실은 업체 유보금 → 후순위 → 선순위 순서로 프로그램이 나눕니다. 숫자는 모의입니다.
      </p>
    </Panel>
  );
}

/** 배 화면: 이 배에 올라온 발주 회사별 다음 송장 값(미리보기). 대조로 확인된 발주 회사만 */
export function VesselNextInvoices({ vessel, notes }: { vessel: string; notes: NoteX[] }) {
  const rows = new Map<string, CompareRow>();
  let supplier: string | undefined;
  for (const n of notes) {
    if (!n.debtor.confirmed || !n.debtor.label || n.status === 'cancelled') continue;
    if (!rows.has(n.debtor.label)) rows.set(n.debtor.label, { who: `${n.debtor.label} 앞`, debtorName: n.debtor.label, debtorKey: n.debtor.key ?? undefined });
    supplier ??= n.supplier.pubkey;
  }
  if (!rows.size || !supplier) return null;
  return (
    <Panel title="같은 배의 다음 송장 값(미리보기)" meta="돈 낼 회사마다 그 회사의 결제 이력으로 값을 매깁니다. 같은 배라도 회사가 다르면 값이 다릅니다.">
      <NextInvoiceCompare vessel={vessel} supplier={supplier} rows={[...rows.values()].slice(0, 4)} />
    </Panel>
  );
}
