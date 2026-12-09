// 시연 측정(B-043 · A-163 · A-164): 등록에 걸린 시간, 첫 완성 출력 줄 수, 둘째 달 사용. 체인 밖 앱 저장소에만 있다.
import { useEffect, useState } from 'react';
import { Hero } from '../../components/Hero';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Fig, Ledger, Loading, Panel, Tag } from '../../components/ui';
import { METRICS_NOTE, useGate1, type MetricsSummary, type SupplierMetrics } from '../../api/gate1';
import { ApiFailure, type ApiError } from '../../api/types';
import { useSession } from '../../lib/session';
import { MeasuresPanel } from '../../components/Records';
import './supplier.css';
import { BKv, BriefWrap } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';

export const msLabel = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return '—';
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`;
};
const toErr = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });
const second = (m: SupplierMetrics) => (m.secondMonth === null ? '아직 둘째 달 전' : `${m.secondMonth}, ${m.secondMonthOutputs ?? 0}건`);

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const { version } = useSession();
  const [s, set] = useState<{ data?: T; error?: ApiError }>({});
  useEffect(() => {
    let alive = true;
    fn().then((data) => alive && set({ data }), (e) => alive && set({ error: toErr(e) }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps]);
  return s;
}

/** 업체 대시보드의 측정 칸 */
export function SupplierMetricsPanel() {
  const { role } = useSession();
  const g = useGate1();
  const { data: m, error } = useLoad(() => g.supplierMetrics(), [g]);
  if (role?.kind !== 'supplier') return null;
  return (
    <Panel title={<>등록 시간과 사용 횟수 <Tag kind="demo">시연 측정</Tag></>} meta="체인 밖, 이 앱이 잰 값" id="metrics">
      <ErrorBox error={error} />
      {!m && !error && <Loading what="측정" />}
      {m && (
        <div data-testid="supplier-metrics">
          <Ledger cols={4}>
            <Fig k="등록한 허가서" v={`${m.registrations}건`} d={m.pastedRuns ? `붙여 넣기로 시작 ${m.pastedRuns}건` : '붙여 넣기 기록 없음'} />
            <Fig k="등록에 걸린 시간(가운데 값)" v={<span data-testid="metric-median">{msLabel(m.medianMs)}</span>} d={`마지막 ${msLabel(m.lastMs)}, 첫 입력부터 등록 성공까지`} />
            <Fig k="첫 완성 출력" v={<span data-testid="metric-outputs">{m.outputs}건</span>} d="송장이 처음 등록된 수. 다시 보내기는 세지 않음" />
            <Fig k="둘째 달" v={second(m)} d={`첫 달 ${m.firstMonth ?? '—'}, 내려받기 ${m.downloads}번`} />
          </Ledger>
          {m.byMonth.length > 0 && (
            <ul className="metric-months">{m.byMonth.map((x) => <li key={x.month}><b>{x.month}</b> 등록 {x.registrations}, 출력 {x.outputs}건, 내려받기 {x.downloads}</li>)}</ul>
          )}
          <p className="tiny sub" style={{ marginTop: 8 }}>{METRICS_NOTE}{m.syntheticRuns ? ` 「합성 값 채우기」로 한 등록 ${m.syntheticRuns}건이 들어 있습니다.` : ''}</p>
        </div>
      )}
    </Panel>
  );
}

/** 운영자·심사 담당이 여는 측정 모음(#/o/measure) */
export function MeasurePage() {
  const { role, bump } = useSession();
  const g = useGate1();
  const mobile = useIsMobile();
  const allowed = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data, error } = useLoad<MetricsSummary | undefined>(() => (allowed ? g.metricsSummary() : Promise.resolve(undefined)), [g, allowed]);
  if (role && !allowed) return <div className="page"><RoleHint kinds={['admin', 'attestor']} label="운영자" /></div>;
  // 휴대폰 간단 화면: 잰 값 다섯 줄과 다시 재기
  const brief = !mobile ? null : (
    <>
      {error && <p className="o-err">{error.message}</p>}
      {!data && !error && <Loading what="측정" />}
      {data && <BKv rows={[['등록 시간, 가운데 값', msLabel(data.total.medianMs)], ['올린 채권', `${data.total.notesRegistered ?? 0}건`], ['거절한 등록', `${data.total.registrationsRejected ?? 0}건`], ['첫 완성 출력', `${data.total.outputs}건`], ['둘째 달에 쓴 업체', `${data.total.suppliersInSecondMonth}곳`]]} />}
      <div className="o-acts"><button type="button" className="btn route" onClick={bump}>다시 재기</button></div>
    </>
  );
  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">업체가 허가서를 등록하는 데 걸린 시간과 첫 완성 출력, 둘째 달 사용을 모읍니다. <Tag kind="demo">시연 측정</Tag> <Tag kind="offchain" /></p>
        </div>
      </div>
      <ErrorBox error={error} />
      {!data && !error && <Loading what="측정" />}
      {data && (
        <>
          <Ledger cols={4}>
            <Fig k="등록" v={<span data-testid="measure-registrations">{data.total.registrations}건</span>} d={`업체 ${data.suppliers.length}곳`} />
            <Fig k="등록 시간(가운데 값)" v={msLabel(data.total.medianMs)} d="첫 입력부터 등록 성공까지, 브라우저가 잼" />
            <Fig k="첫 완성 출력" v={`${data.total.outputs}건`} d={`내려받기 ${data.total.downloads}번`} />
            <Fig k="둘째 달에 쓴 업체" v={`${data.total.suppliersInSecondMonth}곳`} d="첫 달 다음 달력 달에 출력이 있는 업체" />
          </Ledger>
          <Ledger cols={2}>
            <Fig k="올린 채권" v={<span data-testid="measure-notes">{data.total.notesRegistered ?? 0}건</span>} d="프로그램이 받은 채권 등록" />
            <Fig k="거절한 등록" v={<span data-testid="measure-rejected">{data.total.registrationsRejected ?? 0}건</span>} d="같은 줄 두 번, 기간 밖 같은 이유로 프로그램이 거절" />
          </Ledger>
          <Panel title="업체별" className="flush">
            {data.suppliers.length === 0 ? <div className="pb"><Empty title="아직 잰 값이 없습니다">업체가 허가서를 등록하면 여기에 값이 생깁니다.</Empty></div> : (
              <div className="tbl-wrap">
                <table className="tbl" data-testid="measure-table">
                  <thead><tr><th>업체</th><th className="r">등록</th><th className="r">가운데 값</th><th className="r">마지막</th><th className="r">첫 완성 출력</th><th className="r">내려받기</th><th>첫 달</th><th>둘째 달</th></tr></thead>
                  <tbody>{data.suppliers.map((m) => (
                    <tr key={m.supplier}>
                      <td>{m.label ?? <span className="mono">{m.supplier.slice(0, 8)}…</span>}</td>
                      <td className="r num">{m.registrations}</td><td className="r num">{msLabel(m.medianMs)}</td><td className="r num">{msLabel(m.lastMs)}</td>
                      <td className="r num">{m.outputs}</td><td className="r num">{m.downloads}</td><td>{m.firstMonth ?? '—'}</td><td>{second(m)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Panel>
          <MeasuresPanel />
          <p className="small sub">{data.note}</p>
        </>
      )}
    </>
  );
  return (
    <div className="page stack">
      <Hero title={<>시연 측정</>} />
      {mobile ? <BriefWrap more="업체별로 보기" brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}
    </div>
  );
}
