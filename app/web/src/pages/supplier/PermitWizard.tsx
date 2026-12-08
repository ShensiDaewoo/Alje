import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import type { ApiError, PermitResult, Quote, TxResult, VesselX } from '../../api/types';
import { useGate1, type SupplierMetrics } from '../../api/gate1';
import { MaskTool, type MaskedImage, type MaskHandle, type MaskState } from '../../components/MaskTool';
import { SubScreen, SRows, Usd } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import { RoleHint } from '../../components/Shell';
import { ErrorBox, GradeBadge, Panel, Spinner, Tag } from '../../components/ui';
import { Hero, Sec } from '../../components/Hero';
import { Icon } from '../../components/icons';
import { daysLabel, pct, realAgo, short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';
import { Form7Preview } from './Form7Preview';
import { PasteRow, matchVessel, type PasteKey } from './PasteRow';

type Line = { id: number; line: string; debtorName: string; face: string; dueDays: string; recipient: 'buyer' | 'owner' | 'charterer'; invoiceNo: string };
type Fields = {
  permitNo: string; bizRegNo: string; entryNo: string; callSign: string; vesselName: string; nationality: string; totalUsd: string;
  masterTitle: string; masterName: string; receivedAt: string; stamp: boolean; permitDate: string; loadingDone: '' | 'yes' | 'no';
};
const EMPTY: Fields = { permitNo: '', bizRegNo: '', entryNo: '', callSign: '', vesselName: '', nationality: '', totalUsd: '', masterTitle: '선장', masterName: '', receivedAt: '', stamp: false, permitDate: '', loadingDone: '' };
/** 칸의 출처(B-021): 붙여 넣음 · 손으로 넣거나 고침 · 합성 값 */
type Origin = 'pasted' | 'typed' | 'synthetic';
const ORIGIN_LABEL: Record<Origin, string> = { pasted: '가져옴', typed: '새로 넣음', synthetic: '합성' };
/** 「합성 값 채우기」의 배: 발표 장면의 합성선 S-08(서버 배 목록에 있고 제재 명단이 아닐 때), 없으면 S-03, 그다음 기항이 많은 배 */
export function demoVessel(vessels: VesselX[]): VesselX | undefined {
  const free = vessels.filter((v) => !v.sanctionListed);
  return matchVessel('S-08', free) ?? matchVessel('S-03', free) ?? [...free].sort((a, b) => b.callsConfirmed - a.callsConfirmed)[0];
}
const mmss = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };
const num = (s: string) => Number(String(s).replace(/[,$\s]/g, ''));
const STEPS = ['허가서 칸', '사진 가리기', '송장 줄', '확인하고 보내기'];

export function PermitWizard() {
  const { api, role, spd, chainNow, txToast, bump } = useSession();
  const g1 = useGate1();
  const [step, setStep] = useState(1);
  // 휴대폰 간단 화면(시안의 4단계): 나머지 칸 열기, 고치는 송장, 사진 가리기 상태
  const mobile = useIsMobile();
  const [, nav] = useLocation();
  const [more, setMore] = useState(false);
  const [editLine, setEditLine] = useState<number | null>(null);
  const maskRef = useRef<MaskHandle>(null);
  const [ms, setMs] = useState<MaskState>({ source: null, boxes: 0, uncovered: 0, suggest: 0 });
  const [f, setF] = useState<Fields>(EMPTY);
  const [origin, setOrigin] = useState<Partial<Record<keyof Fields, Origin>>>({});
  // 시연 측정(B-043): 첫 입력부터 등록 성공까지 이 브라우저가 잰 시간
  const startedAt = useRef<number | null>(null);
  const usedSynthetic = useRef(false);
  const [measured, setMeasured] = useState<{ ms: number; metrics?: SupplierMetrics; error?: string } | null>(null);
  const touch = () => { if (startedAt.current === null) startedAt.current = Date.now(); };
  const [touched, setTouched] = useState(false);
  const [mask, setMask] = useState<MaskedImage | null>(null);
  const [lines, setLines] = useState<Line[]>([{ id: 1, line: '1', debtorName: '', face: '', dueDays: '60', recipient: 'buyer', invoiceNo: '' }]);
  const [sending, setSending] = useState(false);
  const [permitRes, setPermitRes] = useState<PermitResult | null>(null);
  const [results, setResults] = useState<{ id: number; line: number; r: TxResult }[]>([]);
  const vessels = useData((a) => a.vessels()).data ?? [];
  const debtors = useData((a) => a.debtors()).data ?? [];

  // 선명 검사는 서버가 준 배 목록(합성 자료 전부)으로 한다. "합성선 S-08", "S-08", "s 08" 모두 같은 배
  const vessel = useMemo(() => matchVessel(f.vesselName, vessels), [f.vesselName, vessels]);
  useEffect(() => { if (vessel?.flag && !f.nationality) setF((x) => ({ ...x, nationality: vessel.flag! })); }, [vessel]); // eslint-disable-line react-hooks/exhaustive-deps

  if (role && role.kind !== 'supplier') return <div className="page"><RoleHint kinds={['supplier']} label="업체" /></div>;

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    touch();
    setOrigin((o) => ({ ...o, [k]: 'typed' }));
    setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  };
  const applyPaste = (vals: Partial<Record<PasteKey, string>>) => {
    touch();
    const v = vals.vesselName ? matchVessel(vals.vesselName, vessels) : undefined;
    setF((x) => ({ ...x, ...vals, ...(v ? { vesselName: v.name ?? vals.vesselName! } : {}), ...(v?.flag && !vals.nationality ? { nationality: v.flag } : {}) }));
    setOrigin((o) => ({ ...o, ...Object.fromEntries(Object.keys(vals).map((k) => [k, 'pasted'])) }));
  };
  const errs: Partial<Record<keyof Fields, string>> = {};
  if (!f.permitNo.trim()) errs.permitNo = '신청번호를 적으세요';
  if (!f.bizRegNo.trim()) errs.bizRegNo = '사업자등록번호를 적으세요';
  if (!f.entryNo.trim()) errs.entryNo = '최종입항신고번호를 적으세요';
  if (!f.vesselName.trim()) errs.vesselName = '선명을 적으세요';
  else if (!vessel) errs.vesselName = vessels.length ? `이 이름의 배가 없습니다. 목록에서 고르세요(${vessels.slice(0, 8).map((v) => v.name ?? v.label).join(', ')}${vessels.length > 8 ? ' …' : ''})` : '배 목록을 읽는 중입니다';
  if (!f.nationality.trim()) errs.nationality = '국적을 적으세요';
  if (!(num(f.totalUsd) > 0)) errs.totalUsd = '금액합계(US$)를 적으세요';
  if (!f.masterName.trim()) errs.masterName = '선장 성명을 옮겨 적으세요';
  if (!f.stamp) errs.stamp = '선장 서명과 본선 스탬프가 있는 허가서만 올립니다';
  const step1ok = Object.keys(errs).length === 0;

  // 합성 값(B-002·B-003): 발표 장면과 같은 허가 한 장 두 줄. 합성선 S-08 · 금액합계 8,000 · 발주 회사 A 4,800 / 외국 법인 B 3,200
  const fillSynthetic = () => {
    touch();
    usedSynthetic.current = true;
    const n = String(Math.floor(1000 + Math.random() * 8999));
    const tail = String(Math.floor(10000 + Math.random() * 89999));
    const v = demoVessel(vessels);
    const label = v?.label ?? 'S-08';
    setF({
      permitNo: `2026-030C${n}-01-${tail}`, bizRegNo: role?.id === 'supplierB' ? '000-00-00022(합성)' : '000-00-00011(합성)',
      entryNo: `2026-${n}-SYN`, callSign: v?.calls?.find((c) => c.publicRecord?.callSign)?.publicRecord?.callSign ?? '', vesselName: v?.name ?? `합성선 ${label}`, nationality: v?.flag ?? '라이베리아', totalUsd: '8000', masterTitle: '선장',
      masterName: `MASTER ${label}(합성)`, receivedAt: '', stamp: true, permitDate: '', loadingDone: '',
    });
    setOrigin(Object.fromEntries((Object.keys(EMPTY) as (keyof Fields)[]).map((k) => [k, 'synthetic'])));
    setLines([
      { id: 1, line: '1', debtorName: '발주 회사 A(합성 외국 선박관리회사)', face: '4800', dueDays: '60', recipient: 'buyer', invoiceNo: '' },
      { id: 2, line: '2', debtorName: '외국 법인 B(합성)', face: '3200', dueDays: '60', recipient: 'buyer', invoiceNo: '' },
    ]);
  };
  const originCount = (o: Origin) => Object.values(origin).filter((x) => x === o).length;

  const total = num(f.totalUsd) || 0;
  const sum = lines.reduce((a, l) => a + (num(l.face) || 0), 0);
  const lineErr = (l: Line): string | null => {
    if (!(Number(l.line) >= 1)) return '순번은 1부터';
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
        ...(f.permitDate ? { permitDate: f.permitDate } : {}),
        ...(f.loadingDone ? { loadingDone: f.loadingDone } : {}),
        ...(f.callSign.trim() ? { callSign: f.callSign.trim() } : {}),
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
      txToast(`송장 ${l.line} 채권 등록`, r, r.ok ? r.note?.fp : undefined);
      out.push({ id: l.id, line: Number(l.line), r });
    }
    setResults((prev) => (again ? [...prev, ...out] : out)); setSending(false); bump();
    // 첫 보내기에서 한 줄이라도 등록되면 걸린 시간을 남긴다(체인 밖 · 시연 측정). 다시 보내기는 재지 않는다
    const okFps = out.filter((x) => x.r.ok).map((x) => (x.r.ok ? x.r.note?.fp : undefined)).filter((x): x is string => !!x);
    if (!again && okFps.length && startedAt.current !== null) {
      const ms = Date.now() - startedAt.current;
      setMeasured({ ms });
      g1.recordRegistration({
        ms, permitKey: pr.ok ? pr.permitKey : undefined, lines: lines.length, fps: okFps,
        pastedFields: originCount('pasted'), typedFields: originCount('typed'), synthetic: usedSynthetic.current,
      }).then((metrics) => setMeasured({ ms, metrics }), (e) => setMeasured({ ms, error: String(e?.error?.message ?? e) }));
    }
  };

  const okCount = results.filter((x) => x.r.ok).length;
  useEffect(() => { document.body.classList.add('wiz-mode'); return () => document.body.classList.remove('wiz-mode'); }, []);


  if (mobile) {
    const el = editLine !== null ? lines.find((x) => x.id === editLine) : undefined;
    const upLine = (nl: Line) => setLines((ls) => ls.map((x) => (x.id === nl.id ? nl : x)));
    const addLine = () => { const id = Date.now(); setLines((ls) => [...ls, { id, line: String(Math.max(0, ...ls.map((x) => Number(x.line) || 0)) + 1), debtorName: '', face: '', dueDays: '60', recipient: 'buyer', invoiceNo: '' }]); setEditLine(id); };
    const restMissing = (['bizRegNo', 'nationality', 'masterName', 'stamp'] as (keyof Fields)[]).filter((k) => errs[k]).length;
    const firstErr = !touched ? undefined
      : errs.vesselName ? (f.vesselName.trim() ? '목록에 있는 배 이름을 고르세요' : errs.vesselName)
      : errs.permitNo ?? errs.totalUsd ?? errs.entryNo ?? (restMissing ? `나머지 칸에 적을 칸이 ${restMissing}개 있습니다` : undefined);
    const lineBad = touched ? lines.map(lineErr).find(Boolean) : undefined;
    if (results.length > 0) {
      return (
        <div className="page wzm" data-step="done">
          <MResult ok={okCount} total={results.length}
            rows={results.map((x) => { const l = lines.find((y) => y.id === x.id); return { line: x.line, who: l?.debtorName || '발주 회사 칸 비움', face: num(l?.face ?? '0'), ok: x.r.ok, fp: x.r.ok ? x.r.note?.fp : undefined, why: x.r.ok ? undefined : ((x.r.error as { code?: string; message?: string })?.code ?? '거절') }; })} />
        </div>
      );
    }
    const back = () => { if (more) setMore(false); else if (el) setEditLine(null); else if (step > 1) setStep(step - 1); else nav('/s'); };
    const title = step === 1 ? (more ? '나머지 칸' : '허가서 값을 적습니다') : step === 2 ? '남이 보면 안 되는 곳을 가립니다' : step === 3 ? (el ? `송장 ${el.line || '?'}` : `송장 ${lines.length}건, 맞습니까?`) : '이대로 보냅니다';
    const foot = step === 1 ? (more
      ? <button type="button" className="btn route" onClick={() => setMore(false)}>확인</button>
      : <>
        {firstErr && <p className="sub-err" role="alert">{firstErr}</p>}
        <button type="button" className="btn secondary wiz-fill" onClick={fillSynthetic}>합성 값 채우기</button>
        <button type="button" className="btn route" data-testid="wz-next1" onClick={() => { setTouched(true); if (step1ok) setStep(2); }}>다음</button>
      </>)
      : step === 2 ? (ms.source
        ? <>
          {ms.suggest > 0 && ms.uncovered > 0
            ? <button type="button" className="btn secondary" data-testid="wz-cover" onClick={() => maskRef.current?.coverAll()}>추천 칸 덮기</button>
            : <button type="button" className="btn secondary" disabled={!ms.boxes} onClick={() => maskRef.current?.clear()}>다시 가리기</button>}
          <button type="button" className="btn route" data-testid="wz-next2" disabled={!ms.boxes} onClick={async () => { const m = await maskRef.current?.confirm(); if (m) setStep(3); }}>다 가렸습니다, 다음</button>
        </>
        : <>
          <button type="button" className="btn secondary" data-testid="wz-sample" onClick={() => maskRef.current?.loadSample()}>합성 견본으로 해 보기</button>
          <button type="button" className="btn route" onClick={() => maskRef.current?.pick()}>사진 고르기</button>
        </>)
      : step === 3 ? (el
        ? <>
          {lines.length > 1 && <button type="button" className="btn secondary" onClick={() => { setLines((ls) => ls.filter((x) => x.id !== el.id)); setEditLine(null); }}>이 송장 빼기</button>}
          <button type="button" className="btn route" onClick={() => setEditLine(null)}>확인</button>
        </>
        : <>
          {lineBad && <p className="sub-err" role="alert">{lineBad}</p>}
          <button type="button" className="btn secondary" onClick={addLine}>송장 추가</button>
          <button type="button" className="btn route" data-testid="wz-next3" onClick={() => { setTouched(true); if (step3ok) setStep(4); }}>맞습니다, 다음</button>
        </>)
      : <>
        {permitRes && !permitRes.ok && <p className="sub-err" role="alert">{(permitRes.error as { message?: string })?.message ?? '허가서 저장이 거절됐습니다'}</p>}
        <button type="button" className="btn route" data-testid="submit" disabled={sending || !mask} onClick={() => submit(false)}>{sending && <Spinner />}보내기</button>
      </>;
    return (
      <div className="page wzm" data-step={step}>
        <SubScreen onBack={back} count={`${step} / 4`} bars={[step, 4]} title={title} foot={foot}>
          {step === 1 && !more && (
            <>
              <div className="s-fields">
                <MField id="vesselName" label="배 이름" value={f.vesselName} onChange={set('vesselName')} err={touched && !!errs.vesselName} list="vessel-list" placeholder="예: 합성선 S-03" />
                <datalist id="vessel-list">{vessels.map((v) => <option key={v.key} value={v.name ?? v.label} />)}</datalist>
                <MField id="permitNo" label="허가서 번호" value={f.permitNo} onChange={set('permitNo')} err={touched && !!errs.permitNo} />
                <MField id="totalUsd" label="금액합계 (USD)" value={f.totalUsd} onChange={set('totalUsd')} err={touched && !!errs.totalUsd} amt inputMode="decimal" />
                <MField id="entryNo" label="입항신고번호" value={f.entryNo} onChange={set('entryNo')} err={touched && !!errs.entryNo} />
              </div>
              <SRows rows={[{ k: '나머지 칸', v: restMissing ? `적을 칸 ${restMissing}개` : '모두 적음', tone: restMissing ? (touched ? 'bad' : undefined) : 'ok', onClick: () => setMore(true), testid: 'wz-more' }]} />
            </>
          )}
          {step === 1 && more && (
            <div className="s-fields tight">
              <MField id="bizRegNo" label="사업자등록번호" value={f.bizRegNo} onChange={set('bizRegNo')} err={touched && !!errs.bizRegNo} />
              <div className="s-two">
                <MField id="callSign" label="호출부호 (선택)" value={f.callSign} onChange={set('callSign')} />
                <MField id="nationality" label="국적" value={f.nationality} onChange={set('nationality')} err={touched && !!errs.nationality} />
              </div>
              <div className="s-two">
                <MField id="masterTitle" label="선장 직책" value={f.masterTitle} onChange={set('masterTitle')} />
                <MField id="masterName" label="선장 성명" value={f.masterName} onChange={set('masterName')} err={touched && !!errs.masterName} />
              </div>
              <MField id="receivedAt" label="인수일시 (선택)" value={f.receivedAt} onChange={set('receivedAt')} type="datetime-local" />
              <label className={`s-check${touched && errs.stamp ? ' bad' : ''}`}><input type="checkbox" checked={f.stamp} onChange={set('stamp')} /><span>선장 서명과 본선 스탬프가 있습니다</span></label>
            </div>
          )}
          <div className="wz-mask" hidden={step !== 2}>
            <MaskTool ref={maskRef} compact onState={setMs} onChange={setMask} sample={{
              permitNo: f.permitNo || '2026-030C0000-01-00000', bizRegNo: f.bizRegNo, entryNo: f.entryNo, vesselName: vessel?.name ?? f.vesselName,
              nationality: f.nationality, totalUsd: total, supplierLabel: role?.label ?? '', masterName: f.masterName,
            }} />
            <SRows rows={[{ k: '가린 곳', v: `${ms.boxes}곳`, strong: true }, ...(ms.suggest > 0 && ms.uncovered > 0 ? [{ k: '아직 안 가린 칸', v: `${ms.uncovered}곳`, tone: 'warn' as const }] : [])]} />
          </div>
          {step === 3 && !el && (
            <>
              {lines.length <= 2
                ? lines.map((l, i) => (
                  <button type="button" key={l.id} className="s-inv" data-line-card={i} onClick={() => setEditLine(l.id)}>
                    <span className="s-inv-h"><b>송장 {l.line || '?'}</b><span className="s-inv-amt num">{num(l.face) > 0 ? <Usd v={num(l.face)} /> : '금액 적기'}</span></span>
                    <span className="s-inv-r"><span>돈 낼 회사</span><span>{l.debtorName || '적기'}</span></span>
                    <span className="s-inv-r"><span>만기</span><span>{l.dueDays}일 뒤</span></span>
                  </button>
                ))
                : <SRows rows={lines.map((l, i) => ({ k: <><b className="s-ink">송장 {l.line || '?'}</b><span className="s-sub2">{l.debtorName || '돈 낼 회사 적기'}</span></>, v: num(l.face) > 0 ? <Usd v={num(l.face)} /> : '금액 적기', strong: true, onClick: () => setEditLine(l.id), testid: `wz-line-${i}` }))} />}
              <div className={`s-sumcard ${sum === total ? 'ok' : sum > total ? 'bad' : 'warn'}`} data-testid="wz-sum">
                <span className="s-sum-t"><span>{sum === total ? '허가서 금액합계와 같음' : sum > total ? '허가서 금액합계를 넘음' : '허가서 금액합계보다 적음'}</span><b className="num"><Usd v={sum} /></b></span>
                {sum === total && <Icon name="check" size={28} stroke={2.4} />}
              </div>
            </>
          )}
          {step === 3 && el && (
            <>
              <div className="s-fields tight">
                <div className="s-field"><label htmlFor="wzd">돈 낼 회사</label><input id="wzd" value={el.debtorName} onChange={(e) => upLine({ ...el, debtorName: e.target.value })} list="wz-debtors" placeholder="발주서에 적힌 회사" autoComplete="off" /></div>
                <datalist id="wz-debtors">{debtors.map((d) => d.label ?? '').filter(Boolean).map((d) => <option key={d} value={d} />)}</datalist>
                <div className="s-two">
                  <div className="s-field amt"><label htmlFor="wzf">금액 (USD)</label><input id="wzf" inputMode="decimal" value={el.face} onChange={(e) => upLine({ ...el, face: e.target.value })} /></div>
                  <div className="s-field"><label htmlFor="wzu">만기 (일)</label><input id="wzu" inputMode="numeric" value={el.dueDays} onChange={(e) => upLine({ ...el, dueDays: e.target.value })} /></div>
                </div>
                <div className="s-field"><label htmlFor="wzr">송장 수신인</label>
                  <select id="wzr" value={el.recipient} onChange={(e) => upLine({ ...el, recipient: e.target.value as Line['recipient'] })}>
                    <option value="buyer">발주 법인</option><option value="owner">선장 및 선주</option><option value="charterer">용선자, 관리회사</option>
                  </select>
                </div>
              </div>
              <MLineQuote l={el} vesselKey={vessel?.key} />
            </>
          )}
          {step === 4 && (
            <>
              <SRows rows={[
                { k: '배', v: vessel?.name ?? f.vesselName },
                { k: '허가서 금액합계', v: <Usd v={total} />, strong: true },
                { k: '송장', v: <>{lines.length}<span className="u"> 건</span></> },
                { k: '사진', v: mask ? `${mask.boxes}곳 가림` : '없음', tone: mask ? 'ok' : 'bad' },
              ]} />
              <SRows rows={[{ k: '체인에 남는 것', v: '지문과 금액' }, { k: '체인에 안 남는 것', v: '사진과 이름' }]} />
            </>
          )}
        </SubScreen>
      </div>
    );
  }

  return (
    <div className="page" data-step={step}>
      <Hero variant="wizard" title="허가서 올리기" sub="적재허가서를 등록하고 납품 정보를 입력하세요." />
      <ol className="stepper" aria-label="단계">
        {STEPS.map((s, i) => (
          <li key={s} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
            <span className="n">{i + 1 < step ? <Icon name="check" size={16} stroke={3} /> : i + 1}</span><span className="lbl">{s}</span>
          </li>
        ))}
      </ol>
      <div className="wiz-head">
        <Sec title={<><span className="web-only">{STEPS[step - 1]}</span><span className="m-only">{['허가서 칸', '개인정보 가리기', '송장 줄', '보내는 것'][step - 1]}</span></>} meta={<span className="steps-inline" aria-hidden="true">{STEPS.map((x, i) => <span key={x} className={i + 1 === step ? 'on' : ''}>{i > 0 ? '→ ' : ''}{i + 1} {x}</span>)}</span>} />
        {step > 1 && usedSynthetic.current && <span className="wiz-syn m-only">합성 견본</span>}
        
      </div>
      <p className="wiz-sub m-only">{['부산항 외항선 적재허가서의 칸을 옮겨 적습니다.', '원본은 브라우저 밖으로 나가지 않습니다. 주민등록번호, 주소 칸을 검은 상자로 덮으세요.', '송장 수신인과 액면을 줄마다 적습니다.', '보내기 전에 내용을 확인합니다.'][step - 1]}</p>


      {/* 1. 서식 칸 */}
      <section hidden={step !== 1} aria-label="허가서 칸">
        <div className="wiz-main">
        <div className="form-sheet">
          <div className="ttl"><span>외국 선박용품등 적재허가(신청)서</span><button type="button" className="wiz-fill" onClick={fillSynthetic} aria-label="합성 값 채우기">합성 견본</button></div>
          <div className="cell key c-full"><Fld origin={origin.permitNo} id="permitNo" no="①" label="신청번호(허가번호)" value={f.permitNo} onChange={set('permitNo')} err={touched ? errs.permitNo : undefined} mono placeholder="예: 2026-030C0123-01-00042" help="채권 지문의 재료입니다. 같은 허가 줄은 두 번 올라가지 않습니다" /></div>
          <div className="cell"><Fld origin={origin.bizRegNo} id="bizRegNo" no="⑥" label="사업자등록번호" value={f.bizRegNo} onChange={set('bizRegNo')} err={touched ? errs.bizRegNo : undefined} mono placeholder="예: 000-00-00000" help="회원 확인용. 심사 담당이 대조합니다" /></div>
          <div className="cell key"><Fld origin={origin.entryNo} id="entryNo" no="⑨" label="최종입항신고번호" value={f.entryNo} onChange={set('entryNo')} err={touched ? errs.entryNo : undefined} mono help="그 배의 그 기항을 가리킵니다. 공개 입항 기록과 맞춥니다" /></div>
          <div className="cell"><Fld origin={origin.callSign} id="callSign" no="⑪" label="등록기호(호출부호, 선택)" value={f.callSign} onChange={set('callSign')} mono placeholder="SYN3X" help="심사 담당이 공개 입항 기록의 호출부호와 나란히 봅니다" /></div>
          <div className="cell key">
            <Fld origin={origin.vesselName} id="vesselName" no="⑩" label="선명" value={f.vesselName} onChange={set('vesselName')} err={touched ? errs.vesselName : undefined} list="vessel-list" placeholder="예: 합성선 S-03" />
            <datalist id="vessel-list">{vessels.map((v) => <option key={v.key} value={v.name ?? v.label} />)}</datalist>
            {vessel && (
              <div className="small" style={{ marginTop: 6 }}>
                {vessel.sanctionListed
                  ? <span className="chip bad">제재 명단, 등록 거절</span>
                  : <span className={`chip ${vessel.callsConfirmed >= 2 ? 'info' : 'warn'}`}>확정 기항 {vessel.callsConfirmed}회{vessel.callsConfirmed < 2 ? ', 선지급은 2회부터' : ''}</span>}
                {' '}<span className="sub">제재 심사 {realAgo(vessel.screenedAsOf, chainNow())}(실제 시간)</span>
              </div>
            )}
          </div>
          <div className="cell"><Fld origin={origin.nationality} id="nationality" no="⑬" label="국적" value={f.nationality} onChange={set('nationality')} err={touched ? errs.nationality : undefined} help="선적국 등급. 우선특권 인정 선적국이 아니면 5%p 깎습니다" /></div>
          <div className="cell c-full"><Fld origin={origin.totalUsd} id="totalUsd" label="금액합계(US$)" value={f.totalUsd} onChange={set('totalUsd')} err={touched ? errs.totalUsd : undefined} inputMode="decimal" placeholder="예: 9,600" help="허가 건 전체 금액. 송장 줄 액면의 합이 이 값을 넘지 못합니다" /></div>
          <div className="cell wide c-master">
            <div className="lab" style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-2)', marginBottom: 6 }}>선장 물품인수 확인란</div>
            <div className="grid-2e" style={{ gap: 10 }}>
              <Fld id="masterTitle" label="직책" value={f.masterTitle} onChange={set('masterTitle')} />
              <Fld origin={origin.masterName} id="masterName" label="성명" value={f.masterName} onChange={set('masterName')} err={touched ? errs.masterName : undefined} />
              <div className="field">
                <label htmlFor="receivedAt">인수일시<span className="m-only"> (선택)</span></label>
                <input id="receivedAt" className="input" type="datetime-local" value={f.receivedAt} onChange={set('receivedAt')} />
                <span className="help">비우면 등록하는 순간의 체인 시각으로 적습니다. 시연은 하루가 {spd}초라 실제 날짜를 적으면 등록 기간(30일)이 지났다고 거절될 수 있습니다.</span>
              </div>
              <label className="check checkrow" style={{ alignSelf: 'center' }}>
                <input type="checkbox" checked={f.stamp} onChange={set('stamp')} aria-invalid={touched && !!errs.stamp} />
                <span>선장 서명과 본선 스탬프가 있습니다{touched && errs.stamp && <span className="err" style={{ display: 'block', color: 'var(--bad)', fontSize: 12.5 }}>{errs.stamp}</span>}</span>
              </label>
            </div>
          </div>
        </div>
        <div className="wiz-nav">
          <span className="small sub"><span className="web-only">허가서 칸은 체인 밖(앱 서버)에 둡니다. 체인에는 허가 지문과 줄마다의 채권만 올라갑니다. <Tag kind="offchain" /></span><span className="m-only">허가서 칸은 앱 서버에 보관됩니다.</span></span>
          <button type="button" className="btn route" onClick={() => { setTouched(true); if (step1ok) setStep(2); }}>다음: 사진 가리기</button>
        </div>
        </div>
        <div className="wiz-extra">
          <Sec title="더 적을 칸(선택)" meta="세관 기재란, 표 붙여 넣기" />
          <div className="form-sheet extra">
          <div className="cell c-web">
            <div className="field">
              <label htmlFor="permitDate">허가일자 <span className="sub" style={{ fontWeight: 400 }}>(세관 기재란, 선택)</span>{origin.permitDate && <OriginTag o={origin.permitDate} />}</label>
              <input id="permitDate" className="input" type="date" value={f.permitDate} onChange={set('permitDate')} />
              <span className="help">양식 7의 적재 허가 일자로 씁니다. 비우면 허가서를 올린 날로 적습니다.</span>
            </div>
          </div>
          <div className="cell c-web">
            <div className="field">
              <label htmlFor="loadingDone">적재완료여부 <span className="sub" style={{ fontWeight: 400 }}>(세관 기재란, 선택)</span></label>
              <select id="loadingDone" className="select" value={f.loadingDone} onChange={(e) => { touch(); setOrigin((o) => ({ ...o, loadingDone: 'typed' })); setF((x) => ({ ...x, loadingDone: e.target.value as Fields['loadingDone'] })); }}>
                <option value="">적지 않음</option><option value="yes">완료로 적힘</option><option value="no">미완료로 적힘</option>
              </select>
              <span className="help">업체가 옮겨 적은 값입니다. 체인에 보내지 않고, 선적 확인(④)은 계속 미확인입니다.</span>
            </div>
          </div>
          </div>
        <PasteRow vessels={vessels} onApply={applyPaste} />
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
        <div className="wiz-nav">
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
          <div className="row between line-foot">
            <span className="row" style={{ gap: 8 }}>
              <button type="button" className="btn secondary" onClick={() => setLines((ls) => [...ls, { id: Date.now(), line: String(Math.max(...ls.map((x) => Number(x.line) || 0)) + 1), debtorName: '', face: '', dueDays: '60', recipient: 'buyer', invoiceNo: '' }])}>줄 추가</button>
              {total > 0 && sum >= total && (
                <button type="button" className="btn small ghost" data-testid="over-line" title="금액합계를 넘는 줄은 프로그램이 거절합니다(PermitOverAllocated)"
                  onClick={() => setLines((ls) => [...ls, { id: Date.now(), line: String(Math.max(...ls.map((x) => Number(x.line) || 0)) + 1), debtorName: ls[0]?.debtorName ?? '', face: String(Math.max(100, Math.round(total * 0.1))), dueDays: '60', recipient: 'buyer', invoiceNo: '' }])}>
                  금액합계를 넘는 줄 더하기(거절 시연)
                </button>
              )}
            </span>
            <span className={`small ${sum > total ? '' : 'sub'}`} style={sum > total ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>
              <span className="web-only">줄 액면 합계 <b className="num">{usd(sum)}</b> / 허가 금액합계 <b className="num">{usd(total)}</b></span><span className="m-only linesum"><b className="num">합계 USD {sum.toLocaleString('en-US')}</b><span className="num">허가 금액합계 USD {total.toLocaleString('en-US')}</span></span>{sum > total ? ', 넘으면 프로그램이 거절합니다(PermitOverAllocated)' : ''}
            </span>
          </div>
        </div>
        <div className="wiz-nav">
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
              <dt>⑩ 선명, ⑬ 국적</dt><dd><span className="kv-item">{vessel?.name ?? f.vesselName}</span><span className="kv-item">{f.nationality}</span></dd>
              <dt>⑨ 최종입항신고번호</dt><dd className="mono">{f.entryNo}</dd>
              {f.callSign && <><dt>⑪ 등록기호</dt><dd className="mono">{f.callSign}</dd></>}
              <dt>금액합계</dt><dd className="num">{usd(total)}</dd>
              <dt>선장 확인란</dt><dd><span className="kv-item">{f.masterTitle} {f.masterName}</span><span className="kv-item">스탬프 {f.stamp ? '있음' : '없음'}</span></dd>
              <dt>가린 사진</dt><dd>{mask ? <span className="kv-pic"><img src={mask.dataUrl} alt="보낼 가린 사진" style={{ width: 56, border: '1px solid var(--line)', borderRadius: 3 }} /><span><span className="kv-item">{(mask.bytes / 1024).toFixed(0)}KB</span><code className="kv-item">{short(mask.sha256, 8, 4)}</code></span></span> : <span style={{ color: 'var(--bad)' }}>없음</span>}</dd>
              <dt className="kv-wide">송장 줄</dt><dd className="kv-wide"><ul className="kv-lines">{lines.map((l) => <li key={l.id}><span className="kl-who">{l.debtorName || '발주 회사 칸 비움'}</span><span className="kl-amt num">{usd(num(l.face))}</span><span className="kl-due">만기 {l.dueDays}일</span></li>)}</ul></dd>
              {f.permitDate && <><dt>허가일자</dt><dd>{f.permitDate}</dd></>}
              {f.loadingDone && <><dt>적재완료여부</dt><dd>{f.loadingDone === 'yes' ? '완료로 적힘' : '미완료로 적힘'} <span className="sub small">(업체가 적은 값, 미확인)</span></dd></>}
              <dt>칸 출처</dt><dd data-testid="origin-counts"><span className="kv-item">가져온 칸 {originCount('pasted')}</span><span className="kv-item">새로 넣은 칸 {originCount('typed')}</span>{originCount('synthetic') ? <span className="kv-item">합성 값 {originCount('synthetic')}</span> : null}</dd>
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
          <Panel title={`결과: 송장 ${results.length}건 가운데 ${okCount}건 등록`} id="results">
            <ul className="list">
              {results.map((x, i) => (
                <li key={i} style={{ padding: '10px 0' }} data-line-result={x.r.ok ? 'ok' : 'bad'}>
                  {x.r.ok
                    ? <span className="row"><span className="chip registered">등록됨</span><b>송장 {x.line}</b>{x.r.note && <Link href={`/notes/${x.r.note.fp}`}>채권 항적 보기</Link>}<span className="small sub">다음: 인수증을 붙입니다</span></span>
                    : <div><b>송장 {x.line}</b><ErrorBox error={x.r.error as ApiError} title="등록 거절" /></div>}
                </li>
              ))}
            </ul>
            {measured && (
              <p className="small" style={{ marginTop: 8 }} data-testid="measured">
                등록을 마치는 데 걸린 시간 <b>{mmss(measured.ms)}</b>(첫 입력부터, 이 브라우저가 잼) <Tag kind="demo">시연 측정</Tag>
                {measured.metrics && <span className="sub">, 내 등록 {measured.metrics.registrations}건, 첫 완성 출력 {measured.metrics.outputs}줄</span>}
                {measured.error && <span style={{ color: 'var(--warn)' }}>, 기록하지 못함: {measured.error}</span>}
              </p>
            )}
          </Panel>
          {okCount > 0 && <Form7Preview permitNo={f.permitNo.trim()} />}
          </div>
        )}
        <div className="wiz-nav">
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

/** 휴대폰 큰 입력 칸 */
function MField({ id, label, value, onChange, err, amt, type, inputMode, list, placeholder }: {
  id: string; label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; err?: boolean; amt?: boolean; type?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; list?: string; placeholder?: string;
}) {
  return (
    <div className={`s-field${amt ? ' amt' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} value={value} onChange={onChange} inputMode={inputMode} list={list} placeholder={placeholder} aria-invalid={err ? true : undefined} autoComplete="off" />
    </div>
  );
}

/** 휴대폰 송장 고치기 화면의 예상 받을 돈 두 줄 */
function MLineQuote({ l, vesselKey }: { l: Line; vesselKey?: string }) {
  const { api, role } = useSession();
  const [quote, setQuote] = useState<Quote | null>(null);
  const face = num(l.face);
  useEffect(() => {
    if (!(face > 0)) { setQuote(null); return; }
    const t = setTimeout(() => {
      api.quote({ supplier: role?.pubkey ?? undefined, debtorName: l.debtorName.trim(), faceUsd: face, recipient: l.recipient, vessel: vesselKey }).then((q) => setQuote(q), () => setQuote(null));
    }, 300);
    return () => clearTimeout(t);
  }, [api, role?.pubkey, l.debtorName, face, l.recipient, vesselKey]);
  return <SRows rows={[
    { k: '지금 사면 받을 돈', v: quote?.advance ? <Usd v={quote.advance.usd} /> : '-', strong: true, testid: 'wz-quote' },
    { k: '선지급 비율', v: quote ? pct(quote.advanceRateBps) : '-' },
  ]} />;
}

/** 휴대폰 결과 화면(시안 Result) */
function MResult({ ok, total, rows }: { ok: number; total: number; rows: { line: number; who: string; face: number; ok: boolean; fp?: string; why?: string }[] }) {
  useEffect(() => { document.body.classList.add('sub-mode'); return () => document.body.classList.remove('sub-mode'); }, []);
  const good = ok > 0;
  return (
    <div className="subscr res">
      <div className="res-top">
        <span className={`res-ic ${good ? 'ok' : 'bad'}`}>{good ? <Icon name="check" size={46} stroke={2.6} /> : <svg aria-hidden="true" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>}</span>
        <h1 className="res-h1">{good ? `${ok}건 등록됨` : `${total}건 거절됨`}</h1>
        <p className="res-sub">{good ? '솔라나 프로그램에 채권 기록으로 올라갔습니다' : '솔라나 프로그램이 받지 않았습니다'}</p>
      </div>
      <div className="s-rows res-list" id="results">
        {rows.map((r, i) => {
          const inner = <>
            <span className="res-tile"><Icon name="doc" size={20} stroke={1.9} /></span>
            <span className="res-who"><b>송장 {r.line}</b><span>{r.who}</span></span>
            <span className="res-end"><b className="num"><Usd v={r.face} /></b><span className={`chip ${r.ok ? 'registered' : 'bad'}`}>{r.ok ? '등록' : r.why}</span></span>
          </>;
          return r.ok && r.fp ? <Link key={i} href={`/notes/${r.fp}`} className="s-row res-row" data-line-result="ok">{inner}</Link> : <div key={i} className="s-row res-row" data-line-result={r.ok ? 'ok' : 'bad'}>{inner}</div>;
        })}
      </div>
      <div className="res-next"><SRows rows={[{ k: '다음 순서', v: good ? '심사 담당 서명' : '값을 고쳐 다시 보내기' }]} /></div>
      <div className="sub-grow" />
      <div className="sub-foot">
        <Link href="/s" className="btn secondary">홈으로</Link>
        <Link href="/s/notes" className="btn route">내 채권 보기</Link>
      </div>
    </div>
  );
}

function OriginTag({ o }: { o: Origin }) {
  return <span className={`origin ${o}`} data-origin={o}>{ORIGIN_LABEL[o]}</span>;
}

function Fld({ id, no, label, value, onChange, err, help, mono, placeholder, inputMode, list, origin }: {
  id: string; no?: string; label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; err?: string; help?: string;
  mono?: boolean; placeholder?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; list?: string; origin?: Origin;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{no && <span className="no">{no}</span>}{label}{origin && <OriginTag o={origin} />}</label>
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
      <div className="ph"><h3>송장 {l.line || '?'}</h3>{onRemove && <button type="button" className="btn small ghost" onClick={onRemove}>이 줄 빼기</button>}</div>
      <div className="pb">
        <div className="grid-2">
          <div className="stack" style={{ ['--gap' as string]: '12px' }}>
            <div className="grid-2e" style={{ gap: 10 }}>
              <div className="field"><label htmlFor={rid + 'n'}>순번</label><input id={rid + 'n'} className="input" inputMode="numeric" value={l.line} onChange={up('line')} /></div>
              <div className="field"><label htmlFor={rid + 'i'}>송장번호</label><input id={rid + 'i'} className="input mono" value={l.invoiceNo} onChange={up('invoiceNo')} placeholder="비우면 자동" /></div>
            </div>
            <div className="field">
              <label htmlFor={rid + 'd'}>발주 회사(돈 낼 회사)</label>
              <input id={rid + 'd'} className="input" value={l.debtorName} onChange={up('debtorName')} list={rid + 'dl'} placeholder="발주서에 적힌 회사" autoComplete="off" />
              <datalist id={rid + 'dl'}>{debtors.map((d) => <option key={d} value={d} />)}</datalist>
              <span className="help">허가서에는 발주 회사 칸이 없습니다. 발주서에서 옮겨 적습니다. 비우면 사지 않습니다.</span>
            </div>
            <div className="grid-2e" style={{ gap: 10 }}>
              <div className="field"><label htmlFor={rid + 'f'}>액면(US$)</label><input id={rid + 'f'} className="input" inputMode="decimal" value={l.face} onChange={up('face')} placeholder="예: 6,400" /></div>
              <div className="field"><label htmlFor={rid + 'u'}>만기(일)</label><input id={rid + 'u'} className="input" inputMode="numeric" value={l.dueDays} onChange={up('dueDays')} /><span className="help">{Number(l.dueDays) > 0 ? daysLabel(Number(l.dueDays), spd) : '7~120일'}</span></div>
            </div>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="lab" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 5 }}>송장 수신인</legend>
              <div className="seg recip">
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'buyer'} onChange={() => onChange({ ...l, recipient: 'buyer' })} />발주 법인</label>
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'owner'} onChange={() => onChange({ ...l, recipient: 'owner' })} />선장 및 선주</label>
                <label><input type="radio" name={rid + 'r'} checked={l.recipient === 'charterer'} onChange={() => onChange({ ...l, recipient: 'charterer' })} />용선자, 관리회사</label>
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
  // A-157: 60일에 갚을 때 업체가 내는 값의 연 환산 = (수수료 + 준비금 적립) ÷ 선지급 비율 × 6. 유보금(돌려받는 돈)은 넣지 않는다
  const { data: params } = useData((a) => a.params(), []);
  const reserveBps = Number(params?.find((x) => x.key === 'reserveBps')?.value ?? NaN);
  const annual = quote?.advanceRateBps && quote.feeBps !== undefined && Number.isFinite(reserveBps)
    ? ((quote.feeBps + reserveBps) / quote.advanceRateBps) * 6 * 100 : null;
  return (
    <div className="callout quote" aria-live="polite" style={{ alignSelf: 'start' }} data-testid="quote">
      <div className="q-head"><b>지금 사면</b>{loading && <span className="small sub">계산 중…</span>}{quote && <Tag kind={quote.source === 'api' ? 'chain' : quote.source === 'mock' ? 'demo' : 'design'}>{quote.source === 'api' ? '서버 계산' : quote.source === 'mock' ? '모의 계산' : '화면 계산'}</Tag>}</div>
      {error && <p className="small" style={{ color: 'var(--bad)' }}>{error}</p>}
      {!quote && !error && <p className="small sub">액면을 적으면 보입니다.</p>}
      {quote && (
        <>
          <div className="q-k">예상 받을 돈</div>
          <div className="q-v num">{quote.advance ? `USD ${quote.advance.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '-'}</div>
          <dl className="q-kv">
            <dt>선지급 비율</dt><dd className="num">{pct(quote.advanceRateBps)}</dd>
            <dt>수수료</dt><dd className="num">{pct(quote.feeBps)}</dd>
            <dt>채무자 결제 이력</dt><dd>{quote.grade ? <GradeBadge grade={quote.grade} score={quote.score} /> : quote.priceSource === 'new-debtor' ? '처음 보는 채무자(500점에서 시작)' : '없음'}</dd>
          </dl>
          {quote.steps && quote.steps.length > 0 && (
            <>
              <div className="q-sub">비율 산정</div>
              <dl className="q-kv plain">{quote.steps.map((st, i) => <div key={i} style={{ display: 'contents' }}><dt>{st.label}</dt><dd className="num">{i === 0 ? pct(st.bps) : st.bps ? `−${pct(-st.bps)}p` : '-'}</dd></div>)}</dl>
            </>
          )}
          {quote.blockers && quote.blockers.length > 0 && (
            <ul className="small" style={{ margin: '8px 0 0', paddingLeft: 18, color: 'var(--warn)' }}>
              {quote.blockers.map((b) => <li key={b.code}>{b.message} <code>{b.code}</code></li>)}
            </ul>
          )}
          {annual !== null && (
            <p className="small" style={{ marginTop: 4 }} data-testid="quote-annual">
              60일에 갚을 때 업체 비용 연 환산 <b className="num">{annual.toFixed(1)}%</b>
              <span className="sub">, (수수료 {pct(quote.feeBps)} + 준비금 적립 {pct(reserveBps)}) ÷ 선지급 {pct(quote.advanceRateBps)} × 6, 유보금 제외, 은행 대출보다 비쌀 수 있습니다</span>
            </p>
          )}
          <p className="q-note">심사 담당 두 사람의 대조가 끝나고 선지급할 때의 값입니다. 그사이 채무자 점수가 바뀌면 예상액도 바뀝니다.</p>
          {quote.source === 'mock' && <p className="q-syn">합성 견본, 실제 승인 또는 지급이 아닙니다.</p>}
        </>
      )}
    </div>
  );
}
