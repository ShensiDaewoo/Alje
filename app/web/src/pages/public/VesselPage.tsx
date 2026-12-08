import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link } from 'wouter';
import { extraOf } from '../../api/extra';
import type { ApiError, PortCallX, TxResult, VesselS3 } from '../../api/types';
import { ScoreGauge } from '../../components/charts';
import { NoteList } from '../../components/NoteList';
import { VesselNextInvoices } from '../../components/DemoParts';
import { MasterNamesPanel, ScoreHistoryPanel, VesselRecordsPanel } from '../../components/Records';
import { ErrorBox, Fig, Ledger, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { chainTime, realAgo, short, usd } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';
import { useIsMobile } from '../../lib/useIsMobile';
import { SubScreen, Usd } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { STATUS_LABEL } from '@shared/types';
import type { NoteX } from '../../api/types';

/** 체인 시각을 「12월 5일」 꼴로(휴대폰 간단 화면) */
export const kDay = (ts: number | null | undefined) => { if (!ts) return '-'; const d = new Date(ts * 1000); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
/** 채권 상태 한마디와 색(휴대폰 간단 화면의 줄 아래 글) */
export function noteTone(n: NoteX, now?: number): { text: string; tone: 'ok' | 'warn' | 'bad' | 'run' | '' } {
  if (n.status === 'registered') {
    if (n.review?.hold.held) return { text: n.review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류', tone: 'warn' };
    if (now && n.dueTs < now) return { text: '만기 지남', tone: 'warn' };
    return { text: n.docVotes.length >= 2 ? '서명 끝' : '심사 중', tone: 'run' };
  }
  if (n.status === 'advanced') return now && n.dueTs < now ? { text: '만기 지남', tone: 'warn' } : { text: STATUS_LABEL.advanced, tone: 'ok' };
  if (n.status === 'overdue' || n.status === 'disputed' || n.status === 'defaulted') return { text: STATUS_LABEL[n.status], tone: 'bad' };
  return { text: STATUS_LABEL[n.status], tone: '' };
}

const FLAG_TIER = ['확인 안 됨(5%p 삭감)', '우선특권 인정 선적국', '그 밖 선적국(5%p 삭감)'];

export function VesselPage({ vkey }: { vkey: string }) {
  const now = useChainNow(5000);
  const { roleId } = useSession();
  const { data: v0, error } = useData((a) => a.vessel(vkey), [vkey]);
  const v = v0 as VesselS3 | undefined;
  const { data: notes } = useData((a) => a.notes({ vessel: vkey }), [vkey]);
  const { data: alerts } = useData((a) => extraOf(a, roleId).arrivalAlerts(vkey), [vkey, roleId]);
  const mobile = useIsMobile();
  const [full, setFull] = useState(false);
  const [all, setAll] = useState(false);
  if (error && !v) return <div className="page"><div className="crumb"><Link href="/p">공개 조회</Link></div><ErrorBox error={error} /></div>;
  if (!v) return <div className="page"><Loading what="배" /></div>;
  const calls = (v.calls ?? []) as PortCallX[];
  if (mobile && !full) {
    const list = notes ?? [];
    const lastCall = Math.max(0, ...calls.filter((c) => c.confirmed).map((c) => c.arrival));
    // 허가서 금액합계: 이 배 앞 허가서마다 한 번씩 센다. 금액합계를 못 읽은 허가서가 있으면 체인의 액면 값을 보인다
    const permits = new Map<string, number | undefined>();
    for (const n of list) if (!permits.has(n.permitKey)) permits.set(n.permitKey, n.offchain?.permitFields?.totalFace?.usd);
    const totals = [...permits.values()];
    const known = totals.length > 0 && totals.every((t) => typeof t === 'number');
    const permitSum = known ? totals.reduce<number>((a, t) => a + (t ?? 0), 0) : 0;
    const faceSum = list.filter((n) => n.status !== 'cancelled').reduce((a, n) => a + n.face.usd, 0);
    const over = faceSum > permitSum + 0.005;
    const shown = all ? list : list.slice(0, 3);
    return (
      <SubScreen back="/p" testid="vessel-m" title={v.name ?? v.label}
        foot={<><button type="button" className="btn secondary" onClick={() => { setFull(true); window.scrollTo(0, 0); }}>자세히 보기</button><p className="b-note">업체 이름과 사진은 공개되지 않음, 화면 속 값은 합성 자료</p></>}>
        <div className={`ma-state ${v.sanctionListed ? 'bad' : lastCall ? 'ok' : 'warn'}`}>{v.sanctionListed ? '제재 명단에 있음' : lastCall ? `${kDay(lastCall)} 입항 확인됨` : '입항 확인 전'}</div>
        <div className={`ma-tint ${known && over ? 'bad' : 'ok'}`}>
          {known ? (
            <>
              <div className="ma-kv"><span>허가서 금액합계</span><b className="num"><Usd v={permitSum} /></b></div>
              <div className="ma-kv"><span>등록된 송장 합계</span><b className="num"><Usd v={faceSum} /></b></div>
              <div className="ma-verdict">{over ? '합계를 넘음' : '합계를 넘지 않음'}</div>
            </>
          ) : (
            <>
              <div className="ma-kv"><span>나가 있는 액면</span><b className="num"><Usd v={v.outstanding.usd} /></b></div>
              <div className="ma-kv"><span>지금까지 액면</span><b className="num"><Usd v={v.lifetimeFace.usd} /></b></div>
            </>
          )}
        </div>
        <h2 className="ma-h2">이 배의 채권 {list.length}건</h2>
        {list.length === 0 ? <div className="ma-list"><div className="ma-row"><span className="ma-s">{notes ? '채권이 없습니다' : '읽는 중'}</span></div></div> : (
          <div className={`ma-list${all ? ' scroll' : ''}`}>
            {shown.map((n) => { const t = noteTone(n, now); return (
              <Link key={n.fp} href={`/notes/${n.fp}`} className="ma-row">
                <span className="ma-l"><span className="ma-ico doc"><Icon name="sheet" size={20} /></span><span className="ma-t">{n.debtor.label ? `${n.debtor.label} 앞` : '발주 회사 칸 비움'}</span><span className={`ma-s ${t.tone}`}>{t.text}</span></span>
                <b className="ma-v num"><Usd v={n.face.usd} /></b>
              </Link>
            ); })}
            {!all && list.length > 3 && <button type="button" className="ma-row ma-all" onClick={() => setAll(true)}>모두 보기<span className="num">{list.length}건</span></button>}
          </div>
        )}
      </SubScreen>
    );
  }
  return (
    <div className="page stack">
      {mobile && <button type="button" className="btn secondary wide ma-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
      <RealRecordCard />
      <Hero title={<>{v.name ?? v.label} <Tag kind="synthetic" /></>} />
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/p">공개 조회</Link><span>/</span><span>배</span></div>
          <p className="lead">{v.flag ?? '-'}, {FLAG_TIER[v.flagTier] ?? ''}, 지문 <span className="mono">{short(v.key, 8, 6)}</span>{v.groupLabel ? `, 확정 관리회사 ${v.groupLabel}` : ''}</p>
          <p className="small sub" data-testid="group-since">
            관리회사 그룹 확정 시각: {v.confirmedGroup ? (v.groupSince ? <b>{chainTime(v.groupSince)}</b> : '기록 없음') : '확정된 그룹 없음'}
            {v.confirmedGroup ? ', 그룹이 바뀌면 프로그램이 바뀐 시각을 남깁니다(group_since).' : ''}
          </p>
        </div>
      </div>
      {(alerts ?? []).length > 0 && (
        <div className="callout warn" data-testid="arrival-alert">
          <div className="t">입항 경보 <Tag kind="chain" /></div>
          <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {alerts!.map((a) => (
              <li key={a.arrival}>
                {chainTime(a.arrival)} 입항이 확정될 때 미결 연체 <b>{a.overdueOpen}건</b>, 나가 있던 원금 <b>{usd(a.outstanding)}</b>
                {a.source === 'event' ? <>, 체인 이벤트 ArrivalAlert{a.tx ? <> (거래 <span className="mono">{short(a.tx, 6, 4)}</span>)</> : ''}</> : ', 기항 계정 값(이벤트 로그를 찾지 못함)'}
              </li>
            ))}
          </ul>
          <p className="small sub" style={{ marginTop: 6 }}>연체가 남은 배가 다시 들어오면 프로그램이 이벤트를 남깁니다. 알제가 누구에게 따로 알리지는 않습니다. 이 배와 기록은 합성입니다.</p>
        </div>
      )}
      <div className="grid-2">
        <Panel title="결제 이력 점수" meta="500점에서 시작. 제때 +40(최대 400), 지연 −60, 감액 −40, 열린 연체 −150, 상각 −300">
          <div className="row score-row" style={{ alignItems: 'center', gap: 24 }}>
            <ScoreGauge score={v.score} grade={v.grade} label={`${v.name} 점수 ${v.score}점, ${v.grade}등급`} />
            <dl className="kv" style={{ minWidth: 200 }}>
              <dt>제때</dt><dd className="num">{v.onTime}</dd>
              <dt>지연</dt><dd className="num">{v.late}</dd>
              <dt>감액 종결</dt><dd className="num">{v.shortPaid}</dd>
              <dt>열린 연체</dt><dd className="num">{v.overdueOpen}</dd>
              <dt>상각</dt><dd className="num">{v.defaults}</dd>
              <dt>열린 분쟁</dt><dd className="num">{v.disputesOpen}</dd>
            </dl>
          </div>
          <p className="small sub" style={{ marginTop: 8 }}>관문 2 설정에서는 이 점수로 값을 매기지 않습니다. 채무자 점수를 씁니다. 배 점수는 같은 배의 다른 업체가 참고하는 기록입니다.</p>
        </Panel>
        <div className="stack">
          <Ledger cols={2}>
            <Fig k="나가 있는 액면" v={usd(v.outstanding)} />
            <Fig k="지금까지 액면" v={usd(v.lifetimeFace)} />
          </Ledger>
          <Panel title="제재 심사와 부산항 기항">
            <dl className="kv">
              <dt>제재 명단</dt><dd>{v.sanctionListed ? <span className="chip bad">있음, 등록, 선지급 거절</span> : <span className="chip ok">없음</span>} <span className="small sub">{realAgo(v.screenedAsOf, now)} 심사(실제 시간)</span></dd>
              <dt>부산항 확정 기항</dt><dd>{v.callsConfirmed}회{v.callsConfirmed < 2 ? <span className="small sub">, 선지급은 2회부터(VesselNotRecurring)</span> : ''}</dd>
            </dl>
            <Calls v={v} calls={calls} />
          </Panel>
        </div>
      </div>
      <VesselRecordsPanel vkey={v.key} />
      <ScoreHistoryPanel kind="vessel" k={v.key} />
      <MasterNamesPanel vkey={v.key} />
      <VesselNextInvoices vessel={v.label ?? v.key} notes={notes ?? []} />
      <Panel title="이 배의 채권" meta="공개 화면에는 업체 이름을 보이지 않습니다" className="flush">
        <NoteList notes={notes ?? []} filterable={false} />
        <p className="small sub" style={{ padding: '8px 18px 14px' }}>화면에서 가려도 공개 체인에 남은 것(지문, 금액, 상태)은 누구나 읽습니다. 가리는 것은 보호가 아닙니다.</p>
      </Panel>
    </div>
  );
}

/** 실제 기록 한 줄(시연선 V-01, 체류 시간만). 합성 거래와 선으로 나눈다 */
export function RealRecordCard() {
  const { roleId } = useSession();
  const { data: rr } = useData((a) => extraOf(a, roleId).realRecord(), [roleId]);
  if (!rr || !rr.dwellHours) return null;
  return (
    <div className="callout land" data-testid="real-record" style={{ borderBottom: '1px solid var(--line-strong)' }}>
      <div className="t">부산항 실제 기록(PORT-MIS), {rr.label}, 체류 {rr.dwellHours.toLocaleString('ko-KR')}시간</div>
      <p className="small" style={{ marginTop: 4 }}>{rr.hidden}. 실제 배에는 채권, 연체, 경보를 만들지 않습니다. 아래는 모두 합성 거래입니다.</p>
      <p className="small sub" style={{ marginTop: 2 }}>출처: {rr.source}</p>
    </div>
  );
}

function useSend() {
  const { txToast, bump } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const run = async (id: string, title: string, fn: () => Promise<{ ok: true; tx?: string } | { ok: false; error: ApiError }>) => {
    setBusy(id); setErr(null);
    const r = await fn();
    setBusy(null);
    const t: TxResult = r.ok ? { ok: true, tx: r.tx ?? '' } : { ok: false, error: r.error };
    txToast(r.ok ? title : `${title} 거절`, t);
    if (!r.ok) setErr(r.error); else bump();
  };
  return { busy, err, run };
}

/** 기항 줄: 입항 서명 자리, 입항 때 미결 연체(경보), 출항 시각과 출항 서명. 운영자는 합성 공개 기록을 넣는다(시연) */
function Calls({ v, calls }: { v: VesselS3; calls: PortCallX[] }) {
  const { api, roleId, role } = useSession();
  const { busy, err, run } = useSend();
  const x = extraOf(api, roleId);
  const signer = role?.kind === 'operator' || role?.kind === 'attestor';
  const slot = role?.attestorIndex;
  const shown = calls.filter((c) => c.confirmed || (signer && c.publicRecord));
  // 출항 서명 단추는 가장 최근 확정 기항에만 둔다(지난 기항은 기록으로만 보인다)
  const lastConfirmed = Math.max(0, ...calls.filter((c) => c.confirmed).map((c) => c.arrival));
  return (
    <>
      {shown.length > 0 && (
        <ul className="list small" style={{ marginTop: 8 }} data-testid="calls">
          {shown.map((c) => {
            const pubDep = c.publicRecord?.departure ?? null;
            const dv = c.departureVotes ?? [];
            const canSignDep = signer && c.confirmed && c.arrival === lastConfirmed && pubDep && !c.departureConfirmed && slot !== undefined && !dv.includes(slot);
            return (
              <li key={c.arrival} style={{ padding: '6px 0' }} data-testid="call-row" data-arrival={c.arrival}>
                <div>
                  {chainTime(c.arrival)} 입항{c.publicRecord?.berth ? `, ${c.publicRecord.berth}` : ''}, {c.confirmed ? `서명 자리 ${c.votes.join(', ')}` : <span className="chip warn">입항 서명 대기</span>}
                  {c.publicRecord ? `, ${c.publicRecord.source}` : ''}
                </div>
                {(c.overdueAtArrival ?? 0) > 0 && (
                  <div data-testid="call-alert"><span className="chip bad">입항 경보</span> 입항 때 미결 연체 {c.overdueAtArrival}건, 미상환 원금 {usd(c.outstandingAtArrival)}</div>
                )}
                <div className="sub">
                  {c.departureConfirmed ? <>출항 {chainTime(c.departure ?? pubDep)} 확정(서명 자리 {dv.join(', ')})</>
                    : dv.length ? <>출항 {chainTime(c.departure ?? pubDep)}, 서명 자리 {dv.join(', ')}, 자리 0 포함 두 자리면 확정</>
                    : pubDep ? <>공개 기록 출항 {chainTime(pubDep)}, 출항 서명 없음</> : c.confirmed ? '공개 기록에 출항 시각 없음(정박 중이거나 아직 안 들어옴)' : ''}
                </div>
                {signer && (
                  <div className="row" style={{ gap: 6, marginTop: 4 }}>
                    {!c.confirmed && <Link href="/a/vessels" className="btn secondary small">입항 서명하러 가기</Link>}
                    {canSignDep && (
                      <button type="button" className="btn route small" disabled={!!busy} data-testid="attest-departure"
                        onClick={() => run('dep' + c.arrival, `출항 서명(자리 ${slot})`, () => x.attestDeparture(v.key, { arrival: c.arrival }))}>
                        {busy === 'dep' + c.arrival && <Spinner />}출항 서명(자리 {slot})
                      </button>
                    )}
                    {role?.kind === 'operator' && c.confirmed && c.arrival === lastConfirmed && !pubDep && (
                      <button type="button" className="btn secondary small" disabled={!!busy} data-testid="add-departure"
                        onClick={() => run('pd' + c.arrival, '합성 출항 시각 넣기', () => x.addPublicCall(v.key, { kind: 'departure', arrival: c.arrival }))}>
                        합성 출항 시각 넣기(시연)
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {role?.kind === 'operator' && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="btn secondary small" disabled={!!busy} data-testid="add-public-call"
            onClick={() => run('pa', '합성 공개 입항 기록', () => x.addPublicCall(v.key, { kind: 'arrival' }))}>
            {busy === 'pa' && <Spinner />}합성 입항 기록 한 줄 넣기(시연)
          </button>
          <p className="small sub" style={{ marginTop: 4 }}>시연용 합성 행입니다(1시간 전 입항, 체인 밖). 넣은 뒤 운영자(자리 0)와 심사 담당 한 사람이 입항에 서명하면 확정됩니다. 출항은 자리 0을 포함한 두 자리가 공개 기록의 출항 시각과 맞춰 서명합니다.</p>
        </div>
      )}
      <ErrorBox error={err} title="거절" />
    </>
  );
}

