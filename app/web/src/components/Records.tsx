// 체인 밖 기록 화면 조각: 점수 이력(B-007), 배의 당사자와 기항 줄 출처(B-051, B-034), 채무자 고객확인(A-041),
// 채권의 세 상태(A-127: 입금 미확인 · 만기 경과 · 등록 연체정보), 감액 종결 업체 동의(B-088). 프로그램은 이 칸을 읽지 않는다.
import { Fragment, useEffect, useState } from 'react';
import { Link } from 'wouter';
import {
  ACCOUNT_CONSENT_MISSING, CASE_NOS, DEBTOR_CASES, FIVE_KEYS, FIVE_LABEL, SANCTIONS_LABEL,
  type CaseNo, type DebtorCase, type DebtorKyc, type FiveNames, type GroupBasis, type KycSanctions, type ScorePoint,
} from '@shared/records';
import type { ApiError, NoteX, RoleKind } from '../api/types';
import { recordsOf } from '../api/records';
import { chainTime, short, usd } from '../lib/format';
import { useData, useSession } from '../lib/session';
import { isUnpaid, UNPAID_TITLE } from './DemoParts';
import { ErrorBox, Panel, Spinner, Tag } from './ui';

/** 입금 미확인은 그 채권의 업체와 매입 금융회사 쪽(관리자·운영자·심사 담당)만 본다. 공개·투자자 화면에는 체인 상태(연체 표시)만 */
export function seesUnpaid(kind: RoleKind | undefined, mine: boolean): boolean {
  return mine || kind === 'admin' || kind === 'operator' || kind === 'attestor';
}

function useRec() {
  const { api, roleId, txToast, bump } = useSession();
  const rec = recordsOf(api, roleId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const send = async (title: string, fn: () => Promise<{ ok: true; tx: string } | { ok: false; error: ApiError }>) => {
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    txToast(title, r.ok ? { ok: true, tx: '' } : { ok: false, error: r.error });
    if (!r.ok) setErr(r.error); else bump();
    return r.ok;
  };
  return { rec, busy, err, send, roleId };
}

// ───────── 점수 이력 ─────────
function StepChart({ points, label }: { points: ScorePoint[]; label: string }) {
  const W = 320, H = 96, pad = 22;
  const t0 = points[0].ts, t1 = Math.max(points[points.length - 1].ts, t0 + 1);
  const lo = Math.max(0, Math.min(...points.map((p) => p.score)) - 60), hi = Math.min(1000, Math.max(...points.map((p) => p.score)) + 60);
  const x = (t: number) => pad + ((t - t0) / (t1 - t0)) * (W - pad - 8);
  const y = (s: number) => 6 + (1 - (s - lo) / Math.max(1, hi - lo)) * (H - 20);
  let d = `M ${x(points[0].ts)} ${y(points[0].score)}`;
  for (let i = 1; i < points.length; i++) d += ` H ${x(points[i].ts)} V ${y(points[i].score)}`;
  const bands = [300, 500, 700].filter((b) => b > lo && b < hi);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 420, height: 'auto' }} role="img"
      aria-label={`${label}: ${points.map((p) => `${p.score}점`).join(', ')}`} data-testid="score-chart">
      {bands.map((b) => (
        <g key={b}>
          <line x1={pad} x2={W - 8} y1={y(b)} y2={y(b)} stroke="var(--line)" strokeDasharray="3 3" />
          <text x={2} y={y(b) + 3} fontSize="9" style={{ fill: 'var(--sub)' }}>{b}</text>
        </g>
      ))}
      <path d={d} fill="none" stroke="var(--ink)" strokeWidth="2" />
      {points.map((p, i) => <circle key={i} cx={x(p.ts)} cy={y(p.score)} r="3" fill={`var(--g-${p.grade.toLowerCase()})`} />)}
    </svg>
  );
}

export function ScoreHistoryPanel({ kind, k }: { kind: 'vessel' | 'debtor'; k: string }) {
  const { roleId } = useSession();
  const { data, error } = useData((a) => recordsOf(a, roleId).scoreHistory(kind, k), [kind, k, roleId]);
  const pts = data?.points ?? [];
  return (
    <Panel title={<>점수 이력 <Tag kind="offchain" /></>} meta="체인 계정에는 지금 점수만 있습니다. 거래가 들어간 뒤 점수가 바뀌었으면 앱 서버가 남깁니다" id="score-history">
      <ErrorBox error={error} />
      {pts.length === 0 ? <p className="small sub">아직 기록이 없습니다.</p> : (
        <div data-testid="score-history">
          {pts.length > 1 && <StepChart points={pts} label={kind === 'vessel' ? '배 점수 이력' : '채무자 점수 이력'} />}
          <ol className="list small" style={{ marginTop: 6 }}>
            {[...pts].reverse().slice(0, 8).map((p, i) => (
              <li key={i} style={{ padding: '3px 0' }} data-testid="score-point" data-score={p.score}>
                <b className="num">{p.score}점</b> {p.grade}등급 · {chainTime(p.ts)} · {p.label}{p.tx ? <> · 거래 <span className="mono">{short(p.tx, 6, 4)}</span></> : ''}
              </li>
            ))}
          </ol>
          {pts.length > 8 && <p className="small sub">최근 8개만 보입니다(모두 {pts.length}개).</p>}
          <p className="small sub" style={{ marginTop: 4 }}>{data?.method}</p>
        </div>
      )}
    </Panel>
  );
}

// ───────── 배: 당사자와 기항 줄 ─────────
export const AGENT_RULE = '대리점은 채무자가 아닙니다. 대리점이 같다는 것만으로 채권 열람·경보·한도 변경을 하지 않습니다.';

export function VesselRecordsPanel({ vkey }: { vkey: string }) {
  const { roleId } = useSession();
  const { data, error } = useData((a) => recordsOf(a, roleId).vessel(vkey), [vkey, roleId]);
  if (error && !data) return <Panel title="당사자와 기항 줄"><ErrorBox error={error} /></Panel>;
  if (!data) return null;
  const p = data.parties;
  return (
    <div className="grid-2">
      <Panel title={<>이 배의 당사자 <Tag kind="synthetic" /></>} meta="세 이름은 서로 다른 회사일 수 있습니다" id="vessel-parties">
        <dl className="kv" data-testid="vessel-parties">
          <dt>신고 대리점</dt><dd data-testid="party-agent">{p.agent} <span className="small sub">(채무자 아님)</span></dd>
          <dt>선주</dt><dd data-testid="party-owner">{p.owner}</dd>
          <dt>관리회사</dt><dd>{p.manager ?? <span className="sub">확정된 그룹 없음</span>}</dd>
          <dt>계약 채무자</dt>
          <dd data-testid="party-debtors">
            {p.debtors.length === 0 ? <span className="sub">이 배의 송장이 없습니다</span>
              : p.debtors.map((d, i) => <span key={d.key}>{i ? ', ' : ''}<Link href={`/p/debtors/${d.key}`}>{d.name}</Link></span>)}
            <span className="small sub"> · 송장의 발주 회사</span>
          </dd>
        </dl>
        <p className="small" style={{ marginTop: 8 }} data-testid="agent-rule">{AGENT_RULE}</p>
      </Panel>
      <Panel title={<>기항 줄 대조 <Tag kind="offchain" /></>} meta="줄마다 출처 · 기준 시각 · 선박 식별자 · 맞춘 결과" id="call-match">
        {data.calls.length === 0 ? <p className="small sub">기항 줄이 없습니다.</p> : (
          <ul className="list small" data-testid="call-match">
            {data.calls.map((c) => (
              <li key={c.arrival} style={{ padding: '6px 0' }} data-testid="call-line" data-matched={c.matched ? '1' : '0'}>
                <div>{chainTime(c.arrival)} 입항 · {c.matched ? <span className="chip ok">맞춤</span> : <span className="chip warn">못 맞춤</span>}</div>
                <div className="sub">출처: {c.source} · 기준 시각 {chainTime(c.asOf)}</div>
                <div className="sub">식별자: {c.idType} <span className="mono">{c.idValue}</span>{c.agent ? <> · 신고 대리점 {c.agent}(채무자 아님)</> : ''}</div>
                <div data-testid="call-reason">{c.reason}</div>
              </li>
            ))}
          </ul>
        )}
        <p className="small sub" style={{ marginTop: 6 }}>공개 기록 줄은 합성입니다. 맞추는 일은 운영자(자리 0)가 공개 기록을 보고 서명하는 것입니다.</p>
      </Panel>
    </div>
  );
}

// ───────── 채무자: 고객확인과 계약 채무자인 배 ─────────
const today = () => new Date().toISOString().slice(0, 10);

export function KycView({ kyc }: { kyc: DebtorKyc | null }) {
  if (!kyc) return <p data-testid="kyc-none"><span className="chip warn">고객확인 기록 없음</span> <span className="small sub">매입 전에 매입 금융회사가 한 번 확인합니다. 화면은 표시만 하고 막지 않습니다.</span></p>;
  if (kyc.limited) return <p data-testid="kyc-limited"><span className="chip ok">고객확인 있음</span> <span className="small sub">{kyc.checkedOn} · 자료와 제재 대조 결과는 매입 금융회사 쪽만 봅니다.</span></p>;
  return (
    <dl className="kv" data-testid="kyc-record">
      <dt>확인 날짜</dt><dd>{kyc.checkedOn}</dd>
      <dt>자료</dt><dd>{kyc.material}</dd>
      <dt>제재 대조</dt><dd>{kyc.sanctions === 'clear' ? <span className="chip ok">{SANCTIONS_LABEL.clear}</span> : kyc.sanctions === 'hit' ? <span className="chip bad">{SANCTIONS_LABEL.hit}</span> : <span className="chip warn">{SANCTIONS_LABEL.unchecked}</span>}</dd>
      <dt>확인자</dt><dd>{kyc.byLabel ?? kyc.by}</dd>
      {kyc.memo && <><dt>메모</dt><dd>{kyc.memo}</dd></>}
    </dl>
  );
}

function KycForm({ dkey, onDone }: { dkey: string; onDone: () => void }) {
  const { rec, busy, err, send } = useRec();
  const [material, setMaterial] = useState('국외기업 신용조사 보고서(합성 견본)');
  const [sanctions, setSanctions] = useState<KycSanctions>('clear');
  const [checkedOn, setCheckedOn] = useState(today());
  return (
    <form className="stack" style={{ marginTop: 10, gap: 8 }} data-testid="kyc-form"
      onSubmit={async (e) => { e.preventDefault(); if (await send('고객확인 기록', () => rec.saveKyc(dkey, { material, sanctions, checkedOn }))) onDone(); }}>
      <label className="small">확인 날짜 <input className="input" type="date" value={checkedOn} onChange={(e) => setCheckedOn(e.target.value)} /></label>
      <label className="small">자료 이름 <input className="input" name="material" value={material} onChange={(e) => setMaterial(e.target.value)} /></label>
      <label className="small">제재 대조 결과{' '}
        <select className="input" name="sanctions" value={sanctions} onChange={(e) => setSanctions(e.target.value as KycSanctions)}>
          {(['clear', 'hit', 'unchecked'] as const).map((s) => <option key={s} value={s}>{SANCTIONS_LABEL[s]}</option>)}
        </select>
      </label>
      <div><button type="submit" className="btn route small" disabled={busy} data-testid="kyc-save">{busy && <Spinner />}고객확인 적기</button></div>
      <ErrorBox error={err} title="거절" />
    </form>
  );
}

export function DebtorRecordsPanel({ dkey }: { dkey: string }) {
  const { roleId, role } = useSession();
  const { data, error, reload } = useData((a) => recordsOf(a, roleId).debtor(dkey), [dkey, roleId]);
  const [edit, setEdit] = useState(false);
  return (
    <div className="grid-2">
      <Panel title={<>고객확인 <Tag kind="offchain" /></>} meta="채무자당 한 번. 매입 금융회사가 적습니다" id="debtor-kyc">
        <ErrorBox error={error} />
        {data && <KycView kyc={data.kyc} />}
        {role?.kind === 'admin' && (edit ? <KycForm dkey={dkey} onDone={() => { setEdit(false); reload(); }} />
          : <button type="button" className="btn secondary small" style={{ marginTop: 8 }} onClick={() => setEdit(true)} data-testid="kyc-edit">{data?.kyc ? '다시 적기' : '고객확인 적기'}</button>)}
        <p className="small sub" style={{ marginTop: 8 }}>체인 밖 기록입니다. 프로그램은 고객확인을 보지 않습니다.</p>
        {(role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor') && <GroupBasisBox dkey={dkey} basis={data?.groupBasis ?? null} onDone={reload} />}
        {(role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor') && <DebtorCaseBox dkey={dkey} kase={data?.debtorCase ?? null} onDone={reload} />}
      </Panel>
      <Panel title={<>이 회사가 계약 채무자인 배 <Tag kind="synthetic" /></>} meta="송장의 발주 회사 기준. 신고 대리점·선주와 나눕니다" id="debtor-vessels">
        {(data?.vessels ?? []).length === 0 ? <p className="small sub">아직 없습니다.</p> : (
          <ul className="list small" data-testid="debtor-vessels">
            {data!.vessels.map((v) => (
              <li key={v.key} style={{ padding: '4px 0' }}>
                <Link href={`/p/vessels/${v.key}`}>{v.name}</Link> · 신고 대리점 {v.agent} · 선주 {v.owner}
              </li>
            ))}
          </ul>
        )}
        <p className="small" style={{ marginTop: 8 }}>{AGENT_RULE}</p>
      </Panel>
    </div>
  );
}

/** 매입 금융회사 쪽 표시용: 이 채무자에 고객확인이 있나(막지 않는다) */
export function KycFlag({ debtorKey }: { debtorKey: string | null | undefined }) {
  const { roleId, role } = useSession();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data } = useData((a) => (staff && debtorKey ? recordsOf(a, roleId).kycAll() : Promise.resolve(null)), [roleId, debtorKey, staff]);
  if (!staff || !debtorKey || !data) return null;
  const k = data.find((x) => x.debtorKey === debtorKey);
  if (!k) return <span className="chip warn" data-kyc="none" title="매입 금융회사의 고객확인 기록이 없습니다. 막지는 않습니다">고객확인 없음</span>;
  if (k.sanctions === 'hit') return <span className="chip bad" data-kyc="hit">제재 명단</span>;
  return <span className="chip plain" data-kyc="ok" title={`${k.checkedOn} · ${k.material}`}>고객확인 {k.checkedOn}</span>;
}

// ───────── 채권: 세 상태와 감액 종결 동의 ─────────
export function NoteStates({ n, mine, now }: { n: NoteX; mine: boolean; now: number }) {
  const { role } = useSession();
  const { rec, busy, err, send, roleId } = useRec();
  const party = mine || role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data: cv, reload } = useData((a) => (party ? recordsOf(a, roleId).credit(n.fp) : Promise.resolve(null)), [n.fp, roleId, party, n.status, n.repaid.usd]);
  const [bureau, setBureau] = useState('');
  const [notified, setNotified] = useState(false);
  const [objection, setObjection] = useState(false);
  const showUnpaid = seesUnpaid(role?.kind, mine);
  const unpaid = isUnpaid(n, now);
  const pastDue = now > n.dueTs;
  return (
    <Panel title="상태 세 가지" meta="입금 미확인 · 만기 경과 · 등록 연체정보는 서로 다른 일입니다" id="note-states">
      <dl className="kv" data-testid="note-states">
        <dt>입금 미확인</dt>
        <dd data-testid="state-unpaid">
          {!showUnpaid ? <span className="sub">업체와 매입 금융회사 쪽만 봅니다</span>
            : unpaid ? <><span className="chip warn" data-unpaid title={UNPAID_TITLE}>입금 미확인</span> <span className="small sub">지정 계좌에 맞는 입금이 없습니다. 다른 계좌 수금·상계는 조사하지 않습니다.</span></>
            : <span className="sub">{pastDue ? '해당 없음' : '만기 전'}</span>}
        </dd>
        <dt>만기 경과</dt>
        <dd data-testid="state-overdue">
          {n.status === 'overdue' ? <><span className="chip overdue">연체 표시 <Tag kind="chain" /></span> <span className="small sub">프로그램의 표시입니다. 이 채권을 산 매입 금융회사가 봅니다.</span></>
            : pastDue && (n.status === 'registered' || n.status === 'advanced') ? <span className="small">만기는 지났고 아직 연체 표시 전입니다(유예 기간이 지나면 표시).</span>
            : <span className="sub">해당 없음</span>}
        </dd>
        <dt>등록 연체정보 <Tag kind="offchain" /></dt>
        <dd data-testid="state-credit">
          {!party ? <span className="sub">업체와 매입 금융회사 쪽만 봅니다</span> : cv?.record ? <><span className="chip bad">외부 등록함</span> <span className="small">{chainTime(cv.record.ts)} · {cv.record.bureau}</span></>
            : <span className="small sub">등록 안 함{cv && !cv.eligible ? ` · ${cv.reasons.join(' · ')}` : ''}</span>}
        </dd>
      </dl>
      <p className="small sub" style={{ marginTop: 6 }}>
        등록 연체정보는 만기 뒤 90일, 증빙, 사전 통지, 이의 기간 끝, 분쟁 없음이 모두 맞을 때 업체가 신용정보 조회회사에 직접 등록합니다. 항적은 등록하지 않고 적어 두기만 합니다.
      </p>
      {mine && cv?.eligible && !cv.record && (
        <form className="stack" style={{ gap: 6, marginTop: 8 }} data-testid="credit-form"
          onSubmit={async (e) => { e.preventDefault(); if (await send('등록 연체정보 기록', () => rec.saveCredit(n.fp, { bureau, notified, objectionClosed: objection }))) reload(); }}>
          <label className="small"><input type="checkbox" checked={notified} onChange={(e) => setNotified(e.target.checked)} /> 사전 통지를 보냈습니다</label>
          <label className="small"><input type="checkbox" checked={objection} onChange={(e) => setObjection(e.target.checked)} /> 이의 기간이 끝났습니다</label>
          <label className="small">등록한 조회회사 <input className="input" value={bureau} onChange={(e) => setBureau(e.target.value)} placeholder="예: 신용정보 조회회사(합성)" /></label>
          <div><button type="submit" className="btn secondary small" disabled={busy}>{busy && <Spinner />}외부 등록 사실 적기</button></div>
        </form>
      )}
      <ErrorBox error={err} title="거절" />
    </Panel>
  );
}

/** 감액 종결 업체 동의(체인 밖 운영 규칙). 업체는 여기서 동의하고, 매입 금융회사는 동의 해시를 본다 */
export function ShortConsentPanel({ n, mine }: { n: NoteX; mine: boolean }) {
  const { role } = useSession();
  const { rec, busy, err, send, roleId } = useRec();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const openAdv = n.advance.usd > 0 && (n.status === 'advanced' || n.status === 'overdue');
  const { data: c, reload } = useData((a) => ((mine || staff) && openAdv ? recordsOf(a, roleId).consent(n.fp) : Promise.resolve(null)), [n.fp, roleId, mine, staff, openAdv, n.repaid.usd]);
  const [memo, setMemo] = useState('');
  if (!(mine || staff) || !openAdv || (n.repaid.usd <= 0 && !c)) return null;
  return (
    <Panel title={<>감액 종결 동의 <Tag kind="offchain" /> <Tag kind="design">업체 서명 명령은 설계</Tag></>} meta="받은 돈으로 채권을 닫는 일은 업체의 서면 동의가 있을 때만 합니다(운영 규칙)" id="short-consent">
      {c ? (
        <div data-testid="consent-record">
          <p>{c.valid ? <span className="chip ok">업체 동의 있음</span> : <span className="chip warn">동의 뒤 받은 돈이 바뀜 · 다시 동의 필요</span>}{' '}
            <span className="small">{chainTime(c.ts)} · 동의한 받은 돈 {usd(c.repaid)} / 액면 {usd(c.face)}</span></p>
          <p className="small sub">동의서 해시 <span className="mono" data-testid="consent-hash">{short(c.sha256, 10, 6)}</span></p>
        </div>
      ) : <p className="small" data-testid="consent-none"><span className="chip warn">업체 동의 없음</span> 매입 금융회사의 감액 종결 단추가 막혀 있습니다.</p>}
      {mine && (!c || !c.valid) && (
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          <p className="small">지금 받은 돈 {usd(n.repaid)}으로 이 채권을 닫는 데 동의합니다. 남은 {usd(n.face.usd - n.repaid.usd)}은 받지 않은 채로 닫힙니다.</p>
          <input className="input" placeholder="메모(선택)" value={memo} onChange={(e) => setMemo(e.target.value)} aria-label="동의 메모" />
          <div><button type="button" className="btn secondary small" disabled={busy} data-testid="give-consent"
            onClick={async () => { if (await send('감액 종결 동의', () => rec.giveConsent(n.fp, { memo }))) reload(); }}>{busy && <Spinner />}감액 종결에 동의</button></div>
        </div>
      )}
      <p className="small sub" style={{ marginTop: 6 }}>프로그램의 감액 종결은 이 동의를 확인하지 않습니다. 화면이 막는 운영 규칙입니다.</p>
      <ErrorBox error={err} title="거절" />
    </Panel>
  );
}

// ───────── 채무자 그룹 근거(A-010) ─────────
function GroupBasisBox({ dkey, basis, onDone }: { dkey: string; basis: GroupBasis | null; onDone: () => void }) {
  const { rec, busy, err, send } = useRec();
  const [edit, setEdit] = useState(false);
  const [material, setMaterial] = useState('그룹 관계 확인서(합성)');
  const [dated, setDated] = useState(today());
  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 10 }} data-testid="group-basis">
      <div className="small"><b>그룹 근거</b> <Tag kind="offchain" /> <span className="sub">같은 그룹으로 묶은 근거 서류</span></div>
      {basis ? (
        <p className="small" data-testid="group-basis-record">{basis.material} · {basis.dated} · 확인 {basis.byLabel ?? basis.by}</p>
      ) : <p className="small" data-testid="group-basis-none"><span className="chip warn">근거 기록 없음</span></p>}
      {edit ? (
        <form className="stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await send('그룹 근거 기록', () => rec.saveGroupBasis(dkey, { material, dated }))) { setEdit(false); onDone(); } }}>
          <label className="small">근거 서류 이름 <input className="input" name="basis-material" value={material} onChange={(e) => setMaterial(e.target.value)} /></label>
          <label className="small">서류 날짜 <input className="input" type="date" value={dated} onChange={(e) => setDated(e.target.value)} /></label>
          <div><button type="submit" className="btn route small" disabled={busy} data-testid="group-basis-save">{busy && <Spinner />}근거 적기</button></div>
        </form>
      ) : <button type="button" className="btn secondary small" onClick={() => setEdit(true)} data-testid="group-basis-edit">{basis ? '근거 다시 적기' : '근거 적기'}</button>}
      <ErrorBox error={err} title="거절" />
    </div>
  );
}

// ───────── 채무자 여섯 경우(A-104) ─────────
function DebtorCaseBox({ dkey, kase, onDone }: { dkey: string; kase: DebtorCase | null; onDone: () => void }) {
  const { rec, busy, err, send } = useRec();
  const [edit, setEdit] = useState(false);
  const [no, setNo] = useState<CaseNo>(kase?.kase ?? 1);
  const [basis, setBasis] = useState('발주서·송장의 명의(합성)');
  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 10 }} data-testid="debtor-case">
      <div className="small"><b>돈을 내는 쪽(여섯 경우)</b> <Tag kind="offchain" /> <span className="sub">회수 수단·한도가 달라집니다</span></div>
      {kase ? (
        <p className="small" data-testid="debtor-case-record" data-case={kase.kase}>{DEBTOR_CASES[kase.kase].name} · {DEBTOR_CASES[kase.kase].recovery}<br /><span className="sub">근거 {kase.basis} · {kase.byLabel ?? kase.by}</span></p>
      ) : <p className="small" data-testid="debtor-case-none"><span className="chip plain">미분류</span></p>}
      {edit ? (
        <form className="stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await send('채무자 분류', () => rec.saveDebtorCase(dkey, { kase: no, basis }))) { setEdit(false); onDone(); } }}>
          <label className="small">경우 <select className="input" name="debtor-case" value={no} onChange={(e) => setNo(Number(e.target.value) as CaseNo)}>
            {CASE_NOS.map((k) => <option key={k} value={k}>{DEBTOR_CASES[k].name}</option>)}
          </select></label>
          <label className="small">무엇을 보고 나눴나 <input className="input" name="debtor-case-basis" value={basis} onChange={(e) => setBasis(e.target.value)} /></label>
          <div><button type="submit" className="btn route small" disabled={busy} data-testid="debtor-case-save">{busy && <Spinner />}분류 적기</button></div>
        </form>
      ) : <button type="button" className="btn secondary small" onClick={() => setEdit(true)} data-testid="debtor-case-edit">{kase ? '다시 나누기' : '나누기'}</button>}
      <ErrorBox error={err} title="거절" />
    </div>
  );
}

/** 채무자 목록의 경우 칸과 거르기(매입 금융회사 쪽만, 체인 밖) */
export function useDebtorCases(): { staff: boolean; byKey: Map<string, CaseNo> } {
  const { roleId, role } = useSession();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data } = useData((a) => (staff ? recordsOf(a, roleId).debtorCases() : Promise.resolve([])), [roleId, staff]);
  return { staff, byKey: new Map((data ?? []).map((x) => [x.debtorKey, x.kase] as const)) };
}
export function CaseFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className="input small" style={{ width: 'auto' }} value={value} onChange={(e) => onChange(e.target.value)} data-testid="case-filter" aria-label="돈을 내는 쪽으로 거르기">
      <option value="">모든 경우</option>
      {CASE_NOS.map((k) => <option key={k} value={k}>{DEBTOR_CASES[k].name}</option>)}
      <option value="none">미분류</option>
    </select>
  );
}

// ───────── 수납 계좌 조회 동의(A-047) ─────────
export function AccountConsentPanel() {
  const { role } = useSession();
  const { rec, busy, err, send, roleId } = useRec();
  const { data, reload } = useData((a) => recordsOf(a, roleId).accountConsents(), [roleId]);
  const [edit, setEdit] = useState(false);
  const [scope, setScope] = useState('수납 계좌 1개, 관문 2 매입 건의 입금 내역(합성)');
  const [dated, setDated] = useState(today());
  if (role?.kind !== 'supplier') return null;
  const mine = data?.[0];
  return (
    <Panel title={<>수납 계좌 조회 동의 <Tag kind="offchain" /></>} meta="둘째 길(업체 계좌로 받아 대조)을 쓰는 건만" id="account-consent">
      <div data-testid="account-consent">
        {mine ? <p className="small" data-testid="account-consent-record"><span className="chip ok">동의 기록 있음</span> {mine.dated} · {mine.scope}</p>
          : <p className="small" data-testid="account-consent-none"><span className="chip warn">동의 기록 없음</span> 매입 금융회사가 은행 내역으로 상환을 넣을 때 경고가 뜹니다.</p>}
        {edit ? (
          <form className="stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await send('수납 계좌 조회 동의', () => rec.saveAccountConsent({ scope, dated }))) { setEdit(false); reload(); } }}>
            <label className="small">조회 범위 <input className="input" name="acct-scope" value={scope} onChange={(e) => setScope(e.target.value)} /></label>
            <label className="small">동의한 날 <input className="input" type="date" value={dated} onChange={(e) => setDated(e.target.value)} /></label>
            <div><button type="submit" className="btn route small" disabled={busy} data-testid="account-consent-save">{busy && <Spinner />}동의 적기</button></div>
          </form>
        ) : <button type="button" className="btn secondary small" style={{ marginTop: 6 }} onClick={() => setEdit(true)} data-testid="account-consent-edit">{mine ? '다시 적기' : '동의 적기'}</button>}
        <p className="small sub" style={{ marginTop: 8 }}>체인 밖 기록입니다. 프로그램은 이 동의를 보지 않습니다. 싫으면 첫째 길(지급처 변경)이나 관문 1만 씁니다.</p>
        <ErrorBox error={err} title="거절" />
      </div>
    </Panel>
  );
}
/** 은행 대조 화면: 고른 줄의 업체 가운데 조회 동의 기록이 없는 곳(막지 않고 경고) */
export function AccountConsentWarning({ suppliers }: { suppliers: { pubkey: string; label?: string }[] }) {
  const { roleId } = useSession();
  const { data } = useData((a) => recordsOf(a, roleId).accountConsents().catch(() => null), [roleId]);
  if (!data) return null;
  const have = new Set(data.map((x) => x.supplier));
  const missing = suppliers.filter((x, i) => !have.has(x.pubkey) && suppliers.findIndex((y) => y.pubkey === x.pubkey) === i);
  if (!missing.length) return null;
  return (
    <div className="callout warn" data-testid="account-consent-warn">
      <div className="t">수납 계좌 조회 동의 기록 없음: {missing.map((x) => x.label ?? short(x.pubkey)).join(', ')}</div>
      <p className="small" style={{ marginTop: 4 }}>{ACCOUNT_CONSENT_MISSING}</p>
    </div>
  );
}

// ───────── 송장 판본 장부(A-059) ─────────
export function InvoiceVersionsPanel({ n, mine }: { n: NoteX; mine: boolean }) {
  const { roleId, role } = useSession();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data } = useData((a) => (mine || staff ? recordsOf(a, roleId).invoiceVersions(n.fp) : Promise.resolve(null)), [n.fp, roleId, mine, staff, n.status]);
  if (!data || data.versions.length === 0) return null;
  return (
    <Panel title={<>송장 판본 <Tag kind="offchain" /></>} meta={`송장번호 ${data.invoiceNo || '-'} · ${data.versions.length}판`} id="invoice-versions">
      <ol className="list small" data-testid="invoice-versions" style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
        {data.versions.map((v) => (
          <li key={v.fp} data-version={v.no} data-current={v.current ? '1' : '0'} style={{ padding: '6px 0', borderTop: v.no > 1 ? '1px solid var(--line)' : undefined }}>
            <div><b>{v.no}판</b> {v.current && <span className="chip ok">현재</span>} <span className="mono">{v.fp === n.fp ? short(v.fp, 6, 4) : <Link href={`/notes/${v.fp}`}>{short(v.fp, 6, 4)}</Link>}</span> · {v.reason}</div>
            <div className="sub">상태 {v.status}{v.closedWhy ? ` · ${v.closedWhy}${v.closedTs ? ` ${chainTime(v.closedTs)}` : ''}` : ''}</div>
            <div className="sub">송장 해시 <span className="mono">{v.prevSha ? short(v.prevSha, 6, 4) : '-'}</span> → {v.invoiceSha ? <span className="mono">{short(v.invoiceSha, 6, 4)}</span> : '송장 파일 없음'}</div>
          </li>
        ))}
      </ol>
      <p className="small sub" style={{ marginTop: 8 }}>{data.note}</p>
    </Panel>
  );
}

// ───────── 채권의 다섯 이름(G-044) ─────────
export function NotePartiesPanel({ n, mine }: { n: NoteX; mine: boolean }) {
  const { role } = useSession();
  const { rec, busy, err, send, roleId } = useRec();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data, reload } = useData((a) => (mine || staff ? recordsOf(a, roleId).parties(n.fp) : Promise.resolve(null)), [n.fp, roleId, mine, staff]);
  const [edit, setEdit] = useState<FiveNames | null>(null);
  if (!(mine || staff) || !data) return null;
  const canEdit = mine || role?.kind === 'admin';
  return (
    <Panel title={<>다섯 이름 <Tag kind="offchain" /></>} meta="선박 소유자 · 발주 법인 · 계약상 채무자 · 송장 받은 회사 · 돈 보낸 회사는 서로 다를 수 있습니다" id="note-parties">
      {edit ? (
        <form className="stack" style={{ gap: 6 }} data-testid="parties-form"
          onSubmit={async (e) => { e.preventDefault(); if (await send('다섯 이름 기록', () => rec.saveParties(n.fp, edit))) { setEdit(null); reload(); } }}>
          {FIVE_KEYS.map((k) => (
            <label key={k} className="small">{FIVE_LABEL[k]} <input className="input" name={`party-${k}`} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></label>
          ))}
          <div className="row" style={{ gap: 6 }}>
            <button type="submit" className="btn route small" disabled={busy} data-testid="parties-save">{busy && <Spinner />}적기</button>
            <button type="button" className="btn ghost small" onClick={() => setEdit(null)}>그만두기</button>
          </div>
        </form>
      ) : (
        <>
          <dl className="kv" data-testid="note-parties">
            {FIVE_KEYS.map((k) => <Fragment key={k}><dt>{FIVE_LABEL[k]}</dt><dd data-party={k}>{data.names[k] || <span className="sub">미확인</span>}</dd></Fragment>)}
          </dl>
          {data.payingAgent && <p className="small" style={{ marginTop: 6 }} data-testid="paying-agent"><span className="chip warn">지급 대리인 확인</span> 돈 보낸 회사가 계약상 채무자와 다릅니다. 은행 반영 전에 지급 대리 관계를 확인하세요.</p>}
          <p className="small sub" style={{ marginTop: 6 }}>{data.saved ? `${chainTime(data.ts)}에 적음.` : '아직 적지 않아 송장 칸에서 채운 값입니다(선박 소유자는 합성).'} 프로그램은 이 칸을 읽지 않습니다.</p>
          {canEdit && <button type="button" className="btn secondary small" onClick={() => setEdit({ ...data.names })} data-testid="parties-edit">다섯 이름 고치기</button>}
        </>
      )}
      <ErrorBox error={err} title="거절" />
    </Panel>
  );
}

// ───────── 선장 이름 지우기(G-047) ─────────
export function MasterNamesPanel({ vkey }: { vkey: string }) {
  const { role } = useSession();
  const { rec, busy, err, send, roleId } = useRec();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const { data, reload } = useData((a) => (staff ? recordsOf(a, roleId).masters(vkey) : Promise.resolve(null)), [vkey, roleId, staff]);
  if (!staff || !data) return null;
  return (
    <Panel title={<>선장 이름 <Tag kind="offchain" /></>} meta="허가서 선장 확인란의 이름과 이 배의 연결" id="master-names">
      <p className="small" data-testid="master-names">
        {data.names.length ? <>허가서 {data.permits}장에 적힌 이름: {data.names.join(', ')}</> : <span className="sub">남은 이름이 없습니다{data.erasedTs ? ` · ${chainTime(data.erasedTs)}에 지움` : ''}</span>}
      </p>
      {role?.kind === 'admin' && data.names.length > 0 && (
        <button type="button" className="btn danger small" disabled={busy} data-testid="master-erase"
          onClick={() => { void send('선장 이름 지우기', () => rec.eraseMasters(vkey)).then((ok) => { if (ok) reload(); }); }}>{busy && <Spinner />}선장 이름 지우기</button>
      )}
      <p className="small sub" style={{ marginTop: 6 }}>지우면 화면과 내보내기에서 이름이 빠집니다. 체인에 남은 선장 키(공개키)는 지울 수 없고 그대로 남습니다.</p>
      <ErrorBox error={err} title="거절" />
    </Panel>
  );
}

// ───────── 측정 세 지표 ─────────
export function MeasuresPanel() {
  const { roleId } = useSession();
  const { data, error } = useData((a) => recordsOf(a, roleId).measures(), [roleId]);
  return (
    <Panel title={<>세 지표 <Tag kind="offchain" /> <Tag kind="synthetic" /></>} meta="둘째 달 등록 · 보완 요청 · 만기까지 대조 끝" id="measures">
      <ErrorBox error={error} />
      {data && (
        <div data-testid="measures">
          <dl className="kv">
            <dt>둘째 달 등록</dt><dd data-m="second">{data.secondMonth.notes}건 <span className="small sub">({data.secondMonth.suppliers.filter((x) => x.secondMonthNotes > 0).length}개 업체 / {data.secondMonth.suppliers.length}개)</span></dd>
            <dt>보완 요청</dt><dd data-m="supplements">{data.supplements.total}건 <span className="small sub">(열림 {data.supplements.open} · 회신 {data.supplements.answered} · 채권 {data.supplements.notes}건)</span></dd>
            <dt>만기까지 대조 끝</dt><dd data-m="verified">{data.verifiedByDue.ratio === null ? <span className="sub">만기가 지난 채권 없음</span> : <>{Math.round(data.verifiedByDue.ratio * 100)}% <span className="small sub">({data.verifiedByDue.verified} / {data.verifiedByDue.due}건)</span></>}</dd>
          </dl>
          <p className="small sub" style={{ marginTop: 6 }}>{data.method}</p>
        </div>
      )}
    </Panel>
  );
}

// ───────── 서류별 발행 · 제시 · 열람(B-038) ─────────
const DOC_NAME: Record<string, string> = { permit: '적재허가서(가린 사본)', receipt: '인수증', po: '발주서', invoice: '송장' };
export function DocTimesPanel({ n }: { n: NoteX }) {
  const { api, roleId, role } = useSession();
  const staff = role?.kind === 'admin' || role?.kind === 'operator' || role?.kind === 'attestor';
  const [views, setViews] = useState<{ role: string; roleLabel?: string; ts: number }[] | null>(null);
  useEffect(() => {
    let alive = true;
    const rec = recordsOf(api, roleId);
    (staff ? rec.markViewed(n.fp).then((r) => (r.ok ? r.views : [])) : rec.views(n.fp)).then((v) => { if (alive) setViews(v); }, () => undefined);
    return () => { alive = false; };
  }, [api, roleId, staff, n.fp]);
  const off = n.offchain as { files?: { kind: string; name: string; ts?: number }[]; permitFields?: { permitDate?: string } } | undefined;
  const files = off?.files ?? [];
  const issued = (k: string) => k === 'permit' ? (off?.permitFields?.permitDate ?? '미확인(허가 일자 칸 비움)')
    : k === 'receipt' ? `${chainTime(n.deliveryTs)}(인도 시각)` : '미확인(서류에 날짜 칸이 없음)';
  const mine = views?.find((v) => v.role === roleId);
  return (
    <Panel title={<>서류 발행 · 제시 · 열람 <Tag kind="offchain" /></>} meta="발행은 서류에 적힌 날짜, 제시는 업체가 올린 시각, 열람은 심사 화면을 처음 연 시각입니다" id="doc-times">
      {files.length === 0 ? <p className="small sub">올라온 서류가 없습니다.</p> : (
        <div className="tbl-wrap">
          <table className="tbl" data-testid="doc-times">
            <thead><tr><th>서류</th><th>발행</th><th>제시</th><th>열람(이 역할)</th></tr></thead>
            <tbody>{files.map((f, i) => (
              <tr key={i} data-doc={f.kind}>
                <td>{DOC_NAME[f.kind] ?? f.kind}</td><td>{issued(f.kind)}</td><td>{f.ts ? chainTime(f.ts) : '미확인'}</td>
                <td data-viewed>{mine ? chainTime(mine.ts) : '아직'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {views && views.length > 0 && <p className="small sub" style={{ marginTop: 6 }}>처음 연 사람: {views.map((v) => `${v.roleLabel ?? v.role} ${chainTime(v.ts)}`).join(' · ')}</p>}
    </Panel>
  );
}
