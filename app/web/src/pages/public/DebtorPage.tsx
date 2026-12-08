import { Link } from 'wouter';
import { Hero, Sec } from '../../components/Hero';
import type { DebtorS3 } from '../../api/types';
import { CapBar, ScoreGauge } from '../../components/charts';
import { NoteList } from '../../components/NoteList';
import { DebtorRecordsPanel, ScoreHistoryPanel } from '../../components/Records';
import { ErrorBox, Loading, Panel, Tag } from '../../components/ui';
import { chainTime, pct, short } from '../../lib/format';
import * as R from '../../api/rules';
import { useChainNow, useData } from '../../lib/session';
import { useState } from 'react';
import { useIsMobile } from '../../lib/useIsMobile';
import { SubScreen, Usd } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { VName } from '../../components/NoteList';
import { kDay } from './VesselPage';

/** 이름 뒤 조사(이, 가): 마지막 글자의 받침으로 고른다. 괄호 같은 기호는 건너뛴다 */
const iGa = (name: string) => {
  const m = name.match(/[가-힣A-Za-z0-9](?=[^가-힣A-Za-z0-9]*$)/);
  if (!m) return '';
  const ch = m[0];
  if (ch >= '가' && ch <= '힣') return (ch.charCodeAt(0) - 0xac00) % 28 ? '이' : '가';
  return /[LMNlmn013678]/.test(ch) ? '이' : '가';
};

/** 시범 풀 선순위 24억 원(sim/results/pilot_v6.md 1-2절)으로 센 한 그룹 한도. 원화, 만 원 단위 */
const PILOT_SENIOR_KRW = 2_400_000_000;
const manwon = (krw: number) => `${Math.round(krw / 10_000).toLocaleString('ko-KR')}만 원`;

export function DebtorPage({ dkey }: { dkey: string }) {
  const { data: d0, error } = useData((a) => a.debtor(dkey), [dkey]);
  const d = d0 as DebtorS3 | undefined;
  const { data: notes } = useData((a) => a.notes({ debtor: dkey }), [dkey]);
  const { data: params } = useData((a) => a.params());
  const now = useChainNow(5000);
  const mobile = useIsMobile();
  const [full, setFull] = useState(false);
  const [all, setAll] = useState(false);
  if (error && !d) return <div className="page"><div className="crumb"><Link href="/p">공개 조회</Link></div><ErrorBox error={error} /></div>;
  if (!d) return <div className="page"><Loading what="채무자" /></div>;
  const base = R.BASE_BPS[d.grade];
  const capBps = Number(params?.find((p) => p.key === 'groupCapBps')?.value ?? NaN);
  if (mobile && !full) {
    const name = d.label ?? short(d.key, 8, 6);
    const open = (notes ?? []).filter((n) => n.status === 'registered' || n.status === 'advanced' || n.status === 'overdue' || n.status === 'disputed').sort((a, b) => a.dueTs - b.dueTs);
    const shown = all ? open : open.slice(0, 3);
    return (
      <SubScreen back="/p" testid="debtor-m2" title={<><span className="ma-over">{name}{iGa(name)} 갚을 돈</span><span className="ma-big num"><Usd v={d.outstanding.usd} /></span></>}
        foot={<><button type="button" className="btn secondary" onClick={() => { setFull(true); window.scrollTo(0, 0); }}>자세히 보기</button><p className="b-note">화면 속 값은 합성 자료</p></>}>
        <div className="ma-tiles">
          <div><span>제때</span><b className="num ok">{d.onTime}<i>건</i></b></div>
          <div><span>늦음</span><b className={`num${d.late ? ' warn' : ''}`}>{d.late}<i>건</i></b></div>
          <div><span>연체</span><b className={`num${d.overdueOpen ? ' bad' : ''}`}>{d.overdueOpen}<i>건</i></b></div>
        </div>
        <h2 className="ma-h2">남은 채권 {open.length}건</h2>
        {open.length === 0 ? <div className="ma-list"><div className="ma-row"><span className="ma-s">{notes ? '남은 채권이 없습니다' : '읽는 중'}</span></div></div> : (
          <div className={`ma-list${all ? ' scroll' : ''}`}>
            {shown.map((n) => (
              <Link key={n.fp} href={`/notes/${n.fp}`} className="ma-row">
                <span className="ma-l"><span className="ma-ico"><Icon name="ship" size={20} /></span><span className="ma-t"><VName label={n.vessel.label} /> 송장 {n.line}</span><span className={`ma-s${n.dueTs < now ? ' warn' : ''}`}>만기 {kDay(n.dueTs)}{n.dueTs < now ? ' 지남' : ''}</span></span>
                <b className="ma-v num"><Usd v={n.face.usd} /></b>
              </Link>
            ))}
            {!all && open.length > 3 && <button type="button" className="ma-row ma-all" onClick={() => setAll(true)}>모두 보기<span className="num">{open.length}건</span></button>}
          </div>
        )}
      </SubScreen>
    );
  }
  return (
    <div className="page stack">
      {mobile && <button type="button" className="btn secondary wide ma-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
      <Hero title={<><span className="m-only">공개 조회</span><span className="web-only">{d.label ?? short(d.key, 8, 6)} <Tag kind="synthetic" /> {d.noHistory && <span className="chip warn" data-testid="no-history">신규, 자료 부족</span>}</span></>} sub={<span className="m-only">선박, 채무자의 결제 이력을 확인하세요.</span>} />
      <div className="debtor-m">
        <Sec title="채무자 결제 이력" meta="합성 데이터" />
        <p className="dm-name">{d.label ?? short(d.key, 8, 6)}{d.noHistory ? ', 신규, 자료 부족' : ''}</p>
        <div className="card dm-score">
          <span className="k">결제 이력 점수</span>
          <div className="row between"><b className="v num">{d.score}점</b><span className={`pill pill-grade g-${d.grade}`}>{d.grade}등급</span></div>
          <b className="rate">{base ? `기본 선지급 비율 ${pct(base)}` : 'D등급은 사지 않습니다'}</b>
          <span className="s">증빙 및 조건에 따라 차감될 수 있습니다.</span>
        </div>
        <Sec title="결제 이력 집계" />
        <ul className="card dm-kv">
          <li><span>제때</span><b className="num">{d.onTime}건</b></li>
          <li><span>지연</span><b className="num">{d.late}건</b></li>
          <li><span>감액 종결</span><b className="num">{d.shortPaid}건</b></li>
          <li><span>열린 연체</span><b className="num">{d.overdueOpen}건</b></li>
          <li><span>상각</span><b className="num">{d.defaults}건</b></li>
        </ul>
        <Sec title="한도" />
        <div className="card dm-cap">
          <b>{Number.isFinite(capBps) ? `한 채무자 그룹에 풀의 ${pct(capBps)}까지` : '한 채무자 그룹 한도'}</b>
          <span>사용액 <span className="num">USD {d.capUsed.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span></span>
          <span>한도액 <span className="num">USD {d.capLimit.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></span>
        </div>
        <Link href="/p" className="btn secondary wide dm-back">공개 조회로 돌아가기</Link>
      </div>
      <div className="debtor-w stack">
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/p">공개 조회</Link><span>/</span><span>채무자</span></div>
          <p className="lead">돈 낼 회사(발주 회사 그룹)의 결제 이력입니다. 지문 <span className="mono">{short(d.key, 8, 6)}</span>{d.aliases?.length ? `, 같은 그룹 이름: ${d.aliases.join(', ')}` : ''}</p>
        </div>
      </div>
      <div className="callout" data-testid="debtor-use-rule">
        <div className="t">이 기록을 쓰는 규칙</div>
        <p className="small" style={{ marginTop: 4 }}>
          결제 이력은 회원 금융회사가 선지급 값을 정하는 데 씁니다. 경쟁 업체에 다시 제공하는 일(③)은 허가 뒤의 일이고, 실데이터로는 열지 않습니다.
          실데이터에서는 ③을 열기 전에는 결제 결과를 체인에 쓰지 않습니다. 이 화면의 값은 합성 자료라서 체인에 씁니다.
          지금 구조로는 체인에 쓴 값은 회원 누구나 읽습니다.
        </p>
      </div>
      {d.noHistory && <p className="small sub">닫힌 거래, 연체, 상각이 아직 하나도 없습니다. 500점(B등급)에서 시작한 값이고, 이력으로 정해진 값이 아닙니다.</p>}
      <div className="grid-2">
        <Panel title="결제 이력 점수" meta="이 점수가 다음 송장의 선지급 비율을 정합니다">
          <div className="row" style={{ alignItems: 'center', gap: 24 }}>
            <ScoreGauge score={d.score} grade={d.grade} label={`${d.label} 점수 ${d.score}점, ${d.grade}등급`} />
            <dl className="kv" style={{ minWidth: 200 }}>
              <dt>제때</dt><dd className="num">{d.onTime}</dd>
              <dt>지연</dt><dd className="num">{d.late}</dd>
              <dt>감액 종결</dt><dd className="num">{d.shortPaid}</dd>
              <dt>열린 연체</dt><dd className="num">{d.overdueOpen}</dd>
              <dt>상각</dt><dd className="num">{d.defaults}</dd>
            </dl>
          </div>
          <p className="small" style={{ marginTop: 10 }}>
            {base ? <>지금 {d.grade}등급 기본 선지급 {pct(base)}. 서류 대조만 있으면 −10%p, 수신인이 선장 및 선주가 아니면 −5%p, 그 밖 선적국이면 −5%p.</> : <>D등급은 사지 않습니다(DebtorNotEligible).</>}
          </p>
        </Panel>
        <Panel title="한도" meta={Number.isFinite(capBps) ? `한 채무자 그룹에 선순위 순자산의 ${pct(capBps)}까지(설정값 groupCapBps)` : '한 채무자 그룹 한도(설정값을 읽는 중)'}>
          <CapBar used={d.capUsed.usd} limit={d.capLimit.usd} label="이 채무자 앞 나가 있는 원금" />
          <p className="small sub" style={{ marginTop: 10 }} data-testid="group-cap">
            프로그램은 선순위 순자산(풀 현금 + 나가 있는 원금)으로 셉니다. 넘으면 선지급을 거절합니다(GroupCapExceeded).
            {Number.isFinite(capBps) ? <> 시범 풀(선순위 24억 원) 기준이면 한 그룹에 {manwon((PILOT_SENIOR_KRW * capBps) / 10_000)}입니다.</> : null}
          </p>
        </Panel>
      </div>
      {(d.vessels ?? []).length > 0 && (
        <Panel title="이 그룹이 확정 관리회사인 배" meta="그룹이 정해지거나 바뀐 시각(group_since)">
          <ul className="list small">
            {d.vessels!.map((v) => <li key={v.key} style={{ padding: '4px 0' }}><Link href={`/p/vessels/${v.key}`}>{v.name ?? short(v.key, 8, 4)}</Link>, {v.groupSince ? `${chainTime(v.groupSince)}부터` : '시각 기록 없음'}</li>)}
          </ul>
        </Panel>
      )}
      <DebtorRecordsPanel dkey={d.key} />
      <ScoreHistoryPanel kind="debtor" k={d.key} />
      <Panel title="이 채무자의 채권" meta="공개 화면에는 업체 이름을 보이지 않습니다" className="flush">
        <NoteList notes={notes ?? []} filterable={false} />
        <p className="small sub" style={{ padding: '8px 18px 14px' }}>화면에서 가려도 공개 체인에 남은 것(지문, 금액, 상태)은 누구나 읽습니다. 가리는 것은 보호가 아닙니다.</p>
      </Panel>
      </div>
    </div>
  );
}
