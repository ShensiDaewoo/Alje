import { useEffect, useRef, useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link } from 'wouter';
import type { ApiError, FileRef, NoteDetail, PermitCheckResult, ReviewChecks, SupplementDoc, VesselX } from '../../api/types';
import { ActionBar } from '../../components/ActionBar';
import { Dialog } from '../../components/Dialog';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Loading, Panel, Spinner, StatusChip, Tag } from '../../components/ui';
import { chainTime, daysLabel, short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { DocTimesPanel } from '../../components/Records';
import { recordsOf } from '../../api/records';
import { CopyCheckChip, EVIDENCE_LABEL, RECIPIENT_LABEL, ReviewStatus, Seats, SupplementList } from '../NoteDetail';
import { useIsMobile } from '../../lib/useIsMobile';
import { SubScreen, Usd } from '../../components/Brief';
import { Icon } from '../../components/icons';
import { VName } from '../../components/NoteList';

type QKey = 'q2' | 'q3' | 'q5' | 'q7' | 'ext';
const REQUIRED: QKey[] = ['q2', 'q3', 'q5', 'q7', 'ext'];
const EMPTY: ReviewChecks = { q2: false, q3: false, q5: false, q7: false, ext: false, notice: false, account: false };
export const SUPP_DOC: Record<SupplementDoc, string> = { permit: '적재허가서', receipt: '인수증', po: '발주서', invoice: '송장', debtor: '발주 회사 칸', other: '그 밖' };

/** 합성선 이름(합성선 S-01)에서 합성 식별자(SYN-S-01)를 만든다. 입력 칸의 예시로만 쓴다 */
const synId = (label?: string) => (label && /^합성선\s*/.test(label) ? label.replace(/^합성선\s*/, 'SYN-') : undefined);

/**
 * 대조 화면: 왼쪽은 가린 허가서 사본, 오른쪽은 업체가 적은 값. 원본 허가번호로 허가 지문을 다시 만들어 맞추고,
 * 일곱 질문을 보고 서명한다. 점검표(⑦·외부 양도 포함)와 보완 요청은 체인 밖 기록이다.
 */
export function Review({ fp }: { fp: string }) {
  const { role, api, txToast, bump, spd } = useSession();
  const { data: n, error } = useData((a) => a.note(fp), [fp]);
  const { data: v } = useData((a) => (n ? a.vessel(n.vessel.key) : Promise.resolve(undefined as VesselX | undefined)), [n?.vessel.key]);
  const [q, setQ] = useState<ReviewChecks>(EMPTY);
  const [permitNo, setPermitNo] = useState('');
  const [vesselId, setVesselId] = useState('');
  const [pc, setPc] = useState<PermitCheckResult | null>(null);
  const [busy, setBusy] = useState<'sign' | 'check' | 'save' | 'supp' | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [zoom, setZoom] = useState(false);
  const [suppDoc, setSuppDoc] = useState<SupplementDoc>('receipt');
  const [suppReason, setSuppReason] = useState('');
  const mobile = useIsMobile();
  const [mView, setMView] = useState<'brief' | 'permit' | 'full'>('brief');
  const mineRec = n?.review?.records.find((r) => r.role === role?.id);
  // 다른 채권이나 다른 역할로 바뀔 때만 입력을 비운다. 역할 자료가 늦게 읽혀 undefined → 역할로 바뀌는 것은 바뀜이 아니다
  // 이미 저장한 점검표가 있으면 그 값으로 시작한다(서명 뒤 ⑦을 확인해 다시 저장할 수 있게)
  const seen = useRef<{ fp: string; role?: string; ts?: number }>({ fp, role: role?.id, ts: undefined });
  useEffect(() => {
    const prev = seen.current;
    seen.current = { fp, role: role?.id ?? prev.role, ts: mineRec?.ts };
    const moved = prev.fp !== fp || (prev.role !== undefined && prev.role !== role?.id);
    if (moved) { setPc(null); setPermitNo(''); setVesselId(''); setErr(null); setSuppReason(''); }
    if (moved || prev.ts !== mineRec?.ts) setQ(mineRec ? { ...EMPTY, ...pick(mineRec) } : EMPTY);
  }, [fp, role?.id, mineRec?.ts]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !n) return <div className="page"><ErrorBox error={error} title="채권을 읽지 못했습니다" /></div>;
  if (!n) return <div className="page"><Loading what="대조 자료" /></div>;

  const me = role?.attestorIndex;
  const reviewer = role?.kind === 'attestor' && (me === 1 || me === 2);
  const act = n.actions.find((a) => a.id === 'verifyDocument');
  const signed = me !== undefined && n.docVotes.includes(me);
  const allChecked = REQUIRED.every((k) => q[k]);
  const files = (n.offchain?.files ?? []) as FileRef[];
  const permitImg = files.find((f) => f.kind === 'permit' && f.url);
  const pf = n.offchain?.permitFields;
  const has = (k: FileRef['kind']) => files.some((f) => f.kind === k);
  const left = n.face.usd - n.repaid.usd;
  const callOk = (v?.callsConfirmed ?? 0) > 0;
  const noDebtor = !n.debtor.label && !n.debtor.key;
  const openSupp = n.review?.openSupplements ?? 0;
  const matched = pc?.match === true;
  const mismatch = pc?.match === false;
  const synHint = synId(n.vessel.label ?? pf?.vesselName);

  const recheck = async () => {
    setBusy('check'); setErr(null);
    try { setPc(await api.permitCheck(n.fp, { permitNo, vesselId })); } catch (e) { setPc(null); setErr((e as { error?: ApiError }).error ?? { code: 'ClientError', message: String(e) }); }
    setBusy(null);
  };
  const sign = async (demoReject = false) => {
    setBusy('sign'); setErr(null);
    const r = await api.act(n.fp, 'verify', { review: { ...q, permitNo, vesselId, ...(demoReject ? { demoReject: true } : {}) } });
    setBusy(null);
    txToast(r.ok ? `서류 대조 서명(자리 ${me})` : '서류 대조 서명 거절', r, n.fp);
    if (!r.ok) setErr(r.error); else bump();
  };
  const saveChecks = async () => {
    setBusy('save'); setErr(null);
    const r = await api.saveReview(n.fp, { ...q, ...(matched ? { permitNo, vesselId } : {}) });
    setBusy(null);
    txToast('점검표 저장(체인 밖)', r, n.fp);
    if (!r.ok) setErr(r.error); else bump();
  };
  const sendSupplement = async () => {
    setBusy('supp'); setErr(null);
    const r = await api.requestSupplement(n.fp, { doc: suppDoc, reason: suppReason });
    setBusy(null);
    txToast('보완 요청(체인 밖)', r, n.fp);
    if (!r.ok) setErr(r.error); else { setSuppReason(''); bump(); }
  };

  const box = (k: keyof ReviewChecks, children: React.ReactNode) => (
    <label className="check" style={{ marginTop: 6 }}>
      <input type="checkbox" checked={!!q[k]} onChange={(e) => setQ((x) => ({ ...x, [k]: e.target.checked }))} data-q={k} disabled={!reviewer || n.status !== 'registered'} />
      <span>{children}</span>
    </label>
  );
  // 서명 단추가 꺼진 까닭(위에서부터 하나)
  const blocker = !reviewer ? '심사 담당(자리 1, 2) 역할만 서명합니다.'
    : openSupp > 0 ? `보완 요청 ${openSupp}건이 열려 있습니다. 업체가 다시 낼 때까지 서명하지 않습니다.`
    : !pc ? '원본 허가번호와 선박 번호로 허가 지문을 먼저 다시 만드세요.'
    : mismatch ? '다시 만든 허가 지문이 채권의 허가 지문과 다릅니다. 서명하지 않습니다. 아래에서 업체에 보완을 요청하세요.'
    : !allChecked ? '②③⑤⑦과 외부 양도 다섯 칸을 확인하면 단추가 켜집니다.'
    : noDebtor ? '발주 회사 칸이 비어 서명하지 않습니다. 업체에 보완을 요청하세요.'
    : act && !act.enabled ? `지금 서명할 수 없습니다: ${act.reason}${act.code ? ` (${act.code})` : ''}`
    : null;

  if (mobile && mView !== 'full') {
    const canEdit = reviewer && n.status === 'registered';
    if (mView === 'permit') {
      return (
        <SubScreen onBack={() => setMView('brief')} testid="review-m-permit" title="허가 지문 맞추기"
          foot={<>
            {err && <p className="sub-err">{err.message}</p>}
            {pc
              ? <button type="button" className="btn route" onClick={() => setMView('brief')}>{pc.match ? '맞음, 돌아가기' : '돌아가기'}</button>
              : <button type="button" className="btn route" data-testid="permit-check" disabled={!permitNo.trim() || !vesselId.trim() || busy !== null} onClick={recheck}>{busy === 'check' && <Spinner />}지문 다시 만들기</button>}
          </>}>
          <div className="s-fields">
            <div className="s-field">
              <label htmlFor="rv-permitNo">원본 허가번호</label>
              <input id="rv-permitNo" className="mono" value={permitNo} onChange={(e) => { setPermitNo(e.target.value); setPc(null); }} placeholder="원본에서 옮겨 적기" autoComplete="off" />
            </div>
            <div className="s-field">
              <label htmlFor="rv-vesselId">선박 번호</label>
              <input id="rv-vesselId" className="mono" value={vesselId} onChange={(e) => { setVesselId(e.target.value); setPc(null); }} placeholder={synHint ?? 'IMO 번호'} autoComplete="off" />
            </div>
          </div>
          {pc && (
            <div className={`ma-tint ${pc.match ? 'ok' : 'bad'}`} data-testid="permit-result" data-match={pc.match ? 'yes' : 'no'}>
              <div className="ma-verdict">{pc.match ? '허가 지문이 같습니다' : '허가 지문이 다릅니다'}</div>
              <div className="ma-kv"><span>다시 만든 값</span><b className="mono">{short(pc.computed, 6, 4)}</b></div>
              <div className="ma-kv"><span>채권의 값</span><b className="mono">{short(pc.expected, 6, 4)}</b></div>
            </div>
          )}
        </SubScreen>
      );
    }
    const todo = (matched ? 0 : 1) + REQUIRED.filter((k) => !q[k]).length;
    const shortBlocker = !reviewer ? '심사 담당만 서명합니다'
      : openSupp > 0 ? `보완 요청 ${openSupp}건이 열려 있습니다`
      : !pc ? '허가 지문을 먼저 맞춥니다'
      : mismatch ? '허가 지문이 다릅니다'
      : !allChecked ? '다섯 칸을 모두 확인합니다'
      : noDebtor ? '발주 회사 칸이 비었습니다'
      : act && !act.enabled ? (act.reason ?? '지금 서명할 수 없습니다')
      : null;
    const rows: { k: QKey; t: string; v: React.ReactNode; warn?: string; bad?: string }[] = [
      { k: 'q2', t: '허가서와 적은 값', v: pf?.totalFace ? <Usd v={pf.totalFace.usd} /> : '-' },
      { k: 'q3', t: '인수증 서명과 금액', v: <Usd v={n.face.usd} />, warn: n.receiptAttached ? undefined : '인수증 없음' },
      { k: 'q5', t: '발주 회사', v: n.debtor.label ?? '-', bad: noDebtor ? '칸 비움' : undefined },
      { k: 'q7', t: '양도 제한 없음', v: '계약서' },
      { k: 'ext', t: '외부 양도, 담보 없음', v: '체인 밖' },
    ];
    return (
      <SubScreen back="/a" testid="review-m" count={<StatusChip status={n.status} />} title={<><VName label={n.vessel.label} /> 송장 {n.line} 대조</>}
        foot={<>
          {err ? <p className="sub-err">{err.message}</p> : !signed && shortBlocker ? <p className="sub-err ma-why" data-testid="sign-blocker">{shortBlocker}</p> : null}
          <button type="button" className="btn secondary" onClick={() => { setMView('full'); window.scrollTo(0, 0); }}>사본과 값 보기</button>
          {signed
            ? (canEdit ? <button type="button" className="btn route" data-testid="save-checks" disabled={busy !== null} onClick={saveChecks}>{busy === 'save' && <Spinner />}점검표 다시 저장</button> : null)
            : <button type="button" className="btn route" data-testid="sign-verify" disabled={busy !== null || !act || blocker !== null} onClick={() => sign()}>{busy === 'sign' && <Spinner />}대조했습니다, 서명</button>}
        </>}>
        <div className={`ma-tint ma-count ${signed || todo === 0 ? 'ok' : 'bad'}`}>
          <span>{signed ? `서류 대조 서명 ${n.docVotes.length}/2` : '아직 확인 안 한 곳'}</span>
          <b className="num">{signed ? '서명함' : <>{todo}<i>곳</i></>}</b>
        </div>
        <div className="ma-list ma-checks">
          <button type="button" className="ma-row" onClick={() => setMView('permit')} disabled={!canEdit && !pc}>
            <span className="ma-l"><span className={`ma-ico ${matched ? 'on' : 'key'}`}><Icon name={matched ? 'check' : 'file'} size={20} /></span><span className="ma-t">허가 지문</span><span className={`ma-s ${matched ? 'ok' : mismatch ? 'bad' : 'warn'}`}>{matched ? '맞음' : mismatch ? '다름' : '확인 전'}</span></span>
            <span className="ma-v soft mono">{short(n.permitKey, 4, 4)}</span>
          </button>
          {rows.map((r) => (
            <label key={r.k} className="ma-row">
              <input type="checkbox" className="sr-only" checked={!!q[r.k]} onChange={(e) => setQ((x) => ({ ...x, [r.k]: e.target.checked }))} data-q={r.k} disabled={!canEdit} />
              <span className="ma-l"><span className={`ma-ico ${q[r.k] ? 'on' : 'doc'}`}><Icon name={q[r.k] ? 'check' : 'sheet'} size={20} /></span><span className="ma-t">{r.t}</span><span className={`ma-s ${q[r.k] ? 'ok' : r.bad ? 'bad' : 'warn'}`}>{q[r.k] ? '맞음' : r.bad ?? r.warn ?? '확인 전'}</span></span>
              <span className="ma-v soft num">{r.v}</span>
            </label>
          ))}
        </div>
      </SubScreen>
    );
  }

  return (
    <div className="page stack">
      {mobile && <button type="button" className="btn secondary wide ma-less" onClick={() => { setMView('brief'); window.scrollTo(0, 0); }}>간단히 보기</button>}
      <RoleHint kinds={['attestor']} label="심사 담당" />
      <Hero plain title="원본 대조" />
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/a">서명 대기열</Link><span>/</span><span>대조</span></div>
          <h1 className="nd-title">{n.vessel.label} 송장 {n.line} 대조 <StatusChip status={n.status} />{n.review && <span className="chip plain" data-testid="review-stage">{n.review.stageLabel}</span>}</h1>
          <p className="lead">{n.supplier.label} → {n.debtor.label ?? '발주 회사 칸 비움'}, <span className="num">{usd(n.face)}</span> <Tag kind="synthetic" /></p>
        </div>
        <Link href={`/notes/${n.fp}`} className="btn secondary">채권 항적 보기</Link>
      </div>

      <div className="compare">
        <div className="img-side">
          <h3>가린 사본 <Tag kind="offchain" /></h3>
          {permitImg
            ? <img src={permitImg.url} alt="업체가 올린 가린 적재허가서 사본" onClick={() => setZoom(true)} />
            : <p className="small sub">사본 사진이 없습니다. 업체에게 다시 올리라고 합니다.</p>}
          <p className="tiny sub" style={{ marginTop: 8 }}>주민등록번호, 주소 칸은 업체 브라우저에서 가렸습니다. 원본은 업체에 남습니다. 지문 <code>{permitImg ? short(permitImg.sha256, 8, 6) : '-'}</code></p>
        </div>
        <div className="val-side">
          <h3>업체가 적은 값</h3>
          <table className="vals">
            <tbody>
              <tr><th><span className="no">①</span> 신청번호</th><td className="mono">{pf?.permitNoMasked ?? n.offchain?.permitNoMasked ?? '-'}</td></tr>
              <tr data-testid="biz-row"><th><span className="no">⑥</span> 사업자등록번호</th><td><span className="mono">{pf?.bizRegNo ?? '-'}</span> <BizCheckChip fp={n.fp} /></td></tr>
              <tr><th><span className="no">⑨</span> 최종입항신고번호</th><td className="mono">{pf?.entryNo ?? '-'}</td></tr>
              <tr data-testid="callsign-row"><th><span className="no">⑪</span> 등록기호</th><td><CallSignCompare vkey={n.vessel.key} written={pf?.callSign} /></td></tr>
              <tr><th><span className="no">⑩</span> 선명</th><td>{pf?.vesselName ?? n.vessel.label}</td></tr>
              <tr><th><span className="no">⑬</span> 국적</th><td>{pf?.nationality ?? '-'}</td></tr>
              <tr><th>금액합계</th><td className="num">{pf?.totalFace ? usd(pf.totalFace) : '-'}</td></tr>
              <tr><th>선장 확인란</th><td>{pf?.master ? `${pf.master.title ?? ''} ${pf.master.name ?? ''}, 스탬프 ${pf.master.stamp ? '있음' : '없음'}` : '-'}</td></tr>
              <tr><th>이 송장</th><td>송장 {n.line}, <span className="num">{usd(n.face)}</span>, {n.invoiceNo ?? '송장번호 없음'}</td></tr>
              <tr><th>발주 회사</th><td>{n.debtor.label ? <>{n.debtor.label}{n.debtor.key && <span className="small sub">, 지문 <code>{n.debtor.key.slice(0, 8)}</code></span>}</> : <b style={{ color: 'var(--warn)' }}>비어 있음</b>}</td></tr>
              <tr><th>송장 수신인</th><td>{n.recipient ? RECIPIENT_LABEL[n.recipient] : n.ownerOrdered ? '선장 및 선주' : '발주 법인'}</td></tr>
              <tr><th>만기</th><td>{chainTime(n.dueTs)} <span className="small sub">({daysLabel(Math.round((n.dueTs - n.deliveryTs) / spd), spd)})</span></td></tr>
              <tr><th>붙인 서류</th><td>{['receipt', 'po', 'invoice'].map((k) => <span key={k} className={`chip ${has(k as FileRef['kind']) ? 'ok' : 'plain'}`} style={{ marginRight: 4 }}>{{ receipt: '인수증', po: '발주서', invoice: '송장' }[k]} {has(k as FileRef['kind']) ? '있음' : '없음'}</span>)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <Panel title={<>허가 지문 다시 맞추기 <Tag kind="offchain" /></>} meta="업체가 적어 낸 허가 지문을 믿지 않고, 원본 허가번호와 선박 번호로 다시 만들어 채권의 허가 지문과 맞춥니다. 원문은 저장하지 않습니다.">
        <div className="row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="field" style={{ minWidth: 240 }}>
            <label htmlFor="rv-permitNo">원본 허가번호(신청번호)</label>
            <input id="rv-permitNo" className="input mono" value={permitNo} onChange={(e) => { setPermitNo(e.target.value); setPc(null); }} placeholder="사본이 아니라 원본에서 옮겨 적기" autoComplete="off" />
          </div>
          <div className="field" style={{ minWidth: 200 }}>
            <label htmlFor="rv-vesselId">선박 번호</label>
            <input id="rv-vesselId" className="input mono" value={vesselId} onChange={(e) => { setVesselId(e.target.value); setPc(null); }} placeholder={synHint ?? 'IMO 번호'} autoComplete="off" />
          </div>
          <button type="button" className="btn secondary" data-testid="permit-check" disabled={!permitNo.trim() || !vesselId.trim() || busy !== null} onClick={recheck}>{busy === 'check' && <Spinner />}허가 지문 다시 만들기</button>
        </div>
        <p className="tiny sub" style={{ marginTop: 6 }}>선박 번호는 실무에서는 발주서의 IMO 번호입니다. 합성 자료에는 IMO 번호가 없어 합성 식별자{synHint ? <>(이 배는 <code>{synHint}</code>)</> : '(SYN-이름표)'}를 씁니다.</p>
        {pc && (
          <div className={`callout ${pc.match ? 'ok' : 'bad'}`} style={{ marginTop: 10 }} data-testid="permit-result" data-match={pc.match ? 'yes' : 'no'}>
            <div className="t">{pc.match ? '허가 지문이 같습니다' : '허가 지문이 다릅니다, 서명하지 않습니다'}</div>
            <div className="small">{pc.note} 다시 만든 값 <code>{short(pc.computed, 8, 6)}</code>, 채권의 값 <code>{short(pc.expected, 8, 6)}</code>, 쓴 선박 번호 <code>{pc.vesselIdUsed}</code></div>
          </div>
        )}
      </Panel>

      <div className="grid-2">
        <Panel title="심사자의 일곱 질문" meta="②③⑤⑦과 외부 양도를 맞춰 본 뒤 서명합니다. 서명은 사본 대조이고, 세관, 선장, 발주자의 확인이 아닙니다.">
          <ol className="q7">
            <li>
              <span className="qn">①</span><span className="qt">그 배가 부산항에 왔는가</span>
              <span className="qa">{callOk ? <><span className="chip ok">입항 서명 있음</span> 확정 기항 {v?.callsConfirmed}회(운영자가 공개 입항 기록과 맞춘 자리 0 서명 포함) <Tag kind="chain" /></> : <><span className="chip warn">미확인</span> 확정된 입항이 없습니다. 운영자의 입항 서명을 기다립니다.</>}</span>
            </li>
            <li>
              <span className="qn">②</span><span className="qt">적재가 허가됐는가</span>
              <span className="qa"><CopyCheckChip /> 사본의 ① 신청번호, ⑨ 최종입항신고번호, ⑩ 선명, 금액합계와 이 송장의 번호가 오른쪽 값과 같은지 봅니다. 위에서 허가 지문도 다시 맞춥니다.
                {box('q2', '허가서 사본과 적은 값(금액합계, 순번 포함)이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">③</span><span className="qt">무엇을 받았는가</span>
              <span className="qa"><CopyCheckChip /> 인수증의 선장 서명과 본선 스탬프, 품목과 금액을 봅니다. 지금 증빙: {EVIDENCE_LABEL[n.evidence]}.{!n.receiptAttached && <b style={{ color: 'var(--warn)' }}> 인수증이 아직 없습니다.</b>}
                {box('q3', '인수증의 서명, 스탬프와 금액이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">④</span><span className="qt">실제로 실렸는가</span>
              <span className="qa"><span className="chip warn">미확인</span> 세관의 적재완료 자료를 맞춰 보는 칸이 프로그램에 없습니다. <Tag kind="design" /></span>
            </li>
            <li>
              <span className="qn">⑤</span><span className="qt">누가 내기로 했는가</span>
              <span className="qa">발주서의 회사와 송장의 발주 회사 칸({n.debtor.label ? <>{n.debtor.label}{n.debtor.key ? `, 지문 ${n.debtor.key.slice(0, 8)}` : ''}</> : '비어 있음'})이 같은지 봅니다.{noDebtor && <b style={{ color: 'var(--warn)' }} data-testid="debtor-empty"> 발주 회사 칸이 비었습니다. 돈 낼 회사를 확인할 수 없어 서명하지 않습니다. 업체에 보완을 요청합니다.</b>}
                {box('q5', '발주서의 회사와 발주 회사 칸이 맞습니다')}</span>
            </li>
            <li>
              <span className="qn">⑥</span><span className="qt">지금 얼마가 남았는가</span>
              <span className="qa"><b className="num">{usd(left)}</b> 남음, 입금 {usd(n.repaid)} <Tag kind="chain" /></span>
            </li>
            <li className="offchain">
              <span className="qn">⑦</span><span className="qt">넘길 수 있는 채권인가</span>
              <span className="qa">발주 계약의 양도 금지 조항과, 이 채권이 이미 다른 곳에 넘어갔거나 담보로 잡혔는지를 매입 금융회사가 체인 밖에서 봅니다. 프로그램에 칸이 없어 점검표로 남깁니다. 두 사람이 확인하기 전에는 <b>매입 보류</b>입니다. <Tag kind="offchain" />
                {box('q7', '양도 제한이 없음을 계약서에서 확인했습니다(체인 밖)')}
                {box('ext', '외부 양도, 담보 기록이 없음을 확인했습니다(체인 밖)')}
                <details style={{ marginTop: 6 }}>
                  <summary className="small">더 볼 것(선택)</summary>
                  {box('notice', '양도 통지, 승낙을 받을 방법을 확인했습니다')}
                  {box('account', '발주 회사가 돈을 보내는 계좌를 확인했습니다(기본은 계좌를 바꾸지 않습니다)')}
                </details>
              </span>
            </li>
          </ol>
          <p className="tiny sub" style={{ marginTop: 10 }} data-testid="copy-check-note">"사본 대조"는 업체가 낸 사본을 매입 금융회사 심사 담당 두 사람이 맞춰 봤다는 뜻이고, 세관, 선장, 발주자가 확인해 준 것이 아닙니다.</p>
        </Panel>

        <div className="stack">
          <Panel title="서명" meta="두 사람이 서명하면 증빙 등급이 서류 대조가 되고, 발주 회사가 채무자로 확정됩니다. 프로그램에서는 이 대조 서명을 매입 승인으로 쓰고, 금융회사 내부 결재는 따로 합니다.">
            <Seats label="서류 대조" votes={n.docVotes} me={me} />
            <p className="small" style={{ marginTop: 10 }} data-testid="sign-guide"><b>사는 날에만 서명합니다. 서명은 거둘 수 없습니다.</b> 인수증이 바뀌면 프로그램이 서명을 지웁니다.</p>
            <div style={{ marginTop: 10 }}>
              {signed ? (
                <>
                  <p className="small"><span className="chip ok">서명함</span> 자리 {me}의 서명이 체인에 있습니다.{n.docVotes.length < 2 ? ' 다른 심사 담당의 서명을 기다립니다.' : ''}</p>
                  {reviewer && n.status === 'registered' && (
                    <div style={{ marginTop: 8 }}>
                      <button type="button" className="btn secondary" data-testid="save-checks" disabled={busy !== null} onClick={saveChecks}>{busy === 'save' && <Spinner />}점검표만 다시 저장(체인 밖)</button>
                      <p className="hint-line" style={{ marginTop: 6 }}>서명은 그대로 두고 ⑦, 외부 양도 확인만 고쳐 남깁니다. 두 사람이 확인하면 매입 보류가 풀립니다.</p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <button type="button" className="btn route" data-testid="sign-verify" disabled={busy !== null || !act || blocker !== null}
                    onClick={() => sign()} title={blocker ?? undefined}>
                    {busy === 'sign' && <Spinner />}대조했습니다, 서명{me !== undefined ? `(자리 ${me})` : ''}
                  </button>
                  {blocker && <p className="hint-line" style={{ marginTop: 6 }} data-testid="sign-blocker">{blocker}</p>}
                  {reviewer && noDebtor && act?.enabled && (
                    <div className="callout warn" style={{ marginTop: 8 }}>
                      <p className="small">그래도 보내면 프로그램은 서명을 받지만 돈 낼 회사는 확정되지 않고 이 송장은 사지 않습니다(DebtorNotConfirmed). 실무에서는 보내지 않습니다.</p>
                      <button type="button" className="btn small ghost" data-testid="sign-anyway" disabled={busy !== null} onClick={() => sign(true)}>그래도 보내서 결과 보기(시연)</button>
                    </div>
                  )}
                </>
              )}
              <ErrorBox error={err} title="거절" />
            </div>
          </Panel>

          {n.review && <Panel title={<>심사 상태 <Tag kind="offchain" /></>} meta="점검표, 매입 보류, 보완 요청은 앱 서버의 운영 기록입니다. 프로그램 상태가 아닙니다."><ReviewStatus review={n.review} /></Panel>}

          {reviewer && n.status === 'registered' && (
            <Panel title={<>보완 요청 <Tag kind="offchain" /></>} meta="원본과 맞지 않으면 사유를 적어 업체에 돌려줍니다. 업체가 고쳐 다시 내면 요청이 닫힙니다.">
              <div className="field">
                <label htmlFor="supp-doc">어느 서류</label>
                <select id="supp-doc" className="input" data-testid="supp-doc" value={suppDoc} onChange={(e) => setSuppDoc(e.target.value as SupplementDoc)}>
                  {(Object.keys(SUPP_DOC) as SupplementDoc[]).map((k) => <option key={k} value={k}>{SUPP_DOC[k]}</option>)}
                </select>
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="supp-reason">사유(300자까지)</label>
                <textarea id="supp-reason" className="input" data-testid="supp-reason" rows={2} maxLength={300} value={suppReason} onChange={(e) => setSuppReason(e.target.value)} placeholder={mismatch ? '다시 만든 허가 지문이 다릅니다. 원본 허가번호를 확인해 다시 내 주세요' : '예: 인수증 서명란이 흐립니다'} />
              </div>
              <button type="button" className="btn secondary" style={{ marginTop: 8 }} data-testid="supp-send" disabled={!suppReason.trim() || busy !== null} onClick={sendSupplement}>{busy === 'supp' && <Spinner />}업체에 보완 요청</button>
              {n.review && n.review.supplements.length > 0 && <div style={{ marginTop: 10 }}><SupplementList items={n.review.supplements} /></div>}
            </Panel>
          )}

          <Panel title="이 채권의 다른 일">
            <ActionBar note={n as NoteDetail} exclude={['verifyDocument']} />
          </Panel>
        </div>
      </div>

      <DocTimesPanel n={n} />
      <Panel title="서류는 누가 내고 누가 보나" meta="가린 사본과 지문만 앱에 올라옵니다">
        <div className="tbl-wrap">
          <table className="tbl" data-testid="doc-roles">
            <thead><tr><th>서류</th><th>만드는 쪽</th><th>내는 쪽</th><th>보는 쪽</th></tr></thead>
            <tbody>
              <tr><td>적재허가서</td><td>세관(업체가 신청)</td><td>업체(가린 사본)</td><td>심사 담당 두 사람</td></tr>
              <tr><td>인수증</td><td>선장(서명, 본선 스탬프)</td><td>업체</td><td>심사 담당 두 사람</td></tr>
              <tr><td>발주서</td><td>발주 회사</td><td>업체</td><td>심사 담당 두 사람</td></tr>
              <tr><td>송장</td><td>업체</td><td>업체</td><td>심사 담당, 매입 금융회사</td></tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <Dialog open={zoom} title="가린 사본" onClose={() => setZoom(false)}>
        {permitImg && <img src={permitImg.url} alt="가린 적재허가서 사본 크게" style={{ width: '100%', height: 'auto' }} />}
      </Dialog>
    </div>
  );
}

function pick(r: ReviewChecks): ReviewChecks {
  return { q2: r.q2, q3: r.q3, q5: r.q5, q7: r.q7, ext: r.ext, notice: !!r.notice, account: !!r.account };
}

/** ⑪ 등록기호(업체가 적은 값)와 공개 입항 기록의 호출부호를 나란히 본다(A-025). 맞춰 보는 일은 사람이 한다 */
function CallSignCompare({ vkey, written }: { vkey: string; written?: string }) {
  const { data: v } = useData((a) => a.vessel(vkey), [vkey]);
  const pub = (v?.calls ?? []).map((c) => c.publicRecord?.callSign).find(Boolean);
  const same = written && pub ? written.replace(/\s/g, '').toUpperCase() === pub.replace(/\s/g, '').toUpperCase() : null;
  return (
    <span>
      <span className="mono">{written ?? '-'}</span>
      <span className="small sub">, 공개 기록 호출부호 <span className="mono">{pub ?? '없음'}</span></span>
      {same === true && <span className="chip ok" style={{ marginLeft: 4 }} data-callsign="same">같음</span>}
      {same === false && <span className="chip warn" style={{ marginLeft: 4 }} data-callsign="diff">다름</span>}
      {same === null && <span className="chip plain" style={{ marginLeft: 4 }} data-callsign="none">미확인</span>}
    </span>
  );
}

/** ⑥ 의 해시와 그 업체의 회원 등록 해시(id_hash)가 같은가(A-023). 서명은 사람이 한다 */
function BizCheckChip({ fp }: { fp: string }) {
  const { roleId } = useSession();
  const { data } = useData((a) => recordsOf(a, roleId).bizCheck(fp), [fp, roleId]);
  if (!data) return null;
  const cls = data.match === true ? 'ok' : data.match === false ? 'warn' : 'plain';
  const text = data.match === true ? '회원 등록 해시와 같음' : data.match === false ? '회원 등록 해시와 다름' : '미확인';
  return <span className={`chip ${cls}`} data-biz={data.match === null ? 'none' : data.match ? 'same' : 'diff'} title={data.note}>{text}</span>;
}
