import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link } from 'wouter';
import type { ApiError, PortCallView, TxResult, VesselX } from '../../api/types';
import { Dialog } from '../../components/Dialog';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, GradeBadge, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { chainTime, realAgo, short } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';
import type { MatchResult } from '../../api/sources';
import { ImportPanel, ImportedPanel, MatchBox, useMatch } from './SourcesPanels';
import { useIsMobile } from '../../lib/useIsMobile';
import { BriefWrap } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { berthShort } from '../../components/ReturnedShips';
import { kDay } from '../public/VesselPage';

const FLAG_TIER = ['확인 안 됨(5%p 삭감)', '우선특권 인정 선적국', '그 밖 선적국(5%p 삭감)'];

/** 배 심사(제재 명단)와 입항 확인(공개 입항 기록과 맞춰 보기) */
export function VesselDesk() {
  const { role } = useSession();
  const now = useChainNow(3000);
  const { data, error } = useData((api) => api.vessels());
  const slot = role?.attestorIndex;
  const vessels = data ?? [];
  const pending = vessels.flatMap((v) => (v.calls ?? []).filter((c) => !c.confirmed).map((c) => ({ v, c })));
  const match = useMatch();
  const matchOf = (key: string, arrival: number) => match.data?.results.find((r) => r.vessel === key && r.arrival === arrival);
  const mobile = useIsMobile();
  const { data: notes } = useData((api) => (mobile ? api.notes() : Promise.resolve(undefined)), [mobile]);
  // 휴대폰 간단 화면: 서명할 입항 두 척까지, 그 아래 배 줄(입항 기록 없는 배 먼저)
  const mine = pending.filter(({ c }) => slot === undefined || !c.votes.includes(slot));
  const cards = mine.slice(0, 2);
  const lastOf = (v: VesselX) => Math.max(0, ...(v.calls ?? []).filter((c) => c.confirmed).map((c) => c.arrival), ...(v.recentArrivals ?? []));
  const noCall = vessels.filter((v) => v.callsConfirmed === 0);
  const rows = [...vessels].sort((a, b) => Number(a.callsConfirmed > 0) - Number(b.callsConfirmed > 0)).slice(0, 5 - cards.length);
  const brief = !mobile || !data ? null : (
    <>
      {cards.map(({ v, c }) => <BriefCall key={v.key + c.arrival} v={v} c={c} slot={slot} />)}
      {cards.length === 0 && (
        <div className="ma-tint plain ma-count">
          <span>입항 기록이 없는 배</span>
          <b className={`num${noCall.length ? ' warn' : ' ok'}`}>{noCall.length}<i>척</i></b>
        </div>
      )}
      <div className="ma-list">
        {rows.map((v) => { const last = lastOf(v); const cnt = (notes ?? []).filter((n) => n.vessel.key === v.key).length; return (
          <Link key={v.key} href={`/p/vessels/${v.key}`} className="ma-row">
            <span className="ma-l"><span className="ma-ico"><Icon name="ship" size={20} /></span><span className="ma-t">{v.name ?? v.label}</span><span className={`ma-s ${v.sanctionListed ? 'bad' : v.callsConfirmed > 0 ? 'ok' : 'warn'}`}>{v.sanctionListed ? '제재 명단' : v.callsConfirmed > 0 ? (last ? `${kDay(last)} 입항` : `기항 ${v.callsConfirmed}회`) : '입항 기록 없음'}</span></span>
            <span className="ma-v soft num">{notes ? `채권 ${cnt}건` : `기항 ${v.callsConfirmed}회`}</span>
          </Link>
        ); })}
      </div>
    </>
  );
  return (
    <div className="page stack">
      <RoleHint kinds={['operator', 'attestor']} label="운영자(자리 0), 심사 담당" />
      <Hero title={<><span className="web-only">배 심사와 입항 확인</span><span className="m-only">{mine.length ? `입항 확인 ${mine.length}척` : '배 심사'}</span></>} />
      <BriefWrap more={`배 ${vessels.length}척 모두 보기`} brief={brief}>
      <div className="page-head">
        <div>
          <p className="lead">선박용품 채권은 배가 실제로 들어와야 생깁니다. 공개 입항 기록 한 건과 맞춰 보고 서명합니다. 입항은 두 자리 이상이 서명하고 그중 하나가 자리 0(운영자)이어야 확정됩니다. 운영자는 자리 0 키로 입항, 출항에만 서명하고, 관리자 키(매입 금융회사)는 검증 자리가 아닙니다.</p>
        </div>
        <span className="small sub">내 자리: {slot !== undefined ? slot : '없음(서명하지 않는 역할)'}</span>
      </div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : (
        <>
          <Panel title="입항 확인 대기" meta={`${pending.length}건, 공개 입항 기록은 합성 행입니다`} className="flush">
            {pending.length === 0 ? <p className="small sub" style={{ padding: '0 18px 16px' }}>확인할 입항이 없습니다.</p> : (
              <ul className="list">{pending.map(({ v, c }) => <CallRow key={v.key + c.arrival} v={v} c={c} slot={slot} now={now} m={matchOf(v.key, c.arrival)} />)}</ul>
            )}
          </Panel>
          {role?.kind === 'operator' && <ImportPanel pending={pending} vessels={vessels} now={now} />}
          <ImportedPanel />
          <Panel title="배 목록" meta="제재 심사는 30일(실제 시간)마다 다시 합니다. 입항, 심사 시각은 시연 배속으로 줄이지 않습니다." className="flush">
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>배</th><th>선적국</th><th>제재 심사</th><th className="r">확정 기항</th><th>점수</th><th /></tr></thead>
                <tbody>{vessels.map((v) => <VesselRow key={v.key} v={v} slot={slot} now={now} />)}</tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
      </BriefWrap>
    </div>
  );
}

/** 휴대폰 간단 화면의 입항 확인 카드: 배, 선석, 날짜와 단추 하나 */
function BriefCall({ v, c, slot }: { v: VesselX; c: PortCallView; slot?: number }) {
  const { api } = useSession();
  const { busy, err, run } = useSend();
  const signed = slot !== undefined && c.votes.includes(slot);
  const pr = c.publicRecord;
  return (
    <div className="b-card ma-call">
      <div className="ma-call-top">
        <div><b>{v.name ?? v.label}</b><span>{pr ? (pr.berth ? berthShort(pr.berth) : pr.source) : '공개 입항 기록 없음'}</span></div>
        <span className="num">{kDay(c.arrival)}</span>
      </div>
      {signed ? <div className="ma-done">확인 끝, 서명 {c.votes.length}/2</div> : (
        <button type="button" className="btn route" disabled={busy || slot === undefined || !pr}
          onClick={() => run(`입항 확인 서명(${v.name})`, () => api.attestPortCall(v.key, { arrival: c.arrival }))}>
          {busy && <Spinner />}입항 확인
        </button>
      )}
      {err && <p className="sub-err">{err.message}</p>}
    </div>
  );
}

function useSend() {
  const { txToast, bump } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const run = async (title: string, fn: () => Promise<TxResult>) => {
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    txToast(r.ok ? title : `${title} 거절`, r);
    if (!r.ok) setErr(r.error); else bump();
  };
  return { busy, err, run };
}

function CallRow({ v, c, slot, now, m }: { v: VesselX; c: PortCallView; slot?: number; now: number; m?: MatchResult }) {
  const { api } = useSession();
  const { busy, err, run } = useSend();
  const pr = c.publicRecord;
  const signed = slot !== undefined && c.votes.includes(slot);
  return (
    <li style={{ padding: '14px 18px' }} data-call={v.name}>
      <div className="row between">
        <b>{v.name ?? v.label}, {chainTime(c.arrival)} 입항 <span className="small sub">({realAgo(c.arrival, now)}, 실제 시간)</span></b>
        <span className={`chip ${c.votes.length >= 2 ? 'ok' : 'plain'}`}>서명 {c.votes.length}/2{c.votes.length ? `, 자리 ${c.votes.join(', ')}` : ''}</span>
      </div>
      {pr ? (
        <div className="tbl-wrap" style={{ marginTop: 8, border: '1px solid var(--line)', borderRadius: 6 }}>
          <table className="tbl small">
            <thead><tr><th>출처</th><th>선명</th><th>호출부호</th><th>입항신고번호</th><th>입항</th><th>출항</th><th>선석</th></tr></thead>
            <tbody><tr>
              <td>{pr.source} <Tag kind="synthetic" /></td><td>{pr.vesselName}</td><td className="mono">{pr.callSign ?? '-'}</td><td className="mono">{pr.entryNo ?? '-'}</td>
              <td>{chainTime(pr.arrival)}</td><td>{pr.departure ? chainTime(pr.departure) : '정박 중'}</td><td>{pr.berth ?? '-'}</td>
            </tr></tbody>
          </table>
        </div>
      ) : <p className="small sub" style={{ marginTop: 6 }}>공개 입항 기록 행이 없습니다. 서명하지 않습니다.</p>}
      <MatchBox m={m} />
      <div className="row" style={{ marginTop: 10 }}>
        {signed ? <span className="small"><span className="chip ok">서명함</span> 자리 {slot}</span> : (
          <button type="button" className="btn small route" disabled={busy || slot === undefined} data-testid="attest-call"
            onClick={() => run(`입항 확인 서명(${v.name})`, () => api.attestPortCall(v.key, { arrival: c.arrival }))}>
            {busy && <Spinner />}공개 기록과 맞습니다, 서명{slot !== undefined ? `(자리 ${slot})` : ''}
          </button>
        )}
        {!c.votes.includes(0) && <span className="hint-line">확정에는 자리 0(운영자)의 서명이 꼭 들어가야 합니다.{c.needsSlot0 ? ' 지금 그것만 남았습니다.' : ''}</span>}
      </div>
      <ErrorBox error={err} title="입항 서명 거절" />
    </li>
  );
}

function VesselRow({ v, slot, now }: { v: VesselX; slot?: number; now: number }) {
  const { api } = useSession();
  const { busy, err, run } = useSend();
  const [confirmListed, setConfirmListed] = useState(false);
  const votes = v.screeningVotes ?? [];
  const pendingVotes = v.pendingScreening?.votes ?? [];
  const signed = slot !== undefined && (votes.includes(slot) || pendingVotes.includes(slot));
  return (
    <>
      <tr data-vessel={v.name}>
        <td><Link href={`/p/vessels/${v.key}`}><b>{v.name ?? v.label}</b></Link><div className="small sub mono">{short(v.key, 6, 4)}</div></td>
        <td>{v.flag ?? '-'}<div className="small sub">{FLAG_TIER[v.flagTier] ?? `등급 ${v.flagTier}`}</div></td>
        <td>
          {v.sanctionListed ? <span className="chip bad">명단에 있음</span> : <span className="chip ok">명단에 없음</span>}
          <div className="small sub">{v.screenedAsOf ? `${realAgo(v.screenedAsOf, now)} 심사` : '심사 전'}{votes.length ? `, 자리 ${votes.join(', ')}` : ''}{pendingVotes.length ? `, 새 심사 서명 ${pendingVotes.length}/2` : ''}</div>
        </td>
        <td className="r num">{v.callsConfirmed}</td>
        <td><GradeBadge grade={v.grade} score={v.score} /></td>
        <td>
          {slot !== undefined && slot !== 0 && (signed ? <span className="small sub">심사 서명함</span> : (
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn small secondary" disabled={busy} onClick={() => run(`제재 심사 서명(${v.name})`, () => api.attestScreening(v.key, { sanctionListed: false }))}>{busy && <Spinner />}명단에 없음으로 서명</button>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => setConfirmListed(true)}>명단에 있음</button>
            </div>
          ))}
          <Dialog open={confirmListed} title={`${v.name}: 제재 명단에 있음으로 서명`} onClose={() => setConfirmListed(false)}
            footer={<>
              <button type="button" className="btn secondary" onClick={() => setConfirmListed(false)}>그만두기</button>
              <button type="button" className="btn danger" onClick={() => { setConfirmListed(false); run(`제재 명단 서명(${v.name})`, () => api.attestScreening(v.key, { sanctionListed: true })); }}>명단에 있음으로 서명</button>
            </>}>
            <p>두 사람이 같은 값으로 서명하면 이 배는 제재 명단에 있는 배가 됩니다. 이 배 앞 새 채권 등록과 선지급을 프로그램이 거절합니다. 이미 산 채권과 돈은 움직이지 않습니다.</p>
          </Dialog>
        </td>
      </tr>
      {err && <tr><td colSpan={6}><ErrorBox error={err} title="심사 서명 거절" /></td></tr>}
    </>
  );
}
