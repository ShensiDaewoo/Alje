import { Link } from 'wouter';
import { ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, Tag } from '../../components/ui';
import { usd } from '../../lib/format';
import { useData } from '../../lib/session';

/** 누구나 보는 화면: 풀 상태, 배와 채무자의 결제 이력 */
export function PublicOverview() {
  const { data: pool, error } = useData((a) => a.pool());
  const { data: vessels } = useData((a) => a.vessels());
  const { data: debtors } = useData((a) => a.debtors());
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h1>공개 조회</h1>
          <p className="lead">체인에 있는 값만 보입니다. 배와 채무자(발주 회사 그룹)의 제때·지연·감액·상각 횟수로 점수가 정해지고, 그 점수가 다음 송장의 선지급 비율이 됩니다. 이름은 모두 합성입니다. <Tag kind="synthetic" /></p>
        </div>
        <a className="btn secondary" href="./replay/index.html">실행 기록 재생 보기</a>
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
        <Panel title="채무자(발주 회사 그룹)" meta="관문 2: 확인된 채무자 앞 송장만 삽니다" className="flush">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>채무자</th><th>등급</th><th className="r">제때</th><th className="r">지연·감액</th><th className="r">상각</th></tr></thead>
              <tbody>
                {(debtors ?? []).map((d) => (
                  <tr key={d.key}>
                    <td><Link href={`/p/debtors/${d.key}`}>{d.label ?? d.key.slice(0, 8)}</Link></td>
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
      <div className="callout land">
        <div className="t">체인 밖에 있는 것</div>
        <p className="small" style={{ marginTop: 4 }}>허가서 사진, 사업자등록번호, 송장 원본은 체인에 올리지 않습니다. 공개 조회에는 지문(해시)과 결제 이력만 보입니다. <Tag kind="offchain" /></p>
      </div>
    </div>
  );
}
