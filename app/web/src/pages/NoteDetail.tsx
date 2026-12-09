import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Hero, Sec } from '../components/Hero';
import { VName } from '../components/NoteList';
import { Link } from 'wouter';
import type { ApiError, FileRef, NoteDetail, ReviewView, SupplementView } from '../api/types';
import { ActionBar } from '../components/ActionBar';
import { Chev } from '../components/NoteList';
import { SRows, SubScreen, Usd } from '../components/Brief';
import { useIsMobile } from '../lib/useIsMobile';
import { homeOf } from '../components/Shell';
import { ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, Spinner, StatusChip, Tag } from '../components/ui';
import { nextStepText, plannedSteps, Wake } from '../components/Wake';
import { LinkTable, UnpaidChip } from '../components/DemoParts';
import { InvoiceVersionsPanel, KycFlag, NotePartiesPanel, NoteStates, seesUnpaid, ShortConsentPanel } from '../components/Records';
import { SevenBundleBox } from '../components/BundleLinks';
import { readFileForUpload } from '../lib/files';
import { chainTime, pct, relDays, short, usd } from '../lib/format';
import { useChainNow, useData, useSession } from '../lib/session';
import { PasskeyReceiptPanel } from './captain/ReceiptPasskey';
import { RealOnchain } from '../components/RealOnchain';

export const EVIDENCE_LABEL = ['증빙 없음(대조 전)', '서류 대조(두 사람)', '선장 서명'];
export const RECIPIENT_LABEL = { buyer: '발주 법인', owner: '선장 및 선주', charterer: '용선자, 관리회사' } as const;
const FILE_LABEL: Record<FileRef['kind'], string> = { permit: '적재허가서(가린 사본)', po: '발주서', invoice: '송장', receipt: '인수증' };

/** 체인 탐색기 주소. 로컬 검증기면 사용자 지정 RPC로 연다 */
export function useTxHref() {
  const { mode, health } = useSession();
  if (mode === 'mock' || !health?.rpc) return undefined;
  const cluster = health.cluster === 'devnet' ? 'cluster=devnet' : `cluster=custom&customUrl=${encodeURIComponent(health.rpc)}`;
  return (tx: string) => (tx && !tx.startsWith('mock') ? `https://explorer.solana.com/tx/${tx}?${cluster}` : undefined);
}

/** 휴대폰 간단 화면의 아래 주 단추로 올릴 수 있는 업무(ActionBar 의 주 업무와 같다) */
const MAIN_ACTS = ['advance', 'verifyDocument', 'attachReceipt', 'attestPaid', 'recordPayment', 'repay', 'resolveDispute'];
const STEPS = ['등록', '심사', '선지급', '입금'];

export function NoteDetailPage({ fp }: { fp: string }) {
  const [full, setFull] = useState(false);
  const mobile = useIsMobile();
  const { role, spd, toast } = useSession();
  const now = useChainNow(2000);
  const { data: n, error, reload } = useData((api) => api.note(fp), [fp]);
  const txHref = useTxHref();
  // 시각으로 열리고 닫히는 단추(만기·유예·입금 반영 기간)가 있으면 시연 반나절마다 다시 읽는다. 거래 알림(SSE)은 시각이 지나는 것을 알려 주지 않는다
  const timeGated = !!n?.actions.some((a) => (!a.enabled && (a.code === 'NotYetDue' || a.code === 'PostingLagNotOver')) || (a.id === 'markOverdue' && a.enabled && /연체 원금에만/.test(a.label)));
  useEffect(() => {
    if (!timeGated) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, Math.max(1, spd / 2) * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeGated, spd, fp]);
  if (error && (!n || n.fp !== fp.toLowerCase())) return <div className="page"><ErrorBox error={error} title="채권을 읽지 못했습니다" /></div>;
  // 다른 채권으로 옮겨 가는 동안 앞 채권의 값(단추 포함)을 보이지 않는다. 앞 채권에 파일을 붙이는 일을 막는다
  if (!n || n.fp !== fp.toLowerCase()) return <div className="page"><Loading what="채권" /></div>;
  const plan = plannedSteps(n);
  const next = nextStepText(n);
  const mine = role?.kind === 'supplier' && role.pubkey === n.supplier.pubkey;
  const back = role?.kind === 'supplier' ? '/s/notes' : role?.kind === 'attestor' ? '/a' : role?.kind === 'admin' ? '/o/notes' : role?.kind === 'operator' ? '/a/notes' : homeOf(role?.kind);
  // 공개·투자자 화면에는 업체 이름을 보이지 않는다(B-052). 가려도 공개 체인에 남은 지문·금액·상태는 누구나 읽는다
  const staff = role?.kind === 'attestor' || role?.kind === 'operator' || role?.kind === 'admin';
  const supplierName = staff || mine ? (n.supplier.label ?? short(n.supplier.pubkey)) : '업체(공개 화면에서 가림)';
  const stateHead = ({ registered: n.docVotes.length < 2 ? '금융회사 확인 대기' : '선지급 대기', advanced: '선지급됨, 입금 대기', overdue: '연체, 입금 미확인', disputed: '분쟁 중', repaid: '닫힘', closed: '닫힘', cancelled: '취소됨', writtenOff: '상각됨' } as Record<string, string>)[n.status] ?? '진행 중';
  const open = n.status === 'registered' || n.status === 'advanced' || n.status === 'overdue' || n.status === 'disputed';

  // 휴대폰 기본 화면(시안 Note): 배, 금액, 상태, 네 단계, 값 세 줄, 「채권 및 증빙 상세」 줄, 아래 단추. 전체 화면은 그 줄을 눌러 연다
  if (mobile && !full) {
    const tone = n.status === 'overdue' || n.status === 'disputed' || n.status === 'defaulted' ? 'late' : n.status === 'cancelled' ? 'off' : n.status === 'registered' ? 'run' : 'paid';
    const cur = n.status === 'registered' || n.status === 'cancelled' ? 1 : n.status === 'repaid' ? 3 : 2;
    const main = n.actions.find((a) => a.enabled && MAIN_ACTS.includes(a.id));
    const copy = async () => {
      const url = `${location.origin}${location.pathname}#/notes/${n.fp}`;
      try { await navigator.clipboard.writeText(url); toast({ kind: 'ok', title: '증빙 링크를 복사했습니다' }); }
      catch { toast({ kind: 'info', title: '증빙 링크', body: url }); }
    };
    return (
      <div className="page ndm" data-fp={n.fp}>
        <SubScreen back={back} testid="note-brief"
          title={<><span className="ndm-ship"><VName label={n.vessel.label} /> 송장 {n.line} <Tag kind="synthetic" /></span><span className="ndm-amt num"><Usd v={n.face.usd} cents={Math.abs(n.face.usd - Math.round(n.face.usd)) >= 0.005} /></span><span className={`ndm-st ${tone}`}>{stateHead}{n.status !== 'overdue' && seesUnpaid(role?.kind, mine) && <UnpaidChip n={n} now={now} />}{n.review?.hold.held && <span className="chip warn">{n.review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류'}</span>}</span></>}
          foot={<>
            {main && <div className="nd-acts ndm-act"><ActionBar note={n} compact exclude={n.actions.filter((a) => a !== main).map((a) => a.id)} /></div>}
            <button type="button" className={`btn ${main ? 'secondary' : 'route'}`} data-testid="copy-link" onClick={copy}>증빙 링크 복사</button>
          </>}>
          <div className={`ndm-steps ${tone}`} role="img" aria-label={`진행 단계 ${STEPS[cur]}`}>
            <div className="ndm-bars">{STEPS.map((_, i) => <i key={i} className={i <= cur ? 'on' : ''} />)}</div>
            <div className="ndm-names">{STEPS.map((t, i) => <span key={i} className={i === cur ? 'cur' : i < cur ? 'on' : ''}>{t}</span>)}</div>
          </div>
          <div className="nd-brief">
            <SRows rows={[
              { k: '돈 낼 회사', v: n.debtor.label ?? '칸 비움', tone: n.debtor.label ? undefined : 'warn' },
              { k: '만기', v: relDays(n.dueTs, now, spd) },
              { k: '허가서', v: <span className="num">{n.offchain?.permitNoMasked ?? n.permitNo ?? short(n.permitKey, 8, 4)}</span> },
              ...(n.advance.usd > 0 ? [{ k: '선지급', v: <span className="num"><Usd v={n.advance.usd} /></span> }] : []),
            ]} />
            <button type="button" className="briefrow" aria-expanded={full} onClick={() => { setFull(true); window.scrollTo(0, 0); }}><span className="grow"><b>채권 및 증빙 상세</b></span><span className="ndm-open">보기</span><Chev /></button>
          </div>
        </SubScreen>
      </div>
    );
  }

  return (
    <div className={`page stack nd${full ? ' nd-open' : ''}`} data-fp={n.fp}>
      <div className="print-only" data-testid="print-head">
        <b>심사 한 장</b>, 채권 <span className="mono">{short(n.fp, 8, 6)}</span>, 합성 자료, 인쇄 시각 {new Date().toLocaleString('ko-KR')}, 사본 대조 기록이며 세관, 선장, 발주자의 확인이 아닙니다
      </div>
      <Hero plain title="채권 상세" />
      <div className="nd-head">
        <div className="crumb"><Link href={back}>채권 목록</Link><span>/</span><span className="mono">{short(n.fp, 8, 6)}</span></div>
        <h1 className="nd-title"><span className="nd-name"><VName label={n.vessel.label} /> 송장 {n.line}</span> <StatusChip status={n.status} impaired={n.impaired} />{seesUnpaid(role?.kind, mine) && <span data-testid="unpaid-chip" style={{ display: 'contents' }}><UnpaidChip n={n} now={now} /></span>}{n.review?.hold.held && <span className="chip warn" data-testid="hold-chip">{n.review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류'}</span>}</h1>
        <div className="nd-amount num">USD {n.face.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}</div>
        <p className="nd-meta num">{n.offchain?.permitNoMasked ?? n.permitNo ?? short(n.permitKey, 8, 4)}</p>
        <p className="nd-meta nd-debtor"><span className="kv-item">돈 낼 회사 {n.debtor.label ?? '칸 비움'}</span><span className="kv-item sub">업체 {supplierName} <Tag kind="synthetic" /></span></p>
        {role?.kind === 'attestor' && n.status === 'registered' && n.docVotes.length < 2 && <p style={{ marginTop: 10 }}><Link href={`/a/review/${n.fp}`} className="btn route">대조 화면 열기</Link></p>}
        {(staff || mine) && <p className="no-print" style={{ marginTop: 10 }}><button type="button" className="btn secondary small" data-testid="print-review" onClick={() => window.print()}>심사 한 장 인쇄</button></p>}
      </div>

      <div className="nd-brief">
        <Sec title="지금 상태" />
        <div className="card nd-state">
          <b>{stateHead}</b>
          <span>원본 대조 서명 {Math.min(n.docVotes.length, 2)}/2</span>
          <span>{n.debtor.label ? `돈 낼 회사 ${n.debtor.label}` : '돈 낼 회사 확인 대기'}</span>
          {next && <span className="s">{next}</span>}
        </div>
        <button type="button" className="card briefrow" aria-expanded={full} onClick={() => setFull(true)}><span className="grow"><b>채권 및 증빙 상세</b><span className="muted">선지급, 수신인, 허가서, 인수증</span></span><Chev /></button>
      </div>

      <div className="card nd-kv">
        <dl className="kv">
          <dt>선지급</dt><dd className="num">USD {n.advance.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}</dd>
          <dt>원본 대조 서명</dt><dd className="num">{Math.min(n.docVotes.length, 2)}/2</dd>
          <dt>송장 수신인</dt><dd>{n.recipient ? RECIPIENT_LABEL[n.recipient] : n.ownerOrdered ? '선장 및 선주' : '발주 법인'}</dd>
        </dl>
      </div>

      {next && (
        <section>
          <Sec title="다음 할 일" />
          <div className={`callout ${n.status === 'overdue' || n.status === 'disputed' || n.impaired ? 'warn' : ''}`} data-testid="next-step">
            <p className="t">{next}</p>
            {n.status === 'registered' && <div className="progress" style={{ marginTop: 10 }} role="img" aria-label={`원본 대조 서명 ${Math.min(n.docVotes.length, 2)}/2`}><i style={{ width: `${Math.max(8, Math.min(n.docVotes.length, 2) * 50)}%` }} /></div>}
          </div>
        </section>
      )}

      <section className="nd-acts-sec">
        <Sec title="가능한 업무" meta={`${role?.label ?? '역할'} 기준`} />
        <div className="card nd-acts"><ActionBar note={n} /></div>
      </section>

      <RealOnchain n={n} />

      <Sec title="채권 및 증빙 상세" meta="합성 데이터" />
      <Ledger cols={5}>
        <Fig k={<>액면 <Tag kind="chain" /></>} v={usd(n.face)} d={n.invoiceNo ? `송장 ${n.invoiceNo}` : undefined} />
        <Fig k="선지급" v={n.advance.usd > 0 ? usd(n.advance) : '-'} d={n.advanceRateBps ? `${pct(n.advanceRateBps)}${n.advance.usd > 0 ? '' : ', 지금 사면'}${n.advancedTs ? `, ${chainTime(n.advancedTs)}` : ''}` : '사기 전'} />
        <Fig k="받은 돈" v={usd(n.repaid)} d={n.bankCharge.usd > 0 ? `은행 수수료 ${usd(n.bankCharge)} 허용` : n.paidOn ? `입금일 ${chainTime(n.paidOn)}` : '아직 없음'} />
        <Fig k="수수료" v={n.feeBps ? pct(n.feeBps) : '-'} d="받은 돈에서 먼저 뗍니다" />
        <Fig k="만기" v={relDays(n.dueTs, now, spd)} d={`${chainTime(n.dueTs)}${n.impaired ? ', 손상 처리됨' : ''}`} />
      </Ledger>

      <LinkTable n={n} now={now} hideUnpaid={!seesUnpaid(role?.kind, mine)} />

      <div className="grid-2">
        <Panel title="기록" meta="지나온 길(실선)과 남은 길(점선). 거절도 기록합니다.">
          <Wake items={n.timeline} plan={open ? plan : []} now={now} spd={spd} txHref={txHref} />
        </Panel>
        <div className="stack">
          <Panel title="당사자와 값">
            <dl className="kv">
              <dt>업체</dt><dd>{supplierName}</dd>
              <dt>배</dt><dd><Link href={`/p/vessels/${n.vessel.key}`}>{n.vessel.label ?? short(n.vessel.key)}</Link> {n.vessel.grade && <GradeBadge grade={n.vessel.grade} score={n.vessel.score} />}</dd>
              <dt>돈 낼 회사</dt>
              <dd>
                {n.debtor.key ? <Link href={`/p/debtors/${n.debtor.key}`}>{n.debtor.label ?? short(n.debtor.key)}</Link> : <span style={{ color: 'var(--warn)' }}>{n.debtor.label ?? '발주 회사 칸 비움'}</span>}
                {' '}{n.debtor.confirmed ? <span className="chip ok">확인됨</span> : <span className="chip plain">미확정</span>} {n.debtor.grade && <GradeBadge grade={n.debtor.grade} score={n.debtor.score} />} <KycFlag debtorKey={n.debtor.key} />
              </dd>
              <dt>송장 수신인</dt><dd>{n.recipient ? RECIPIENT_LABEL[n.recipient] : n.ownerOrdered ? '선장 및 선주' : '발주 법인'}{n.ownerOrdered && <span className="small sub">, 선지급 5%p 깎음</span>}</dd>
              <dt>증빙 등급</dt><dd>{EVIDENCE_LABEL[n.evidence] ?? n.evidence}{n.evidence === 1 && <> <CopyCheckChip /></>}</dd>
              <dt>인도 시각</dt><dd>{chainTime(n.deliveryTs)}</dd>
            </dl>
          </Panel>
          <Panel title="서명" meta="검증 키 자리 1, 2(심사 담당), 자리 0(운영자)">
            <Seats label="서류 대조" votes={n.docVotes} />
            {(n.paidVotes.length > 0 || (n.status === 'repaid' && n.advance.usd === 0)) && <div style={{ marginTop: 12 }}><Seats label="입금 확인" votes={n.paidVotes} /></div>}
            {n.disputeVotes.length > 0 && <div style={{ marginTop: 12 }}><Seats label="분쟁 제기" votes={n.disputeVotes} /></div>}
          </Panel>
          {n.review && (
            <Panel title={<>심사 상태 <Tag kind="offchain" /></>} meta="점검표, 매입 보류, 보완 요청은 앱 서버의 운영 기록입니다. 프로그램 상태가 아닙니다.">
              <ReviewStatus review={n.review} />
              {n.review.supplements.length > 0 && <div style={{ marginTop: 12 }}><SupplementList items={n.review.supplements} fp={n.fp} canAnswer={mine} /></div>}
            </Panel>
          )}
          <NoteStates n={n} mine={mine} now={now} />
          <ShortConsentPanel n={n} mine={mine} />
          <NotePartiesPanel n={n} mine={mine} />
          <InvoiceVersionsPanel n={n} mine={mine} />
          <SevenQuestions n={n} />
          <SevenBundleBox n={n} />
          <Files n={n} mine={mine} />
          <PasskeyReceiptPanel fp={n.fp} />
          {n.offchain?.permitFields && (
            <Panel title={<>허가서 칸 <Tag kind="offchain" /></>} meta="업체가 옮겨 적은 값">
              <dl className="kv">
                <dt>① 신청번호</dt><dd className="mono">{n.offchain.permitFields.permitNoMasked ?? n.offchain.permitNoMasked}</dd>
                <dt>⑨ 최종입항신고번호</dt><dd className="mono">{n.offchain.permitFields.entryNo ?? '-'}</dd>
                <dt>⑩ 선명, ⑬ 국적</dt><dd>{n.offchain.permitFields.vesselName ?? '-'}, {n.offchain.permitFields.nationality ?? '-'}</dd>
                <dt>금액합계</dt><dd className="num">{usd(n.offchain.permitFields.totalFace)}</dd>
                <dt>선장 확인란</dt><dd>{n.offchain.permitFields.master?.title} {n.offchain.permitFields.master?.name}{n.offchain.permitFields.master?.stamp ? ', 스탬프 있음' : ''}</dd>
              </dl>
            </Panel>
          )}
        </div>
      </div>
      {mobile && <button type="button" className="btn secondary wide ndm-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
    </div>
  );
}

export function Seats({ label, votes, me }: { label: string; votes: number[]; me?: number }) {
  const slots = votes.includes(0) ? [0, 1, 2] : [1, 2];
  return (
    <div>
      <div className="row between" style={{ marginBottom: 6 }}>
        <b style={{ fontSize: 14 }}>{label}</b>
        <span className={`chip ${votes.length >= 2 ? 'ok' : 'plain'}`}>{votes.length}/2 정족수{votes.length >= 2 ? ' 참' : ''}</span>
      </div>
      <div className="seats" style={slots.length === 3 ? { gridTemplateColumns: 'repeat(3, minmax(0,1fr))' } : undefined}>
        {slots.map((s) => (
          <div key={s} className={`seat ${votes.includes(s) ? 'signed' : ''} ${me === s ? 'me' : ''}`}>
            <span className="dot">{votes.includes(s) ? '✓' : s}</span>
            <div><b>자리 {s}</b><span>{s === 0 ? '운영자' : `심사 담당 ${s}`}, {votes.includes(s) ? '서명함' : '기다림'}{me === s ? ', 나' : ''}</span></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Files({ n, mine }: { n: NoteDetail; mine: boolean }) {
  const { api, txToast, bump } = useSession();
  const files = (n.offchain?.files ?? []) as FileRef[];
  const permit = files.find((f) => f.kind === 'permit' && f.url);
  const ref = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<'po' | 'invoice'>('po');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const pick = (k: 'po' | 'invoice') => { setKind(k); ref.current?.click(); };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setErr(null);
    const up = await readFileForUpload(f);
    const r = await api.attachFile(n.fp, { kind, name: f.name, sha256: up.sha256, dataUrl: up.dataUrl });
    setBusy(false);
    if (!r.ok) setErr(r.error); else { txToast(`${FILE_LABEL[kind]} 붙임`, r, n.fp); bump(); }
    if (ref.current) ref.current.value = '';
  };
  return (
    <Panel title={<>서류 <Tag kind="offchain" /></>} meta="원본은 업체에 남고, 가린 사본과 지문만 올라옵니다">
      {permit && <a href={permit.url} target="_blank" rel="noreferrer" aria-label="가린 허가서 사본 크게 보기"><img className="thumb" src={permit.url} alt="가린 적재허가서 사본" style={{ marginBottom: 10 }} /></a>}
      {files.length === 0 ? <p className="small sub">붙인 서류가 없습니다.</p> : (
        <ul className="list small">
          {files.map((f, i) => (
            <li key={i} style={{ padding: '7px 0' }} className="row between">
              <span>{FILE_LABEL[f.kind]}{f.masked ? ', 가림' : ''} <span className="sub">{f.name}</span></span>
              <code title={f.sha256}>{short(f.sha256, 8, 4)}</code>
            </li>
          ))}
        </ul>
      )}
      {mine && n.status === 'registered' && (
        <div className="row" style={{ marginTop: 10 }}>
          <input ref={ref} type="file" accept="image/*,application/pdf" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <button type="button" className="btn small secondary" onClick={() => pick('po')} disabled={busy}>{busy && kind === 'po' && <Spinner />}발주서 붙이기</button>
          <button type="button" className="btn small secondary" onClick={() => pick('invoice')} disabled={busy}>{busy && kind === 'invoice' && <Spinner />}송장 붙이기</button>
        </div>
      )}
      <ErrorBox error={err} title="붙이지 못했습니다" />
    </Panel>
  );
}

/** 사본 대조 표시: 세관·선장·발주자의 확인이 아니다(B-015) */
export function CopyCheckChip() {
  return <span className="chip info" data-testid="copy-chip" title="업체가 낸 사본을 매입 금융회사 심사 담당 두 사람이 맞춰 봤다는 뜻입니다. 세관, 선장, 발주자가 확인해 준 것이 아닙니다">사본 대조, 세관 확인 아님</span>;
}

const MARK = (b: boolean | null | undefined) => (b === null || b === undefined ? '-' : b ? '✓' : '✗');

/** 심사 상태(체인 밖): 단계, 매입 보류, 심사 담당마다의 점검표 */
export function ReviewStatus({ review }: { review: ReviewView }) {
  return (
    <div data-testid="review-status">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="chip plain">심사 단계: {review.stageLabel}</span>
        <span className={`chip ${review.q7Confirmed >= review.need ? 'ok' : 'plain'}`}>⑦, 외부 양도 확인 {review.q7Confirmed}/{review.need}</span>
        {review.openSupplements > 0 && <span className="chip warn">보완 요청 {review.openSupplements}건 열림</span>}
      </div>
      {review.hold.held && (
        <div className="callout warn" style={{ marginTop: 10 }} data-testid="purchase-hold" data-hold={review.hold.code}>
          <div className="t">{review.hold.code === 'SupplementOpen' ? '보완 대기' : '매입 보류'} <span className="small sub">(체인 밖 규칙, 프로그램 상태 아님)</span></div>
          <p className="small" style={{ marginTop: 2 }}>{review.hold.reason}</p>
        </div>
      )}
      {review.records.length > 0 ? (
        <div className="tbl-wrap" style={{ marginTop: 10 }}>
          <table className="tbl small">
            <thead><tr><th>심사 담당</th><th>②</th><th>③</th><th>⑤</th><th>⑦</th><th>외부 양도</th><th>허가 지문</th><th>서명</th></tr></thead>
            <tbody>
              {review.records.map((r) => (
                <tr key={r.role} data-review-seat={r.seat}>
                  <td>{r.label ?? r.role} <span className="sub">(자리 {r.seat})</span></td>
                  <td>{MARK(r.q2)}</td><td>{MARK(r.q3)}</td><td>{MARK(r.q5)}</td><td>{MARK(r.q7)}</td><td>{MARK(r.ext)}</td>
                  <td>{r.permitMatch === null ? '맞춰 보지 않음' : r.permitMatch ? '같음' : '다름'}</td>
                  <td>{r.signed ? '있음' : '없음'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="small sub" style={{ marginTop: 8 }}>아직 저장한 점검표가 없습니다.</p>}
    </div>
  );
}

/** 보완 요청 목록. 그 채권의 업체는 여기서 회신한다(체인 밖, A-138) */
export function SupplementList({ items, fp, canAnswer = false }: { items: SupplementView[]; fp?: string; canAnswer?: boolean }) {
  const { api, txToast, bump } = useSession();
  const [text, setText] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const DOC: Record<string, string> = { permit: '적재허가서', receipt: '인수증', po: '발주서', invoice: '송장', debtor: '발주 회사 칸', other: '그 밖' };
  const answer = async (id: number) => {
    if (!fp) return;
    setBusy(id); setErr(null);
    const r = await api.answerSupplement(fp, id, text[id] ?? '');
    setBusy(null);
    txToast('보완 회신(체인 밖)', r, fp);
    if (!r.ok) setErr(r.error); else bump();
  };
  return (
    <div>
      <b style={{ fontSize: 14 }}>보완 요청</b>
      <ul className="list small" data-testid="supplements">
        {items.map((x) => (
          <li key={x.id} style={{ padding: '8px 0' }} data-supp-id={x.id} data-supp-status={x.status}>
            <div className="row between" style={{ gap: 8 }}>
              <span><b>{DOC[x.doc] ?? x.doc}</b>, {x.reason} <span className="sub">({x.byLabel ?? x.by}, {chainTime(x.ts)})</span></span>
              <span className={`chip ${x.status === 'open' ? 'warn' : 'ok'}`}>{x.status === 'open' ? '업체 회신 대기' : '회신함'}</span>
            </div>
            {x.answer && <p className="small sub" style={{ marginTop: 4 }}>업체 회신: {x.answer}{x.answeredTs ? `, ${chainTime(x.answeredTs)}` : ''}</p>}
            <p className="small" style={{ marginTop: 4 }} data-testid="supp-dates">
              반려(보완 요청) <b data-supp-rejected>{chainTime(x.ts)}</b>, 재접수 <b data-supp-resubmitted>{x.answeredTs ? chainTime(x.answeredTs) : '아직'}</b>
            </p>
            {canAnswer && x.status === 'open' && (
              <div className="row" style={{ marginTop: 6, gap: 8 }}>
                <input className="input" style={{ flex: '1 1 160px', minWidth: 0 }} aria-label="보완 회신" data-testid={`supp-answer-text-${x.id}`} value={text[x.id] ?? ''} onChange={(e) => setText((t) => ({ ...t, [x.id]: e.target.value }))} placeholder="예: 선명한 사본으로 다시 붙였습니다" maxLength={300} />
                <button type="button" className="btn small route" data-testid={`supp-answer-${x.id}`} disabled={busy !== null} onClick={() => answer(x.id)}>{busy === x.id && <Spinner />}고쳐서 다시 냈습니다</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {canAnswer && items.some((x) => x.status === 'open') && <p className="hint-line">서류를 고쳐 다시 붙인 뒤(인수증은 위의 "인수증 바꾸기", 발주서, 송장은 서류 칸) 회신하세요.</p>}
      <ErrorBox error={err} title="회신 거절" />
    </div>
  );
}

/** 일곱 질문(읽기 전용, A-033). ④는 늘 미확인이다 */
function SevenQuestions({ n }: { n: NoteDetail }) {
  const docOk = n.docVotes.length >= 2;
  const rv = n.review;
  const row = (no: string, q: string, a: ReactNode) => <li><span className="qn">{no}</span><span className="qt">{q}</span><span className="qa">{a}</span></li>;
  return (
    <Panel title="일곱 질문(읽기 전용)" meta="심사 담당이 대조 화면에서 답한 것을 모아 보입니다">
      <ol className="q7" data-testid="seven-questions">
        {row('①', '그 배가 부산항에 왔는가', <><span className="chip ok">입항 서명 있음</span> 운영자의 입항 서명이 있어야 등록됩니다 <Tag kind="chain" /></>)}
        {row('②', '적재가 허가됐는가', docOk ? <CopyCheckChip /> : <span className="chip plain">대조 전 {n.docVotes.length}/2</span>)}
        {row('③', '무엇을 받았는가', !n.receiptAttached ? <span className="chip warn">인수증 없음</span> : docOk ? <CopyCheckChip /> : <span className="chip plain">대조 전 {n.docVotes.length}/2</span>)}
        {row('④', '실제로 실렸는가', <><span className="chip warn">미확인</span> 세관 적재완료 자료를 맞추는 칸이 없습니다 <Tag kind="design" /></>)}
        {row('⑤', '누가 내기로 했는가', n.debtor.confirmed ? <><span className="chip ok">채무자 확정</span> {n.debtor.label}{n.debtor.key ? `, 지문 ${n.debtor.key.slice(0, 8)}` : ''}</> : <span className="chip plain">{n.debtor.label ? '미확정' : '발주 회사 칸 비움'}</span>)}
        {row('⑥', '지금 얼마가 남았는가', <><b className="num">{usd(n.face.usd - n.repaid.usd)}</b> 남음 <Tag kind="chain" /></>)}
        {row('⑦', '넘길 수 있는 채권인가', rv && rv.q7Confirmed >= rv.need ? <><span className="chip ok">확인 {rv.q7Confirmed}/{rv.need}</span> 양도 제한, 외부 양도 없음(체인 밖)</> : <><span className="chip warn">미확인{rv ? ` ${rv.q7Confirmed}/${rv.need}` : ''}</span> 프로그램에 칸이 없습니다{n.status === 'registered' ? ' → 매입 보류' : ''} <Tag kind="offchain" /></>)}
      </ol>
    </Panel>
  );
}
