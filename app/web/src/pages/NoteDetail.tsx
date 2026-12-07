import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import type { ApiError, FileRef, NoteDetail } from '../api/types';
import { ActionBar } from '../components/ActionBar';
import { homeOf } from '../components/Shell';
import { ErrorBox, Fig, GradeBadge, Ledger, Loading, Panel, Spinner, StatusChip, Tag } from '../components/ui';
import { nextStepText, plannedSteps, Wake } from '../components/Wake';
import { LinkTable } from '../components/DemoParts';
import { readFileForUpload } from '../lib/files';
import { chainTime, pct, relDays, short, usd } from '../lib/format';
import { useChainNow, useData, useSession } from '../lib/session';

export const EVIDENCE_LABEL = ['증빙 없음(대조 전)', '서류 대조(두 사람)', '선장 서명'];
export const RECIPIENT_LABEL = { buyer: '발주 법인', owner: '선장 및 선주', charterer: '용선자·관리회사' } as const;
const FILE_LABEL: Record<FileRef['kind'], string> = { permit: '적재허가서(가린 사본)', po: '발주서', invoice: '송장', receipt: '인수증' };

/** 체인 탐색기 주소. 로컬 검증기면 사용자 지정 RPC로 연다 */
export function useTxHref() {
  const { mode, health } = useSession();
  if (mode === 'mock' || !health?.rpc) return undefined;
  const cluster = health.cluster === 'devnet' ? 'cluster=devnet' : `cluster=custom&customUrl=${encodeURIComponent(health.rpc)}`;
  return (tx: string) => (tx && !tx.startsWith('mock') ? `https://explorer.solana.com/tx/${tx}?${cluster}` : undefined);
}

export function NoteDetailPage({ fp }: { fp: string }) {
  const { role, spd } = useSession();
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
  if (error && !n) return <div className="page"><ErrorBox error={error} title="채권을 읽지 못했습니다" /></div>;
  if (!n) return <div className="page"><Loading what="채권" /></div>;
  const plan = plannedSteps(n);
  const next = nextStepText(n);
  const mine = role?.kind === 'supplier' && role.pubkey === n.supplier.pubkey;
  const back = role?.kind === 'supplier' ? '/s/notes' : role?.kind === 'attestor' ? '/a' : role?.kind === 'admin' ? '/o/notes' : homeOf(role?.kind);
  const open = n.status === 'registered' || n.status === 'advanced' || n.status === 'overdue' || n.status === 'disputed';

  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <div className="crumb"><Link href={back}>채권 목록</Link><span>/</span><span className="mono">{short(n.fp, 8, 6)}</span></div>
          <h1 className="row" style={{ gap: 12 }}>{n.vessel.label ?? '배'} · 줄 {n.line} <StatusChip status={n.status} impaired={n.impaired} /></h1>
          <p className="lead">
            {n.supplier.label ?? short(n.supplier.pubkey)} → {n.debtor.label ?? '발주 회사 칸 비움'} · 허가 <span className="mono">{n.offchain?.permitNoMasked ?? n.permitNo ?? short(n.permitKey, 8, 4)}</span> <Tag kind="synthetic" />
          </p>
        </div>
        {role?.kind === 'attestor' && n.status === 'registered' && n.docVotes.length < 2 && <Link href={`/a/review/${n.fp}`} className="btn route">대조 화면 열기</Link>}
      </div>

      {next && (
        <div className={`callout ${n.status === 'overdue' || n.status === 'disputed' || n.impaired ? 'warn' : ''}`} data-testid="next-step">
          <div className="t">다음 할 일</div>
          <p style={{ marginTop: 2 }}>{next}</p>
        </div>
      )}

      <Panel title="지금 할 수 있는 일" meta={`${role?.label ?? '역할'} 기준 · 막힌 단추는 까닭을 함께 적습니다`}>
        <ActionBar note={n} />
      </Panel>

      <Ledger cols={5}>
        <Fig k={<>액면 <Tag kind="chain" /></>} v={usd(n.face)} d={n.invoiceNo ? `송장 ${n.invoiceNo}` : undefined} />
        <Fig k="선지급" v={n.advance.usd > 0 ? usd(n.advance) : '-'} d={n.advanceRateBps ? `${pct(n.advanceRateBps)}${n.advance.usd > 0 ? '' : ' · 지금 사면'}${n.advancedTs ? ` · ${chainTime(n.advancedTs)}` : ''}` : '사기 전'} />
        <Fig k="받은 돈" v={usd(n.repaid)} d={n.bankCharge.usd > 0 ? `은행 수수료 ${usd(n.bankCharge)} 허용` : n.paidOn ? `입금일 ${chainTime(n.paidOn)}` : '아직 없음'} />
        <Fig k="수수료" v={n.feeBps ? pct(n.feeBps) : '-'} d="받은 돈에서 먼저 뗍니다" />
        <Fig k="만기" v={relDays(n.dueTs, now, spd)} d={`${chainTime(n.dueTs)}${n.impaired ? ' · 손상 처리됨' : ''}`} />
      </Ledger>

      <LinkTable n={n} now={now} />

      <div className="grid-2">
        <Panel title="항적" meta="지나온 길(실선)과 남은 길(점선). 거절도 기록합니다.">
          <Wake items={n.timeline} plan={open ? plan : []} now={now} spd={spd} txHref={txHref} />
        </Panel>
        <div className="stack">
          <Panel title="당사자와 값">
            <dl className="kv">
              <dt>업체</dt><dd>{n.supplier.label ?? short(n.supplier.pubkey)}</dd>
              <dt>배</dt><dd><Link href={`/p/vessels/${n.vessel.key}`}>{n.vessel.label ?? short(n.vessel.key)}</Link> {n.vessel.grade && <GradeBadge grade={n.vessel.grade} score={n.vessel.score} />}</dd>
              <dt>돈 낼 회사</dt>
              <dd>
                {n.debtor.key ? <Link href={`/p/debtors/${n.debtor.key}`}>{n.debtor.label ?? short(n.debtor.key)}</Link> : <span style={{ color: 'var(--warn)' }}>{n.debtor.label ?? '발주 회사 칸 비움'}</span>}
                {' '}{n.debtor.confirmed ? <span className="chip ok">확인됨</span> : <span className="chip plain">미확정</span>} {n.debtor.grade && <GradeBadge grade={n.debtor.grade} score={n.debtor.score} />}
              </dd>
              <dt>송장 수신인</dt><dd>{n.recipient ? RECIPIENT_LABEL[n.recipient] : n.ownerOrdered ? '선장 및 선주' : '발주 법인'}{n.ownerOrdered && <span className="small sub"> · 선지급 5%p 깎음</span>}</dd>
              <dt>증빙 등급</dt><dd>{EVIDENCE_LABEL[n.evidence] ?? n.evidence}</dd>
              <dt>인도 시각</dt><dd>{chainTime(n.deliveryTs)}</dd>
            </dl>
          </Panel>
          <Panel title="서명" meta="검증 키 자리 1·2(심사 담당), 자리 0(운영자)">
            <Seats label="서류 대조" votes={n.docVotes} />
            {(n.paidVotes.length > 0 || (n.status === 'repaid' && n.advance.usd === 0)) && <div style={{ marginTop: 12 }}><Seats label="입금 확인" votes={n.paidVotes} /></div>}
            {n.disputeVotes.length > 0 && <div style={{ marginTop: 12 }}><Seats label="분쟁 제기" votes={n.disputeVotes} /></div>}
          </Panel>
          <Files n={n} mine={mine} />
          {n.offchain?.permitFields && (
            <Panel title={<>허가서 칸 <Tag kind="offchain" /></>} meta="업체가 옮겨 적은 값">
              <dl className="kv">
                <dt>① 신청번호</dt><dd className="mono">{n.offchain.permitFields.permitNoMasked ?? n.offchain.permitNoMasked}</dd>
                <dt>⑨ 최종입항신고번호</dt><dd className="mono">{n.offchain.permitFields.entryNo ?? '-'}</dd>
                <dt>⑩ 선명 · ⑬ 국적</dt><dd>{n.offchain.permitFields.vesselName ?? '-'} · {n.offchain.permitFields.nationality ?? '-'}</dd>
                <dt>금액합계</dt><dd className="num">{usd(n.offchain.permitFields.totalFace)}</dd>
                <dt>선장 확인란</dt><dd>{n.offchain.permitFields.master?.title} {n.offchain.permitFields.master?.name}{n.offchain.permitFields.master?.stamp ? ' · 스탬프 있음' : ''}</dd>
              </dl>
            </Panel>
          )}
        </div>
      </div>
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
            <div><b>자리 {s}</b><span>{s === 0 ? '운영자' : `심사 담당 ${s}`} · {votes.includes(s) ? '서명함' : '기다림'}{me === s ? ' · 나' : ''}</span></div>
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
              <span>{FILE_LABEL[f.kind]}{f.masked ? ' · 가림' : ''} <span className="sub">{f.name}</span></span>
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
