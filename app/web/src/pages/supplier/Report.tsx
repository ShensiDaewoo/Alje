import { useState } from 'react';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import type { ApiError } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { downloadText, parseCsvRows } from '../../lib/csv';
import { useSession } from '../../lib/session';
import { useGate1 } from '../../api/gate1';
import { FORM7_TITLE } from './Form7Preview';

/** 양식 7: 부산항만공사 「선용품 선적 실적 확인서」(공고 제2026-142호) 초안을 내가 올린 허가서 기록에서 만든다. 세관 서식이 아니다(B-019) */
export function Report() {
  const { api, role } = useSession();
  const g1 = useGate1();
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
  const all = out ? parseCsvRows(out.csv) : [];
  // 맨 끝 한 칸짜리 줄은 표가 아니라 밑글(초안·확인 아님·원본 첨부)이다
  const width = all[0]?.length ?? 0;
  const rows = all.filter((r) => r.length === width);
  const notes = all.filter((r) => r.length !== width).map((r) => r.filter(Boolean).join(' '));
  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h1>양식 7 초안</h1>
          <p className="lead">{FORM7_TITLE}. 내가 올린 허가서 기록으로 칸을 채웁니다. 내려받아 원본과 맞춰 본 뒤 고쳐 씁니다.</p>
        </div>
        <div className="row">
          <button type="button" className="btn route" onClick={make} disabled={busy} data-testid="form7-make">{busy && <Spinner />}{out ? '다시 만들기' : '초안 만들기'}</button>
          {out && <button type="button" className="btn secondary" onClick={() => { downloadText(out.filename, out.csv); void g1.recordOutput('form7').catch(() => undefined); }} data-testid="form7-download">CSV 내려받기</button>}
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="callout land">
        <div className="t">업체가 만든 초안입니다 <Tag kind="offchain" /></div>
        <p className="small" style={{ marginTop: 4 }} data-testid="form7-disclaimer">부산항만공사의 확인·인증이 아닙니다. 원본 적재허가서를 함께 붙여 내야 합니다. 내용 책임은 업체에 있습니다.</p>
        <p className="small" style={{ marginTop: 4 }}>원화 금액은 허가서 금액합계(US$)를 시연용 환율로 바꾼 값입니다. <Tag kind="demo" /> 원본 위치 칸은 앱 서버 저장소의 파일 지문과 쪽수입니다. 허가일자를 넣지 않은 허가서는 올린 날을 적습니다.</p>
      </div>
      {!out && !busy && !error && <Empty title="아직 만든 표가 없습니다">「초안 만들기」를 누르면 내가 올린 허가서마다 한 줄씩 채웁니다.</Empty>}
      {out && rows.length <= 1 && <Empty title="채울 허가서가 없습니다">허가서를 올리면 여기에 줄이 생깁니다.</Empty>}
      {out && rows.length > 1 && (
        <Panel title={out.filename} meta={`${Math.max(0, rows.length - 1)}줄`} className="flush">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr>{rows[0]?.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
              <tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={/^[\d,.]+$/.test(c) ? 'r num' : j === 2 ? 'mono' : undefined}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {notes.map((n, i) => <p key={i} className="small sub" style={{ padding: '8px 12px' }}>{n}</p>)}
        </Panel>
      )}
    </div>
  );
}
