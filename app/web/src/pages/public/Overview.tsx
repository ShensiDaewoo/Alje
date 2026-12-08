import { Link } from 'wouter';
import { ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, Tag } from '../../components/ui';
import { usd } from '../../lib/format';
import { useData } from '../../lib/session';
import { RealRecordCard } from './VesselPage';
import { useState } from 'react';
import { CaseFilter, useDebtorCases } from '../../components/Records';
import { DEBTOR_CASES } from '@shared/records';

/** 누구나 보는 화면: 풀 상태, 배와 채무자의 결제 이력 */
export function PublicOverview() {
  const { data: pool, error } = useData((a) => a.pool());
  const { data: vessels } = useData((a) => a.vessels());
  const { data: debtors } = useData((a) => a.debtors());
  // 매입 금융회사 쪽에만: 돈을 내는 쪽 여섯 경우(A-104, 체인 밖) 칸과 거르기
  const cases = useDebtorCases();
  const [caseF, setCaseF] = useState('');
  const shown = (debtors ?? []).filter((d) => !caseF || (caseF === 'none' ? !cases.byKey.has(d.key) : cases.byKey.get(d.key) === Number(caseF)));
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h1>공개 조회</h1>
          <p className="lead">체인에 있는 값만 보입니다. 배와 채무자(발주 회사 그룹)의 제때·지연·감액·상각 횟수로 점수가 정해지고, 그 점수가 다음 송장의 선지급 비율이 됩니다. 이름은 모두 합성입니다. <Tag kind="synthetic" /></p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn secondary" href="./replay/index.html">실행 기록 재생 보기</a>
          <Link className="btn secondary" href="/p/registry">공용 등록부(설계 시연)</Link>
        </div>
      </div>
      <div className="callout warn" data-testid="public-note">
        <div className="t">이 화면은 공유 기능이 아닙니다</div>
        <p className="small" style={{ marginTop: 4 }}>지금 체인 구조에서는 여기 보이는 값을 회원 누구나 읽습니다. 경쟁 업체에 결제 이력을 다시 제공하는 일(③)은 허가 뒤의 일이고, 실데이터로는 열지 않습니다. 시연 값은 모두 합성입니다.</p>
      </div>
      <ErrorBox error={error} />
      {!pool ? <Loading /> : (
        <Ledger>
          <Fig k="풀 현금" v={usd(pool.poolCash)} />
          <Fig k="나가 있는 원금" v={usd(pool.outstandingPrincipal)} d={`손상 ${usd(pool.impairedPrincipal)}`} />
          <Fig k="후순위 준비금" v={usd(pool.juniorCash)} d={`업체 유보금 ${usd(pool.supplierReserveTotal)}`} />
          <Fig k="선순위 지분 가격" v={`$${pool.seniorSharePrice.toFixed(4)}`} d={pool.paused ? '멈춤 중' : `채권 ${pool.noteCount}건`} />
        </Ledger>
      )}
      <div className="grid-2e">
        <Panel title="채무자(발주 회사 그룹)" meta="관문 2: 확인된 채무자 앞 송장만 삽니다" className="flush" actions={cases.staff ? <CaseFilter value={caseF} onChange={setCaseF} /> : undefined}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>채무자</th>{cases.staff && <th>경우 <Tag kind="offchain" /></th>}<th>등급</th><th className="r">제때</th><th className="r">지연·감액</th><th className="r">상각</th></tr></thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.key} data-debtor={d.key}>
                    <td><Link href={`/p/debtors/${d.key}`}>{d.label ?? d.key.slice(0, 8)}</Link></td>
                    {cases.staff && <td className="small" data-case={cases.byKey.get(d.key) ?? 'none'} title={cases.byKey.has(d.key) ? DEBTOR_CASES[cases.byKey.get(d.key)!].name : undefined}>{cases.byKey.has(d.key) ? DEBTOR_CASES[cases.byKey.get(d.key)!].name.slice(0, 1) : '미분류'}</td>}
                    <td><GradeBadge grade={d.grade} score={d.score} /></td>
                    <td className="r num">{d.onTime}</td>
                    <td className="r num">{d.late} · {d.shortPaid}</td>
                    <td className="r num">{d.defaults}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="배" meta="배 점수는 기록용입니다. 값은 채무자 점수로 매깁니다" className="flush">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>배</th><th>등급</th><th className="r">기항</th><th className="r">연체</th><th>제재</th></tr></thead>
              <tbody>
                {(vessels ?? []).map((v) => (
                  <tr key={v.key}>
                    <td><Link href={`/p/vessels/${v.key}`}>{v.name ?? v.label}</Link><div className="small sub">{v.flag}</div></td>
                    <td><GradeBadge grade={v.grade} score={v.score} /></td>
                    <td className="r num">{v.callsConfirmed}</td>
                    <td className="r num">{v.overdueOpen}</td>
                    <td>{v.sanctionListed ? <span className="chip bad">명단</span> : <span className="chip ok">없음</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      <RealRecordCard />
      <div className="callout land">
        <div className="t">체인 밖에 있는 것</div>
        <p className="small" style={{ marginTop: 4 }}>허가서 사진, 사업자등록번호, 송장 원본은 체인에 올리지 않습니다. 공개 조회에는 지문(해시)과 결제 이력만 보입니다. <Tag kind="offchain" /></p>
      </div>
    </div>
  );
}
