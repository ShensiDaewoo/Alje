import { useEffect, useMemo, useRef, useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link, useLocation } from 'wouter';
import type { ApiError, BankApplyResult, BankStatementResult, MatchProposal, NoteX } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { Dialog, MoneyMove } from '../../components/Dialog';
import { AccountConsentWarning } from '../../components/Records';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import { toCsv } from '../../lib/csv';
import { chainTime, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { takeBankPrefill } from '../demo/DemoScene';
import { useBundles } from '../../api/bundles';
import { BriefWrap, BSum, Usd } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { OIco, ORows } from './mobile';

const CONF: Record<MatchProposal['confidence'], { chip: string; text: string }> = {
  exact: { chip: 'info', text: '금액, 참조 일치(확인 필요)' },
  charge: { chip: 'info', text: '수수료 허용폭 안(확인 필요)' },
  manual: { chip: 'warn', text: '사람 확인' },
  none: { chip: 'bad', text: '못 찾음' },
};

/** 은행 내역 CSV → 금액·참조로 후보 찾기 → 사람이 줄마다 확인해 고른 줄만 금고 상환으로 넣는다 */
export function Bank() {
  const { api, chainNow, bump, toast } = useSession();
  const { data: notes } = useData((a) => a.notes());
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<'match' | 'apply' | 'park' | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [res, setRes] = useState<BankStatementResult | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [applied, setApplied] = useState<BankApplyResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const mobile = useIsMobile();
  const bundles = useBundles();
  const [, go] = useLocation();
  const byFp = useMemo(() => new Map((notes ?? []).map((n) => [n.fp, n] as const)), [notes]);

  const load = (text: string, name: string | null) => { setCsv(text); setFileName(name); setRes(null); setApplied(null); setErr(null); };
  const onFile = async (f?: File) => { if (f) load(await f.text(), f.name); };
  // 시연 장면 화면이 넘겨 준 은행 내역(합성)이 있으면 채워 둔다
  useEffect(() => { const p = takeBankPrefill(); if (p) load(p.csv, p.name); }, []);

  const sample = () => {
    const open = (notes ?? []).filter((n) => (n.status === 'advanced' || n.status === 'overdue') && n.debtor.label).sort((x, y) => (y.advancedTs ?? 0) - (x.advancedTs ?? 0));
    // 은행 입금일은 한국 날짜로 적는다(서버는 날짜만 있으면 그날 끝, 한국 시각으로 본다)
    const d = new Date((chainNow() + 9 * 3600) * 1000).toISOString().slice(0, 10);
    const rows: (string | number)[][] = [['paid_on', 'remitter', 'amount', 'memo']];
    const left = (n: NoteX) => Math.round((n.face.usd - n.repaid.usd) * 100) / 100;
    const [a, b, c] = open;
    // 중개 은행 수수료: 허용폭(액면의 0.5%, 최대 $30) 안에서 $25까지
    const charge = (n: NoteX) => Math.min(25, Math.floor(n.face.usd / 200));
    if (a) rows.push([d, a.debtor.label!, left(a).toFixed(2), a.invoiceNo ?? '']);
    if (b) rows.push([d, b.debtor.label!, (left(b) - charge(b)).toFixed(2), `${b.invoiceNo ?? ''} LESS CHARGES`.trim()]);
    if (c) rows.push([d, c.debtor.label!, Math.round(left(c) / 2).toFixed(2), `PART PAYMENT ${c.invoiceNo ?? ''}`.trim()]);
    rows.push([d, 'UNKNOWN TRADING LTD(합성)', '1234.00', 'REF 0000']);
    load(toCsv(rows), '예시 은행 내역(합성).csv');
    if (!a) toast({ kind: 'info', title: '선지급한 열린 채권이 없어 모르는 송금 한 줄만 만들었습니다' });
  };

  const match = async () => {
    setBusy('match'); setErr(null); setApplied(null);
    try {
      const r = await api.bankStatements(csv);
      setRes(r);
      // 미리 고르지 않는다. 금액·참조가 맞아도 사람이 줄마다 확인하고 고른다(A-231)
      setSel(new Set());
    } catch (e) { setErr(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(null);
  };

  const chosen = res?.proposals.filter((p) => sel.has(p.row)) ?? [];
  // 둘째 길(업체 계좌로 받아 대조): 고른 줄의 업체에 수납 계좌 조회 동의 기록이 없으면 경고(A-047, 막지 않음)
  const chosenSuppliers = chosen.map((p) => (p.fp ? byFp.get(p.fp)?.supplier : undefined)).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const apply = async () => {
    setConfirm(false); setBusy('apply'); setErr(null);
    try {
      const out = await api.bankApply(chosen);
      setApplied(out);
      const done = new Set(out.filter((x) => x.result.ok).map((x) => x.row));
      setSel((s0) => new Set([...s0].filter((r) => !done.has(r))));
      const ok = done.size;
      toast({ kind: ok === out.length ? 'ok' : 'bad', title: `상환 ${ok}/${out.length}건 반영`, body: ok < out.length ? '거절된 건은 표에 까닭을 적었습니다' : '수수료 → 준비금 → 업체 몫으로 나눴습니다' });
      bump();
    } catch (e) { setErr(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(null);
  };
  const resultOf = (row: number) => applied?.find((x) => x.row === row)?.result;

  // 휴대폰 간단 화면: 맞은 건(금액과 참조가 맞은 줄)과 안 맞은 건으로만 나눠 보인다
  const props = res?.proposals ?? [];
  const isHit = (p: MatchProposal) => !!p.fp && (p.confidence === 'exact' || p.confidence === 'charge');
  const hits = props.filter(isHit);
  const todo = hits.filter((p) => !p.alreadyApplied && !resultOf(p.row)?.ok);
  const misses = props.filter((p) => !isHit(p));
  const nLines = Math.max(0, csv.trim().split('\n').length - 1);
  // 미리 고르지 않는다(A-231). 맞은 줄도 사람이 줄을 눌러 고른 것만 반영한다
  const togglePick = (row: number) => setSel((s) => { const n = new Set(s); if (n.has(row)) n.delete(row); else n.add(row); return n; });
  const picked = todo.filter((p) => sel.has(p.row));
  const shown = [...todo, ...props.filter((p) => !todo.includes(p))].slice(0, 3);
  // 안 맞은 줄을 입금 미배분으로 묶고 그 화면으로 간다(이미 묶은 줄은 건너뛴다)
  const toUnalloc = async () => {
    setBusy('park'); setErr(null);
    try {
      for (const p of misses) {
        const line = res?.lines.find((l) => l.row === p.row);
        const d = p.date ?? line?.date ?? '';
        const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
        try { await bundles.park({ paidOn, remitter: p.remitter ?? line?.remitter ?? '송금인 모름', amountUsd: p.amount.usd, memo: p.memo ?? line?.ref ?? '' }); }
        catch (e) { if (!(e instanceof ApiFailure && e.error.code === 'AlreadyApplied')) throw e; }
      }
      setBusy(null); go('/o/unallocated'); return;
    } catch (e) { setErr(e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) }); }
    setBusy(null);
  };
  const brief = !mobile ? null : (
    <>
      {!res ? <BSum k="올린 입금 내역" v={csv.trim() ? `${nLines}건` : '없음'} rows={fileName ? [['파일', fileName]] : undefined} />
        : <BSum k={`입금 ${props.length}건 가운데 맞은 건`} v={`${hits.length}건`} rows={applied ? [['반영한 건', `${applied.filter((x) => x.result.ok).length}건`]] : undefined} />}
      {res && props.length > 0 && (
        <ORows rows={shown.map((p) => {
          const line = res.lines.find((l) => l.row === p.row);
          const n = p.fp ? byFp.get(p.fp) : undefined;
          const r = resultOf(p.row);
          const hit = isHit(p);
          const label = p.noteLabel ?? (n ? `${n.vessel.label} 송장 ${n.line}` : '채권');
          const done = r?.ok || p.alreadyApplied;
          const can = todo.includes(p); const on = sel.has(p.row);
          return {
            key: p.row, ico: can ? <span className={`o-pick${on ? ' on' : ''}`} aria-hidden="true">{on && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}</span> : <OIco kind="coin" tone={r && !r.ok ? 'bad' : hit ? 'ok' : 'warn'} />,
            title: p.remitter ?? line?.remitter ?? `${p.row}행`, onClick: can ? () => togglePick(p.row) : undefined, pressed: can ? on : undefined,
            sub: r && !r.ok ? r.error.message : done ? `${label}에 반영됨` : hit ? `${label}과 맞음` : p.fp ? '사람 확인 필요' : '맞는 채권 못 찾음',
            subTone: r && !r.ok ? 'bad' as const : hit ? 'ok' as const : 'warn' as const, value: <Usd v={p.amount.usd} />,
          };
        })} />
      )}
      <input ref={mobile ? fileRef : undefined} type="file" accept=".csv,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0] ?? undefined)} />
      {err && <p className="o-err">{err.message}</p>}
      <div className="o-acts">
        {!csv.trim() && <button type="button" className="btn secondary" onClick={sample}>예시 내역 만들기 <Tag kind="synthetic" /></button>}
        {!csv.trim() && <button type="button" className="btn route" onClick={() => fileRef.current?.click()}>내역 파일 고르기</button>}
        {!!csv.trim() && !res && <button type="button" className="btn route" onClick={match} disabled={busy !== null}>{busy === 'match' && <Spinner />}대조하기</button>}
        {res && misses.length > 0 && <button type="button" className="btn secondary" onClick={toUnalloc} disabled={busy !== null}>{busy === 'park' && <Spinner />}안 맞은 {misses.length}건 보기</button>}
        {res && todo.length > 0 && <button type="button" className="btn route" onClick={() => setConfirm(true)} disabled={busy !== null || !picked.length} data-testid="bank-apply-m">{busy === 'apply' && <Spinner />}{picked.length ? `고른 ${picked.length}건 반영` : '맞은 줄을 눌러 고르세요'}</button>}
      </div>
    </>
  );

  const full = (
    <>
      <div className="page-head">
        <div>
          <p className="lead">채무자는 체인이 아니라 은행으로 송금합니다. 입금 내역을 올리면 송장번호와 금액이 맞는 채권 후보를 보여 줍니다. 맞다고 보이는 건도 사람이 건마다 확인하고 골라야 금고 상환으로 넣습니다. 입금일로 제때, 지연을 셉니다.</p>
        </div>
        <button type="button" className="btn secondary" onClick={sample} data-testid="bank-sample">예시 내역 만들기 <Tag kind="synthetic" /></button>
      </div>

      <div className={`dropzone${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files?.[0]); }}>
        <input ref={mobile ? undefined : fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0] ?? undefined)} />
        <p><b>은행 내역 CSV를 여기에 끌어 놓거나</b> <button type="button" className="btn small secondary" onClick={() => fileRef.current?.click()}>파일 고르기</button></p>
        <p className="small sub">칸: paid_on(입금일), remitter(송금인), amount(금액, US$), memo(적요). 한글 머리글 입금일, 송금인, 금액, 적요도 받습니다.</p>
        {fileName && <p className="small" style={{ marginTop: 6 }}>올린 파일: <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{fileName}</span>, {Math.max(0, csv.trim().split('\n').length - 1)}건</p>}
      </div>
      {csv && (
        <details>
          <summary className="small">CSV 내용 보기, 고치기</summary>
          <textarea className="input mono" style={{ width: '100%', minHeight: 120, marginTop: 8, fontSize: 13 }} value={csv} onChange={(e) => { setCsv(e.target.value); setRes(null); }} aria-label="은행 내역 CSV" />
        </details>
      )}
      <div className="row">
        <button type="button" className="btn route" onClick={match} disabled={!csv.trim() || busy !== null} data-testid="bank-match">{busy === 'match' && <Spinner />}대조하기</button>
        {res?.allowance && <span className="hint-line">은행 수수료 허용폭: 액면의 {res.allowance.bps / 100}%, 최대 ${res.allowance.maxUsd}. 그 안의 모자람은 받은 것으로 봅니다.</span>}
      </div>
      <ErrorBox error={err} />

      {res && sel.size > 0 && <AccountConsentWarning suppliers={chosenSuppliers} />}
      {res && (
        <Panel title="대조 결과" meta={`${res.proposals.length}건, ${sel.size}건 고름`} className="flush"
          actions={<button type="button" className="btn route" disabled={!sel.size || busy !== null} onClick={() => setConfirm(true)} data-testid="bank-apply">{busy === 'apply' && <Spinner />}고른 {sel.size}건 상환 넣기</button>}>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th><span className="sr-only">고르기</span></th><th>행</th><th>입금일, 송금인</th><th className="r">금액</th><th>적요</th><th>판정</th><th>맞춘 채권</th><th>결과</th></tr></thead>
              <tbody>
                {res.proposals.map((p) => {
                  const line = res.lines.find((l) => l.row === p.row);
                  const n = p.fp ? byFp.get(p.fp) : undefined;
                  const r = resultOf(p.row);
                  const c = CONF[p.confidence];
                  return (
                    <tr key={p.row} data-bank-row={p.row} data-confidence={p.confidence}>
                      <td><input type="checkbox" aria-label={`${p.row}행 고르기`} checked={sel.has(p.row)} disabled={!p.fp || p.alreadyApplied || !!r?.ok}
                        onChange={(e) => setSel((s) => { const x = new Set(s); if (e.target.checked) x.add(p.row); else x.delete(p.row); return x; })} /></td>
                      <td className="num">{p.row}</td>
                      <td>{p.date ?? line?.date}<div className="small sub">{p.remitter ?? line?.remitter}</div></td>
                      <td className="r num">{usd(p.amount)}{p.bankCharge.usd > 0 && <div className="small sub">+ 수수료 {usd(p.bankCharge)}</div>}</td>
                      <td className="small mono">{p.memo ?? line?.ref}</td>
                      <td><span className={`chip ${c.chip}`}>{p.label || c.text}</span>{p.why && <div className="small sub" style={{ marginTop: 3, maxWidth: 260 }}>{p.why}</div>}{p.alreadyApplied && <div className="small sub">이미 반영한 송금입니다</div>}</td>
                      <td>{p.fp ? <Link href={`/notes/${p.fp}`}>{p.noteLabel ?? (n ? `${n.vessel.label}, 송장 ${n.line}` : '채권')}</Link> : <span className="sub">-</span>}
                        {(p.remaining || n) && <div className="small sub">남은 액면 {usd(p.remaining ?? (n ? n.face.usd - n.repaid.usd : 0))}{p.invoiceNo ? `, ${p.invoiceNo}` : ''}</div>}</td>
                      <td>{r ? (r.ok ? <span className="chip ok">반영됨</span> : <ErrorBox error={r.error} />) : <span className="small sub">{p.paidOnAdjusted ? '입금일 맞춤' : ''}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );

  return (
    <div className="page stack">
      <RoleHint kinds={['admin']} label="매입 금융회사(관리자)" />
      <Hero title={<>은행 내역 대조</>} />
      {mobile ? <BriefWrap more={props.length > 3 ? `${props.length}건 모두 보기` : '자세히 보기'} brief={brief}><div className="o-full">{full}</div></BriefWrap> : full}

      <Dialog open={confirm} title={`상환 ${chosen.length}건을 금고에 넣습니다`} onClose={() => setConfirm(false)}
        footer={<><button type="button" className="btn secondary" onClick={() => setConfirm(false)}>그만두기</button><button type="button" className="btn route" onClick={apply} data-confirm="bank-apply">상환 넣기</button></>}>
        <AccountConsentWarning suppliers={chosenSuppliers} />
        <p>건마다 상환 거래 하나를 보냅니다. 액면을 다 받은 채권은 닫히고, 받은 돈은 아래 차례로 나뉩니다.</p>
        <MoneyMove rows={[
          ['합계 입금', <b className="num" key="a">{usd(chosen.reduce((a, p) => a + p.amount.usd, 0))}</b>],
          ['은행 수수료로 볼 몫', <span className="num" key="b">{usd(chosen.reduce((a, p) => a + p.bankCharge.usd, 0))}</span>],
          ['1. 수수료', '등급별 수수료율로 먼저 뗍니다(30%는 운영 몫)'],
          ['2. 선지급 원금', '풀로 돌아옵니다'],
          ['3. 업체 몫', '나머지에서 액면의 2%를 유보금으로 쌓고 업체에 보냅니다'],
        ]} />
        <p className="small sub" style={{ marginTop: 8 }}>입금일: {chosen[0] ? chainTime(chosen[0].paidOn) : '-'}{chosen.length > 1 ? ' 외' : ''}. 만기+유예 뒤 입금이면 지연으로 셉니다.</p>
      </Dialog>
    </div>
  );
}
