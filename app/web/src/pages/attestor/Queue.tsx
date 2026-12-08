import { Link } from 'wouter';
import { Hero } from '../../components/Hero';
import { BEmpty, BriefWrap, BTitle, Usd } from '../../components/Brief';
import { VName } from '../../components/NoteList';
import type { NoteX } from '../../api/types';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Fig, Ledger, Loading, Panel, StatusChip } from '../../components/ui';
import { relDays, usd } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';

/** 심사 담당 서명 대기열: 서류 대조, 첫 거래 입금 확인 */
export function AttestorQueue() {
  const { role, spd } = useSession();
  const now = useChainNow(3000);
  const { data: notes, error } = useData((api) => api.notes());
  const { data: vessels } = useData((api) => api.vessels());
  const me = role?.attestorIndex;
  const list = notes ?? [];
  const docs = list.filter((n) => n.status === 'registered' && n.docVotes.length < 2);
  const paid = list.filter((n) => n.actions.some((a) => a.id === 'attestPaid') && n.paidVotes.length < 2);
  const mineTodo = docs.filter((n) => me === undefined || !n.docVotes.includes(me));
  // 서명은 끝났지만 ⑦·외부 양도 확인이 모자라 매입 보류인 줄(체인 밖 점검표만 다시 저장하면 된다)
  const q7Todo = list.filter((n) => n.status === 'registered' && n.docVotes.length >= 2 && n.review?.hold.code === 'PurchaseHold');
  const calls = (vessels ?? []).reduce((a, v) => a + (v.calls ?? []).filter((c) => !c.confirmed).length, 0);

  return (
    <div className="page stack">
      <RoleHint kinds={['attestor']} label="심사 담당" />
      <Hero title={<><span className="web-only">서명 대기열</span><span className="m-only">서명 대기 {mineTodo.length}건</span></>} />
      <BriefWrap more="전체 대기열 보기" brief={!notes ? null : (
        <>
          {mineTodo.length === 0 ? <BEmpty><b>대조할 채권이 없습니다</b></BEmpty> : [...mineTodo].sort((a, b) => Number(!!b.receiptAttached) - Number(!!a.receiptAttached)).slice(0, 3).map((n) => (
            <div key={n.fp} className="b-card b-qcard">
              <div className="b-line"><b><VName label={n.vessel.label} /> 송장 {n.line}</b><b className="num"><Usd v={n.face.usd} /></b></div>
              <div className="b-line"><span className="b-sub">{n.supplier.label}</span><span className={`chip ${n.receiptAttached ? 'ok' : 'warn'}`}>{n.receiptAttached ? '인수증 있음' : '인수증 없음'}</span></div>
              <div className="b-acts"><Link href={`/notes/${n.fp}`} className="btn secondary">채권 보기</Link><Link href={`/a/review/${n.fp}`} className="btn route">대조하기</Link></div>
            </div>
          ))}
          {mineTodo.length > 3 && <BTitle meta={`${mineTodo.length - 3}건 더 있음`}>그 밖의 대기</BTitle>}
        </>
      )}>
      <div className="page-head">
        <div>
          <p className="lead">업체가 낸 가린 허가서와 인수증을 원본 값과 맞춰 보고 서명합니다. 두 사람(자리 1, 2)이 서명해야 정족수가 찹니다. 서명은 "사본 대조"이지 세관, 선장의 확인이 아닙니다.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      {!notes && !error ? <Loading /> : (
        <>
          <Ledger>
            <Fig k="내가 대조할 것" v={`${mineTodo.length}건`} d={me !== undefined ? `내 자리: ${me}` : '심사 담당 역할로 바꾸면 서명합니다'} />
            <Fig k="대조 진행 중" v={`${docs.length}건`} d="두 사람 중 한 사람 이상이 아직" />
            <Fig k="첫 거래 입금 확인" v={`${paid.length}건`} d="선지급 없이 닫힌 첫 거래" />
            <Fig k="입항 확인 대기" v={`${calls}건`} d={<Link href="/a/vessels">배 심사, 입항으로</Link>} />
          </Ledger>
          <Panel title="서류 대조" meta="인수증을 붙인 송장부터 봅니다" className="flush">
            {docs.length === 0 ? <Empty title="대조할 채권이 없습니다" /> : (
              <ul className="list">
                {[...docs].sort((a, b) => Number(!!b.receiptAttached) - Number(!!a.receiptAttached)).map((n) => <QRow key={n.fp} n={n} me={me} now={now} spd={spd} kind="doc" />)}
              </ul>
            )}
          </Panel>
          {q7Todo.length > 0 && (
            <Panel title="⑦ 확인이 남은 송장(매입 보류)" meta="대조 서명은 모였지만 양도 제한, 외부 양도 확인이 두 사람에 못 미칩니다. 점검표만 다시 저장하면 됩니다(체인 밖)" className="flush">
              <ul className="list" data-testid="q7-todo">{q7Todo.map((n) => <QRow key={n.fp} n={n} me={me} now={now} spd={spd} kind="doc" />)}</ul>
            </Panel>
          )}
          {paid.length > 0 && (
            <Panel title="첫 거래 입금 확인" meta="업체가 수금 신고를 했고, 은행 입금을 확인해 서명합니다" className="flush">
              <ul className="list">{paid.map((n) => <QRow key={n.fp} n={n} me={me} now={now} spd={spd} kind="paid" />)}</ul>
            </Panel>
          )}
        </>
      )}
      </BriefWrap>
    </div>
  );
}

function QRow({ n, me, now, spd, kind }: { n: NoteX; me?: number; now: number; spd: number; kind: 'doc' | 'paid' }) {
  const votes = kind === 'doc' ? n.docVotes : n.paidVotes;
  const signed = me !== undefined && votes.includes(me);
  return (
    <li className="row between" style={{ padding: '12px 18px' }} data-queue-fp={n.fp}>
      <div style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: 8 }}>
          <StatusChip status={n.status} />
          <b>{n.vessel.label} 송장 {n.line}</b>
          <span className="small sub">{n.supplier.label}</span>
        </div>
        <div className="small" style={{ marginTop: 3 }}>
          {n.debtor.label ?? <span style={{ color: 'var(--warn)' }}>발주 회사 칸 비움</span>}, <span className="num">{usd(n.face)}</span>, 만기 {relDays(n.dueTs, now, spd)}
          {kind === 'doc' && <>, {n.receiptAttached ? '인수증 있음' : <span style={{ color: 'var(--warn)' }}>인수증 없음</span>}</>}
          {kind === 'doc' && n.review && <>, 심사 {n.review.stageLabel}</>}
        </div>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <span className={`chip ${votes.length >= 2 ? 'ok' : 'plain'}`} title="서명한 자리">{votes.length}/2{votes.length ? `, 자리 ${votes.join(', ')}` : ''}</span>
        {kind === 'doc' && (n.review?.openSupplements ?? 0) > 0 && <span className="chip warn">보완 대기</span>}
        {kind === 'doc' && n.review?.hold.code === 'PurchaseHold' && n.docVotes.length >= 2 && <span className="chip warn">매입 보류</span>}
        {signed ? <span className="small sub">내 서명 끝</span> : null}
        {kind === 'doc'
          ? <Link href={`/a/review/${n.fp}`} className={`btn small ${signed ? 'secondary' : 'route'}`}>{signed ? '다시 보기' : '대조하기'}</Link>
          : <Link href={`/notes/${n.fp}`} className="btn small route">입금 확인</Link>}
      </div>
    </li>
  );
}
