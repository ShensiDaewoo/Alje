import { Link } from 'wouter';
import { Hero } from '../../components/Hero';
import { BEmpty, BriefWrap, BRow, BSum, BTitle, Usd } from '../../components/Brief';
import { VName } from '../../components/NoteList';
import type { NoteX } from '../../api/types';
import { ActionBar } from '../../components/ActionBar';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, StatusChip, Tag } from '../../components/ui';
import { pct, relDays, usd } from '../../lib/format';
import { KycFlag } from '../../components/Records';
import { useChainNow, useData, useSession } from '../../lib/session';

/** 매입 금융회사(관리자)의 선지급 대기열: 살 수 있는 줄과 지금 사지 못하는 줄(까닭 포함), 심사 지표 */
export function AdvanceQueue() {
  const { spd } = useSession();
  const now = useChainNow(3000);
  const { data: notes, error } = useData((api) => api.notes({ status: 'registered' }));
  const { data: pool } = useData((api) => api.pool());
  const { data: m } = useData((api) => api.reviewMetrics());
  const list = (notes ?? []).filter((n) => n.status === 'registered');
  const adv = (n: NoteX) => n.actions.find((a) => a.id === 'advance');
  const ready = list.filter((n) => adv(n)?.enabled);
  const held = list.filter((n) => !adv(n)?.enabled);
  const offHold = held.filter((n) => ['PurchaseHold', 'SupplementOpen'].includes(adv(n)?.code ?? ''));
  const readySum = ready.reduce((a, n) => a + n.face.usd * (n.advanceRateBps ?? 0) / 10000, 0);

  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="매입 금융회사(관리자)" />
      <Hero title={<>선지급</>} />
      <BriefWrap more="심사 지표와 전체 보기" brief={(
        <>
          <BSum k="풀 현금" v={pool ? <Usd v={pool.poolCash.usd} /> : '…'} rows={[['지금 살 수 있음', `${ready.length}건`], ['선지급 합계', <Usd key="s" v={readySum} />], ['지금 사지 못함', `${held.length}건`]]} />
          <BTitle>지금 살 수 있는 채권</BTitle>
          {ready.length === 0 ? <BEmpty><b>지금 살 수 있는 채권이 없습니다</b></BEmpty> : ready.slice(0, 3).map((n) => (
            <BRow key={n.fp} href={`/notes/${n.fp}`} title={<><VName label={n.vessel.label} /> 송장 {n.line}</>} sub={n.supplier.label} value={<Usd v={n.face.usd * (n.advanceRateBps ?? 0) / 10000} />} />
          ))}
          <Link href={ready[0] ? `/notes/${ready[0].fp}` : '/o/bank'} className="btn route wide b-cta">{ready[0] ? '선지급 보내기' : '은행 내역 대조'}</Link>
        </>
      )}>
      <div className="page-head">
        <div>
          <p className="lead">심사 담당 두 사람이 대조했고 돈 낼 회사가 확인된 채권만 삽니다. 값(선지급 비율)은 프로그램이 채무자 결제 이력으로 정합니다. 매입 금융회사도 값을 고르지 않습니다. ⑦ 양도 제한, 외부 양도 확인이 모자란 채권은 매입 보류로 화면이 막습니다(체인 밖 규칙).</p>
        </div>
        <Link href="/o/bank" className="btn secondary">은행 내역 대조</Link>
      </div>
      <ErrorBox error={error} />
      {pool?.paused && <div className="callout warn"><div className="t">멈춤 상태입니다</div><p className="small">새 선지급과 예치를 프로그램이 거절합니다. <Link href="/o/settings">설정, 멈춤</Link>에서 풉니다.</p></div>}
      <Ledger>
        <Fig k="풀 현금" v={pool ? usd(pool.poolCash) : '…'} d="선지급에 쓸 수 있는 돈" />
        <Fig k="나가 있는 원금" v={pool ? usd(pool.outstandingPrincipal) : '…'} d={pool && pool.impairedPrincipal.usd > 0 ? `손상 ${usd(pool.impairedPrincipal)}` : '손상 없음'} />
        <Fig k="지금 살 수 있음" v={`${ready.length}건`} d={`선지급 합계 약 ${usd(readySum)}`} />
        <Fig k="지금 사지 못함" v={`${held.length}건`} d={offHold.length ? `그중 매입 보류, 보완 대기 ${offHold.length}건(체인 밖)` : '까닭은 건마다 적었습니다'} />
      </Ledger>
      {!notes && !error ? <Loading /> : (
        <>
          <Panel title="지금 살 수 있는 채권" meta="단추를 누르면 돈이 어디로 가는지 먼저 보입니다" className="flush">
            {ready.length === 0 ? <Empty title="지금 살 수 있는 채권이 없습니다">심사 담당 두 사람의 대조 서명을 기다리는 채권은 아래에 있습니다.</Empty> : (
              <ul className="list">{ready.map((n) => <Row key={n.fp} n={n} now={now} spd={spd} />)}</ul>
            )}
          </Panel>
          <Panel title="지금 사지 못하는 줄" meta="프로그램이 지금 거절할 줄과, 심사(체인 밖)에서 매입 보류, 보완 대기인 줄입니다. 까닭을 해결하면 위로 올라갑니다" className="flush">
            {held.length === 0 ? <Empty title="지금 사지 못하는 채권이 없습니다" /> : <ul className="list">{held.map((n) => <Row key={n.fp} n={n} now={now} spd={spd} />)}</ul>}
          </Panel>
          {m && (
            <Panel title={<>심사 지표 <Tag kind="offchain" /></>} meta="앱 서버의 운영 기록으로 셉니다. 시연 자료라 실무 값이 아닙니다">
              <Ledger cols={4}>
                <Fig k="보완 요청" v={`${m.supplements.total}건`} d={`열림 ${m.supplements.open}, 회신 ${m.supplements.answered}${Object.keys(m.supplements.byDoc).length ? ', ' + Object.entries(m.supplements.byDoc).map(([k, v]) => `${k} ${v}`).join(', ') : ''}`} />
                <Fig k="만기 전 대조 끝" v={`${m.notes.reviewedBeforeDue}/${m.notes.registered}건`} d={m.notes.reviewedRatio === null ? '-' : `${Math.round(m.notes.reviewedRatio * 100)}%`} />
                <Fig k="매입 보류" v={`${m.holds.purchaseHold}건`} d={`보완 대기 ${m.holds.supplementOpen}건`} />
                <Fig k="서류 준비(중앙값)" v={m.prepSeconds.median === null ? '-' : `${Math.round(m.prepSeconds.median / spd * 10) / 10}일`} d={`${m.prepSeconds.count}건, 허가서 저장→인수증`} />
              </Ledger>
              <p className="tiny sub" style={{ marginTop: 8 }}>{m.prepSeconds.note}</p>
            </Panel>
          )}
        </>
      )}
      </BriefWrap>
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
            <Link href={`/notes/${n.fp}`}><b>{n.vessel.label} 송장 {n.line}</b></Link>
            <span className="small sub">{n.supplier.label}</span>
          </div>
          <div className="small" style={{ marginTop: 3 }}>
            {n.debtor.label ?? <span style={{ color: 'var(--warn)' }}>발주 회사 칸 비움</span>} {n.debtor.grade && <GradeBadge grade={n.debtor.grade} score={n.debtor.score} />} <KycFlag debtorKey={n.debtor.key} />
            , 액면 <span className="num">{usd(n.face)}</span>
            {n.advanceRateBps ? <>, 선지급 {pct(n.advanceRateBps)} = <b className="num">{usd(n.face.usd * n.advanceRateBps / 10000)}</b></> : null}
            , 대조 {n.docVotes.length}/2, 만기 {relDays(n.dueTs, now, spd)}
          </div>
        </div>
      </div>
      {(() => { const a = n.actions.find((x) => x.id === 'advance'); return a && !a.enabled && a.reason ? <p className="small" style={{ marginTop: 6, color: 'var(--warn)' }} data-hold-code={a.code}>{a.code === 'PurchaseHold' || a.code === 'SupplementOpen' ? '체인 밖 심사 규칙' : '사지 못하는 까닭'}: {a.reason}{a.code ? <code style={{ marginLeft: 6 }}>{a.code}</code> : null}</p> : null; })()}
      <div style={{ marginTop: 8 }}><ActionBar note={n} compact exclude={['countersign', 'markOverdue']} /></div>
    </li>
  );
}
