// 매입 금융회사(관리자) 화면의 체인 밖 경보: 채무자 단위 경보(G-027)와 선석 배정 단계 경보(G-028, 합성 선석 표).
// 경보는 체인에 보내지 않고 점수에 들어가지 않습니다. 사람이 보고 판단합니다.
import { Link } from 'wouter';
import { Hero } from '../../components/Hero';
import { useSources } from '../../api/sources';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Loading, Panel, Tag } from '../../components/ui';
import { chainTime, realAgo, usd } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';
import { BEmpty, BriefWrap } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { ORows, type ORowT } from '../operator/mobile';

export function FinancierAlerts() {
  const { role } = useSession();
  const src = useSources();
  const now = useChainNow(5000);
  const admin = role?.kind === 'admin';
  const debtor = useData(() => (admin ? src.debtorAlerts() : Promise.resolve(undefined)), [src, admin]);
  const berth = useData(() => (admin || role?.kind === 'operator' ? src.berthAlerts(3) : Promise.resolve(undefined)), [src, admin, role?.kind]);
  const d = debtor.data, b = berth.data;
  const mobile = useIsMobile();
  // 휴대폰 간단 화면: 경보 줄만. 동그라미 숫자는 열린 연체 건수
  const rows: ORowT[] = !mobile ? [] : [
    ...(d?.alerts ?? []).map((a) => ({
      key: `d|${a.debtorKey}|${a.vessel.key}|${a.arrival}`, ico: <span className="o-num bad">{a.overdueOpen}</span>, title: a.debtorName ?? '확인된 채무자',
      sub: `연체 열림, ${a.vessel.label ?? a.vessel.name ?? '배'} 입항 확정`, href: `/p/vessels/${a.vessel.key}`,
    })),
    ...(b?.alerts ?? []).map((a) => ({
      key: `b|${a.vessel}|${a.etaUnix}`, ico: <span className="o-num warn">{a.overdueOpen}</span>, title: a.vessel,
      sub: `연체 열림, ${Math.round(a.hours)}시간 뒤 ${a.berth || '선석 미상'} 입항 예정`,
    })),
  ];
  const loaded = (!admin || !!d || !!debtor.error) && (!!b || !!berth.error || !(admin || role?.kind === 'operator'));
  const e0 = debtor.error ?? berth.error;
  const brief = !mobile ? null : (
    <>
      {e0 && <p className="o-err">{e0.message}</p>}
      {!loaded ? <Loading /> : rows.length === 0 ? <BEmpty><b>지금 경보가 없습니다</b></BEmpty> : <ORows rows={rows.slice(0, 5)} />}
    </>
  );
  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">연체가 열린 채권과 관련된 배의 입항을 사람에게 알립니다. 체인에 보내지 않고 점수에 들어가지 않습니다. 무엇을 할지는 사람이 정합니다.</p>
        </div>
        <Tag kind="offchain" />
      </div>

      <Panel title="채무자 단위 경보" meta={d ? `확정 입항 최근 ${d.windowDays}일(실제 시간), 매입 금융회사 화면에만` : undefined} className="flush">
        <ErrorBox error={debtor.error} />
        {admin && !d && !debtor.error ? <Loading /> : d && (
          <>
            <p className="small sub" style={{ padding: '0 18px' }}>{d.note}</p>
            {d.alerts.length === 0 ? <p className="small" style={{ padding: '0 18px 12px' }} data-testid="debtor-alerts-empty">지금 경보가 없습니다.</p> : (
              <ul className="list" data-testid="debtor-alerts">{d.alerts.map((a) => (
                <li key={`${a.debtorKey}|${a.vessel.key}|${a.arrival}`} style={{ padding: '12px 18px' }} data-testid="debtor-alert">
                  <b>{a.text}</b>
                  <div className="small sub">
                    입항 {chainTime(a.arrival)}({realAgo(a.arrival, now)}), 연체 원금 {usd(a.overdueOutstanding)}, 연체가 걸린 배 {a.overdueVessels.map((v) => v.label ?? v.key.slice(0, 8)).join(', ')}
                    {', '}<Link href={`/p/vessels/${a.vessel.key}`}>배 기록</Link>
                  </div>
                </li>
              ))}</ul>
            )}
            <details style={{ padding: '0 18px 14px' }}>
              <summary className="small">확인된 채무자와 그 채무자가 발주한 채권의 배({d.index.length})</summary>
              <div className="tbl-wrap" style={{ marginTop: 6 }}>
                <table className="tbl small" data-testid="debtor-index">
                  <thead><tr><th>채무자</th><th>배</th><th className="r">열린 연체</th></tr></thead>
                  <tbody>{d.index.map((x) => (
                    <tr key={x.debtorKey}><td>{x.debtorName ?? x.debtorKey.slice(0, 8)}</td><td>{x.vessels.map((v) => v.label ?? v.key.slice(0, 8)).join(', ')}</td><td className="r num">{x.overdueOpen}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </Panel>

      <Panel title="선석 배정 단계 경보" meta={b ? `${b.days}일 안 입항 예정, 지켜보는 배 ${b.watched}` : undefined} className="flush">
        <ErrorBox error={berth.error} />
        {!b && !berth.error ? (admin || role?.kind === 'operator' ? <Loading /> : null) : b && (
          <>
            <p className="small" style={{ padding: '0 18px' }} data-testid="berth-caveat"><Tag kind="synthetic" /> {b.caveat}. 연체가 열린 배가 선석 표에 있으면 입항 전에 알립니다.</p>
            {b.alerts.length === 0 ? <p className="small" style={{ padding: '0 18px 12px' }}>지금 경보가 없습니다.</p> : (
              <ul className="list" data-testid="berth-alerts">{b.alerts.map((a) => (
                <li key={`${a.vessel}|${a.etaUnix}`} style={{ padding: '10px 18px' }} data-testid="berth-alert"><b>{a.text}</b></li>
              ))}</ul>
            )}
            {b.skipped.length > 0 && <ul className="small sub" style={{ padding: '0 18px 12px 36px' }}>{b.skipped.map((s) => <li key={`${s.vessel}|${s.code}`}>{s.vessel}, <span className="mono">{s.code}</span>, {s.reason}</li>)}</ul>}
          </>
        )}
      </Panel>
    </>
  );
  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="매입 금융회사" />
      <Hero title={mobile && loaded ? `경보 ${rows.length}건` : '경보(체인 밖)'} />
      {mobile ? <BriefWrap more={rows.length > 5 ? `${rows.length}건 모두 보기` : '자세히 보기'} brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}
    </div>
  );
}
