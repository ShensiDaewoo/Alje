import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import type { ApiError, PermitResult, Quote, TxResult } from '../../api/types';
import { MaskTool, type MaskedImage } from '../../components/MaskTool';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, GradeBadge, Panel, Spinner, Tag } from '../../components/ui';
import { daysLabel, pct, realAgo, short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';

type Line = { id: number; line: string; debtorName: string; face: string; dueDays: string; recipient: 'buyer' | 'owner' | 'charterer'; invoiceNo: string };
type Fields = {
  permitNo: string; bizRegNo: string; entryNo: string; vesselName: string; nationality: string; totalUsd: string;
  masterTitle: string; masterName: string; receivedAt: string; stamp: boolean;
};
const EMPTY: Fields = { permitNo: '', bizRegNo: '', entryNo: '', vesselName: '', nationality: '', totalUsd: '', masterTitle: '선장', masterName: '', receivedAt: '', stamp: false };
const num = (s: string) => Number(String(s).replace(/[,$\s]/g, ''));
const STEPS = ['허가서 칸', '사진 가리기', '송장 줄', '확인하고 보내기'];

export function PermitWizard() {
  const { api, role, spd, chainNow, txToast, bump } = useSession();
  const [step, setStep] = useState(1);
  const [f, setF] = useState<Fields>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [mask, setMask] = useState<MaskedImage | null>(null);
  const [lines, setLines] = useState<Line[]>([{ id: 1, line: '1', debtorName: '', face: '', dueDays: '60', recipient: 'buyer', invoiceNo: '' }]);
  const [sending, setSending] = useState(false);
  const [permitRes, setPermitRes] = useState<PermitResult | null>(null);
  const [results, setResults] = useState<{ id: number; line: number; r: TxResult }[]>([]);
  const vessels = useData((a) => a.vessels()).data ?? [];
  const debtors = useData((a) => a.debtors()).data ?? [];

  const vessel = useMemo(() => {
    const q = f.vesselName.trim().replace(/^합성선\s*/, '').toUpperCase();
    return q ? vessels.find((v) => (v.label ?? '').toUpperCase().endsWith(q) || (v.name ?? '').toUpperCase() === f.vesselName.trim().toUpperCase()) : undefined;
  }, [f.vesselName, vessels]);
  useEffect(() => { if (vessel?.flag && !f.nationality) setF((x) => ({ ...x, nationality: vessel.flag! })); }, [vessel]); // eslint-disable-line react-hooks/exhaustive-deps

  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const errs: Partial<Record<keyof Fields, string>> = {};
  if (!f.permitNo.trim()) errs.permitNo = '신청번호를 적으세요';
  if (!f.bizRegNo.trim()) errs.bizRegNo = '사업자등록번호를 적으세요';
  if (!f.entryNo.trim()) errs.entryNo = '최종입항신고번호를 적으세요';
  if (!f.vesselName.trim()) errs.vesselName = '선명을 적으세요';
  else if (!vessel) errs.vesselName = vessels.length ? `이 이름의 배가 없습니다. 목록에서 고르세요(예: ${vessels[0].name ?? vessels[0].label})` : '배 목록을 읽는 중입니다';
  if (!f.nationality.trim()) errs.nationality = '국적을 적으세요';
  if (!(num(f.totalUsd) > 0)) errs.totalUsd = '금액합계(US$)를 적으세요';
  if (!f.masterName.trim()) errs.masterName = '선장 성명을 옮겨 적으세요';
  if (!f.stamp) errs.stamp = '선장 서명과 본선 스탬프가 있는 허가서만 올립니다';
  const step1ok = Object.keys(errs).length === 0;

  const fillSynthetic = () => {
    const n = String(Math.floor(1000 + Math.random() * 8999));
    const tail = String(Math.floor(10000 + Math.random() * 89999));
    setF({
      permitNo: `2026-030C${n}-01-${tail}`, bizRegNo: role?.id === 'supplierB' ? '000-00-00022(합성)' : '000-00-00011(합성)',
      entryNo: `2026-${n}-SYN`, vesselName: '합성선 S-03', nationality: '마셜제도', totalUsd: '9600', masterTitle: '선장',
      masterName: 'MASTER S-03(합성)', receivedAt: '', stamp: true,
    });
    setLines([{ id: 1, line: '1', debtorName: '관리회사 M(합성)', face: '6400', dueDays: '60', recipient: 'buyer', invoiceNo: '' }, { id: 2, line: '2', debtorName: '외국 법인 B(합성)', face: '3200', dueDays: '60', recipient: 'buyer', invoiceNo: '' }]);
  };

  const total = num(f.totalUsd) || 0;
  const sum = lines.reduce((a, l) => a + (num(l.face) || 0), 0);
  const lineErr = (l: Line): string | null => {
    if (!(Number(l.line) >= 1)) return '줄 번호는 1부터';
    if (!(num(l.face) > 0)) return '액면을 적으세요';
    if (!(Number(l.dueDays) >= 1)) return '만기(일)를 적으세요';
    return null;
  };
  const step3ok = lines.length > 0 && lines.every((l) => !lineErr(l));

  const submit = async (again = false) => {
    setSending(true);
    let pr = permitRes;
    if (!pr || !pr.ok || !again) {
      pr = await api.createPermit({
        permitNo: f.permitNo.trim(), bizRegNo: f.bizRegNo.trim(), entryNo: f.entryNo.trim(), vesselName: vessel?.name ?? f.vesselName.trim(),
        vesselId: vessel?.key, nationality: f.nationality.trim(), totalUsd: total,
        master: { title: f.masterTitle, name: f.masterName, receivedAt: f.receivedAt ? Math.floor(new Date(f.receivedAt).getTime() / 1000) : chainNow(), stamp: f.stamp },
        maskedImage: mask ? { dataUrl: mask.dataUrl, sha256: mask.sha256, width: mask.width, height: mask.height, bytes: mask.bytes } : undefined,
        maskConfirmed: !!mask,
      });
      setPermitRes(pr);
    }
    if (!pr.ok) { setSending(false); return; }
    const out: { id: number; line: number; r: TxResult }[] = [];
    for (const l of lines) {
      const r = await api.registerNote({
        permitKey: pr.permitKey, line: Number(l.line), debtorName: l.debtorName.trim(), faceUsd: num(l.face), dueDays: Number(l.dueDays),
        recipient: l.recipient, invoiceNo: l.invoiceNo.trim() || undefined,
        deliveryTs: f.receivedAt ? Math.floor(new Date(f.receivedAt).getTime() / 1000) : undefined,
      });
      txToast(`줄 ${l.line} 채권 등록`, r, r.ok ? r.note?.fp : undefined);
      out.push({ id: l.id, line: Number(l.line), r });
    }
    setResults((prev) => (again ? [...prev, ...out] : out)); setSending(false); bump();
  };

  const okCount = results.filter((x) => x.r.ok).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="crumb"><Link href="/s">대시보드</Link><span>/</span><span>허가서 올리기</span></div>
          <h1>적재허가서 올리기</h1>
          <p className="lead">세관에 낸 「외국 선박용품등 적재허가(신청)서」의 칸을 그대로 옮겨 적고, 사진의 개인정보 칸을 가린 뒤, 송장 줄마다 채권을 올립니다.</p>
        </div>
        {step === 1 && <button type="button" className="btn secondary" onClick={fillSynthetic}>합성 값 채우기</button>}
      </div>

      <ol className="stepper" aria-label="단계">
        {STEPS.map((s, i) => (
          <li key={s} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
            <span className="n">{i + 1 < step ? '✓' : i + 1}</span><span className="lbl">{s}</span>
          </li>
        ))}
      </ol>

      {/* 1. 서식 칸 */}
      <section hidden={step !== 1} aria-label="허가서 칸">
        <div className="form-sheet">
          <div className="ttl"><span>외국 선박용품등 적재허가(신청)서</span><span className="small sub" style={{ fontWeight: 400 }}>칸 이름과 번호는 서식 그대로입니다 · 굵은 칸이 채권의 열쇠</span></div>
          <div className="cell key"><Fld id="permitNo" no="①" label="신청번호(허가번호)" value={f.permitNo} onChange={set('permitNo')} err={touched ? errs.permitNo : undefined} mono placeholder="2026-030C0123-01-00042" help="채권 지문의 재료입니다. 같은 허가 줄은 두 번 올라가지 않습니다" /></div>
          <div className="cell"><Fld id="bizRegNo" no="⑥" label="사업자등록번호" value={f.bizRegNo} onChange={set('bizRegNo')} err={touched ? errs.bizRegNo : undefined} mono placeholder="000-00-00000" help="회원 확인용. 심사 담당이 대조합니다" /></div>
          <div className="cell key"><Fld id="entryNo" no="⑨" label="최종입항신고번호" value={f.entryNo} onChange={set('entryNo')} err={touched ? errs.entryNo : undefined} mono help="그 배의 그 기항을 가리킵니다. 공개 입항 기록과 맞춥니다" /></div>
          <div className="cell key">
            <Fld id="vesselName" no="⑩" label="선명" value={f.vesselName} onChange={set('vesselName')} err={touched ? errs.vesselName : undefined} list="vessel-list" placeholder="합성선 S-03" />
            <datalist id="vessel-list">{vessels.map((v) => <option key={v.key} value={v.name ?? v.label} />)}</datalist>
            {vessel && (
              <div className="small" style={{ marginTop: 6 }}>
                {vessel.sanctionListed
                  ? <span className="chip bad">제재 명단 · 등록 거절</span>
                  : <span className={`chip ${vessel.callsConfirmed >= 2 ? 'info' : 'warn'}`}>확정 기항 {vessel.callsConfirmed}회{vessel.callsConfirmed < 2 ? ' · 선지급은 2회부터' : ''}</span>}
                {' '}<span className="sub">제재 심사 {realAgo(vessel.screenedAsOf, chainNow())}(실제 시간) · 배 점수 {vessel.score}점(관문 2에서는 값에 쓰지 않음)</span>
              </div>
            )}
          </div>
          <div className="cell"><Fld id="nationality" no="⑬" label="국적" value={f.nationality} onChange={set('nationality')} err={touched ? errs.nationality : undefined} help="선적국 등급. 우선특권 인정 선적국이 아니면 5%p 깎습니다" /></div>
          <div className="cell"><Fld id="totalUsd" label="금액합계(US$)" value={f.totalUsd} onChange={set('totalUsd')} err={touched ? errs.totalUsd : undefined} inputMode="decimal" placeholder="9,600" help="허가 건 전체 금액. 송장 줄 액면의 합이 이 값을 넘지 못합니다" /></div>
          <div className="cell wide">
            <div className="lab" style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-2)', marginBottom: 6 }}>선장 물품인수 확인란</div>
            <div className="grid-2e" style={{ gap: 10 }}>
              <Fld id="masterTitle" label="직책" value={f.masterTitle} onChange={set('masterTitle')} />
              <Fld id="masterName" label="성명" value={f.masterName} onChange={set('masterName')} err={touched ? errs.masterName : undefined} />
              <div className="field">
                <label htmlFor="receivedAt">인수일시</label>
                <input id="receivedAt" className="input" type="datetime-local" value={f.receivedAt} onChange={set('receivedAt')} />
                <span className="help">비우면 등록하는 순간의 체인 시각으로 적습니다. 시연은 하루가 {spd}초라 실제 날짜를 적으면 등록 기간(30일)이 지났다고 거절될 수 있습니다.</span>
              </div>
              <label className="check" style={{ alignSelf: 'center' }}>
                <input type="checkbox" checked={f.stamp} onChange={set('stamp')} aria-invalid={touched && !!errs.stamp} />
                <span>선장 서명과 본선 스탬프가 있습니다{touched && errs.stamp && <span className="err" style={{ display: 'block', color: 'var(--bad)', fontSize: 12.5 }}>{errs.stamp}</span>}</span>
              </label>
            </div>
          </div>
        </div>
        <div className="row between" style={{ marginTop: 16 }}>
          <span className="small sub">허가서 칸은 체인 밖(앱 서버)에 둡니다. 체인에는 허가 지문과 줄마다의 채권만 올라갑니다. <Tag kind="offchain" /></span>
          <button type="button" className="btn route" onClick={() => { setTouched(true); if (step1ok) setStep(2); }}>다음: 사진 가리기</button>
        </div>
      </section>

      {/* 2. 사진 가리기(항상 붙여 두어 단계를 오가도 사진이 남는다) */}
      <section hidden={step !== 2} aria-label="사진 가리기">
        <Panel title="허가서 사진에서 개인정보 칸 가리기" meta="원본은 이 브라우저 밖으로 나가지 않습니다. 가린 사본만 보냅니다.">
          <MaskTool onChange={setMask} sample={{
            permitNo: f.permitNo || '2026-030C0000-01-00000', bizRegNo: f.bizRegNo, entryNo: f.entryNo, vesselName: vessel?.name ?? f.vesselName,
            nationality: f.nationality, totalUsd: total, supplierLabel: role?.label ?? '', masterName: f.masterName,
          }} />
        </Panel>
        <div className="row between" style={{ marginTop: 16 }}>
          <button type="button" className="btn secondary" onClick={() => setStep(1)}>이전</button>
          <button type="button" className="btn route" disabled={!mask} onClick={() => setStep(3)} title={mask ? undefined : '가린 뒤 "가렸습니다"를 고르세요'}>다음: 송장 줄</button>
        </div>
      </section>

      {/* 3. 송장 줄 */}
      <section hidden={step !== 3} aria-label="송장 줄">
        <div className="stack">
          {lines.map((l, i) => (
            <LineCard key={l.id} l={l} vesselKey={vessel?.key} debtors={debtors.map((d) => d.label ?? '').filter(Boolean)} spd={spd} err={touched ? lineErr(l) : null}
              onChange={(nl) => setLines((ls) => ls.map((x) => (x.id === l.id ? nl : x)))} onRemove={lines.length > 1 ? () => setLines((ls) => ls.filter((x) => x.id !== l.id)) : undefined} index={i} />
          ))}
          <div className="row between">
            <button type="button" className="btn secondary" onClick={() => setLines((ls) => [...ls, { id: Date.now(), line: String(Math.max(...ls.map((x) => Number(x.line) || 0)) + 1), debtorName: '', face: '', dueDays: '60', recipient: 'buyer', invoiceNo: '' }])}>줄 추가</button>
            <span className={`small ${sum > total ? '' : 'sub'}`} style={sum > total ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>
              줄 액면 합계 <b className="num">{usd(sum)}</b> / 허가 금액합계 <b className="num">{usd(total)}</b>{sum > total ? ' · 넘으면 프로그램이 거절합니다(PermitOverAllocated)' : ''}
            </span>
          </div>
        </div>
        <div className="row between" style={{ marginTop: 16 }}>
          <button type="button" className="btn secondary" onClick={() => setStep(2)}>이전</button>
          <button type="button" className="btn route" onClick={() => { setTouched(true); if (step3ok) setStep(4); }}>다음: 확인</button>
        </div>
      </section>

      {/* 4. 확인 */}
      <section hidden={step !== 4} aria-label="확인하고 보내기">
        <div className="grid-2">
          <Panel title="보내는 것">
            <dl className="kv">
              <dt>① 신청번호</dt><dd className="mono">{f.permitNo}</dd>
              <dt>⑩ 선명 · ⑬ 국적</dt><dd>{vessel?.name ?? f.vesselName} · {f.nationality}</dd>
              <dt>⑨ 최종입항신고번호</dt><dd className="mono">{f.entryNo}</dd>
              <dt>금액합계</dt><dd className="num">{usd(total)}</dd>
              <dt>선장 확인란</dt><dd>{f.masterTitle} {f.masterName} · 스탬프 {f.stamp ? '있음' : '없음'}</dd>
              <dt>가린 사진</dt><dd>{mask ? <span className="row" style={{ gap: 8 }}><img src={mask.dataUrl} alt="보낼 가린 사진" style={{ width: 56, border: '1px solid var(--line)', borderRadius: 3 }} /><span className="small">{(mask.bytes / 1024).toFixed(0)}KB · <code>{short(mask.sha256, 8, 4)}</code></span></span> : <span style={{ color: 'var(--bad)' }}>없음</span>}</dd>
              <dt>송장 줄</dt><dd>{lines.map((l) => <div key={l.id} className="small">줄 {l.line} · {l.debtorName || '발주 회사 칸 비움'} · <span className="num">{usd(num(l.face))}</span> · {l.dueDays}일</div>)}</dd>
            </dl>
          </Panel>
          <Panel title="어디에 남나">
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li><Tag kind="offchain" /> 허가서 칸과 가린 사진은 앱 서버 저장소에 둡니다.</li>
              <li><Tag kind="chain" /> 체인에는 허가 지문, 줄마다의 채권 지문, 액면, 만기, 채무자 지문이 올라갑니다.</li>
              <li>허가 지문은 매입 금융회사가 등록부 비밀키로 원본 허가번호와 IMO에서 만듭니다. 시연에서는 서버가 대신 만듭니다. <Tag kind="demo" /></li>
              <li>등록 뒤 인수증을 붙이면 심사 담당 두 사람이 원본과 대조합니다.</li>
            </ul>
          </Panel>
        </div>
        {permitRes && !permitRes.ok && <div style={{ marginTop: 14 }}><ErrorBox error={permitRes.error} title="허가서 저장 거절" /></div>}
        {results.length > 0 && (
          <div style={{ marginTop: 14 }}>
          <Panel title={`결과: ${okCount}/${results.length}줄 등록`} id="results">
            <ul className="list">
              {results.map((x, i) => (
                <li key={i} style={{ padding: '10px 0' }} data-line-result={x.r.ok ? 'ok' : 'bad'}>
                  {x.r.ok
                    ? <span className="row"><span className="chip registered">등록됨</span><b>줄 {x.line}</b>{x.r.note && <Link href={`/notes/${x.r.note.fp}`}>채권 항적 보기</Link>}<span className="small sub">다음: 인수증을 붙입니다</span></span>
                    : <div><b>줄 {x.line}</b><ErrorBox error={x.r.error as ApiError} title="등록 거절" /></div>}
                </li>
              ))}
            </ul>
          </Panel>
          </div>
        )}
        <div className="row between" style={{ marginTop: 16 }}>
          <button type="button" className="btn secondary" onClick={() => setStep(3)} disabled={sending}>이전</button>
          <div className="row">
            {okCount > 0 && <button type="button" className="btn secondary" onClick={() => submit(true)} disabled={sending} data-testid="resend">같은 줄 다시 보내 보기 <Tag kind="demo" /></button>}
            {okCount === 0 && <button type="button" className="btn route" onClick={() => submit(false)} disabled={sending || !mask} data-testid="submit">{sending && <Spinner />}허가서 저장하고 {lines.length}줄 등록</button>}
            {okCount > 0 && <Link href="/s/notes" className="btn route">내 채권으로</Link>}
          </div>
        </div>
      </section>
    </div>
  );
}

function Fld({ id, no, label, value, onChange, err, help, mono, placeholder, inputMode, list }: {
  id: string; no?: string; label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; err?: string; help?: string;
  mono?: boolean; placeholder?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; list?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{no && <span className="no">{no}</span>}{label}</label>
      <input id={id} className={`input${mono ? ' mono' : ''}`} value={value} onChange={onChange} placeholder={placeholder} inputMode={inputMode} list={list}
        aria-invalid={err ? true : undefined} aria-describedby={err ? id + '-err' : help ? id + '-help' : undefined} autoComplete="off" />
      {err ? <span className="err" id={id + '-err'}>{err}</span> : help ? <span className="help" id={id + '-help'}>{help}</span> : null}
    </div>
  );
}

function LineCard({ l, onChange, onRemove, debtors, vesselKey, spd, err, index }: {
  l: Line; onChange: (l: Line) => void; onRemove?: () => void; debtors: string[]; vesselKey?: string; spd: number; err: string | null; index: number;
}) {
  const { api, role } = useSession();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const face = num(l.face);
  useEffect(() => {
    if (!(face > 0)) { setQuote(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api.quote({ supplier: role?.pubkey ?? undefined, debtorName: l.debtorName.trim(), faceUsd: face, recipient: l.recipient, vessel: vesselKey })
        .then((q) => { setQuote(q); setQErr(null); }, (e) => { setQErr(e?.error?.message ?? String(e)); setQuote(null); })
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [api, role?.pubkey, l.debtorName, face, l.recipient, vesselKey]);
  const up = (k: keyof Line) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...l, [k]: e.target.value });
  const rid = `ln${l.id}`;
  return (
    <div className="panel" data-line-card={index}>
      <div className="ph"><h3>송장 줄 {l.line || '?'}</h3>{onRemove && <button type="button" className="btn small ghost" onClick={onRemove}>이 줄 빼기</button>}</div>
      <div className="pb">
        <div className="grid-2">
          <div className="stack" style={{ ['--gap' as string]: '12px' }}>
            <div className="grid-2e" style={{ gap: 10 }}>
              <div className="field"><label htmlFor={rid + 'n'}>줄 번호</label><input id={rid + 'n'} className="input" inputMode="numeric" value={l.line} onChange={up('line')} /></div>
              <div className="field"><label htmlFor={rid + 'i'}>송장번호</label><input id={rid + 'i'} className="input mono" value={l.invoiceNo} onChange={up('invoiceNo')} placeholder="비우면 자동" /></div>
            </div>
            <div className="field">
              <label htmlFor={rid + 'd'}>발주 회사(돈 낼 회사)</label>
              <input id={rid + 'd'} className="input" value={l.debtorName} onChange={up('debtorName')} list={rid + 'dl'} placeholder="발주서에 적힌 회사" autoComplete="off" />
              <datalist id={rid + 'dl'}>{debtors.map((d) => <option key={d} value={d} />)}</datalist>
              <span className="help">허가서에는 발주 회사 칸이 없습니다. 발주서에서 옮겨 적습니다. 비우면 사지 않습니다.</span>
            </div>
            <div className="grid-2e" style={{ gap: 10 }}>
              <div className="field"><label htmlFor={rid + 'f'}>액면(US$)</label><input id={rid + 'f'} className="input" inputMode="decimal" value={l.face} onChange={up('face')} placeholder="6,400" /></div>
              <div className="field"><label htmlFor={rid + 'u'}>만기(일)</label><input id={rid + 'u'} className="input" inputMode="numeric" value={l.dueDays} onChange={up('dueDays')} /><span className="help">{Number(l.dueDays) > 0 ? daysLabel(Number(l.dueDays), spd) : '7~120일'}</span></div>
            </div>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="lab" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 5 }}>송장 수신인</legend>
              <div className="seg">
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'buyer'} onChange={() => onChange({ ...l, recipient: 'buyer' })} />발주 법인</label>
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'owner'} onChange={() => onChange({ ...l, recipient: 'owner' })} />선장 및 선주</label>
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'charterer'} onChange={() => onChange({ ...l, recipient: 'charterer' })} />용선자·관리회사</label>
              </div>
            </fieldset>
            {err && <span className="err small" style={{ color: 'var(--bad)' }}>{err}</span>}
          </div>
          <QuoteBox quote={quote} loading={loading} error={qErr} />
        </div>
      </div>
    </div>
  );
}

function QuoteBox({ quote, loading, error }: { quote: Quote | null; loading: boolean; error: string | null }) {
  return (
    <div className="callout" aria-live="polite" style={{ alignSelf: 'start' }} data-testid="quote">
      <div className="t row" style={{ gap: 8 }}>지금 사면 {loading && <span className="small sub">계산 중…</span>}{quote && <Tag kind={quote.source === 'api' ? 'chain' : quote.source === 'mock' ? 'demo' : 'design'}>{quote.source === 'api' ? '서버 계산' : quote.source === 'mock' ? '모의 계산' : '화면 계산'}</Tag>}</div>
      {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
      {!quote && !error && <p className="small sub">액면을 적으면 보입니다.</p>}
      {quote && (
        <>
          <p style={{ fontSize: 17, margin: '6px 0 4px' }}>
            선지급 <b className="num">{pct(quote.advanceRateBps)}</b> · 수수료 <b className="num">{pct(quote.feeBps)}</b> · 받을 돈 <b className="num">{usd(quote.advance)}</b>
          </p>
          <p className="small sub">값을 매긴 이력: {quote.priceSource === 'debtor' ? '이 채무자의 결제 이력' : quote.priceSource === 'new-debtor' ? '처음 보는 채무자(500점에서 시작)' : '없음'} {quote.grade && <GradeBadge grade={quote.grade} score={quote.score} />}</p>
          {quote.steps && quote.steps.length > 0 && <p className="small" style={{ marginTop: 4 }}>{quote.steps.map((s, i) => (i === 0 ? `${s.label} ${pct(s.bps)}` : s.bps ? `${s.label} −${pct(-s.bps)}p` : s.label)).join(' → ')}</p>}
          {quote.blockers && quote.blockers.length > 0 && (
            <ul className="small" style={{ margin: '8px 0 0', paddingLeft: 18, color: 'var(--warn)' }}>
              {quote.blockers.map((b) => <li key={b.code}>{b.message} <code>{b.code}</code></li>)}
            </ul>
          )}
          <p className="tiny sub" style={{ marginTop: 6 }}>심사 담당 두 사람의 대조가 끝나고 운영자가 선지급할 때의 값입니다. 그 사이 채무자 점수가 바뀌면 값도 바뀝니다.</p>
        </>
      )}
    </div>
  );
}
