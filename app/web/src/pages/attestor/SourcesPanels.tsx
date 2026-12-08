// 배 심사 화면의 공개 원천 부분(체인 밖): 대조 후보와 이유(G-032), PORT-MIS 가져오기(G-030), 가져온 줄과 그 출처(실시간·파일 갱신).
// 대조 스크립트는 후보와 이유만 보여 줍니다. 서명 단추는 사람이 누릅니다.
import { useState } from 'react';
import type { ApiError, PortCallView, VesselX } from '../../api/types';
import { MATCH_NOTE, type CallOrigin, type ImportResult, type ImportedView, type LiveSourceStatus, type MatchResult, useSources } from '../../api/sources';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import { useData, useSession } from '../../lib/session';

const kst = (sec: number) => new Date(sec * 1000 + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const hours = (h: number) => `${h > 0 ? '+' : ''}${h.toFixed(1)}시간`;

/** 대조 스크립트 결과(배·입항 시각마다 하나) */
export function useMatch() {
  const src = useSources();
  return useData(() => src.match(6), [src]);
}

export function MatchBox({ m }: { m: MatchResult | undefined }) {
  if (!m) return null;
  const head = m.result === 'match' ? '후보 1건' : m.result === 'many' ? `후보 ${m.candidates.length}건(스크립트는 하나로 정하지 않습니다)` : '후보 없음';
  return (
    <div className="match-box" data-testid="match-box" data-result={m.result} style={{ marginTop: 8, padding: '8px 10px', border: '1px dashed var(--line)', borderRadius: 6 }}>
      <div className="row between" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="small"><b>대조 후보</b> <span className={`chip ${m.result === 'match' ? 'ok' : m.result === 'many' ? 'info' : 'plain'}`}>{head}</span> <Tag kind="offchain" /></span>
        <span className="small sub">tools/portcall_match.py · 창 ±6시간</span>
      </div>
      {m.reasons.length > 0 && <ul className="small" data-testid="match-reasons" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {m.candidates.length > 0 && (
        <div className="tbl-wrap" style={{ marginTop: 6 }}>
          <table className="tbl small">
            <thead><tr><th>출처</th><th>선명</th><th>호출부호</th><th>입항(한국 시각)</th><th className="r">시각 차</th><th>메모</th></tr></thead>
            <tbody>{m.candidates.map((c) => (
              <tr key={`${c.arrUnix}|${c.name}|${c.source}`} data-testid="match-cand">
                <td>{c.source || '-'} {c.origin === '합성' && <Tag kind="synthetic" />}</td><td>{c.name || '-'}</td><td className="mono">{c.callsign}</td>
                <td>{c.arr}</td><td className="r num">{hours(c.diffHours)}</td><td>{c.notes.join(' · ') || '-'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="small sub" style={{ margin: '6px 0 0' }}>{MATCH_NOTE}</p>
    </div>
  );
}

/** 합성 예시. 확인 대기 입항이 있으면 그 입항마다 선명 표기가 다른 합성 줄 하나(2시간 뒤)를 더한다(후보가 둘 → 스크립트는 하나로 정하지 않는다).
 *  확인 대기 입항이 없으면 제재 명단에 없는 합성선 하나에 1시간 전 입항 줄(합성선에 붙어 확인 대기가 된다)과 표기가 다른 줄을 함께 넣는다. */
function exampleCsv(pending: { v: VesselX; c: PortCallView }[], vessels: VesselX[], now: number): string {
  const head = 'vessel,callsign,name,flag,arr,dep,berth,agent,origin';
  const row = (id: string, cs: string, name: string, flag: string, arr: number) =>
    [id, cs, name, flag, kst(arr), kst(arr + 18 * 3600), '감만 합성 선석', '합성 대리점', '합성'].join(',');
  const csOf = (v: VesselX) => (v.calls ?? []).map((c) => c.publicRecord?.callSign).find(Boolean) ?? '';
  const withCs = pending.filter(({ c }) => c.publicRecord?.callSign).slice(0, 2);
  if (withCs.length) {
    return [head, ...withCs.map(({ v, c }, i) => row(`${c.publicRecord!.callSign}-X${i + 1}`, c.publicRecord!.callSign!, `${v.name ?? v.label} 표기 다름`, v.flag ?? '', c.arrival + 2 * 3600 + i * 600))].join('\n') + '\n';
  }
  const v = vessels.find((x) => !x.sanctionListed && csOf(x)) ?? vessels.find((x) => csOf(x));
  if (!v) return head + '\n';
  const cs = csOf(v), arr = Math.floor((now - 3600) / 60) * 60;
  return [head, row(`${cs}-A`, cs, v.name ?? '', v.flag ?? '', arr), row(`${cs}-X1`, cs, `${v.name ?? v.label} 표기 다름`, v.flag ?? '', arr + 2 * 3600)].join('\n') + '\n';
}

export function ImportPanel({ pending, vessels, now }: { pending: { v: VesselX; c: PortCallView }[]; vessels: VesselX[]; now: number }) {
  const src = useSources();
  const { bump, toast } = useSession();
  const [csv, setCsv] = useState('');
  const [origin, setOrigin] = useState<CallOrigin>('합성');
  const [since, setSince] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ImportResult | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const go = async () => {
    setBusy(true); setErr(null); setRes(null);
    const r = await src.importCalls({ csv, origin, since: since || undefined }).catch((e) => ({ ok: false as const, error: (e?.error ?? { code: 'ClientError', message: String(e) }) as ApiError }));
    setBusy(false);
    if (r.ok) { setRes(r); toast({ kind: 'ok', title: '공개 입항 기록을 가져왔습니다(체인 밖)', body: r.message }); bump(); }
    else setErr(r.error);
  };
  return (
    <Panel title="PORT-MIS 내려받기 가져오기" meta="운영자 · 체인 밖 · 줄마다 출처(실제|합성)">
      <p className="small">PORT-MIS 에서 내려받은 CSV 를 붙여 넣습니다. 칸: vessel, callsign, name, flag, arr, dep, berth, agent, origin. 시각은 한국 시각(YYYY-MM-DD HH:MM)입니다.</p>
      <p className="small sub">실제 줄의 배에는 합성 채권·연체·경보를 붙이지 않습니다. 실제 줄은 체류 시간만 보입니다. 합성 줄은 호출부호와 선명이 둘 다 같은 합성선에 공개 입항 기록으로 붙습니다.</p>
      <div className="field" style={{ marginTop: 8 }}>
        <label htmlFor="import-csv">CSV 글</label>
        <textarea id="import-csv" className="input mono" data-testid="import-csv" spellCheck={false} rows={5} style={{ width: '100%', fontSize: 13 }} value={csv} onChange={(e) => { setCsv(e.target.value); setRes(null); }} />
      </div>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginTop: 8, alignItems: 'flex-end' }}>
        <div className="field">
          <label htmlFor="import-origin">origin 칸이 없을 때 출처</label>
          <select id="import-origin" className="input" data-testid="import-origin" value={origin} onChange={(e) => setOrigin(e.target.value as CallOrigin)}>
            <option value="합성">합성</option><option value="실제">실제</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="import-since">이 날부터(선택)</label>
          <input id="import-since" className="input" type="date" value={since} onChange={(e) => setSince(e.target.value)} />
        </div>
        <button type="button" className="btn ghost" data-testid="import-example" onClick={() => { setCsv(exampleCsv(pending, vessels, now)); setOrigin('합성'); setRes(null); }}>합성 예시 채우기</button>
        <button type="button" className="btn route" data-testid="import-run" disabled={busy || !csv.trim()} onClick={go}>{busy && <Spinner />}가져오기</button>
      </div>
      {res && (
        <div style={{ marginTop: 10 }} data-testid="import-result">
          <p className="small"><b>{res.message}</b></p>
          {res.refused.length > 0 && <ul className="small" style={{ paddingLeft: 18 }}>{res.refused.map((r) => <li key={`${r.line}|${r.code}`}>줄 {r.line} · <span className="mono">{r.code}</span> · {r.reason}</li>)}</ul>}
        </div>
      )}
      <ErrorBox error={err} title="가져오기 거절" />
    </Panel>
  );
}

/** 실제 줄의 출처: 실시간(PORT-MIS OpenAPI, 키가 있을 때) 또는 파일 갱신. 마지막 갱신 시각(실제 시간, 한국 시각) */
function LiveSourceBar({ operator }: { operator: boolean }) {
  const src = useSources();
  const { bump } = useSession();
  const { data, error } = useData(() => src.source(), [src]);
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<LiveSourceStatus | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const s = st ?? data;
  const refresh = async () => {
    setBusy(true); setErr(null);
    try { setSt(await src.refresh()); bump(); } catch (e) { setErr((e as { error?: ApiError })?.error ?? { code: 'ClientError', message: String(e) }); }
    setBusy(false);
  };
  if (!s) return error ? <div style={{ padding: '0 18px' }}><ErrorBox error={error} /></div> : null;
  return (
    <div style={{ padding: '0 18px 10px' }} data-testid="live-source" data-mode={s.mode}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="small"><b>실제 줄의 출처</b></span>
        <span className={`chip ${s.mode === '실시간' ? 'ok' : 'plain'}`} data-testid="live-mode">{s.mode}</span>
        {s.fixture && <span className="chip info">합성 견본 응답으로 시험 중</span>}
        <span className="small" data-testid="live-updated">마지막 갱신 {s.lastUpdated ? `${kst(s.lastUpdated)}(한국 시각, ${s.lastFrom})` : '아직 없음'}</span>
        <span className="small sub">부산(청코드 020) · {s.keyConfigured ? `키 있음 · ${s.intervalMin}분마다` : '키 없음'}</span>
        {operator && <button type="button" className="btn small ghost" data-testid="live-refresh" disabled={busy} onClick={refresh}>{busy && <Spinner />}지금 갱신</button>}
      </div>
      {s.lastError && <p className="small sub" style={{ margin: '4px 0 0' }} data-testid="live-error">실시간 조회 안 됨: {s.lastError} 파일 갱신으로 씁니다.</p>}
      <p className="small sub" style={{ margin: '4px 0 0' }}>{s.note}</p>
      <ErrorBox error={err} title="갱신 거절" />
    </div>
  );
}

export function ImportedPanel() {
  const src = useSources();
  const { role } = useSession();
  const { data, error } = useData(() => src.imported(), [src]);
  const v: ImportedView | undefined = data;
  if (!v && !error) return null;
  return (
    <Panel title="가져온 공개 입항 줄" meta={v ? `실제 ${v.counts.실제} · 합성 ${v.counts.합성} · 체인 밖` : undefined} className="flush">
      <ErrorBox error={error} />
      <LiveSourceBar operator={role?.kind === 'operator'} />
      {v && (v.rows.length === 0 ? <p className="small sub" style={{ padding: '0 18px 16px' }}>아직 가져온 줄이 없습니다.</p> : (
        <>
          <p className="small sub" style={{ padding: '0 18px' }}>{v.note}</p>
          <ul className="list" data-testid="imported-list">{v.rows.map((r) => r.origin === '실제' ? (
            <li key={r.id} style={{ padding: '10px 18px' }} data-testid="imported-real">
              <b>{r.label}</b> · 체류 {r.dwellHours !== null ? `${r.dwellHours}시간` : '미상'} <span className="chip plain">실제</span>
              <div className="small sub">{r.hidden}</div>
            </li>
          ) : (
            <li key={r.id} style={{ padding: '10px 18px' }} data-testid="imported-synth">
              <b>{r.name || r.vessel}</b> <span className="mono small">{r.callsign}</span> · 입항 {r.arr}{r.dep ? ` · 출항 ${r.dep}` : ''} · {r.berth || '선석 미상'} <Tag kind="synthetic" />
              <div className="small sub">{r.appVessel ? `합성선 ${r.appVessel.label}에 공개 입항 기록으로 붙였습니다` : '앱의 배에 붙이지 않았습니다(대조 후보로만 씁니다)'}{r.dwellHours !== null ? ` · 체류 ${r.dwellHours}시간` : ''}</div>
            </li>
          ))}</ul>
        </>
      ))}
    </Panel>
  );
}
