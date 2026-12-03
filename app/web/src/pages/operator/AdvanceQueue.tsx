import { Link } from 'wouter';
import type { NoteX } from '../../api/types';
import { ActionBar } from '../../components/ActionBar';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, StatusChip } from '../../components/ui';
import { pct, relDays, usd } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';

/** 운영자의 선지급 대기열: 살 수 있는 줄과 지금 사지 않는 줄(까닭 포함) */
export function AdvanceQueue() {
  const { spd } = useSession();
  const now = useChainNow(3000);
  const { data: notes, error } = useData((api) => api.notes({ status: 'registered' }));
  const { data: pool } = useData((api) => api.pool());
  const list = (notes ?? []).filter((n) => n.status === 'registered');
  const adv = (n: NoteX) => n.actions.find((a) => a.id === 'advance');
  const ready = list.filter((n) => adv(n)?.enabled);
  const held = list.filter((n) => !adv(n)?.enabled);
  const readySum = ready.reduce((a, n) => a + n.face.usd * (n.advanceRateBps ?? 0) / 10000, 0);

  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="운영자" />
      <div className="page-head">
        <div>
          <h1>선지급</h1>
          <p className="lead">심사 담당 두 사람이 대조했고 돈 낼 회사가 확인된 줄만 삽니다. 값(선지급 비율)은 프로그램이 채무자 결제 이력으로 정합니다. 운영자는 고르지 않습니다.</p>
        </div>
        <Link href="/o/bank" className="btn secondary">은행 내역 대조</Link>
      </div>
      <ErrorBox error={error} />
      {pool?.paused && <div className="callout warn"><div className="t">멈춤 상태입니다</div><p className="small">새 선지급과 예치를 프로그램이 거절합니다. <Link href="/o/settings">설정·멈춤</Link>에서 풉니다.</p></div>}
      <Ledger>
        <Fig k="풀 현금" v={pool ? usd(pool.poolCash) : '…'} d="선지급에 쓸 수 있는 돈" />
        <Fig k="나가 있는 원금" v={pool ? usd(pool.outstandingPrincipal) : '…'} d={pool && pool.impairedPrincipal.usd > 0 ? `손상 ${usd(pool.impairedPrincipal)}` : '손상 없음'} />
        <Fig k="지금 살 수 있음" v={`${ready.length}건`} d={`선지급 합계 약 ${usd(readySum)}`} />
        <Fig k="보류" v={`${held.length}건`} d="까닭은 줄마다 적었습니다" />
      </Ledger>
      {!notes && !error ? <Loading /> : (
        <>
          <Panel title="지금 살 수 있는 줄" meta="단추를 누르면 돈이 어디로 가는지 먼저 보입니다" className="flush">
            {ready.length === 0 ? <Empty title="지금 살 수 있는 줄이 없습니다">심사 담당 두 사람의 대조 서명을 기다리는 줄은 아래에 있습니다.</Empty> : (
              <ul className="list">{ready.map((n) => <Row key={n.fp} n={n} now={now} spd={spd} />)}</ul>
            )}
          </Panel>
          <Panel title="보류" meta="프로그램이 지금 거절할 줄입니다. 까닭을 해결하면 위로 올라갑니다" className="flush">
            {held.length === 0 ? <Empty title="보류한 줄이 없습니다" /> : <ul className="list">{held.map((n) => <Row key={n.fp} n={n} now={now} spd={spd} />)}</ul>}
          </Panel>
        </>
      )}
    </div>
  );
}

function Row({ n, now, spd }: { n: NoteX; now: number; spd: number }) {
  return (
    <li style={{ padding: '12px 18px' }} data-advance-fp={n.fp}>
      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            <StatusChip status={n.status} impaired={n.impaired} />
            <Link href={`/notes/${n.fp}`}><b>{n.vessel.label} · 줄 {n.line}</b></Link>
            <span className="small sub">{n.supplier.label}</span>
          </div>
          <div className="small" style={{ marginTop: 3 }}>
            {n.debtor.label ?? <span style={{ color: 'var(--warn)' }}>발주 회사 칸 비움</span>} {n.debtor.grade && <GradeBadge grade={n.debtor.grade} score={n.debtor.score} />}
            {' '}· 액면 <span className="num">{usd(n.face)}</span>
            {n.advanceRateBps ? <> · 선지급 {pct(n.advanceRateBps)} = <b className="num">{usd(n.face.usd * n.advanceRateBps / 10000)}</b></> : null}
            {' '}· 대조 {n.docVotes.length}/2 · 만기 {relDays(n.dueTs, now, spd)}
          </div>
        </div>
      </div>
      {(() => { const a = n.actions.find((x) => x.id === 'advance'); return a && !a.enabled && a.reason ? <p className="small" style={{ marginTop: 6, color: 'var(--warn)' }}>보류 까닭: {a.reason}{a.code ? <code style={{ marginLeft: 6 }}>{a.code}</code> : null}</p> : null; })()}
      <div style={{ marginTop: 8 }}><ActionBar note={n} compact exclude={['countersign', 'markOverdue']} /></div>
    </li>
  );
}
