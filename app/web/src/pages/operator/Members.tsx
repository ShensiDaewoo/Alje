import { useState } from 'react';
import { Hero } from '../../components/Hero';
import type { ApiError, MemberOp, RoleX, TxResult } from '../../api/types';
import { Dialog, MoneyMove } from '../../components/Dialog';
import { RoleHint, SHORT } from '../../components/Shell';
import { ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { BriefWrap } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { OIco, ORows, type ORowT } from './mobile';

// 회원 추가: 지갑 공개 키를 업체, 투자자, 후순위 자리로 등록한다(register_member, 관리자 서명). #/wallet 과 같은 자리 목록
const SEATS = [
  { id: 'supplierA', label: '업체 A' },
  { id: 'supplierB', label: '업체 B' },
  { id: 'investor', label: '선순위' },
  { id: 'junior', label: '후순위' },
];

type Ask = { title: string; body: React.ReactNode; rows?: [React.ReactNode, React.ReactNode][]; go: () => Promise<TxResult>; label: string; cta?: string; danger?: boolean } | null;

/** 회원(업체)과 투자자 승인, 업체 유보금 돌려주기 */
export function Members() {
  const { api, txToast, bump } = useSession();
  const { data: roles, error } = useData((a) => a.roles());
  const { data: wmembers } = useData((a) => a.walletMembers());
  const [ask, setAsk] = useState<Ask>(null);
  const [adding, setAdding] = useState(false);
  const [addKey, setAddKey] = useState('');
  const [addSeat, setAddSeat] = useState('supplierA');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const run = async (a: NonNullable<Ask>) => {
    setAsk(null); setBusy(true); setErr(null);
    const r = await a.go();
    setBusy(false);
    txToast(r.ok ? a.label : `${a.label} 거절`, r);
    if (!r.ok) setErr(r.error); else bump();
  };
  const op = (o: MemberOp) => () => api.members(o);
  const openAdd = () => { setAddKey(''); setAddSeat('supplierA'); setAdding(true); };
  const doAdd = () => { setAdding(false); void run({ title: '', body: '', label: '회원 추가', go: () => api.addMember({ wallet: addKey.trim(), roleId: addSeat }) }); };
  const wlist = wmembers ?? [];
  const list = (roles ?? []) as RoleX[];
  const suppliers = list.filter((r) => r.kind === 'supplier');
  const investors = list.filter((r) => r.kind === 'investor' || r.kind === 'junior');
  const staff = list.filter((r) => r.kind === 'attestor' || r.kind === 'operator' || r.kind === 'admin');

  const mobile = useIsMobile();
  // 휴대폰 간단 화면: 회원 한 사람이 한 줄. 줄을 누르면 켜기, 끄기, 승인을 묻는다
  const askActive = (r: RoleX) => {
    const m = r.member!;
    setAsk({
      title: `${r.label} 회원 ${m.active ? '끄기' : '켜기'}`, label: `회원 ${m.active ? '끔' : '켬'}`, cta: m.active ? '회원 끄기' : '회원 켜기', danger: m.active,
      body: m.active ? '이 업체의 새 채권 등록과 선지급을 프로그램이 거절합니다. 열린 채권의 상환, 연체, 상각은 그대로 갑니다. 돈은 움직이지 않습니다.' : '이 업체가 다시 채권을 등록할 수 있습니다. 돈은 움직이지 않습니다.',
      go: op({ op: 'setActive', roleId: r.id, active: !m.active }),
    });
  };
  const askApprove = (r: RoleX) => {
    const ok = r.member?.investorApproved ?? false;
    setAsk({ title: `${r.label} 예치 ${ok ? '승인 거두기' : '승인'}`, label: ok ? '투자자 승인 거둠' : '투자자 승인', cta: ok ? '승인 거두기' : '승인하기', body: ok ? '새 예치를 프로그램이 거절합니다. 이미 가진 지분의 환매는 됩니다.' : '이 지갑이 풀에 예치할 수 있습니다.', go: op({ op: 'setInvestorApproved', roleId: r.id, approved: !ok }) });
  };
  const register = (r: RoleX) => run({ title: '', body: '', label: '회원 등록', go: op({ op: 'register', roleId: r.id }) });
  const name = (r: RoleX) => (SHORT[r.id] ?? r.label).replace(/\(합성\)$/, '');
  const mrows: ORowT[] = !mobile ? [] : [
    ...suppliers.map((r): ORowT => {
      const m = r.member;
      return { key: r.id, ico: <OIco kind="user" tone={m ? (m.active ? 'ok' : 'bad') : 'warn'} />, title: name(r), sub: '선용품 업체', value: m ? (m.active ? '켜짐' : '꺼짐') : '미등록', valueTone: m ? (m.active ? 'ok' : 'bad') : 'warn', onClick: busy ? undefined : m ? () => askActive(r) : () => register(r) };
    }),
    ...wlist.map((m): ORowT => ({ key: m.pubkey, ico: <OIco kind="user" tone={m.active ? 'ok' : 'bad'} />, title: m.label, sub: '지갑으로 등록', value: m.active ? '켜짐' : '꺼짐', valueTone: m.active ? 'ok' : 'bad' })),
    ...investors.map((r): ORowT => {
      const ok = r.member?.investorApproved ?? false;
      return r.kind === 'junior'
        ? { key: r.id, ico: <OIco kind="user" />, title: name(r), sub: '후순위 지분', value: '승인 없음', valueTone: 'sub' }
        : { key: r.id, ico: <OIco kind="user" tone={ok ? 'ok' : 'warn'} />, title: name(r), sub: '선순위 지분', value: ok ? '승인' : '기다림', valueTone: ok ? 'ok' : 'warn', onClick: busy ? undefined : () => askApprove(r) };
    }),
    ...staff.map((r): ORowT => ({ key: r.id, ico: <OIco kind="user" />, title: name(r), sub: r.kind === 'admin' ? '관리자 키' : '서명 권한', value: r.attestorIndex !== undefined ? `자리 ${r.attestorIndex}` : '-', valueTone: 'sub' })),
  ];
  const e0 = error ?? err;
  const brief = !mobile ? null : (
    <>
      {e0 && <p className="o-err">{e0.message}</p>}
      {!roles ? <Loading /> : <ORows rows={mrows.length > 6 ? mrows.slice(0, 5) : mrows} />}
      <div className="o-acts">
        <button type="button" className="btn route" disabled={busy} onClick={openAdd} data-testid="member-add">{busy && <Spinner />}회원 추가</button>
      </div>
    </>
  );

  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">업체 회원을 켜고 끄고, 투자자의 예치를 승인합니다. 업체의 열린 채권이 모두 닫히면 쌓아 둔 유보금을 돌려줍니다.</p>
        </div>
        {!mobile && <button type="button" className="btn route" disabled={busy} onClick={openAdd} data-testid="member-add">회원 추가</button>}
      </div>
      <ErrorBox error={error} />
      <ErrorBox error={err} title="거절" />
      <Panel title="업체" meta="회원이 꺼지면 새 채권 등록을 프로그램이 거절합니다. 이미 있는 채권은 그대로 갑니다." className="flush">
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>업체</th><th>회원</th><th className="r">열린 채권</th><th className="r">유보금</th><th /></tr></thead>
            <tbody>
              {suppliers.map((r) => {
                const m = r.member;
                const reserve = m?.reserve?.usd ?? 0;
                return (
                  <tr key={r.id}>
                    <td><b>{r.label}</b> <Tag kind="synthetic" /><div className="small sub mono">{short(r.pubkey)}</div></td>
                    <td>{m ? (m.active ? <span className="chip ok">켜짐</span> : <span className="chip bad">꺼짐</span>) : <span className="chip plain">미등록</span>}</td>
                    <td className="r num">{m?.openNotes ?? 0}</td>
                    <td className="r num">{usd(reserve)}</td>
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        {m && <button type="button" className={`btn small ${m.active ? 'ghost' : 'secondary'}`} disabled={busy}
                          onClick={() => setAsk({
                            title: `${r.label} 회원 ${m.active ? '끄기' : '켜기'}`, label: `회원 ${m.active ? '끔' : '켬'}`, cta: m.active ? '회원 끄기' : '회원 켜기', danger: m.active,
                            body: m.active ? '이 업체의 새 채권 등록과 선지급을 프로그램이 거절합니다. 열린 채권의 상환, 연체, 상각은 그대로 갑니다. 돈은 움직이지 않습니다.' : '이 업체가 다시 채권을 등록할 수 있습니다. 돈은 움직이지 않습니다.',
                            go: op({ op: 'setActive', roleId: r.id, active: !m.active }),
                          })}>{m.active ? '회원 끄기' : '회원 켜기'}</button>}
                        {!m && <button type="button" className="btn small secondary" disabled={busy} onClick={() => run({ title: '', body: '', label: '회원 등록', go: op({ op: 'register', roleId: r.id }) })}>회원 등록</button>}
                        {r.pubkey && <button type="button" className="btn small secondary" disabled={busy || reserve <= 0}
                          title={reserve <= 0 ? '쌓인 유보금이 없습니다' : (m?.openNotes ?? 0) > 0 ? '열린 채권이 있어 프로그램이 거절합니다(시연으로 보내 볼 수 있음)' : undefined}
                          onClick={() => setAsk({
                            title: `${r.label} 유보금 돌려주기`, label: '유보금 돌려줌', cta: '유보금 돌려주기',
                            body: (m?.openNotes ?? 0) > 0 ? `열린 채권이 ${m?.openNotes}건 있어 프로그램이 거절할 것입니다(ReserveLocked). 시연으로 보내 거절을 봅니다.` : '열린 채권이 없습니다. 쌓아 둔 유보금을 업체에 보냅니다.',
                            rows: [['유보금 금고 → 업체', <b className="num" key="r">{usd(reserve)}</b>], ['풀 현금', '변화 없음']],
                            go: () => api.releaseReserve(r.pubkey!),
                          })}>{busy && <Spinner />}유보금 돌려주기</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      {wlist.length > 0 && (
        <Panel title="지갑으로 등록한 회원" meta="회원 추가로 지갑 공개 키를 등록했습니다. 그 지갑이 자기 서명으로 업무를 봅니다." className="flush">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>회원</th><th>자리</th><th>상태</th></tr></thead>
              <tbody>
                {wlist.map((m) => (
                  <tr key={m.pubkey}>
                    <td><b>{m.label}</b><div className="small sub mono">{short(m.pubkey)}</div></td>
                    <td>{SEATS.find((x) => x.id === m.roleId)?.label ?? m.roleId}</td>
                    <td>{m.active ? <span className="chip ok">켜짐</span> : <span className="chip bad">꺼짐</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <Panel title="투자자" meta="승인한 투자자만 예치합니다. 승인을 거두면 환매만 됩니다." className="flush">
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>투자자</th><th>층</th><th>승인</th><th /></tr></thead>
            <tbody>
              {investors.map((r) => {
                const ok = r.member?.investorApproved ?? false;
                return (
                  <tr key={r.id}>
                    <td><b>{r.label}</b> <Tag kind="synthetic" /><div className="small sub mono">{short(r.pubkey)}</div></td>
                    <td>{r.kind === 'junior' ? '후순위(먼저 손실)' : '선순위'}</td>
                    <td>{r.kind === 'junior' ? <span className="small sub">회원이면 예치(승인 없음)</span> : ok ? <span className="chip ok">승인됨</span> : <span className="chip plain">승인 전</span>}</td>
                    <td style={{ textAlign: 'right' }}>
                      {r.kind !== 'junior' && <button type="button" className={`btn small ${ok ? 'ghost' : 'secondary'}`} disabled={busy}
                        onClick={() => setAsk({ title: `${r.label} 예치 ${ok ? '승인 거두기' : '승인'}`, label: ok ? '투자자 승인 거둠' : '투자자 승인', cta: ok ? '승인 거두기' : '승인하기', body: ok ? '새 예치를 프로그램이 거절합니다. 이미 가진 지분의 환매는 됩니다.' : '이 지갑이 풀에 예치할 수 있습니다.', go: op({ op: 'setInvestorApproved', roleId: r.id, approved: !ok }) })}>
                        {ok ? '승인 거두기' : '승인'}
                      </button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="검증 키 자리" meta="서명 정족수 2. 입항 확정에는 자리 0이 꼭 들어갑니다.">
        <ul className="list small">
          {staff.map((r) => <li key={r.id} className="row between" style={{ padding: '8px 0' }}><span><b>{SHORT[r.id] ?? r.label}</b>, {r.label}</span><span className="chip plain">{r.attestorIndex !== undefined ? `자리 ${r.attestorIndex}` : r.kind === 'admin' ? '관리자 키(검증 자리 아님)' : '-'}</span></li>)}
        </ul>
        <p className="small sub" style={{ marginTop: 8 }}>시연에서는 서버가 역할별 시험 키로 서명합니다. 실서비스는 사람마다 자기 지갑으로 서명합니다. <Tag kind="design" /></p>
      </Panel>
    </>
  );

  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="매입 금융회사(관리자)" />
      <Hero title={mobile && roles ? `회원 ${mrows.length}` : <>회원, 투자자</>} />
      {mobile ? <BriefWrap more={mrows.length > 6 ? `${mrows.length}명 모두 보기` : '유보금과 전체 보기'} brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}

      <Dialog open={!!ask} title={ask?.title ?? ''} onClose={() => setAsk(null)}
        footer={<><button type="button" className="btn secondary" onClick={() => setAsk(null)}>그만두기</button>{ask && <button type="button" className={`btn ${ask.danger ? 'danger' : 'route'}`} onClick={() => run(ask)}>{ask.cta ?? ask.label}</button>}</>}>
        <p>{ask?.body}</p>
        {ask?.rows && <MoneyMove rows={ask.rows} />}
      </Dialog>
      <Dialog open={adding} title="회원 추가" onClose={() => setAdding(false)}
        footer={<><button type="button" className="btn secondary" onClick={() => setAdding(false)}>그만두기</button><button type="button" className="btn route" disabled={!addKey.trim()} onClick={doAdd} data-confirm="member-add">회원 추가</button></>}>
        <fieldset className="seg" style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
          <legend className="sr-only">자리</legend>
          {SEATS.map((x) => <label key={x.id}><input type="radio" name="seat" checked={addSeat === x.id} onChange={() => setAddSeat(x.id)} />{x.label}</label>)}
        </fieldset>
        <div className="field">
          <label htmlFor="add-wallet">지갑 공개 키</label>
          <input id="add-wallet" className="input mono" value={addKey} onChange={(e) => setAddKey(e.target.value)} placeholder="base58 공개 키" autoComplete="off" spellCheck={false} />
        </div>
        <MoneyMove rows={[['서명', '매입 금융회사'], ['돈', '움직이지 않음']]} />
        <p>지갑 공개 키를 회원 계정으로 등록합니다. 그 지갑이 자기 서명으로 채권을 등록하거나 예치합니다. 투자자는 등록 뒤 예치 승인을 따로 합니다.</p>
      </Dialog>
    </div>
  );
}
