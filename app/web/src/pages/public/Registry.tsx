import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link } from 'wouter';
import { extraOf } from '../../api/extra';
import type { ApiError, RegistryActorId } from '../../api/types';
import { ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { chainTime, short } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { useIsMobile } from '../../lib/useIsMobile';
import { SubScreen } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { kDay } from './VesselPage';

/** 체인 시각을 「12월 8일 14시 02분」 꼴로(휴대폰 간단 화면) */
const kTime = (ts: number) => { const d = new Date(ts * 1000); return `${kDay(ts)} ${d.getHours()}시 ${String(d.getMinutes()).padStart(2, '0')}분`; };

/** 공용 등록부(설계 시연). 같은 송장 지문을 두 금융회사가 잡으면 먼저 잡은 쪽만 된다. 알제의 선지급과는 아직 이어져 있지 않다 */
export function RegistryPage() {
  const { api, roleId, txToast, bump } = useSession();
  const x = extraOf(api, roleId);
  const { data: reg, error } = useData((a) => extraOf(a, roleId).registry(), [roleId]);
  const [fp, setFp] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [last, setLast] = useState<{ who: string; what: string; ok: boolean; code?: string } | null>(null);
  const mobile = useIsMobile();
  const [who, setWho] = useState<RegistryActorId | ''>('');
  if (error && !reg) return <div className="page"><ErrorBox error={error} /></div>;
  if (!reg) return <div className="page"><Loading what="공용 등록부" /></div>;
  const chosen = fp || reg.candidates[0]?.fingerprint || '';
  const go = async (actor: RegistryActorId, what: 'claim' | 'release') => {
    const a = reg.actors.find((y) => y.id === actor)!;
    setBusy(actor + what); setErr(null);
    const r = await (what === 'claim' ? x.registryClaim({ actor, fingerprint: chosen }) : x.registryRelease({ actor, fingerprint: chosen }));
    setBusy(null);
    const title = `${a.label} ${what === 'claim' ? '잡기' : '놓기'}`;
    txToast(r.ok ? title : `${title} 거절`, r);
    setLast({ who: a.label, what: what === 'claim' ? '잡기' : '놓기', ok: r.ok, code: r.ok ? undefined : r.error.code });
    if (!r.ok) setErr(r.error); else bump();
  };
  const claimOf = reg.claims.find((c) => c.fingerprint === chosen);
  if (mobile) {
    const actor = (who || reg.actors[0]?.id) as RegistryActorId | undefined;
    const off = !!busy || !chosen || !actor || !reg.loaded;
    return (
      <SubScreen back="/p" testid="registry-m" count="시연, 설계" title="공용 등록부"
        foot={<>
          <button type="button" className="btn secondary" disabled={off} onClick={() => actor && go(actor, 'release')}>놓기</button>
          <button type="button" className="btn route" disabled={off} onClick={() => actor && go(actor, 'claim')}>{busy?.endsWith('claim') && <Spinner />}잡기</button>
          <p className="b-note">선지급과 아직 이어지지 않은 설계 시연, 값은 합성 자료</p>
        </>}>
        {!reg.loaded ? <div className="ma-tint plain"><div className="ma-verdict">등록부 프로그램이 없습니다</div></div> : (
          <>
            <div className="s-fields tight">
              <div className="s-two">
                <div className="s-field">
                  <label htmlFor="regfp-m">송장 지문</label>
                  <select id="regfp-m" value={chosen} onChange={(e) => { setFp(e.target.value); setLast(null); }}>
                    {reg.candidates.map((c) => <option key={c.fingerprint} value={c.fingerprint}>{short(c.fingerprint, 4, 4)} {c.label}</option>)}
                  </select>
                </div>
                <div className="s-field">
                  <label htmlFor="regwho-m">잡는 곳</label>
                  <select id="regwho-m" value={actor ?? ''} onChange={(e) => { setWho(e.target.value as RegistryActorId); setLast(null); }}>
                    {reg.actors.map((a) => <option key={a.id} value={a.id}>{a.label}{a.listed ? '' : ' (목록에 없음)'}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <div className={`ma-tint ma-reg ${last && !last.ok ? 'bad' : claimOf ? 'bad' : 'ok'}`} data-testid="registry-last-m">
              <b>{last && !last.ok ? `${last.what} 거절됨` : claimOf ? '이미 잡힘' : '아무도 잡지 않음'}</b>
              <span>{last && !last.ok ? `${last.who}, ${last.code}` : claimOf ? `${kTime(claimOf.claimedTs)}에 ${claimOf.financierLabel ?? short(claimOf.financier, 6, 4)}` : '먼저 잡는 곳만 됩니다'}</span>
            </div>
            <h2 className="ma-h2">잡힌 지문 {reg.claims.length}건</h2>
            <div className="ma-list">
              {reg.claims.length === 0 ? <div className="ma-row"><span className="ma-s">아직 잡힌 지문이 없습니다</span></div> : reg.claims.slice(0, 3).map((c) => (
                <div key={c.fingerprint || c.financier + c.claimedTs} className="ma-row">
                  <span className="ma-l"><span className="ma-ico key"><Icon name="file" size={20} /></span><span className="ma-t mono">{c.fingerprint ? short(c.fingerprint, 4, 4) : '모르는 지문'}</span><span className="ma-s">{kTime(c.claimedTs)}</span></span>
                  <span className="ma-v ok">{c.financierLabel ?? short(c.financier, 4, 4)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </SubScreen>
    );
  }
  return (
    <div className="page stack">
      <Hero title={<>공용 등록부 <Tag kind="demo" /> <Tag kind="design" /></>} />
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/p">공개 조회</Link><span>/</span><span>공용 등록부</span></div>
          <p className="lead">같은 송장을 두 금융회사에 이중으로 파는 일을 막는 설계입니다. 송장 지문 하나는 한 금융회사만 잡습니다. 먼저 잡은 쪽만 되고, 다음 쪽은 체인이 거절합니다.</p>
        </div>
      </div>
      <div className="callout warn" data-testid="registry-label">
        <div className="t">시연: 선지급과 아직 연결되지 않음(설계)</div>
        <p className="small" style={{ marginTop: 4 }}>
          이 등록부는 로컬 시험망에서만 도는 설계 시연입니다. 알제의 선지급은 이 등록부를 부르지 않습니다. 배포한 곳이 없고, 둘째 금융회사도 없습니다.
          금융회사 두 곳과 목록에 없는 키는 모두 합성입니다. 송장 지문을 무엇으로 만들지(지문 키)는 아직 정하지 않았습니다. 여기서는 알제 체인의 채권 지문을 빌려 씁니다.
        </p>
      </div>
      {!reg.loaded ? (
        <Panel title="등록부 프로그램이 없습니다"><p className="small">{reg.note}</p></Panel>
      ) : (
        <div className="grid-2">
          <Panel title="송장 지문 잡기" meta={<>프로그램 <span className="mono">{short(reg.programId, 6, 4)}</span> <Tag kind="chain" /></>}>
            <div className="field">
              <label htmlFor="regfp">송장 지문(합성 채권)</label>
              <select id="regfp" className="input" value={chosen} onChange={(e) => setFp(e.target.value)} data-testid="registry-fp">
                {reg.candidates.map((c) => <option key={c.fingerprint} value={c.fingerprint}>{short(c.fingerprint, 8, 4)}, {c.label}</option>)}
              </select>
              <span className="help">지금 이 지문: {claimOf ? <b>{claimOf.financierLabel ?? short(claimOf.financier, 6, 4)}가 잡음</b> : '아무도 잡지 않음'}</span>
            </div>
            <div className="tbl-wrap" style={{ marginTop: 10 }}>
              <table className="tbl">
                <thead><tr><th>키</th><th>회원 목록</th><th /></tr></thead>
                <tbody>
                  {reg.actors.map((a) => (
                    <tr key={a.id} data-testid={`registry-actor-${a.id}`}>
                      <td>{a.label}<div className="small sub mono">{short(a.pubkey, 6, 4)}</div></td>
                      <td>{a.listed ? <span className="chip ok">있음</span> : <span className="chip bad">없음</span>}</td>
                      <td className="r">
                        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          <button type="button" className="btn route small" disabled={!!busy || !chosen} onClick={() => go(a.id, 'claim')} data-testid={`claim-${a.id}`}>
                            {busy === a.id + 'claim' && <Spinner />}잡기
                          </button>
                          <button type="button" className="btn secondary small" disabled={!!busy || !chosen} onClick={() => go(a.id, 'release')} data-testid={`release-${a.id}`}>
                            놓기
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {last && (
              <p className="small" style={{ marginTop: 8 }} data-testid="registry-last">
                방금: {last.who} {last.what} → {last.ok ? '체인이 받았습니다' : `체인이 거절했습니다(${last.code})`}
              </p>
            )}
            <ErrorBox error={err} title="거절" />
            <ul className="small sub" style={{ margin: '10px 0 0', paddingLeft: 18 }}>
              <li>금융회사 1이 잡은 지문을 금융회사 2가 잡으면 거절됩니다(지문의 계정이 이미 있음).</li>
              <li>목록에 없는 키는 잡을 수 없습니다(NotFinancier). 이미 잡힌 지문이면 계정이 있다는 거절이 먼저 납니다.</li>
              <li>놓기는 잡은 금융회사만 합니다(NotClaimant). 놓은 뒤에는 다른 금융회사가 잡습니다.</li>
            </ul>
          </Panel>
          <Panel title="잡힌 지문" meta={`${reg.claims.length}건`} className="flush">
            {reg.claims.length === 0 ? <p className="small sub" style={{ padding: '0 18px 16px' }}>아직 잡힌 지문이 없습니다.</p> : (
              <div className="tbl-wrap">
                <table className="tbl" data-testid="registry-claims">
                  <thead><tr><th>지문</th><th>잡은 금융회사</th><th>시각</th></tr></thead>
                  <tbody>
                    {reg.claims.map((c) => (
                      <tr key={c.fingerprint || c.financier + c.claimedTs}>
                        <td><span className="mono">{c.fingerprint ? short(c.fingerprint, 8, 4) : '(모르는 지문)'}</span>{c.noteLabel ? <div className="small sub">{c.noteLabel}</div> : null}</td>
                        <td>{c.financierLabel ?? short(c.financier, 6, 4)}</td>
                        <td className="small">{chainTime(c.claimedTs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
