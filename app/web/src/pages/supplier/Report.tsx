import { useState } from 'react';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import type { ApiError } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { downloadText, parseCsvRows } from '../../lib/csv';
import { useSession } from '../../lib/session';

/** 양식 7: 선박용품 적재 실적표(관세청 고시 서식)를 채권 기록에서 만든다 */
export function Report() {
  const { api, role } = useSession();
  const [out, setOut] = useState<{ filename: string; csv: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;
  const make = async () => {
    if (!role?.pubkey) return;
    setBusy(true); setError(null);
    try { setOut(await api.form7(role.pubkey)); } catch (e) { setError(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(false);
  };
  const rows = out ? parseCsvRows(out.csv) : [];
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h1>양식 7 실적표</h1>
          <p className="lead">세관에 내는 「선박용품 적재 실적표」 칸을 내가 올린 허가서 기록에서 채웁니다. 내려받아 확인한 뒤 그대로 씁니다.</p>
        </div>
        <div className="row">
          <button type="button" className="btn route" onClick={make} disabled={busy} data-testid="form7-make">{busy && <Spinner />}{out ? '다시 만들기' : '실적표 만들기'}</button>
          {out && <button type="button" className="btn secondary" onClick={() => downloadText(out.filename, out.csv)} data-testid="form7-download">CSV 내려받기</button>}
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="callout land">
        <div className="t">이 표는 보조 자료입니다 <Tag kind="offchain" /></div>
        <p className="small" style={{ marginTop: 4 }}>세관 제출 책임은 업체에 있습니다. 원화 금액은 허가서 금액합계(US$)를 시연용 환율로 바꾼 값입니다. <Tag kind="demo" /> 원본 위치 칸은 앱 서버 저장소의 파일 지문입니다.</p>
      </div>
      {!out && !busy && !error && <Empty title="아직 만든 표가 없습니다">「실적표 만들기」를 누르면 내가 올린 허가서마다 한 줄씩 채웁니다.</Empty>}
      {out && rows.length <= 1 && <Empty title="채울 허가서가 없습니다">허가서를 올리면 여기에 줄이 생깁니다.</Empty>}
      {out && rows.length > 1 && (
        <Panel title={out.filename} meta={`${Math.max(0, rows.length - 1)}줄`} className="flush">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr>{rows[0]?.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
              <tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={/^[\d,.]+$/.test(c) ? 'r num' : j === 2 ? 'mono' : undefined}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
