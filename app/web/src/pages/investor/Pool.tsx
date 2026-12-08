import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { BKv, BriefWrap, BSum, Usd } from '../../components/Brief';
import type { ApiError, PoolMoveKind } from '../../api/types';
import { LossLayers } from '../../components/charts';
import { Dialog, MoneyMove } from '../../components/Dialog';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Fig, Ledger, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { PoolExtraSections } from './PoolExtra';
import { useIsMobile } from '../../lib/useIsMobile';

const price = (p: number | null | undefined) => (p === null || p === undefined ? '-' : `$${p.toFixed(4)}`);

/** 풀 현황, 손실이 메워지는 순서, 내 지분과 예치·환매 */
export function PoolPage() {
  const { role } = useSession();
  const { data: pool, error } = useData((a) => a.pool());
  const { data: roles } = useData((a) => a.roles());
  const suppliers = (roles ?? []).filter((r) => r.kind === 'supplier');
  const [sid, setSid] = useState<string>('');
  const mobile = useIsMobile();
  const sup = suppliers.find((r) => r.id === sid) ?? suppliers[0];
  if (error && !pool) return <div className="page"><ErrorBox error={error} /></div>;
  if (!pool) return <div className="page"><Loading what="풀" /></div>;
  const senior = pool.poolCash.usd + pool.outstandingPrincipal.usd;
  const junior = role?.kind === 'junior';
  const investorish = role?.kind === 'investor' || role?.kind === 'junior';

  return (
    <div className="page stack">
      <RoleHint kinds={['investor', 'junior']} label="투자자" />
      <Hero title={<>풀과 내 지분</>} />
      <BriefWrap more={investorish ? '예치, 환매 열기' : '자세히 보기'} brief={(
        <>
          <BSum k="풀 현금" v={<Usd v={pool.poolCash.usd} />} rows={[['나가 있는 원금', <Usd key="o" v={pool.outstandingPrincipal.usd} />], ['손상 원금', <Usd key="i" v={pool.impairedPrincipal.usd} />]]} />
          <BKv rows={[['선순위 지분 가격', <><span className="u">USD </span>{pool.seniorSharePrice?.toFixed(4) ?? '-'}</>], ['후순위 지분 가격', <><span className="u">USD </span>{pool.juniorSharePrice?.toFixed(4) ?? '-'}</>], ['후순위 현금', <Usd key="j" v={pool.juniorCash.usd} />], ['등록된 채권', `${pool.noteCount}건`]]} />
        </>
      )}>
      <div className="page-head">
        <div>
          <p className="lead">선순위 투자자의 돈으로 송장을 사고, 손실은 그 채권을 올린 업체의 유보금 → 후순위 → 선순위 차례로 메웁니다. 모든 숫자는 체인의 풀 계정에서 읽습니다. <Tag kind="chain" /></p>
        </div>
        {pool.paused && <span className="chip bad">멈춤: 예치 거절, 환매는 됨</span>}
      </div>
      <Ledger cols={5}>
        <Fig k="풀 현금" v={usd(pool.poolCash)} d="선지급과 환매에 쓸 수 있는 돈" />
        <Fig k="나가 있는 원금" v={usd(pool.outstandingPrincipal)} d={`채권 ${pool.noteCount}건 등록됨`} />
        <Fig k="손상 원금" v={usd(pool.impairedPrincipal)} d="만기+유예가 지난 선지급 원금. 환매 가격에서 뺍니다" />
        <Fig k="선순위 지분 가격" v={price(pool.seniorSharePrice)} d={`지분 ${(Number(pool.seniorSharesTotal) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })}좌`} />
        <Fig k="후순위 지분 가격" v={price(pool.juniorSharePrice)} d={`후순위 현금 ${usd(pool.juniorCash)}`} />
      </Ledger>
      <div className="grid-2">
        <Panel title="손실이 메워지는 순서" meta={mobile ? undefined : '막대 너비는 지금 각 층의 돈입니다. 손실을 가정해 움직여 보세요.'}>
          {suppliers.length > 1 && (
            <div className="field" style={{ marginBottom: 12, maxWidth: 320 }}>
              <label htmlFor="losssup">손실 난 채권을 올린 업체</label>
              <select id="losssup" className="input" value={sup?.id ?? ''} onChange={(e) => setSid(e.target.value)}>
                {suppliers.map((r) => <option key={r.id} value={r.id}>{r.label}, 유보금 {usd(r.member?.reserve?.usd ?? 0)}</option>)}
              </select>
            </div>
          )}
          {mobile ? (
            // 휴대폰: 가로 누적 막대 대신 같은 값을 줄 목록으로 보인다
            <div className="o-flat" data-testid="loss-layers-rows">
              <BKv rows={[[`1. ${sup ? sup.label.replace(/\(합성\)$/, '') : '업체'} 유보금`, <Usd key="a" v={sup?.member?.reserve?.usd ?? pool.supplierReserveTotal.usd} />], ['2. 후순위(공동 준비금)', <Usd key="b" v={pool.juniorCash.usd} />], ['3. 선순위', <Usd key="c" v={senior} />]]} />
            </div>
          ) : (
            <LossLayers supplierReserve={sup?.member?.reserve?.usd ?? pool.supplierReserveTotal.usd} juniorCash={pool.juniorCash.usd} seniorNav={senior} supplierLabel={sup ? sup.label.replace(/\(합성\)$/, '') : '업체'} />
          )}
          <p className="small sub" style={{ marginTop: 8 }}>지금까지 선순위가 떠안은 손실: <b className="num">{usd(pool.seniorLossTotal)}</b>, 수수료 금고 {usd(pool.feeVault)}, 늦게 반영한 상환 {pool.backdatedRepayments}건</p>
        </Panel>
        <div className="stack">
          {investorish ? <MyShares junior={junior} sharePrice={(junior ? pool.juniorSharePrice : pool.seniorSharePrice) ?? 1} paused={pool.paused} /> : (
            <Panel title="내 지분"><p className="small sub">투자자나 후순위 역할로 바꾸면 예치, 환매를 합니다.</p></Panel>
          )}
          <Panel title="이 풀이 하지 않는 것">
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>원금을 보장하지 않습니다. 선순위도 후순위가 다 쓰이면 손실을 떠안습니다.</li>
              <li>지분 토큰은 어떤 권리도 표시하지 않습니다. 금전 대가 없이 시험망에서만 씁니다.</li>
              <li>감액 종결, 분쟁 판정, 상각, 상환은 관리자(매입 금융회사)가 정하고, 업그레이드 권한은 배포한 키에 있습니다.</li>
              <li>이 프로젝트는 투자자 돈을 받지 않습니다.</li>
              <li>후순위는 미상환 원금의 15%를 밑돌게 환매할 수 없습니다(JuniorLocked).</li>
              <li>시연의 돈은 시험용 달러 토큰입니다. <Tag kind="demo" /></li>
            </ul>
          </Panel>
        </div>
      </div>
      <PoolExtraSections />
      </BriefWrap>
    </div>
  );
}

function MyShares({ junior, sharePrice, paused }: { junior: boolean; sharePrice: number; paused: boolean }) {
  const { api, role, txToast, bump } = useSession();
  const [amt, setAmt] = useState('1000');
  const [ask, setAsk] = useState<'in' | 'out' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const b = role?.balances;
  const sharesRaw = Number((junior ? b?.juniorShares : b?.seniorShares) ?? 0);
  const value = (sharesRaw / 1e6) * sharePrice;
  const cash = b?.usd?.usd ?? 0;
  const unapproved = !junior && role?.member?.investorApproved === false;
  const n = Number(amt.replace(/[,$\s]/g, '')) || 0;
  const kind: PoolMoveKind = ask === 'in' ? (junior ? 'junior-deposit' : 'deposit') : (junior ? 'junior-withdraw' : 'withdraw');
  const outShares = Math.min(sharesRaw, Math.floor((n * 1e6) / (sharePrice || 1)));
  const go = async () => {
    setAsk(null); setBusy(true); setErr(null);
    const r = await api.poolMove(kind, ask === 'in' ? { amountUsd: n } : { shares: String(outShares) });
    setBusy(false);
    txToast(r.ok ? (ask === 'in' ? '예치' : '환매') : `${ask === 'in' ? '예치' : '환매'} 거절`, r);
    if (!r.ok) setErr(r.error); else bump();
  };
  return (
    <Panel title={junior ? '내 후순위 지분' : '내 선순위 지분'} meta={role?.label}>
      <dl className="kv">
        <dt>지분</dt><dd className="num">{(sharesRaw / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}좌</dd>
        <dt>지금 가치</dt><dd className="num"><b>{usd(value)}</b></dd>
        <dt>달러 토큰 잔액</dt><dd className="num">{usd(cash)} <Tag kind="demo" /></dd>
      </dl>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="pamt">금액(US$)</label>
        <input id="pamt" className="input" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
        <span className="help">환매는 이 금액만큼의 지분({(outShares / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}좌)을 지금 가격으로 돌려받습니다.</span>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn route" disabled={busy || n <= 0} onClick={() => setAsk('in')} data-testid="deposit"
          title={paused ? '멈춤 중이라 프로그램이 거절합니다' : unapproved ? '승인 전이라 프로그램이 거절합니다' : undefined}>{busy && <Spinner />}예치</button>
        <button type="button" className="btn secondary" disabled={busy || n <= 0 || sharesRaw <= 0} onClick={() => setAsk('out')} data-testid="withdraw"
          title={sharesRaw <= 0 ? '지분이 없습니다' : undefined}>환매</button>
      </div>
      {unapproved && <p className="small" style={{ color: 'var(--warn)', marginTop: 8 }}>운영자 승인 전입니다. 예치하면 프로그램이 거절합니다(AccountFrozen). 눌러서 거절을 볼 수 있습니다.</p>}
      <ErrorBox error={err} title="거절" />
      <Dialog open={!!ask} title={ask === 'in' ? `${usd(n)} 예치` : `${usd(n)}어치 환매`} onClose={() => setAsk(null)}
        footer={<><button type="button" className="btn secondary" onClick={() => setAsk(null)}>그만두기</button><button type="button" className="btn route" onClick={go} data-confirm={ask === 'in' ? 'deposit' : 'withdraw'}>{ask === 'in' ? '예치하기' : '환매하기'}</button></>}>
        <MoneyMove rows={ask === 'in' ? [
          ['내 달러 토큰 →', junior ? '후순위 준비금' : '풀 현금'], ['금액', <b className="num" key="a">{usd(n)}</b>], ['받는 지분', `약 ${(n / (sharePrice || 1)).toLocaleString('en-US', { maximumFractionDigits: 2 })}좌(지금 가격 $${sharePrice.toFixed(4)})`],
        ] : [
          [junior ? '후순위 준비금 →' : '풀 현금 →', '내 달러 토큰'], ['내놓는 지분', `${(outShares / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}좌`], ['받는 돈', <b className="num" key="b">{usd((outShares / 1e6) * sharePrice)}</b>],
        ]} />
        <p className="small sub" style={{ marginTop: 8 }}>{ask === 'in' ? '승인된 투자자만 예치합니다(AccountFrozen).' : junior ? '미상환 원금의 15%는 후순위에 남아야 합니다.' : '풀 현금이 모자라면 거절합니다(InsufficientLiquidity). 손상 원금은 가격에서 뺀 값으로 돌려받습니다.'}</p>
      </Dialog>
    </Panel>
  );
}
