import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import type { NoteX } from '../api/types';
import { usd } from '../lib/format';
import { useChainNow, useSession } from '../lib/session';
import { ActionBar } from './ActionBar';
import { Empty, StatusChip } from './ui';
import { Icon } from './icons';
import { UnpaidChip, isUnpaid } from './DemoParts';
import { seesUnpaid } from './Records';

// 만기 경과·연체 표시·분쟁·감액은 서로 다른 일이라 따로 거른다(만기가 지났다고 곧 연체 표시가 아니다)
export const FILTERS: { id: string; label: string; match: (n: NoteX, now: number) => boolean }[] = [
  { id: 'all', label: '전체', match: () => true },
  { id: 'open', label: '진행 중', match: (n) => n.status === 'registered' },
  { id: 'held', label: '매입 보류, 보완', match: (n) => n.status === 'registered' && !!n.review?.hold.held },
  { id: 'advanced', label: '선지급됨', match: (n) => n.status === 'advanced' },
  { id: 'pastDue', label: '만기 경과', match: (n, now) => (n.status === 'advanced' || n.status === 'registered') && n.dueTs < now },
  { id: 'overdue', label: '연체 표시', match: (n) => n.status === 'overdue' },
  { id: 'unpaid', label: '입금 미확인', match: (n, now) => isUnpaid(n, now) },
  { id: 'disputed', label: '분쟁', match: (n) => n.status === 'disputed' },
  { id: 'closed', label: '닫힘', match: (n) => n.status === 'repaid' && n.face.usd - n.repaid.usd - n.bankCharge.usd <= 0.005 },
  { id: 'short', label: '감액', match: (n) => n.status === 'repaid' && n.face.usd - n.repaid.usd - n.bankCharge.usd > 0.005 },
  { id: 'gone', label: '취소, 상각', match: (n) => n.status === 'cancelled' || n.status === 'defaulted' },
];

/** 시안의 여섯 칸 거르기(내 채권): 전체 · 진행 중 · 선지급됨 · 연체·분쟁 · 닫힘 · 취소·상각 */
export const SIX: { id: string; label: string; match: (n: NoteX, now: number) => boolean }[] = [
  FILTERS[0], FILTERS[1], FILTERS[3],
  { id: 'trouble', label: '연체, 분쟁', match: (n) => n.status === 'overdue' || n.status === 'disputed' },
  FILTERS.find((f) => f.id === 'unpaid')!,
  { id: 'closed6', label: '닫힘', match: (n) => n.status === 'repaid' },
  { id: 'gone', label: '취소, 상각', match: (n) => n.status === 'cancelled' || n.status === 'defaulted' },
];

/** 시안은 배 이름을 'S-04'처럼 짧게 적는다. '합성선'은 화면 읽기용으로 남긴다 */
export function VName({ label }: { label?: string | null }) {
  const l = label ?? '배';
  return l.startsWith('합성선 ') ? <><span className="sr-only">합성선 </span>{l.slice(4)}</> : <>{l}</>;
}
export function ShipIco() { return <span className="ship-ico" aria-hidden="true"><Icon name="ship" size={18} /></span>; }
export function Chev() { return <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>; }

export function NoteList({ notes, showActions = false, showSupplier = false, filterable = true, empty, six = false, pills = false, limit }: {
  notes: NoteX[]; showActions?: boolean; showSupplier?: boolean; filterable?: boolean; empty?: React.ReactNode;
  /** 시안의 여섯 칸 거르기만 쓴다(업체의 내 채권) */ six?: boolean; /** 웹에서도 상태를 알약으로 */ pills?: boolean; limit?: number;
}) {
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(!six);
  const now = useChainNow(2000);
  const { role } = useSession();
  // 입금 미확인은 그 채권의 업체와 매입 금융회사 쪽만 본다(공개·투자자 화면에는 거르기도 칩도 없다)
  const sees = (n: NoteX) => seesUnpaid(role?.kind, role?.kind === 'supplier' && role.pubkey === n.supplier.pubkey);
  const set = (six ? SIX : FILTERS).filter((x) => x.id !== 'unpaid' || seesUnpaid(role?.kind, role?.kind === 'supplier'));
  const list = useMemo(() => {
    const m = set.find((x) => x.id === f) ?? set[0];
    const qq = q.trim().toLowerCase();
    const out = notes.filter((n) => m.match(n, now) && (m.id !== 'unpaid' || sees(n)) && (!qq || [n.vessel.label, n.debtor.label, n.offchain?.permitNoMasked, n.invoiceNo, n.supplier.label].some((s) => s?.toLowerCase().includes(qq))));
    return limit ? out.slice(0, limit) : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, f, q, now, six, limit, role?.id]);
  const counts = useMemo(() => Object.fromEntries(set.map((x) => [x.id, notes.filter((n) => x.match(n, now) && (x.id !== 'unpaid' || sees(n))).length])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, now, six, role?.id]);
  const cur = set.find((x) => x.id === f) ?? set[0];
  const isOpen = open || f !== 'all';

  return (
    <div className={`notelist${pills ? ' pills' : ''}${isOpen ? ' f-open' : ''}`}>
      {filterable && (
        <div className="nl-tools">
          <label className="searchbox"><Icon name="search" size={22} stroke={2.2} /><span className="sr-only">배, 채무자, 허가번호로 찾기</span>
            <input type="search" placeholder="배, 채무자, 허가번호 검색" aria-label="배, 채무자, 허가번호로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="nl-fbar"><b>{cur.label} {list.length}건</b><button type="button" className="btn secondary" aria-expanded={open} onClick={() => setOpen(true)}><span className="web-only">상태 필터 / 상세 보기</span><span className="m-only">상태 필터</span> <Chev /></button></div>
          <div className="filters" role="group" aria-label="상태로 거르기">
            {set.map((x) => (
              <button key={x.id} type="button" aria-pressed={f === x.id} onClick={() => setF(x.id)}>{x.label} <span className="num">{counts[x.id]}</span></button>
            ))}
          </div>
          <p className="nl-count">{q.trim() ? `검색 ${list.length}건` : f === 'all' ? `${notes.length}건 중 1–${list.length}건 표시` : `${cur.label} ${list.length}건`}</p>
        </div>
      )}
      {list.length === 0 ? (
        f !== 'all' && notes.length > 0 && !q.trim()
          ? <div className="listcard empty"><span className="empty-ico"><Icon name="check" size={26} stroke={2.2} /></span><b>{cur.label} 채권이 없습니다.</b><span className="sub">다른 상태의 채권은 위 필터에서 확인하세요.</span><div style={{ marginTop: 14 }}><button type="button" className="btn secondary wide" onClick={() => setF('all')}>전체 채권 보기</button></div></div>
          : (empty ?? <Empty title="해당하는 채권이 없습니다" />)
      ) : (
        <ul className="list listcard">
          <li aria-hidden="true"><div className="nrow nrow-head"><span>{isOpen ? '배, 허가 송장' : '선박 송장 번호'}</span><span>허가번호</span><span className="c-debtor">돈 낼 회사</span><span className="amt">{isOpen ? '액면' : '금액'}</span><span>상태</span></div></li>
          {list.map((n) => (
            <li key={n.fp}>
              <Link href={`/notes/${n.fp}`} className="nrow" data-fp={n.fp}>
                <ShipIco />
                <span className="c-name t"><VName label={n.vessel.label} /> 송장 {n.line}</span>
                <span className="c-pmn pmn num">{n.offchain?.permitNoMasked ?? n.permitKey.slice(0, 10)}</span>
                <span className="c-debtor debtor">{showSupplier && n.supplier.label ? n.supplier.label + ', ' : ''}{n.debtor.label ?? <span style={{ color: 'var(--warn)' }}>발주 회사 칸 비움</span>}</span>
                {n.invoiceNo && <span className="c-inv">송장 {n.invoiceNo}</span>}
                <span className="c-amt amt">{usd(n.face)}</span>
                <span className="c-stt stt">
                  <StatusChip status={n.status} impaired={n.impaired} />{sees(n) && <UnpaidChip n={n} now={now} />}
                  {n.status === 'registered' && n.review?.hold.held && <span className="chip warn" data-hold={n.review.hold.code}>{n.review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류'}</span>}
                </span>
                <Chev />
              </Link>
              {showActions && n.actions.length > 0 && (
                <div className="nrow-actions"><ActionBar note={n} compact /></div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
