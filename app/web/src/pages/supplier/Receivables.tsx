// 외상 장부(G-034): 업체 자신의 장부. 앱에 올린 채권과 tools/reconcile.py 의 입금 상태를 한 줄씩 보인다(390px 카드).
// 같은 화면에서 영세율 첨부 서류 목록·묶음(G-036), 연체 등록 신청 묶음(G-037), 일곱 질문 묶음(G-038),
// 당사자 기록 내보내기(G-050)를 내려받는다. 체인에 보내지 않고 점수에 들어가지 않는다.
import { useState } from 'react';
import { Hero } from '../../components/Hero';
import { Link } from 'wouter';
import { RoleHint } from '../../components/Shell';
import { Empty, ErrorBox, Loading, Panel, Spinner, Tag } from '../../components/ui';
import {
  OVERDUE_NOTE, PARTY_EXPORT_NOTE, PAY_LABEL, ZERO_RATE_NOTE, saveDl, useBundles,
  type OverdueBundle, type PayState, type ReceivableRow, type ReceivablesView,
} from '../../api/bundles';
import { BEmpty, BriefWrap, Usd } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { ApiFailure, type ApiError } from '../../api/types';
import { usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import './receivables.css';

const PAYS: PayState[] = ['full', 'partial', 'none', 'overdue'];
const toErr = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });
const n0 = (v: number) => Math.round(v).toLocaleString('en-US');
const CoIco = () => <span className="mn-ico co" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V5h9v16M14 10h5v11M3 21h18M8 9h3M8 13h3M8 17h3" /></svg></span>;

/** 휴대폰의 외상 장부(시안 Ledger): 받을 외상 합계, 만기별 막대, 회사별 세 줄, 아래 단추 하나 */
function RcvBrief({ data, cta }: { data: ReceivablesView; cta: boolean }) {
  const open = data.rows.filter((r) => r.remaining.usd > 0.005 && ['registered', 'advanced', 'overdue', 'disputed'].includes(r.status));
  const left = (r: ReceivableRow) => (Date.parse(r.dueDate) - Date.parse(data.asof)) / 86_400_000;
  const sum = (xs: ReceivableRow[]) => xs.reduce((a, r) => a + r.remaining.usd, 0);
  const past = open.filter((r) => r.daysPastDue > 0);
  const week = open.filter((r) => r.daysPastDue <= 0 && left(r) <= 7);
  const later = open.filter((r) => r.daysPastDue <= 0 && !(left(r) <= 7));
  const by = new Map<string, { n: number; usd: number; past: boolean; fp: string }>();
  for (const r of open) {
    const x = by.get(r.debtor) ?? { n: 0, usd: 0, past: false, fp: r.fp };
    x.n += 1; x.usd += r.remaining.usd; x.past = x.past || r.daysPastDue > 0;
    by.set(r.debtor, x);
  }
  const cos = [...by.entries()].sort((a, b) => b[1].usd - a[1].usd);
  return (
    <>
      <section className="ms-card">
        <span className="ms-k">받을 외상, {open.length}건</span>
        <b className="ms-v num"><Usd v={sum(open)} /></b>
        {open.length > 0 && (
          <>
            <div className="ms-bar" aria-hidden="true">
              {sum(later) > 0 && <i style={{ flexGrow: sum(later) }} />}
              {sum(week) > 0 && <i className="wk" style={{ flexGrow: sum(week) }} />}
              {sum(past) > 0 && <i className="past" style={{ flexGrow: sum(past) }} />}
            </div>
            <div className="ms-legend num"><span>만기 전 {n0(sum(later))}</span><span>이번 주 {n0(sum(week))}</span><span className={sum(past) > 0 ? 'past' : ''}>지남 {n0(sum(past))}</span></div>
          </>
        )}
      </section>
      <div className="b-title"><h2>회사별</h2><span>기준일 {data.asof}</span></div>
      {cos.length === 0 ? <BEmpty><b>받을 외상이 없습니다</b></BEmpty> : (
        <div className="mn-list">
          {cos.slice(0, 3).map(([name, x]) => (
            <Link key={name} href={x.n === 1 ? `/notes/${x.fp}` : '/s/notes'} className="mn-row">
              <CoIco />
              <span className="mn-l"><b>{name}</b><span className={`mn-sub${x.past ? ' past' : ''}`}>{x.n}건{x.past ? ' 만기 지남' : ''}</span></span>
              <span className="mn-r"><b className="num"><Usd v={x.usd} /></b></span>
            </Link>
          ))}
        </div>
      )}
      {cta && <Link href="/s/ledger" className="btn route wide b-cta">은행 내역과 대조</Link>}
    </>
  );
}

export function Receivables() {
  const { role, roles } = useSession();
  const b = useBundles();
  const isSupplier = role?.kind === 'supplier';
  const finance = role?.kind === 'admin' || role?.kind === 'attestor';
  const suppliers = roles.filter((r) => r.kind === 'supplier');
  const [pick, setPick] = useState<string>('');
  const sup = isSupplier ? undefined : (pick || suppliers[0]?.id);
  const [bank, setBank] = useState('');
  const [bankUsed, setBankUsed] = useState<string | undefined>(undefined);
  const { data, error, loading, reload } = useData(() => (isSupplier || (finance && sup) ? b.receivables(sup, bankUsed) : Promise.resolve(null)), [b, sup, bankUsed, isSupplier, finance]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [od, setOd] = useState<OverdueBundle | null>(null);
  const mobile = useIsMobile();
  if (role && !isSupplier && !finance) return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr(null);
    try { await fn(); } catch (e) { setErr(toErr(e)); }
    setBusy(null);
  };

  return (
    <div className="page stack" data-testid="receivables-page">
      <Hero title={<>외상 장부</>} />
      <BriefWrap more={data && data.rows.length > 0 ? `모두 보기 ${data.rows.length}건` : '자세히 보기'} brief={!mobile ? null : data ? <RcvBrief data={data} cta={isSupplier} /> : error ? <ErrorBox error={error} /> : <Loading what="외상 장부" />}>
      <div className="stack">
      <div className="page-head">
        <div>
          <p className="lead">납품한 송장마다 입금 상태와 다음 할 일을 봅니다. 날짜는 시연 날짜입니다. <Tag kind="offchain" /> <Tag kind="synthetic" /></p>
        </div>
        {finance && (
          <div className="field" style={{ width: 'auto' }}>
            <label htmlFor="rcv-supplier">업체</label>
            <select id="rcv-supplier" className="select" value={sup ?? ''} onChange={(e) => { setPick(e.target.value); setOd(null); }}>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="callout land">
        <div className="t">업체 자신의 장부입니다</div>
        <p className="small" style={{ marginTop: 4 }} data-testid="receivables-note">{data?.note ?? '업체 자신의 장부입니다. 점수에 들어가지 않습니다. 줄이는 시간은 재지 않았습니다.'}</p>
      </div>
      <ErrorBox error={error ?? err} />
      {loading && !data && <Loading what="외상 장부" />}

      {data && (
        <Panel title={`송장 ${data.rows.length}건, 기준일 ${data.asof}`} meta={`입금 상태: ${data.bankSource}, ${data.source === 'mock' ? '모의' : 'tools/reconcile.py'}`} className="flush">
          <div className="pb">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="receivables-counts">
              {PAYS.map((p) => <span key={p} className={`chip pay-${p}`} data-pay={p} data-count={data.counts[p]}>{PAY_LABEL[p]} {data.counts[p]}</span>)}
            </div>
            <p className="tiny sub" style={{ marginTop: 6 }}>「없음」은 이 은행 내역에서 입금을 찾지 못했다는 뜻입니다(입금 미확인). 돈을 받지 못했다는 확정이 아닙니다. ④는 프로그램에 칸이 없어 늘 미확인입니다.</p>
          </div>
          {data.rows.length === 0 ? <Empty title="아직 올린 채권이 없습니다">허가서를 올리면 여기에 한 줄씩 생깁니다.</Empty> : (
            <ul className="rcv-list" data-testid="receivables-list">
              {data.rows.map((r) => <Row key={r.fp} r={r} />)}
            </ul>
          )}
          <details className="pb" style={{ borderTop: '1px solid var(--line)' }}>
            <summary className="small">내 은행 내역 CSV로 입금 상태 맞추기(선택)</summary>
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="rcv-bank">paid_on, remitter, amount, memo</label>
              <textarea id="rcv-bank" className="input mono" rows={4} spellCheck={false} value={bank} onChange={(e) => setBank(e.target.value)} />
            </div>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <button type="button" className="btn small secondary" onClick={() => setBankUsed(bank)} disabled={!bank.trim()} data-testid="receivables-bank-run">이 내역으로 맞추기</button>
              {bankUsed !== undefined && <button type="button" className="btn small secondary" onClick={() => { setBankUsed(undefined); reload(); }}>앱 기록으로 되돌리기</button>}
            </div>
          </details>
        </Panel>
      )}

      {data && (
        <Panel title="영세율 첨부 서류 목록" meta="초안, 원본 위치 칸">
          <p className="small">{ZERO_RATE_NOTE}</p>
          <div className="rcv-dl" style={{ marginTop: 8 }}>
            <button type="button" className="btn small secondary" disabled={!!busy} data-testid="zero-rate-csv" onClick={() => run('zcsv', async () => saveDl(await b.zeroRate('csv', sup)))}>{busy === 'zcsv' && <Spinner />}목록 CSV</button>
            <button type="button" className="btn small secondary" disabled={!!busy} data-testid="zero-rate-zip" onClick={() => run('zzip', async () => saveDl(await b.zeroRate('zip', sup)))}>{busy === 'zzip' && <Spinner />}묶음 내려받기(zip)</button>
          </div>
        </Panel>
      )}

      {data && (
        <Panel title="연체 등록 신청 묶음" meta="만기 뒤 90일 이상, 분쟁 제외">
          <p className="small" data-testid="overdue-note">{OVERDUE_NOTE}</p>
          <div className="rcv-dl" style={{ marginTop: 8 }}>
            <button type="button" className="btn small secondary" disabled={!!busy} data-testid="overdue-load" onClick={() => run('od', async () => setOd(await b.overdue(sup)))}>{busy === 'od' && <Spinner />}후보 보기</button>
            <button type="button" className="btn small secondary" disabled={!!busy} data-testid="overdue-md" onClick={() => run('odmd', async () => saveDl(await b.overdueMd(sup)))}>{busy === 'odmd' && <Spinner />}묶음 내려받기(.md)</button>
          </div>
          {od && (
            <div style={{ marginTop: 10 }} data-testid="overdue-result" data-items={od.items.length}>
              <p className="small">기준일 {od.asof}, 담은 송장 {od.items.length}건, 뺀 송장 {od.excluded.length}건, 이의 기간 {od.objectionDays}일(조회회사마다 다름)</p>
              {od.items.map((it) => (
                <div key={it.invoiceNo} className="small" style={{ marginTop: 6 }}>
                  <b className="mono">{it.invoiceNo}</b>, {it.debtor}, 남은 {it.remaining}, 만기 뒤 {it.daysPastDue}일, 이의 기간 {it.objectionStart} ~ {it.objectionEnd}
                  <div className="tiny sub">증빙: {it.evidence.map((e) => `${e.kind} ${e.sha256 ? e.sha256.slice(0, 10) + '…' : '없음'}`).join(', ')}</div>
                </div>
              ))}
              {od.excluded.length > 0 && <p className="tiny sub" style={{ marginTop: 6 }}>뺀 송장: {od.excluded.map((x) => `${x.invoiceNo}(${x.why})`).join(', ')}</p>}
            </div>
          )}
        </Panel>
      )}

      {data && (
        <Panel title="내 기록 내려받기(종료 절차용)" meta="서버 없이 잔액을 다시 셉니다">
          <p className="small">{PARTY_EXPORT_NOTE}</p>
          <p className="tiny sub mono" style={{ marginTop: 4, overflowWrap: 'anywhere' }}>python3 tools/export_party.py --in 당사자기록.json --bank 내은행내역.csv</p>
          <div className="rcv-dl" style={{ marginTop: 8 }}>
            <button type="button" className="btn small secondary" disabled={!!busy} data-testid="party-export" onClick={() => run('party', async () => saveDl(await b.partyExport(sup)))}>{busy === 'party' && <Spinner />}내 기록 내려받기(.json)</button>
          </div>
        </Panel>
      )}
      </div>
      </BriefWrap>
    </div>
  );
}

function Row({ r }: { r: ReceivableRow }) {
  return (
    <li data-fp={r.fp} data-pay={r.pay} data-invoice={r.invoiceNo} data-hold={r.hold ? '1' : undefined}>
      <div className="rcv-head">
        <Link href={`/notes/${r.fp}`} className="mono"><b>{r.invoiceNo}</b></Link>
        <span className="row" style={{ gap: 6 }}>
          {r.hold && <span className="rcv-hold" data-testid="receivable-hold">{r.hold}</span>}
          <span className={`chip pay-${r.pay}`} title={r.payWhy || undefined} data-testid="receivable-pay">{r.payLabel}</span>
        </span>
      </div>
      <div className="rcv-meta">납품 {r.deliveryDate}, {r.vessel}, 허가 {r.permitNoMasked} 송장 {r.line}</div>
      <div className="rcv-meta">{r.debtor}, <span className="num">{usd(r.face)}</span>{r.remaining.usd !== r.face.usd ? <>, 남음 <span className="num">{usd(r.remaining)}</span></> : null}, 만기 {r.dueDate}{r.daysPastDue > 0 ? ` (${r.daysPastDue}일 지남)` : ''}</div>
      <div className="rcv-q" data-testid="receivable-q">
        {r.questions.map((q) => <span key={q.no} className={`q ${q.state}`} data-q={q.no} data-state={q.state} title={q.q}>{q.no} {q.label}</span>)}
      </div>
      <div className="rcv-next" data-testid="receivable-next">다음 할 일: <b>{r.next}</b></div>
      <div className="rcv-dl">
        <SevenLinks fp={r.fp} />
      </div>
    </li>
  );
}

/** 일곱 질문 묶음(G-038) 내려받기 단추. 채권 상세에서도 쓴다 */
export function SevenLinks({ fp }: { fp: string }) {
  const b = useBundles();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = (f: 'md' | 'zip') => async () => {
    setBusy(f); setErr(null);
    try { saveDl(await b.sevenFile(fp, f)); } catch (e) { setErr(toErr(e).message); }
    setBusy(null);
  };
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <button type="button" className="btn small secondary" disabled={!!busy} onClick={go('md')} data-testid="seven-md">{busy === 'md' && <Spinner />}일곱 질문 묶음(.md)</button>
      <button type="button" className="btn small secondary" disabled={!!busy} onClick={go('zip')} data-testid="seven-zip">{busy === 'zip' && <Spinner />}묶음(zip)</button>
      {err && <span className="tiny" style={{ color: 'var(--bad)' }}>{err}</span>}
    </span>
  );
}
