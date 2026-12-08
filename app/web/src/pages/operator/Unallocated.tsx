// 입금 미배분(G-035): 은행 내역 한 줄을 "미배분"으로 묶어 두고 송장별 금액을 나눠 적는다.
// 합이 입금액과 같을 때만 송장마다 기존 상환(repay_note)을 같은 입금일·같은 송금 참조로 넣는다. 같은 송금 참조는 한 번만.
// 나누는 동안의 보류는 이 앱 화면의 표시다(프로그램 상태가 아님. set_hold 명령은 설계).
import { useState } from 'react';
import { Link } from 'wouter';
import { Hero } from '../../components/Hero';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import { useBundles, type UnallocCandidate, type UnallocItem } from '../../api/bundles';
import { ApiFailure, type ApiError } from '../../api/types';
import { usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import '../supplier/receivables.css';
import { SubScreen, Usd } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { OHero, OIco, ORows } from './mobile';

const toErr = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const STATUS: Record<UnallocItem['status'], string> = { open: '미배분', partial: '일부 반영', applied: '반영함', cancelled: '거둠' };
const toCents = (s: string) => { const t = s.replace(/[,$\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN; };

export function Unallocated() {
  const { role, bump, toast } = useSession();
  const b = useBundles();
  const admin = role?.kind === 'admin';
  const ok = admin || role?.kind === 'attestor';
  const { data, error, loading, reload } = useData(() => (ok ? b.unallocated() : Promise.resolve(null)), [b, ok]);
  const [line, setLine] = useState({ paidOn: kstToday(), remitter: '', amountUsd: '', memo: '', ref: '' });
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const mobile = useIsMobile();
  const [fullView, setFullView] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  if (role && !ok) return <div className="page"><RoleHint kinds={['admin']} label="매입 금융회사" /></div>;

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr(null); setMsg(null);
    try { await fn(); } catch (e) { setErr(toErr(e)); }
    setBusy(null);
    reload();
  };
  const park = (useCsv: boolean) => run('park', async () => {
    const r = await b.park(useCsv ? { csv } : { ...line, amountUsd: Number(line.amountUsd.replace(/[,$\s]/g, '')) });
    setMsg(`미배분으로 묶음: ${r.added.map((i) => `${i}번`).join(', ') || '없음'}${r.skipped.length ? `, 건너뜀 ${r.skipped.map((s) => `${s.row}행(${s.why})`).join(', ')}` : ''}`);
    if (!useCsv) setLine({ paidOn: kstToday(), remitter: '', amountUsd: '', memo: '', ref: '' }); else setCsv('');
  });

  // 휴대폰: 열린 미배분 한 건과 금액이 가까운 채권 셋. 하나를 골라 입금 전액을 그 채권에 붙인다
  if (mobile && !fullView) {
    const opens = (data?.items ?? []).filter((x) => x.status === 'open');
    const it = opens[0];
    const cands = it ? [...(data?.candidates ?? [])].sort((x, y) => Math.abs(x.remaining.usd - it.amount.usd) - Math.abs(y.remaining.usd - it.amount.usd)).slice(0, 3) : [];
    const same = (c: UnallocCandidate) => it && Math.round(c.remaining.usd * 100) === Math.round(it.amount.usd * 100);
    const chosen = cands.find((c) => c.fp === pick) ?? (cands[0] && same(cands[0]) ? cands[0] : undefined);
    const attach = () => it && chosen && run(`apply${it.id}`, async () => {
      await b.split(it.id, { items: [{ fp: chosen.fp, amountUsd: it.amount.usd }] });
      const r = await b.apply(it.id);
      if (r.ok) { toast({ kind: 'ok', title: '입금을 채권에 붙였습니다', body: chosen.label }); setPick(null); }
      else setErr(r.error ?? { code: 'Failed', message: '반영하지 못했습니다.' });
      bump();
    });
    const e = error ?? err;
    return (
      <SubScreen back={admin ? '/o/bank' : '/'} title="주인 못 찾은 입금" count={opens.length > 1 ? `${opens.length}건 가운데 첫째` : undefined} foot={(
        <>
          {e && <p className="sub-err">{e.message}</p>}
          <button type="button" className="btn secondary" onClick={() => setFullView(true)}>자세히 보기</button>
          {it && admin ? <button type="button" className="btn route" disabled={!!busy || !chosen} onClick={attach}>{busy && <Spinner />}이 채권에 붙이기</button>
            : admin ? <Link href="/o/bank" className="btn route">은행 내역 대조</Link> : null}
        </>
      )}>
        {loading && !data ? <Loading what="입금 미배분" /> : !it ? <div className="b-card b-empty"><b>주인 못 찾은 입금이 없습니다</b></div> : (
          <>
            <OHero k={`${it.paidOn}, ${it.remitter}`} v={<Usd v={it.amount.usd} cents={!Number.isInteger(it.amount.usd)} />} />
            <div className="o-q">어느 채권 돈입니까?</div>
            {cands.length === 0 ? <div className="b-card b-empty"><b>붙일 수 있는 열린 채권이 없습니다</b></div> : (
              <ORows cards rows={cands.map((c) => {
                const d = Math.abs(c.remaining.usd - it.amount.usd);
                return {
                  key: c.fp, ico: <OIco kind="ship" />, title: c.debtor, pressed: chosen?.fp === c.fp, onClick: () => setPick(c.fp),
                  sub: <>{same(c) ? '금액 같음' : <>금액 <Usd v={d} cents={!Number.isInteger(d)} /> 차이</>}{c.status === 'overdue' ? ', 연체 표시' : ''}</>, subTone: same(c) ? 'ok' as const : undefined,
                  value: <Usd v={c.remaining.usd} cents={!Number.isInteger(c.remaining.usd)} />,
                };
              })} />
            )}
          </>
        )}
      </SubScreen>
    );
  }

  return (
    <div className="page stack" data-testid="unalloc-page">
      <Hero title={<>입금 미배분</>} />
      <div className="page-head">
        <div>
          <p className="lead">한 번에 들어온 입금을 여러 송장에 나눕니다. <Tag kind="offchain" /> <Tag kind="synthetic" /></p>
        </div>
      </div>
      <div className="callout land">
        <p className="small" data-testid="unalloc-note">{data?.note ?? '합이 입금액과 같을 때만 반영합니다.'}</p>
        <p className="small" style={{ marginTop: 4 }} data-testid="unalloc-hold-note">{data?.holdNote ?? ''} <Tag kind="design" /></p>
      </div>
      <ErrorBox error={error ?? err} />
      {msg && <p className="small" data-testid="unalloc-msg">{msg}</p>}

      {admin && (
        <Panel title="은행 내역 한 줄을 미배분으로 묶기">
          <div className="grid-2e" style={{ gap: 10 }}>
            <div className="field"><label htmlFor="ua-date">입금일</label><input id="ua-date" className="input" type="date" value={line.paidOn} onChange={(e) => setLine({ ...line, paidOn: e.target.value })} /></div>
            <div className="field"><label htmlFor="ua-remitter">송금인</label><input id="ua-remitter" className="input" value={line.remitter} onChange={(e) => setLine({ ...line, remitter: e.target.value })} /></div>
            <div className="field"><label htmlFor="ua-amount">금액(USD)</label><input id="ua-amount" className="input" inputMode="decimal" value={line.amountUsd} onChange={(e) => setLine({ ...line, amountUsd: e.target.value })} /></div>
            <div className="field"><label htmlFor="ua-ref">송금 참조</label><input id="ua-ref" className="input" value={line.ref} onChange={(e) => setLine({ ...line, ref: e.target.value })} /></div>
            <div className="field"><label htmlFor="ua-memo">적요</label><input id="ua-memo" className="input" value={line.memo} onChange={(e) => setLine({ ...line, memo: e.target.value })} /></div>
          </div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button type="button" className="btn route" disabled={!!busy || !line.remitter.trim() || !line.amountUsd.trim()} onClick={() => park(false)} data-testid="unalloc-park">{busy === 'park' && <Spinner />}미배분으로 묶기</button>
          </div>
          <details style={{ marginTop: 10 }}>
            <summary className="small">은행 내역 CSV로 여러 줄 묶기</summary>
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="ua-csv">paid_on, remitter, amount, memo, ref</label>
              <textarea id="ua-csv" className="input mono" rows={4} spellCheck={false} value={csv} onChange={(e) => setCsv(e.target.value)} />
            </div>
            <button type="button" className="btn small secondary" style={{ marginTop: 6 }} disabled={!!busy || !csv.trim()} onClick={() => park(true)} data-testid="unalloc-park-csv">CSV 행마다 묶기</button>
          </details>
        </Panel>
      )}

      {loading && !data && <Loading what="입금 미배분" />}
      {data && data.items.length === 0 && <Empty title="미배분 입금이 없습니다">은행 내역 대조에서 맞추지 못한 입금이나 여러 송장을 한 번에 낸 입금을 여기에 묶습니다.</Empty>}
      {data && data.items.map((it) => (
        <Item key={it.id} it={it} candidates={data.candidates} admin={admin} busy={busy}
          onSplit={(items) => run(`split${it.id}`, async () => { await b.split(it.id, { items }); setMsg(`미배분 ${it.id}번 나눔을 적었습니다.`); bump(); })}
          onApply={() => run(`apply${it.id}`, async () => {
            const r = await b.apply(it.id);
            if (r.ok) { setMsg(`미배분 ${it.id}번을 반영했습니다(송장 ${r.item.splits.length}건).`); toast({ kind: 'ok', title: `미배분 ${it.id}번 반영`, body: '송장마다 상환을 보냈습니다.' }); }
            else setErr(r.error ?? { code: 'Failed', message: '일부를 반영하지 못했습니다.' });
            bump();
          })}
          onCancel={() => run(`cancel${it.id}`, async () => { await b.cancel(it.id); setMsg(`미배분 ${it.id}번을 거뒀습니다.`); bump(); })} />
      ))}
      {mobile && <button type="button" className="btn secondary wide" onClick={() => { setFullView(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
    </div>
  );
}

function Item({ it, candidates, admin, busy, onSplit, onApply, onCancel }: {
  it: UnallocItem; candidates: UnallocCandidate[]; admin: boolean; busy: string | null;
  onSplit: (items: { fp: string; amountUsd: number }[]) => void; onApply: () => void; onCancel: () => void;
}) {
  const saved = Object.fromEntries(it.splits.map((s) => [s.fp, String(s.amount.usd)]));
  const [amt, setAmt] = useState<Record<string, string>>(saved);
  const open = it.status === 'open';
  const rows: { fp: string; label: string; remaining?: { usd: number } }[] = open
    ? [...candidates, ...it.splits.filter((s) => !candidates.some((c) => c.fp === s.fp)).map((s) => ({ fp: s.fp, label: s.noteLabel ?? s.fp.slice(0, 12), remaining: s.remaining }))]
    : it.splits.map((s) => ({ fp: s.fp, label: s.noteLabel ?? s.fp.slice(0, 12), remaining: s.remaining }));
  const entered = Object.entries(amt).filter(([, v]) => v.trim() !== '' && Number(v) !== 0);
  const cents = entered.reduce((a, [, v]) => a + (Number.isNaN(toCents(v)) ? NaN : toCents(v)), 0);
  const diff = Math.round(it.amount.usd * 100) - cents;
  return (
    <Panel title={`미배분 ${it.id}번, ${STATUS[it.status]}`} meta={`입금일 ${it.paidOn}, ${it.remitter}, ${usd(it.amount)}${it.ref ? `, 참조 ${it.ref}` : ''}`} className="flush">
      <div className="pb" data-unalloc={it.id} data-status={it.status}>
        <p className="tiny sub" style={{ overflowWrap: 'anywhere' }}>송금 참조 해시 {it.remitRef.slice(0, 16)}…, 적요 {it.memo || '—'}, 저장한 나눔 합 {usd(it.sum)}, 차이 <b data-testid="unalloc-diff">{usd(it.diff)}</b></p>
        {rows.length === 0 && <p className="small">나눌 수 있는 열린 채권이 없습니다.</p>}
        <div className="rcv-split" style={{ marginTop: 8 }}>
          {rows.map((r) => {
            const s = it.splits.find((x) => x.fp === r.fp);
            return (
              <div key={r.fp} style={{ display: 'contents' }}>
                <span className="small" style={{ overflowWrap: 'anywhere' }}>{r.label}{r.remaining ? <span className="tiny sub">, 남음 {usd(r.remaining.usd)}</span> : null}{s?.applied ? <span className="tiny" style={{ color: 'var(--ok)' }}>, 반영함</span> : s?.error ? <span className="tiny" style={{ color: 'var(--bad)' }}>, {s.error.message}</span> : null}</span>
                {open && admin
                  ? <input className="input num" inputMode="decimal" aria-label={`${r.label} 나눌 금액`} data-split-fp={r.fp} value={amt[r.fp] ?? ''} onChange={(e) => setAmt({ ...amt, [r.fp]: e.target.value })} />
                  : <span className="num small">{s ? usd(s.amount) : '—'}</span>}
              </div>
            );
          })}
        </div>
        {open && admin && (
          <>
            <p className="small" style={{ marginTop: 8 }} data-testid="unalloc-live">적은 합 {Number.isNaN(cents) ? '금액을 읽을 수 없음' : usd(cents / 100)}, 입금액과 차이 {Number.isNaN(diff) ? '—' : usd(diff / 100)}{!Number.isNaN(diff) && diff !== 0 ? ' (합이 같아야 반영합니다)' : ''}</p>
            <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn small secondary" disabled={!!busy || !entered.length || Number.isNaN(cents)} data-testid="unalloc-split" onClick={() => onSplit(entered.map(([fp, v]) => ({ fp, amountUsd: Number(v.replace(/[,$\s]/g, '')) })))}>{busy === `split${it.id}` && <Spinner />}나눔 적기(보류 표시)</button>
              <button type="button" className="btn small route" disabled={!!busy || !it.splits.length} data-testid="unalloc-apply" onClick={onApply}>{busy === `apply${it.id}` && <Spinner />}송장마다 반영</button>
              <button type="button" className="btn small secondary" disabled={!!busy} data-testid="unalloc-cancel" onClick={onCancel}>{busy === `cancel${it.id}` && <Spinner />}거두기</button>
            </div>
          </>
        )}
        {it.status === 'partial' && admin && <button type="button" className="btn small route" style={{ marginTop: 6 }} disabled={!!busy} data-testid="unalloc-apply" onClick={onApply}>남은 나눔 다시 반영</button>}
      </div>
    </Panel>
  );
}
