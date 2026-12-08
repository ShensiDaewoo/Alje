// 업체 장부 화면의 자기 채권 경보(G-029, 체인 밖). 만기가 지나 남은 돈이 있는 내 송장의 배가 다시 들어왔으면 한 줄로 알린다.
// tools/reconcile.py(장부 대조) + tools/own_alerts.py. 체인에 보내지 않고 점수에 들어가지 않는다.
import { useState } from 'react';
import type { ApiError } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { type OwnAlertsInput, type OwnAlertsView, useSources } from '../../api/sources';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';

export function OwnAlerts({ inp }: { inp: OwnAlertsInput }) {
  const src = useSources();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<OwnAlertsView | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const ready = Boolean(inp.invoices?.trim() && inp.permits?.trim());
  const go = async () => {
    setBusy(true); setErr(null);
    try { setRes(await src.ownAlerts(inp)); } catch (e) { setErr(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(false);
  };
  return (
    <Panel title="내 채권 입항 경보" meta={<Tag kind="offchain" />}>
      <p className="small">만기가 지났는데 남은 돈이 있는 송장의 배가 다시 들어왔으면 한 줄로 알립니다. 입항은 앱의 공개 입항 기록(합성)과 운영자가 가져온 줄에서 찾습니다.</p>
      <button type="button" className="btn secondary" onClick={go} disabled={busy || !ready} data-testid="own-alerts-run">{busy && <Spinner />}입항 경보 보기</button>
      <ErrorBox error={err} title="경보를 만들지 못했습니다" />
      {res && (
        <div style={{ marginTop: 10 }} data-testid="own-alerts">
          {res.alerts.length === 0 ? <p className="small" data-testid="own-alerts-empty">기준일 {res.asof} · 경보가 없습니다.</p> : (
            <ul style={{ paddingLeft: 18, margin: 0 }}>{res.alerts.map((a) => (
              <li key={a.invoice} className="small" data-testid="own-alert" style={{ overflowWrap: 'anywhere', marginBottom: 4 }}>{a.text}</li>
            ))}</ul>
          )}
          {res.refused.length > 0 && <ul className="small sub" style={{ paddingLeft: 18 }}>{res.refused.map((r) => <li key={`${r.invoice}|${r.code}`}>송장 {r.invoice} · <span className="mono">{r.code}</span> · {r.reason}</li>)}</ul>}
          <p className="small sub" style={{ marginTop: 6 }}>{res.note} 본 입항 {res.callsUsed}건.</p>
        </div>
      )}
    </Panel>
  );
}
