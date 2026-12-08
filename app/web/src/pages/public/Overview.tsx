import { useState } from 'react';
import { berthShort } from '../../components/ReturnedShips';
import { Link } from 'wouter';
import { Hero, Sec } from '../../components/Hero';
import { Icon } from '../../components/icons';
import { Chev } from '../../components/NoteList';
import { ErrorBox, Loading, Tag } from '../../components/ui';
import { useData } from '../../lib/session';
import { RealRecordCard } from './VesselPage';
import { CaseFilter, useDebtorCases } from '../../components/Records';
import { DEBTOR_CASES } from '@shared/records';
import { PortNotesSummary } from '../../components/RealOnchain';
import { Usd } from '../../components/Brief';

/** 누구나 보는 화면: 풀 상태, 배와 채무자의 결제 이력 */
const lastBerth = (v: { calls?: { arrival: number; publicRecord?: { berth?: string } }[] }) => {
  const b = [...(v.calls ?? [])].sort((x, y) => y.arrival - x.arrival).find((c) => c.publicRecord?.berth)?.publicRecord?.berth;
  return b ? `최근 ${berthShort(b)}, ` : '부산항 ';
};

export function PublicOverview() {
  const { data: pool, error } = useData((a) => a.pool());
  const { data: vessels } = useData((a) => a.vessels());
  const { data: debtors } = useData((a) => a.debtors());
  const { data: notes } = useData((a) => a.notes());
  const [by, setBy] = useState<'vessel' | 'debtor'>('vessel');
  const [full, setFull] = useState(false);
  const [q, setQ] = useState('');
  const hit = (name?: string | null) => !q.trim() || (name ?? '').toLowerCase().includes(q.trim().toLowerCase());
  const vs = (vessels ?? []).filter((v) => hit(v.name ?? v.label));
  // 매입 금융회사 쪽에만: 돈을 내는 쪽 여섯 경우(A-104, 체인 밖) 칸과 거르기
  const cases = useDebtorCases();
  const [caseF, setCaseF] = useState('');
  const ds = (debtors ?? []).filter((d) => hit(d.label ?? d.key)).filter((d) => !caseF || (caseF === 'none' ? !cases.byKey.has(d.key) : cases.byKey.get(d.key) === Number(caseF)));
  const pill = (g?: string, sc?: number) => (g ? <span className={`pill-grade ${g}`}>{g} {sc}<span className="m-only">점</span></span> : <span className="sub">-</span>);
  return (
    <div className="page pub">
      <Hero title="공개 조회" sub={<><span className="m-only">부산항 선박, 채무자의 결제 이력</span><span className="web-only">부산항에 들어온 선박과 돈 낼 회사의 결제 이력을 확인하세요.</span></>} />
      <Sec title={<><span className="m-only">{full ? '공개 조회' : '조회 대상'}</span><span className="web-only">{full ? '결제 이력 기준' : '결제 이력 조회'}</span></>} meta={full ? '합성 데이터' : <><span className="m-only">합성 데이터</span><button type="button" className="btn secondary pub-full web-only" aria-expanded="false" onClick={() => setFull(true)}>금융, 조회 상세 ›</button></>} />
      <p className={`sec-lead${full ? '' : ' pub-lead-brief'}`}><span className="m-only">선박과 채무자의 결제 이력을 확인하세요.</span><span className="web-only">선박 점수는 기록용, 채무자 점수는 선지급 비율 산정용</span></p>
      <ErrorBox error={error} />
      <PortNotesSummary notes={notes} calls={(vessels ?? []).reduce((t, v) => t + v.callsConfirmed, 0)} pool={pool} />
      <label className="searchbox pub-search"><Icon name="search" size={22} stroke={2.2} /><span className="sr-only">선박이나 회사 이름으로 찾기</span>
        <input type="search" placeholder="선박 이름, 회사 이름 검색" aria-label="선박이나 회사 이름으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} data-testid="pub-search" />
      </label>
      <div className="web-only pub-stats" hidden={!full}>
        {!pool ? <Loading /> : (
          <div className="stat4">
            <div className="st"><div className="k">풀 현금</div><div className="v num">USD {Math.round(pool.poolCash.usd).toLocaleString('en-US')}</div></div>
            <div className="st"><div className="k">나가 있는 원금</div><div className="v num">USD {Math.round(pool.outstandingPrincipal.usd).toLocaleString('en-US')}</div></div>
            <div className="st"><div className="k">후순위 준비금</div><div className="v num">USD {pool.juniorCash.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div></div>
            <div className="st"><div className="k">선순위 지분 가격</div><div className="v num">${pool.seniorSharePrice.toFixed(4)}</div></div>
          </div>
        )}
      </div>
      <div className={`segctl m-only${full ? '' : ' big'}`} role="group" aria-label="조회 기준">
        <button type="button" aria-pressed={by === 'vessel'} onClick={() => setBy('vessel')}>선박 기준</button>
        <button type="button" aria-pressed={by === 'debtor'} onClick={() => setBy('debtor')}>채무자 기준</button>
      </div>
      <button type="button" className="pub-count m-only" aria-expanded={full} onClick={() => setFull((v) => !v)} hidden={full}><b>{by === 'vessel' ? `선박 ${vs.length}건` : `채무자 ${ds.length}건`}</b><span>모두 보기</span></button>
      <div className={`pub-grid by-${by}${full ? '' : ' brief'}`}>
        <section className="card pub-card pub-debtor" aria-labelledby="pub-d-h">
          <Sec id="pub-d-h" title={<><span className="web-only">{full ? '채무자(발주 회사 그룹)' : '채무자'}</span><span className="m-only">채무자 조회</span></>} meta={<span className="m-only">{ds.length}건</span>} />
          <p className="sec-lead web-only">관문 2: 확인된 채무자 앞 송장만 매입</p>
          {cases.staff && <div className="web-only" style={{ margin: '8px 0' }}><CaseFilter value={caseF} onChange={setCaseF} /></div>}
          <div className="tbl-wrap web-only">
            <table className="tbl">
              <thead><tr><th>채무자</th>{cases.staff && <th>경우 <Tag kind="offchain" /></th>}<th>등급, 점수</th><th className="r">제때</th><th className="r">지연, 감액</th><th className="r">상각</th></tr></thead>
              <tbody>
                {ds.map((d) => (
                  <tr key={d.key} data-debtor={d.key}>
                    <td><Link href={`/p/debtors/${d.key}`}>{d.label ?? d.key.slice(0, 8)}</Link></td>
                    {cases.staff && <td className="small" data-case={cases.byKey.get(d.key) ?? 'none'} title={cases.byKey.has(d.key) ? DEBTOR_CASES[cases.byKey.get(d.key)!].name : undefined}>{cases.byKey.has(d.key) ? DEBTOR_CASES[cases.byKey.get(d.key)!].name.slice(0, 1) : '미분류'}</td>}
                    <td>{pill(d.grade, d.score)}</td>
                    <td className="r num">{d.onTime}</td>
                    <td className="r num">{d.late}, {d.shortPaid}</td>
                    <td className="r num">{d.defaults}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="rows listcard m-only">
            {ds.map((d) => (
              <li key={d.key}><Link href={`/p/debtors/${d.key}`} className="rowlink"><span className="ship-ico"><Icon name="sheet" size={16} /></span><span className="grow"><b>{d.label ?? d.key.slice(0, 8)}</b><span className="muted s">{full ? `제때 ${d.onTime}, 지연 ${d.late}, 상각 ${d.defaults}` : `채권 ${(notes ?? []).filter((n) => n.debtor.key === d.key).length}건`}</span></span>{full ? pill(d.grade, d.score) : <b className="pub-amt num"><Usd v={d.outstanding.usd} /></b>}<Chev /></Link></li>
            ))}
          </ul>
        </section>
        <section className="card pub-card pub-vessel" aria-labelledby="pub-v-h">
          <Sec id="pub-v-h" title={<><span className="web-only">선박</span><span className="m-only">선박 조회</span></>} meta={<span className="m-only">{vs.length}건</span>} />
          <p className="sec-lead web-only">결제 이력 참고용 점수</p>
          <div className="tbl-wrap web-only">
            <table className="tbl">
              <thead><tr><th>선박</th><th>등급, 점수</th><th className="r">기항</th><th className="r">연체</th><th>제재</th></tr></thead>
              <tbody>
                {vs.map((v) => (
                  <tr key={v.key}>
                    <td><Link href={`/p/vessels/${v.key}`}>{v.name ?? v.label}</Link></td>
                    <td>{pill(v.grade, v.score)}</td>
                    <td className="r num">{v.callsConfirmed}</td>
                    <td className="r num">{v.overdueOpen}</td>
                    <td>{v.sanctionListed ? <span className="txt-warn">등재</span> : '미등재'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="rows listcard m-only">
            {vs.map((v) => (
              <li key={v.key}><Link href={`/p/vessels/${v.key}`} className="rowlink"><span className="ship-ico"><Icon name="ship" size={16} /></span><span className="grow"><b>{v.name ?? v.label}</b><span className={`s ${v.sanctionListed ? 'txt-warn' : 'muted'}`}>{full ? `${lastBerth(v)}기항 ${v.callsConfirmed}회, ${v.sanctionListed ? '제재 명단' : '제재 미등재'}` : v.sanctionListed ? '제재 명단' : v.callsConfirmed > 0 ? '입항 확인됨' : '입항 확인 전'}</span></span>{full ? pill(v.grade, v.score) : <b className="pub-amt num"><Usd v={v.outstanding.usd} /></b>}<Chev /></Link></li>
            ))}
          </ul>
        </section>
      </div>
      {q.trim() && vs.length === 0 && ds.length === 0 && (
        <p className="pub-none" role="status" data-testid="pub-none">“{q.trim()}”로 찾은 선박이나 회사가 없습니다. <button type="button" className="linkbtn" onClick={() => setQ('')}>검색 지우기</button></p>
      )}
      {full ? (
        <div className="m-only pub-score">
          <Sec title="결제 이력 점수" />
          <div className="card"><b>채무자 점수로 선지급 비율을 산정합니다.</b><p className="muted">선박 점수는 거래 이력 참고용입니다.</p></div>
        </div>
      ) : (
        <div className="m-only pub-foot">
          <div className="pub-foot-btns"><Link href="/p/registry" className="btn secondary">공용 등록부</Link><Link href="/i" className="btn secondary">풀</Link></div>
          <p className="b-note">화면 속 값은 합성 자료</p>
        </div>
      )}
      <div className="pub-more stack">
        <div className="callout warn" data-testid="public-note">
          <div className="t">이 화면은 공유 기능이 아닙니다</div>
          <p className="small" style={{ marginTop: 4 }}>지금 체인 구조에서는 여기 보이는 값을 회원 누구나 읽습니다. 경쟁 업체에 결제 이력을 다시 제공하는 일(③)은 허가 뒤의 일이고, 실데이터로는 열지 않습니다. 시연 값은 모두 합성입니다. <Tag kind="synthetic" /></p>
        </div>
        <RealRecordCard />
        <div className="callout land">
          <div className="t">체인 밖에 있는 것</div>
          <p className="small" style={{ marginTop: 4 }}>허가서 사진, 사업자등록번호, 송장 원본은 체인에 올리지 않습니다. 공개 조회에는 지문(해시)과 결제 이력만 보입니다. <Tag kind="offchain" /></p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn small secondary" href="./replay/index.html">실행 기록 재생 보기</a>
          <Link className="btn small secondary" href="/p/registry">공용 등록부(설계 시연)</Link>
        </div>
      </div>
    </div>
  );
}
