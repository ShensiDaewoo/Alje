import { useState } from 'react';
import { Hero } from '../../components/Hero';
import type { ApiError, ParamItem } from '../../api/types';
import { Dialog, MoneyMove } from '../../components/Dialog';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { useData, useSession } from '../../lib/session';
import { BKv, BriefWrap } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';

/** 멈춤 스위치, 프로그램 설정값(읽기), 시연 초기화 */
export function Settings() {
  const { api, mode, txToast, bump, toast, spd } = useSession();
  const { data: pool } = useData((a) => a.pool());
  const { data: params, error } = useData((a) => a.params());
  const [ask, setAsk] = useState<'pause' | 'reset' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const paused = pool?.paused ?? false;

  const doPause = async () => {
    setAsk(null); setBusy(true); setErr(null);
    const r = await api.pause(!paused);
    setBusy(false);
    txToast(r.ok ? (paused ? '멈춤 풂' : '멈춤') : '멈춤 거절', r);
    if (!r.ok) setErr(r.error); else bump();
  };
  const doReset = async () => {
    setAsk(null); setBusy(true);
    try { await api.demoReset(); toast({ kind: 'ok', title: '시연 자료를 처음으로 되돌렸습니다' }); bump(); } catch (e) { toast({ kind: 'bad', title: '초기화 실패', body: String(e) }); }
    setBusy(false);
  };
  const skip = (days: number) => {
    const m = (window as unknown as { __hangjeokMock?: { skipDays(n: number): void } }).__hangjeokMock;
    if (m) { m.skipDays(days); toast({ kind: 'info', title: `체인 시계를 ${days}일 앞으로 돌렸습니다(모의 전용)` }); bump(); }
  };
  const groups = new Map<string, ParamItem[]>();
  for (const p of params ?? []) { const g = p.group ?? '그 밖'; groups.set(g, [...(groups.get(g) ?? []), p]); }

  const mobile = useIsMobile();
  // 휴대폰 간단 화면: 설정값 다섯 줄(선지급 비율, 만기, 배 한도, 유예, 정족수), 지금 상태, 멈춤 단추 하나
  const PICK = ['baseAdvanceBps', 'tenor', 'maxTenor', 'vesselCapBps', 'grace', 'threshold'];
  const all = params ?? [];
  const top = [...PICK.map((k) => all.find((p) => p.key === k)).filter((p): p is ParamItem => !!p), ...all.filter((p) => !PICK.includes(p.key))].slice(0, 5);
  const shown = (p: ParamItem) => (p.key === 'baseAdvanceBps' ? (p.display ?? '').replace(/, D 사지 않음$/, '')
    : p.key === 'threshold' ? `3자리 중 ${p.value}` : !p.display ? `${p.value}${p.unit ? ' ' + p.unit : ''}` : p.display);
  const lab = (p: ParamItem) => (p.key === 'baseAdvanceBps' ? '선지급 비율' : p.label);
  const e0 = error ?? err;
  const brief = !mobile ? null : (
    <>
      {!params && !error ? <Loading what="설정값" /> : top.length > 0 && <BKv rows={top.map((p) => [lab(p), shown(p)])} />}
      <div className="b-card o-state">
        <div><b>{paused ? '멈춤' : '돌아가는 중'}</b><span className="b-sub">새 등록과 선지급</span></div>
        <i className={`o-dot${paused ? ' bad' : ''}`} aria-hidden="true" />
      </div>
      {e0 && <p className="o-err">{e0.message}</p>}
      <div className="o-acts">
        <button type="button" className={`btn ${paused ? 'route' : 'stop'}`} onClick={() => setAsk('pause')} disabled={busy || !pool}>{busy && <Spinner />}{paused ? '다시 시작' : '전체 멈춤'}</button>
      </div>
    </>
  );

  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">설정값은 체인의 설정 계정에 있고, 관리자 키(매입 금융회사)도 화면에서 바꾸지 않습니다. 멈춤은 사고가 났을 때 새 돈이 나가는 길만 막습니다.</p>
        </div>
      </div>
      <Panel title="멈춤" meta="새 선지급, 예치, 채권 등록을 막습니다. 상환, 연체 표시, 상각, 환매는 막지 않습니다.">
        <div className="row between">
          <div className="row">
            <span className={`chip ${paused ? 'bad' : 'ok'}`} data-testid="pause-state">{paused ? '멈춤' : '돌아가는 중'}</span>
            <span className="small sub">{paused ? '새 돈이 나가지 않습니다.' : '평소 상태입니다.'}</span>
          </div>
          <button type="button" className={`btn ${paused ? 'route' : 'danger'}`} onClick={() => setAsk('pause')} disabled={busy || !pool}>{busy && <Spinner />}{paused ? '멈춤 풀기' : '멈추기'}</button>
        </div>
        <ErrorBox error={err} title="거절" />
      </Panel>
      <ErrorBox error={error} />
      {!params && !error ? <Loading what="설정값" /> : (
        <div className="grid-2e">
          {[...groups.entries()].map(([g, items]) => (
            <Panel key={g} title={g} className="flush">
              <div className="tbl-wrap">
                <table className="tbl">
                  <tbody>
                    {items.map((p) => (
                      <tr key={p.key}>
                        <td>{p.label}{p.note && <div className="small sub">{p.note}</div>}</td>
                        <td className="r" style={{ whiteSpace: 'nowrap' }}><b>{p.display ?? `${p.value}${p.unit ? ' ' + p.unit : ''}`}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ))}
        </div>
      )}
      <Panel title={<>시연 도구 <Tag kind="demo" /></>} meta={`하루 = ${spd}초. 실서비스에는 없는 단추입니다.`}>
        <div className="row">
          <button type="button" className="btn secondary" onClick={() => setAsk('reset')} disabled={busy}>시연 자료 처음으로</button>
          {mode === 'mock' && <>
            <button type="button" className="btn secondary" onClick={() => skip(7)}>체인 시계 7일 앞으로</button>
            <button type="button" className="btn secondary" onClick={() => skip(30)}>30일 앞으로</button>
            <span className="hint-line">시계 돌리기는 오프라인 모의에서만 됩니다.</span>
          </>}
        </div>
      </Panel>
    </>
  );

  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="매입 금융회사(관리자)" />
      <Hero title={mobile ? '설정' : <>설정, 멈춤</>} />
      {mobile ? <BriefWrap more={`설정값 ${all.length}개 모두 보기`} brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}

      <Dialog open={ask === 'pause'} title={paused ? '멈춤을 풉니다' : '풀을 멈춥니다'} onClose={() => setAsk(null)}
        footer={<><button type="button" className="btn secondary" onClick={() => setAsk(null)}>그만두기</button><button type="button" className={`btn ${paused ? 'route' : 'danger'}`} onClick={doPause} data-confirm="pause">{paused ? '멈춤 풀기' : '멈추기'}</button></>}>
        <MoneyMove rows={paused ? [
          ['새 선지급, 예치, 등록', '다시 됩니다'], ['이미 있는 돈', '움직이지 않습니다'],
        ] : [
          ['새 선지급', '거절(Paused)'], ['새 예치, 채권 등록', '거절(Paused)'], ['상환, 연체 표시, 상각, 환매', '그대로 됩니다'], ['이미 있는 돈', '움직이지 않습니다'],
        ]} />
      </Dialog>
      <Dialog open={ask === 'reset'} title="시연 자료를 처음으로 되돌립니다" onClose={() => setAsk(null)}
        footer={<><button type="button" className="btn secondary" onClick={() => setAsk(null)}>그만두기</button><button type="button" className="btn danger" onClick={doReset}>처음으로</button></>}>
        <p>{mode === 'mock' ? '이 브라우저 안의 모의 원장을 합성 자료로 다시 채웁니다.' : '서버가 로컬 검증기 원장을 지우고 합성 자료를 다시 넣습니다. 몇십 초 걸립니다.'} 지금까지 한 거래는 사라집니다.</p>
      </Dialog>
    </div>
  );
}
