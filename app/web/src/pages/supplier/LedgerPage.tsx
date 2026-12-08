// 업체 자신의 장부 맞춰 보기(B-061 · A-166 · A-014 · A-168 · A-127 · A-123) + 배 제재 명단 확인(A-171).
// 매출 장부와 은행 입금 내역을 tools/reconcile.py 로 맞춰 보고 입금됨/입금 대기/만기 지남을 보인다.
// 체인에 보내지 않고 점수에 들어가지 않는다. 여기서 양식 7 초안도 내려받는다(tools/form7.py).
import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { OwnAlerts } from './OwnAlerts';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import {
  LEDGER_NOTE, LEDGER_STATE_LABEL, SCREEN_NOTE, useGate1,
  type LedgerInput, type LedgerResult, type LedgerState, type ScreenResult,
} from '../../api/gate1';
import { ApiFailure, type ApiError } from '../../api/types';
import { downloadText, toCsv } from '../../lib/csv';
import { useSession } from '../../lib/session';
import { FORM7_TITLE } from './Form7Preview';
import { BEmpty, BriefWrap, SRows } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import './supplier.css';

const STATE_CHIP: Record<LedgerState, string> = { paid: 'ok', paidLate: 'paidLate', partial: 'warn', unpaid: 'info', overdue: 'bad' };
const STATES: LedgerState[] = ['paid', 'paidLate', 'partial', 'unpaid', 'overdue'];
const KIND_LABEL: Record<string, string> = { 자동: '도구가 맞춤', 사람: '사람이 볼 것', 대기: '만기 전' };
const toErr = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const STATE_TONE: Record<LedgerState, 'ok' | 'warn' | 'bad' | undefined> = { paid: 'ok', paidLate: 'warn', partial: 'warn', unpaid: undefined, overdue: 'bad' };

/** 휴대폰의 장부 대조(시안 Ledger): 맞춰 본 송장 수, 상태별 막대, 상태 다섯 줄, 아래 단추 하나 */
function LedgerBrief({ res, busy, onRun, onDl }: { res: LedgerResult | null; busy: boolean; onRun: () => void; onDl: () => void }) {
  if (!res) {
    return (
      <>
        <BEmpty><b>아직 맞춰 보지 않았습니다</b></BEmpty>
        <button type="button" className="btn route wide b-cta" onClick={onRun} disabled={busy}>{busy && <Spinner />}앱 채권으로 맞춰 보기</button>
      </>
    );
  }
  const c = res.counts;
  const done = c.paid + c.paidLate;
  const wait = c.partial + c.unpaid;
  return (
    <>
      <section className="ms-card">
        <span className="ms-k">맞춰 본 송장, 기준일 {res.asof}</span>
        <b className="ms-v num">{res.summary.invoices}<span className="u">건</span></b>
        <div className="ms-bar" aria-hidden="true">
          {done > 0 && <i style={{ flexGrow: done }} />}
          {wait > 0 && <i className="wk" style={{ flexGrow: wait }} />}
          {c.overdue > 0 && <i className="past" style={{ flexGrow: c.overdue }} />}
        </div>
        <div className="ms-legend num"><span>입금 {done}건</span><span>대기 {wait}건</span><span className={c.overdue > 0 ? 'past' : ''}>지남 {c.overdue}건</span></div>
      </section>
      <SRows rows={STATES.map((s) => ({ k: LEDGER_STATE_LABEL[s], v: <span className="num">{c[s]}건</span>, strong: true, tone: c[s] > 0 ? STATE_TONE[s] : undefined }))} />
      <button type="button" className="btn route wide b-cta" onClick={onDl}>CSV 내려받기</button>
    </>
  );
}

type Box = 'permits' | 'invoices' | 'bank' | 'aliases';
const BOXES: { k: Box; label: string; help: string }[] = [
  { k: 'invoices', label: '매출 장부(송장)', help: 'invoice_no, permit_no, line_no, debtor, amount, issued_on, due_on' },
  { k: 'bank', label: '은행 입금 내역', help: 'paid_on, remitter, amount, memo' },
  { k: 'permits', label: '적재허가 송장', help: 'permit_no, line_no, vessel, loaded_on, amount, buyer (+ permit_total, krw, source_file, source_page)' },
];

export function SupplierLedger() {
  const { role, api } = useSession();
  const g = useGate1();
  const [inp, setInp] = useState<LedgerInput & { aliases: string; asof: string; bankCharge: string }>({ permits: '', invoices: '', bank: '', aliases: '', asof: kstToday(), bankCharge: '0' });
  const [label, setLabel] = useState<string | null>(null);
  const [res, setRes] = useState<LedgerResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [f7msg, setF7msg] = useState<string | null>(null);
  const mobile = useIsMobile();
  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await fn(); } catch (e) { setError(toErr(e)); }
    setBusy(null);
  };
  const load = (src: 'sample' | 'app') => run(src, async () => {
    const t = src === 'sample' ? await g.ledgerSample() : await g.ledgerFromApp();
    setInp({ permits: t.permits, invoices: t.invoices, bank: t.bank, aliases: t.aliases, asof: t.asof, bankCharge: t.bankCharge });
    setLabel(t.label); setRes(null); setF7msg(null);
  });
  const reconcile = () => run('rec', async () => { setRes(await g.reconcileLedger(inp)); });
  // 휴대폰의 한 번 누르기: 앱에 올린 채권으로 칸을 채우고 바로 맞춰 본다
  const runApp = () => run('quick', async () => {
    const t = await g.ledgerFromApp();
    const next = { permits: t.permits, invoices: t.invoices, bank: t.bank, aliases: t.aliases, asof: t.asof, bankCharge: t.bankCharge };
    setInp(next); setLabel(t.label); setF7msg(null);
    setRes(await g.reconcileLedger(next));
  });
  const form7 = () => run('f7', async () => {
    const out = await g.ledgerForm7(inp);
    downloadText(out.filename, out.csv);
    void g.recordOutput('ledger-form7').catch(() => undefined);
    const krw = out.krwFrom === 'ledger' ? '원화는 장부의 krw 칸' : out.krwFrom === 'mixed' ? '원화는 장부 krw 칸과 시연 환율이 섞임' : '원화는 시연 환율';
    setF7msg(`${out.kept.length}행을 담았습니다(뺀 행 ${out.dropped.length}). ${krw}.`);
  });
  const dl = (kind: 'ledger-csv' | 'ledger-md') => {
    if (!res) return;
    if (kind === 'ledger-csv') downloadText(`장부대조_${res.asof}.csv`, res.csv);
    else downloadText(`장부대조_${res.asof}.md`, res.markdown, 'text/markdown;charset=utf-8');
    void g.recordOutput(kind).catch(() => undefined);
  };
  const readFile = (k: Box) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((t) => { setInp((x) => ({ ...x, [k]: t })); setRes(null); });
    e.target.value = '';
  };
  const ready = inp.invoices.trim() && inp.permits.trim();

  return (
    <div className="page stack">
      <Hero title={<>내 장부 맞춰 보기</>} />
      <BriefWrap brief={mobile ? <><ErrorBox error={error} /><LedgerBrief res={res} busy={!!busy} onRun={runApp} onDl={() => dl('ledger-csv')} /></> : null}>
      <div className="stack">
      <div className="page-head">
        <div>
          <p className="lead">매출 장부와 은행 입금 내역을 나란히 놓고 송장마다 입금됐는지, 기다리는지, 만기가 지났는지 봅니다. <Tag kind="offchain" /></p>
        </div>
        <div className="row">
          <button type="button" className="btn secondary" onClick={() => load('sample')} disabled={!!busy} data-testid="ledger-sample">{busy === 'sample' && <Spinner />}합성 예시 넣기</button>
          <button type="button" className="btn secondary" onClick={() => load('app')} disabled={!!busy} data-testid="ledger-from-app">{busy === 'app' && <Spinner />}앱에 올린 채권으로 채우기</button>
        </div>
      </div>
      <div className="callout land">
        <div className="t">업체 자신의 기록입니다 <Tag kind="synthetic" /></div>
        <p className="small" style={{ marginTop: 4 }} data-testid="ledger-note">{LEDGER_NOTE}</p>
      </div>
      <ErrorBox error={error} />

      <Panel title="넣을 표" meta={label ?? 'CSV 글을 붙여 넣거나 파일을 고릅니다. 첫 줄은 칸 이름'}>
        <div className="ledger-inputs">
          {BOXES.map((b) => (
            <div className="field" key={b.k}>
              <label htmlFor={`ledger-${b.k}`}>{b.label}</label>
              <textarea id={`ledger-${b.k}`} className="input mono" spellCheck={false} value={inp[b.k]} onChange={(e) => { setInp((x) => ({ ...x, [b.k]: e.target.value })); setRes(null); }} />
              <span className="help">{b.help}</span>
              <input type="file" accept=".csv,.txt,text/csv,text/plain" aria-label={`${b.label} 파일`} onChange={readFile(b.k)} />
            </div>
          ))}
        </div>
        <details style={{ marginTop: 12 }}>
          <summary className="small">송금인 별칭(선택)</summary>
          <div className="field" style={{ marginTop: 8 }}>
            <label htmlFor="ledger-aliases">debtor, remitter_alias</label>
            <textarea id="ledger-aliases" className="input mono" spellCheck={false} rows={3} value={inp.aliases} onChange={(e) => setInp((x) => ({ ...x, aliases: e.target.value }))} />
            <span className="help">은행 내역의 송금인 이름이 장부의 채무자 이름과 다를 때 적습니다.</span>
          </div>
        </details>
        <div className="ledger-opts" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="ledger-asof">기준일</label>
            <input id="ledger-asof" className="input" type="date" value={inp.asof} onChange={(e) => setInp((x) => ({ ...x, asof: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="ledger-charge">은행 수수료로 볼 부족분 상한</label>
            <input id="ledger-charge" className="input" inputMode="decimal" value={inp.bankCharge} onChange={(e) => setInp((x) => ({ ...x, bankCharge: e.target.value }))} />
          </div>
          <button type="button" className="btn route" onClick={reconcile} disabled={!!busy || !ready} data-testid="ledger-run">{busy === 'rec' && <Spinner />}맞춰 보기</button>
          <button type="button" className="btn secondary" onClick={form7} disabled={!!busy || !inp.permits.trim()} data-testid="ledger-form7">{busy === 'f7' && <Spinner />}양식 7 초안 내려받기</button>
        </div>
        {f7msg && <p className="small" style={{ marginTop: 8 }} data-testid="ledger-form7-msg">{f7msg} {FORM7_TITLE}. 부산항만공사의 확인, 인증이 아니고, 원본 적재허가서를 붙여 냅니다.</p>}
      </Panel>

      {res && <LedgerResultView res={res} onDl={dl} />}
      {res && <OwnAlerts inp={inp} />}
      <ScreenPanel />
      <MyRecords pubkey={role?.pubkey ?? undefined} label={role?.label} load={async (pk) => {
        const notes = await api.notes({ supplier: pk });
        const out = [];
        for (const n of notes.slice(0, 300)) {
          const d = await api.note(n.fp);
          const { actions: _a, timeline, ...rest } = d;
          out.push({ ...rest, txs: timeline.filter((t) => t.tx).map((t) => ({ ts: t.ts, action: t.action, label: t.label, tx: t.tx })) });
        }
        return out;
      }} />
      </div>
      </BriefWrap>
    </div>
  );
}

function LedgerResultView({ res, onDl }: { res: LedgerResult; onDl: (k: 'ledger-csv' | 'ledger-md') => void }) {
  return (
    <>
      <Panel title={`맞춰 본 결과, 기준일 ${res.asof}`} meta={`송장 ${res.summary.invoices}건, ${res.source}`}
        actions={<span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn small secondary" onClick={() => onDl('ledger-csv')} data-testid="ledger-dl-csv">CSV</button>
          <button type="button" className="btn small secondary" onClick={() => onDl('ledger-md')}>정리 글(.md)</button>
          <button type="button" className="btn small secondary" onClick={() => zeroRateList(res)} data-testid="ledger-zero-rate">영세율 첨부 목록(초안)</button>
        </span>}
        className="flush">
        <div className="pb">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }} data-testid="ledger-counts">
            {STATES.map((s) => <span key={s} className={`chip ${STATE_CHIP[s]}`} data-state={s} data-count={res.counts[s]}>{LEDGER_STATE_LABEL[s]} {res.counts[s]}</span>)}
          </div>
          <p className="tiny sub" style={{ marginTop: 6 }}>「입금 미확인」은 이 은행 내역에서 입금을 찾지 못했다는 뜻입니다. 돈을 받지 못했다는 확정이 아닙니다. 사람이 볼 건 {res.summary.review}건.</p>
        </div>
        <div className="tbl-wrap ledger-table">
          <table className="tbl" data-testid="ledger-table">
            <thead><tr><th>송장</th><th>허가, 송장</th><th>채무자</th><th className="r">금액</th><th>만기</th><th>상태</th><th>입금</th><th>볼 것</th></tr></thead>
            <tbody>{res.rows.map((r) => (
              <tr key={r.invoiceNo} data-invoice={r.invoiceNo} data-state={r.state}>
                <td className="mono">{r.invoiceNo}</td>
                <td className="mono small">{r.permitNo}, {r.lineNo}</td>
                <td>{r.debtor}</td>
                <td className="r num">{r.amount}</td>
                <td>{r.dueOn}</td>
                <td><span className={`chip ${STATE_CHIP[r.state]}`}>{LEDGER_STATE_LABEL[r.state]}</span><div className="tiny sub">{KIND_LABEL[r.kind] ?? r.kind}</div></td>
                <td className="small">{r.paid.length ? r.paid.map((p, i) => <div key={i}>{p.date} {p.amount}{p.byAlias ? ' (별칭)' : ''}{p.charge !== '0' && p.charge !== '0.00' ? `, 수수료 ${p.charge}` : ''}</div>) : '—'}</td>
                <td className="small">{[r.permitCheck !== '맞음' ? `허가 송장: ${r.permitCheck}` : '', r.buyerCheck !== '일치' ? r.buyerCheck : '', ...r.reasons].filter(Boolean).join(', ') || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <ul className="ledger-cards" data-testid="ledger-cards">
          {res.rows.map((r) => (
            <li key={r.invoiceNo} data-state={r.state}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <b className="mono">{r.invoiceNo}</b><span className={`chip ${STATE_CHIP[r.state]}`}>{LEDGER_STATE_LABEL[r.state]}</span>
              </div>
              <div className="small">{r.debtor}, <span className="num">{r.amount}</span>, 만기 {r.dueOn}</div>
              <div className="tiny sub">{r.permitNo} 줄 {r.lineNo}{r.reasons.length ? `, ${r.reasons.join(', ')}` : ''}</div>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="grid-2e">
        <Panel title="장부에 없는 입금" meta={`${res.unmatched.length}건`}>
          {res.unmatched.length === 0 ? <p className="small sub">모든 입금이 송장에 붙었습니다.</p> : (
            <ul className="list">{res.unmatched.map((u, i) => <li key={i} className="small" style={{ padding: '6px 0' }}>{u.date}, {u.remitter}, <span className="num">{u.amount}</span>, {u.why}</li>)}</ul>
          )}
        </Panel>
        <Panel title="청구 증빙 묶음" meta={`묶음 ${res.bundle.length}, 먼저 볼 것 ${res.hold.length}`}>
          <p className="small">만기가 지났고 입금을 찾지 못한 송장입니다. 원본 허가서와 송장을 함께 묶습니다.</p>
          <p className="small mono" data-testid="ledger-bundle">{res.bundle.join(', ') || '없음'}</p>
          {res.hold.length > 0 && <p className="small">묶기 전에 볼 것: <span className="mono">{res.hold.join(', ')}</span></p>}
        </Panel>
      </div>
    </>
  );
}

/** 배 제재 명단 확인(A-171): tools/screen.py 를 합성 명단에 돌리고 명단 해시를 보인다 */
function ScreenPanel() {
  const g = useGate1();
  const [q, setQ] = useState('');
  const [res, setRes] = useState<ScreenResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    setBusy(true); setError(null);
    try { setRes(await g.screen(/^\d{7}$/.test(v) ? { imo: v } : { vessel: v })); } catch (err) { setError(toErr(err)); setRes(null); }
    setBusy(false);
  };
  const r = res?.result;
  return (
    <Panel title={<>배 제재 명단 확인 <Tag kind="demo" /></>} meta="tools/screen.py, 합성 명단">
      <form className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }} onSubmit={go}>
        <div className="field" style={{ flex: '1 1 14em' }}>
          <label htmlFor="screen-q">선명 또는 IMO 7자리</label>
          <input id="screen-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="합성선 S-08 또는 9000001" />
        </div>
        <button type="submit" className="btn secondary" disabled={busy || !q.trim()} data-testid="screen-run">{busy && <Spinner />}명단 확인</button>
      </form>
      <ErrorBox error={error} />
      {res && (
        <div style={{ marginTop: 10 }} data-testid="screen-result">
          <p>
            {!r ? <span className="chip ok">명단에 없음</span>
              : r.listed ? <span className="chip bad">제재 명단에 있음</span>
                : r.detained || r.shadow_fleet ? <span className="chip warn">주의 표시 있음</span> : <span className="chip ok">명단에 없음</span>}
            {' '}<span className="small">IMO {res.query.imo ?? '—'}{res.query.syntheticImo ? '(합성 번호)' : ''}{res.query.vessel ? `, ${res.query.vessel}` : ''}</span>
          </p>
          {r && r.risks.length > 0 && <p className="small">{r.risks.join(', ')}{r.sources.length ? ` (출처 ${r.sources.join(', ')})` : ''}</p>}
          <dl className="kv small">
            <dt>명단</dt><dd>{res.listName}, {res.listRows}줄</dd>
            <dt>명단 해시</dt><dd className="mono" style={{ wordBreak: 'break-all' }} data-testid="screen-hash">{res.listHash}</dd>
            <dt>확인 시각</dt><dd>{new Date(res.screenedAt * (res.screenedAt < 1e12 ? 1000 : 1)).toLocaleString('ko-KR')}</dd>
          </dl>
          <p className="tiny sub">{res.note || SCREEN_NOTE}</p>
        </div>
      )}
    </Panel>
  );
}

/** A-172: 송장마다 부가세 영세율 신고에 붙일 서류 목록 초안. 서류 자체를 만들지 않고, 세무 판단이 아니다 */
export function zeroRateRows(res: LedgerResult): (string | number)[][] {
  return [
    ['송장번호', '적재허가서 신청번호', '줄', '채무자', '금액', '송장 사본', '적재허가서', '선적완료증명서', '외화 입금 증빙', '장부 대조 상태'],
    ...res.rows.map((r) => [
      r.invoiceNo, r.permitNo, r.lineNo, r.debtor, r.amount, '업체 장부의 송장', `원본 적재허가서(${r.permitNo})`,
      '업체가 받는 서류, 서식 [미]',
      r.paid.length ? r.paid.map((p) => `${p.date} ${p.amount} 은행 입금 내역`).join(' / ') : '입금 미확인, 입금 뒤 은행 증명',
      LEDGER_STATE_LABEL[r.state],
    ]),
    [],
    [`기준일 ${res.asof}, 업체가 만든 첨부 목록 초안, 근거 조문(부가가치세법 시행령 제101조) 원문 대조 [미], 세무 판단이 아님, 체인에 보내지 않음`],
  ];
}
function zeroRateList(res: LedgerResult) {
  downloadText(`영세율첨부목록_초안_${res.asof}.csv`, toCsv(zeroRateRows(res)));
}

/** A-182: 운영이 멈춰도 업체가 자기 원문과 기록으로 잔액을 맞출 수 있게, 내 채권·파일 해시·체인 거래 서명을 한 파일로 */
function MyRecords({ pubkey, label, load }: { pubkey?: string; label?: string; load: (pk: string) => Promise<unknown[]> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const go = async () => {
    if (!pubkey) return;
    setBusy(true); setError(null);
    try {
      const notes = await load(pubkey);
      const at = new Date().toISOString();
      const body = { kind: '알제 업체 기록 내보내기(합성 시연)', exportedAt: at, supplier: pubkey, label, notes,
        note: '내 채권, 올린 파일의 sha256, 체인 거래 서명입니다. 운영 종료 절차는 시험하지 않았습니다.' };
      downloadText(`내기록_${at.slice(0, 10)}.json`, JSON.stringify(body, null, 2), 'application/json;charset=utf-8');
      setMsg(`채권 ${notes.length}건을 담았습니다.`);
    } catch (e) { setError(toErr(e)); }
    setBusy(false);
  };
  return (
    <Panel title="내 기록 한 번에 내려받기" meta="체인 밖 파일, JSON">
      <p className="small">내 채권, 올린 파일의 지문(sha256), 체인 거래 서명을 한 파일로 받습니다. 운영자가 멈춰도 내 원문과 이 기록으로 잔액을 맞춰 볼 수 있게 하려는 것입니다. 운영 종료 절차는 시험하지 않았습니다.</p>
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button type="button" className="btn small secondary" onClick={go} disabled={busy || !pubkey} data-testid="my-records">{busy && <Spinner />}내 기록 내려받기</button>
        {msg && <span className="small" data-testid="my-records-msg">{msg}</span>}
      </div>
    </Panel>
  );
}
