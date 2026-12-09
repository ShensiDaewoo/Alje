// 양도 통지서(G-051): 선지급(양도)한 채권을 달(시연 날짜) × 공급업체–채무자 쌍으로 묶어 쌍마다 통지서 한 장.
// 체인 밖 문서다. 확정일자 칸은 비워 두고(공증인이 채움), 지급 계좌는 종전 계좌(공급업체 명의) 그대로가 기본이다.
import { useEffect, useState } from 'react';
import { Hero } from '../../components/Hero';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { Dialog, MoneyMove } from '../../components/Dialog';
import { NOTICE_AFTER_NOTE, NOTICE_SECOND_PATH, saveDl, useBundles, type NoticeBatchView } from '../../api/bundles';
import { ApiFailure, type ApiError } from '../../api/types';
import { usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import '../supplier/receivables.css';
import { BEmpty, BriefWrap, BSum, Usd } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { OIco, ORows } from './mobile';

const toErr = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });

export function Notices() {
  const { role, toast } = useSession();
  const b = useBundles();
  const ok = role?.kind === 'admin' || role?.kind === 'attestor';
  const list = useData(() => (ok ? b.notices() : Promise.resolve(null)), [b, ok]);
  const [batch, setBatch] = useState<string | null>(null);
  const [view, setView] = useState<NoticeBatchView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const mobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);
  const [marking, setMarking] = useState<string[] | null>(null);
  const [tick, setTick] = useState(0);
  const first = list.data?.batches[0]?.batch ?? null;
  const cur = batch ?? first;
  useEffect(() => {
    if (!cur) { setView(null); return; }
    let alive = true;
    setErr(null);
    b.noticeBatch(cur).then((v) => { if (alive) setView(v); }, (e) => { if (alive) { setView(null); setErr(toErr(e)); } });
    return () => { alive = false; };
  }, [b, cur, list.data, tick]);
  if (role && !ok) return <div className="page"><RoleHint kinds={['admin']} label="매입 금융회사" /></div>;

  const download = async () => {
    if (!view) return;
    setBusy('md'); setErr(null);
    try { saveDl(await b.noticeMd(view.batch)); } catch (e) { setErr(toErr(e)); }
    setBusy(null);
  };
  // 보낸 날 적기(체인 밖 기록). 내용증명은 매입 금융회사가 앱 밖에서 보내고, 보낸 뒤 여기 적는다
  const isAdmin = role?.kind === 'admin';
  const unsent = view ? view.notices.filter((n) => !n.sent) : [];
  const markSent = async () => {
    const ids = marking ?? [];
    setMarking(null); setBusy('sent'); setErr(null);
    try { const r = await b.noticeSent(ids); toast({ kind: 'ok', title: `보낸 날 적음: ${r.sent}건(${r.on})` }); setTick((x) => x + 1); } catch (e) { setErr(toErr(e)); }
    setBusy(null);
  };
  const sentText = (n: NoticeBatchView['notices'][number]) => (n.sent ? `보냄 ${n.sent.on}` : '안 보냄');
  // 휴대폰 간단 화면: 안 보낸 통지서 수, 채무자별 줄(보냄 상태, 누르면 양도인, 양수인), 주 버튼 하나
  const e0 = list.error ?? err;
  const brief = !mobile ? null : (
    <>
      <BSum k="아직 안 보낸 통지서" v={view ? `${unsent.length}건` : list.data && !cur ? '0건' : '…'} />
      {list.data && list.data.batches.length === 0 && <BEmpty><b>양도한 채권이 없습니다</b></BEmpty>}
      {view && view.notices.length > 0 && (
        <ORows rows={view.notices.slice(0, 3).map((n) => ({
          key: n.id, ico: <OIco kind="doc" tone={n.sent ? 'ok' : 'warn'} />, title: n.debtor.label, sub: sentText(n), subTone: n.sent ? 'ok' : 'warn', value: <Usd v={n.total.usd} />,
          onClick: () => setOpenId(openId === n.id ? null : n.id), open: openId === n.id,
          detail: [['양도인', n.assignor.label], ['양수인', n.assignee.label], ['송장', `${n.invoices.length}건, ${n.issueDate} 이후`], ['확정일자', '빈칸, 공증인이 채움']] as [string, string][],
        }))} />
      )}
      {e0 && <p className="o-err">{e0.message}</p>}
      {view && <div className="o-acts">{isAdmin && unsent.length > 0
        ? <button type="button" className="btn route" disabled={!!busy} onClick={() => setMarking(unsent.map((n) => n.id))} data-testid="notice-sent">{busy === 'sent' && <Spinner />}안 보낸 {unsent.length}건 보냄으로 적기</button>
        : <button type="button" className="btn route" disabled={!!busy} onClick={download}>{busy === 'md' && <Spinner />}통지서 내려받기</button>}</div>}
    </>
  );

  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">한 달(시연 날짜)의 매입 묶음마다 공급업체–채무자 쌍에 통지서 한 장을 만듭니다. <Tag kind="offchain" /> <Tag kind="synthetic" /></p>
        </div>
      </div>
      <div className="callout land">
        <div className="t" data-testid="notices-after">{NOTICE_AFTER_NOTE}</div>
        <p className="small" style={{ marginTop: 4 }}>지급 계좌는 종전 계좌(공급업체 명의) 그대로가 기본입니다. 통지서 문장: 「{NOTICE_SECOND_PATH}」. 확정일자 칸은 비워 두고 공증인이 채웁니다. 통지서 해시를 체인에 남기는 칸(notice_hash)은 <Tag kind="design" />입니다.</p>
      </div>
      <ErrorBox error={list.error ?? err} />
      {list.loading && !list.data && <Loading what="양도 통지서" />}
      {list.data && list.data.batches.length === 0 && <Empty title="양도한 채권이 없습니다">선지급(양도)이 끝난 채권만 통지서에 들어갑니다.</Empty>}
      {list.data && list.data.batches.length > 0 && (
        <Panel title="매입 묶음" meta={`${list.data.batches.length}개 달`}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="notice-batches">
            {list.data.batches.map((x) => (
              <button key={x.batch} type="button" className={`btn small ${x.batch === cur ? '' : 'secondary'}`} data-batch={x.batch} onClick={() => setBatch(x.batch)}>
                {x.batch}, 통지서 {x.notices}, 송장 {x.invoices}, {usd(x.total)}
              </button>
            ))}
          </div>
        </Panel>
      )}
      {view && (
        <Panel title={`${view.batch} 묶음, 통지서 ${view.notices.length}장`} actions={
          <button type="button" className="btn small secondary" disabled={!!busy} data-testid="notice-md" onClick={async () => {
            setBusy('md'); setErr(null);
            try { saveDl(await b.noticeMd(view.batch)); } catch (e) { setErr(toErr(e)); }
            setBusy(null);
          }}>{busy === 'md' && <Spinner />}통지서 내려받기(.md)</button>
        }>
          <ul className="rcv-list" data-testid="notice-list">
            {view.notices.map((n) => (
              <li key={n.id} data-notice={n.id} data-count={n.invoices.length}>
                <div className="rcv-head"><b>{n.debtor.label}</b><span className="tiny sub">통지일 {n.issueDate} 이후</span>
                  {n.sent ? <span className="chip ok" data-sent="yes">보냄 {n.sent.on}</span> : <span className="chip warn" data-sent="no">안 보냄</span>}
                  {!n.sent && isAdmin && <button type="button" className="btn small secondary" disabled={!!busy} data-testid="notice-sent-one" onClick={() => setMarking([n.id])}>보냄으로 적기</button>}
                </div>
                <div className="rcv-meta">양도인 {n.assignor.label} → 양수인 {n.assignee.label}</div>
                <div className="rcv-meta">송장 {n.invoices.length}건, 합계 <span className="num">{usd(n.total)}</span>: {n.invoices.map((i) => `${i.invoiceNo}(${i.vessel}, 송장 ${i.line})`).join(', ')}</div>
                <div className="rcv-meta">확정일자: <span className="sub">빈칸(공증인이 채움)</span></div>
                <div className="tiny sub mono" style={{ overflowWrap: 'anywhere' }}>sha256 {n.sha256}</div>
                <details><summary className="small">통지서 글 보기</summary><pre className="rcv-pre" data-testid="notice-text">{n.markdown}</pre></details>
              </li>
            ))}
          </ul>
          <p className="tiny sub" style={{ marginTop: 8 }}>쌍마다 묶음 수(월 1회면 연 12회까지): {view.pairYear.map((p) => `${p.assignor}–${p.debtor} ${p.batches}회`).join(', ')}</p>
        </Panel>
      )}
    </>
  );

  return (
    <div className="page stack" data-testid="notices-page">
      <Hero title={<>양도 통지서</>} />
      {mobile ? <BriefWrap more={view && view.notices.length > 3 ? `${view.notices.length}장 모두 보기` : isAdmin && unsent.length > 0 ? '내려받기와 자세히 보기' : '자세히 보기'} brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}
      <Dialog open={!!marking} title="보낸 날 적기" onClose={() => setMarking(null)}
        footer={<><button type="button" className="btn secondary" onClick={() => setMarking(null)}>그만두기</button><button type="button" className="btn route" onClick={markSent} data-confirm="notice-sent">보냄으로 적기</button></>}>
        <MoneyMove rows={[['통지서', `${marking?.length ?? 0}장`], ['보내는 방법', '내용증명(앱 밖)'], ['기록', '체인 밖'], ['돈', '움직이지 않음']]} />
        <p>내용증명을 보낸 뒤에 적습니다. 앱은 통지서를 보내지 않고, 오늘(시연 날짜)을 보낸 날로 적습니다. 한 번 적은 날은 바꾸지 않습니다.</p>
      </Dialog>
    </div>
  );
}
