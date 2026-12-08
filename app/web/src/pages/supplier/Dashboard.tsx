import { useState } from 'react';
import { BpaBriefRow } from '../../components/BpaProgress';
import { ReturnedShips } from '../../components/ReturnedShips';
import { Link } from 'wouter';
import { RoleHint } from '../../components/Shell';
import { Chev, NoteList, VName } from '../../components/NoteList';
import { Hero, Sec } from '../../components/Hero';
import { Usd } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { ErrorBox, Loading, Panel, StatusChip, Tag } from '../../components/ui';
import { nextStepText } from '../../components/Wake';
import { usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { SupplierMetricsPanel } from './Metrics';
import { AccountConsentPanel } from '../../components/Records';

export function SupplierDashboard() {
  const [detail, setDetail] = useState(false);
  const { role } = useSession();
  const pubkey = role?.kind === 'supplier' ? role.pubkey ?? undefined : undefined;
  const { data: notes, error } = useData((api) => (pubkey ? api.notes({ supplier: pubkey }) : new Promise<never>(() => {})), [pubkey]);

  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  if (!role) return <div className="page"><Loading what="업체 정보" /></div>;
  const list = notes ?? [];
  const open = list.filter((n) => ['registered', 'advanced', 'overdue', 'disputed'].includes(n.status));
  const receivable = open.reduce((a, n) => a + (n.face.usd - n.repaid.usd), 0);
  const advanced = list.filter((n) => n.status === 'advanced' || n.status === 'overdue').reduce((a, n) => a + n.advance.usd, 0);
  const week = open.filter((n) => n.dueInDays !== undefined && n.dueInDays >= 0 && n.dueInDays <= 7);
  const can = (n: (typeof list)[number], id: string) => n.actions.some((a) => a.id === id && a.enabled);
  const todo = list.filter((n) => (can(n, 'attachReceipt') && !n.receiptAttached) || can(n, 'recordPayment'));
  const waiting = list.filter((n) => n.status === 'registered' && n.receiptAttached);

  const waitText = (n: (typeof list)[number]) => (!n.debtor.label ? '발주 회사 미확인' : `대조 ${n.docVotes.length}/2`);
  return (
    <div className="page dash">
      <Hero variant="tall" who={role?.label ?? '공급업체'} greet={`${role?.label ?? '공급업체'}님,`} title={<>오늘의 채권을 확인하세요.</>}
        amount={{ k: '받을 돈', v: notes ? <Usd v={receivable} /> : 'USD …' }}
        stats={notes ? [{ k: '먼저 받은 돈', v: <Usd v={advanced} /> }, { k: '심사 중', v: <>{waiting.length}<span className="u">건</span></> }] : undefined} />
      <ErrorBox error={error} />
      {!notes && !error ? <Loading /> : (
        <>
          {!detail ? (
          <div className="dash-brief">
            {todo.length > 0 && (
              <section className="d-todo brief" aria-labelledby="d-todo-b">
                <Sec title="내가 할 일" id="d-todo-b" meta={`${todo.length}건`} />
                <div className="card d-card">
                  <ul className="rows">
                    {todo.slice(0, 2).map((n) => (
                      <li key={n.fp}><Link href={`/notes/${n.fp}`} className="rowlink"><span className="grow"><b><VName label={n.vessel.label} /> 송장 {n.line}</b><span className="muted small" style={{ display: 'block' }}>{nextStepText(n)}</span></span><b className="num">{usd(n.face)}</b><Chev /></Link></li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
            <section className="d-latest" aria-labelledby="d-recent-b">
              <Sec title="최근 채권" id="d-recent-b" meta={<Link href="/s/notes">모두 보기 ›</Link>} />
              {list.length === 0 ? <div className="card tl-none"><b>아직 채권이 없습니다.</b></div> : (
                <ol className="tl">
                  {list.slice(0, todo.length > 0 ? 2 : 3).map((n) => (
                    <li key={n.fp} className={`tl-i ${n.status}`}>
                      <Link href={`/notes/${n.fp}`} className="card tl-row">
                        <span className="grow"><b><VName label={n.vessel.label} /> 송장 {n.line}</b><span className="tl-st"><StatusChip status={n.status} /></span></span>
                        <b className="num tl-amt"><Usd v={n.face.usd} /></b>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <ReturnedShips open={open} />
            <div className="brief-rows">
              <button type="button" className="card briefrow" aria-expanded="false" onClick={() => setDetail(true)}><span className="grow"><b>내 채권 현황</b><span className="muted">선지급, 유보금, 만기 확인</span></span><Chev /></button>
              <BpaBriefRow />
            </div>
            <div className="brief-cta">
              <Link href="/s/new" className="btn route cta" data-testid="todo-new-permit">허가서 올리기</Link>
              <p className="brief-note">화면 속 값은 합성 자료</p>
            </div>
          </div>
          ) : (
          <div className="dash-grid">
            <section className="d-stats" aria-labelledby="d-stats-h">
              <Sec title="내 채권 현황" id="d-stats-h" meta={<span className="web-only">합성 데이터</span>} />
              <div className="stat3">
                <div className="st"><span className="ico-sq"><Icon name="coins" /></span><div><div className="k">선지급 받은 돈</div><div className="v num"><span className="web-only">USD </span><span className="m-only">$</span>{Math.round(advanced).toLocaleString('en-US')}</div></div></div>
                <div className="st"><span className="ico-sq"><Icon name="coins" /></span><div><div className="k">유보금</div><div className="v num"><span className="web-only">USD </span><span className="m-only">$</span>{(role?.member?.reserve?.usd ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}</div></div></div>
                <div className="st"><span className="ico-sq"><Icon name="sheet" /></span><div><div className="k">7일 안 만기</div><div className="v num">{week.length}건</div></div></div>
              </div>
            </section>

            <div className="d-left">
              <section className="d-todo" aria-labelledby="d-todo-h">
                <Sec title="내가 할 일" id="d-todo-h" meta={<span className="m-only">합성 데이터</span>} />
                <div className="card d-card">
                  {todo.length === 0 ? (
                    <div className="todo-none"><span className="ico-sq lg"><Icon name="check" stroke={2.4} /></span><div><b>지금 할 일이 없습니다.</b><span className="muted">인수증 첨부, 수금 신고 대기 없음</span></div></div>
                  ) : (
                    <ul className="rows">
                      {todo.slice(0, 5).map((n) => (
                        <li key={n.fp}><Link href={`/notes/${n.fp}`} className="rowlink"><span className="grow"><b><VName label={n.vessel.label} /> 송장 {n.line}</b><span className="muted small" style={{ display: 'block' }}>{nextStepText(n)}</span></span><b className="num">{usd(n.face)}</b><Chev /></Link></li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
              <section className="d-wait" aria-labelledby="d-wait-h">
                <Sec title="매입 금융회사가 볼 것" id="d-wait-h" meta={<span className="m-only">대기 {waiting.length}건</span>} />
                <div className="card d-card">
                  {waiting.length === 0 ? <p className="muted">기다리는 채권이 없습니다.</p> : (
                    <ul className="rows wait">
                      {waiting.slice(0, 5).map((n) => (
                        <li key={n.fp}><Link href={`/notes/${n.fp}`} className="rowlink"><b className="w-name"><VName label={n.vessel.label} /> 송장 {n.line}</b><span className="w-st muted">{waitText(n)}</span><b className="num w-amt">{usd(n.face)}</b><Chev /></Link></li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </div>

            <section className="d-recent" aria-labelledby="d-recent-h">
              <div className="card d-card recent">
                <Sec title="최근 채권" id="d-recent-h" meta={<Link href="/s/notes">모두 보기 ›</Link>} />
                <NoteList notes={list} limit={4} filterable={false} pills />
              </div>
            </section>
          </div>
          )}

          {detail && <button type="button" className="btn secondary wide dash-less" onClick={() => { setDetail(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
          {detail && <SupplierMetricsPanel />}
          {detail && <Panel title="내 장부 맞춰 보기" meta="체인 밖, 점수에 들어가지 않음" actions={<Link href="/s/ledger" className="btn small secondary" data-testid="to-ledger">장부 열기</Link>}>
            <p className="small">매출 장부와 은행 입금 내역을 놓고 송장마다 입금됨, 입금 대기, 만기 지남을 봅니다. 업체 자신의 기록이며 매입 금융회사의 확인이 아닙니다. 여기서 양식 7 초안도 내려받습니다.</p>
          </Panel>}
          {detail && <AccountConsentPanel />}
          <p className="foot-note">부산항 외항선에 납품하고 세관에 낸 적재허가서 한 장에서 시작합니다. 자료는 모두 합성입니다. <Tag kind="synthetic" /></p>
        </>
      )}
    </div>
  );
}
